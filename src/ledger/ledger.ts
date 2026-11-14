import { Id } from "../contracts/common.js";
import { JobBusyError, NotFoundError, UsageError } from "../core/errors.js";
import { integer, nullableText, text, transaction, type Db, type Row } from "./db.js";

export type JobState =
  | "pending"
  | "running"
  | "needs-setup"
  | "needs-input"
  | "failed"
  | "awaiting-review"
  | "approved"
  | "rejected"
  | "changes-requested";

export type StepState = "pending" | "running" | "succeeded" | "failed" | "needs-setup" | "needs-input";
export type FinishedStepState = Exclude<StepState, "pending" | "running">;

export interface StepDetail {
  code: string;
  message: string;
  remedy?: string;
  retryable?: boolean;
  /** Artifact holding the full evidence for a blocked or failed step, e.g. the capability report. */
  evidenceArtifactId?: string;
}

export interface JobRow {
  jobId: string;
  kind: string;
  title: string;
  input: unknown;
  state: JobState;
  createdAt: string;
  updatedAt: string;
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
}

export interface StepRow {
  jobId: string;
  name: string;
  state: StepState;
  inputHash: string | null;
  outputArtifactId: string | null;
  attempts: number;
  reusedFromJobId: string | null;
  detail: StepDetail | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface EventRow {
  seq: number;
  jobId: string;
  at: string;
  type: string;
  payload: unknown;
}

export type ReviewState = "pending" | "approved" | "rejected" | "changes-requested" | "superseded";

export interface ManifestItem {
  role: "input" | "deliverable";
  name: string;
  artifactId: string;
  kind: string;
  origin: string;
}

export interface ReviewManifest {
  jobId: string;
  kind: string;
  items: ManifestItem[];
  /** The input hash of every step, so a change to any step's inputs or implementation changes the revision. */
  steps: { name: string; inputHash: string }[];
}

export interface ReviewRow {
  reviewId: number;
  jobId: string;
  revision: string;
  manifest: ReviewManifest;
  state: ReviewState;
  requestedAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  note: string | null;
}

/** All durable state except artifact bytes: jobs, step attempts, leases, the audit trail and review decisions. */
export class Ledger {
  constructor(
    readonly db: Db,
    readonly now: () => Date,
  ) {}

  private stamp(): string {
    return this.now().toISOString();
  }

  // ---- jobs -------------------------------------------------------------------------------------------------

  createJob(input: { jobId: string; kind: string; title: string; input: unknown }): JobRow {
    if (!Id.safeParse(input.jobId).success) {
      throw new UsageError(`Invalid job id "${input.jobId}": use 1-64 characters of a-z, 0-9, '.', '_' or '-'.`);
    }
    return transaction(this.db, () => {
      if (this.findJob(input.jobId) !== undefined) throw new UsageError(`A job named "${input.jobId}" already exists.`);
      const at = this.stamp();
      this.db
        .prepare("INSERT INTO jobs (job_id, kind, title, input_json, state, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)")
        .run(input.jobId, input.kind, input.title, JSON.stringify(input.input), at, at);
      this.appendEvent(input.jobId, "job.created", { kind: input.kind, title: input.title });
      return this.requireJob(input.jobId);
    });
  }

  findJob(jobId: string): JobRow | undefined {
    const row = this.db.prepare("SELECT * FROM jobs WHERE job_id = ?").get(jobId);
    return row === undefined ? undefined : toJob(row);
  }

  requireJob(jobId: string): JobRow {
    const job = this.findJob(jobId);
    if (job === undefined) throw new NotFoundError("Job", jobId);
    return job;
  }

  listJobs(): JobRow[] {
    return this.db.prepare("SELECT * FROM jobs ORDER BY created_at, job_id").all().map(toJob);
  }

  setJobState(jobId: string, state: JobState): void {
    this.db.prepare("UPDATE jobs SET state = ?, updated_at = ? WHERE job_id = ?").run(state, this.stamp(), jobId);
  }

  // ---- leases -----------------------------------------------------------------------------------------------

  /**
   * One worker per job. A lease that has expired belongs to a worker presumed dead and may be taken over; so may
   * one whose owner the caller can prove dead (`provenDead`), which saves waiting out the lease after a local crash.
   * Every attempt must use its own owner id: the same id is not allowed to re-acquire a live lease.
   */
  acquireLease(jobId: string, owner: string, ttlMs: number, provenDead?: (leaseOwner: string) => boolean): { reclaimedFrom: string | undefined } {
    return transaction(this.db, () => {
      const job = this.requireJob(jobId);
      const at = this.stamp();
      const previous = job.leaseOwner;
      const stillValid = job.leaseExpiresAt !== null && job.leaseExpiresAt > at;
      if (previous !== null && stillValid && provenDead?.(previous) !== true) {
        throw new JobBusyError(jobId, previous, job.leaseExpiresAt as string);
      }
      this.db.prepare("UPDATE jobs SET lease_owner = ?, lease_expires_at = ? WHERE job_id = ?").run(owner, this.expiry(ttlMs), jobId);
      return { reclaimedFrom: previous ?? undefined };
    });
  }

  renewLease(jobId: string, owner: string, ttlMs: number): boolean {
    const result = this.db.prepare("UPDATE jobs SET lease_expires_at = ? WHERE job_id = ? AND lease_owner = ?").run(this.expiry(ttlMs), jobId, owner);
    return Number(result.changes) > 0;
  }

  holdsLease(jobId: string, owner: string): boolean {
    const job = this.findJob(jobId);
    return job !== undefined && job.leaseOwner === owner && job.leaseExpiresAt !== null && job.leaseExpiresAt > this.stamp();
  }

  releaseLease(jobId: string, owner: string): void {
    this.db.prepare("UPDATE jobs SET lease_owner = NULL, lease_expires_at = NULL WHERE job_id = ? AND lease_owner = ?").run(jobId, owner);
  }

  private expiry(ttlMs: number): string {
    return new Date(this.now().getTime() + ttlMs).toISOString();
  }

  // ---- steps ------------------------------------------------------------------------------------------------

  findStep(jobId: string, name: string): StepRow | undefined {
    const row = this.db.prepare("SELECT * FROM steps WHERE job_id = ? AND name = ?").get(jobId, name);
    return row === undefined ? undefined : toStep(row);
  }

  listSteps(jobId: string): StepRow[] {
    return this.db.prepare("SELECT * FROM steps WHERE job_id = ? ORDER BY rowid").all(jobId).map(toStep);
  }

  /** Records an attempt before the work starts, so a crash leaves evidence that the attempt happened. */
  startStep(jobId: string, name: string, inputHash: string): void {
    this.db
      .prepare(
        `INSERT INTO steps (job_id, name, state, input_hash, attempts, started_at)
         VALUES (?, ?, 'running', ?, 1, ?)
         ON CONFLICT (job_id, name) DO UPDATE SET
           state = 'running', input_hash = excluded.input_hash, output_artifact_id = NULL, reused_from_job_id = NULL,
           detail_json = NULL, attempts = steps.attempts + 1, started_at = excluded.started_at, finished_at = NULL`,
      )
      .run(jobId, name, inputHash, this.stamp());
  }

  finishStep(jobId: string, name: string, result: { state: FinishedStepState; outputArtifactId?: string; detail?: StepDetail }): void {
    this.db
      .prepare("UPDATE steps SET state = ?, output_artifact_id = ?, detail_json = ?, finished_at = ? WHERE job_id = ? AND name = ?")
      .run(result.state, result.outputArtifactId ?? null, result.detail === undefined ? null : JSON.stringify(result.detail), this.stamp(), jobId, name);
  }

  /** Reuse keeps the source's timestamps so a cached result cannot stay "fresh" by being reused repeatedly. */
  recordReuse(jobId: string, name: string, source: StepRow, inputHash: string): void {
    this.db
      .prepare(
        `INSERT INTO steps (job_id, name, state, input_hash, output_artifact_id, attempts, reused_from_job_id, started_at, finished_at)
         VALUES (?, ?, 'succeeded', ?, ?, 0, ?, ?, ?)
         ON CONFLICT (job_id, name) DO UPDATE SET
           state = 'succeeded', input_hash = excluded.input_hash, output_artifact_id = excluded.output_artifact_id, attempts = 0,
           reused_from_job_id = excluded.reused_from_job_id, detail_json = NULL, started_at = excluded.started_at, finished_at = excluded.finished_at`,
      )
      .run(jobId, name, inputHash, source.outputArtifactId, source.jobId, source.startedAt, source.finishedAt);
  }

  findReusableSteps(name: string, inputHash: string): StepRow[] {
    return this.db
      .prepare(
        `SELECT * FROM steps WHERE name = ? AND input_hash = ? AND state = 'succeeded' AND output_artifact_id IS NOT NULL
         ORDER BY finished_at DESC LIMIT 5`,
      )
      .all(name, inputHash)
      .map(toStep);
  }

  // ---- events -----------------------------------------------------------------------------------------------

  appendEvent(jobId: string, type: string, payload: unknown): void {
    this.db.prepare("INSERT INTO events (job_id, at, type, payload_json) VALUES (?, ?, ?, ?)").run(jobId, this.stamp(), type, JSON.stringify(payload ?? {}));
  }

  listEvents(jobId: string, limit = 200): EventRow[] {
    return this.db
      .prepare("SELECT * FROM (SELECT * FROM events WHERE job_id = ? ORDER BY seq DESC LIMIT ?) ORDER BY seq")
      .all(jobId, limit)
      .map(
        (row): EventRow => ({
          seq: integer(row.seq, "seq"),
          jobId: text(row.job_id, "job_id"),
          at: text(row.at, "at"),
          type: text(row.type, "type"),
          payload: JSON.parse(text(row.payload_json, "payload_json")) as unknown,
        }),
      );
  }

  // ---- reviews ----------------------------------------------------------------------------------------------

  insertReview(jobId: string, revision: string, manifest: ReviewManifest): ReviewRow {
    const result = this.db
      .prepare("INSERT INTO reviews (job_id, revision, manifest_json, state, requested_at) VALUES (?, ?, ?, 'pending', ?)")
      .run(jobId, revision, JSON.stringify(manifest), this.stamp());
    return this.requireReview(Number(result.lastInsertRowid));
  }

  requireReview(reviewId: number): ReviewRow {
    const row = this.db.prepare("SELECT * FROM reviews WHERE review_id = ?").get(reviewId);
    if (row === undefined) throw new NotFoundError("Review", String(reviewId));
    return toReview(row);
  }

  latestReview(jobId: string): ReviewRow | undefined {
    const row = this.db.prepare("SELECT * FROM reviews WHERE job_id = ? ORDER BY review_id DESC LIMIT 1").get(jobId);
    return row === undefined ? undefined : toReview(row);
  }

  listReviews(jobId: string): ReviewRow[] {
    return this.db.prepare("SELECT * FROM reviews WHERE job_id = ? ORDER BY review_id").all(jobId).map(toReview);
  }

  setReviewState(reviewId: number, state: ReviewState, decision?: { decidedBy: string; note: string | undefined }): void {
    this.db
      .prepare("UPDATE reviews SET state = ?, decided_at = ?, decided_by = ?, note = ? WHERE review_id = ?")
      .run(state, decision === undefined ? null : this.stamp(), decision?.decidedBy ?? null, decision?.note ?? null, reviewId);
  }
}

function toJob(row: Row): JobRow {
  return {
    jobId: text(row.job_id, "job_id"),
    kind: text(row.kind, "kind"),
    title: text(row.title, "title"),
    input: JSON.parse(text(row.input_json, "input_json")) as unknown,
    state: text(row.state, "state") as JobState,
    createdAt: text(row.created_at, "created_at"),
    updatedAt: text(row.updated_at, "updated_at"),
    leaseOwner: nullableText(row.lease_owner),
    leaseExpiresAt: nullableText(row.lease_expires_at),
  };
}

function toStep(row: Row): StepRow {
  const detail = nullableText(row.detail_json);
  return {
    jobId: text(row.job_id, "job_id"),
    name: text(row.name, "name"),
    state: text(row.state, "state") as StepState,
    inputHash: nullableText(row.input_hash),
    outputArtifactId: nullableText(row.output_artifact_id),
    attempts: integer(row.attempts, "attempts"),
    reusedFromJobId: nullableText(row.reused_from_job_id),
    detail: detail === null ? null : (JSON.parse(detail) as StepDetail),
    startedAt: nullableText(row.started_at),
    finishedAt: nullableText(row.finished_at),
  };
}

function toReview(row: Row): ReviewRow {
  return {
    reviewId: integer(row.review_id, "review_id"),
    jobId: text(row.job_id, "job_id"),
    revision: text(row.revision, "revision"),
    manifest: JSON.parse(text(row.manifest_json, "manifest_json")) as ReviewManifest,
    state: text(row.state, "state") as ReviewState,
    requestedAt: text(row.requested_at, "requested_at"),
    decidedAt: nullableText(row.decided_at),
    decidedBy: nullableText(row.decided_by),
    note: nullableText(row.note),
  };
}
