import { z } from "zod";
import { SceneTimelineSchema, type SceneTimeline } from "../../../src/contracts/scene.js";
import { CaptionPageSchema } from "../catalog/props.js";

/**
 * Everything the renderer needs, fully resolved by the planner (`kit plan`) so that `kit render --job job.json` is
 * repeatable: same job file + same input files => same frames. Relative paths resolve against the job file's folder.
 *
 * Decisions shared by planner and renderer:
 *  - Captions are ONE overlay above all scenes (global frames), so a slide/wipe transition never moves them.
 *  - Audio is global too: one narration track and one optional music track with a piecewise-linear gain envelope (dB, by
 *    frame at the canvas fps) that ducks the bed under speech. Scene layers carry visuals only.
 *  - A presenter clip (if any) is aligned to the narration timeline; each presenter layer seeks to its narrationOffsetMs.
 */
export const RENDER_JOB_SCHEMA = "render-job.v1" as const;

const SafeName = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);

export const RenderJobSchema = z.strictObject({
  schema: z.literal(RENDER_JOB_SCHEMA),
  jobId: SafeName,
  presetPath: z.string().min(1),
  /** A scene-timeline.v1 document (validated with the repo contract, not re-declared here). */
  timeline: z.custom<SceneTimeline>((value) => SceneTimelineSchema.safeParse(value).success, { message: "must be a valid scene-timeline.v1 document" }),
  captionPages: z.array(CaptionPageSchema),
  captionFiles: z.strictObject({ srtPath: z.string().min(1), vttPath: z.string().min(1) }).optional(),
  audio: z.strictObject({
    narrationPath: z.string().min(1),
    narrationDurationMs: z.int().positive(),
    music: z
      .strictObject({
        path: z.string().min(1),
        /** Piecewise-linear gain in dB relative to the bed file's own level, keyed by absolute frame. Sorted, frames unique. */
        gainEnvelope: z.array(z.strictObject({ frame: z.int().min(0), db: z.number().min(-80).max(12) })).min(2),
      })
      .optional(),
    targetLufs: z.number().min(-31).max(-9),
    truePeakDbtp: z.number().min(-9).max(0),
    lraMax: z.number().min(1).max(20),
  }),
  presenter: z.strictObject({
    mode: z.enum(["placeholder", "clip"]),
    clipPath: z.string().min(1).optional(),
    /** Always shown on the placeholder so it cannot be mistaken for the owner's likeness. */
    label: z.string().min(1).max(80),
  }),
  provenance: z.strictObject({
    origin: z.enum(["owner-provided", "illustrative-sample", "model-generated", "provider-generated", "derived", "fixture"]),
    assets: z.array(z.strictObject({ role: z.string().min(1).max(40), path: z.string().min(1), source: z.string().min(1).max(200), licence: z.string().min(1).max(120) })),
  }),
});

export type RenderJob = z.infer<typeof RenderJobSchema>;

export function parseRenderJob(value: unknown): RenderJob {
  const job = RenderJobSchema.parse(value);
  if (job.presenter.mode === "clip" && job.presenter.clipPath === undefined) throw new Error("presenter.mode is clip but presenter.clipPath is missing");
  const frames = job.audio.music?.gainEnvelope.map((point) => point.frame) ?? [];
  if (frames.some((frame, index) => index > 0 && frame <= (frames[index - 1] ?? -1))) throw new Error("audio.music.gainEnvelope frames must be strictly increasing");
  return job;
}
