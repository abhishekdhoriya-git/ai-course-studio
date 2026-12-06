import { z } from "zod";
import { ContractValidationError, type ContractIssue } from "../core/errors.js";
import { ARTIFACT_RECORD_VERSION, ArtifactRecordSchema } from "./asset.js";
import { CAPABILITY_REPORT_VERSION, CapabilityReportSchema } from "./capability.js";
import { COURSE_BRIEF_VERSION, CourseBriefSchema } from "./course-brief.js";
import { CURRICULUM_VERSION, CurriculumSchema } from "./curriculum.js";
import { EVIDENCE_BUNDLE_VERSION, EvidenceBundleSchema } from "./evidence.js";
import { INTAKE_ASSESSMENT_VERSION, IntakeAssessmentSchema } from "./intake.js";
import { LESSON_PACKAGE_VERSION, LessonPackageSchema } from "./lesson.js";
import { MEDIA_CONSENT_VERSION, MediaConsentSchema } from "./media-consent.js";
import { MEDIA_CONSENT_V2_VERSION, MediaConsentV2Schema } from "./media-consent-v2.js";
import { PRESENTER_PROFILE_VERSION, PresenterProfileSchema } from "./presenter.js";
import { RENDER_PLAN_VERSION, RENDER_RESULT_VERSION, RenderPlanSchema, RenderResultSchema } from "./render.js";
import { SCENE_TIMELINE_VERSION, SceneTimelineSchema } from "./scene.js";
import { STYLE_SPEC_VERSION, StyleSpecSchema } from "./style.js";
import { STYLE_SPEC_V2_VERSION, StyleSpecV2Schema } from "./style-v2.js";

/**
 * Every versioned contract in one place. A contract is identified by name and by the literal
 * `schemaVersion` its documents carry; a breaking change adds a new version rather than editing one.
 */
export const CONTRACTS = {
  "course-brief": { version: COURSE_BRIEF_VERSION, schema: CourseBriefSchema },
  "curriculum": { version: CURRICULUM_VERSION, schema: CurriculumSchema },
  "intake-assessment": { version: INTAKE_ASSESSMENT_VERSION, schema: IntakeAssessmentSchema },
  "capability-report": { version: CAPABILITY_REPORT_VERSION, schema: CapabilityReportSchema },
  "evidence-bundle": { version: EVIDENCE_BUNDLE_VERSION, schema: EvidenceBundleSchema },
  "lesson-package": { version: LESSON_PACKAGE_VERSION, schema: LessonPackageSchema },
  "media-consent": { version: MEDIA_CONSENT_VERSION, schema: MediaConsentSchema },
  "media-consent-v2": { version: MEDIA_CONSENT_V2_VERSION, schema: MediaConsentV2Schema },
  "presenter-profile": { version: PRESENTER_PROFILE_VERSION, schema: PresenterProfileSchema },
  "style-spec": { version: STYLE_SPEC_VERSION, schema: StyleSpecSchema },
  "style-spec-v2": { version: STYLE_SPEC_V2_VERSION, schema: StyleSpecV2Schema },
  "scene-timeline": { version: SCENE_TIMELINE_VERSION, schema: SceneTimelineSchema },
  "artifact-record": { version: ARTIFACT_RECORD_VERSION, schema: ArtifactRecordSchema },
  "render-plan": { version: RENDER_PLAN_VERSION, schema: RenderPlanSchema },
  "render-result": { version: RENDER_RESULT_VERSION, schema: RenderResultSchema },
} as const;

export type ContractName = keyof typeof CONTRACTS;
export type ContractValue<N extends ContractName> = z.infer<(typeof CONTRACTS)[N]["schema"]>;

export const contractNames = Object.keys(CONTRACTS) as ContractName[];

export function formatPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "(document)";
  return path.reduce<string>((out, segment) => (typeof segment === "number" ? `${out}[${segment}]` : out === "" ? String(segment) : `${out}.${String(segment)}`), "");
}

function valueAtPath(input: unknown, path: readonly PropertyKey[]): unknown {
  let current: unknown = input;
  for (const segment of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<PropertyKey, unknown>)[segment];
  }
  return current;
}

/** Turns Zod issues into owner-readable ones, separating "not supplied yet" from "supplied but wrong". */
export function toIssues(error: z.ZodError, input: unknown, expectedVersion?: string): ContractIssue[] {
  return error.issues.map((issue): ContractIssue => {
    const absent = valueAtPath(input, issue.path) === undefined;
    const missing = absent && (issue.code === "invalid_type" || issue.code === "invalid_value" || issue.code === "invalid_union");
    let message = issue.message;
    if (issue.code === "unrecognized_keys") {
      message = `unrecognized key${issue.keys.length === 1 ? "" : "s"}: ${issue.keys.join(", ")}`;
    } else if (missing) {
      message = "required value is missing";
    } else if (expectedVersion !== undefined && issue.path.length === 1 && issue.path[0] === "schemaVersion") {
      message = `unsupported schemaVersion; this build reads "${expectedVersion}"`;
    }
    return { path: formatPath(issue.path), message, kind: missing ? "missing" : "invalid" };
  });
}

export function safeParseContract<N extends ContractName>(
  name: N,
  input: unknown,
): { ok: true; value: ContractValue<N> } | { ok: false; issues: ContractIssue[] } {
  const entry = CONTRACTS[name];
  const result = entry.schema.safeParse(input);
  if (result.success) return { ok: true, value: result.data as ContractValue<N> };
  return { ok: false, issues: toIssues(result.error, input, entry.version) };
}

export function parseContract<N extends ContractName>(name: N, input: unknown): ContractValue<N> {
  const result = safeParseContract(name, input);
  if (!result.ok) throw new ContractValidationError(name, result.issues);
  return result.value;
}

/** JSON Schema (2020-12) for every contract, keyed by file name. Cross-field rules live only in the Zod schemas. */
export function exportJsonSchemas(): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [name, entry] of Object.entries(CONTRACTS)) {
    const { $schema, ...rest } = z.toJSONSchema(entry.schema, { target: "draft-2020-12" }) as Record<string, unknown>;
    out[`${name}.schema.json`] = { $schema, title: entry.version, ...rest };
  }
  return out;
}
