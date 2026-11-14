import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { UsageError } from "../../pairs/usage.js";
import { encodeBed, MOODS, synthesizeBed, type Mood } from "../../tools/music-synth.js";

export const summary = "Procedural royalty-free background-music bed (own synthesis, loops cleanly, about -23 LUFS)";

const USAGE = `Usage: npm run kit -- music --out <wav> [--seconds 60] [--bpm 90] [--key "A minor"] [--mood calm|bright|focus] [--seed 1] [--sample-rate 48000]

Soft detuned pads, a quiet bass, a sparse pluck arpeggio and (bright, focus) very soft percussion, all synthesised here with
no samples. The tail is folded onto the start so the bed loops without a seam; it is normalised to about -23 LUFS with the
peak held under -1 dBFS. The same options and seed always write the same bytes.
`;

export async function run(args: string[]): Promise<number> {
  try {
    const { values } = parseArgs({
      args,
      strict: true,
      options: {
        out: { type: "string" },
        seconds: { type: "string" },
        bpm: { type: "string" },
        key: { type: "string" },
        mood: { type: "string" },
        seed: { type: "string" },
        "sample-rate": { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
    if (values.help === true) {
      process.stdout.write(USAGE);
      return 0;
    }
    if (values.out === undefined) throw new UsageError("--out is required");
    const mood = (values.mood ?? "calm") as Mood;
    if (!MOODS.includes(mood)) throw new UsageError(`--mood must be one of ${MOODS.join(", ")}`);
    const bed = synthesizeBed({
      seconds: Number(values.seconds ?? "60"),
      bpm: Number(values.bpm ?? "90"),
      key: values.key ?? "A minor",
      mood,
      seed: Number(values.seed ?? "1"),
      sampleRate: Number(values["sample-rate"] ?? "48000"),
    });
    const out = resolve(values.out);
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, encodeBed(bed));
    process.stdout.write(`${out}\n  ${(bed.left.length / bed.sampleRate).toFixed(1)} s, ${bed.sampleRate} Hz stereo, ${bed.lufs.toFixed(1)} LUFS, peak ${(20 * Math.log10(bed.peak)).toFixed(1)} dBFS\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    const code = (error as { code?: unknown } | null)?.code;
    return error instanceof UsageError || (typeof code === "string" && code.startsWith("ERR_PARSE_ARGS")) ? 2 : 1;
  }
}
