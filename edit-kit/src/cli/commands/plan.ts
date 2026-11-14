import { resolve } from "node:path";
import { planFromFiles } from "../../plan/plan.js";

export const summary = "Plan an edit: apply a preset to narrated beats (edit-input + words file) and write job.json + captions";

const USAGE = `Usage: npm run kit -- plan --input <edit-input.json> --preset <style-spec.json> --out <dir> [--seed-note <text>]

  --input <file>       edit-input.v1 JSON (beats, roles, on-screen text; paths inside are relative to this file)
  --preset <file>      style-spec.v2 preset (e.g. presets/ref-agents-course/style-spec.json)
  --out <dir>          writes job.json, captions.srt, captions.vtt and plan-report.json here
  --seed-note <text>   mixed into the random seed to ask for another (still reproducible) edit

Same input + preset + seed note => byte-identical job.json. Exit codes: 0 ok, 1 failure, 2 invalid usage.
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
  const input = flags.get("input");
  const preset = flags.get("preset");
  const out = flags.get("out");
  if (input === undefined || preset === undefined || out === undefined) {
    process.stderr.write(USAGE);
    return 2;
  }
  const seedNote = flags.get("seed-note");
  try {
    const { result, files } = await planFromFiles({ inputPath: resolve(input), presetPath: resolve(preset), outDir: resolve(out), ...(seedNote === undefined ? {} : { seedNote }) });
    const { timeline } = result.job;
    const transitions = result.scenes.filter((scene) => scene.transitionIn !== undefined).length;
    process.stdout.write(
      `planned ${result.job.jobId}: ${result.scenes.length} scenes, ${result.totalFrames} frames (${(result.totalFrames / timeline.fps).toFixed(1)} s @ ${timeline.fps} fps), ` +
        `${transitions} transitions, ${result.cues.length} caption pages, seed ${result.seed}\n`,
    );
    for (const exception of result.captionExceptions) process.stdout.write(`caption exception (cue ${exception.cueIndex + 1}): ${exception.reason}\n`);
    for (const warning of result.warnings) process.stdout.write(`warning: ${warning}\n`);
    for (const file of files) process.stdout.write(`wrote ${file}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`plan failed: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
