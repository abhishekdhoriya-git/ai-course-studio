import { appendFile, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { UsageError } from "./usage.js";

const Side = z.enum(["A", "B"]);
const SourceRef = z.object({ path: z.string(), sizeBytes: z.number(), modifiedMs: z.number() });
const Row = z.object({
  window: z.object({ start: z.number(), end: z.number() }).nullable(),
  at: z.number().nullable(),
  audio: z.object({ start: z.number(), end: z.number() }),
  frameTimes: z.array(z.number()),
});

/** Everything that could unblind a pair. It is written next to the lead's notes, never into the folder a critic reads. */
export const PairKeySchema = z.object({
  schema: z.literal("blind-pair-key.v1"),
  piece: z.string(),
  round: z.number().int(),
  seed: z.number().int(),
  createdAt: z.string(),
  mode: z.enum(["sheet", "strip"]),
  oursSide: Side,
  referenceSide: Side,
  sources: z.object({ reference: SourceRef, ours: SourceRef }),
  rows: z.object({ reference: z.array(Row), ours: z.array(Row) }),
  layout: z.object({ frames: z.number().int(), cols: z.number().int(), step: z.number().int(), tile: z.object({ width: z.number().int(), height: z.number().int() }), waves: z.boolean() }),
  profile: z.record(z.string(), z.unknown()),
  outputs: z.record(z.string(), z.object({ sha256: z.string(), bytes: z.number().int() })),
});

export type PairKey = z.infer<typeof PairKeySchema>;

export function keyFileName(piece: string, round: number): string {
  return `${piece}-r${round}.key.json`;
}

export async function readKey(path: string): Promise<PairKey> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    throw new UsageError(`cannot read key file ${path}`);
  }
  const parsed = PairKeySchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new UsageError(`${path} is not a blind-pair-key.v1 file: ${parsed.error.issues[0]?.message ?? "invalid"}`);
  return parsed.data;
}

export interface RevealOptions {
  keyPath: string;
  pick: "A" | "B" | "none";
  gap: string;
  keyDir?: string | undefined;
  now?: Date;
}

export interface RevealResult {
  piece: string;
  round: number;
  A: "ours" | "reference";
  B: "ours" | "reference";
  pick: "ours" | "reference" | "none";
  ledgerPath: string;
  alreadyRevealed: boolean;
}

/** Resolves a critic's pick to ours/reference and appends one JSON line to `rounds.jsonl` in the key directory. */
export async function revealPair(options: RevealOptions): Promise<RevealResult> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(options.keyPath, "utf8"));
  } catch {
    throw new UsageError(`cannot read key file ${options.keyPath}`);
  }
  // Only the fields every key version shares, so a stills key (blind-pair-key.v2) resolves like a video key (v1).
  const core = z.object({ schema: z.enum(["blind-pair-key.v1", "blind-pair-key.v2"]), piece: z.string(), round: z.number().int(), oursSide: Side }).safeParse(raw);
  if (!core.success) throw new UsageError(`${options.keyPath} is not a blind-pair key file: ${core.error.issues[0]?.message ?? "invalid"}`);
  const key = core.data;
  if (options.pick !== "none" && options.gap.trim() === "") throw new UsageError("--gap is required when a side was picked (one observable gap)");
  const A = key.oursSide === "A" ? "ours" : "reference";
  const B = key.oursSide === "B" ? "ours" : "reference";
  const pick = options.pick === "none" ? "none" : options.pick === "A" ? A : B;
  const ledgerPath = join(options.keyDir ?? dirname(options.keyPath), "rounds.jsonl");
  let existing = "";
  try {
    existing = await readFile(ledgerPath, "utf8");
  } catch {
    existing = "";
  }
  const alreadyRevealed = existing.split(/\r?\n/).some((line) => {
    if (line.trim() === "") return false;
    try {
      const entry = JSON.parse(line) as { piece?: unknown; round?: unknown };
      return entry.piece === key.piece && entry.round === key.round;
    } catch {
      return false;
    }
  });
  const entry = { piece: key.piece, round: key.round, pick, gap: options.gap.trim(), time: (options.now ?? new Date()).toISOString() };
  const prefix = existing !== "" && !existing.endsWith("\n") ? "\n" : "";
  await appendFile(ledgerPath, `${prefix}${JSON.stringify(entry)}\n`, "utf8");
  return { piece: key.piece, round: key.round, A, B, pick, ledgerPath, alreadyRevealed };
}
