import { hashJson } from "../core/canonical.js";
import { ArtifactIntegrityError, EXIT, ReviewBlockedError, ReviewRequiredError, StaleRevisionError, StudioError, UsageError } from "../core/errors.js";
import { transaction } from "./db.js";
import type { JobDefinition } from "./job-types.js";
import type { JobRow, JobState, ManifestItem, ReviewManifest, ReviewRow, ReviewState } from "./ledger.js";
import { resolveStepInputs, validateDefinition } from "./step-inputs.js";
import type { Studio } from "./studio.js";

export type ReviewDecision = "approve" | "reject" | "request-changes";

const MIN_REVISION_PREFIX = 12;

/**
 * What the owner is being asked to approve: the job's input artifacts and its deliverable step outputs, each pinned
 * by content hash, plus every step's input hash. It throws unless every step has succeeded AND is current, meaning
 * its recorded inputs equal what the job definition computes now, so results made by older logic or other inputs
 * can never be presented as the thing under review.
 */
export function buildManifest(studio: Studio, definition: JobDefinition, job: JobRow): ReviewManifest {
  validateDefinition(definition);
  const items: ManifestItem[] = [];
  const steps: ReviewManifest["steps"] = [];
  const outputs = new Map<string, string>();

  for (const input of definition.inputArtifacts(job)) {
    const record = studio.artifacts.require(input.artifactId);
    items.push({ role: "input", name: input.name, artifactId: record.artifactId, kind: record.kind, origin: record.origin });
  }
  for (const step of definition.steps) {
    const row = studio.ledger.findStep(job.jobId, step.name);
    if (row === undefined || row.state !== "succeeded" || row.outputArtifactId === null || row.inputHash === null) {
      throw new ReviewRequiredError(`Step "${step.name}" has not succeeded, so there is nothing final to review yet.`);
    }
    const { inputHash } = resolveStepInputs(definition, step, job, outputs);
    if (row.inputHash !== inputHash) {
      throw new ReviewRequiredError(`Step "${step.name}" is not current: its recorded result came from different inputs or an older implementation. Run the job again.`);
    }
    outputs.set(step.name, row.outputArtifactId);
    steps.push({ name: step.name, inputHash });
    if (step.deliverableAs !== undefined) {
      const record = studio.artifacts.require(row.outputArtifactId);
      items.push({ role: "deliverable", name: step.deliverableAs, artifactId: record.artifactId, kind: record.kind, origin: record.origin });
    }
  }
  items.sort((a, b) => `${a.role}/${a.name}`.localeCompare(`${b.role}/${b.name}`));
  return { jobId: job.jobId, kind: job.kind, items, steps };
}

/** The revision is a hash over what is being approved, so a change to any artifact or step input yields a new one. */
export function revisionOf(manifest: ReviewManifest): string {
  return hashJson({
    jobId: manifest.jobId,
    kind: manifest.kind,
    items: manifest.items.map(({ role, name, artifactId }) => ({ role, name, artifactId })),
    steps: manifest.steps,
  });
}

export function analyseManifest(manifest: ReviewManifest): { blockers: string[]; warnings: string[] } {
  const blockers: string[] = [];
  const warnings: string[] = [];
  for (const item of manifest.items) {
    const label = `${item.role} "${item.name}" (${item.artifactId.slice(0, 12)})`;
    if (item.origin === "fixture") {
      blockers.push(`${label} is an offline test fixture; fixture output can never be approved as a real result.`);
    } else if (item.origin === "illustrative-sample") {
      warnings.push(`${label} is, or derives from, an illustrative sample rather than an owner decision.`);
    }
  }
  return { blockers, warnings };
}

const stateForReview = (state: ReviewState): JobState => (state === "pending" || state === "superseded" ? "awaiting-review" : state);

/**
 * Called when every step has succeeded. Keeps the existing review if it is for exactly this revision; otherwise
 * supersedes an open one and asks for a fresh decision. An earlier approval never carries over to a new revision.
 */
export function syncReview(studio: Studio, definition: JobDefinition, jobId: string): { review: ReviewRow; opened: boolean } {
  return transaction(studio.db, () => {
    const { ledger } = studio;
    const job = ledger.requireJob(jobId);
    const manifest = buildManifest(studio, definition, job);
    const revision = revisionOf(manifest);
    const latest = ledger.latestReview(jobId);

    if (latest !== undefined && latest.revision === revision && latest.state !== "superseded") {
      ledger.setJobState(jobId, stateForReview(latest.state));
      return { review: latest, opened: false };
    }
    if (latest?.state === "pending") {
      ledger.setReviewState(latest.reviewId, "superseded");
      ledger.appendEvent(jobId, "review.superseded", { revision: latest.revision, by: revision });
    }
    const review = ledger.insertReview(jobId, revision, manifest);
    const { blockers, warnings } = analyseManifest(manifest);
    ledger.appendEvent(jobId, "review.requested", {
      revision,
      blockers,
      warnings,
      ...(latest === undefined ? {} : { previous: { revision: latest.revision, state: latest.state } }),
    });
    ledger.setJobState(jobId, "awaiting-review");
    return { review, opened: true };
  });
}

export interface ReviewView {
  jobId: string;
  jobState: JobState;
  review: ReviewRow | undefined;
  blockers: string[];
  warnings: string[];
  /** False when the job's current results no longer match the revision under review. */
  current: boolean;
}

export function describeReview(studio: Studio, definition: JobDefinition, jobId: string): ReviewView {
  const job = studio.ledger.requireJob(jobId);
  const review = studio.ledger.latestReview(jobId);
  if (review === undefined) return { jobId, jobState: job.state, review, blockers: [], warnings: [], current: false };
  let current = false;
  try {
    current = revisionOf(buildManifest(studio, definition, job)) === review.revision;
  } catch {
    current = false;
  }
  return { jobId, jobState: job.state, review, ...analyseManifest(review.manifest), current };
}

export interface DecideReviewInput {
  jobId: string;
  /** The revision the reviewer actually looked at (full hash, or an unambiguous prefix of at least 12 characters). */
  revision: string;
  decision: ReviewDecision;
  reviewer: string;
  note?: string | undefined;
}

const matches = (full: string, supplied: string): boolean => supplied.length >= MIN_REVISION_PREFIX && full.startsWith(supplied.toLowerCase());
const short = (revision: string): string => revision.slice(0, MIN_REVISION_PREFIX);

/**
 * Records the owner's decision on the pending review. The decision is bound to the revision the reviewer saw and is
 * refused unless the job is idle, finished and current: not mid-run, not blocked on a step, not built from stale
 * results, with every artifact still verifying and no fixture content. It must be called outside any transaction,
 * because a refusal that supersedes a review has to be committed rather than rolled back with a caller's transaction.
 */
export function decideReview(studio: Studio, definition: JobDefinition, input: DecideReviewInput): ReviewRow {
  if (studio.db.isTransaction) {
    throw new Error("decideReview must not run inside a transaction: a refusal that supersedes a review would be rolled back with it.");
  }
  const reviewer = input.reviewer.trim();
  if (reviewer === "") throw new UsageError("A reviewer name is required.");
  const note = input.note?.trim();
  if (input.decision !== "approve" && (note === undefined || note === "")) {
    throw new UsageError(`A note explaining why is required to ${input.decision === "reject" ? "reject" : "request changes"}.`);
  }

  const outcome = transaction(studio.db, (): { review: ReviewRow } | { drifted: string } => {
    const { ledger, artifacts } = studio;
    const job = ledger.requireJob(input.jobId);
    const latest = ledger.latestReview(input.jobId);
    if (latest === undefined) throw new ReviewRequiredError("No review has been opened for this job: run it to completion first.");

    if (latest.state !== "pending") {
      if (matches(latest.revision, input.revision)) {
        throw new StudioError("already-decided", `Revision ${short(latest.revision)} was already ${latest.state} by ${latest.decidedBy ?? "someone"}.`, {
          exitCode: EXIT.refused,
        });
      }
      throw new StaleRevisionError(
        `Revision ${short(input.revision)} is not the current one. The latest review is for ${short(latest.revision)} (${latest.state}).`,
        { expected: latest.revision, supplied: input.revision },
      );
    }
    if (!matches(latest.revision, input.revision)) {
      throw new StaleRevisionError(
        `You reviewed ${short(input.revision)}, but the pending review is for ${short(latest.revision)}. Re-read it with "review show" before deciding.`,
        { expected: latest.revision, supplied: input.revision },
      );
    }
    if (job.state !== "awaiting-review") {
      throw new ReviewRequiredError(`Job ${input.jobId} is ${job.state}, not awaiting review. A decision can only be taken on a finished, idle job.`);
    }

    let manifest: ReviewManifest;
    try {
      manifest = buildManifest(studio, definition, job);
    } catch (error) {
      throw error instanceof ReviewRequiredError ? error : new ReviewRequiredError(`The job cannot be reviewed: ${String(error)}`);
    }
    const currentRevision = revisionOf(manifest);
    if (currentRevision !== latest.revision) {
      // Persisted before the error is raised, so the supersession survives the refusal.
      ledger.setReviewState(latest.reviewId, "superseded");
      ledger.appendEvent(input.jobId, "review.superseded", { revision: latest.revision, by: currentRevision, reason: "deliverable changed under review" });
      return { drifted: currentRevision };
    }
    for (const item of manifest.items) {
      try {
        artifacts.verify(item.artifactId);
      } catch (error) {
        throw error instanceof ArtifactIntegrityError ? error : new ArtifactIntegrityError(`Could not verify ${item.name}: ${String(error)}`);
      }
    }

    const { blockers, warnings } = analyseManifest(manifest);
    if (input.decision === "approve" && blockers.length > 0) {
      throw new ReviewBlockedError("This revision cannot be approved.", blockers);
    }

    const state: ReviewState = input.decision === "approve" ? "approved" : input.decision === "reject" ? "rejected" : "changes-requested";
    ledger.setReviewState(latest.reviewId, state, { decidedBy: reviewer, note });
    ledger.setJobState(input.jobId, stateForReview(state));
    ledger.appendEvent(input.jobId, `review.${state}`, { revision: latest.revision, reviewer, note: note ?? null, warnings });
    return { review: ledger.requireReview(latest.reviewId) };
  });

  if ("drifted" in outcome) {
    throw new StaleRevisionError("The job's results changed after this review was opened, so the review was superseded. Run the job to open a new one.", {
      expected: outcome.drifted,
      supplied: input.revision,
    });
  }
  return outcome.review;
}

/**
 * The gate anything downstream must pass before treating a job's output as released: the job is approved, the latest
 * review is an approval of exactly the revision the job has now, every step is current, and every artifact still
 * verifies. Returns the approval.
 */
export function assertApproved(studio: Studio, definition: JobDefinition, jobId: string): ReviewRow {
  const job = studio.ledger.requireJob(jobId);
  const latest = studio.ledger.latestReview(jobId);
  if (job.state !== "approved" || latest === undefined || latest.state !== "approved") {
    throw new ReviewRequiredError(`Job ${jobId} is ${job.state}; final owner approval is required first.`);
  }
  let manifest: ReviewManifest;
  try {
    manifest = buildManifest(studio, definition, job);
  } catch (error) {
    throw new ReviewRequiredError(`Job ${jobId} no longer has a complete, current deliverable: ${error instanceof Error ? error.message : String(error)}`);
  }
  const current = revisionOf(manifest);
  if (current !== latest.revision) {
    throw new ReviewRequiredError(`The approved revision ${short(latest.revision)} is no longer current (now ${short(current)}); a new approval is required.`);
  }
  for (const item of manifest.items) studio.artifacts.verify(item.artifactId);
  const { blockers } = analyseManifest(manifest);
  if (blockers.length > 0) throw new ReviewBlockedError("Approved content is no longer releasable.", blockers);
  return latest;
}
