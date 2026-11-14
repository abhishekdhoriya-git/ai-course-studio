import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { RenderResult } from "../../../src/contracts/render.js";
import { parseRenderJob } from "../core/job.js";
import { ffmpegPath, ffprobePath, run } from "../media/binaries.js";
import { scratchPath } from "../media/paths.js";
import { loadPreset } from "../preset/load.js";
import { resolveTokens } from "../preset/resolve.js";
import { COMPOSITION_ID } from "../remotion/props.js";
import { buildLessonInputProps, bundleKit, kitRoot, stageAssets } from "./bundle.js";
import { AUDIO_BITRATE, AUDIO_SAMPLE_RATE, finalizeAudio } from "./finalize.js";
import { RENDER_REPORT_SCHEMA, RenderReportSchema, buildRenderResult, probeOutput, sha256File, type RenderReport } from "./report.js";

/** Quality-oriented x264 setting for the intermediate and final video (visually lossless text edges at 1080p). */
export const DEFAULT_CRF = 17;

/** Fixed rather than "half the cores" so two machines produce the same chunking; capped because Chrome tabs are memory hungry. */
export function defaultConcurrency(): number {
  return Math.max(1, Math.min(8, cpus().length - 1));
}

export interface RangeSeconds {
  startSeconds: number;
  endSeconds: number;
}

/** `--range 12-30.5`: seconds on the absolute lesson timeline. */
export function parseRangeSeconds(text: string): RangeSeconds {
  const match = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(text.trim());
  if (match === null) throw new RangeError('--range must look like "12-30" (seconds on the lesson timeline, decimals allowed)');
  const startSeconds = Number(match[1]);
  const endSeconds = Number(match[2]);
  if (!(endSeconds > startSeconds)) throw new RangeError(`--range end (${endSeconds}s) must be after its start (${startSeconds}s)`);
  return { startSeconds, endSeconds };
}

export interface FrameRange {
  startFrame: number;
  /** Inclusive, as in Remotion's frameRange. */
  endFrame: number;
}

/**
 * `a-b` is the half-open interval [a, b) seconds: frames round(a*fps) .. round(b*fps)-1, so "0-2" at 30 fps is exactly 60 frames
 * (0..59). An end past the lesson is clamped to the last frame; a start past the lesson or a range under one frame is an error.
 */
export function rangeToFrames(startSeconds: number, endSeconds: number, fps: number, totalFrames: number): FrameRange {
  const startFrame = Math.round(startSeconds * fps);
  if (startFrame >= totalFrames) throw new RangeError(`--range starts at ${startSeconds}s but the lesson is only ${(totalFrames / fps).toFixed(2)}s long`);
  const endExclusive = Math.min(totalFrames, Math.round(endSeconds * fps));
  if (endExclusive <= startFrame) throw new RangeError(`--range ${startSeconds}-${endSeconds} covers no whole frame at ${fps} fps`);
  return { startFrame, endFrame: endExclusive - 1 };
}

/** Throttled progress lines (at most one per interval, plus a single final 100% line). */
export function createProgressLogger(label: string, totalFrames: number, write: (line: string) => void, options: { intervalMs?: number; now?: () => number } = {}): (progress: number) => void {
  const interval = options.intervalMs ?? 2000;
  const now = options.now ?? Date.now;
  let last = Number.NEGATIVE_INFINITY;
  let finished = false;
  return (progress) => {
    const time = now();
    const done = progress >= 1;
    if (done ? finished : time - last < interval) return;
    last = time;
    finished = finished || done;
    const clamped = Math.min(1, Math.max(0, progress));
    write(`${label}: ${Math.floor(clamped * 100)}% (${Math.round(clamped * totalFrames)}/${totalFrames} frames)`);
  };
}

function packageVersion(name: string): string {
  for (let dir = kitRoot; ; dir = dirname(dir)) {
    const file = join(dir, "node_modules", name, "package.json");
    if (existsSync(file)) return (JSON.parse(readFileSync(file, "utf8")) as { version?: string }).version ?? "unknown";
    if (dirname(dir) === dir) return "unknown";
  }
}

async function toolVersions(): Promise<RenderReport["tools"]> {
  const version = async (binary: string): Promise<string> => /version (\S+)/.exec((await run(binary, ["-version"])).stdout.toString("utf8"))?.[1] ?? "unknown";
  return { remotion: packageVersion("remotion"), ffmpeg: await version(ffmpegPath), ffprobe: await version(ffprobePath), node: process.version };
}

export interface RenderLessonOptions {
  jobFile: string;
  outDir: string;
  /** Seconds on the absolute timeline; see rangeToFrames. */
  range?: RangeSeconds;
  scale?: number;
  /** Also render the caption-free master (default true). */
  clean?: boolean;
  concurrency?: number;
  crf?: number;
  log?: (line: string) => void;
}

export interface RenderLessonOutcome {
  outDir: string;
  files: { lesson: string; clean: string | null; srt: string | null; vtt: string | null; report: string; result: string };
  report: RenderReport;
  result: RenderResult;
}

/**
 * parseRenderJob -> preset tokens -> stageAssets -> bundleKit -> renderMedia (captions on, then the clean master) -> ffmpeg loudnorm
 * finalize per output -> lesson.srt/.vtt copies -> render-report.json + render-result.json.
 */
export async function renderLesson(options: RenderLessonOptions): Promise<RenderLessonOutcome> {
  const log = options.log ?? ((): void => undefined);
  const timings: Record<string, number> = {};
  const timed = async <T>(phase: string, work: () => Promise<T>): Promise<T> => {
    const startedAt = performance.now();
    try {
      return await work();
    } finally {
      timings[phase] = Math.round(performance.now() - startedAt) / 1000;
    }
  };
  const begun = performance.now();

  const jobFile = resolve(options.jobFile);
  const jobBytes = readFileSync(jobFile);
  const job = parseRenderJob(JSON.parse(jobBytes.toString("utf8")) as unknown);
  const jobDir = dirname(jobFile);
  const { width, height, fps } = job.timeline;
  const scale = options.scale ?? 1;
  if (!Number.isFinite(scale) || scale <= 0 || scale > 4) throw new RangeError("scale must be above 0 and at most 4");
  const clean = options.clean ?? true;
  const concurrency = options.concurrency ?? defaultConcurrency();
  const crf = options.crf ?? DEFAULT_CRF;

  const captionSources = job.captionFiles === undefined ? null : { srt: resolve(jobDir, job.captionFiles.srtPath), vtt: resolve(jobDir, job.captionFiles.vttPath) };
  for (const source of captionSources === null ? [] : [captionSources.srt, captionSources.vtt]) {
    if (!existsSync(source)) throw new Error(`caption file not found: ${source}`);
  }
  const presetFile = resolve(jobDir, job.presetPath);
  const tokens = resolveTokens(await loadPreset(presetFile), { width, height, fps });

  const staged = await timed("stage", () => stageAssets(job, jobDir));
  const range = options.range === undefined ? undefined : rangeToFrames(options.range.startSeconds, options.range.endSeconds, fps, staged.totalFrames);
  const startFrame = range?.startFrame ?? 0;
  const endFrame = range?.endFrame ?? staged.totalFrames - 1;
  const expectedFrames = endFrame - startFrame + 1;
  const bundle = await timed("bundle", () => bundleKit({ publicDir: staged.publicDir }));
  log(`bundle ${bundle.cached ? "reused" : "built"}; rendering ${expectedFrames} of ${staged.totalFrames} frames at ${width}x${height}@${fps}${scale === 1 ? "" : ` x${scale}`}`);

  const { renderMedia, selectComposition } = await import("@remotion/renderer");
  const outDir = resolve(options.outDir);
  mkdirSync(outDir, { recursive: true });
  const workDir = dirname(scratchPath("jobs", job.jobId, "render", "pass"));
  const passes = [
    { role: "captions" as const, captions: true, file: "lesson.mp4" },
    ...(clean ? [{ role: "clean" as const, captions: false, file: "lesson.clean.mp4" }] : []),
  ];
  if (!clean) rmSync(join(outDir, "lesson.clean.mp4"), { force: true });

  const outputs: RenderReport["outputs"] = [];
  for (const pass of passes) {
    const raw = join(workDir, `${pass.role}.raw.mp4`);
    const inputProps = buildLessonInputProps({ job, tokens, staged, captions: pass.captions });
    await timed(`render-${pass.role}`, async () => {
      const composition = await selectComposition({ serveUrl: bundle.serveUrl, id: COMPOSITION_ID, inputProps, logLevel: "error" });
      if (composition.durationInFrames !== staged.totalFrames) throw new Error(`composition has ${composition.durationInFrames} frames but the timeline maps to ${staged.totalFrames}`);
      const progress = createProgressLogger(`render ${pass.role}`, expectedFrames, log);
      await renderMedia({
        composition,
        serveUrl: bundle.serveUrl,
        codec: "h264",
        outputLocation: raw,
        inputProps,
        crf,
        pixelFormat: "yuv420p",
        audioCodec: "aac",
        imageFormat: "png",
        concurrency,
        scale,
        overwrite: true,
        logLevel: "error",
        ...(range === undefined ? {} : { frameRange: [range.startFrame, range.endFrame] as [number, number] }),
        onProgress: (update) => progress(update.progress),
      });
    });
    const target = join(outDir, pass.file);
    const finalized = await timed(`finalize-${pass.role}`, () => finalizeAudio(raw, target, job.audio));
    rmSync(raw, { force: true });
    const probe = await probeOutput(target);
    log(`${pass.file}: ${finalized.mode} loudnorm, ${finalized.before.integratedLufs?.toFixed(1) ?? "silent"} -> ${finalized.after.integratedLufs?.toFixed(1) ?? "silent"} LUFS`);
    outputs.push({
      role: pass.role,
      file: pass.file,
      sha256: await sha256File(target),
      bytes: statSync(target).size,
      frames: probe.frames,
      durationSeconds: probe.durationSeconds,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      finalize: {
        mode: finalized.mode,
        fallbackReason: finalized.fallbackReason,
        targets: finalized.targets,
        before: finalized.before,
        after: finalized.after,
        deviationLu: finalized.deviationLu,
        withinTolerance: finalized.withinTolerance,
        audio: { codec: "aac", bitrate: AUDIO_BITRATE, sampleRate: AUDIO_SAMPLE_RATE },
      },
    });
  }

  if (captionSources !== null) {
    copyFileSync(captionSources.srt, join(outDir, "lesson.srt"));
    copyFileSync(captionSources.vtt, join(outDir, "lesson.vtt"));
  }
  const optionalHash = (path: string | undefined): Promise<string | null> => (path === undefined ? Promise.resolve(null) : sha256File(resolve(jobDir, path)));
  const inputs = {
    job: await sha256File(jobFile),
    preset: await sha256File(presetFile),
    narration: await sha256File(resolve(jobDir, job.audio.narrationPath)),
    music: await optionalHash(job.audio.music?.path),
    clip: await optionalHash(job.presenter.mode === "clip" ? job.presenter.clipPath : undefined),
  };

  timings["total"] = Math.round(performance.now() - begun) / 1000;
  const report = RenderReportSchema.parse({
    schema: RENDER_REPORT_SCHEMA,
    jobId: job.jobId,
    createdAt: new Date().toISOString(),
    inputs,
    tools: await toolVersions(),
    canvas: { width, height, fps, scale },
    frames: { total: staged.totalFrames, rendered: expectedFrames, startFrame, endFrame, range: options.range ?? null },
    encode: { codec: "h264", crf, pixelFormat: "yuv420p", imageFormat: "png", concurrency },
    timingsSeconds: timings,
    outputs,
    captionFiles: {
      srt: captionSources === null ? null : "lesson.srt",
      vtt: captionSources === null ? null : "lesson.vtt",
      coverage: "full-lesson",
      note:
        captionSources === null
          ? "The job has no captionFiles, so no .srt/.vtt was written."
          : range === undefined
            ? "lesson.srt and lesson.vtt cover the full lesson."
            : "--range was used: lesson.srt and lesson.vtt are still the FULL-lesson files (absolute timeline times, not shifted to the rendered range).",
    },
    origins: { job: job.provenance.origin, assets: job.provenance.assets },
  });
  const result = buildRenderResult(report);

  const reportFile = join(outDir, "render-report.json");
  const resultFile = join(outDir, "render-result.json");
  writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(resultFile, `${JSON.stringify(result, null, 2)}\n`);
  return {
    outDir,
    files: {
      lesson: join(outDir, "lesson.mp4"),
      clean: clean ? join(outDir, "lesson.clean.mp4") : null,
      srt: captionSources === null ? null : join(outDir, "lesson.srt"),
      vtt: captionSources === null ? null : join(outDir, "lesson.vtt"),
      report: reportFile,
      result: resultFile,
    },
    report,
    result,
  };
}
