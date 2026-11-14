import type { StyleSpecV2 } from "../../../src/contracts/style-v2.js";

export interface Canvas {
  width: number;
  height: number;
  fps: number;
}

export type PipCorner = keyof StyleSpecV2["pip"]["cornerShare"];
export const PIP_CORNERS: readonly PipCorner[] = ["topRight", "bottomRight", "bottomLeft", "topLeft"];

export interface PipRect {
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  border: number;
}

export type MusicTokens =
  | { present: false }
  | {
      present: true;
      mood: string | undefined;
      bpmMin: number | undefined;
      bpmMax: number | undefined;
      /** Bed level relative to the speech level while the narrator speaks, in dB of gain (== LU for a bed normalised like the speech). */
      bedDuringSpeechDb: number;
      bedInPausesDb: number;
      duckDepthDb: number;
      /** The same offsets as linear gain factors. */
      gainDuringSpeech: number;
      gainInPauses: number;
      duck: { attackMs: number; releaseMs: number; holdMs: number; attackFrames: number; releaseFrames: number; holdFrames: number };
    };

type Easing = StyleSpecV2["motion"]["easing"];
type FontRole = keyof StyleSpecV2["typography"]["fonts"];
type Bezier = readonly [number, number, number, number];

/** The preset's percentages were measured on a 16:9 frame. */
const DESIGN_ASPECT = 16 / 9;
/** One headline line's ink band (ascender to descender) as a fraction of the font size; about 0.9 for Inter. */
export const HEADLINE_INK_BAND_PER_EM = 0.9;
export const HEADLINE_LINE_HEIGHT = 1.15;
export const CAPTION_LINE_HEIGHT = 1.25;
export const CAPTION_PADDING_X_EM = 0.5;
export const CAPTION_PADDING_Y_EM = 0.25;

/** CSS cubic-bezier control points (x1, y1, x2, y2), usable with Remotion's Easing.bezier. */
const EASING_BEZIER: Record<Easing, Bezier> = {
  linear: [0, 0, 1, 1],
  "ease-out": [0.215, 0.61, 0.355, 1],
  "ease-in-out": [0.645, 0.045, 0.355, 1],
  "ease-out-expo": [0.16, 1, 0.3, 1],
  "ease-out-back": [0.34, 1.56, 0.64, 1],
};

const SANS_FALLBACK = "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";
const FALLBACK_STACK: Record<FontRole, string> = {
  heading: SANS_FALLBACK,
  body: SANS_FALLBACK,
  script: "'Segoe Script', 'Bradley Hand', cursive",
  mono: "ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace",
};

function rgba(hex: string, alpha: number): string {
  const channel = (start: number): number => Number.parseInt(hex.slice(start, start + 2), 16);
  return `rgba(${channel(1)}, ${channel(3)}, ${channel(5)}, ${Number(alpha.toFixed(3))})`;
}

const kebab = (family: string): string => family.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const dbToGain = (db: number): number => 10 ** (db / 20);

/**
 * Turns a validated preset into the concrete numbers the engine and components consume. Nothing assumes 1080p.
 *
 * Units: every length is in whole pixels of the given canvas, every duration in frames at `canvas.fps`, every level in dB/LU.
 * Rules that keep the layout aspect-ratio aware:
 *  - positions and margins (headline.y, safe margins, pip margins) are a percentage of their own axis: x of the width, y of the height;
 *  - sizes (font sizes, radii, borders, shadow, pip width) are a percentage of the design frame, the widest 16:9 frame that fits the
 *    canvas (width = min(width, height * 16 / 9)). On a 16:9 canvas that is the canvas itself; on a portrait canvas it keeps text and
 *    bubbles from stretching along the tall axis;
 *  - the pip keeps its own shape (height/width of the reference bubble), so it never distorts when the canvas is not 16:9.
 */
export function resolveTokens(preset: StyleSpecV2, canvas: Canvas) {
  const { width, height, fps } = canvas;
  for (const [key, value] of Object.entries({ width, height, fps })) {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`canvas.${key} must be a positive number (got ${value})`);
  }
  if (!Number.isInteger(width) || !Number.isInteger(height)) throw new RangeError(`canvas width and height must be whole pixels (got ${width}x${height})`);

  const designWidth = Math.min(width, height * DESIGN_ASPECT);
  const designHeight = designWidth / DESIGN_ASPECT;
  const along = (pct: number, length: number): number => Math.round((pct * length) / 100);
  const ofWidth = (pct: number): number => along(pct, width);
  const ofHeight = (pct: number): number => along(pct, height);
  const ofDesignWidth = (pct: number): number => along(pct, designWidth);
  const ofDesignHeight = (pct: number): number => along(pct, designHeight);
  const frames = (ms: number): number => (ms <= 0 ? 0 : Math.max(1, Math.round((ms * fps) / 1000)));

  const safeX = ofWidth(preset.layout.safeMarginXPct);
  const safeY = ofHeight(preset.layout.safeMarginYPct);
  const safe = { left: safeX, right: safeX, top: safeY, bottom: safeY, rect: { x: safeX, y: safeY, w: width - 2 * safeX, h: height - 2 * safeY } };

  const font = (role: FontRole) => {
    const token = preset.typography.fonts[role];
    return { family: token.family, weights: [...token.weights], cssFamily: `'${token.family}', ${FALLBACK_STACK[role]}`, fontsourcePackage: `@fontsource/${kebab(token.family)}` };
  };

  const h = preset.typography.headline;
  const bandHeight = ofDesignHeight(h.heightPct);
  const fontSize = Math.round(bandHeight / HEADLINE_INK_BAND_PER_EM);
  const headlineWidth = Math.min(ofWidth(h.maxWidthPct), safe.rect.w);
  const headline = {
    /** Top of the glyph ink band, not of the CSS line box. */
    y: ofHeight(h.topPct),
    x: h.align === "left" ? safe.left : h.align === "right" ? width - safe.right - headlineWidth : Math.round((width - headlineWidth) / 2),
    maxWidth: headlineWidth,
    bandHeight,
    fontSize,
    lineHeight: Math.round(fontSize * HEADLINE_LINE_HEIGHT),
    align: h.align,
    accentWordShare: h.accentWordShare,
  };

  const shadowColor = rgba(preset.color.softShadow, preset.graphics.cardShadow.opacity);
  const shadowOffsetY = ofDesignWidth(preset.graphics.cardShadow.offsetYPct);
  const shadowBlur = ofDesignWidth(preset.graphics.cardShadow.blurPct);
  const cardRadius = ofDesignWidth(preset.graphics.cardRadiusPct);
  const card = {
    radius: cardRadius,
    borderRadius: `${cardRadius}px`,
    shadow: { offsetY: shadowOffsetY, blur: shadowBlur, color: shadowColor },
    boxShadow: `0px ${shadowOffsetY}px ${shadowBlur}px ${shadowColor}`,
  };

  const p = preset.pip;
  const pipWidth = ofDesignWidth(p.widthPct);
  const pipHeight = Math.round((pipWidth * (p.heightPct / p.widthPct)) / DESIGN_ASPECT);
  const pipMarginX = ofWidth(p.edgeMarginXPct);
  const pipMarginY = ofHeight(p.edgeMarginYPct);
  const pipRadius = ofDesignWidth(p.radiusPct);
  const pipBorder = p.borderWidthPct > 0 ? Math.max(1, ofDesignWidth(p.borderWidthPct)) : 0;
  const pipRect = (corner: PipCorner): PipRect => {
    const right = corner === "topRight" || corner === "bottomRight";
    const bottom = corner === "bottomRight" || corner === "bottomLeft";
    return {
      x: right ? width - pipMarginX - pipWidth : pipMarginX,
      y: bottom ? height - pipMarginY - pipHeight : pipMarginY,
      w: pipWidth,
      h: pipHeight,
      radius: pipRadius,
      border: pipBorder,
    };
  };
  const cornersByShare = [...PIP_CORNERS].sort((a, b) => p.cornerShare[b] - p.cornerShare[a]);

  const c = preset.captions;
  const captionFontSize = ofDesignHeight(c.fontSizePct);
  const captionLineHeight = Math.round(captionFontSize * CAPTION_LINE_HEIGHT);
  const captionPaddingY = Math.round(captionFontSize * CAPTION_PADDING_Y_EM);
  const anchor = c.position === "bottom-center" ? "bottom" : c.position === "top-center" ? "top" : "middle";
  const captions = {
    present: c.present,
    style: c.style,
    position: c.position,
    /** Edge the plate hangs from, and its distance from that canvas edge in px (the safe margin; 0 for "middle"). */
    anchor,
    offset: anchor === "middle" ? 0 : safe.top,
    maxLines: c.maxLines,
    maxCharsPerLine: c.maxCharsPerLine,
    maxCps: c.maxCps,
    minDisplayMs: c.minDisplayMs,
    minDisplayFrames: frames(c.minDisplayMs),
    fontSize: captionFontSize,
    fontWeight: c.fontWeight,
    lineHeight: captionLineHeight,
    /** Outer width of the plate, padding included. */
    maxWidth: Math.min(ofWidth(c.maxWidthPct), safe.rect.w),
    /** Tallest the plate gets: maxLines lines plus vertical padding. */
    maxHeight: c.maxLines * captionLineHeight + 2 * captionPaddingY,
    paddingX: Math.round(captionFontSize * CAPTION_PADDING_X_EM),
    paddingY: captionPaddingY,
    radius: ofDesignHeight(c.plateRadiusPct),
    textColor: c.textColor,
    plateColor: c.plateColor,
    plateOpacity: c.plateOpacity,
    plateRgba: rgba(c.plateColor, c.plateOpacity),
    minContrastRatio: c.minContrastRatio,
  };

  const m = preset.audio.music;
  let music: MusicTokens = { present: false };
  if (m.present) {
    if (m.bedOffsetDuringSpeechLu === undefined || m.bedOffsetInPausesLu === undefined || m.duck === undefined) {
      throw new Error("preset.audio.music is incomplete; validate the preset with loadPreset or parsePreset first");
    }
    music = {
      present: true,
      mood: m.mood,
      bpmMin: m.bpmMin,
      bpmMax: m.bpmMax,
      bedDuringSpeechDb: m.bedOffsetDuringSpeechLu,
      bedInPausesDb: m.bedOffsetInPausesLu,
      duckDepthDb: m.bedOffsetInPausesLu - m.bedOffsetDuringSpeechLu,
      gainDuringSpeech: dbToGain(m.bedOffsetDuringSpeechLu),
      gainInPauses: dbToGain(m.bedOffsetInPausesLu),
      duck: { ...m.duck, attackFrames: frames(m.duck.attackMs), releaseFrames: frames(m.duck.releaseMs), holdFrames: frames(m.duck.holdMs) },
    };
  }

  return {
    canvas: {
      width,
      height,
      fps,
      orientation: width > height ? ("landscape" as const) : width < height ? ("portrait" as const) : ("square" as const),
      designWidth: Math.round(designWidth),
      designHeight: Math.round(designHeight),
    },
    color: {
      palette: [...preset.color.palette],
      background: preset.color.background,
      ink: preset.color.ink,
      accent: preset.color.accent,
      softShadow: preset.color.softShadow,
      darkSurface: preset.color.darkSurface,
      inkOnDark: preset.color.inkOnDark,
      presenterGrade: { ...preset.color.presenterGrade },
    },
    font: { heading: font("heading"), body: font("body"), script: font("script"), mono: font("mono") },
    graphics: { backgroundStyle: preset.graphics.backgroundStyle },
    safe,
    headline,
    card,
    motion: {
      entranceFrames: frames(preset.motion.entranceMs),
      staggerFrames: frames(preset.motion.staggerMs),
      holdFrames: frames(preset.motion.holdBeforeChangeMs),
      easing: { name: preset.motion.easing, bezier: EASING_BEZIER[preset.motion.easing] },
    },
    transitions: preset.transitions.map((transition) => ({
      type: transition.type,
      share: transition.share,
      durationMs: transition.durationMs,
      frames: frames(transition.durationMs),
    })),
    /** Corners ordered by how often the reference used them; the first is the default. */
    pip: { defaultCorner: cornersByShare[0] ?? "topRight", cornersByShare, cornerShare: { ...p.cornerShare }, borderColor: p.borderColor },
    pipRect,
    captions,
    audio: {
      targetLufs: preset.audio.targetLufs,
      truePeakCeilingDbtp: preset.audio.truePeakCeilingDbtp,
      lraMax: preset.audio.lraMax,
      narrationShare: preset.audio.narrationShare,
      pauseMedianMs: preset.audio.pauseMedianMs,
      pauseFrames: frames(preset.audio.pauseMedianMs),
      music,
    },
  };
}

export type ResolvedTokens = ReturnType<typeof resolveTokens>;
