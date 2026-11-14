import { z } from "zod";
import { HexColor, Id, Sha256, Text } from "./common.js";

export const STYLE_SPEC_VERSION = "style-spec.v1";

const Transition = z.strictObject({
  type: z.enum(["cut", "crossfade", "slide", "zoom", "wipe", "whip-pan"]),
  /** Share of all transitions in the references that used this type; shares sum to 1. */
  share: z.number().min(0).max(1),
  durationFrames: z.int().min(0).max(120),
});

/**
 * Editing style measured from the owner's reference videos: parameters only. Reference footage, music
 * and graphics are never copied into the spec, so a StyleSpec can be reused without reusing the originals.
 */
export const StyleSpecSchema = z
  .strictObject({
    schemaVersion: z.literal(STYLE_SPEC_VERSION),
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
      averageShotSeconds: z.number().positive(),
      cutsPerMinute: z.number().min(0),
      speakingWordsPerMinute: z.number().positive().optional(),
    }),
    transitions: z.array(Transition).min(1).max(12),
    typography: z.strictObject({
      headingFont: Text(100),
      bodyFont: Text(100),
      captionStyle: z.enum(["none", "line", "word-highlight", "block"]),
      baseSizePx: z.number().positive().optional(),
    }),
    color: z.strictObject({
      palette: z.array(HexColor).min(2).max(12),
      background: HexColor,
      accent: HexColor,
      grading: Text(300).optional(),
    }),
    music: z.strictObject({
      present: z.boolean(),
      bpmMin: z.number().positive().optional(),
      bpmMax: z.number().positive().optional(),
      mood: Text(100).optional(),
      duckingDb: z.number().max(0).optional(),
      targetLufs: z.number().min(-40).max(-5).optional(),
    }),
    layout: z.strictObject({
      presenterPlacement: z.enum(["center", "left", "right", "picture-in-picture"]),
      safeMarginPct: z.number().min(0).max(30),
      lowerThirds: z.boolean(),
    }),
  })
  .superRefine((style, ctx) => {
    const total = style.transitions.reduce((sum, transition) => sum + transition.share, 0);
    if (Math.abs(total - 1) > 0.01) {
      ctx.addIssue({ code: "custom", message: `transition shares must sum to 1 (got ${total.toFixed(3)})`, path: ["transitions"] });
    }
    const { present, bpmMin, bpmMax } = style.music;
    if (!present && (bpmMin !== undefined || bpmMax !== undefined || style.music.mood !== undefined)) {
      ctx.addIssue({ code: "custom", message: "music details were given but music.present is false", path: ["music", "present"] });
    }
    if (bpmMin !== undefined && bpmMax !== undefined && bpmMin > bpmMax) {
      ctx.addIssue({ code: "custom", message: "bpmMin must not exceed bpmMax", path: ["music", "bpmMin"] });
    }
  });

export type StyleSpec = z.infer<typeof StyleSpecSchema>;
