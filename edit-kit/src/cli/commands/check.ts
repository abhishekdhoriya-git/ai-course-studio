import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { formatTable, runChecks, summarizeMeasurements, type RenderMeasurements } from "../../check/check.js";
import { parseRenderJob, type RenderJob } from "../../core/job.js";
import { loadPreset } from "../../preset/load.js";

export const summary = "Check a finished render against bands derived from the preset (loudness, pacing, transitions, captions, duration)";

const USAGE = `Usage: npm run kit -- check --render <dir> --preset <style-spec.json> [--video <file>] [--measurements <file>]

  --render <dir>          folder with job.json (from kit plan) and lesson.mp4 (from kit render); writes checks.json here
  --preset <file>         style-spec.v2 preset the bands come from
  --video <file>          video to analyse (default <dir>/lesson.mp4)
  --measurements <file>   reuse an analyzer measurements.json instead of analysing the video

Checks: integrated LUFS within +-1 LU of the target, true peak under the ceiling, LRA under its maximum, boundaries per
minute in [0.7 x conservative, 1.2 x overall], transition shares vs preset (generous), caption rules and plate contrast
from the job's pages, duration within 1.5 s of narration + tail. Exit codes: 0 all passed, 1 a check failed or error, 2 usage.
`;

export async function run(args: string[]): Promise<number> {
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    process.stdout.write(USAGE);
    return args.length === 0 ? 2 : 0;
  }
  const flags = new Map<string, string>();
  for (let index = 0; index < args.length; index++) {
    const flag = args[index] as string;
    const value = args[index + 1];
    if (!flag.startsWith("--") || value === undefined || value.startsWith("--")) {
      process.stderr.write(`${flag.startsWith("--") ? `missing value for ${flag}` : `unexpected argument "${flag}"`}\n`);
      return 2;
    }
    flags.set(flag.slice(2), value);
    index++;
  }
  const render = flags.get("render");
  const presetFile = flags.get("preset");
  if (render === undefined || presetFile === undefined) {
    process.stderr.write(USAGE);
    return 2;
  }
  try {
    const renderDir = resolve(render);
    const preset = await loadPreset(resolve(presetFile));
    const jobFile = join(renderDir, "job.json");
    const job: RenderJob | null = existsSync(jobFile) ? parseRenderJob(JSON.parse(await readFile(jobFile, "utf8"))) : null;

    let measurements: RenderMeasurements;
    const measurementsFile = flags.get("measurements");
    if (measurementsFile !== undefined) {
      measurements = summarizeMeasurements(JSON.parse(await readFile(resolve(measurementsFile), "utf8")));
    } else {
      const video = resolve(flags.get("video") ?? join(renderDir, "lesson.mp4"));
      if (!existsSync(video)) {
        process.stderr.write(`video not found: ${video} (use --video or --measurements)\n`);
        return 2;
      }
      const { analyzeVideo } = await import("../../analyze/run.js");
      const analysis = await analyzeVideo({ file: video, outDir: join(renderDir, "analysis"), only: ["probe", "shots", "transitions", "loudness"], log: (message) => process.stderr.write(`[check] ${message}\n`) });
      measurements = summarizeMeasurements(analysis.measurements);
    }

    const results = runChecks({ preset, measurements, job });
    const out = join(renderDir, "checks.json");
    await writeFile(out, `${JSON.stringify(results, null, 2)}\n`, "utf8");
    process.stdout.write(`${formatTable(results)}\n`);
    const failed = results.filter((result) => !result.passed).length;
    process.stdout.write(`${results.length - failed}/${results.length} checks passed; wrote ${out}\n`);
    return failed === 0 ? 0 : 1;
  } catch (error) {
    process.stderr.write(`check failed: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
