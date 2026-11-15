import { parseArgs } from "node:util";
import { makePair } from "../../pairs/make.js";
import { revealPair } from "../../pairs/key.js";
import { UsageError } from "../../pairs/usage.js";
import { parseSeconds, parseWindow } from "../../pairs/windows.js";

export const summary = "Blind A/B pair: contact sheets + audio table + critic brief, key kept apart (pair make | reveal)";

const USAGE = `Usage:
  npm run kit -- pair make --ref <video> --ref-window <start-end> [--ref-window ...] \\
                           --ours <video> --ours-window <start-end> [--ours-window ...] \\
                           --piece <id> --round <n> --out <dir> --key-dir <dir> \\
                           [--frames 8] [--cols 4] [--mode sheet|strip] [--seed <int>] [--note "text"] [--waves] [--tile-width 480]
  npm run kit -- pair make --mode strip --ref-at <s> [--ref-at ...] --ours-at <s> [--ours-at ...] [--step 1] ... (windows optional)
  npm run kit -- pair make --ref-stills <png> [--ref-stills <png> ...] --ours <video> (--ours-window <start-end> ... | --ours-at <s> ... once per still) \\
                           --piece <id> --round <n> --out <dir> --key-dir <dir> [--cols 4] [--seed <int>] [--note "text"] [--tile-width 480]
    (stills instead of a reference video: no --ref/--ref-window/--ref-at/--mode/--frames/--step/--waves; each still goes through the same
     640x360 / 25 fps / low-bitrate pipeline as ours, ours gives as many frames, audio.md reads "not measurable from stills" for the stills side,
     and the key, with the stills and their hashes, is a blind-pair-key.v2 in <key-dir>)
  npm run kit -- pair reveal --key <file> --pick A|B|none --gap "text" [--key-dir <dir>]

make   Frames (sheet: evenly spaced per window; strip: consecutive frames around an instant) from the reference and ours,
       both through the same 640x360 / 25 fps / low-bitrate pipeline, as A.png and B.png plus audio.md and critic-brief.md
       (and A-audio.png / B-audio.png with --waves) in --out. Which side is A comes from the seed; the mapping, sources and
       image hashes go only to <key-dir>\\<piece>-r<round>.key.json. --out must be empty or hold only earlier pair files.
reveal Prints which side was ours, resolves the critic's pick to ours|reference|none and appends one line to <key-dir>\\rounds.jsonl.
`;

function number(value: string | undefined, name: string, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new UsageError(`${name} must be a number`);
  return n;
}

function required(value: string | undefined, name: string): string {
  if (value === undefined || value === "") throw new UsageError(`${name} is required`);
  return value;
}

async function make(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    strict: true,
    options: {
      ref: { type: "string" },
      "ref-stills": { type: "string", multiple: true },
      "ref-window": { type: "string", multiple: true },
      "ref-at": { type: "string", multiple: true },
      ours: { type: "string" },
      "ours-window": { type: "string", multiple: true },
      "ours-at": { type: "string", multiple: true },
      piece: { type: "string" },
      round: { type: "string" },
      out: { type: "string" },
      "key-dir": { type: "string" },
      frames: { type: "string" },
      cols: { type: "string" },
      mode: { type: "string" },
      step: { type: "string" },
      seed: { type: "string" },
      note: { type: "string" },
      "tile-width": { type: "string" },
      waves: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help === true) {
    process.stdout.write(USAGE);
    return 0;
  }
  const stills = values["ref-stills"] ?? [];
  if (stills.length > 0) {
    const clash = [
      values.ref !== undefined ? "--ref" : "",
      (values["ref-window"] ?? []).length > 0 ? "--ref-window" : "",
      (values["ref-at"] ?? []).length > 0 ? "--ref-at" : "",
      values.mode !== undefined ? "--mode" : "",
      values.frames !== undefined ? "--frames" : "",
      values.step !== undefined ? "--step" : "",
      values.waves === true ? "--waves" : "",
    ].filter((name) => name !== "");
    if (clash.length > 0) throw new UsageError(`--ref-stills replaces --ref/--ref-window/--ref-at and gives one tile per still, so it cannot be combined with ${clash.join(", ")}`);
    const { makeStillsPair } = await import("../../pairs/stills.js");
    const result = await makeStillsPair({
      refStills: stills,
      ours: required(values.ours, "--ours"),
      oursWindows: (values["ours-window"] ?? []).map(parseWindow),
      oursAt: (values["ours-at"] ?? []).map(parseSeconds),
      piece: required(values.piece, "--piece"),
      round: number(required(values.round, "--round"), "--round", 0),
      out: required(values.out, "--out"),
      keyDir: required(values["key-dir"], "--key-dir"),
      cols: number(values.cols, "--cols", 4),
      tileWidth: number(values["tile-width"], "--tile-width", 480),
      seed: values.seed === undefined ? undefined : number(values.seed, "--seed", 0),
      note: values.note,
    });
    process.stdout.write(
      [
        "pair written (stills)",
        `  folder: ${result.outDir}`,
        `  files:  ${result.files.join(", ")}`,
        `  sheets: ${result.width}x${result.height} px, one block of ${result.framesPerRow} tiles per side (${stills.length} stills against ${result.framesPerRow} frames of ours)`,
        `  key:    ${result.keyPath}`,
        "Hand the critic only the folder. Resolve the answer with: pair reveal --key <that key file> --pick A|B|none --gap \"...\"",
        "",
      ].join("\n"),
    );
    return 0;
  }
  const mode = values.mode ?? "sheet";
  if (mode !== "sheet" && mode !== "strip") throw new UsageError('--mode must be "sheet" or "strip"');
  const result = await makePair({
    ref: required(values.ref, "--ref"),
    ours: required(values.ours, "--ours"),
    refWindows: (values["ref-window"] ?? []).map(parseWindow),
    oursWindows: (values["ours-window"] ?? []).map(parseWindow),
    refAt: (values["ref-at"] ?? []).map(parseSeconds),
    oursAt: (values["ours-at"] ?? []).map(parseSeconds),
    piece: required(values.piece, "--piece"),
    round: number(required(values.round, "--round"), "--round", 0),
    out: required(values.out, "--out"),
    keyDir: required(values["key-dir"], "--key-dir"),
    mode,
    frames: number(values.frames, "--frames", 8),
    cols: number(values.cols, "--cols", 4),
    step: number(values.step, "--step", 1),
    tileWidth: number(values["tile-width"], "--tile-width", 480),
    seed: values.seed === undefined ? undefined : number(values.seed, "--seed", 0),
    note: values.note,
    waves: values.waves === true,
  });
  process.stdout.write(
    [
      "pair written",
      `  folder: ${result.outDir}`,
      `  files:  ${result.files.join(", ")}`,
      `  sheets: ${result.width}x${result.height} px, ${result.rows} block${result.rows === 1 ? "" : "s"} of ${result.framesPerRow} frames${result.wavesSize === null ? "" : `; audio pictures ${result.wavesSize.width}x${result.wavesSize.height} px per side`}`,
      `  key:    ${result.keyPath}`,
      "Hand the critic only the folder. Resolve the answer with: pair reveal --key <that key file> --pick A|B|none --gap \"...\"",
      "",
    ].join("\n"),
  );
  return 0;
}

async function reveal(args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    strict: true,
    options: {
      key: { type: "string" },
      pick: { type: "string" },
      gap: { type: "string" },
      "key-dir": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help === true) {
    process.stdout.write(USAGE);
    return 0;
  }
  const pick = required(values.pick, "--pick");
  if (pick !== "A" && pick !== "B" && pick !== "none") throw new UsageError("--pick must be A, B or none");
  const result = await revealPair({ keyPath: required(values.key, "--key"), pick, gap: values.gap ?? "", keyDir: values["key-dir"] });
  process.stdout.write(
    [
      `piece ${result.piece}, round ${result.round}`,
      `  A = ${result.A}`,
      `  B = ${result.B}`,
      `  pick: ${pick} -> ${result.pick}`,
      `  logged to ${result.ledgerPath}${result.alreadyRevealed ? "  (warning: this piece and round were already in the ledger)" : ""}`,
      "",
    ].join("\n"),
  );
  return 0;
}

function isUsageProblem(error: unknown): boolean {
  if (error instanceof UsageError) return true;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && code.startsWith("ERR_PARSE_ARGS");
}

export async function run(args: string[]): Promise<number> {
  const [sub, ...rest] = args;
  try {
    if (sub === "make") return await make(rest);
    if (sub === "reveal") return await reveal(rest);
    process.stdout.write(USAGE);
    return sub === "--help" || sub === "-h" || sub === "help" ? 0 : 2;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return isUsageProblem(error) ? 2 : 1;
  }
}
