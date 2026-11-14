import { z } from "zod";
import { Id, IsoTimestamp, Sha256, Text } from "./common.js";

export const ARTIFACT_RECORD_VERSION = "artifact-record.v1";

export const ArtifactKind = z.enum([
  "course-brief",
  "intake-assessment",
  "capability-report",
  "evidence-bundle",
  "lesson-package",
  "presenter-profile",
  "style-spec",
  "scene-timeline",
  "render-plan",
  "render-result",
  "audio",
  "video",
  "image",
  "document",
  "other",
]);
export type ArtifactKind = z.infer<typeof ArtifactKind>;

/**
 * Where an artifact's bytes came from. Origin is what the review gate trusts, so it is recorded
 * once per content hash and can never be rewritten by registering the same bytes again.
 */
export const ArtifactOrigin = z.enum([
  "owner-provided",
  "illustrative-sample",
  "model-generated",
  "provider-generated",
  "derived",
  "fixture",
]);
export type ArtifactOrigin = z.infer<typeof ArtifactOrigin>;

export const ProviderRef = z.strictObject({
  name: Id,
  model: Text(100).optional(),
  /** Provider-side job or request identifier, kept so an interrupted call can be reconciled rather than repeated. */
  jobRef: Text(200).optional(),
});

export const ArtifactRecordSchema = z
  .strictObject({
    schemaVersion: z.literal(ARTIFACT_RECORD_VERSION),
    /** SHA-256 of the stored bytes. */
    artifactId: Sha256,
    kind: ArtifactKind,
    mediaType: z.string().regex(/^[a-z]+\/[a-z0-9.+-]+$/i, "must look like type/subtype"),
    byteLength: z.int().min(0),
    origin: ArtifactOrigin,
    provider: ProviderRef.optional(),
    producedBy: z.strictObject({ jobId: Id, step: Id }).optional(),
    label: Text(200).optional(),
    createdAt: IsoTimestamp,
  })
  .superRefine((record, ctx) => {
    if ((record.origin === "provider-generated" || record.origin === "model-generated") && record.provider === undefined) {
      ctx.addIssue({ code: "custom", message: `${record.origin} artifacts must name the provider that produced them`, path: ["provider"] });
    }
  });

export type ArtifactRecord = z.infer<typeof ArtifactRecordSchema>;

/**
 * Taint propagation: an output is only as real as its least real input. A fixture input makes the
 * output a fixture; an illustrative-sample input makes it an illustrative sample. Otherwise the
 * declared origin stands.
 */
export function combineOrigins(declared: ArtifactOrigin, inputs: readonly ArtifactOrigin[]): ArtifactOrigin {
  if (declared === "fixture" || inputs.includes("fixture")) return "fixture";
  if (declared === "illustrative-sample" || inputs.includes("illustrative-sample")) return "illustrative-sample";
  return declared;
}
