import { parseArgs } from "node:util";
import { UsageError } from "../../pairs/usage.js";
import { parseRangeSeconds, renderLesson } from "../../render/render.js";

export const summary = "Render a render job to lesson.mp4 (captions) + lesson.clean.mp4 (clean master), loudness-normalised, with caption files and a report";

const USAGE = `Usage: npm run kit -- render --job <job.json> --out <dir> [--range a-b] [--scale 0.5] [--no-clean] [--concurrency n]

Pipeline: Remotion renders the job twice (captions on, then the clean master), ffmpeg two-pass loudnorm normalises each file to the job's
target (video stream copied untouched, AAC 192 kbps / 48 kHz) and verifies it with ebur128.
Outputs in --out: lesson.mp4, lesson.clean.mp4, lesson.srt, lesson.vtt, render-report.json, render-result.json (render-result.v1).

  --range a-b      only render seconds a..b of the absolute timeline, i.e. frames round(a*fps) .. round(b*fps)-1 (end exclusive, clamped to
                   the lesson). lesson.srt/.vtt remain the FULL-lesson files; the report says so.
  --scale n        output size factor passed to Remotion (0 < n <= 4, default 1).
  --no-clean       skip the clean master (and remove a stale lesson.clean.mp4 from --out).
  --concurrency n  Chrome tabs rendering in parallel (default min(8, cpus-1)).
Exit code 1 when a result check fails (loudness, duration, frame count, audio); the files are still written.
`;

const formatLufs = (value: number | null): string => (value === null ? "silent" : `${value.toFixed(1)} LUFS`);

export async function run(args: string[]): Promise<number> {
  try {
    const { values } = parseArgs({
      args,
      strict: true,
      options: {
        job: { type: "string" },
        out: { type: "string" },
        range: { type: "string" },
        scale: { type: "string" },
        "no-clean": { type: "boolean" },
        concurrency: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
    if (values.help === true) {
      process.stdout.write(USAGE);
      return 0;
    }
    if (values.job === undefined) throw new UsageError("--job is required");
    if (values.out === undefined) throw new UsageError("--out is required");
    const scale = Number(values.scale ?? "1");
    if (!Number.isFinite(scale) || scale <= 0 || scale > 4) throw new UsageError("--scale must be a number above 0 and at most 4");
    const concurrency = values.concurrency === undefined ? undefined : Number(values.concurrency);
    if (concurrency !== undefined && (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64)) throw new UsageError("--concurrency must be a whole number from 1 to 64");

    const outcome = await renderLesson({
      jobFile: values.job,
      outDir: values.out,
      scale,
      clean: values["no-clean"] !== true,
      ...(values.range === undefined ? {} : { range: parseRangeSeconds(values.range) }),
      ...(concurrency === undefined ? {} : { concurrency }),
      log: (line) => process.stderr.write(`${line}\n`),
    });

    const { report, result } = outcome;
    const lines = [`${outcome.outDir}`];
    for (const output of report.outputs) {
      const { finalize } = output;
      lines.push(`  ${output.file.padEnd(17)}${output.frames ?? "?"} frames, ${output.durationSeconds.toFixed(2)} s, ${finalize.mode} loudnorm ${formatLufs(finalize.before.integratedLufs)} -> ${formatLufs(finalize.after.integratedLufs)}`);
    }
    lines.push(`  captions          ${report.captionFiles.srt === null ? "none" : "lesson.srt, lesson.vtt"} (${report.captionFiles.note})`);
    lines.push(`  timings           ${Object.entries(report.timingsSeconds).map(([phase, seconds]) => `${phase} ${seconds.toFixed(1)}s`).join(", ")}`);
    const failed = result.checks.filter((check) => !check.passed);
    lines.push(`  checks            ${result.checks.length - failed.length}/${result.checks.length} passed (render-result.json)`);
    for (const check of failed) lines.push(`    FAILED ${check.name}: ${check.detail ?? ""}`);
    process.stdout.write(`${lines.join("\n")}\n`);
    return failed.length === 0 ? 0 : 1;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    const code = (error as { code?: unknown } | null)?.code;
    const invalid = error instanceof UsageError || error instanceof RangeError || (error instanceof Error && error.name === "ZodError") || (typeof code === "string" && code.startsWith("ERR_PARSE_ARGS"));
    return invalid ? 2 : 1;
  }
}
