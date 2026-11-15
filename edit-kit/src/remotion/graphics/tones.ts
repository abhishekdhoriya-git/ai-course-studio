/**
 * Scene tones and the kicker label of the explainer graphics. Pure (no React, no remotion), so palettes, contrast and geometry are
 * unit-tested in Node (tests/tones.test.ts). Every colour derives from the preset's own tokens (no preset edit); the mint and sand
 * tones add one fixed tint each. The contrast of every text colour on its own surface is enforced here (4.5:1), not hoped for.
 */
import type { ToneName } from "../../catalog/props.js";
import { estimateWidth, hexToRgb, mixHex, rectsOverlap, rgba, type Measure, type Rect } from "./layout.js";

// ---- WCAG contrast --------------------------------------------------------------------------------------------

const linear = (value: number): number => {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
};
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}
export function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
/** `colour` moved toward `toward` in 2 % steps until it reads at least `minRatio`:1 on `background` (unchanged when it already does). */
export function readableOn(colour: string, background: string, minRatio: number, toward: string): string {
  for (let step = 0; step <= 50; step++) {
    const candidate = mixHex(colour, toward, step / 50);
    if (contrastRatio(candidate, background) >= minRatio) return candidate;
  }
  return toward;
}

// ---- tones ----------------------------------------------------------------------------------------------------

/** The preset colours a tone derives from (a subset of tokens.color). */
export interface ToneColors {
  background: string;
  ink: string;
  accent: string;
  softShadow: string;
  darkSurface: string;
  inkOnDark: string;
}
export interface GlowBlob {
  color: string;
  alpha: number;
}
export interface TonePalette {
  tone: ToneName;
  dark: boolean;
  /** Base colour of the scene's own background; the three glows are drawn over it. */
  base: string;
  blobs: readonly GlowBlob[];
  /** Headings and body on the base. */
  ink: string;
  /** Quiet text on the base (settled lines, subtitles): at least 4.5:1. */
  muted: string;
  /** Accent words, bars and strokes on the base: at least 4.5:1. */
  accent: string;
  /** Surface of cards, chips and callout panels, and the three text colours on it. */
  card: string;
  cardInk: string;
  cardMuted: string;
  cardAccent: string;
  /** Hairline around cards on the dark tone (transparent on the others, which use the shadow). */
  edge: string;
  shadowHex: string;
  shadowAlpha: number;
  /** Alternating fills of the ring bands. */
  ringTint: string;
  ringPlain: string;
}

const WHITE = "#ffffff";
const MINT = "#2bb673";
const SAND = "#d9a441";
const NO_EDGE = "rgba(0, 0, 0, 0)";
const MIN_TEXT = 4.5;

export function tonePalette(tone: ToneName | undefined, colors: ToneColors): TonePalette {
  const { background, ink, accent, softShadow, darkSurface, inkOnDark } = colors;
  const name: ToneName = tone ?? "light";
  if (name === "dark") {
    const base = mixHex(darkSurface, accent, 0.24);
    const glow = mixHex(accent, WHITE, 0.55);
    const card = mixHex(base, WHITE, 0.08);
    return {
      tone: name,
      dark: true,
      base,
      blobs: [
        { color: accent, alpha: 0.34 },
        { color: accent, alpha: 0.2 },
        { color: glow, alpha: 0.1 },
      ],
      ink: inkOnDark,
      muted: readableOn(mixHex(inkOnDark, base, 0.4), base, MIN_TEXT, inkOnDark),
      accent: readableOn(glow, base, MIN_TEXT, WHITE),
      card,
      cardInk: inkOnDark,
      cardMuted: readableOn(mixHex(inkOnDark, card, 0.4), card, MIN_TEXT, inkOnDark),
      cardAccent: readableOn(glow, card, MIN_TEXT, WHITE),
      edge: rgba(WHITE, 0.16),
      shadowHex: "#000000",
      shadowAlpha: 0.4,
      ringTint: rgba(glow, 0.14),
      ringPlain: rgba(WHITE, 0.05),
    };
  }
  if (name === "light") {
    return {
      tone: name,
      dark: false,
      base: background,
      blobs: [
        { color: softShadow, alpha: 1 },
        { color: softShadow, alpha: 0.9 },
        { color: accent, alpha: 0.07 },
      ],
      ink,
      muted: readableOn(mixHex(ink, background, 0.45), background, MIN_TEXT, ink),
      accent: readableOn(accent, background, MIN_TEXT, ink),
      card: WHITE,
      cardInk: ink,
      cardMuted: readableOn(mixHex(ink, WHITE, 0.4), WHITE, MIN_TEXT, ink),
      cardAccent: readableOn(accent, WHITE, MIN_TEXT, ink),
      edge: NO_EDGE,
      shadowHex: softShadow,
      shadowAlpha: 0,
      ringTint: rgba(accent, 0.075),
      ringPlain: "rgba(255, 255, 255, 0.82)",
    };
  }
  const tint = name === "blue" ? accent : name === "green" ? MINT : SAND;
  const base = mixHex(background, tint, name === "blue" ? 0.12 : name === "green" ? 0.15 : 0.14);
  return {
    tone: name,
    dark: false,
    base,
    blobs: [
      { color: mixHex(base, tint, 0.1), alpha: 1 },
      { color: mixHex(base, tint, 0.07), alpha: 0.9 },
      { color: accent, alpha: 0.07 },
    ],
    ink,
    muted: readableOn(mixHex(ink, base, 0.45), base, MIN_TEXT, ink),
    accent: readableOn(accent, base, MIN_TEXT, ink),
    card: WHITE,
    cardInk: ink,
    cardMuted: readableOn(mixHex(ink, WHITE, 0.4), WHITE, MIN_TEXT, ink),
    cardAccent: readableOn(accent, WHITE, MIN_TEXT, ink),
    edge: NO_EDGE,
    shadowHex: mixHex(base, ink, 0.5),
    shadowAlpha: 0.2,
    ringTint: rgba(accent, 0.08),
    ringPlain: "rgba(255, 255, 255, 0.72)",
  };
}

/** The card shadow of a tone: the preset's own on light, a darker neutral (plus a hairline on dark) on the others. */
export function cardShadow(palette: TonePalette, card: { boxShadow: string; shadow: { offsetY: number; blur: number } }): string {
  if (palette.tone === "light") return card.boxShadow;
  const shadow = `0px ${card.shadow.offsetY}px ${card.shadow.blur}px ${rgba(palette.shadowHex, palette.shadowAlpha)}`;
  return palette.dark ? `${shadow}, 0px 0px 0px 1px ${palette.edge}` : shadow;
}

// ---- kicker ---------------------------------------------------------------------------------------------------

export interface KickerMetrics {
  /** The label in capitals. */
  text: string;
  font: number;
  letterSpacing: number;
  barW: number;
  barH: number;
  gap: number;
  width: number;
  height: number;
  /** Height of the band at the top of the safe area that content keeps clear when a kicker is drawn. */
  reserve: number;
}

/** Sizes of the kicker label from the headline size: 0.36 x (28 px at 1080p), a bar of 1.6 em, letters spaced 0.16 em. */
export function kickerMetrics(baseFont: number, text: string, measure: Measure = estimateWidth): KickerMetrics {
  const font = Math.max(9, Math.round(baseFont * 0.36));
  const upper = text.toUpperCase();
  const letterSpacing = Math.round(font * 0.16 * 10) / 10;
  const barW = Math.round(font * 1.6);
  const barH = Math.max(3, Math.round(font * 0.16));
  const gap = Math.round(font * 0.6);
  const textW = Math.ceil(measure(upper, font, 700) + letterSpacing * upper.length);
  const height = Math.round(font * 1.3);
  return { text: upper, font, letterSpacing, barW, barH, gap, width: barW + gap + textW, height, reserve: height + Math.round(baseFont * 0.3) };
}

/** Top-left of the safe rectangle; a bubble in a left-hand corner pushes the label to its right, so it never collides with `avoidCorner`. */
export function kickerRect(metrics: KickerMetrics, safe: Rect, bubble: Rect | undefined, gap: number): Rect {
  const at = (x: number): Rect => ({ x, y: safe.y, w: metrics.width, h: metrics.height });
  const home = at(safe.x);
  if (bubble === undefined) return home;
  const keep: Rect = { x: bubble.x - gap, y: bubble.y - gap, w: bubble.w + 2 * gap, h: bubble.h + 2 * gap };
  if (!rectsOverlap(home, keep)) return home;
  return bubble.x + bubble.w / 2 < safe.x + safe.w / 2 ? at(bubble.x + bubble.w + gap) : home;
}

/** Regions with their top pushed down to at least `minY` (the band under the kicker); regions that would vanish keep their original shape. */
export function trimTop(regions: readonly Rect[], minY: number): Rect[] {
  const trimmed = regions.map((region) => (region.y >= minY ? region : { x: region.x, y: minY, w: region.w, h: region.h - (minY - region.y) })).filter((region) => region.h >= 1);
  return trimmed.length > 0 ? trimmed : [...regions];
}
