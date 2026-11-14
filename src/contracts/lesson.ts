import { z } from "zod";
import { Id, LanguageTag, Sha256, Text, addDuplicateIssues } from "./common.js";

export const LESSON_PACKAGE_VERSION = "lesson-package.v1";

const Claim = z.strictObject({
  claimId: Id,
  text: Text(600),
  evidenceIds: z.array(Id).min(1).max(20),
  confidence: z.enum(["high", "medium", "low"]),
});

const ScriptSegment = z.strictObject({
  segmentId: Id,
  narration: Text(4000),
  onScreenText: Text(300).optional(),
  visualIntent: Text(500).optional(),
  targetSeconds: z.number().positive().max(600),
  claimIds: z.array(Id).max(20).optional(),
});

const TranscriptSegment = z
  .strictObject({
    segmentId: Id,
    startSeconds: z.number().min(0),
    endSeconds: z.number().positive(),
    text: Text(4000),
  })
  .refine((segment) => segment.endSeconds > segment.startSeconds, { message: "endSeconds must be after startSeconds", path: ["endSeconds"] });

const SupportingMaterial = z.strictObject({
  materialId: Id,
  kind: z.enum(["summary", "glossary", "worksheet", "quiz", "resource-list"]),
  title: Text(200),
  artifactId: Sha256,
});

/**
 * Everything one explainer video needs before graphics and rendering: research with claims that
 * cite evidence, the script, a transcript (present once narration audio exists) and supporting material.
 */
export const LessonPackageSchema = z
  .strictObject({
    schemaVersion: z.literal(LESSON_PACKAGE_VERSION),
    lessonId: Id,
    briefId: Id,
    order: z.int().min(1),
    title: Text(200),
    objective: Text(500),
    targetRuntimeSeconds: z.number().positive().max(10800),
    research: z.strictObject({
      summary: Text(6000),
      evidenceIds: z.array(Id).max(200),
      claims: z.array(Claim).max(200),
    }),
    script: z.strictObject({ segments: z.array(ScriptSegment).min(1).max(200) }),
    transcript: z.strictObject({ language: LanguageTag, segments: z.array(TranscriptSegment).min(1) }).optional(),
    supportingMaterials: z.array(SupportingMaterial).max(50),
  })
  .superRefine((lesson, ctx) => {
    const evidenceIds = new Set(lesson.research.evidenceIds);
    const claimIds = new Set(lesson.research.claims.map((claim) => claim.claimId));
    const segmentIds = new Set(lesson.script.segments.map((segment) => segment.segmentId));

    addDuplicateIssues(ctx, lesson.research.claims, (claim) => claim.claimId, ["research", "claims"], "claimId");
    addDuplicateIssues(ctx, lesson.script.segments, (segment) => segment.segmentId, ["script", "segments"], "segmentId");
    addDuplicateIssues(ctx, lesson.supportingMaterials, (material) => material.materialId, ["supportingMaterials"], "materialId");

    lesson.research.claims.forEach((claim, claimIndex) => {
      claim.evidenceIds.forEach((id, index) => {
        if (!evidenceIds.has(id)) {
          ctx.addIssue({
            code: "custom",
            message: `claim cites evidence "${id}" that is not listed in research.evidenceIds`,
            path: ["research", "claims", claimIndex, "evidenceIds", index],
          });
        }
      });
    });
    lesson.script.segments.forEach((segment, segmentIndex) => {
      (segment.claimIds ?? []).forEach((id, index) => {
        if (!claimIds.has(id)) {
          ctx.addIssue({
            code: "custom",
            message: `segment cites unknown claim "${id}"`,
            path: ["script", "segments", segmentIndex, "claimIds", index],
          });
        }
      });
    });
    (lesson.transcript?.segments ?? []).forEach((segment, index) => {
      if (!segmentIds.has(segment.segmentId)) {
        ctx.addIssue({
          code: "custom",
          message: `transcript segment "${segment.segmentId}" does not match a script segment`,
          path: ["transcript", "segments", index, "segmentId"],
        });
      }
    });
  });

export type LessonPackage = z.infer<typeof LessonPackageSchema>;
