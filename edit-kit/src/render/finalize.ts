import { renameSync, rmSync } from "node:fs";
import { ffmpeg } from "../media/binaries.js";

export class FinalizeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FinalizeError";
  }
}

export const AUDIO_BITRATE = "192k";
export const AUDIO_SAMPLE_RATE = 48000;
/** A finished file may sit this far (LU) from the target integrated loudness. */
export const LOUDNESS_TOLERANCE_LU = 1;
/** AAC encoding can overshoot loudnorm's true-peak ceiling a little; more than this (dB) counts as a miss. */
export const TRUE_PEAK_ALLOWANCE_DB = 0.5;
/** loudnorm is aimed this far under the true-peak ceiling because the AAC encode that follows can overshoot it (up to 0.7 dB was measured on a 7-minute lesson normalised in dynamic mode). */
export const AAC_HEADROOM_DB = 1;

export interface LoudnessTargets {
  targetLufs: number;
  truePeakDbtp: number;
  lraMax: number;
}

/** null = silent (ffmpeg prints -inf). */
export interface LoudnessReading {
  integratedLufs: number | null;
  lra: number;
  truePeakDbtp: number | null;
}

export type FinalizeMode = "linear" | "dynamic";

export interface LoudnormMeasurement {
  inputI: number;
  inputTp: number;
  inputLra: number;
  inputThresh: number;
  outputI: number;
  outputTp: number;
  outputLra: number;
  outputThresh: number;
  normalizationType: FinalizeMode;
  targetOffset: number;
}

export interface FinalizeResult {
  mode: FinalizeMode;
  /** Why linear mode was not used (null when it was). */
  fallbackReason: string | null;
  targets: LoudnessTargets;
  before: LoudnessReading;
  after: LoudnessReading;
  deviationLu: number | null;
  withinTolerance: boolean;
  loudnorm: { measured: LoudnormMeasurement; applied: LoudnormMeasurement };
}

function toNumber(value: unknown, what: string): number {
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (text === "-inf") return Number.NEGATIVE_INFINITY;
    if (text === "inf") return Number.POSITIVE_INFINITY;
    if (text === "") throw new FinalizeError(`loudnorm ${what} is empty`);
  }
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (Number.isNaN(number)) throw new FinalizeError(`loudnorm ${what} is not a number: ${String(value)}`);
  return number;
}

/** Reads the JSON block `loudnorm=print_format=json` writes to stderr (the last `{...}` in the log). */
export function parseLoudnormJson(stderr: string): LoudnormMeasurement {
  const end = stderr.lastIndexOf("}");
  const start = end < 0 ? -1 : stderr.lastIndexOf("{", end);
  if (start < 0) throw new FinalizeError("loudnorm printed no JSON summary");
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(stderr.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    throw new FinalizeError("loudnorm printed a JSON summary that could not be parsed");
  }
  const type = raw["normalization_type"];
  if (type !== "linear" && type !== "dynamic") throw new FinalizeError(`loudnorm reported an unknown normalization_type: ${String(type)}`);
  return {
    inputI: toNumber(raw["input_i"], "input_i"),
    inputTp: toNumber(raw["input_tp"], "input_tp"),
    inputLra: toNumber(raw["input_lra"], "input_lra"),
    inputThresh: toNumber(raw["input_thresh"], "input_thresh"),
    outputI: toNumber(raw["output_i"], "output_i"),
    outputTp: toNumber(raw["output_tp"], "output_tp"),
    outputLra: toNumber(raw["output_lra"], "output_lra"),
    outputThresh: toNumber(raw["output_thresh"], "output_thresh"),
    normalizationType: type,
    targetOffset: toNumber(raw["target_offset"], "target_offset"),
  };
}

/** The `-af` loudnorm filter: the measuring pass without `measured`, the linear apply pass with it. */
export function loudnormFilter(targets: LoudnessTargets, measured?: LoudnormMeasurement): string {
  const base = `loudnorm=I=${targets.targetLufs}:TP=${targets.truePeakDbtp}:LRA=${targets.lraMax}`;
  if (measured === undefined) return `${base}:print_format=json`;
  const fixed = (value: number): string => value.toFixed(2);
  return `${base}:measured_I=${fixed(measured.inputI)}:measured_TP=${fixed(measured.inputTp)}:measured_LRA=${fixed(measured.inputLra)}:measured_thresh=${fixed(measured.inputThresh)}:offset=${fixed(measured.targetOffset)}:linear=true:print_format=json`;
}

/**
 * Mirrors ffmpeg's own rule for linear mode: the gain must keep the measured true peak under the ceiling, the measured loudness range
 * must not exceed the target, and a loudness range of exactly 0 (audio shorter than 3 s) is refused. ffmpeg falls back to dynamic mode
 * by itself; the mode actually used is read back from the second pass.
 */
export function linearFeasibility(measured: LoudnormMeasurement, targets: LoudnessTargets): { feasible: boolean; reason: string | null } {
  if (!Number.isFinite(measured.inputI)) return { feasible: false, reason: "the audio is silent" };
  if (measured.inputLra === 0) return { feasible: false, reason: "measured loudness range is 0 LU (audio shorter than 3 s), which loudnorm will not normalise linearly" };
  if (measured.inputLra > targets.lraMax) return { feasible: false, reason: `measured loudness range ${measured.inputLra.toFixed(1)} LU is above the ${targets.lraMax} LU limit` };
  const gain = targets.targetLufs - measured.inputI;
  const peak = measured.inputTp + gain;
  if (peak > targets.truePeakDbtp) return { feasible: false, reason: `a linear gain of ${gain.toFixed(1)} dB would put the true peak at ${peak.toFixed(1)} dBTP, above the ${targets.truePeakDbtp} dBTP ceiling` };
  return { feasible: true, reason: null };
}

/** Parses the closing summary of ffmpeg's `ebur128=peak=true` filter. */
export function parseEbur128Summary(log: string): LoudnessReading {
  const at = log.lastIndexOf("Summary:");
  if (at < 0) throw new FinalizeError("ebur128 printed no summary");
  const summary = log.slice(at);
  const read = (pattern: RegExp, what: string): string => {
    const text = pattern.exec(summary)?.[1];
    if (text === undefined) throw new FinalizeError(`ebur128 summary has no ${what}`);
    return text;
  };
  const level = (text: string): number | null => (/inf/i.test(text) ? null : Number(text));
  return {
    integratedLufs: level(read(/\bI:\s+(-?inf|-?[\d.]+)\s+LUFS/i, "integrated loudness")),
    lra: Number(read(/\bLRA:\s+(-?[\d.]+)\s+LU\b/, "loudness range")),
    truePeakDbtp: level(read(/\bPeak:\s+(-?inf|-?[\d.]+)\s+dBFS/i, "true peak")),
  };
}

export async function measureLoudness(file: string): Promise<LoudnessReading> {
  const { stderr } = await ffmpeg(["-nostats", "-i", file, "-vn", "-af", "ebur128=peak=true:framelog=quiet", "-f", "null", "-"]);
  return parseEbur128Summary(stderr);
}

export function isWithinTolerance(after: LoudnessReading, targets: LoudnessTargets): boolean {
  if (after.integratedLufs === null || Math.abs(after.integratedLufs - targets.targetLufs) > LOUDNESS_TOLERANCE_LU) return false;
  return after.truePeakDbtp === null || after.truePeakDbtp <= targets.truePeakDbtp + TRUE_PEAK_ALLOWANCE_DB;
}

/**
 * Two-pass loudnorm: measure, then apply linear normalisation (dynamic when ffmpeg refuses linear) while copying the video stream
 * untouched and encoding AAC 192 kbps / 48 kHz. The result is measured again with ebur128 and only then renamed into place.
 */
export async function finalizeAudio(input: string, output: string, targets: LoudnessTargets): Promise<FinalizeResult> {
  const aimed: LoudnessTargets = { ...targets, truePeakDbtp: targets.truePeakDbtp - AAC_HEADROOM_DB };
  const [before, firstPass] = await Promise.all([measureLoudness(input), ffmpeg(["-nostats", "-i", input, "-vn", "-af", loudnormFilter(aimed), "-f", "null", "-"])]);
  const measured = parseLoudnormJson(firstPass.stderr);
  if (!Number.isFinite(measured.inputI)) throw new FinalizeError("the rendered audio is silent; refusing to normalise it");
  const feasibility = linearFeasibility(measured, aimed);

  const partial = `${output}.partial`;
  rmSync(partial, { force: true });
  let applied: LoudnormMeasurement;
  let after: LoudnessReading;
  try {
    const secondPass = await ffmpeg([
      "-nostats",
      "-y",
      "-i",
      input,
      "-map",
      "0:v:0",
      "-map",
      "0:a:0",
      "-c:v",
      "copy",
      "-af",
      `${loudnormFilter(aimed, measured)},aresample=${AUDIO_SAMPLE_RATE}`,
      "-c:a",
      "aac",
      "-b:a",
      AUDIO_BITRATE,
      "-ar",
      String(AUDIO_SAMPLE_RATE),
      "-movflags",
      "+faststart",
      "-f",
      "mp4",
      partial,
    ]);
    applied = parseLoudnormJson(secondPass.stderr);
    after = await measureLoudness(partial);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
  rmSync(output, { force: true });
  renameSync(partial, output);

  const mode = applied.normalizationType;
  return {
    mode,
    fallbackReason: mode === "linear" ? null : (feasibility.reason ?? "ffmpeg's loudnorm declined linear mode"),
    targets: { targetLufs: targets.targetLufs, truePeakDbtp: targets.truePeakDbtp, lraMax: targets.lraMax },
    before,
    after,
    deviationLu: after.integratedLufs === null ? null : Math.round((after.integratedLufs - targets.targetLufs) * 100) / 100,
    withinTolerance: isWithinTolerance(after, targets),
    loudnorm: { measured, applied },
  };
}
