import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { UsageError } from "../../pairs/usage.js";
import { BeatsSchema, beatsFromText, DEFAULT_VOICE, synthesize, type BeatInput } from "../../tools/tts.js";

export const summary = "Local placeholder narration with Windows SAPI voices: narration.wav + words.json (caption-words.v1)";

const USAGE = `Usage: npm run kit -- tts (--text-file <txt> | --beats <json file or inline json array of {beatId,text,holdMs?}>) --out <dir>
                         [--voice "${DEFAULT_VOICE}"] [--rate -5..5] [--pause-ms 300] [--host powershell.exe|pwsh.exe]

Writes narration.wav (48 kHz, 16-bit, mono) and words.json (caption-words.v1) to --out. A text file becomes one beat per
blank-line separated paragraph (p01, p02, ...). A beat's optional holdMs (0..10000) adds that much digital silence after its
last word, on top of --pause-ms: the next beat's first word simply comes later. Voices: Microsoft David Desktop and Microsoft Zira Desktop under Windows
PowerShell; PowerShell 7 (pwsh) also has Microsoft David, Mark and Zira, used automatically when the voice is not found.
This is placeholder narration (a Windows-bundled voice, used locally): not the owner's voice, not for release.
`;

function isUsageProblem(error: unknown): boolean {
  if (error instanceof UsageError) return true;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && (code.startsWith("ERR_PARSE_ARGS") || code === "ENOENT");
}

async function loadBeats(textFile: string | undefined, beats: string | undefined): Promise<BeatInput[]> {
  if ((textFile === undefined) === (beats === undefined)) throw new UsageError("give exactly one of --text-file or --beats");
  if (textFile !== undefined) {
    const parsed = beatsFromText(await readFile(textFile, "utf8"));
    if (parsed.length === 0) throw new UsageError(`${textFile} has no text`);
    return parsed;
  }
  const raw = (beats as string).trim().startsWith("[") ? (beats as string) : await readFile(beats as string, "utf8");
  const result = BeatsSchema.safeParse(JSON.parse(raw.replace(/^\uFEFF/, "")));
  if (!result.success) throw new UsageError(`--beats must be a JSON array of {beatId,text,holdMs?}: ${result.error.issues[0]?.message ?? "invalid"}`);
  return result.data;
}

export async function run(args: string[]): Promise<number> {
  try {
    const { values } = parseArgs({
      args,
      strict: true,
      options: {
        "text-file": { type: "string" },
        beats: { type: "string" },
        voice: { type: "string" },
        rate: { type: "string" },
        "pause-ms": { type: "string" },
        out: { type: "string" },
        host: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
    if (values.help === true) {
      process.stdout.write(USAGE);
      return 0;
    }
    if (values.out === undefined) throw new UsageError("--out is required");
    const result = await synthesize({
      beats: await loadBeats(values["text-file"], values.beats),
      voice: values.voice ?? DEFAULT_VOICE,
      rate: Number(values.rate ?? "0"),
      pauseMs: Number(values["pause-ms"] ?? "300"),
      outDir: values.out,
      host: values.host,
    });
    const check = result.timingCheck;
    process.stdout.write(
      [
        `voice ${result.voice} (placeholder narration, local only)`,
        `  ${result.wavPath}  ${result.words.durationMs} ms`,
        `  ${result.wordsPath}  ${result.words.words.length} words, ${result.words.beats.length} beats`,
        `  timing check: ${check.within}/${check.checked} pause-preceded word starts within ${check.toleranceMs} ms of an energy onset (max |delta| ${Number.isFinite(check.maxAbsDeltaMs) ? check.maxAbsDeltaMs : "n/a"} ms)`,
        "",
      ].join("\n"),
    );
    return 0;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return isUsageProblem(error) ? 2 : 1;
  }
}
