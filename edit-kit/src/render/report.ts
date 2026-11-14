import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { z } from "zod";
import { ArtifactOrigin } from "../../../src/contracts/asset.js";
import { IsoTimestamp, Sha256 } from "../../../src/contracts/common.js";
import { RENDER_RESULT_VERSION, RenderResultSchema, type RenderResult } from "../../../src/contracts/render.js";
import { ffprobeJson } from "../media/binaries.js";
import { LOUDNESS_TOLERANCE_LU, TRUE_PEAK_ALLOWANCE_DB } from "./finalize.js";

export const RENDER_REPORT_SCHEMA = "render-report.v1" as const;

const LoudnessReadingSchema = z.strictObject({ integratedLufs: z.number().nullable(), lra: z.number(), truePeakDbtp: z.number().nullable() });

const OutputSchema = z.strictObject({
  role: z.enum(["captions", "clean"]),
  /** File name inside the output folder. */
  file: z.string().min(1),
  sha256: Sha256,
  bytes: z.int().positive(),
  frames: z.int().nonnegative().nullable(),
  durationSeconds: z.number().positive(),
  width: z.int().positive(),
  height: z.int().positive(),
  hasAudio: z.boolean(),
  finalize: z.strictObject({
    mode: z.enum(["linear", "dynamic"]),
    fallbackReason: z.string().nullable(),
    targets: z.strictObject({ targetLufs: z.number(), truePeakDbtp: z.number(), lraMax: z.number() }),
    before: LoudnessReadingSchema,
    after: LoudnessReadingSchema,
    deviationLu: z.number().nullable(),
    withinTolerance: z.boolean(),
    audio: z.strictObject({ codec: z.literal("aac"), bitrate: z.string(), sampleRate: z.int().positive() }),
  }),
});

export const RenderReportSchema = z.strictObject({
  schema: z.literal(RENDER_REPORT_SCHEMA),
  jobId: z.string().min(1),
  createdAt: IsoTimestamp,
  /** SHA-256 of every input file; music and clip are null when the job has none. */
  inputs: z.strictObject({ job: Sha256, preset: Sha256, narration: Sha256, music: Sha256.nullable(), clip: Sha256.nullable() }),
  tools: z.strictObject({ remotion: z.string(), ffmpeg: z.string(), ffprobe: z.string(), node: z.string() }),
  canvas: z.strictObject({ width: z.int().positive(), height: z.int().positive(), fps: z.int().positive(), scale: z.number().positive() }),
  frames: z.strictObject({
    total: z.int().positive(),
    rendered: z.int().positive(),
    startFrame: z.int().nonnegative(),
    /** Inclusive, like Remotion's frameRange. */
    endFrame: z.int().nonnegative(),
    range: z.strictObject({ startSeconds: z.number(), endSeconds: z.number() }).nullable(),
  }),
  encode: z.strictObject({ codec: z.literal("h264"), crf: z.number(), pixelFormat: z.literal("yuv420p"), imageFormat: z.literal("png"), concurrency: z.int().positive() }),
  timingsSeconds: z.record(z.string(), z.number().nonnegative()),
  outputs: z.array(OutputSchema).min(1),
  captionFiles: z.strictObject({ srt: z.string().nullable(), vtt: z.string().nullable(), coverage: z.literal("full-lesson"), note: z.string() }),
  origins: z.strictObject({
    job: ArtifactOrigin,
    assets: z.array(z.strictObject({ role: z.string(), path: z.string(), source: z.string(), licence: z.string() })),
  }),
});

export type RenderReport = z.infer<typeof RenderReportSchema>;

export function sha256File(file: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash("sha256");
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolvePromise(hash.digest("hex")));
  });
}

export interface OutputProbe {
  /** Video frames according to the container (null when ffprobe does not say). */
  frames: number | null;
  durationSeconds: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

export async function probeOutput(file: string): Promise<OutputProbe> {
  const probe = await ffprobeJson(file);
  const streams = Array.isArray(probe["streams"]) ? (probe["streams"] as Array<Record<string, unknown>>) : [];
  const video = streams.find((stream) => stream["codec_type"] === "video");
  if (video === undefined) throw new Error(`${file} has no video stream`);
  const format = (probe["format"] ?? {}) as Record<string, unknown>;
  const duration = Number(video["duration"] ?? format["duration"]);
  if (!(duration > 0)) throw new Error(`ffprobe reported no duration for ${file}`);
  const frames = Number(video["nb_frames"]);
  return {
    frames: Number.isInteger(frames) ? frames : null,
    durationSeconds: duration,
    width: Number(video["width"]),
    height: Number(video["height"]),
    hasAudio: streams.some((stream) => stream["codec_type"] === "audio"),
  };
}

/** The pass/fail facts that go into render-result.json; every output (captions master and clean master) must pass each one. */
export function evaluateChecks(report: RenderReport): RenderResult["checks"] {
  const { outputs } = report;
  const expectedFrames = report.frames.rendered;
  const expectedSeconds = expectedFrames / report.canvas.fps;
  const slack = Math.max(0.1, 2 / report.canvas.fps);
  const detail = (lines: string[]): string => lines.join("; ").slice(0, 500);
  const dbtp = (value: number | null): string => (value === null ? "n/a" : value.toFixed(1));

  return [
    {
      name: "loudness-within-tolerance",
      passed: outputs.every((output) => output.finalize.withinTolerance),
      detail: detail(
        outputs.map((output) => {
          const { after, targets, mode } = output.finalize;
          const lufs = after.integratedLufs === null ? "silent" : after.integratedLufs.toFixed(1);
          return `${output.file} ${lufs} LUFS (target ${targets.targetLufs} +/-${LOUDNESS_TOLERANCE_LU}), true peak ${dbtp(after.truePeakDbtp)} dBTP (ceiling ${targets.truePeakDbtp} +${TRUE_PEAK_ALLOWANCE_DB}), ${mode}`;
        }),
      ),
    },
    {
      name: "duration-matches-timeline",
      passed: outputs.every((output) => Math.abs(output.durationSeconds - expectedSeconds) <= slack),
      detail: detail([`expected ${expectedSeconds.toFixed(3)} s (+/-${slack.toFixed(3)})`, ...outputs.map((output) => `${output.file} ${output.durationSeconds.toFixed(3)} s`)]),
    },
    {
      name: "frame-count-matches-timeline",
      passed: outputs.every((output) => output.frames === expectedFrames),
      detail: detail([`expected ${expectedFrames} frames`, ...outputs.map((output) => `${output.file} ${output.frames ?? "unknown"}`)]),
    },
    {
      name: "outputs-have-audio",
      passed: outputs.every((output) => output.hasAudio),
      detail: detail(outputs.map((output) => `${output.file} ${output.hasAudio ? "has an audio stream" : "has NO audio stream"}`)),
    },
  ];
}

/** render-result.v1: the captions master is the output artefact; the job file is the plan artefact. Validated before it is returned. */
export function buildRenderResult(report: RenderReport): RenderResult {
  const main = report.outputs.find((output) => output.role === "captions");
  if (main === undefined) throw new Error("the report has no captions master");
  return RenderResultSchema.parse({
    schemaVersion: RENDER_RESULT_VERSION,
    renderId: `render-${main.sha256.slice(0, 16)}`,
    planArtifactId: report.inputs.job,
    outputArtifactId: main.sha256,
    durationSeconds: report.frames.rendered / report.canvas.fps,
    sourceOrigins: [report.origins.job],
    checks: evaluateChecks(report),
    createdAt: report.createdAt,
  });
}
