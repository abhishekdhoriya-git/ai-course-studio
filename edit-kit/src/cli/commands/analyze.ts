import { resolve } from "node:path";
import { analyzeVideo, SECTION_NAMES, type AnalyzeOptions } from "../../analyze/run.js";

export const summary = "Measure a video window: shots, transitions, classes, loudness, speech, music, palette, layout, motion, captions";

const USAGE = `Usage: npm run kit -- analyze <video> --out <dir> [options]

  --out <dir>          directory for measurements.json, per-measurement JSON, shots-timeline.json, frames-series.csv, report.md
  --only a,b,c         subset of: ${SECTION_NAMES.join(", ")} (prerequisites are computed but only these are written)
  --start <s> --end <s>  analyse only this window of the video (absolute seconds); works on any video
  --json               print the aggregate measurements.v1 JSON on stdout
  --cache <dir>        cache directory for decoded frames/audio features (default: <scratch>/analyze-cache)
  --aggregate <path>   also write the parameters-only aggregate JSON here
  --markdown <path>    also write the human-readable report here
  --moments <path>     write exemplar windows per class/transition (scratch only)
  --calibration <path> embed a hand-check summary JSON in the shots section
  --review <dir>       write review contact sheets (precision pairs, recall strip) to scratch
  --review-start <s>   start of the recall strip (default 20 % into the window)

Exit codes: 0 ok, 1 failure, 2 invalid usage.
`;

export async function run(args: string[]): Promise<number> {
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    process.stdout.write(USAGE);
    return args.length === 0 ? 2 : 0;
  }
  const flags = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--json") flags.set("json", "1");
    else if (a.startsWith("--")) {
      const value = args[i + 1];
      if (value === undefined || value.startsWith("--")) {
        process.stderr.write(`missing value for ${a}\n`);
        return 2;
      }
      flags.set(a.slice(2), value);
      i++;
    } else positional.push(a);
  }
  const file = positional[0];
  const out = flags.get("out");
  if (file === undefined || out === undefined) {
    process.stderr.write(USAGE);
    return 2;
  }
  const number = (name: string): number | undefined => {
    const v = flags.get(name);
    return v === undefined ? undefined : Number(v);
  };
  for (const name of ["start", "end", "review-start"]) {
    const v = number(name);
    if (v !== undefined && !Number.isFinite(v)) {
      process.stderr.write(`--${name} must be a number of seconds\n`);
      return 2;
    }
  }
  const json = flags.has("json");
  const options: AnalyzeOptions = {
    file: resolve(file),
    outDir: resolve(out),
    log: (m) => process.stderr.write(`[analyze] ${m}\n`),
  };
  const only = flags.get("only");
  if (only !== undefined) options.only = only.split(",").map((s) => s.trim()).filter((s) => s !== "");
  const start = number("start");
  const end = number("end");
  if (start !== undefined) options.startS = start;
  if (end !== undefined) options.endS = end;
  const cache = flags.get("cache");
  if (cache !== undefined) options.cacheRoot = resolve(cache);
  for (const [flag, key] of [["aggregate", "aggregatePath"], ["markdown", "markdownPath"], ["moments", "momentsPath"], ["calibration", "calibrationPath"], ["review", "reviewDir"]] as const) {
    const v = flags.get(flag);
    if (v !== undefined) options[key] = resolve(v);
  }
  const reviewStart = number("review-start");
  if (reviewStart !== undefined) options.reviewStartS = reviewStart;
  try {
    const result = await analyzeVideo(options);
    if (json) process.stdout.write(`${JSON.stringify(result.measurements, null, 2)}\n`);
    else {
      const m = result.measurements.measurements;
      const shots = m.shots;
      process.stdout.write(`analysed ${result.measurements.source.fileName} window ${result.measurements.window.startS}-${result.measurements.window.endS} s\n`);
      if (shots?.status === "ok") process.stdout.write(`shots ${shots.count}, mean ${shots["meanS"]} s, median ${shots["medianS"]} s, boundaries/min ${shots.cutsPerMinute.overall}\n`);
      const loud = m.loudness;
      if (loud?.status === "ok") process.stdout.write(`loudness ${loud.integratedLufs} LUFS, LRA ${loud.lra}, true peak ${loud.truePeakDbfs} dBFS\n`);
      process.stdout.write(`wrote ${result.files.length} files under ${options.outDir}\n`);
    }
    return 0;
  } catch (error) {
    process.stderr.write(`analyze failed: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
