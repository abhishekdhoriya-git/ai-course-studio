import type { CapabilityReport } from "../contracts/capability.js";
import type { ContractIssue } from "../core/errors.js";
import type { JobRow, ReviewRow, StepRow } from "../ledger/ledger.js";
import type { RunSummary } from "../ledger/runner.js";
import type { ReviewView } from "../ledger/review.js";
import type { BriefAssessment } from "../intake/assess.js";

const short = (id: string | null | undefined): string => (id === null || id === undefined ? "-" : id.slice(0, 12));

export function renderIssues(issues: readonly ContractIssue[]): string {
  return issues.map((issue) => `  - ${issue.path}: ${issue.message}`).join("\n");
}

export function renderBriefAssessment(file: string, assessment: BriefAssessment): string {
  switch (assessment.status) {
    case "invalid":
      return `INVALID: ${file} is not a valid course brief (${assessment.issues.length} issue${assessment.issues.length === 1 ? "" : "s"}):\n${renderIssues(assessment.issues)}`;
    case "incomplete":
      return `NEEDS INPUT: ${file} is missing ${assessment.missing.length} required owner value(s). Nothing has been assumed for them:\n${renderIssues(assessment.missing)}`;
    case "illustrative":
    case "ready": {
      const { brief, outstanding, warnings } = assessment;
      const lines = [
        `OK: ${file} is a valid ${brief.schemaVersion} (briefId ${brief.briefId}).`,
        assessment.status === "illustrative"
          ? "Provenance: ILLUSTRATIVE SAMPLE. It demonstrates the schema and is not an owner decision."
          : "Provenance: owner-provided.",
      ];
      if (outstanding.length > 0) {
        lines.push("Outstanding owner inputs:");
        for (const input of outstanding) lines.push(`  - ${input.id}: ${input.summary} (blocks: ${input.blocks.join(", ")})`);
      }
      for (const warning of warnings) lines.push(`Note: ${warning}`);
      return lines.join("\n");
    }
  }
}

export function renderCapabilityReport(report: CapabilityReport): string {
  const lines = [`Copilot SDK capability: ${report.status.toUpperCase()}`, report.summary];
  if (report.runtime.source === "offline-fixture") lines.unshift("*** OFFLINE TEST DOUBLE: this is not a real capability result. ***");
  const runtime = report.runtime;
  lines.push(
    `Runtime: ${runtime.sdkPackage}${runtime.sdkVersion === undefined ? "" : ` ${runtime.sdkVersion}`}` +
      `${runtime.runtimeVersion === undefined ? "" : `, runtime ${runtime.runtimeVersion}`}`,
  );
  lines.push(`Auth: ${report.auth.state}${report.auth.authType === undefined ? "" : ` via ${report.auth.authType}`}${report.auth.login === undefined ? "" : ` as ${report.auth.login}`}`);

  if (report.quota !== undefined) {
    lines.push("Quota (as reported):");
    for (const [name, snapshot] of Object.entries(report.quota)) {
      lines.push(
        `  ${name}: ${snapshot.unlimited ? "unlimited" : `${snapshot.usedRequests} of ${snapshot.entitlementRequests} used, ${snapshot.remainingPercentage}% remaining`}`,
      );
    }
  }
  if (report.models.length > 0) {
    lines.push(`Models (${report.models.length}):`);
    const width = Math.max(...report.models.map((model) => model.id.length));
    for (const model of report.models) {
      const price = model.pricing === undefined ? "" : `  price in/out ${model.pricing.inputPrice ?? "?"}/${model.pricing.outputPrice ?? "?"} ${model.pricing.unit}`;
      const context = model.contextWindowTokens === undefined || model.contextWindowTokens === 0 ? "" : `  ctx ${model.contextWindowTokens}`;
      lines.push(`  ${model.id.padEnd(width)}  policy ${model.policy}${context}${price}`);
    }
  }
  if (report.invocations.length > 0) {
    lines.push("Invocations:");
    for (const invocation of report.invocations) {
      if (invocation.outcome === "ok") {
        const usage = invocation.usage;
        const tokens = usage === undefined ? "" : `, tokens in/out ${usage.inputTokens ?? "?"}/${usage.outputTokens ?? "?"}${usage.totalNanoAiu === undefined ? "" : `, ${usage.totalNanoAiu} nano-AIU`}`;
        lines.push(`  ${invocation.modelId}: ok in ${invocation.latencyMs} ms${tokens}, reply "${invocation.replyPreview ?? ""}"`);
      } else {
        lines.push(`  ${invocation.modelId}: FAILED (${invocation.failure?.kind}) ${invocation.failure?.message}`);
      }
    }
  }
  for (const issue of report.issues) {
    lines.push(`${issue.severity === "error" ? "Problem" : "Note"} [${issue.code}]: ${issue.message}`);
    if (issue.remedy !== undefined) lines.push(`  Fix: ${issue.remedy}`);
  }
  return lines.join("\n");
}

function renderStep(step: StepRow | RunSummary["steps"][number], disposition?: string): string {
  const detail = step.detail;
  const parts = [`  ${step.name.padEnd(15)} ${step.state.padEnd(11)} attempts ${step.attempts}`];
  if (disposition !== undefined) parts.push(disposition);
  const artifact = "outputArtifactId" in step ? step.outputArtifactId : undefined;
  if (artifact !== undefined && artifact !== null) parts.push(`artifact ${short(artifact)}`);
  const reused = "reusedFromJobId" in step ? step.reusedFromJobId : undefined;
  if (reused !== undefined && reused !== null) parts.push(`reused from ${reused}`);
  const lines = [parts.join("  ")];
  if (detail !== null && detail !== undefined) {
    lines.push(`      [${detail.code}] ${detail.message}`);
    if (detail.remedy !== undefined) lines.push(`      Fix: ${detail.remedy}`);
    if (detail.evidenceArtifactId !== undefined) lines.push(`      Evidence: artifact ${short(detail.evidenceArtifactId)}`);
  }
  return lines.join("\n");
}

const NEXT_STEP: Record<string, string> = {
  "needs-setup": "Stopped: something outside this tool has to be set up first (see Fix above). Re-run the job once that is done; finished steps are not repeated.",
  "needs-input": "Stopped: the owner has to supply or decide something (see above). Re-run the job afterwards; finished steps are not repeated.",
  failed: "Stopped: a step failed. Re-run the job to retry it; finished steps are not repeated.",
};

export function renderRunSummary(summary: RunSummary): string {
  const lines = [`Job ${summary.jobId}: ${summary.state}`];
  if (summary.reclaimedLeaseFrom !== undefined) lines.push(`Took over the lease of ${summary.reclaimedLeaseFrom}, which is no longer running.`);
  for (const step of summary.steps) lines.push(renderStep(step, step.disposition));
  if (summary.review !== undefined) {
    lines.push(`Review: ${summary.review.state} (${summary.review.opened ? "newly opened" : "unchanged"}), revision ${summary.review.revision}`);
  }
  if (summary.state === "awaiting-review") {
    lines.push(`All steps are done. Nothing is released until the owner decides. See what would be approved: course-studio review show ${summary.jobId}`);
  } else {
    const next = NEXT_STEP[summary.state];
    if (next !== undefined) lines.push(next);
  }
  return lines.join("\n");
}

export function renderJobStatus(job: JobRow, steps: readonly StepRow[], review: ReviewRow | undefined, events: readonly { at: string; type: string }[]): string {
  const lines = [`Job ${job.jobId} (${job.kind}): ${job.state}`, `  ${job.title}`, `  created ${job.createdAt}, updated ${job.updatedAt}`];
  if (job.leaseOwner !== null) lines.push(`  leased by ${job.leaseOwner} until ${job.leaseExpiresAt}`);
  lines.push("Steps:");
  if (steps.length === 0) lines.push("  (none run yet)");
  for (const step of steps) lines.push(renderStep(step));
  lines.push(review === undefined ? "Review: not opened yet" : `Review: ${review.state}, revision ${short(review.revision)}${review.decidedBy === null ? "" : ` by ${review.decidedBy}`}`);
  if (events.length > 0) {
    lines.push("Events:");
    for (const event of events) lines.push(`  ${event.at}  ${event.type}`);
  }
  return lines.join("\n");
}

export function renderJobList(jobs: readonly JobRow[]): string {
  if (jobs.length === 0) return "No jobs yet.";
  const width = Math.max(...jobs.map((job) => job.jobId.length));
  return jobs.map((job) => `${job.jobId.padEnd(width)}  ${job.kind}  ${job.state.padEnd(16)} updated ${job.updatedAt}`).join("\n");
}

export function renderReview(view: ReviewView): string {
  const { review } = view;
  if (review === undefined) return `Job ${view.jobId} is ${view.jobState}; no review has been opened (a review opens when every step has succeeded).`;
  const lines = [
    `Review for job ${view.jobId}: ${review.state}${view.current ? "" : " (NOT current: the job's deliverable has changed since)"}`,
    `Revision: ${review.revision}`,
    "This revision consists of:",
  ];
  for (const item of review.manifest.items) lines.push(`  ${item.role.padEnd(11)} ${item.name.padEnd(20)} ${item.kind.padEnd(18)} origin ${item.origin.padEnd(20)} ${short(item.artifactId)}`);
  for (const blocker of view.blockers) lines.push(`BLOCKED: ${blocker}`);
  for (const warning of view.warnings) lines.push(`Warning: ${warning}`);
  if (review.decidedBy !== null) lines.push(`Decided ${review.decidedAt} by ${review.decidedBy}${review.note === null ? "" : `: ${review.note}`}`);
  else if (review.state === "pending") {
    lines.push(`To decide: course-studio review decide ${view.jobId} --revision ${short(review.revision)} --decision approve|reject|request-changes --reviewer <name> [--note <text>]`);
    lines.push("The decision applies only to this exact revision; if anything changes, it must be made again.");
  }
  return lines.join("\n");
}
