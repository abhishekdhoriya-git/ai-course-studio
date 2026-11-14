import { CourseBriefSchema, courseBriefCrossChecks, type CourseBrief } from "../contracts/course-brief.js";
import type { OutstandingInput } from "../contracts/intake.js";
import { formatPath, toIssues } from "../contracts/registry.js";
import type { ContractIssue } from "../core/errors.js";

/**
 * Outcome of looking at an owner-supplied brief.
 * - invalid: malformed JSON, wrong values or unknown keys. Fix the file.
 * - incomplete: well-formed so far, but required owner decisions are absent. The owner must supply them.
 * - illustrative: valid, but explicitly a sample rather than an owner decision.
 * - ready: valid and owner-provided. `outstanding` may still list inputs later phases need.
 */
export type BriefAssessment =
  | { status: "invalid"; issues: ContractIssue[] }
  | { status: "incomplete"; missing: ContractIssue[] }
  | { status: "illustrative" | "ready"; brief: CourseBrief; outstanding: OutstandingInput[]; warnings: string[] };

export function assessBriefText(text: string): BriefAssessment {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { status: "invalid", issues: [{ path: "(document)", message: `not valid JSON: ${reason}`, kind: "invalid" }] };
  }
  return assessBrief(raw);
}

export function assessBrief(raw: unknown): BriefAssessment {
  const parsed = CourseBriefSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = toIssues(parsed.error, raw, "course-brief.v1");
    // Zod skips cross-field rules while any required value is missing; run them on what has been supplied so a
    // wrong value is never reported as merely "not supplied yet".
    if (raw !== null && typeof raw === "object") {
      for (const issue of courseBriefCrossChecks(raw as Record<string, unknown>)) {
        issues.push({ path: formatPath(issue.path), message: issue.message, kind: "invalid" });
      }
    }
    return issues.every((issue) => issue.kind === "missing") ? { status: "incomplete", missing: issues } : { status: "invalid", issues };
  }
  const brief = parsed.data;
  const { outstanding, warnings } = outstandingInputs(brief);
  return { status: brief.provenance === "illustrative-sample" ? "illustrative" : "ready", brief, outstanding, warnings };
}

export function outstandingInputs(brief: CourseBrief): { outstanding: OutstandingInput[]; warnings: string[] } {
  const outstanding: OutstandingInput[] = [];
  const warnings: string[] = [];

  if (brief.provenance === "illustrative-sample") {
    outstanding.push({
      id: "owner-brief",
      summary:
        "This brief is an illustrative sample, not an owner decision. The owner must supply the pilot niche, audience, language and lesson runtime as owner-provided values.",
      blocks: ["course-design", "lesson-content"],
    });
  }
  if ((brief.referenceVideos ?? []).length === 0) {
    outstanding.push({
      id: "reference-videos",
      summary: "No reference videos were supplied, so the editing style cannot be derived.",
      blocks: ["style-extraction"],
    });
  }
  for (const platform of ["instagram", "facebook"] as const) {
    if (!brief.trendResearch.platforms.includes(platform)) continue;
    const samples = (brief.trendResearch.ownerSamples ?? []).filter((sample) => sample.platform === platform);
    if (samples.length === 0) {
      outstanding.push({
        id: `social-samples-${platform}`,
        summary: `${platform} is listed for trend research but no owner-provided links or exports were supplied; full coverage needs a permitted automated feed.`,
        blocks: ["trend-research"],
      });
    } else {
      warnings.push(`${platform} evidence comes from ${samples.length} owner-provided sample(s): limited pilot samples, not trend coverage.`);
    }
  }
  return { outstanding, warnings };
}
