import { z } from "zod";

/** "measurements.v1": aggregate, parameters-only measurements of one video window (no frames, text or per-shot lists). */

const maybe = z.number().nullable();
const Dist = z.object({ n: z.number(), mean: maybe, median: maybe, p10: maybe, p25: maybe, p75: maybe, p90: maybe, min: maybe, max: maybe });

/** A duration statistic is always published twice: frames at the source fps and milliseconds. */
export const DurStatsSchema = z.object({ frames: Dist, ms: Dist });

const Confidence = z.enum(["high", "medium", "low", "none"]);
const Described = { method: z.string(), confidence: Confidence, limits: z.array(z.string()) };

function section<T extends z.ZodRawShape>(shape: T) {
  return z.union([z.looseObject({ status: z.literal("ok"), ...shape }), z.looseObject({ status: z.enum(["failed", "skipped"]), reason: z.string() })]);
}

const PerClass = z.record(z.string(), z.looseObject({}));

export const MeasurementsV1 = z.object({
  schema: z.literal("measurements.v1"),
  tool: z.object({ name: z.string(), ffmpeg: z.string(), cacheVersion: z.number() }),
  source: z.object({
    fileName: z.string(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    sizeBytes: z.number(),
    width: z.number(),
    height: z.number(),
    fps: z.number(),
    durationS: z.number(),
    isReference: z.boolean(),
  }),
  window: z.object({ startS: z.number(), endS: z.number(), durationS: z.number(), frames: z.number().nullable(), fps: z.number() }),
  requested: z.array(z.string()),
  measurements: z.object({
    probe: section({ ...Described, facts: z.looseObject({}) }).optional(),
    shots: section({
      ...Described,
      count: z.number(),
      length: DurStatsSchema,
      cutsPerMinute: z.looseObject({ overall: maybe, hardCuts: maybe, perMinute: z.array(z.number()) }),
      counts: z.looseObject({ boundaries: z.number(), hardCuts: z.number(), jumpCuts: z.number(), multiFrameTransitions: z.number() }),
    }).optional(),
    transitions: section({ ...Described, total: z.number(), byType: z.record(z.string(), z.looseObject({ count: z.number(), share: maybe, length: DurStatsSchema })) }).optional(),
    classes: section({ ...Described, perClass: z.record(z.string(), z.looseObject({ shots: z.number(), shotShare: maybe, timeS: maybe, timeShare: maybe, length: DurStatsSchema })) }).optional(),
    bubble: section({ ...Described, samples: z.number() }).optional(),
    loudness: section({ ...Described, integratedLufs: maybe, lra: maybe, truePeakDbfs: maybe, shortTermPer10s: z.looseObject({ blockS: z.number(), valuesLufs: z.array(maybe) }) }).optional(),
    speech: section({ ...Described, thresholds: z.record(z.string(), z.looseObject({ pauses: z.number(), speechRatio: maybe, pauseLength: DurStatsSchema })) }).optional(),
    music: section({ ...Described, verdict: z.enum(["none-detected", "possible", "likely"]) }).optional(),
    palette: section({ ...Described, framesUsed: z.number(), perClass: PerClass }).optional(),
    layout: section({ ...Described, perClass: PerClass }).optional(),
    motion: section({ ...Described, perClass: PerClass }).optional(),
    captions: section({ ...Described, verdict: z.string(), flaggedShare: maybe }).optional(),
  }),
});

export type MeasurementsV1Doc = z.infer<typeof MeasurementsV1>;

/** JSON cannot carry NaN/Infinity: replace them with null before validation and writing. */
export function clean<T>(value: T): T {
  if (typeof value === "number") return (Number.isFinite(value) ? value : null) as T;
  if (Array.isArray(value)) return value.map((v) => clean(v)) as T;
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = clean(v);
    return out as T;
  }
  return value;
}
