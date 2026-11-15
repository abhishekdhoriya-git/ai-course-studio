/**
 * Pure geometry, text-fit and timing helpers for the explainer graphics. No React and no remotion import: everything
 * here runs in Node, so bubble avoidance, text fitting and entrance timing are unit-tested (tests/graphics-logic.test.ts).
 * Components feed it preset tokens (all px/frames already resolved for the canvas) and draw the returned rectangles.
 */
import { splitAccentText } from "../../catalog/props.js";
import type { PipCorner } from "../../preset/resolve.js";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type CatalogCorner = "top-right" | "bottom-right" | "bottom-left" | "top-left";

const PIP_BY_CATALOG: Record<CatalogCorner, PipCorner> = { "top-right": "topRight", "bottom-right": "bottomRight", "bottom-left": "bottomLeft", "top-left": "topLeft" };
export const pipCorner = (corner: CatalogCorner): PipCorner => PIP_BY_CATALOG[corner];

export const rectsOverlap = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const insideRect = (inner: Rect, outer: Rect, tolerance = 1): boolean => inner.x >= outer.x - tolerance && inner.y >= outer.y - tolerance && inner.x + inner.w <= outer.x + outer.w + tolerance && inner.y + inner.h <= outer.y + outer.h + tolerance;
const inflate = (rect: Rect, by: number): Rect => ({ x: rect.x - by, y: rect.y - by, w: rect.w + 2 * by, h: rect.h + 2 * by });

/**
 * Rectangles inside `safe` that keep `gap` px away from the presenter bubble: one beside it (full height) and one
 * above/below it (full width). The caller lays its content out in each and keeps the better plan, so content is
 * shifted and fitted into the remaining area instead of overlapping the bubble.
 */
export function clearRegions(safe: Rect, bubble: Rect | undefined, gap: number): Rect[] {
  if (bubble === undefined) return [safe];
  const keep = inflate(bubble, gap);
  if (!rectsOverlap(safe, keep)) return [safe];
  const onRight = bubble.x + bubble.w / 2 > safe.x + safe.w / 2;
  const onTop = bubble.y + bubble.h / 2 < safe.y + safe.h / 2;
  const beside: Rect = onRight ? { x: safe.x, y: safe.y, w: keep.x - safe.x, h: safe.h } : { x: keep.x + keep.w, y: safe.y, w: safe.x + safe.w - (keep.x + keep.w), h: safe.h };
  const clear: Rect = onTop ? { x: safe.x, y: keep.y + keep.h, w: safe.w, h: safe.y + safe.h - (keep.y + keep.h) } : { x: safe.x, y: safe.y, w: safe.w, h: keep.y - safe.y };
  const usable = [beside, clear].filter((rect) => rect.w >= 1 && rect.h >= 1);
  return usable.length > 0 ? usable : [safe];
}

/** The plan with the highest score; the first wins a tie (regions are listed beside-the-bubble first). */
export function bestPlan<T extends { score: number }>(plans: readonly T[]): T {
  const first = plans[0];
  if (first === undefined) throw new Error("bestPlan needs at least one plan");
  return plans.reduce((best, plan) => (plan.score > best.score ? plan : best), first);
}

// ---- colour -------------------------------------------------------------------------------------------------

export function hexToRgb(hex: string): [number, number, number] {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const value = Number.parseInt(match?.[1] ?? "000000", 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}
export function mixHex(from: string, to: string, amount: number): string {
  const [r1, g1, b1] = hexToRgb(from);
  const [r2, g2, b2] = hexToRgb(to);
  const channel = (a: number, b: number): string => Math.round(a + (b - a) * amount).toString(16).padStart(2, "0");
  return `#${channel(r1, r2)}${channel(g1, g2)}${channel(b1, b2)}`;
}
export function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ---- accent text --------------------------------------------------------------------------------------------

export interface AccentWord {
  word: string;
  accent: boolean;
  /** False when the word was glued to the previous run (`un**believ**able`). */
  spaceBefore: boolean;
}
export const plainText = (text: string): string =>
  splitAccentText(text)
    .map((run) => run.text)
    .join("");

/** Words of an accent string with their accent flag; `**two words**` flags both words. */
export function accentWords(text: string): AccentWord[] {
  const words: AccentWord[] = [];
  let pendingSpace = false;
  for (const run of splitAccentText(text)) {
    for (const part of run.text.split(/(\s+)/)) {
      if (part === "") continue;
      if (/^\s+$/.test(part)) {
        pendingSpace = true;
        continue;
      }
      words.push({ word: part, accent: run.accent, spaceBefore: words.length > 0 && pendingSpace });
      pendingSpace = false;
    }
  }
  return words;
}

// ---- text measuring and fitting ------------------------------------------------------------------------------

export type Measure = (text: string, fontSize: number, weight: number) => number;
const NARROW = new Set([..."iljI.,;:'!|"]);
const THIN = new Set([..."frt"]);

/** Conservative Inter width model (about 4 % wider than the real font), so fitted text never overflows its box. */
export const estimateWidth: Measure = (text, fontSize, weight) => {
  let em = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (char === " ") em += 0.27;
    else if (code > 0x2e7f) em += 1;
    else if (NARROW.has(char)) em += 0.28;
    else if (THIN.has(char)) em += 0.4;
    else if (char === "m") em += 0.9;
    else if (char === "w" || char === "M") em += 0.86;
    else if (char === "W" || char === "@") em += 1;
    else if (char >= "A" && char <= "Z") em += 0.7;
    else if (char >= "0" && char <= "9") em += 0.64;
    else if (char >= "a" && char <= "z") em += 0.58;
    else em += 0.5;
  }
  return em * fontSize * (weight >= 700 ? 1.03 : 1) * 1.04;
};

/** Greedy word wrap; a word wider than the box is split by characters (CSS `overflow-wrap: anywhere` does the same). */
export function wrapWords(text: string, maxWidth: number, fontSize: number, weight: number, measure: Measure = estimateWidth): string[] {
  const limit = Math.max(1, maxWidth);
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter((part) => part !== "")) {
    const candidate = line === "" ? word : `${line} ${word}`;
    if (measure(candidate, fontSize, weight) <= limit) {
      line = candidate;
      continue;
    }
    if (line !== "") lines.push(line);
    line = "";
    if (measure(word, fontSize, weight) <= limit) {
      line = word;
      continue;
    }
    let piece = "";
    for (const char of word) {
      if (piece !== "" && measure(piece + char, fontSize, weight) > limit) {
        lines.push(piece);
        piece = "";
      }
      piece += char;
    }
    line = piece;
  }
  if (line !== "") lines.push(line);
  return lines.length > 0 ? lines : [""];
}

export interface TextFit {
  fontSize: number;
  lines: string[];
  lineHeight: number;
  height: number;
  width: number;
  fits: boolean;
}
export interface FitOptions {
  text: string;
  maxWidth: number;
  maxHeight: number;
  maxFont: number;
  minFont: number;
  weight: number;
  lineHeightEm?: number;
  maxLines?: number;
  measure?: Measure;
}

/** Largest font size in [minFont, maxFont] whose wrapped text fits the box; at minFont it reports `fits: false` instead of clipping. */
export function fitText(options: FitOptions): TextFit {
  const measure = options.measure ?? estimateWidth;
  const lineHeightEm = options.lineHeightEm ?? 1.2;
  const maxLines = options.maxLines ?? Number.POSITIVE_INFINITY;
  const floor = Math.max(1, Math.min(options.minFont, options.maxFont));
  let font = Math.max(floor, options.maxFont);
  for (;;) {
    font = Math.round(font * 2) / 2;
    const lines = wrapWords(options.text, options.maxWidth, font, options.weight, measure);
    const height = lines.length * font * lineHeightEm;
    const fits = lines.length <= maxLines && height <= options.maxHeight + 0.5;
    if (fits || font <= floor) {
      const width = Math.min(Math.max(1, options.maxWidth), Math.max(...lines.map((line) => measure(line, font, options.weight))));
      return { fontSize: font, lines, lineHeight: font * lineHeightEm, height, width, fits };
    }
    font = Math.max(floor, font - Math.max(0.5, font * 0.03));
  }
}

// ---- timing --------------------------------------------------------------------------------------------------

export interface MotionFrames {
  entranceFrames: number;
  staggerFrames: number;
}
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** Linear 0..1 progress of an entrance that starts at `start` and lasts `duration` frames (the easing is applied by the caller). */
export const revealProgress = (frame: number, start: number, duration: number): number => clamp01((frame - start) / Math.max(1, duration));
export const staggerStarts = (count: number, first: number, stagger: number): number[] => Array.from({ length: count }, (_, index) => first + index * stagger);

/** The preset stagger, compressed only when the last sibling would otherwise enter after `share` of the layer. */
export function fitStagger(count: number, durationFrames: number | undefined, motion: MotionFrames, first = motion.entranceFrames, share = 0.6): number {
  if (durationFrames === undefined || count <= 1) return motion.staggerFrames;
  const room = Math.floor((durationFrames * share - first) / (count - 1));
  return Math.max(1, Math.min(motion.staggerFrames, room));
}

/** Statement lines: spread over about 70 % of the layer, never faster than the preset stagger nor slower than 4x it, and finished by 90 %. */
export function lineStarts(count: number, durationFrames: number | undefined, motion: MotionFrames, first = motion.entranceFrames * 2): number[] {
  const preferred = durationFrames === undefined ? motion.staggerFrames * 2 : Math.floor((durationFrames * 0.7) / Math.max(1, count));
  let interval = Math.min(motion.staggerFrames * 4, Math.max(motion.staggerFrames, preferred));
  if (durationFrames !== undefined && count > 1) {
    const room = Math.floor((durationFrames * 0.9 - motion.entranceFrames - first) / (count - 1));
    interval = Math.max(1, Math.min(interval, room));
  }
  return staggerStarts(count, first, interval);
}

/** Kinetic headline words: a quarter of the sibling stagger apart (3 frames at 30 fps), the whole run inside 40 % of the layer. */
export function wordStarts(count: number, durationFrames: number | undefined, motion: MotionFrames): number[] {
  let interval = Math.min(4, Math.max(1, Math.round(motion.staggerFrames / 4)));
  if (durationFrames !== undefined && count > 1) interval = Math.max(1, Math.min(interval, Math.floor((durationFrames * 0.4) / (count - 1))));
  return staggerStarts(count, 0, interval);
}

// ---- cards-row -----------------------------------------------------------------------------------------------

export interface CardSpec {
  index?: string | undefined;
  title: string;
  body?: string | undefined;
  icon: boolean;
}
export interface CardLayout {
  rect: Rect;
  pad: number;
  indexFont: number;
  titleFont: number;
  titleLines: string[];
  chip: number;
  chipGap: number;
  bodyFont: number;
  bodyLines: string[];
  indexGap: number;
  bodyGap: number;
  /** 1 = base type sizes; lower = shrunk to fit the card. */
  scale: number;
  fits: boolean;
  /** Height the content needs at this scale (padding included). */
  needed: number;
  /** The icon sits in a big chip above the title (two or three wide cards) instead of a small one beside it. */
  stacked: boolean;
  /** Icon glyph size in px, inside the chip. */
  glyph: number;
}

const TITLE_LH = 1.2;
const BODY_LH = 1.4;

export interface CardLayoutOptions {
  /** A glyph of at least 1.27 x the headline size (97 px at 1080p) in a chip above the title, instead of a small icon beside it. */
  stacked?: boolean;
  /** A title never grows beyond this size: the scene's heading, which is never smaller than a card title. */
  titleCap?: number;
}

/**
 * Type sizes, wrapping and rhythm inside one card of w x h. Sizes are fractions of the headline size (`baseFont`: title 0.86, body 0.56,
 * index up to 1.4), so they follow the preset; they shrink (to a quarter at most) until everything fits. At scale >= 0.8 the title is
 * about 52 px and the body about 34 px at 1080p.
 */
export function layoutCard(spec: CardSpec, w: number, h: number, baseFont: number, measure: Measure = estimateWidth, options: CardLayoutOptions = {}): Omit<CardLayout, "rect"> {
  const pad = Math.round(Math.min(w * 0.085, baseFont * 0.6));
  const innerW = w - 2 * pad;
  const hasIndex = spec.index !== undefined;
  // Wide cards (two or three across) start from larger type, up to 1.4x; narrow ones from the base sizes.
  const start = Math.min(1.4, Math.max(1, w / (baseFont * 6.2)));
  const widest = (text: string, font: number, weight: number): number => Math.max(0, ...text.split(/\s+/).filter((word) => word !== "").map((word) => measure(word, font, weight)));
  const attempt = (scale: number, withChip: boolean): Omit<CardLayout, "rect"> => {
    const unit = Math.min(scale, 1);
    const stacked = withChip && options.stacked === true;
    const titleFont = Math.max(9, Math.min(Math.round(baseFont * 0.86 * scale), options.titleCap ?? Number.POSITIVE_INFINITY));
    const bodyFont = Math.max(9, Math.round(baseFont * 0.56 * scale));
    const indexFont = hasIndex ? Math.max(9, Math.round(Math.min(w * 0.28, baseFont * 1.4) * (0.5 + 0.5 * unit))) : 0;
    const inlineChip = Math.round(titleFont * 1.3);
    const glyph = stacked ? Math.round(baseFont * 1.27 * Math.min(1.15, Math.max(0.75, scale))) : Math.round(inlineChip * 0.58);
    const chip = !withChip ? 0 : stacked ? Math.round(glyph * 1.45) : inlineChip;
    const chipGap = withChip && !stacked ? Math.round(titleFont * 0.4) : 0;
    const titleW = stacked ? innerW : innerW - chip - chipGap;
    const titleLines = wrapWords(spec.title, titleW, titleFont, 600, measure);
    const titleBlock = withChip && !stacked ? Math.max(chip, (chip - titleFont * TITLE_LH) / 2 + titleLines.length * titleFont * TITLE_LH) : titleLines.length * titleFont * TITLE_LH;
    const bodyLines = spec.body === undefined ? [] : wrapWords(spec.body, innerW, bodyFont, 500, measure);
    // Stacked: the chip and the index share the top row.
    const topRow = stacked ? Math.max(chip, indexFont) : indexFont;
    const indexGap = hasIndex || stacked ? Math.round(baseFont * 0.3 * unit) : 0;
    const bodyGap = bodyLines.length > 0 ? Math.round(baseFont * 0.22 * unit) : 0;
    const needed = 2 * pad + topRow + indexGap + titleBlock + bodyGap + bodyLines.length * bodyFont * BODY_LH;
    // A word wider than its line would be split mid-word: that does not count as fitting.
    const wordsFit = widest(spec.title, titleFont, 600) <= titleW && (spec.body === undefined || widest(spec.body, bodyFont, 500) <= innerW);
    return { pad, indexFont, titleFont, titleLines, chip, chipGap, bodyFont, bodyLines, indexGap, bodyGap, scale, fits: needed <= h && wordsFit, needed, stacked, glyph };
  };
  let last = attempt(start, spec.icon);
  for (let step = 0; ; step++) {
    const scale = Math.max(0.25, start - step * 0.03);
    // The icon chip is the first thing to go when the title does not fit beside it.
    for (const withChip of spec.icon ? [true, false] : [false]) {
      last = attempt(scale, withChip);
      if (last.fits) return last;
    }
    if (scale <= 0.25) return last;
  }
}

export interface PillMetrics {
  font: number;
  padX: number;
  padY: number;
  width: number;
  height: number;
}
export function pillMetrics(text: string, font: number, measure: Measure = estimateWidth): PillMetrics {
  const padX = Math.round(font * 0.75);
  const padY = Math.round(font * 0.32);
  return { font, padX, padY, width: Math.ceil(measure(text, font, 600)) + 2 * padX, height: Math.round(font * 1.2) + 2 * padY };
}

export interface CardsPlanInput {
  region: Rect;
  /** tokens.headline.fontSize */
  baseFont: number;
  gap: number;
  heading?: string | undefined;
  pill?: string | undefined;
  cards: readonly CardSpec[];
  measure?: Measure;
}
export interface CardsPlan {
  region: Rect;
  headingRect: Rect | undefined;
  heading: TextFit | undefined;
  pill: PillMetrics | undefined;
  cards: Array<CardLayout>;
  rows: number[];
  /** Larger cards score higher; cards whose text had to shrink below 88 % are penalised. */
  score: number;
}

const splitRows = (count: number): number[] => [Math.ceil(count / 2), Math.floor(count / 2)];

/**
 * Heading + pill on top, then the cards across the FULL width of the clear region (one row for 2..4 cards, two rows from five up), at least
 * half the region's height when there is room, centred in the region. There is never a lone card: the catalogue needs two or more.
 */
export function planCardsRow(input: CardsPlanInput): CardsPlan {
  const measure = input.measure ?? estimateWidth;
  const { region, baseFont, gap, cards } = input;
  const pillFont = Math.round(baseFont * 0.34);
  const pill = input.pill === undefined ? undefined : pillMetrics(input.pill, pillFont, measure);
  const heading =
    input.heading === undefined
      ? undefined
      : fitText({
          text: input.heading,
          maxWidth: Math.max(1, region.w - (pill === undefined ? 0 : pill.width + Math.round(pillFont * 0.7))),
          maxHeight: region.h * 0.3,
          maxFont: baseFont * 1.3,
          minFont: baseFont * 0.4,
          weight: 700,
          lineHeightEm: 1.12,
          maxLines: 3,
          measure,
        });
  const headingH = heading === undefined ? 0 : Math.round(Math.max(heading.height, pill?.height ?? 0));
  const headingGap = heading === undefined ? 0 : Math.round(baseFont * 0.5);
  const availH = region.h - headingH - headingGap;
  const arrangements = cards.length >= 5 ? [[cards.length], splitRows(cards.length)] : [[cards.length]];

  let best: { rows: number[]; cardW: number; cardH: number; layouts: Array<Omit<CardLayout, "rect">>; score: number } | undefined;
  for (const rows of arrangements) {
    const cols = Math.max(...rows);
    const cardW = Math.max(40, Math.floor((region.w - (cols - 1) * gap) / cols));
    const slotH = Math.max(40, Math.floor((availH - (rows.length - 1) * gap) / rows.length));
    // Two or three wide cards get the big icon above the title; a card title never exceeds the heading.
    const layouts = cards.map((card) => layoutCard(card, cardW, slotH, baseFont, measure, { stacked: cards.length <= 3, ...(heading === undefined ? {} : { titleCap: heading.fontSize }) }));
    const need = Math.ceil(Math.max(...layouts.map((layout) => layout.needed)));
    const floor = rows.length === 1 ? Math.round(region.h * 0.5) : slotH;
    const cardH = Math.max(40, Math.min(slotH, Math.max(floor, need)));
    const minScale = Math.min(...layouts.map((layout) => layout.scale));
    const score = cardW * cardH * (minScale >= 0.88 ? 1 : minScale) * (layouts.every((layout) => layout.fits) ? 1 : 0.25);
    if (best === undefined || score > best.score) best = { rows, cardW, cardH, layouts, score };
  }
  if (best === undefined) throw new Error("cards-row needs at least one card");

  // The heading is pinned at the top-left of the region (the same place in every scene); the cards are centred in the room below it.
  const top = region.y;
  const cardsH = best.rows.length * best.cardH + (best.rows.length - 1) * gap;
  const cardsTop = Math.round(region.y + headingH + headingGap + (availH - cardsH) / 2);
  const placed: CardLayout[] = [];
  let cursor = 0;
  best.rows.forEach((count, row) => {
    const rowW = count * best.cardW + (count - 1) * gap;
    const x0 = Math.round(region.x + (region.w - rowW) / 2);
    const y = cardsTop + row * (best.cardH + gap);
    for (let column = 0; column < count; column++) {
      const layout = best.layouts[cursor++];
      if (layout !== undefined) placed.push({ ...layout, rect: { x: x0 + column * (best.cardW + gap), y, w: best.cardW, h: best.cardH } });
    }
  });
  return { region, headingRect: heading === undefined ? undefined : { x: region.x, y: top, w: region.w, h: headingH }, heading, pill, cards: placed, rows: best.rows, score: best.score };
}

// ---- statement-lines and title-kinetic ------------------------------------------------------------------------

export interface StatementInput {
  region: Rect;
  /** tokens.headline.x: left edge of the left-aligned block (moved right when a bubble sits on the left). */
  anchorX: number;
  maxWidth: number;
  baseFont: number;
  heading?: string | undefined;
  lines: readonly string[];
  measure?: Measure;
}
export interface StatementPlan {
  region: Rect;
  headingRect: Rect | undefined;
  headingFont: number;
  headingLines: string[];
  lineFont: number;
  lineHeight: number;
  lines: Array<{ rect: Rect; wrapped: string[] }>;
  /** Bounding box of the heading and the lines. */
  block: Rect;
  /** Share of the clear region that the bounding box of the block covers. */
  fill: number;
  fits: boolean;
  score: number;
}

const STATEMENT_LH = 1.16;
/** Lead type may grow to this many headline sizes while the block still fits (and no word is split), so a short text fills the clear area instead of floating in it. */
export const STATEMENT_MAX_SCALE = 6;
const STATEMENT_MIN_SCALE = 0.35;

/** Left-aligned block (heading, then the lines) centred vertically in the region; the type is the largest that fits (up to STATEMENT_MAX_SCALE headline sizes, never splitting a word). */
export function planStatement(input: StatementInput): StatementPlan {
  const measure = input.measure ?? estimateWidth;
  const { region, baseFont } = input;
  const left = Math.round(Math.max(region.x, Math.min(input.anchorX, region.x + region.w * 0.5)));
  const width = Math.max(1, Math.floor(Math.min(input.maxWidth, region.x + region.w - left)));
  const limit = region.h * 0.96;
  const longest = Math.max(1, ...input.lines.flatMap((line) => line.split(/\s+/)).filter((word) => word !== "").map((word) => measure(word, 100, 700)));
  const maxScale = Math.max(1, Math.min(STATEMENT_MAX_SCALE, ((width * 100) / longest / baseFont) * 0.985));
  for (let step = 0; ; step++) {
    const scale = Math.max(STATEMENT_MIN_SCALE, maxScale - step * 0.03);
    const lineFont = Math.max(9, Math.round(baseFont * scale));
    const headingFont = Math.max(9, Math.min(Math.round(lineFont * 0.55), Math.round(baseFont * 1.25)));
    const headingLines = input.heading === undefined ? [] : wrapWords(input.heading, width, headingFont, 700, measure);
    const headingH = Math.round(headingLines.length * headingFont * 1.2);
    const headingGap = input.heading === undefined ? 0 : Math.round(headingFont * 0.7);
    const lineGap = Math.round(lineFont * 0.3);
    const wrapped = input.lines.map((line) => wrapWords(line, width, lineFont, 700, measure));
    const lineHeight = lineFont * STATEMENT_LH;
    const total = headingH + headingGap + wrapped.reduce((sum, block) => sum + block.length * lineHeight, 0) + lineGap * (wrapped.length - 1);
    if (total <= limit || scale <= STATEMENT_MIN_SCALE) {
      const top = Math.round(region.y + (region.h - total) * 0.5);
      let y = top;
      const headingRect = input.heading === undefined ? undefined : { x: left, y, w: width, h: headingH };
      y += headingH + headingGap;
      const lines = wrapped.map((block) => {
        const rect = { x: left, y: Math.round(y), w: width, h: Math.round(block.length * lineHeight) };
        y += block.length * lineHeight + lineGap;
        return { rect, wrapped: block };
      });
      const widest = Math.max(1, ...headingLines.map((line) => measure(line, headingFont, 700)), ...wrapped.flat().map((line) => measure(line, lineFont, 700)));
      const block: Rect = { x: left, y: top, w: Math.min(width, Math.ceil(widest)), h: Math.round(total) };
      const fits = total <= limit;
      return { region, headingRect, headingFont, headingLines, lineFont, lineHeight, lines, block, fill: (block.w * block.h) / Math.max(1, region.w * region.h), fits, score: fits ? lineFont + 1000 : lineFont };
    }
  }
}

export interface TitleInput {
  region: Rect;
  align: "center" | "left";
  anchorX: number;
  maxWidth: number;
  baseFont: number;
  text: string;
  subtitle?: string | undefined;
  measure?: Measure;
}
export interface TitlePlan {
  region: Rect;
  headRect: Rect;
  head: TextFit;
  subRect: Rect | undefined;
  sub: TextFit | undefined;
  score: number;
}

/** Headline (and optional subtitle) fitted to the clear region and centred vertically; `left` keeps the headline's left edge. */
export function planTitle(input: TitleInput): TitlePlan {
  const measure = input.measure ?? estimateWidth;
  const { region, baseFont } = input;
  let left: number;
  let width: number;
  if (input.align === "left") {
    left = Math.round(Math.max(region.x, Math.min(input.anchorX, region.x + region.w * 0.5)));
    width = Math.floor(Math.min(input.maxWidth, region.x + region.w - left));
  } else {
    width = Math.floor(Math.min(input.maxWidth, region.w));
    left = Math.round(region.x + (region.w - width) / 2);
  }
  width = Math.max(1, width);
  // A short headline grows until the block fills the clear height (up to TITLE_MAX_SCALE headline sizes), never past the size at which its longest word still fits a line.
  const TITLE_MAX_SCALE = 6;
  const longest = Math.max(1, ...input.text.split(/\s+/).filter((word) => word !== "").map((word) => measure(word, 100, 700)));
  const limit = region.h * 0.92;
  const half = (value: number): number => Math.floor(value * 2) / 2;
  const subFont = (headFont: number): number => Math.round(Math.max(baseFont * 0.5, Math.min(baseFont * 0.9, headFont * 0.32)));
  const build = (size: number) => {
    const fit = fitText({ text: input.text, maxWidth: width, maxHeight: Number.POSITIVE_INFINITY, maxFont: half(size), minFont: half(size), weight: 700, lineHeightEm: 1.12, maxLines: 4, measure });
    const gap = input.subtitle === undefined ? 0 : Math.round(fit.fontSize * 0.2);
    const lead = input.subtitle === undefined ? undefined : fitText({ text: input.subtitle, maxWidth: width, maxHeight: Number.POSITIVE_INFINITY, maxFont: subFont(fit.fontSize), minFont: subFont(fit.fontSize), weight: 500, lineHeightEm: 1.35, maxLines: 3, measure });
    return { fit, gap, lead, total: fit.height + (lead === undefined ? 0 : gap + lead.height) };
  };
  const floor = baseFont * 0.4;
  let size = Math.max(floor, Math.min(baseFont * TITLE_MAX_SCALE, ((width * 100) / longest) * 0.985));
  let built = build(size);
  while ((built.total > limit || !built.fit.fits) && size > floor) {
    size = Math.max(floor, size - Math.max(0.5, size * 0.03));
    built = build(size);
  }
  const { gap: subGap, lead: sub, total } = built;
  const head: TextFit = { ...built.fit, fits: built.fit.fits && total <= limit };
  const top = Math.round(region.y + (region.h - total) * 0.5);
  const headRect = { x: left, y: top, w: width, h: Math.round(head.height) };
  const subRect = sub === undefined ? undefined : { x: left, y: Math.round(top + head.height + subGap), w: width, h: Math.round(sub.height) };
  return { region, headRect, head, subRect, sub, score: head.fits && (sub === undefined || sub.fits) ? head.fontSize + 1000 : head.fontSize };
}
