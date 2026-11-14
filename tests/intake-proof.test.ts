import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CapabilityReportSchema } from "../src/contracts/capability.js";
import { IntakeAssessmentSchema } from "../src/contracts/intake.js";
import { ContractValidationError, NeedsInputError, ReviewBlockedError, UsageError } from "../src/core/errors.js";
import { INTAKE_PROOF_KIND, createIntakeProofJob, intakeProofJob } from "../src/jobs/intake-proof.js";
import { decideReview, describeReview } from "../src/ledger/review.js";
import { runJob } from "../src/ledger/runner.js";
import type { Studio } from "../src/ledger/studio.js";
import {
  LiveClaimingCopilotRuntimeForGateTests,
  OfflineFakeCopilotRuntime,
  fakeClock,
  illustrativeBriefText,
  openTestStudio,
  ownerProvidedTestBrief,
  type OfflineFakeCopilotScript,
} from "./helpers.js";

function harness(options: { claimsLive?: boolean } = {}) {
  const studio = openTestStudio(fakeClock());
  const state: { script: OfflineFakeCopilotScript; runtimes: OfflineFakeCopilotRuntime[] } = { script: {}, runtimes: [] };
  const definition = intakeProofJob({
    authMode: "ambient",
    runtimeFactory: () => {
      const runtime = options.claimsLive === true ? new LiveClaimingCopilotRuntimeForGateTests(state.script) : new OfflineFakeCopilotRuntime(state.script);
      state.runtimes.push(runtime);
      return runtime;
    },
  });
  return { studio, state, definition };
}

const create = (studio: Studio, extra: { jobId?: string; invokeModels?: string[] } = {}) =>
  createIntakeProofJob(studio, { briefText: illustrativeBriefText(), allowIllustrative: true, jobId: extra.jobId ?? "proof-a", invokeModels: extra.invokeModels ?? [] });

describe("creating an intake-proof job", () => {
  it("rejects malformed input at the boundary and persists nothing", () => {
    const { studio } = harness();
    assert.throws(() => createIntakeProofJob(studio, { briefText: "{ nope" }), ContractValidationError);
    assert.throws(() => createIntakeProofJob(studio, { briefText: JSON.stringify({ ...JSON.parse(illustrativeBriefText()), surprise: 1 }) }), ContractValidationError);
    assert.equal(studio.ledger.listJobs().length, 0);
    assert.equal(studio.db.prepare("SELECT COUNT(*) AS n FROM artifacts").get()?.n, 0);
  });

  it("reports missing owner values as needing input rather than inventing them", () => {
    const { studio } = harness();
    assert.throws(
      () => createIntakeProofJob(studio, { briefText: JSON.stringify({ schemaVersion: "course-brief.v1", briefId: "x", provenance: "owner-provided" }) }),
      (error: unknown) => error instanceof NeedsInputError && /niche/.test(error.message) && /language/.test(error.message),
    );
    assert.equal(studio.ledger.listJobs().length, 0);
  });

  it("will not treat an illustrative sample as the owner's brief unless explicitly told it is a demonstration", () => {
    const { studio } = harness();
    assert.throws(() => createIntakeProofJob(studio, { briefText: illustrativeBriefText() }), (error: unknown) => error instanceof NeedsInputError && /illustrative sample/.test(error.message));
    assert.equal(studio.ledger.listJobs().length, 0);

    const job = create(studio);
    assert.equal(job.kind, INTAKE_PROOF_KIND);
    assert.equal(studio.artifacts.require((job.input as { briefArtifactId: string }).briefArtifactId).origin, "illustrative-sample");
  });

  it("stores an owner-provided brief with owner-provided origin", () => {
    const { studio } = harness();
    const job = createIntakeProofJob(studio, { briefText: JSON.stringify(ownerProvidedTestBrief()), jobId: "proof-owner" });
    assert.equal(studio.artifacts.require((job.input as { briefArtifactId: string }).briefArtifactId).origin, "owner-provided");
  });

  it("validates the job id before storing anything, and never leaves a brief behind without a job", () => {
    const { studio } = harness();
    assert.throws(() => create(studio, { jobId: "Not A Valid Id!" }), UsageError);
    assert.equal(studio.db.prepare("SELECT COUNT(*) AS n FROM artifacts").get()?.n, 0);

    create(studio);
    const before = studio.db.prepare("SELECT COUNT(*) AS n FROM artifacts").get()?.n;
    assert.throws(() => create(studio), UsageError, "a duplicate job id is refused");
    assert.equal(studio.db.prepare("SELECT COUNT(*) AS n FROM artifacts").get()?.n, before);
    assert.equal(studio.ledger.listJobs().length, 1);
  });
});

describe("running an intake-proof job", () => {
  it("stops at missing authentication with the evidence attached, then resumes only the blocked step", async () => {
    const { studio, state, definition } = harness();
    create(studio);
    state.script = { auth: { isAuthenticated: false } };

    const blocked = await runJob(studio, definition, "proof-a");
    assert.equal(blocked.state, "needs-setup");
    assert.deepEqual(blocked.steps.map((step) => `${step.name}:${step.state}:${step.disposition}`), ["intake:succeeded:executed", "probe-copilot:needs-setup:blocked"]);
    const detail = blocked.steps[1]?.detail;
    assert.equal(detail?.code, "not-authenticated");
    assert.match(detail?.remedy ?? "", /COPILOT_GITHUB_TOKEN/);
    const evidence = CapabilityReportSchema.parse(studio.artifacts.readJson(detail?.evidenceArtifactId ?? ""));
    assert.equal(evidence.status, "needs-setup");
    assert.equal(blocked.review, undefined, "nothing is offered for review while a step is blocked");

    state.script = { models: [], auth: { isAuthenticated: true } };
    const stillBlocked = await runJob(studio, definition, "proof-a");
    assert.equal(stillBlocked.state, "needs-setup");
    assert.equal(stillBlocked.steps[0]?.disposition, "already-complete");
    assert.equal(stillBlocked.steps[1]?.detail?.code, "no-models");

    state.script = {};
    const resumed = await runJob(studio, definition, "proof-a");
    assert.equal(resumed.state, "awaiting-review");
    assert.deepEqual(resumed.steps.map((step) => `${step.name}:${step.disposition}`), ["intake:already-complete", "probe-copilot:executed"]);
    assert.equal(resumed.steps[1]?.attempts, 3);
    assert.equal(state.runtimes.length, 3, "only the probe step touched the runtime");
  });

  it("never lets a report from an offline test double be approved, and says so in the review", async () => {
    const { studio, definition } = harness();
    create(studio);
    const summary = await runJob(studio, definition, "proof-a");
    assert.equal(summary.state, "awaiting-review");

    const view = describeReview(studio, definition, "proof-a");
    assert.deepEqual(view.review?.manifest.items.map((item) => `${item.role}/${item.name}:${item.origin}`), [
      "deliverable/capability-report:fixture",
      "deliverable/intake-assessment:illustrative-sample",
      "input/course-brief:illustrative-sample",
    ]);
    assert.equal(view.blockers.length, 1);
    assert.match(view.blockers[0] ?? "", /capability-report.*offline test fixture/);

    const revision = summary.review?.revision ?? "";
    assert.throws(() => decideReview(studio, definition, { jobId: "proof-a", revision, decision: "approve", reviewer: "owner" }), ReviewBlockedError);
    assert.equal(decideReview(studio, definition, { jobId: "proof-a", revision, decision: "reject", reviewer: "owner", note: "offline double" }).state, "rejected");
  });

  it("offers a reviewable package for a live-sourced report, carries the illustrative warning, and holds for the owner", async () => {
    const { studio, definition } = harness({ claimsLive: true });
    create(studio);
    const summary = await runJob(studio, definition, "proof-a");
    assert.equal(summary.state, "awaiting-review");

    const view = describeReview(studio, definition, "proof-a");
    assert.deepEqual(view.review?.manifest.items.map((item) => `${item.role}/${item.name}:${item.origin}`), [
      "deliverable/capability-report:derived",
      "deliverable/intake-assessment:illustrative-sample",
      "input/course-brief:illustrative-sample",
    ]);
    assert.equal(view.blockers.length, 0);
    assert.equal(view.warnings.length, 2);

    const assessment = IntakeAssessmentSchema.parse(studio.artifacts.readJson(summary.steps[0]?.outputArtifactId ?? ""));
    assert.deepEqual(assessment.outstanding.map((input) => input.id), ["owner-brief", "reference-videos", "social-samples-instagram", "social-samples-facebook"]);

    const approved = decideReview(studio, definition, { jobId: "proof-a", revision: summary.review?.revision ?? "", decision: "approve", reviewer: "owner" });
    assert.equal(approved.state, "approved");
  });

  it("shares the intake assessment between identical jobs but makes every job observe Copilot for itself", async () => {
    const { studio, state, definition } = harness();
    create(studio);
    create(studio, { jobId: "proof-b" });
    await runJob(studio, definition, "proof-a");
    const second = await runJob(studio, definition, "proof-b");
    assert.deepEqual(second.steps.map((step) => step.disposition), ["reused", "executed"]);
    assert.equal(state.runtimes.length, 2, "a capability snapshot from another job, account or moment is never borrowed");
  });

  it("treats a probe that invokes a model as an external effect that is not repeated after a crash", async () => {
    const { studio, state, definition } = harness();
    create(studio, { invokeModels: ["offline-model-a"] });
    await runJob(studio, definition, "proof-a");
    assert.equal(state.runtimes[0]?.completed.length, 1);

    studio.db.prepare("UPDATE steps SET state = 'running' WHERE job_id = 'proof-a' AND name = 'probe-copilot'").run();
    studio.db.prepare("UPDATE jobs SET lease_owner = 'dead-worker', lease_expires_at = '2025-12-31T00:00:00.000Z' WHERE job_id = 'proof-a'").run();
    const held = await runJob(studio, definition, "proof-a");
    assert.equal(held.state, "needs-input");
    assert.equal(held.steps[1]?.detail?.code, "needs-reconciliation");
    assert.match(held.steps[1]?.detail?.remedy ?? "", /--allow-repeat probe-copilot/);
    assert.equal(state.runtimes.length, 1, "the model must not be invoked again automatically");
  });

  it("holds for reconciliation when an invocation fails in a way that may have had an effect, but not when it was refused up front", async () => {
    const uncertain = harness();
    create(uncertain.studio, { invokeModels: ["offline-model-a"] });
    uncertain.state.script = { completions: { "offline-model-a": { kind: "timeout", message: "timed out waiting for the reply", retryable: true } } };
    const timedOut = await runJob(uncertain.studio, uncertain.definition, "proof-a");
    assert.equal(timedOut.state, "needs-input");
    assert.equal(timedOut.steps[1]?.detail?.code, "needs-reconciliation");

    const refused = harness();
    create(refused.studio, { invokeModels: ["offline-model-a"] });
    refused.state.script = { completions: { "offline-model-a": { kind: "entitlement", message: "policy blocks this model", retryable: false } } };
    const denied = await runJob(refused.studio, refused.definition, "proof-a");
    assert.equal(denied.state, "needs-setup", "a refusal before any effect is simply a setup problem");
    assert.equal(denied.steps[1]?.detail?.code, "not-entitled");
  });
});
