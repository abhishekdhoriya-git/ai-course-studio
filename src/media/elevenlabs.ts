import { createHash } from "node:crypto";
import { errorMessage } from "../core/redact.js";
import { pcm16Milliseconds, pcm16ToWav, silencePcm16 } from "./wav.js";

/** The owner's ElevenLabs voice for the narration. */
export const ELEVENLABS_VOICE_ID = "S4lLEDjdjDjW4y1oeJKy";
export const ELEVENLABS_MODEL_ID = "eleven_multilingual_v2";
export const ELEVENLABS_BASE_URL = "https://api.elevenlabs.io";
/** pcm_24000 is open to every plan; 44.1 kHz PCM and WAV need the Pro tier. */
export const ELEVENLABS_OUTPUT_FORMAT = "pcm_24000";
export const ELEVENLABS_SAMPLE_RATE = 24_000;
/**
 * Planning estimate only: ElevenLabs bills credits per character and what a credit costs depends on the plan, so this is
 * a deliberately high figure (US cents per 1,000 characters). The owner can override it with the real rate of their plan.
 */
export const DEFAULT_ELEVENLABS_CENTS_PER_1K_CHARS = 30;
const REQUEST_TIMEOUT_MS = 120_000;

export type HttpFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface NarrationBeat {
  beatId: string;
  text: string;
  holdMs?: number | undefined;
}

export interface NarrationEstimate {
  characters: number;
  beats: number;
  centsPer1kChars: number;
  estimatedCents: number;
}

export function estimateNarration(beats: readonly NarrationBeat[], centsPer1kChars = DEFAULT_ELEVENLABS_CENTS_PER_1K_CHARS): NarrationEstimate {
  const characters = beats.reduce((sum, beat) => sum + beat.text.length, 0);
  return { characters, beats: beats.length, centsPer1kChars, estimatedCents: Math.ceil((characters * centsPer1kChars) / 1000) };
}

export interface CaptionWords {
  schema: "caption-words.v1";
  language: string;
  durationMs: number;
  words: Array<{ text: string; startMs: number; endMs: number }>;
  beats: Array<{ beatId: string; startMs: number; endMs: number; text: string }>;
}

export interface Alignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

export class ProviderError extends Error {
  constructor(
    message: string,
    /** True when the request was rejected before any billable work (for example a bad key). */
    readonly beforeEffect: boolean,
  ) {
    super(message);
  }
}

/** Words of the frozen text, in order, each with the character range it occupies. */
function wordSpans(text: string): Array<{ text: string; from: number; to: number }> {
  return [...text.matchAll(/\S+/g)].map((match) => ({ text: match[0], from: match.index ?? 0, to: (match.index ?? 0) + match[0].length - 1 }));
}

/** Turns ElevenLabs' per-character timing into per-word timing for the same words, so the captions follow the audio. */
export function alignWords(text: string, alignment: Alignment, offsetMs: number): CaptionWords["words"] {
  const { characters, character_start_times_seconds: starts, character_end_times_seconds: ends } = alignment;
  if (characters.length !== text.length || starts.length !== text.length || ends.length !== text.length) {
    throw new ProviderError(`The timing ElevenLabs returned covers ${characters.length} characters but the text has ${text.length}; the words cannot be aligned.`, false);
  }
  return wordSpans(text).map((span) => ({
    text: span.text,
    startMs: Math.round(offsetMs + (starts[span.from] ?? 0) * 1000),
    endMs: Math.round(offsetMs + (ends[span.to] ?? 0) * 1000),
  }));
}

export interface SynthesisOptions {
  apiKey: string;
  fetch: HttpFetch;
  beats: readonly NarrationBeat[];
  voiceId?: string;
  modelId?: string;
  language: string;
  pauseMs: number;
  baseUrl?: string;
  env?: NodeJS.ProcessEnv;
  /** Called once per beat that needs a paid request (not for a beat answered from the cache), so a caller can record spend or stop the run. */
  beforeBeat?: (beat: NarrationBeat, index: number) => void;
  /** Keeps each beat's answer, so a repeated run never pays twice for the same text, voice and model. */
  cache?: { read(key: string): { pcm: Buffer; alignment: Alignment } | undefined; write(key: string, value: { pcm: Buffer; alignment: Alignment }): void };
}

export interface SynthesisResult {
  wav: Buffer;
  words: CaptionWords;
  characters: number;
}

export const beatCacheKey = (options: Pick<SynthesisOptions, "voiceId" | "modelId">, beat: NarrationBeat): string =>
  createHash("sha256").update(JSON.stringify([options.voiceId ?? ELEVENLABS_VOICE_ID, options.modelId ?? ELEVENLABS_MODEL_ID, ELEVENLABS_OUTPUT_FORMAT, beat.text])).digest("hex");

async function synthesizeBeat(options: SynthesisOptions, beat: NarrationBeat): Promise<{ pcm: Buffer; alignment: Alignment }> {
  const voiceId = options.voiceId ?? ELEVENLABS_VOICE_ID;
  const url = `${options.baseUrl ?? ELEVENLABS_BASE_URL}/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=${ELEVENLABS_OUTPUT_FORMAT}`;
  let response: Response;
  try {
    response = await options.fetch(url, {
      method: "POST",
      headers: { "xi-api-key": options.apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ text: beat.text, model_id: options.modelId ?? ELEVENLABS_MODEL_ID }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new ProviderError(`ElevenLabs request for beat ${beat.beatId} failed: ${errorMessage(error, options.env)}`, false);
  }
  if (!response.ok) {
    const body = errorMessage((await response.text().catch(() => "")).slice(0, 300), options.env);
    throw new ProviderError(`ElevenLabs answered ${response.status} for beat ${beat.beatId}${body === "" ? "" : `: ${body}`}`, response.status === 401 || response.status === 403 || response.status === 422);
  }
  const json = (await response.json()) as { audio_base64?: unknown; alignment?: Alignment | null };
  if (typeof json.audio_base64 !== "string" || json.alignment === undefined || json.alignment === null) {
    throw new ProviderError(`ElevenLabs returned no audio or no timing for beat ${beat.beatId}.`, false);
  }
  return { pcm: Buffer.from(json.audio_base64, "base64"), alignment: json.alignment };
}

/**
 * Synthesises each beat with the owner's voice, using the frozen narration text unchanged, and lays the audio on one timeline:
 * a beat's silent hold and the pause between beats follow it, as the kit's own `tts` does. The word timings come from the
 * provider's alignment, in the caption-words.v1 shape the kit's captions and planner already read.
 */
export async function synthesizeNarration(options: SynthesisOptions): Promise<SynthesisResult> {
  const pieces: Buffer[] = [];
  const words: CaptionWords["words"] = [];
  const beats: CaptionWords["beats"] = [];
  let clockMs = 0;
  let durationMs = 0;
  let characters = 0;
  for (const [index, beat] of options.beats.entries()) {
    const cacheKey = beatCacheKey(options, beat);
    let answer = options.cache?.read(cacheKey);
    if (answer === undefined) {
      options.beforeBeat?.(beat, index);
      answer = await synthesizeBeat(options, beat);
      options.cache?.write(cacheKey, answer);
    }
    const { pcm, alignment } = answer;
    const beatWords = alignWords(beat.text, alignment, clockMs);
    const audioMs = pcm16Milliseconds(pcm, ELEVENLABS_SAMPLE_RATE);
    const holdMs = beat.holdMs ?? 0;
    words.push(...beatWords);
    beats.push({ beatId: beat.beatId, startMs: clockMs, endMs: beatWords.at(-1)?.endMs ?? clockMs, text: beat.text });
    pieces.push(pcm);
    characters += beat.text.length;
    durationMs = clockMs + audioMs + holdMs;
    const gapMs = holdMs + (index === options.beats.length - 1 ? 0 : options.pauseMs);
    if (gapMs > 0) pieces.push(silencePcm16(gapMs, ELEVENLABS_SAMPLE_RATE));
    clockMs += audioMs + gapMs;
  }
  return {
    wav: pcm16ToWav(Buffer.concat(pieces), ELEVENLABS_SAMPLE_RATE),
    words: { schema: "caption-words.v1", language: options.language, durationMs: Math.round(durationMs), words, beats },
    characters,
  };
}
