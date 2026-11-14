import { z } from "zod";
import { ArtifactOrigin } from "./asset.js";
import { Id, IsoTimestamp, Sha256, Text } from "./common.js";

export const RENDER_PLAN_VERSION = "render-plan.v1";
export const RENDER_RESULT_VERSION = "render-result.v1";

/** What to render and how: Remotion composes, FFmpeg finalises, and the owner reviews before anything is released. */
export const RenderPlanSchema = z.strictObject({
  schemaVersion: z.literal(RENDER_PLAN_VERSION),
  renderId: Id,
  lessonId: Id,
  timelineArtifactId: Sha256,
  styleArtifactId: Sha256.optional(),
  presenterId: Id,
  composer: z.literal("remotion"),
  finalizer: z.literal("ffmpeg"),
  output: z.strictObject({
    container: z.literal("mp4"),
    videoCodec: z.literal("h264"),
    audioCodec: z.literal("aac"),
    width: z.int().min(16).max(7680),
    height: z.int().min(16).max(4320),
    fps: z.int().min(1).max(120),
    targetLoudnessLufs: z.number().min(-31).max(-9),
  }),
  /** Literal true: a render plan cannot opt out of the final owner approval. */
  requiresOwnerReview: z.literal(true),
});

export type RenderPlan = z.infer<typeof RenderPlanSchema>;

export const RenderResultSchema = z.strictObject({
  schemaVersion: z.literal(RENDER_RESULT_VERSION),
  renderId: Id,
  planArtifactId: Sha256,
  outputArtifactId: Sha256,
  durationSeconds: z.number().positive(),
  /** Distinct origins of every input. A "fixture" entry marks the render as an offline test output. */
  sourceOrigins: z.array(ArtifactOrigin).min(1),
  checks: z.array(z.strictObject({ name: Id, passed: z.boolean(), detail: Text(500).optional() })),
  createdAt: IsoTimestamp,
});

export type RenderResult = z.infer<typeof RenderResultSchema>;
