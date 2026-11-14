import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { ffmpeg, spawnFfmpeg } from "../media/binaries.js";
import { distStats, durStatsFromMs, median, percentile, round } from "./stats.js";

export interface Interval {
  startS: number;
  endS: number;
}

export const SILENCE_THRESHOLDS = [
  { id: "s35", db: -35 },
  { id: "s50", db: -50 },
] as const;
export const SILENCE_MIN_S = 0.25;
const HOP = 441;
const SR = 22050;
export const HOP_S = HOP / SR;
const NFFT = 1024;

export interface LoudnessPass {
  integratedLufs: number | null;
  lra: number | null;
  lraLow: number | null;
  lraHigh: number | null;
  truePeakDbfs: number | null;
  momentary: Float32Array;
  shortTerm: Float32Array;
  silence: Record<string, Interval[]>;
}

function num(text: string | undefined): number {
  if (text === undefined) return Number.NaN;
  if (text.includes("inf")) return -120;
  return Number(text);
}

export function parseEbur128(text: string): Omit<LoudnessPass, "silence"> {
  const m: number[] = [];
  const s: number[] = [];
  const re = /t:\s*([0-9.]+)\s+TARGET:\S+\s+LUFS\s+M:\s*(\S+)\s+S:\s*(\S+)\s+I:\s*(\S+)\s+LUFS\s+LRA:\s*(\S+)\s+LU/g;
  for (const match of text.matchAll(re)) {
    const idx = Math.round(Number(match[1]) / 0.1) - 1;
    if (idx < 0) continue;
    m[idx] = num(match[2]);
    s[idx] = num(match[3]);
  }
  const length = m.length;
  const momentary = new Float32Array(length).fill(-120);
  const shortTerm = new Float32Array(length).fill(-120);
  for (let i = 0; i < length; i++) {
    if (m[i] !== undefined) momentary[i] = m[i]!;
    if (s[i] !== undefined) shortTerm[i] = s[i]!;
  }
  const at = text.lastIndexOf("Summary:");
  const tail = at >= 0 ? text.slice(at) : "";
  const pick = (pattern: RegExp): number | null => {
    const found = pattern.exec(tail);
    return found === null ? null : Number(found[1]);
  };
  return {
    integratedLufs: pick(/Integrated loudness:\s*\r?\n\s*I:\s*(-?[0-9.]+)\s*LUFS/),
    lra: pick(/Loudness range:\s*\r?\n\s*LRA:\s*(-?[0-9.]+)\s*LU/),
    lraLow: pick(/LRA low:\s*(-?[0-9.]+)\s*LUFS/),
    lraHigh: pick(/LRA high:\s*(-?[0-9.]+)\s*LUFS/),
    truePeakDbfs: pick(/True peak:\s*\r?\n\s*Peak:\s*(-?[0-9.]+)\s*dBFS/),
    momentary,
    shortTerm,
  };
}

export function parseSilence(text: string, windowS: number): Record<string, Interval[]> {
  const groups = new Map<string, { list: Interval[]; open: number | null }>();
  const re = /\[silencedetect @ ([0-9a-fA-F]+)\]\s+silence_(start|end):\s*(-?[0-9.e+-]+)/g;
  for (const match of text.matchAll(re)) {
    const g = groups.get(match[1]!) ?? { list: [], open: null };
    groups.set(match[1]!, g);
    const value = Number(match[3]);
    if (match[2] === "start") g.open = Math.max(0, value);
    else {
      g.list.push({ startS: g.open ?? 0, endS: Math.min(windowS, value) });
      g.open = null;
    }
  }
  // The filter instances are only distinguishable by address; silence at -50 dB is a subset of silence at -35 dB,
  // so the instance with more silent time is the -35 dB one.
  const total = (list: Interval[]): number => list.reduce((u, iv) => u + (iv.endS - iv.startS), 0);
  const ordered = [...groups.values()]
    .map((g) => {
      if (g.open !== null) g.list.push({ startS: g.open, endS: windowS });
      return g.list;
    })
    .sort((a, b) => total(b) - total(a));
  const out: Record<string, Interval[]> = {};
  SILENCE_THRESHOLDS.forEach((t, i) => {
    out[t.id] = ordered[i] ?? [];
  });
  return out;
}

export async function loudnessPass(file: string, startS: number, durationS: number): Promise<LoudnessPass> {
  const filter = `ebur128=peak=true,${SILENCE_THRESHOLDS.map((t) => `silencedetect@${t.id}=n=${t.db}dB:d=${SILENCE_MIN_S}`).join(",")}`;
  const result = await ffmpeg(["-nostats", "-ss", startS.toFixed(3), "-t", durationS.toFixed(3), "-i", file, "-vn", "-af", filter, "-f", "null", "-"]);
  return { ...parseEbur128(result.stderr), silence: parseSilence(result.stderr, durationS) };
}

class Fft {
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly rev: Uint32Array;
  constructor(private readonly n: number) {
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((-2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((-2 * Math.PI * i) / n);
    }
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
  }
  transform(re: Float64Array, im: Float64Array): void {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i]!;
      if (j > i) {
        const tr = re[i]!;
        re[i] = re[j]!;
        re[j] = tr;
        const ti = im[i]!;
        im[i] = im[j]!;
        im[j] = ti;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = this.cos[k * step]!;
          const wi = this.sin[k * step]!;
          const a = start + k;
          const b = a + half;
          const tr = re[b]! * wr - im[b]! * wi;
          const ti = re[b]! * wi + im[b]! * wr;
          re[b] = re[a]! - tr;
          im[b] = im[a]! - ti;
          re[a] = re[a]! + tr;
          im[a] = im[a]! + ti;
        }
      }
    }
  }
}

async function* blocks(stream: Readable, size: number): AsyncGenerator<Buffer> {
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  for await (const chunk of stream) {
    let buffer = chunk as Buffer;
    if (pendingBytes > 0) {
      pending.push(buffer);
      pendingBytes += buffer.length;
      if (pendingBytes < size) continue;
      buffer = Buffer.concat(pending, pendingBytes);
      pending = [];
      pendingBytes = 0;
    }
    let offset = 0;
    while (buffer.length - offset >= size) {
      yield buffer.subarray(offset, offset + size);
      offset += size;
    }
    if (offset < buffer.length) {
      pending.push(buffer.subarray(offset));
      pendingBytes = buffer.length - offset;
    }
  }
}

export interface AudioFeatures {
  hopS: number;
  frames: number;
  rmsDb: Float32Array;
  flat: Float32Array;
  fluxLow: Float32Array;
  sideMidDb: Float32Array;
}

/** One streaming pass over 22.05 kHz stereo PCM: 20 ms RMS (dBFS), spectral flatness, low-band flux, side/mid ratio. */
export async function decodeAudioFeatures(file: string, startS: number, durationS: number, cacheDir: string): Promise<AudioFeatures> {
  const metaPath = join(cacheDir, "audio.json");
  const dataPath = join(cacheDir, "audio.f32");
  const unpack = (all: Float32Array, n: number): AudioFeatures => ({ hopS: HOP_S, frames: n, rmsDb: all.subarray(0, n), flat: all.subarray(n, 2 * n), fluxLow: all.subarray(2 * n, 3 * n), sideMidDb: all.subarray(3 * n, 4 * n) });
  if (existsSync(metaPath) && existsSync(dataPath)) {
    const n = (JSON.parse(readFileSync(metaPath, "utf8")) as { frames: number }).frames;
    const raw = readFileSync(dataPath);
    if (raw.byteLength === n * 16) return unpack(new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)), n);
  }
  const child = spawnFfmpeg(["-loglevel", "error", "-nostats", "-ss", startS.toFixed(3), "-t", durationS.toFixed(3), "-i", file, "-vn", "-ac", "2", "-ar", String(SR), "-f", "f32le", "pipe:1"]);
  const errors: Buffer[] = [];
  child.stderr.on("data", (c: Buffer) => errors.push(c));
  const closed = new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });
  const capacity = Math.ceil(durationS / HOP_S) + 64;
  const rms = new Float32Array(capacity);
  const flat = new Float32Array(capacity);
  const fluxLow = new Float32Array(capacity);
  const sideMid = new Float32Array(capacity);
  const fft = new Fft(NFFT);
  const hann = new Float64Array(NFFT);
  for (let i = 0; i < NFFT; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (NFFT - 1));
  const ring = new Float64Array(NFFT);
  const re = new Float64Array(NFFT);
  const im = new Float64Array(NFFT);
  const binHz = SR / NFFT;
  const bandEdges: number[] = [];
  for (let b = 0; b <= 24; b++) bandEdges.push(Math.max(1, Math.round((100 * 100 ** (b / 24)) / binHz)));
  const prevBands = new Float64Array(24);
  const flatLo = Math.round(200 / binHz);
  const flatHi = Math.round(6000 / binHz);
  let frames = 0;
  for await (const block of blocks(child.stdout, HOP * 8)) {
    if (frames >= capacity) break;
    const samples = new Float32Array(block.buffer.slice(block.byteOffset, block.byteOffset + block.length));
    let sl = 0;
    let sr = 0;
    let sm = 0;
    let ss = 0;
    ring.copyWithin(0, HOP);
    for (let i = 0; i < HOP; i++) {
      const l = samples[2 * i]!;
      const r = samples[2 * i + 1]!;
      sl += l * l;
      sr += r * r;
      const mid = (l + r) / 2;
      const side = (l - r) / 2;
      sm += mid * mid;
      ss += side * side;
      ring[NFFT - HOP + i] = mid;
    }
    rms[frames] = 10 * Math.log10((sl + sr) / (2 * HOP) + 1e-12);
    sideMid[frames] = 10 * Math.log10((ss + 1e-12) / (sm + 1e-12));
    for (let i = 0; i < NFFT; i++) {
      re[i] = ring[i]! * hann[i]!;
      im[i] = 0;
    }
    fft.transform(re, im);
    let logSum = 0;
    let linSum = 0;
    for (let k = flatLo; k < flatHi; k++) {
      const p = re[k]! * re[k]! + im[k]! * im[k]! + 1e-12;
      logSum += Math.log(p);
      linSum += p;
    }
    flat[frames] = Math.exp(logSum / (flatHi - flatLo)) / (linSum / (flatHi - flatLo));
    let flux = 0;
    for (let b = 0; b < 24; b++) {
      let e = 1e-10;
      for (let k = bandEdges[b]!; k < Math.max(bandEdges[b]! + 1, bandEdges[b + 1]!); k++) e += re[k]! * re[k]! + im[k]! * im[k]!;
      const db = 10 * Math.log10(e);
      if (b < 8) flux += Math.max(0, db - prevBands[b]!);
      prevBands[b] = db;
    }
    fluxLow[frames] = frames === 0 ? 0 : flux / 8;
    frames++;
  }
  const code = await closed;
  if (code !== 0) throw new Error(`ffmpeg audio decode exited ${code}: ${Buffer.concat(errors).toString("utf8").split(/\r?\n/).slice(-4).join(" ")}`);
  const all = new Float32Array(frames * 4);
  all.set(rms.subarray(0, frames), 0);
  all.set(flat.subarray(0, frames), frames);
  all.set(fluxLow.subarray(0, frames), 2 * frames);
  all.set(sideMid.subarray(0, frames), 3 * frames);
  writeFileSync(dataPath, Buffer.from(all.buffer));
  writeFileSync(metaPath, JSON.stringify({ frames, hopS: HOP_S, sampleRate: SR }));
  return unpack(all, frames);
}

export class AudioSession {
  private loudPromise: Promise<LoudnessPass> | null = null;
  private featPromise: Promise<AudioFeatures> | null = null;
  constructor(
    readonly file: string,
    readonly startS: number,
    readonly durationS: number,
    readonly cacheDir: string,
  ) {}
  loud(): Promise<LoudnessPass> {
    this.loudPromise ??= loudnessPass(this.file, this.startS, this.durationS);
    return this.loudPromise;
  }
  feats(): Promise<AudioFeatures> {
    this.featPromise ??= decodeAudioFeatures(this.file, this.startS, this.durationS, this.cacheDir);
    return this.featPromise;
  }
}

function energyMean(values: ArrayLike<number>): number {
  let s = 0;
  let c = 0;
  for (let i = 0; i < values.length; i++) {
    if (values[i]! <= -70) continue;
    s += 10 ** (values[i]! / 10);
    c++;
  }
  return c === 0 ? Number.NaN : 10 * Math.log10(s / c);
}

function gatedLufs(values: number[]): number {
  const absGated = values.filter((v) => v > -70);
  if (absGated.length === 0) return Number.NaN;
  const rel = energyMean(absGated) - 10;
  return energyMean(absGated.filter((v) => v > rel));
}

export function measureLoudness(loud: LoudnessPass, startS: number, classAt: ((tAbs: number) => string | null) | null): Record<string, unknown> {
  const blocksPer10 = 100;
  const per10: number[] = [];
  for (let i = 0; i + 1 <= loud.shortTerm.length; i += blocksPer10) per10.push(round(energyMean(loud.shortTerm.subarray(i, Math.min(loud.shortTerm.length, i + blocksPer10))), 2));
  const byClass: Record<string, number[]> = {};
  if (classAt !== null) {
    for (let i = 0; i < loud.momentary.length; i++) {
      const cls = classAt(startS + (i + 1) * 0.1 - 0.2);
      if (cls === null) continue;
      (byClass[cls] ??= []).push(loud.momentary[i]!);
    }
  }
  const perClass: Record<string, unknown> = {};
  for (const [cls, values] of Object.entries(byClass)) perClass[cls] = { seconds: round(values.length * 0.1, 1), integratedLufs: round(gatedLufs(values), 2), momentaryMedianLufs: round(median(values.filter((v) => v > -70)), 2) };
  let maxM = -120;
  let maxS = -120;
  for (let i = 0; i < loud.momentary.length; i++) {
    maxM = Math.max(maxM, loud.momentary[i]!);
    maxS = Math.max(maxS, loud.shortTerm[i]!);
  }
  return {
    method: "ffmpeg ebur128 (EBU R128 / ITU-R BS.1770-4) with true-peak, 100 ms readings; per-class values re-gate the momentary readings (-70 LUFS absolute, -10 LU relative) inside shots of the class",
    unit: "LUFS, LU, dBFS (true peak)",
    integratedLufs: loud.integratedLufs,
    lra: loud.lra,
    lraLowLufs: loud.lraLow,
    lraHighLufs: loud.lraHigh,
    truePeakDbfs: loud.truePeakDbfs,
    maxMomentaryLufs: round(maxM, 1),
    maxShortTermLufs: round(maxS, 1),
    shortTermPer10s: { blockS: 10, valuesLufs: per10 },
    perClass,
    confidence: "high",
    limits: ["Source is HE-AAC ~48 kbps: codec band-limiting changes loudness by a few tenths of a LU at most.", "Per-class loudness is approximate: momentary 400 ms windows straddling a class change are assigned by their centre."],
  };
}

function framesIn(f: AudioFeatures, iv: Interval, trimS: number): [number, number] {
  const a = Math.max(0, Math.floor((iv.startS + trimS) / f.hopS));
  const b = Math.min(f.frames, Math.floor((iv.endS - trimS) / f.hopS));
  return [a, b];
}

/** Syllable-nuclei proxy (intensity peaks with a >=2 dB dip, after de Jong & Wempe 2009); error is roughly +-25 %. */
export function syllableNuclei(rmsDb: Float32Array, from: number, to: number, floorDb: number): number {
  const smooth = new Float32Array(to - from);
  for (let i = from; i < to; i++) {
    let s = 0;
    let c = 0;
    for (let k = -1; k <= 1; k++) {
      const j = i + k;
      if (j >= from && j < to) {
        s += rmsDb[j]!;
        c++;
      }
    }
    smooth[i - from] = s / c;
  }
  let count = 0;
  let lastPeak = -1e9;
  let minSince = 1e9;
  for (let i = 3; i < smooth.length - 3; i++) {
    const v = smooth[i]!;
    if (v < floorDb) continue;
    let isPeak = true;
    for (let k = -3; k <= 3; k++) if (k !== 0 && smooth[i + k]! > v) isPeak = false;
    minSince = Math.min(minSince, v);
    if (isPeak && (lastPeak < -1e8 || lastPeak - minSince >= 2 || v - minSince >= 2)) {
      count++;
      lastPeak = v;
      minSince = v;
    }
  }
  return count;
}

export function measureSpeech(loud: LoudnessPass, f: AudioFeatures, fps: number, durationS: number): Record<string, unknown> {
  const out: Record<string, unknown> = {
    method: "ffmpeg silencedetect at two absolute thresholds (min 0.25 s) plus own 20 ms RMS series (22.05 kHz stereo power mean, dBFS) for noise floor and speech level",
    unit: "seconds, ms+frames, dBFS RMS",
    minPauseS: SILENCE_MIN_S,
  };
  const thresholds: Record<string, unknown> = {};
  for (const t of SILENCE_THRESHOLDS) {
    const list = loud.silence[t.id] ?? [];
    const lengthsMs = list.map((iv) => (iv.endS - iv.startS) * 1000);
    const total = lengthsMs.reduce((u, v) => u + v, 0) / 1000;
    thresholds[`${t.db}dB`] = { thresholdDb: t.db, pauses: list.length, silentSeconds: round(total, 2), speechRatio: round(1 - total / durationS, 4), pausesPerMinute: round(list.length / (durationS / 60), 2), pauseLength: durStatsFromMs(lengthsMs, fps) };
  }
  out["thresholds"] = thresholds;
  const main = loud.silence["s35"] ?? [];
  const pauseRms: number[] = [];
  const pauseFlat: number[] = [];
  const inPause = new Uint8Array(f.frames);
  for (const iv of main) {
    const [a, b] = framesIn(f, iv, 0.06);
    for (let i = a; i < b; i++) {
      pauseRms.push(f.rmsDb[i]!);
      pauseFlat.push(f.flat[i]!);
    }
    const [a2, b2] = framesIn(f, iv, 0);
    for (let i = a2; i < b2; i++) inPause[i] = 1;
  }
  const speechRms: number[] = [];
  for (let i = 0; i < f.frames; i++) if (inPause[i] === 0) speechRms.push(f.rmsDb[i]!);
  const floorDb = percentile(f.rmsDb, 0.1);
  let vad = 0;
  for (let i = 0; i < f.frames; i++) if (f.rmsDb[i]! > floorDb + 12) vad++;
  out["noiseFloorInPausesDbfs"] = pauseRms.length > 0 ? { frames20ms: pauseRms.length, medianDb: round(median(pauseRms), 1), p10Db: round(percentile(pauseRms, 0.1), 1), p90Db: round(percentile(pauseRms, 0.9), 1), energyMeanDb: round(10 * Math.log10(pauseRms.reduce((u, v) => u + 10 ** (v / 10), 0) / pauseRms.length), 1) } : null;
  out["speechLevelDbfs"] = { medianDb: round(median(speechRms), 1), p90Db: round(percentile(speechRms, 0.9), 1) };
  out["energyVad"] = { floorDb: round(floorDb, 1), marginDb: 12, speechRatio: round(vad / Math.max(1, f.frames), 4) };
  const speakingThreshold = median(speechRms) - 20;
  const windows: Record<string, unknown>[] = [];
  const spans: [number, number][] = durationS >= 480 ? [0.25, 0.5, 0.75].map((q) => [Math.floor((q * durationS) / f.hopS), Math.floor((q * durationS + 120) / f.hopS)] as [number, number]) : [[0, f.frames]];
  let allSyll = 0;
  for (const [a, b0] of spans) {
    const b = Math.min(b0, f.frames);
    const syll = syllableNuclei(f.rmsDb, a, b, speakingThreshold);
    let speaking = 0;
    for (let i = a; i < b; i++) if (inPause[i] === 0) speaking++;
    const spanS = (b - a) * f.hopS;
    const rate = syll / Math.max(0.1, spanS);
    allSyll += syll;
    windows.push({ startS: round(a * f.hopS, 1), seconds: round(spanS, 1), syllablesPerSecond: round(rate, 2), articulationSyllablesPerSecond: round(syll / Math.max(0.1, speaking * f.hopS), 2), wordsPerMinute: round((rate * 60) / 1.45, 0) });
  }
  const spanTotal = spans.reduce((u, [a, b]) => u + (Math.min(b, f.frames) - a) * f.hopS, 0);
  const wpm = (allSyll / Math.max(0.1, spanTotal)) * (60 / 1.45);
  out["speakingRate"] = {
    method: "syllable-nuclei proxy on the 20 ms intensity envelope (peaks >= 2 dB above the intervening dip), words = syllables / 1.45; speech recognition was NOT run",
    windows,
    wordsPerMinute: { value: round(wpm, 0), low: round(wpm * 0.75, 0), high: round(wpm * 1.25, 0) },
    confidence: "low",
    limits: ["Intensity-peak counting is typically within +-25 % of a manual syllable count and the 1.45 syllables/word figure is a general-English average.", "Not cross-checked with a recogniser (optional step skipped)."],
  };
  out["confidence"] = "high";
  out["limits"] = ["Absolute silence thresholds assume a normalised mix; a very quiet or very loud recording shifts the speech ratio.", "Pauses shorter than 0.25 s (breaths, word gaps) are not counted."];
  return out;
}

function autocorrPeak(x: Float32Array, lagMin: number, lagMax: number): { lag: number; peak: number; confidence: number } {
  const n = x.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[i]!;
  mean /= Math.max(1, n);
  let r0 = 0;
  for (let i = 0; i < n; i++) r0 += (x[i]! - mean) ** 2;
  if (r0 <= 0 || n < lagMax * 4) return { lag: 0, peak: 0, confidence: 0 };
  const r: number[] = [];
  let best = lagMin;
  for (let lag = lagMin; lag <= lagMax; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += (x[i]! - mean) * (x[i + lag]! - mean);
    r.push(s / r0);
    if (r[r.length - 1]! > r[best - lagMin]!) best = lag;
  }
  const avg = r.reduce((u, v) => u + v, 0) / r.length;
  return { lag: best, peak: r[best - lagMin]!, confidence: r[best - lagMin]! - avg };
}

export function measureMusic(loud: LoudnessPass, f: AudioFeatures): Record<string, unknown> {
  const main = loud.silence["s35"] ?? [];
  const pauseRms: number[] = [];
  const pauseFlat: number[] = [];
  const pauseSide: number[] = [];
  const inPause = new Uint8Array(f.frames);
  for (const iv of main) {
    const [a, b] = framesIn(f, iv, 0.06);
    for (let i = a; i < b; i++) {
      pauseRms.push(f.rmsDb[i]!);
      pauseFlat.push(f.flat[i]!);
      pauseSide.push(f.sideMidDb[i]!);
    }
    const [a2, b2] = framesIn(f, iv, 0);
    for (let i = a2; i < b2; i++) inPause[i] = 1;
  }
  const speechFlat: number[] = [];
  const speechSide: number[] = [];
  for (let i = 0; i < f.frames; i++) {
    if (inPause[i] === 1 || f.rmsDb[i]! < -45) continue;
    speechFlat.push(f.flat[i]!);
    speechSide.push(f.sideMidDb[i]!);
  }
  const lagMin = Math.round(60 / (176 * f.hopS));
  const lagMax = Math.round(60 / (60 * f.hopS));
  const tempo = autocorrPeak(f.fluxLow, lagMin, lagMax);
  const bpm = tempo.lag > 0 ? 60 / (tempo.lag * f.hopS) : null;
  const edge = Math.floor(20 / f.hopS);
  const headDb = f.frames > edge * 2 ? percentile(f.rmsDb.subarray(0, edge), 0.1) : null;
  const tailDb = f.frames > edge * 2 ? percentile(f.rmsDb.subarray(f.frames - edge), 0.1) : null;
  const floorMedian = pauseRms.length > 0 ? median(pauseRms) : null;
  const flatMedian = pauseFlat.length > 0 ? median(pauseFlat) : null;
  let verdict: "none-detected" | "possible" | "likely" = "none-detected";
  if (floorMedian !== null && floorMedian > -46 && flatMedian !== null && flatMedian < 0.25) verdict = "likely";
  else if ((floorMedian !== null && floorMedian > -50) || tempo.confidence >= 0.2) verdict = "possible";
  return {
    method: "evidence from pause floor (20 ms RMS inside -35 dB pauses), spectral flatness and side/mid ratio in pauses vs speech, tempo from autocorrelation of low-band spectral flux (60-176 BPM), first/last 20 s quietest-decile level",
    verdict,
    pauseFloorDbfs: floorMedian === null ? null : round(floorMedian, 1),
    pauseSpectralFlatness: flatMedian === null ? null : round(flatMedian, 3),
    speechSpectralFlatness: speechFlat.length > 0 ? round(median(speechFlat), 3) : null,
    pauseSideMidDb: pauseSide.length > 0 ? round(median(pauseSide), 1) : null,
    speechSideMidDb: speechSide.length > 0 ? round(median(speechSide), 1) : null,
    tempo: { bpm: bpm === null ? null : round(bpm, 1), autocorrPeak: round(tempo.peak, 3), confidence: round(tempo.confidence, 3), note: "confidence = peak minus mean autocorrelation over 60-176 BPM; speech alone gives values near 0" },
    introQuietDecileDbfs: headDb === null ? null : round(headDb, 1),
    outroQuietDecileDbfs: tailDb === null ? null : round(tailDb, 1),
    bedLevelOffsetToSpeechDb: verdict === "likely" && floorMedian !== null ? round(floorMedian - median(f.rmsDb), 1) : null,
    pauseStats: distStats(pauseRms, 1),
    confidence: "low",
    limits: ["A bed mixed under speech at a low level is masked by the voice and cannot be excluded from 48 kbps HE-AAC audio; only gaps and the first/last 20 s are informative.", "No spectrogram or listening check was performed; the verdict is rule-based on the numbers above."],
  };
}
