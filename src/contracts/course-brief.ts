import { z } from "zod";
import { HttpUrl, Id, LanguageTag, Text } from "./common.js";

export const COURSE_BRIEF_VERSION = "course-brief.v1";

/** Who supplied the values. An illustrative sample demonstrates the schema; it is never an owner decision. */
export const BriefProvenance = z.enum(["owner-provided", "illustrative-sample"]);

export const TrendPlatform = z.enum(["youtube", "instagram", "facebook"]);

const OwnerSample = z.strictObject({
  platform: TrendPlatform,
  url: HttpUrl,
  note: Text(500).optional(),
});

const ReferenceVideo = z.strictObject({
  referenceId: Id,
  /** URL or local path chosen by the owner. The file is never uploaded by this tool. */
  location: Text(500),
  note: Text(500).optional(),
});

/**
 * Owner intake for one course. Every value that is an owner decision (niche, audience, language,
 * runtime) is required and has no default, so an absent value is reported as "needs input"
 * rather than silently invented. Only long-form is accepted in v1; short-form arrives as an
 * additive format value in a later schema version.
 */
/**
 * Rules that relate several fields. They run on whatever the owner has supplied so far, so an inverted range is
 * reported as wrong even while other required values are still missing.
 */
export function courseBriefCrossChecks(brief: Partial<Record<string, any>>): { path: (string | number)[]; message: string }[] {
  const found: { path: (string | number)[]; message: string }[] = [];
  const runtime = brief.lessonRuntime;
  if (typeof runtime?.minMinutes === "number" && typeof runtime?.maxMinutes === "number" && runtime.minMinutes > runtime.maxMinutes) {
    found.push({ path: ["lessonRuntime", "minMinutes"], message: "minMinutes must not exceed maxMinutes" });
  }
  const count = brief.lessonCount;
  if (typeof count?.min === "number" && typeof count?.max === "number" && count.min > count.max) {
    found.push({ path: ["lessonCount", "min"], message: "min must not exceed max" });
  }
  const platforms: unknown[] = Array.isArray(brief.trendResearch?.platforms) ? brief.trendResearch.platforms : [];
  const seenPlatforms = new Set<unknown>();
  platforms.forEach((platform, index) => {
    if (seenPlatforms.has(platform)) found.push({ path: ["trendResearch", "platforms", index], message: `duplicate platform "${String(platform)}"` });
    seenPlatforms.add(platform);
  });
  const samples: { platform?: unknown }[] = Array.isArray(brief.trendResearch?.ownerSamples) ? brief.trendResearch.ownerSamples : [];
  samples.forEach((sample, index) => {
    if (platforms.length > 0 && !platforms.includes(sample?.platform)) {
      found.push({
        path: ["trendResearch", "ownerSamples", index, "platform"],
        message: `sample is for ${String(sample?.platform)}, which is not listed in trendResearch.platforms`,
      });
    }
  });
  const references: { referenceId?: unknown }[] = Array.isArray(brief.referenceVideos) ? brief.referenceVideos : [];
  const seenReferences = new Set<unknown>();
  references.forEach((reference, index) => {
    if (seenReferences.has(reference?.referenceId)) found.push({ path: ["referenceVideos", index], message: `duplicate referenceId "${String(reference?.referenceId)}"` });
    seenReferences.add(reference?.referenceId);
  });
  return found;
}

export const CourseBriefSchema = z
  .strictObject({
    schemaVersion: z.literal(COURSE_BRIEF_VERSION),
    briefId: Id,
    provenance: BriefProvenance,
    title: Text(120),
    niche: Text(120),
    topic: Text(240),
    audience: z.strictObject({
      description: Text(600),
      level: z.enum(["beginner", "intermediate", "advanced", "mixed"]),
      priorKnowledge: z.array(Text(200)).max(20).optional(),
    }),
    language: LanguageTag,
    format: z.literal("long-form"),
    lessonRuntime: z.strictObject({
      minMinutes: z.number().positive().max(180),
      maxMinutes: z.number().positive().max(180),
    }),
    lessonCount: z.strictObject({
      min: z.int().min(1).max(200),
      max: z.int().min(1).max(200),
    }),
    learningOutcomes: z.array(Text(300)).min(1).max(20),
    tone: Text(300).optional(),
    mustCover: z.array(Text(200)).max(50).optional(),
    mustAvoid: z.array(Text(200)).max(50).optional(),
    trendResearch: z.strictObject({
      platforms: z.array(TrendPlatform).min(1).max(3),
      /** Owner-supplied links or exports. Instagram/Facebook samples are limited pilot evidence, not feed coverage. */
      ownerSamples: z.array(OwnerSample).max(100).optional(),
    }),
    referenceVideos: z.array(ReferenceVideo).max(20).optional(),
    notes: Text(2000).optional(),
  })
  .superRefine((brief, ctx) => {
    for (const issue of courseBriefCrossChecks(brief)) ctx.addIssue({ code: "custom", message: issue.message, path: issue.path });
  });

export type CourseBrief = z.infer<typeof CourseBriefSchema>;
