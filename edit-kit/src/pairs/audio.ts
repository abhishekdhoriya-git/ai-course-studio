import { ffmpeg } from "../media/binaries.js";
import type { RgbImage } from "./png.js";
import { blankImage, blit } from "./sheet.js";

export interface SeriesPoint {
  t: number;
  lufs: number | null;
}

/** `null` means "not measurable here" (window too short, no audio); `-Infinity` means digital silence. */
export interface AudioStats {
  hasAudio: boolean;
  durationSec: number;
  integratedLufs: number | null;
  maxShortTermLufs: number | null;
  maxMomentaryLufs: number | null;
  loudnessRangeLu: number | null;
  truePeakDb: number | null;
  noiseFloorDb: number | null;
  speechRatio: number | null;
  pauseCount: number | null;
  series: SeriesPoint[];
}

export const ANALYSIS_RATE = 44100;
const FRAME_MS = 50;
const MIN_PAUSE_SEC = 0.25;
const PAUSE_BELOW_P90_DB = 18;

function token(text: string): number | null {
  if (text === "-inf") return Number.NEGATIVE_INFINITY;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

export interface Ebur128Frame {
  t: number;
  momentary: number | null;
  shortTerm: number | null;
}

export interface Ebur128Result {
  frames: Ebur128Frame[];
  integrated: number | null;
  lra: number | null;
  truePeak: number | null;
}

const FRAME_LINE = /\bt:\s*([0-9.]+)\s+TARGET:\s*-?\d+ LUFS\s+M:\s*(-?[0-9.]+|-inf|nan)\s+S:\s*(-?[0-9.]+|-inf|nan)\s+I:/;

/** Parses ffmpeg's ebur128 log: the per-100 ms lines and the closing summary. */
export function parseEbur128(stderr: string): Ebur128Result {
  const frames: Ebur128Frame[] = [];
  for (const line of stderr.split(/\r?\n|\r/)) {
    const match = FRAME_LINE.exec(line);
    if (match === null) continue;
    frames.push({ t: Number(match[1]), momentary: token(match[2] ?? ""), shortTerm: token(match[3] ?? "") });
  }
  const summaryAt = stderr.lastIndexOf("Summary:");
  const summary = summaryAt >= 0 ? stderr.slice(summaryAt) : "";
  const pick = (pattern: RegExp): number | null => {
    const match = pattern.exec(summary);
    return match === null ? null : token(match[1] ?? "");
  };
  return {
    frames,
    integrated: pick(/Integrated loudness:\s*I:\s*(-?[0-9.]+|-inf) LUFS/),
    lra: pick(/Loudness range:\s*LRA:\s*(-?[0-9.]+|-inf) LU/),
    truePeak: pick(/True peak:\s*Peak:\s*(-?[0-9.]+|-inf) dBFS/),
  };
}

export interface Silence {
  start: number;
  end: number;
}

/** Pairs silencedetect's start/end log lines; a start without an end runs to the end of the window. */
export function parseSilences(stderr: string, durationSec: number): Silence[] {
  const silences: Silence[] = [];
  let open: number | null = null;
  for (const line of stderr.split(/\r?\n|\r/)) {
    const start = /silence_start:\s*(-?[0-9.]+)/.exec(line);
    if (start !== null) open = Math.max(0, Number(start[1]));
    const end = /silence_end:\s*(-?[0-9.]+)/.exec(line);
    if (end !== null && open !== null) {
      silences.push({ start: open, end: Math.min(durationSec, Number(end[1])) });
      open = null;
    }
  }
  if (open !== null) silences.push({ start: open, end: durationSec });
  return silences.filter((s) => s.end > s.start);
}

/** RMS level in dBFS of consecutive 50 ms frames. */
export function frameLevelsDb(samples: Float32Array, sampleRate: number): number[] {
  const size = Math.round((sampleRate * FRAME_MS) / 1000);
  const levels: number[] = [];
  for (let offset = 0; offset + size <= samples.length; offset += size) {
    let sum = 0;
    for (let i = 0; i < size; i++) {
      const v = samples[offset + i] ?? 0;
      sum += v * v;
    }
    levels.push(10 * Math.log10(Math.max(sum / size, 1e-12)));
  }
  return levels;
}

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NEGATIVE_INFINITY;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1) + 0.5)))] ?? Number.NEGATIVE_INFINITY;
}

/** Mean-power level (dBFS RMS) of the frames whose midpoint lies inside a pause; null when there is no pause. */
export function noiseFloorDb(levels: readonly number[], pauses: readonly Silence[]): number | null {
  let power = 0;
  let count = 0;
  levels.forEach((level, i) => {
    const from = (i * FRAME_MS) / 1000;
    const to = ((i + 1) * FRAME_MS) / 1000;
    if (pauses.some((p) => from >= p.start && to <= p.end)) {
      power += 10 ** (level / 10);
      count++;
    }
  });
  return count === 0 ? null : 10 * Math.log10(Math.max(power / count, 1e-12));
}

export function silentStats(durationSec: number): AudioStats {
  return { hasAudio: false, durationSec, integratedLufs: null, maxShortTermLufs: null, maxMomentaryLufs: null, loudnessRangeLu: null, truePeakDb: null, noiseFloorDb: null, speechRatio: null, pauseCount: null, series: [] };
}

function decodeFloat(buffer: Buffer): Float32Array {
  const copy = new Uint8Array(buffer.length - (buffer.length % 4));
  copy.set(buffer.subarray(0, copy.length));
  return new Float32Array(copy.buffer);
}

/**
 * Loudness, peak, pause and noise-floor numbers for `[offsetSec, offsetSec + durationSec)` of a file. Pauses are runs of
 * at least 250 ms below (P90 of the 50 ms frame levels - 18 dB), the same rule on both sides of a pair.
 */
export async function measureAudio(file: string | null, offsetSec: number, durationSec: number): Promise<AudioStats> {
  if (file === null) return silentStats(durationSec);
  const window = ["-ss", offsetSec.toFixed(3), "-t", durationSec.toFixed(3), "-i", file, "-vn"];
  const [loudness, pcm] = await Promise.all([
    ffmpeg([...window, "-af", `aresample=${ANALYSIS_RATE},ebur128=peak=true`, "-f", "null", "-"]),
    ffmpeg([...window, "-af", `aresample=${ANALYSIS_RATE}`, "-ac", "1", "-f", "f32le", "pipe:1"]),
  ]);
  const ebur = parseEbur128(loudness.stderr);
  const samples = decodeFloat(pcm.stdout);
  const measured = samples.length / ANALYSIS_RATE;
  const levels = frameLevelsDb(samples, ANALYSIS_RATE);
  const threshold = Math.max(-80, Math.min(-25, percentile(levels, 0.9) - PAUSE_BELOW_P90_DB));
  const silence = await ffmpeg([...window, "-af", `aresample=${ANALYSIS_RATE},silencedetect=noise=${threshold.toFixed(1)}dB:d=${MIN_PAUSE_SEC}`, "-f", "null", "-"]);
  const pauses = parseSilences(silence.stderr, measured);
  const silentSeconds = pauses.reduce((sum, p) => sum + (p.end - p.start), 0);
  const integrated = ebur.integrated === null ? null : ebur.integrated <= -69.95 ? Number.NEGATIVE_INFINITY : ebur.integrated;
  const shortTerm = ebur.frames.filter((f) => f.t >= 2.99 && f.shortTerm !== null).map((f) => f.shortTerm as number);
  const momentary = ebur.frames.filter((f) => f.t >= 0.39 && f.momentary !== null).map((f) => f.momentary as number);
  const series: SeriesPoint[] = [];
  for (let second = 1; second <= Math.floor(measured); second++) {
    const frame = ebur.frames.find((f) => Math.abs(f.t - second) < 0.06);
    series.push({ t: second, lufs: second >= 3 && frame?.shortTerm != null ? frame.shortTerm : null });
  }
  return {
    hasAudio: true,
    durationSec: measured,
    integratedLufs: measured >= 0.4 ? integrated : null,
    maxShortTermLufs: shortTerm.length > 0 ? Math.max(...shortTerm) : null,
    maxMomentaryLufs: momentary.length > 0 ? Math.max(...momentary) : null,
    loudnessRangeLu: measured >= 3 ? ebur.lra : null,
    truePeakDb: ebur.truePeak,
    noiseFloorDb: noiseFloorDb(levels, pauses),
    speechRatio: measured > 0 ? Math.max(0, 1 - silentSeconds / measured) : null,
    pauseCount: pauses.filter((p) => p.end - p.start >= MIN_PAUSE_SEC - 1e-6).length,
    series,
  };
}

function number1(value: number | null, suffix = ""): string {
  if (value === null) return "n/a";
  if (value === Number.NEGATIVE_INFINITY) return "silent (-inf)";
  return `${value.toFixed(1)}${suffix}`;
}

function floorText(value: number | null): string {
  if (value === null) return "n/a (no pause)";
  return value <= -110 ? "digital silence (<= -110)" : `${value.toFixed(1)}`;
}

function percent(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(0)} %`;
}

/** The audio.md table: one section per window, an A column and a B column, relative times only. */
export const NOT_MEASURABLE = "not measurable from stills";
const STILLS_SIDE = silentStats(0);

/** A `null` side is made of stills (no audio to measure): its cells read "not measurable from stills". */
export function renderAudioMarkdown(input: readonly { A: AudioStats | null; B: AudioStats | null }[]): string {
  const stills = input.some((row) => row.A === null || row.B === null);
  const rows = input.map((row) => ({ A: row.A ?? STILLS_SIDE, B: row.B ?? STILLS_SIDE }));
  const lines = [
    "# Audio, A vs B",
    "",
    stills
      ? `One column is measured with ffmpeg on the audio of a lesson-video window; the other is made of stills and reads "${NOT_MEASURABLE}". Times are seconds from the start of each window.`
      : "Both columns are measured on the same kind of window with the same tools. Times are seconds from the start of each window.",
    "Loudness: ITU-R BS.1770 / EBU R128 via ffmpeg ebur128 (momentary = 400 ms, short-term = 3 s). True peak is oversampled.",
    `Pause: at least ${MIN_PAUSE_SEC * 1000} ms below (90th percentile of 50 ms frame levels - ${PAUSE_BELOW_P90_DB} dB), found with silencedetect; the same rule on both sides.`,
    "",
  ];
  rows.forEach((row, i) => {
    const { A, B } = row;
    lines.push(`## Window ${i + 1}`, "", "| Metric | A | B |", "| --- | --- | --- |");
    const table: [string, (s: AudioStats) => string][] = [
      ["Length (s)", (s) => (s.hasAudio ? s.durationSec.toFixed(1) : "no audio track")],
      ["Integrated loudness (LUFS)", (s) => number1(s.integratedLufs)],
      ["Max short-term loudness (LUFS, needs 3 s)", (s) => number1(s.maxShortTermLufs)],
      ["Max momentary loudness (LUFS)", (s) => number1(s.maxMomentaryLufs)],
      ["Loudness range (LU, needs 3 s)", (s) => number1(s.loudnessRangeLu)],
      ["True peak (dBTP)", (s) => number1(s.truePeakDb)],
      ["Noise floor in pauses (dBFS RMS)", (s) => (s.hasAudio ? floorText(s.noiseFloorDb) : "n/a")],
      ["Speech ratio (silencedetect)", (s) => percent(s.speechRatio)],
      ["Pauses", (s) => (s.pauseCount === null ? "n/a" : String(s.pauseCount))],
    ];
    for (const [label, cell] of table) lines.push(`| ${label} | ${A === STILLS_SIDE ? NOT_MEASURABLE : cell(A)} | ${B === STILLS_SIDE ? NOT_MEASURABLE : cell(B)} |`);
    const seconds = Math.max(A.series.length, B.series.length);
    const stride = Math.max(1, Math.ceil(seconds / 60));
    lines.push("", "Short-term loudness (LUFS, 3 s window ending at each second; blank until 3 s have elapsed):", "", "| t (s) | A | B |", "| --- | --- | --- |");
    for (let k = 0; k < seconds; k += stride) {
      const a = A.series[k];
      const b = B.series[k];
      lines.push(`| ${k + 1} | ${a?.lufs == null ? "" : a.lufs.toFixed(1)} | ${b?.lufs == null ? "" : b.lufs.toFixed(1)} |`);
    }
    lines.push("");
  });
  return `${lines.join("\n")}\n`;
}

export const WAVE_PANEL = { width: 1200, waveHeight: 96, spectrumHeight: 192, gap: 4, blockGap: 12, margin: 8, maxHz: 8000 } as const;

async function rawImage(file: string, offsetSec: number, durationSec: number, graph: string, width: number, height: number): Promise<Buffer> {
  const result = await ffmpeg(["-ss", offsetSec.toFixed(3), "-t", durationSec.toFixed(3), "-i", file, "-vn", "-lavfi", graph, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"]);
  if (result.stdout.length !== width * height * 3) throw new Error(`audio picture came back ${result.stdout.length} bytes, expected ${width * height * 3}`);
  return result.stdout;
}

/** Waveform over spectrogram for one window; both sides use identical parameters and a fixed 0-8 kHz view. */
export async function renderWavePanel(file: string | null, offsetSec: number, durationSec: number): Promise<RgbImage> {
  const { width, waveHeight, spectrumHeight, gap, maxHz } = WAVE_PANEL;
  const panel = blankImage(width, waveHeight + gap + spectrumHeight);
  if (file === null) return panel;
  const mono = `aresample=${ANALYSIS_RATE},aformat=channel_layouts=mono`;
  const wave = await rawImage(file, offsetSec, durationSec, `${mono},showwavespic=s=${width}x${waveHeight}:colors=white:scale=lin`, width, waveHeight);
  const spectrum = await rawImage(file, offsetSec, durationSec, `${mono},showspectrumpic=s=${width}x${spectrumHeight}:legend=0:scale=log:color=intensity:stop=${maxHz}`, width, spectrumHeight);
  blit(panel, { width, height: waveHeight, data: wave }, 0, 0);
  blit(panel, { width, height: spectrumHeight, data: spectrum }, 0, waveHeight + gap);
  return panel;
}

export function stackPanels(panels: readonly RgbImage[]): RgbImage {
  const { width, blockGap, margin } = WAVE_PANEL;
  const height = margin * 2 + panels.reduce((sum, p) => sum + p.height, 0) + (panels.length - 1) * blockGap;
  const image = blankImage(width + margin * 2, height);
  let y = margin;
  for (const panel of panels) {
    blit(image, panel, margin, y);
    y += panel.height + blockGap;
  }
  return image;
}
