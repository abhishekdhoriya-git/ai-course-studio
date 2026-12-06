import { createHash } from "node:crypto";
import { errorMessage } from "../core/redact.js";
import { ProviderError, type CaptionWords, type HttpFetch, type NarrationBeat, type SynthesisResult } from "./elevenlabs.js";
import { pcm16ToWav, silencePcm16 } from "./wav.js";

/** Voicebox's documented default: `python -m backend.main --host 127.0.0.1 --port 17493`. */
export const VOICEBOX_DEFAULT_URL = "http://localhost:17493";
export const VOICEBOX_URL_VARIABLE = "VOICEBOX_URL";
export const VOICEBOX_PROFILE_VARIABLE = "VOICEBOX_PROFILE_ID";
const REQUEST_TIMEOUT_MS = 30_000;
const GENERATION_TIMEOUT_MS = 600_000;
const POLL_MS = 1000;
/** Samples quieter than this (about 1% of full scale) count as silence when finding where the voice starts and stops. */
const SILENCE_THRESHOLD = 328;

export type VoiceboxAlignment = "weighted" | "transcribe";

/** Voicebox is not ready (not running, or the profile does not exist): the owner has to fix it outside this tool. */
export class VoiceboxSetupError extends Error {
  constructor(
    message: string,
    readonly remedy: string,
  ) {
    super(message);
  }
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The only servers this tool will talk to for local voice: this machine. Anything else is refused before a request is made. */
export function localVoiceboxUrl(value: string | undefined): string {
  const raw = (value ?? "").trim() === "" ? VOICEBOX_DEFAULT_URL : (value as string).trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new VoiceboxSetupError(`${VOICEBOX_URL_VARIABLE} "${raw}" is not a URL.`, `Set ${VOICEBOX_URL_VARIABLE} to something like ${VOICEBOX_DEFAULT_URL}.`);
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !LOCAL_HOSTS.has(url.hostname)) {
    throw new VoiceboxSetupError(`${VOICEBOX_URL_VARIABLE} "${raw}" is not a local address; this tool only talks to Voicebox on this machine (localhost or 127.0.0.1).`, `Run Voicebox on this machine and set ${VOICEBOX_URL_VARIABLE} to ${VOICEBOX_DEFAULT_URL}.`);
  }
  return `${url.protocol}//${url.host}`;
}

export interface PcmAudio {
  /** Mono 16-bit little-endian PCM. */
  pcm: Buffer;
  sampleRate: number;
}

/** Reads a WAV file (16- or 24-bit PCM, or 32-bit float; any channel count) into mono 16-bit PCM. */
export function wavToPcm16(wav: Uint8Array): PcmAudio {
  const buffer = Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength);
  if (buffer.length < 12 || buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
    throw new ProviderError("Voicebox returned audio that is not a WAV file; this tool reads WAV only.", false);
  }
  let format: { tag: number; channels: number; sampleRate: number; bits: number } | undefined;
  let data: Buffer | undefined;
  for (let at = 12; at + 8 <= buffer.length; ) {
    const id = buffer.toString("ascii", at, at + 4);
    const declared = buffer.readUInt32LE(at + 4);
    const size = Math.min(declared, buffer.length - at - 8);
    const body = buffer.subarray(at + 8, at + 8 + size);
    if (id === "fmt " && body.length >= 16) {
      let tag = body.readUInt16LE(0);
      if (tag === 0xfffe && body.length >= 26) tag = body.readUInt16LE(24);
      format = { tag, channels: body.readUInt16LE(2), sampleRate: body.readUInt32LE(4), bits: body.readUInt16LE(14) };
    } else if (id === "data") {
      data = body;
      break;
    }
    at += 8 + size + (size % 2);
  }
  if (format === undefined || data === undefined || format.channels < 1) throw new ProviderError("Voicebox returned a WAV file without usable audio.", false);
  const bytes = format.bits / 8;
  const frame = bytes * format.channels;
  const read = (offset: number): number => {
    if (format.tag === 1 && format.bits === 16) return data.readInt16LE(offset);
    if (format.tag === 1 && format.bits === 24) return data.readIntLE(offset, 3) / 256;
    if (format.tag === 3 && format.bits === 32) return Math.max(-1, Math.min(1, data.readFloatLE(offset))) * 32767;
    throw new ProviderError(`Voicebox returned WAV audio this tool cannot read (format ${format.tag}, ${format.bits}-bit).`, false);
  };
  const frames = Math.floor(data.length / frame);
  const pcm = Buffer.alloc(frames * 2);
  for (let index = 0; index < frames; index += 1) {
    let sum = 0;
    for (let channel = 0; channel < format.channels; channel += 1) sum += read(index * frame + channel * bytes);
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sum / format.channels))), index * 2);
  }
  return { pcm, sampleRate: format.sampleRate };
}

const pcmMs = (pcm: Buffer, sampleRate: number): number => (pcm.length / 2 / sampleRate) * 1000;

/** Where the voice starts and stops inside a beat's audio, found by amplitude, so the silence Voicebox leaves at either end is not spread over the words. */
export function voicedRangeMs(audio: PcmAudio): { startMs: number; endMs: number } {
  const samples = audio.pcm.length / 2;
  let first = -1;
  let last = -1;
  for (let index = 0; index < samples; index += 1) {
    if (Math.abs(audio.pcm.readInt16LE(index * 2)) > SILENCE_THRESHOLD) {
      if (first < 0) first = index;
      last = index;
    }
  }
  if (first < 0) return { startMs: 0, endMs: pcmMs(audio.pcm, audio.sampleRate) };
  return { startMs: (first / audio.sampleRate) * 1000, endMs: ((last + 1) / audio.sampleRate) * 1000 };
}

interface Span {
  text: string;
  weight: number;
}

/** The frozen words, each weighted by its length and by the pause its trailing punctuation usually brings. */
function weightedSpans(text: string): Span[] {
  return [...text.matchAll(/\S+/g)].map((match) => {
    const word = match[0];
    const letters = word.replace(/[^\p{L}\p{N}]/gu, "").length;
    const pause = /[.!?…]["')\]]*$/u.test(word) ? 4 : /[,;:\u2014\u2013]["')\]]*$/u.test(word) ? 2 : 0;
    return { text: word, weight: Math.max(1, letters) + pause };
  });
}

/** Lays the words across [startMs, endMs] in proportion to their weight; each word ends where the next begins. */
export function distributeWords(text: string, startMs: number, endMs: number, offsetMs: number): CaptionWords["words"] {
  const spans = weightedSpans(text);
  const total = spans.reduce((sum, span) => sum + span.weight, 0);
  const length = Math.max(0, endMs - startMs);
  let used = 0;
  let previousEnd = Math.round(offsetMs + startMs);
  return spans.map((span) => {
    const from = previousEnd;
    used += span.weight;
    const to = Math.max(from, Math.round(offsetMs + startMs + (length * used) / total));
    previousEnd = to;
    return { text: span.text, startMs: from, endMs: to };
  });
}

export interface VoiceboxOptions {
  baseUrl: string;
  profileId: string;
  fetch: HttpFetch;
  beats: readonly NarrationBeat[];
  language: string;
  pauseMs: number;
  /** `weighted` (default) needs nothing but the audio; `transcribe` also asks Voicebox's own local Whisper for word times. */
  align?: VoiceboxAlignment;
  env?: NodeJS.ProcessEnv;
  sleep?: (milliseconds: number) => Promise<void>;
  /** Called once per beat Voicebox has to voice (not for a beat answered from the cache). */
  beforeBeat?: (beat: NarrationBeat, index: number) => void;
  cache?: { read(key: string): PcmAudio | undefined; write(key: string, value: PcmAudio): void };
}

export interface VoiceboxResult extends SynthesisResult {
  sampleRate: number;
  timing: { alignment: VoiceboxAlignment; perBeat: Array<{ beatId: string; method: TimingMethod }> };
}

export type TimingMethod = "audio-length-weighted" | "whisper-words" | "whisper-span-weighted";

export const voiceboxCacheKey = (profileId: string, language: string, beat: NarrationBeat): string =>
  createHash("sha256").update(JSON.stringify(["voicebox", profileId, language, beat.text])).digest("hex");

const setupFor = (baseUrl: string, error: unknown, env?: NodeJS.ProcessEnv): VoiceboxSetupError =>
  new VoiceboxSetupError(`Voicebox is not reachable at ${baseUrl}: ${errorMessage(error, env)}`, `Start Voicebox on this machine (the app, or: python -m backend.main --host 127.0.0.1 --port 17493) and check ${VOICEBOX_URL_VARIABLE}.`);

async function request(options: VoiceboxOptions, path: string, init: RequestInit = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  return options.fetch(`${options.baseUrl}${path}`, { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
}

/** Confirms the server answers and has the owner's voice profile. Only localhost is contacted. */
export async function checkVoicebox(options: Pick<VoiceboxOptions, "baseUrl" | "profileId" | "fetch" | "env">): Promise<void> {
  let response: Response;
  try {
    response = await options.fetch(`${options.baseUrl}/profiles`, { redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    throw setupFor(options.baseUrl, error, options.env);
  }
  if (!response.ok) throw new VoiceboxSetupError(`Voicebox at ${options.baseUrl} answered ${response.status} to GET /profiles, so it does not look like a running Voicebox server.`, `Check ${VOICEBOX_URL_VARIABLE} and that Voicebox is running.`);
  const body = (await response.json().catch(() => undefined)) as unknown;
  const list = Array.isArray(body) ? body : Array.isArray((body as { profiles?: unknown } | undefined)?.profiles) ? ((body as { profiles: unknown[] }).profiles) : Array.isArray((body as { items?: unknown } | undefined)?.items) ? ((body as { items: unknown[] }).items) : [];
  const profiles = list.filter((entry): entry is { id: string; name?: string } => typeof entry === "object" && entry !== null && typeof (entry as { id?: unknown }).id === "string");
  if (!profiles.some((entry) => entry.id === options.profileId)) {
    const known = profiles.map((entry) => entry.name).filter((name) => typeof name === "string");
    throw new VoiceboxSetupError(
      `Voicebox has no voice profile with the id in ${VOICEBOX_PROFILE_VARIABLE}${known.length === 0 ? " (it has no profiles yet)" : ` (profiles it has: ${known.join(", ")})`}.`,
      `Create the cloned voice profile in Voicebox, copy its id (GET ${options.baseUrl}/profiles) and set ${VOICEBOX_PROFILE_VARIABLE}.`,
    );
  }
}

const parseEvents = (text: string): Array<{ status?: string; error?: string | null }> =>
  text
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .flatMap((line) => {
      try {
        return [JSON.parse(line.slice(5).trim()) as { status?: string; error?: string | null }];
      } catch {
        return [];
      }
    });

async function generateBeat(options: VoiceboxOptions, beat: NarrationBeat): Promise<PcmAudio> {
  let response: Response;
  try {
    response = await request(options, "/generate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: beat.text, profile_id: options.profileId, language: options.language }) });
  } catch (error) {
    throw setupFor(options.baseUrl, error, options.env);
  }
  if (response.status === 404) throw new VoiceboxSetupError(`Voicebox does not know the voice profile ${VOICEBOX_PROFILE_VARIABLE}.`, `Create the cloned voice profile in Voicebox and set ${VOICEBOX_PROFILE_VARIABLE} to its id.`);
  if (!response.ok) {
    const body = errorMessage((await response.text().catch(() => "")).slice(0, 300), options.env);
    throw new ProviderError(`Voicebox answered ${response.status} for beat ${beat.beatId}${body === "" ? "" : `: ${body}`}`, response.status < 500);
  }
  const started = (await response.json().catch(() => undefined)) as { id?: unknown; status?: unknown } | undefined;
  if (typeof started?.id !== "string") throw new ProviderError(`Voicebox returned no generation id for beat ${beat.beatId}.`, false);
  const id = started.id;

  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const deadline = Date.now() + GENERATION_TIMEOUT_MS;
  let status = typeof started.status === "string" ? started.status : "generating";
  while (status !== "completed") {
    if (status === "failed" || status === "not_found") break;
    if (Date.now() > deadline) throw new ProviderError(`Voicebox took longer than ${GENERATION_TIMEOUT_MS / 60_000} minutes to voice beat ${beat.beatId}.`, false);
    try {
      const stream = await request(options, `/generate/${encodeURIComponent(id)}/status`, {}, GENERATION_TIMEOUT_MS);
      const events = parseEvents(await stream.text());
      const last = events.at(-1);
      if (last?.status === "failed") throw new ProviderError(`Voicebox failed to voice beat ${beat.beatId}${last.error ? `: ${errorMessage(last.error, options.env)}` : ""}`, false);
      status = last?.status ?? status;
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw setupFor(options.baseUrl, error, options.env);
    }
    if (status !== "completed" && status !== "failed" && status !== "not_found") await sleep(POLL_MS);
  }
  if (status !== "completed") throw new ProviderError(`Voicebox ${status === "not_found" ? "lost" : "failed"} the generation for beat ${beat.beatId}.`, false);

  let audio: Response;
  try {
    audio = await request(options, `/audio/${encodeURIComponent(id)}`, {}, GENERATION_TIMEOUT_MS);
  } catch (error) {
    throw setupFor(options.baseUrl, error, options.env);
  }
  if (!audio.ok) throw new ProviderError(`Voicebox answered ${audio.status} when fetching the audio for beat ${beat.beatId}.`, false);
  return wavToPcm16(new Uint8Array(await audio.arrayBuffer()));
}

/** Asks Voicebox's own local Whisper for word times (`POST /transcribe`, `timestamps=words`). Any problem returns undefined and the caller falls back to weighting. */
async function whisperWords(options: VoiceboxOptions, audio: PcmAudio): Promise<Array<{ startMs: number; endMs: number }> | undefined> {
  try {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(pcm16ToWav(audio.pcm, audio.sampleRate))], { type: "audio/wav" }), "beat.wav");
    form.append("timestamps", "words");
    form.append("format", "json");
    form.append("language", options.language);
    const response = await request(options, "/transcribe", { method: "POST", body: form }, GENERATION_TIMEOUT_MS);
    if (!response.ok) return undefined;
    const body = (await response.json()) as { segments?: Array<{ words?: Array<{ start?: unknown; end?: unknown }> }> };
    const words = (body.segments ?? []).flatMap((segment) => segment.words ?? []);
    const timed = words.flatMap((word) => (typeof word.start === "number" && typeof word.end === "number" && word.end >= word.start ? [{ startMs: word.start * 1000, endMs: word.end * 1000 }] : []));
    return timed.length === 0 ? undefined : timed;
  } catch {
    return undefined;
  }
}

async function wordTimes(options: VoiceboxOptions, beat: NarrationBeat, audio: PcmAudio, offsetMs: number): Promise<{ words: CaptionWords["words"]; method: TimingMethod }> {
  if (options.align === "transcribe") {
    const heard = await whisperWords(options, audio);
    if (heard !== undefined) {
      const spans = weightedSpans(beat.text);
      if (heard.length === spans.length) {
        let previousEnd = 0;
        const words = spans.map((span, index) => {
          const word = heard[index] as { startMs: number; endMs: number };
          const startMs = Math.max(previousEnd, Math.round(word.startMs));
          const endMs = Math.max(startMs, Math.round(word.endMs));
          previousEnd = endMs;
          return { text: span.text, startMs: Math.round(offsetMs + startMs), endMs: Math.round(offsetMs + endMs) };
        });
        return { words, method: "whisper-words" };
      }
      return { words: distributeWords(beat.text, (heard[0] as { startMs: number }).startMs, (heard.at(-1) as { endMs: number }).endMs, offsetMs), method: "whisper-span-weighted" };
    }
  }
  const voiced = voicedRangeMs(audio);
  return { words: distributeWords(beat.text, voiced.startMs, voiced.endMs, offsetMs), method: "audio-length-weighted" };
}

/**
 * Voices each beat's frozen text with the owner's cloned Voicebox profile on this machine and lays the audio on one timeline,
 * exactly as the ElevenLabs adapter does (hold after the beat, pause between beats). Voicebox gives audio but no word alignment,
 * so the caption-words.v1 word times are estimated: by default from the audio itself (the exact length of each beat, with the
 * silence at either end trimmed, split across the words by character weight); with `align: "transcribe"`, from Voicebox's local Whisper.
 */
export async function synthesizeVoicebox(options: VoiceboxOptions): Promise<VoiceboxResult> {
  const pieces: Buffer[] = [];
  const words: CaptionWords["words"] = [];
  const beats: CaptionWords["beats"] = [];
  const perBeat: VoiceboxResult["timing"]["perBeat"] = [];
  let ready = false;
  let sampleRate: number | undefined;
  let clockMs = 0;
  let durationMs = 0;
  let characters = 0;
  for (const [index, beat] of options.beats.entries()) {
    const cacheKey = voiceboxCacheKey(options.profileId, options.language, beat);
    let audio = options.cache?.read(cacheKey);
    if (audio === undefined) {
      if (!ready) {
        await checkVoicebox(options);
        ready = true;
      }
      options.beforeBeat?.(beat, index);
      audio = await generateBeat(options, beat);
      options.cache?.write(cacheKey, audio);
    }
    if (sampleRate !== undefined && sampleRate !== audio.sampleRate) throw new ProviderError(`Voicebox changed sample rate between beats (${sampleRate} Hz, then ${audio.sampleRate} Hz).`, false);
    sampleRate = audio.sampleRate;
    const timed = await wordTimes(options, beat, audio, clockMs);
    const audioMs = pcmMs(audio.pcm, audio.sampleRate);
    const holdMs = beat.holdMs ?? 0;
    words.push(...timed.words);
    perBeat.push({ beatId: beat.beatId, method: timed.method });
    beats.push({ beatId: beat.beatId, startMs: clockMs, endMs: timed.words.at(-1)?.endMs ?? clockMs, text: beat.text });
    pieces.push(audio.pcm);
    characters += beat.text.length;
    durationMs = clockMs + audioMs + holdMs;
    const gapMs = holdMs + (index === options.beats.length - 1 ? 0 : options.pauseMs);
    if (gapMs > 0) pieces.push(silencePcm16(gapMs, audio.sampleRate));
    clockMs += audioMs + gapMs;
  }
  const rate = sampleRate ?? 24_000;
  return {
    wav: pcm16ToWav(Buffer.concat(pieces), rate),
    words: { schema: "caption-words.v1", language: options.language, durationMs: Math.round(durationMs), words, beats },
    characters,
    sampleRate: rate,
    timing: { alignment: options.align ?? "weighted", perBeat },
  };
}
