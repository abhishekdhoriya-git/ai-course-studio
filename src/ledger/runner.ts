import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { combineOrigins } from "../contracts/asset.js";
import { StudioError, UsageError } from "../core/errors.js";
import { errorMessage } from "../core/redact.js";
import { transaction } from "./db.js";
import { effectsOf, type JobDefinition, type StepArtifact, type StepDefinition, type StepOutcome } from "./job-types.js";
import type { JobRow, JobState, StepDetail, StepRow, StepState } from "./ledger.js";
import { syncReview } from "./review.js";
import { resolveStepInputs, validateDefinition } from "./step-inputs.js";
import type { Studio } from "./studio.js";

export interface RunOptions {
  leaseTtlMs?: number;
  /** Steps to re-run even if a valid result exists. */
  refresh?: readonly string[];
  /** Steps with external effects whose earlier attempt the operator has checked and agrees may be repeated. */
  allowRepeat?: readonly string[];
}

export type StepDisposition = "executed" | "reused" | "already-complete" | "blocked" | "failed" | "not-reached";

export interface StepReport {
  name: string;
  state: StepState;
  disposition: StepDisposition;
  attempts: number;
  outputArtifactId?: string;
  reusedFromJobId?: string;
  detail?: StepDetail;
}

export interface RunSummary {
  jobId: string;
  state: JobState;
  steps: StepReport[];
  review?: { revision: string; state: string; opened: boolean };
  reclaimedLeaseFrom?: string;
}

/** Runs `work` atomically, and only while this worker still holds the job's lease. */
type Fence = <T>(work: () => T) => T;

const DEFAULT_LEASE_TTL_MS = 120_000;

/** A fresh identity for every run attempt, so one attempt can never be mistaken for another. */
export const defaultOwner = (): string => `${hostname()}:${process.pid}:${randomBytes(3).toString("hex")}`;

/**
 * True only when the lease owner is provably gone: it ran on this host and no process with its pid exists.
 * Anything uncertain (another host, a malformed owner, a pid that may have been reused) is "not proven",
 * and the lease then simply has to expire.
 */
export function ownerIsProvenDead(owner: string): boolean {
  const [host, pidText] = owner.split(":");
  const pid = Number(pidText);
  if (host !== hostname() || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/**
 * Advances one job as far as it can honestly go. Safe to call again after any interruption or fix:
 * steps that already hold a valid result are skipped, results other jobs produced for identical inputs are
 * reused where a step allows it, and the first step that needs the owner or the environment stops the run.
 */
export async function runJob(studio: Studio, definition: JobDefinition, jobId: string, options: RunOptions = {}): Promise<RunSummary> {
  validateDefinition(definition);
  const { ledger } = studio;
  const job = ledger.requireJob(jobId);
  if (job.kind !== definition.kind) throw new UsageError(`Job ${jobId} is a "${job.kind}" job, not "${definition.kind}".`);

  const known = new Set(definition.steps.map((step) => step.name));
  for (const name of [...(options.refresh ?? []), ...(options.allowRepeat ?? [])]) {
    if (!known.has(name)) throw new UsageError(`Unknown step "${name}" for ${definition.kind} jobs (steps: ${[...known].join(", ")}).`);
  }

  const owner = defaultOwner();
  const ttlMs = options.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS;
  const { reclaimedFrom } = ledger.acquireLease(jobId, owner, ttlMs, ownerIsProvenDead);
  if (reclaimedFrom !== undefined) ledger.appendEvent(jobId, "lease.reclaimed", { from: reclaimedFrom, by: owner });
  const heartbeat = setInterval(() => {
    try {
      ledger.renewLease(jobId, owner, ttlMs);
    } catch {
      // A missed renewal is caught by the fence on the next write; it must not crash the process from a timer.
    }
  }, Math.max(1_000, Math.floor(ttlMs / 3)));
  heartbeat.unref();

  const fence: Fence = (work) =>
    transaction(studio.db, () => {
      if (!ledger.holdsLease(jobId, owner)) {
        throw new StudioError("lease-lost", `The lease on job ${jobId} was lost, so this worker may no longer change it.`);
      }
      return work();
    });

  try {
    const summary = await execute(studio, definition, job, options, fence);
    return reclaimedFrom === undefined ? summary : { ...summary, reclaimedLeaseFrom: reclaimedFrom };
  } catch (error) {
    try {
      // Only the current lease holder may mark the job failed: a worker that lost its lease must not touch its successor's job.
      fence(() => {
        ledger.setJobState(jobId, "failed");
        ledger.appendEvent(jobId, "job.crashed", { message: errorMessage(error) });
      });
    } catch {
      // Lease lost or the database is unavailable; the original error is the one worth reporting.
    }
    throw error;
  } finally {
    clearInterval(heartbeat);
    ledger.releaseLease(jobId, owner);
  }
}

async function execute(studio: Studio, definition: JobDefinition, job: JobRow, options: RunOptions, fence: Fence): Promise<RunSummary> {
  const { ledger } = studio;
  const refresh = new Set(options.refresh ?? []);
  const allowRepeat = new Set(options.allowRepeat ?? []);

  fence(() => {
    ledger.setJobState(job.jobId, "running");
    reconcileInterrupted(studio, definition, job, allowRepeat);
  });

  const outputs = new Map<string, string>();
  const reports: StepReport[] = [];
  let blockedState: JobState | undefined;

  for (const step of definition.steps) {
    if (blockedState !== undefined) {
      reports.push({ name: step.name, state: "pending", disposition: "not-reached", attempts: ledger.findStep(job.jobId, step.name)?.attempts ?? 0 });
      continue;
    }
    const report = await advanceStep(studio, definition, step, job, outputs, refresh, allowRepeat, fence);
    reports.push(report);
    if (report.state === "succeeded" && report.outputArtifactId !== undefined) {
      outputs.set(step.name, report.outputArtifactId);
    } else {
      blockedState = report.state === "needs-setup" ? "needs-setup" : report.state === "needs-input" ? "needs-input" : "failed";
    }
  }

  if (blockedState !== undefined) {
    const state = blockedState;
    fence(() => {
      ledger.setJobState(job.jobId, state);
      ledger.appendEvent(job.jobId, "job.stopped", { state });
    });
    return { jobId: job.jobId, state, steps: reports };
  }

  const { review, opened } = fence(() => syncReview(studio, definition, job.jobId));
  return {
    jobId: job.jobId,
    state: ledger.requireJob(job.jobId).state,
    steps: reports,
    review: { revision: review.revision, state: review.state, opened },
  };
}

/** Whatever is still "running" belongs to a worker whose lease has lapsed, so it is no longer running. */
function reconcileInterrupted(studio: Studio, definition: JobDefinition, job: JobRow, allowRepeat: ReadonlySet<string>): void {
  const { ledger } = studio;
  for (const row of ledger.listSteps(job.jobId)) {
    if (row.state !== "running") continue;
    const step = definition.steps.find((candidate) => candidate.name === row.name);
    // A step this build does not know cannot be shown to be side-effect free.
    const effects = step === undefined ? "external" : effectsOf(step, job);
    if (effects === "external" && !allowRepeat.has(row.name)) {
      ledger.finishStep(job.jobId, row.name, {
        state: "needs-input",
        detail: {
          code: "needs-reconciliation",
          message: `Attempt ${row.attempts} of "${row.name}" was interrupted and may have had effects outside this machine.`,
          remedy: `Check the provider side, then re-run with --allow-repeat ${row.name}.`,
        },
      });
      ledger.appendEvent(job.jobId, "step.needs-reconciliation", { step: row.name, attempt: row.attempts });
    } else {
      ledger.finishStep(job.jobId, row.name, {
        state: "failed",
        detail: { code: "interrupted", message: `Attempt ${row.attempts} was interrupted before it finished.`, retryable: true },
      });
      ledger.appendEvent(job.jobId, "step.interrupted", { step: row.name, attempt: row.attempts });
    }
  }
}

async function advanceStep(
  studio: Studio,
  definition: JobDefinition,
  step: StepDefinition,
  job: JobRow,
  outputs: ReadonlyMap<string, string>,
  refresh: ReadonlySet<string>,
  allowRepeat: ReadonlySet<string>,
  fence: Fence,
): Promise<StepReport> {
  const { ledger, artifacts } = studio;
  const { inputHash, inputs, reads, jobInputIds } = resolveStepInputs(definition, step, job, outputs);
  const external = effectsOf(step, job) === "external";
  const existing = ledger.findStep(job.jobId, step.name);
  const forced = refresh.has(step.name);
  const repeatAllowed = allowRepeat.has(step.name);

  const holdForReconciliation = (message: string): StepReport => {
    fence(() => {
      ledger.finishStep(job.jobId, step.name, {
        state: "needs-input",
        detail: { code: "needs-reconciliation", message, remedy: `Check the provider side, then re-run with --allow-repeat ${step.name}.` },
      });
      ledger.appendEvent(job.jobId, "step.needs-reconciliation", { step: step.name });
    });
    return report(ledger.findStep(job.jobId, step.name) as StepRow, "blocked");
  };

  if (existing?.state === "needs-input" && existing.detail?.code === "needs-reconciliation" && !repeatAllowed) {
    return report(existing, "blocked");
  }
  if (existing?.detail?.code === "needs-reconciliation" && repeatAllowed) {
    fence(() => ledger.appendEvent(job.jobId, "step.reconciliation-accepted", { step: step.name }));
  }

  const usable = (artifactId: string | null): artifactId is string => {
    if (artifactId === null) return false;
    try {
      artifacts.verify(artifactId);
      return true;
    } catch (error) {
      ledger.appendEvent(job.jobId, "artifact.unusable", { step: step.name, artifactId, message: errorMessage(error) });
      return false;
    }
  };

  if (!forced && existing?.state === "succeeded" && existing.inputHash === inputHash) {
    if (usable(existing.outputArtifactId)) return report(existing, "already-complete");
    if (external && !repeatAllowed) {
      return holdForReconciliation(`The recorded result of "${step.name}" is missing or corrupt, and the step has external effects; repeating it may duplicate them.`);
    }
  }

  if (!forced && step.reuse === "shared") {
    for (const candidate of ledger.findReusableSteps(step.name, inputHash)) {
      if (!usable(candidate.outputArtifactId)) continue;
      fence(() => {
        ledger.recordReuse(job.jobId, step.name, candidate, inputHash);
        ledger.appendEvent(job.jobId, "step.reused", { step: step.name, from: candidate.jobId, artifactId: candidate.outputArtifactId });
      });
      return report(ledger.findStep(job.jobId, step.name) as StepRow, "reused");
    }
  }

  fence(() => {
    ledger.startStep(job.jobId, step.name, inputHash);
    ledger.appendEvent(job.jobId, "step.started", { step: step.name, attempt: (existing?.attempts ?? 0) + 1, forced });
  });
  const attempt = ledger.findStep(job.jobId, step.name)?.attempts ?? 1;

  let outcome: StepOutcome;
  try {
    outcome = await step.run({ job, artifacts, outputs: reads, now: studio.now }, inputs);
  } catch (error) {
    outcome = { status: "failed", code: "unexpected-error", message: errorMessage(error), retryable: false };
  }

  fence(() => persist(studio, step, job, outcome, attempt, [...reads.values(), ...jobInputIds], external));
  const row = ledger.findStep(job.jobId, step.name) as StepRow;
  return report(row, row.state === "succeeded" ? "executed" : row.state === "failed" ? "failed" : "blocked");
}

function persist(studio: Studio, step: StepDefinition, job: JobRow, outcome: StepOutcome, attempt: number, taintedBy: readonly string[], external: boolean): void {
  const { ledger, artifacts } = studio;
  const store = (spec: StepArtifact) => {
    // The origin is never just what the step says: it is at best as trustworthy as everything the step was allowed to read.
    const origin = combineOrigins(
      spec.origin,
      taintedBy.map((id) => artifacts.require(id).origin),
    );
    const base = {
      kind: spec.kind,
      origin,
      producedBy: { jobId: job.jobId, step: step.name },
      ...(spec.provider === undefined ? {} : { provider: spec.provider }),
      ...(spec.label === undefined ? {} : { label: spec.label }),
    };
    return spec.content.type === "json"
      ? artifacts.putJson({ ...base, value: spec.content.value })
      : artifacts.put({ ...base, bytes: spec.content.bytes, mediaType: spec.content.mediaType });
  };

  if (outcome.status === "succeeded") {
    const record = store(outcome.artifact);
    ledger.finishStep(job.jobId, step.name, { state: "succeeded", outputArtifactId: record.artifactId });
    ledger.appendEvent(job.jobId, "step.succeeded", { step: step.name, attempt, artifactId: record.artifactId, origin: record.origin });
    return;
  }

  const evidence = outcome.evidence === undefined ? undefined : store(outcome.evidence);
  const evidenceField = evidence === undefined ? {} : { evidenceArtifactId: evidence.artifactId };

  if (outcome.status === "failed" && external && outcome.effectUncertain !== false) {
    ledger.finishStep(job.jobId, step.name, {
      state: "needs-input",
      detail: {
        code: "needs-reconciliation",
        message: `"${step.name}" failed (${outcome.code}: ${outcome.message}) after it may have had effects outside this machine.`,
        remedy: `Check the provider side, then re-run with --allow-repeat ${step.name}.`,
        ...evidenceField,
      },
    });
    ledger.appendEvent(job.jobId, "step.needs-reconciliation", { step: step.name, attempt, code: outcome.code, message: outcome.message });
    return;
  }

  const detail: StepDetail = {
    code: outcome.code,
    message: outcome.message,
    ...(outcome.status === "failed" ? { retryable: outcome.retryable } : outcome.remedy === undefined ? {} : { remedy: outcome.remedy }),
    ...evidenceField,
  };
  ledger.finishStep(job.jobId, step.name, { state: outcome.status, detail });
  ledger.appendEvent(job.jobId, `step.${outcome.status}`, { step: step.name, attempt, code: outcome.code, message: outcome.message });
}

function report(row: StepRow, disposition: StepDisposition): StepReport {
  return {
    name: row.name,
    state: row.state,
    disposition,
    attempts: row.attempts,
    ...(row.outputArtifactId === null ? {} : { outputArtifactId: row.outputArtifactId }),
    ...(row.reusedFromJobId === null ? {} : { reusedFromJobId: row.reusedFromJobId }),
    ...(row.detail === null ? {} : { detail: row.detail }),
  };
}
