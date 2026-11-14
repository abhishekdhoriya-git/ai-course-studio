/** SRT / WebVTT writers. Cue times are whole milliseconds; text lines are written as given. */
export interface Cue {
  startMs: number;
  endMs: number;
  lines: readonly string[];
}

const pad = (value: number, width: number): string => String(value).padStart(width, "0");

export function formatTimestamp(ms: number, separator: "," | "."): string {
  const total = Math.max(0, Math.round(ms));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}${separator}${pad(total % 1000, 3)}`;
}

const block = (cue: Cue, index: number, separator: "," | "."): string =>
  `${index + 1}\n${formatTimestamp(cue.startMs, separator)} --> ${formatTimestamp(cue.endMs, separator)}\n${cue.lines.join("\n")}\n`;

/** Numbered cues separated by one blank line; the file ends with a single newline. */
export function toSrt(cues: readonly Cue[]): string {
  return cues.map((cue, index) => block(cue, index, ",")).join("\n");
}

/** WEBVTT header, a blank line, then numbered cues with `.` before the milliseconds. */
export function toVtt(cues: readonly Cue[]): string {
  return `WEBVTT\n\n${cues.map((cue, index) => block(cue, index, ".")).join("\n")}`;
}
