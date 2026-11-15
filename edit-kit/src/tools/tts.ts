import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { CAPTION_WORDS_SCHEMA, CaptionWordsSchema, type CaptionWords } from "../inputs/words-schema.js";
import { run } from "../media/binaries.js";
import { scratchRoot } from "../media/paths.js";
import { UsageError } from "../pairs/usage.js";
import { energyOnsets, frameLevelsDb16, readWavPcm16, resampleMono16, writeWavPcm16 } from "./wav.js";

/** `holdMs` is digital silence after the beat's last word, on top of the pause between beats (the planner keeps a scene through its hold). */
export const BeatsSchema = z.array(z.object({ beatId: z.string().min(1), text: z.string(), holdMs: z.int().min(0).max(10000).optional() })).min(1);
export type BeatInput = z.infer<typeof BeatsSchema>[number];

export const DEFAULT_VOICE = "Microsoft David Desktop";
export const OUTPUT_RATE = 48000;
const SAPI_RATE = 16000;
const HOP_MS = 5;
const LEAD_PAD_MS = 20;
const TAIL_PAD_MS = 40;
/** A word's audible end: the last 5 ms frame at or above this level. */
const END_THRESHOLD_DB = -66;
/** SAPI renders digital silence between words with a roughly -88 dBFS pre-roll; speech is audible well above -70. */
export const ONSET_THRESHOLD_DB = -70;
export const ONSET_TOLERANCE_MS = 60;

export interface TtsOptions {
  beats: BeatInput[];
  voice: string;
  rate: number;
  pauseMs: number;
  outDir: string;
  host?: string | undefined;
}

export interface TimingRow {
  text: string;
  startMs: number;
  onsetMs: number | null;
  deltaMs: number | null;
}

export interface TimingCheck {
  toleranceMs: number;
  thresholdDb: number;
  rows: TimingRow[];
  checked: number;
  within: number;
  maxAbsDeltaMs: number;
}

export interface TtsResult {
  wavPath: string;
  wordsPath: string;
  words: CaptionWords;
  voice: string;
  timingCheck: TimingCheck;
}

/** Blank-line separated paragraphs become beats p01, p02, ... */
export function beatsFromText(text: string): BeatInput[] {
  const paragraphs = text.replace(/^\uFEFF/, "").split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter((p) => p !== "");
  return paragraphs.map((paragraph, i) => ({ beatId: `p${String(i + 1).padStart(2, "0")}`, text: paragraph }));
}

interface Event {
  charPosition: number;
  charCount: number;
  ms: number;
}

interface SapiBeat {
  voice: string;
  culture: string;
  events: Event[];
}

async function speak(beatsFile: string, dir: string, voice: string, rate: number, host: string | undefined): Promise<string> {
  const script = fileURLToPath(new URL("./sapi-synth.ps1", import.meta.url));
  const hosts = host === undefined ? ["powershell.exe", "pwsh.exe"] : [host];
  let notFound = "";
  for (const candidate of hosts) {
    let result: Awaited<ReturnType<typeof run>>;
    try {
      result = await run(candidate, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-BeatsFile", beatsFile, "-OutDir", dir, "-Voice", voice, "-Rate", String(rate)]);
    } catch {
      continue;
    }
    if (result.code === 0) return result.stdout.toString("utf8");
    if (result.code === 3) {
      notFound = result.stderr.trim();
      continue;
    }
    throw new Error(`SAPI synthesis failed (${candidate}, exit ${result.code}): ${result.stderr.trim()}`);
  }
  throw notFound !== "" ? new UsageError(notFound) : new Error("no PowerShell host could run the SAPI script (this needs Windows with powershell.exe)");
}

function parseSapi(stdout: string, count: number): SapiBeat[] {
  const beats: SapiBeat[] = Array.from({ length: count }, () => ({ voice: "", culture: "en-US", events: [] }));
  for (const line of stdout.split(/\r?\n/)) {
    const parts = line.split("\t");
    const beat = beats[Number(parts[1])];
    if (beat === undefined) continue;
    if (parts[0] === "B") {
      beat.voice = parts[2] ?? "";
      beat.culture = parts[3] ?? "en-US";
    } else if (parts[0] === "W") {
      beat.events.push({ charPosition: Number(parts[2]), charCount: Number(parts[3]), ms: Number(parts[4]) / 10000 });
    }
  }
  return beats;
}

/** Whitespace-delimited tokens (punctuation kept) timed by the first word event that falls inside each one. */
function wordsFromEvents(text: string, events: readonly Event[]): { text: string; startMs: number }[] {
  const words: { text: string; startMs: number }[] = [];
  for (const match of text.matchAll(/\S+/g)) {
    const from = match.index ?? 0;
    const to = from + match[0].length;
    const inside = events.filter((e) => e.charPosition >= from && e.charPosition < to);
    if (inside.length > 0) words.push({ text: match[0], startMs: Math.min(...inside.map((e) => e.ms)) });
  }
  return words;
}

function wordEnd(levels: readonly number[], startMs: number, limitMs: number): number {
  const first = Math.floor(startMs / HOP_MS);
  for (let f = Math.min(levels.length - 1, Math.ceil(limitMs / HOP_MS) - 1); f >= first; f--) {
    if ((levels[f] ?? -120) >= END_THRESHOLD_DB) return Math.max(startMs + 10, Math.min(limitMs, (f + 1) * HOP_MS));
  }
  return Math.min(limitMs, startMs + 40);
}

/**
 * Compares each word that follows a pause (at least 80 ms after the previous word's audible end, or the first word)
 * with the nearest energy onset in the audio (5 ms RMS frames crossing -70 dBFS after 60 ms below it).
 */
export function checkWordOnsets(words: readonly { text: string; startMs: number; endMs: number }[], samples16k: Int16Array): TimingCheck {
  const levels = frameLevelsDb16(samples16k, SAPI_RATE, HOP_MS);
  const onsets = energyOnsets(levels, HOP_MS, ONSET_THRESHOLD_DB, 60);
  const rows: TimingRow[] = [];
  words.forEach((word, i) => {
    const previousEnd = i === 0 ? Number.NEGATIVE_INFINITY : (words[i - 1]?.endMs ?? 0);
    if (word.startMs - previousEnd < 80) return;
    let nearest: number | null = null;
    for (const onset of onsets) if (nearest === null || Math.abs(onset - word.startMs) < Math.abs(nearest - word.startMs)) nearest = onset;
    rows.push({ text: word.text, startMs: word.startMs, onsetMs: nearest, deltaMs: nearest === null ? null : nearest - word.startMs });
  });
  const within = rows.filter((r) => r.deltaMs !== null && Math.abs(r.deltaMs) <= ONSET_TOLERANCE_MS).length;
  const maxAbsDeltaMs = rows.reduce((max, r) => Math.max(max, r.deltaMs === null ? Number.POSITIVE_INFINITY : Math.abs(r.deltaMs)), 0);
  return { toleranceMs: ONSET_TOLERANCE_MS, thresholdDb: ONSET_THRESHOLD_DB, rows, checked: rows.length, within, maxAbsDeltaMs };
}

/** Synthesises the beats with a local SAPI voice into narration.wav (48 kHz, 16-bit, mono) and words.json (caption-words.v1). */
export async function synthesize(options: TtsOptions): Promise<TtsResult> {
  const beats = BeatsSchema.parse(options.beats).map((b) => ({ beatId: b.beatId, text: b.text.replace(/\s+/g, " ").trim(), holdMs: b.holdMs ?? 0 }));
  if (new Set(beats.map((b) => b.beatId)).size !== beats.length) throw new UsageError("beatId values must be unique");
  const empty = beats.find((b) => b.text === "");
  if (empty !== undefined) throw new UsageError(`beat "${empty.beatId}" has no text`);
  if (!Number.isInteger(options.rate) || options.rate < -5 || options.rate > 5) throw new UsageError("--rate must be an integer from -5 to 5");
  if (!Number.isInteger(options.pauseMs) || options.pauseMs < 0 || options.pauseMs > 10000) throw new UsageError("--pause-ms must be an integer from 0 to 10000");

  await mkdir(join(scratchRoot(), "tts"), { recursive: true });
  const work = await mkdtemp(join(scratchRoot(), "tts", "tmp-"));
  try {
    const beatsFile = join(work, "beats.txt");
    await writeFile(beatsFile, `${beats.map((b) => Buffer.from(b.text, "utf8").toString("base64")).join("\n")}\n`, "utf8");
    const sapi = parseSapi(await speak(beatsFile, work, options.voice, options.rate, options.host), beats.length);

    const parts: Int16Array[] = [];
    const words: { text: string; startMs: number; endMs: number }[] = [];
    const beatRows: { beatId: string; startMs: number; endMs: number; text: string }[] = [];
    let offsetMs = 0;
    let samplesSoFar = 0;
    for (const [i, beat] of beats.entries()) {
      const info = sapi[i] as SapiBeat;
      const audio = readWavPcm16(await readFile(join(work, `beat-${String(i).padStart(4, "0")}.wav`)));
      if (audio.sampleRate !== SAPI_RATE || audio.channels !== 1) throw new Error(`SAPI wrote ${audio.sampleRate} Hz x ${audio.channels} for beat "${beat.beatId}", expected ${SAPI_RATE} Hz mono`);
      const levels = frameLevelsDb16(audio.samples, SAPI_RATE, HOP_MS);
      const raw = wordsFromEvents(beat.text, info.events);
      const last = raw[raw.length - 1];
      if (raw.length === 0 || last === undefined || raw[0] === undefined) throw new Error(`SAPI reported no words for beat "${beat.beatId}"`);
      const totalMs = Math.floor(audio.samples.length / (SAPI_RATE / 1000));
      let loudestEndMs = totalMs;
      for (let f = levels.length - 1; f >= 0; f--) {
        if ((levels[f] ?? -120) >= END_THRESHOLD_DB) {
          loudestEndMs = (f + 1) * HOP_MS;
          break;
        }
      }
      const trimStart = Math.max(0, Math.floor(raw[0].startMs - LEAD_PAD_MS));
      const trimEnd = Math.min(totalMs, Math.ceil(Math.max(loudestEndMs, last.startMs + 40) + TAIL_PAD_MS));
      const segment = audio.samples.subarray(trimStart * (SAPI_RATE / 1000), trimEnd * (SAPI_RATE / 1000));
      const beatEnd = offsetMs + (trimEnd - trimStart);
      raw.forEach((word, w) => {
        const limit = raw[w + 1]?.startMs ?? totalMs;
        words.push({ text: word.text, startMs: offsetMs + word.startMs - trimStart, endMs: Math.min(beatEnd, offsetMs + wordEnd(levels, word.startMs, limit) - trimStart) });
      });
      beatRows.push({ beatId: beat.beatId, startMs: offsetMs, endMs: beatEnd, text: beat.text });
      parts.push(segment);
      samplesSoFar += segment.length;
      const lastOne = i === beats.length - 1;
      const silenceMs = beat.holdMs + (lastOne ? 0 : options.pauseMs);
      if (!lastOne || silenceMs > 0) {
        const silence = silenceMs * (SAPI_RATE / 1000);
        parts.push(new Int16Array(silence));
        samplesSoFar += silence;
      }
      offsetMs = beatEnd + silenceMs;
    }
    const narration16 = new Int16Array(samplesSoFar);
    let cursor = 0;
    for (const part of parts) {
      narration16.set(part, cursor);
      cursor += part.length;
    }
    const durationMs = Math.round(narration16.length / (SAPI_RATE / 1000));
    const rounded = words.map((w) => ({ text: w.text, startMs: Math.round(w.startMs), endMs: Math.min(durationMs, Math.max(Math.round(w.startMs), Math.round(w.endMs))) }));
    const document = CaptionWordsSchema.parse({
      schema: CAPTION_WORDS_SCHEMA,
      language: (sapi[0] as SapiBeat).culture,
      durationMs,
      words: rounded,
      beats: beatRows,
    });
    const narration = writeWavPcm16(await resampleMono16(narration16, SAPI_RATE, OUTPUT_RATE), OUTPUT_RATE);
    const out = resolve(options.outDir);
    await mkdir(out, { recursive: true });
    const wavPath = join(out, "narration.wav");
    const wordsPath = join(out, "words.json");
    await writeFile(wavPath, narration);
    await writeFile(wordsPath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
    return { wavPath, wordsPath, words: document, voice: (sapi[0] as SapiBeat).voice, timingCheck: checkWordOnsets(document.words, narration16) };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
