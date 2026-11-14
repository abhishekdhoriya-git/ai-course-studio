import type { CaptionPage } from "../catalog/props.js";
import type { CaptionWord } from "../inputs/words-schema.js";
import type { Cue } from "./srt.js";

/** The preset's `captions` block satisfies this structurally. */
export interface CaptionRules {
  maxLines: number;
  maxCharsPerLine: number;
  maxCps: number;
  minDisplayMs: number;
}

export interface CaptionCue extends Cue {
  words: CaptionWord[];
}

export interface CaptionException {
  cueIndex: number;
  reason: string;
}

export interface BuildCaptionOptions {
  /** Narration times (ms) where the picture cuts; a page never holds words from both sides of one. */
  cutTimesMs?: readonly number[];
  /** Gaps at least this long count as pauses (preferred break points). */
  pauseMs?: number;
  /** A page stays up at most this long after its last word, unless reading time needs more. */
  holdMs?: number;
  /** Last moment a page may be on screen (end of the timeline). */
  endLimitMs: number;
}

export interface CaptionViolation {
  index: number;
  kind: "cps" | "min-display" | "max-lines" | "line-length" | "overlap";
  detail: string;
}

const SENTENCE_END = /[.!?…]["'”’)\]]*$/;
const CLAUSE_END = /[,;:–—]["'”’)\]]*$/;
const DEFAULT_PAUSE_MS = 270;
const DEFAULT_HOLD_MS = 1200;
const MAX_PAGE_WORDS = 24;
// Break costs: a sentence end is free, a pause is nearly free, a clause end is cheap, a mid-sentence cut is expensive.
const PAGE_COST = 3;
const SENTENCE_INSIDE_COST = 4;
const PAUSE_INSIDE_COST = 1.5;
const LONELY_WORD_COST = 2;
const SHORTFALL_COST = 1000;

/** Words -> lines for one page, balanced for two lines; null when the page does not fit. A lone overlong word is allowed on its own line. */
export function layoutLines(texts: readonly string[], maxLines: number, maxChars: number): string[] | null {
  const whole = texts.join(" ");
  if (whole.length <= maxChars || texts.length === 1) return [whole];
  if (maxLines < 2) return null;
  if (maxLines === 2) {
    let bestSplit = -1;
    let bestLongest = Number.POSITIVE_INFINITY;
    for (let split = 1; split < texts.length; split++) {
      const first = texts.slice(0, split).join(" ").length;
      const second = texts.slice(split).join(" ").length;
      if (first > maxChars || second > maxChars) continue;
      const longest = Math.max(first, second);
      if (longest < bestLongest) {
        bestLongest = longest;
        bestSplit = split;
      }
    }
    return bestSplit < 0 ? null : [texts.slice(0, bestSplit).join(" "), texts.slice(bestSplit).join(" ")];
  }
  const lines: string[] = [];
  let current = "";
  for (const text of texts) {
    if (current !== "" && current.length + 1 + text.length > maxChars) {
      lines.push(current);
      current = text;
    } else current = current === "" ? text : `${current} ${text}`;
  }
  if (current !== "") lines.push(current);
  return lines.length <= maxLines ? lines : null;
}

/**
 * Words -> caption pages (ms). An optimal segmentation (dynamic programming, deterministic) under the rules: lines and
 * characters per line, reading speed (characters / displayed seconds <= maxCps) and minimum display time. A page may
 * stay up until the next page starts, so pauses buy reading time. Breaks prefer sentence ends, then pauses, then
 * clause ends; words are never split. When the speech is too dense to honour cps / min display even with the pause
 * after the page, the cue is still produced and listed in `exceptions` (the only unavoidable violations).
 */
export function buildCaptionCues(words: readonly CaptionWord[], rules: CaptionRules, options: BuildCaptionOptions): { cues: CaptionCue[]; exceptions: CaptionException[] } {
  const count = words.length;
  if (count === 0) return { cues: [], exceptions: [] };
  const at = (index: number): CaptionWord => words[index] as CaptionWord;
  const cuts = [...(options.cutTimesMs ?? [])].sort((a, b) => a - b);
  const pauseMs = options.pauseMs ?? DEFAULT_PAUSE_MS;
  const holdMs = options.holdMs ?? DEFAULT_HOLD_MS;
  const segment = words.map((word) => cuts.filter((cut) => cut <= word.startMs).length);
  const windowEnd = (last: number): number => (last + 1 < count ? at(last + 1).startMs : options.endLimitMs);
  const gapAfter = (index: number): number => (index + 1 < count ? at(index + 1).startMs - at(index).endMs : Number.POSITIVE_INFINITY);
  const needMs = (chars: number): number => Math.max(rules.minDisplayMs, Math.ceil((chars * 1000) / rules.maxCps));
  const layout = (start: number, end: number): string[] | null => layoutLines(words.slice(start, end).map((word) => word.text), rules.maxLines, rules.maxCharsPerLine);

  const endCost = (last: number): number => {
    if (last === count - 1 || segment[last + 1] !== segment[last]) return 0;
    if (SENTENCE_END.test(at(last).text)) return 0;
    if (gapAfter(last) >= pauseMs) return 1;
    return CLAUSE_END.test(at(last).text) ? 2 : 6;
  };

  const best = new Array<number>(count + 1).fill(Number.POSITIVE_INFINITY);
  const from = new Array<number>(count + 1).fill(-1);
  best[0] = 0;
  for (let end = 1; end <= count; end++) {
    let inside = 0;
    for (let start = end - 1; start >= Math.max(0, end - MAX_PAGE_WORDS); start--) {
      if (segment[start] !== segment[end - 1]) break;
      if (start < end - 1) inside += SENTENCE_END.test(at(start).text) ? SENTENCE_INSIDE_COST : gapAfter(start) >= pauseMs ? PAUSE_INSIDE_COST : 0;
      const lines = layout(start, end);
      if (lines === null) break;
      const required = needMs(lines.join(" ").length);
      const available = windowEnd(end - 1) - at(start).startMs;
      let cost = PAGE_COST + inside + endCost(end - 1) + (end - start === 1 ? LONELY_WORD_COST : 0);
      if (available < required) cost += SHORTFALL_COST + (required - available) / 10;
      const total = (best[start] ?? Number.POSITIVE_INFINITY) + cost;
      if (total < (best[end] ?? Number.POSITIVE_INFINITY)) {
        best[end] = total;
        from[end] = start;
      }
    }
  }

  const ranges: Array<[number, number]> = [];
  for (let end = count; end > 0; ) {
    const start = from[end] ?? -1;
    if (start < 0) throw new Error("caption segmentation failed");
    ranges.push([start, end]);
    end = start;
  }
  ranges.reverse();

  const cues: CaptionCue[] = [];
  const exceptions: CaptionException[] = [];
  ranges.forEach(([start, end], index) => {
    const pageWords = words.slice(start, end);
    const lines = layout(start, end) ?? [pageWords.map((word) => word.text).join(" ")];
    const chars = lines.join(" ").length;
    const startMs = at(start).startMs;
    const lastEnd = at(end - 1).endMs;
    const required = needMs(chars);
    let endMs = Math.min(windowEnd(end - 1), Math.max(lastEnd + holdMs, startMs + required));
    const cut = cuts.find((time) => time >= lastEnd);
    // Leave the screen with the scene when that still leaves enough reading time.
    if (cut !== undefined && cut < endMs && cut >= startMs + required) endMs = cut;
    endMs = Math.max(endMs, startMs + 1);
    if (endMs - startMs < required) exceptions.push({ cueIndex: index, reason: `${chars} characters need ${required} ms but the next words start after ${endMs - startMs} ms` });
    if (lines.some((line) => line.length > rules.maxCharsPerLine)) exceptions.push({ cueIndex: index, reason: `a single word is longer than ${rules.maxCharsPerLine} characters` });
    cues.push({ startMs, endMs, lines, words: pageWords.map((word) => ({ text: word.text, startMs: word.startMs, endMs: word.endMs })) });
  });
  return { cues, exceptions };
}

/** Cues -> pages in frames at `fps`; frames never overlap and every page is at least one frame long. */
export function cuesToPages(cues: readonly CaptionCue[], fps: number): CaptionPage[] {
  const toFrame = (ms: number): number => Math.round((ms * fps) / 1000);
  const pages: CaptionPage[] = [];
  let previousEnd = 0;
  for (const cue of cues) {
    const startFrame = Math.max(toFrame(cue.startMs), previousEnd);
    const endFrame = Math.max(toFrame(cue.endMs), startFrame + 1);
    pages.push({
      startFrame,
      endFrame,
      lines: [...cue.lines],
      words: cue.words.map((word) => {
        const wordStart = Math.max(toFrame(word.startMs), startFrame);
        return { text: word.text.slice(0, 40), startFrame: wordStart, endFrame: Math.max(toFrame(word.endMs), wordStart + 1) };
      }),
    });
    previousEnd = endFrame;
  }
  return pages;
}

/** Recomputes the caption rules on finished cues. `toleranceMs` forgives frame rounding when the cues came from frames. */
export function auditCues(cues: readonly Cue[], rules: CaptionRules, toleranceMs = 0): CaptionViolation[] {
  const violations: CaptionViolation[] = [];
  cues.forEach((cue, index) => {
    const durationMs = cue.endMs - cue.startMs;
    const chars = cue.lines.join(" ").length;
    const cps = (chars * 1000) / Math.max(1, durationMs + toleranceMs);
    if (cps > rules.maxCps) violations.push({ index, kind: "cps", detail: `cue ${index + 1}: ${cps.toFixed(1)} cps over ${rules.maxCps}` });
    if (durationMs + toleranceMs < rules.minDisplayMs) violations.push({ index, kind: "min-display", detail: `cue ${index + 1}: shown ${durationMs} ms, under ${rules.minDisplayMs} ms` });
    if (cue.lines.length > rules.maxLines) violations.push({ index, kind: "max-lines", detail: `cue ${index + 1}: ${cue.lines.length} lines, over ${rules.maxLines}` });
    const longLine = cue.lines.find((line) => line.length > rules.maxCharsPerLine && line.includes(" "));
    if (longLine !== undefined) violations.push({ index, kind: "line-length", detail: `cue ${index + 1}: a line has ${longLine.length} characters, over ${rules.maxCharsPerLine}` });
    const previous = cues[index - 1];
    if (previous !== undefined && cue.startMs < previous.endMs) violations.push({ index, kind: "overlap", detail: `cue ${index + 1} starts before cue ${index} ends` });
  });
  return violations;
}
