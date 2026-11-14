import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseRenderJob } from "../../core/job.js";
import { UsageError } from "../../pairs/usage.js";
import { buildSampleJob, renderKitStill } from "../../render/still.js";

export const summary = "Render one PNG frame of a render job (or a built-in sample) through the Remotion composition";

const USAGE = `Usage: npm run kit -- still --job <job.json> --frame <n> --out <png> [--scale 0.5] [--no-captions]
       npm run kit -- still --sample --frame <n> --out <png> [--scale 0.5] [--no-captions] [--canvas 1920x1080@30]

Bundles the Remotion composition (cached under scratch), stages the job's audio, and renders one still, so a layout can be
checked without rendering a video. --sample writes a small generated job (tone narration, placeholder presenter, fallback
cards, caption pages) to scratch and uses it; the sample is also left there as sample/job.json.
`;

function parseCanvas(value: string): { width: number; height: number; fps: number } {
  const match = /^(\d+)x(\d+)@(\d+)$/.exec(value);
  if (match === null) throw new UsageError('--canvas must look like "1920x1080@30"');
  return { width: Number(match[1]), height: Number(match[2]), fps: Number(match[3]) };
}

export async function run(args: string[]): Promise<number> {
  try {
    const { values } = parseArgs({
      args,
      strict: true,
      options: {
        job: { type: "string" },
        sample: { type: "boolean" },
        frame: { type: "string" },
        out: { type: "string" },
        scale: { type: "string" },
        "no-captions": { type: "boolean" },
        canvas: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
    if (values.help === true) {
      process.stdout.write(USAGE);
      return 0;
    }
    if (values.out === undefined) throw new UsageError("--out is required");
    if ((values.job === undefined) === (values.sample !== true)) throw new UsageError("pass exactly one of --job <job.json> or --sample");
    const frame = Number(values.frame ?? "0");
    if (!Number.isInteger(frame) || frame < 0) throw new UsageError("--frame must be a whole number >= 0");
    const scale = Number(values.scale ?? "1");
    if (!Number.isFinite(scale) || scale <= 0 || scale > 4) throw new UsageError("--scale must be a number above 0 and at most 4");

    let source: { job: Awaited<ReturnType<typeof buildSampleJob>>["job"]; jobDir: string };
    if (values.job === undefined) {
      source = await buildSampleJob(values.canvas === undefined ? undefined : parseCanvas(values.canvas));
    } else {
      const file = resolve(values.job);
      source = { job: parseRenderJob(JSON.parse(await readFile(file, "utf8")) as unknown), jobDir: dirname(file) };
    }
    const result = await renderKitStill({ ...source, frame, out: values.out, scale, captions: values["no-captions"] !== true });
    process.stdout.write(`${result.out}\n  frame ${result.frame} of ${result.durationInFrames}, ${result.width}x${result.height}, bundle ${result.bundleCached ? "reused" : "built"}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    const code = (error as { code?: unknown } | null)?.code;
    const invalid = error instanceof UsageError || (error instanceof Error && error.name === "ZodError") || (typeof code === "string" && code.startsWith("ERR_PARSE_ARGS"));
    return invalid ? 2 : 1;
  }
}
