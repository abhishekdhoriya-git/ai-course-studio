import { z } from "zod";
import { Id, JsonValueSchema, Sha256, addDuplicateIssues } from "./common.js";

export const SCENE_TIMELINE_VERSION = "scene-timeline.v1";

const ArtifactSource = z.strictObject({ type: z.literal("artifact"), artifactId: Sha256 });

/** A tested Remotion component, addressed by composition id and given JSON props. */
const ComponentSource = z.strictObject({
  type: z.literal("component"),
  componentId: Id,
  props: z.record(z.string(), JsonValueSchema),
});

const Layer = z.strictObject({
  layerId: Id,
  kind: z.enum(["presenter", "graphic", "chart", "image", "caption", "audio"]),
  source: z.discriminatedUnion("type", [ArtifactSource, ComponentSource]),
  /** Frame offset within the scene. */
  startFrame: z.int().min(0),
  durationInFrames: z.int().min(1),
  zIndex: z.int().min(0).max(100).optional(),
});

const Scene = z.strictObject({
  sceneId: Id,
  segmentId: Id.optional(),
  durationInFrames: z.int().min(1),
  layers: z.array(Layer).min(1).max(50),
  transitionIn: z
    .strictObject({
      type: z.enum(["cut", "crossfade", "slide", "zoom", "wipe", "whip-pan"]),
      durationInFrames: z.int().min(1),
    })
    .optional(),
});

/**
 * Frame-accurate timeline that maps one-to-one onto Remotion: fps, canvas size and per-scene frame
 * counts are what a composition needs. Portrait canvases are rejected for long-form, so adding
 * short-form later is an explicit schema change rather than an accident.
 */
export const SceneTimelineSchema = z
  .strictObject({
    schemaVersion: z.literal(SCENE_TIMELINE_VERSION),
    timelineId: Id,
    lessonId: Id,
    styleId: Id.optional(),
    format: z.literal("long-form"),
    fps: z.int().min(1).max(120),
    width: z.int().min(16).max(7680),
    height: z.int().min(16).max(4320),
    scenes: z.array(Scene).min(1).max(500),
  })
  .superRefine((timeline, ctx) => {
    if (timeline.width < timeline.height) {
      ctx.addIssue({ code: "custom", message: "long-form timelines must be landscape (width >= height)", path: ["width"] });
    }
    addDuplicateIssues(ctx, timeline.scenes, (scene) => scene.sceneId, ["scenes"], "sceneId");
    timeline.scenes.forEach((scene, sceneIndex) => {
      addDuplicateIssues(ctx, scene.layers, (layer) => layer.layerId, ["scenes", sceneIndex, "layers"], "layerId");
      scene.layers.forEach((layer, layerIndex) => {
        if (layer.startFrame + layer.durationInFrames > scene.durationInFrames) {
          ctx.addIssue({
            code: "custom",
            message: `layer ends at frame ${layer.startFrame + layer.durationInFrames}, after the scene's ${scene.durationInFrames} frames`,
            path: ["scenes", sceneIndex, "layers", layerIndex, "durationInFrames"],
          });
        }
      });
    });
  });

export type SceneTimeline = z.infer<typeof SceneTimelineSchema>;

export function timelineDurationInFrames(timeline: SceneTimeline): number {
  return timeline.scenes.reduce((sum, scene) => sum + scene.durationInFrames, 0);
}
