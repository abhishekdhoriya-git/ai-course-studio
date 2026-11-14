import { createHash } from "node:crypto";
import { UsageError } from "./usage.js";

export interface TimeWindow {
  start: number;
  end: number;
}

const CLOCK = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/;
const PLAIN = /^\d+(?:\.\d+)?$/;

/** Seconds from `12`, `12.5`, `2:03` or `1:02:03.5`. */
export function parseSeconds(text: string): number {
  const trimmed = text.trim();
  if (PLAIN.test(trimmed)) return Number(trimmed);
  const match = CLOCK.exec(trimmed);
  if (match === null) throw new UsageError(`"${text}" is not a time (use seconds, m:ss or h:mm:ss)`);
  const hours = match[1] === undefined ? 0 : Number(match[1]);
  return hours * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

/** `start-end` in seconds, e.g. `12-30.5` or `1:00-1:20`. The end must come after the start. */
export function parseWindow(text: string): TimeWindow {
  const parts = text.trim().split("-");
  if (parts.length !== 2 || parts[0] === undefined || parts[1] === undefined) throw new UsageError(`"${text}" is not a window (use start-end, e.g. 12-30)`);
  const start = parseSeconds(parts[0]);
  const end = parseSeconds(parts[1]);
  if (!(end > start)) throw new UsageError(`window "${text}" must end after it starts`);
  return { start, end };
}

/** Which side of a pair is ours: a hash of seed, piece and round, so equal seeds never repeat one assignment for every piece. */
export function oursSideFor(seed: number, piece: string, round: number): "A" | "B" {
  const digest = createHash("sha256").update(`blind-pair:v1:${seed}:${piece}:${round}`).digest();
  return ((digest[0] ?? 0) & 1) === 0 ? "A" : "B";
}
