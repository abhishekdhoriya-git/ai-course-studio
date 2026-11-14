import { z } from "zod";
import { BriefProvenance } from "./course-brief.js";
import { Id, Sha256, Text } from "./common.js";

export const INTAKE_ASSESSMENT_VERSION = "intake-assessment.v1";

/** An owner-supplied input that a later phase needs and the brief does not yet provide. */
export const OutstandingInput = z.strictObject({
  id: Id,
  summary: Text(400),
  /** Pipeline phases that cannot honestly start until this is supplied. */
  blocks: z.array(Text(80)).min(1),
});
export type OutstandingInput = z.infer<typeof OutstandingInput>;

export const IntakeAssessmentSchema = z.strictObject({
  schemaVersion: z.literal(INTAKE_ASSESSMENT_VERSION),
  briefId: Id,
  briefArtifactId: Sha256,
  provenance: BriefProvenance,
  outstanding: z.array(OutstandingInput),
  warnings: z.array(Text(400)),
});

export type IntakeAssessment = z.infer<typeof IntakeAssessmentSchema>;
