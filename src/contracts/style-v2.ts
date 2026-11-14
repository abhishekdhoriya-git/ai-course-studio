import { z } from "zod";
import { HexColor, Id, Sha256, Text, addDuplicateIssues } from "./common.js";

export const STYLE_SPEC_V2_VERSION = "style-spec.v2";

const SCENE_KINDS = ["presenter-full", "explainer-graphic", "screen-with-bubble", "screen-full"] as const;
const TRANSITION_TYPES = ["cut", "crossfade", "slide", "wipe", "zoom", "whip-pan", "other"] as const;
const EASINGS = ["linear", "ease-out", "ease-in-out", "ease-out-expo", "ease-out-back"] as const;
const CAPTION_STYLES = ["none", "line", "word-highlight", "block"] as const;
const CAPTION_POSITIONS = ["bottom-center", "top-center", "middle-center"] as const;

/** A fraction in 0..1 (time share, word share, opacity). Fields named ...Pct are percentages of the frame, 0..100. */
const Share = z.number().min(0).max(1);
const ShotMs = z.number().positive().max(600_000);
const FontWeight = z.int().min(100).max(900).multipleOf(100);

const ShotLengthMs = z
  .strictObject({ mean: ShotMs, median: ShotMs, p10: ShotMs, p90: ShotMs })
  .superRefine((shot, ctx) => {
    if (shot.p10 > shot.median) ctx.addIssue({ code: "custom", message: "p10 must not exceed the median", path: ["p10"] });
    if (shot.median > shot.p90) ctx.addIssue({ code: "custom", message: "the median must not exceed p90", path: ["median"] });
  });

const FontToken = z
  .strictObject({ family: Text(100), weights: z.array(FontWeight).min(1).max(6) })
  .superRefine((font, ctx) => {
    font.weights.forEach((weight, index) => {
      const previous = font.weights[index - 1];
      if (previous !== undefined && weight <= previous) ctx.addIssue({ code: "custom", message: "weights must be listed in strictly ascending order", path: ["weights", index] });
    });
  });

const Scalar = z.union([z.string(), z.number(), z.boolean()]);

const TraceabilityEntry = z.strictObject({
  /** Dot path into this document; array items are addressed by index, e.g. transitions.1.share. */
  path: z.string().regex(/^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)*$/, "must be a dot path into this document, e.g. motion.entranceMs or transitions.1.share"),
  source: z.enum(["measured", "owner-requirement", "kit-default"]),
  /** Dot path into the reference's measurements.json. Required when measured; context only otherwise. */
  measurementPath: z
    .string()
    .regex(/^[A-Za-z][\w-]*(\.[\w-]+)*$/, "must be a dot path into measurements.json, e.g. measurements.bubble.widthPct.median")
    .optional(),
  /** The parameter's value, which must equal the document's own value at `path`. */
  value: z.union([Scalar, z.array(Scalar).min(1).max(12)]),
  unit: Text(60),
  /** Confidence of the measurement; "n/a" for anything that was not measured. */
  confidence: z.enum(["high", "medium", "low", "n/a"]),
  note: Text(700),
});

const StyleSpecV2Base = z.strictObject({
  schemaVersion: z.literal(STYLE_SPEC_V2_VERSION),
  styleId: Id,
  name: Text(120),
  derivedFrom: z
    .array(
      z.strictObject({
        referenceId: Id,
        contentArtifactId: Sha256,
        durationSeconds: z.number().positive(),
        observations: Text(1000).optional(),
      }),
    )
    .min(1)
    .max(20),
  originality: z.literal("parameters-only"),
  pacing: z.strictObject({
    shotLengthMs: ShotLengthMs,
    boundariesPerMinute: z.number().positive().max(60),
    /** Scene-signature boundaries only: no same-scene jump cuts, so a subset of the boundaries above. */
    conservative: z.strictObject({ shotLengthMs: ShotLengthMs, boundariesPerMinute: z.number().positive().max(60) }),
    speakingWordsPerMinute: z.number().positive().max(400).optional(),
  }),
  sceneMix: z.array(z.strictObject({ kind: z.enum(SCENE_KINDS), timeShare: Share, medianShotMs: ShotMs })).min(1).max(SCENE_KINDS.length),
  transitions: z
    .array(z.strictObject({ type: z.enum(TRANSITION_TYPES), share: Share, durationMs: z.number().min(0).max(5000) }))
    .min(1)
    .max(TRANSITION_TYPES.length),
  typography: z.strictObject({
    fonts: z.strictObject({ heading: FontToken, body: FontToken, script: FontToken, mono: FontToken }),
    headline: z
      .strictObject({
        /** Top of the headline's ink band, % of frame height. */
        topPct: z.number().min(0).max(100),
        /** Height of one line's ink band (ascender to descender), % of frame height. */
        heightPct: z.number().positive().max(30),
        align: z.enum(["left", "center", "right"]),
        accentWordShare: Share,
        /** Widest a headline grows before wrapping, % of frame width. */
        maxWidthPct: z.number().positive().max(100),
      })
      .superRefine((headline, ctx) => {
        if (headline.topPct + headline.heightPct > 100) ctx.addIssue({ code: "custom", message: "the headline must fit inside the frame (topPct + heightPct <= 100)", path: ["heightPct"] });
      }),
    captionStyle: z.enum(CAPTION_STYLES),
  }),
  color: z.strictObject({
    palette: z.array(HexColor).min(2).max(12),
    background: HexColor,
    ink: HexColor,
    accent: HexColor,
    softShadow: HexColor,
    darkSurface: HexColor,
    inkOnDark: HexColor,
    presenterGrade: z.strictObject({
      cast: z.enum(["neutral", "warm", "cool"]),
      warmth: Share,
      meanLuma: z.number().min(0).max(255),
      contrastLumaStd: z.number().min(0).max(128),
      /** How much of the grade is applied to a new presenter clip; 0 keeps the clip as shot. */
      strength: Share,
    }),
  }),
  graphics: z.strictObject({
    backgroundStyle: z.enum(["flat", "soft-gradient", "paper", "grid"]),
    /** % of the design-frame width: the widest 16:9 frame that fits the canvas. */
    cardRadiusPct: z.number().min(0).max(10),
    cardShadow: z.strictObject({ offsetYPct: z.number().min(0).max(5), blurPct: z.number().min(0).max(10), opacity: Share }),
  }),
  layout: z.strictObject({
    safeMarginXPct: z.number().min(0).max(30),
    safeMarginYPct: z.number().min(0).max(30),
  }),
  motion: z.strictObject({
    entranceMs: z.number().min(0).max(5000),
    staggerMs: z.number().min(0).max(5000),
    holdBeforeChangeMs: z.number().min(0).max(30_000),
    easing: z.enum(EASINGS),
  }),
  pip: z.strictObject({
    cornerShare: z.strictObject({ topRight: Share, bottomRight: Share, bottomLeft: Share, topLeft: Share }),
    widthPct: z.number().positive().max(60),
    heightPct: z.number().positive().max(80),
    edgeMarginXPct: z.number().min(0).max(20),
    edgeMarginYPct: z.number().min(0).max(20),
    borderWidthPct: z.number().min(0).max(5),
    radiusPct: z.number().min(0).max(25),
    borderColor: HexColor,
  }),
  captions: z.strictObject({
    present: z.boolean(),
    style: z.enum(CAPTION_STYLES),
    position: z.enum(CAPTION_POSITIONS),
    maxLines: z.int().min(1).max(4),
    maxCharsPerLine: z.int().min(12).max(80),
    maxCps: z.number().positive().max(40),
    minDisplayMs: z.number().min(200).max(5000),
    /** Widest the caption plate grows, % of frame width. */
    maxWidthPct: z.number().positive().max(100),
    fontWeight: FontWeight,
    /** % of the design-frame height. */
    fontSizePct: z.number().positive().max(15),
    textColor: HexColor,
    plateColor: HexColor,
    plateOpacity: Share,
    plateRadiusPct: z.number().min(0).max(5),
    /** Minimum contrast of the text against its plate; verified below from the colours and opacity. */
    minContrastRatio: z.number().min(4.5).max(21),
  }),
  audio: z.strictObject({
    targetLufs: z.number().min(-30).max(-9),
    /** Never hotter than -1 dBTP, whatever a reference measured. */
    truePeakCeilingDbtp: z.number().min(-9).max(-1),
    lraMax: z.number().min(1).max(20),
    /** Share of the runtime with narration active. */
    narrationShare: Share,
    pauseMedianMs: z.number().min(0).max(5000),
    music: z.strictObject({
      present: z.boolean(),
      bpmMin: z.number().min(30).max(240).optional(),
      bpmMax: z.number().min(30).max(240).optional(),
      mood: Text(100).optional(),
      /** Bed level relative to the speech level (negative LU) while the narrator speaks. */
      bedOffsetDuringSpeechLu: z.number().min(-40).max(-6).optional(),
      /** Bed level relative to the speech level in pauses; the bed rises, so this is closer to zero. */
      bedOffsetInPausesLu: z.number().min(-40).max(-3).optional(),
      duck: z
        .strictObject({
          attackMs: z.number().min(1).max(2000),
          releaseMs: z.number().min(1).max(5000),
          holdMs: z.number().min(0).max(3000),
        })
        .optional(),
    }),
  }),
  traceability: z.array(TraceabilityEntry).min(1).max(300),
});

type Rgb = readonly [number, number, number];

const rgbOf = (hex: string): Rgb => [Number.parseInt(hex.slice(1, 3), 16), Number.parseInt(hex.slice(3, 5), 16), Number.parseInt(hex.slice(5, 7), 16)];
const linear = (channel: number): number => {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = (rgb: Rgb): number => 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
const contrast = (a: Rgb, b: Rgb): number => {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};
const over = (top: Rgb, alpha: number, below: Rgb): Rgb => [
  alpha * top[0] + (1 - alpha) * below[0],
  alpha * top[1] + (1 - alpha) * below[1],
  alpha * top[2] + (1 - alpha) * below[2],
];

/** WCAG contrast of caption text on its translucent plate over the two extreme pages, white and black; the lower one. */
function captionContrast(captions: { textColor: string; plateColor: string; plateOpacity: number }): number {
  const text = rgbOf(captions.textColor);
  const plate = rgbOf(captions.plateColor);
  return Math.min(contrast(text, over(plate, captions.plateOpacity, [255, 255, 255])), contrast(text, over(plate, captions.plateOpacity, [0, 0, 0])));
}

const IDENTITY_KEYS = new Set(["schemaVersion", "styleId", "name", "derivedFrom", "originality", "traceability"]);
const DISCRIMINATOR_PATH = /^(sceneMix|transitions)\.\d+\.(kind|type)$/;
const isScalar = (value: unknown): boolean => typeof value === "string" || typeof value === "number" || typeof value === "boolean";

/** Resolves a dot path such as "pip.cornerShare.topRight" or "transitions.1.share"; undefined when any segment is missing. */
export function valueAtDotPath(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const segment of path.split(".")) {
    if (current === null || typeof current !== "object" || !Object.hasOwn(current, segment)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/**
 * Every parameter of a style: each scalar, or array of scalars, outside the identity fields. The `kind` / `type` that names a
 * sceneMix or transitions item is its label, not a parameter, so it is left out.
 */
export function styleV2LeafPaths(style: unknown): string[] {
  const leaves: string[] = [];
  const visit = (value: unknown, path: string): void => {
    if (Array.isArray(value)) {
      if (value.every(isScalar)) leaves.push(path);
      else value.forEach((item, index) => visit(item, `${path}.${index}`));
    } else if (value !== null && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (path === "" && IDENTITY_KEYS.has(key)) continue;
        visit(child, path === "" ? key : `${path}.${key}`);
      }
    } else if (!DISCRIMINATOR_PATH.test(path)) {
      leaves.push(path);
    }
  };
  visit(style, "");
  return leaves;
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

/**
 * Editing style measured from the owner's reference videos, independent of the reference's frame rate: milliseconds, shares and
 * percentages only. Parameters only, never reference footage, music or text. Supersedes style-spec.v1, which counted in frames.
 * Every parameter carries a traceability entry saying whether it was measured, required by the owner, or a kit default.
 */
export const StyleSpecV2Schema = StyleSpecV2Base.superRefine((style, ctx) => {
  const issue = (path: (string | number)[], message: string): void => ctx.addIssue({ code: "custom", message, path });

  const transitionTotal = sum(style.transitions.map((transition) => transition.share));
  if (Math.abs(transitionTotal - 1) > 0.01) issue(["transitions"], `transition shares must sum to 1 (got ${transitionTotal.toFixed(3)})`);
  addDuplicateIssues(ctx, style.transitions, (transition) => transition.type, ["transitions"], "transition type");

  const mixTotal = sum(style.sceneMix.map((scene) => scene.timeShare));
  if (Math.abs(mixTotal - 1) > 0.02) issue(["sceneMix"], `scene time shares must sum to about 1 (got ${mixTotal.toFixed(3)})`);
  addDuplicateIssues(ctx, style.sceneMix, (scene) => scene.kind, ["sceneMix"], "scene kind");

  const cornerTotal = sum(Object.values(style.pip.cornerShare));
  if (Math.abs(cornerTotal - 1) > 0.01) issue(["pip", "cornerShare"], `pip corner shares must sum to 1 (got ${cornerTotal.toFixed(3)})`);

  const rates: { path: string[]; boundariesPerMinute: number; meanMs: number }[] = [
    { path: ["pacing"], boundariesPerMinute: style.pacing.boundariesPerMinute, meanMs: style.pacing.shotLengthMs.mean },
    { path: ["pacing", "conservative"], boundariesPerMinute: style.pacing.conservative.boundariesPerMinute, meanMs: style.pacing.conservative.shotLengthMs.mean },
  ];
  for (const rate of rates) {
    const expected = 60_000 / rate.meanMs;
    if (Math.abs(rate.boundariesPerMinute - expected) / expected > 0.15) {
      issue([...rate.path, "boundariesPerMinute"], `${rate.boundariesPerMinute} per minute does not fit a mean shot length of ${rate.meanMs} ms (about ${expected.toFixed(1)} per minute)`);
    }
  }
  if (style.pacing.conservative.boundariesPerMinute > style.pacing.boundariesPerMinute) {
    issue(["pacing", "conservative", "boundariesPerMinute"], "the conservative variant counts a subset of the boundaries, so it cannot exceed the overall rate");
  }

  const palette = new Set(style.color.palette.map((hex) => hex.toLowerCase()));
  for (const key of ["background", "ink", "accent", "softShadow", "darkSurface", "inkOnDark"] as const) {
    if (!palette.has(style.color[key].toLowerCase())) issue(["color", key], `${style.color[key]} must also be listed in color.palette`);
  }

  const { captions } = style;
  if (style.typography.captionStyle !== captions.style) issue(["typography", "captionStyle"], `must equal captions.style ("${captions.style}")`);
  if (!captions.present && captions.style !== "none") issue(["captions", "style"], 'must be "none" when captions.present is false');
  if (captions.present && captions.style === "none") issue(["captions", "style"], 'must not be "none" when captions are present');
  if (captions.present) {
    const worst = captionContrast(captions);
    if (worst < captions.minContrastRatio) {
      issue(["captions", "minContrastRatio"], `${captions.textColor} text on a ${captions.plateColor} plate at ${captions.plateOpacity} opacity reaches only ${worst.toFixed(2)}:1 over a white or black page, below the required ${captions.minContrastRatio}:1`);
    }
  }

  const { music } = style.audio;
  const details = [music.bpmMin, music.bpmMax, music.mood, music.bedOffsetDuringSpeechLu, music.bedOffsetInPausesLu, music.duck];
  if (!music.present && details.some((detail) => detail !== undefined)) issue(["audio", "music", "present"], "music details were given but music.present is false");
  if (music.present) {
    if (music.bedOffsetDuringSpeechLu === undefined) issue(["audio", "music", "bedOffsetDuringSpeechLu"], "required when music is present");
    if (music.bedOffsetInPausesLu === undefined) issue(["audio", "music", "bedOffsetInPausesLu"], "required when music is present");
    if (music.duck === undefined) issue(["audio", "music", "duck"], "required when music is present");
  }
  if (music.bpmMin !== undefined && music.bpmMax !== undefined && music.bpmMin > music.bpmMax) issue(["audio", "music", "bpmMin"], "bpmMin must not exceed bpmMax");
  if (music.bedOffsetDuringSpeechLu !== undefined && music.bedOffsetInPausesLu !== undefined && music.bedOffsetInPausesLu < music.bedOffsetDuringSpeechLu) {
    issue(["audio", "music", "bedOffsetInPausesLu"], "the bed must not be quieter in pauses than under speech");
  }
  if (music.duck !== undefined && music.duck.attackMs > music.duck.releaseMs) issue(["audio", "music", "duck", "attackMs"], "ducking attack must not be slower than release");

  const parameters = new Set(styleV2LeafPaths(style));
  const covered = new Set<string>();
  addDuplicateIssues(ctx, style.traceability, (entry) => entry.path, ["traceability"], "traceability path");
  style.traceability.forEach((entry, index) => {
    const at = (key: string): (string | number)[] => ["traceability", index, key];
    const actual = valueAtDotPath(style, entry.path);
    if (actual === undefined) {
      issue(at("path"), `"${entry.path}" does not exist in this document`);
    } else if (!parameters.has(entry.path)) {
      issue(at("path"), `"${entry.path}" is not a single parameter; trace its individual values`);
    } else {
      covered.add(entry.path);
      if (JSON.stringify(actual) !== JSON.stringify(entry.value)) issue(at("value"), `${JSON.stringify(entry.value)} differs from the document's ${JSON.stringify(actual)} at ${entry.path}`);
    }
    if (entry.source === "measured") {
      if (entry.measurementPath === undefined) issue(at("measurementPath"), "a measured parameter must name the measurement it was read from");
      if (entry.confidence === "n/a") issue(at("confidence"), "a measured parameter needs the measurement's confidence (high, medium or low)");
    } else if (entry.confidence !== "n/a") {
      issue(at("confidence"), `a ${entry.source} parameter was not measured, so its confidence must be "n/a"`);
    }
  });
  for (const parameter of parameters) {
    if (!covered.has(parameter)) issue(["traceability"], `parameter "${parameter}" has no traceability entry`);
  }
});

export type StyleSpecV2 = z.infer<typeof StyleSpecV2Schema>;
export type StyleSpecV2Traceability = StyleSpecV2["traceability"][number];
