import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { ArtifactOrigin } from "../src/contracts/asset.js";
import {
  ArtifactConflictError,
  ArtifactIntegrityError,
  JobBusyError,
  ReviewBlockedError,
  ReviewRequiredError,
  StaleRevisionError,
  StudioError,
  UsageError,
} from "../src/core/errors.js";
import { transaction } from "../src/ledger/db.js";
import type { JobDefinition, StepDefinition } from "../src/ledger/job-types.js";
import { assertApproved, decideReview, describeReview } from "../src/ledger/review.js";
import { runJob, type RunSummary } from "../src/ledger/runner.js";
import { openStudio } from "../src/ledger/studio.js";
import { fakeClock, openTestStudio, tempDir } from "./helpers.js";

const KIND = "offline-test-job";

interface World {
  runs: { prepare: number; check: number; charge: number };
  checkBlocked: boolean;
  checkThrows: string | undefined;
  chargeThrows: string | undefined;
  prepareOrigin: ArtifactOrigin;
  withCharge: boolean;
  checkVersion: string;
}

const newWorld = (overrides: Partial<World> = {}): World => ({
  runs: { prepare: 0, check: 0, charge: 0 },
  checkBlocked: false,
  checkThrows: undefined,
  chargeThrows: undefined,
  prepareOrigin: "derived",
  withCharge: false,
  checkVersion: "1",
  ...overrides,
});

interface TestJobInput {
  seed: string;
  inputs: string[];
}

const jobInput = (job: { input: unknown }) => job.input as TestJobInput;

/**
 * Synthetic steps for exercising the runner and review gate offline. Every artifact they produce is test data.
 * prepare: shared, reads the job's inputs. check: a job-only observation of prepare's output that can be blocked.
 * charge: stands in for a step with external effects, reading check's output.
 */
function offlineTestJob(world: World): JobDefinition {
  const prepare: StepDefinition = {
    name: "prepare",
    implVersion: "1",
    effects: "none",
    reuse: "shared",
    reads: [],
    usesJobInputs: true,
    deliverableAs: "prepared",
    inputs: ({ job }) => ({ seed: jobInput(job).seed }),
    async run({ job }) {
      world.runs.prepare += 1;
      return { status: "succeeded", artifact: { kind: "document", content: { type: "json", value: { seed: jobInput(job).seed } }, origin: world.prepareOrigin } };
    },
  };
  const check: StepDefinition = {
    name: "check",
    implVersion: world.checkVersion,
    effects: "none",
    reuse: "job-only",
    reads: ["prepare"],
    usesJobInputs: false,
    deliverableAs: "checked",
    inputs: () => ({}),
    async run({ outputs }) {
      world.runs.check += 1;
      if (world.checkThrows !== undefined) throw new Error(world.checkThrows);
      if (world.checkBlocked) {
        return { status: "needs-setup", code: "tool-missing", message: "The offline check tool is not installed.", remedy: "Install the offline check tool." };
      }
      return {
        status: "succeeded",
        artifact: { kind: "document", content: { type: "json", value: { prepared: outputs.get("prepare") ?? null, observation: world.runs.check } }, origin: "derived" },
      };
    },
  };
  const charge: StepDefinition = {
    name: "charge",
    implVersion: "1",
    effects: "external",
    reuse: "shared",
    reads: ["check"],
    usesJobInputs: false,
    inputs: () => ({}),
    async run() {
      world.runs.charge += 1;
      if (world.chargeThrows !== undefined) throw new Error(world.chargeThrows);
      return { status: "succeeded", artifact: { kind: "document", content: { type: "json", value: { charged: world.runs.charge } }, origin: "derived" } };
    },
  };
  return {
    kind: KIND,
    inputArtifacts: (job) => jobInput(job).inputs.map((artifactId, index) => ({ name: `input-${index}`, artifactId })),
    steps: world.withCharge ? [prepare, check, charge] : [prepare, check],
  };
}

type TestStudio = ReturnType<typeof openTestStudio>;

function createJob(studio: TestStudio, jobId: string, seed = "seed", inputs: string[] = []): void {
  studio.ledger.createJob({ jobId, kind: KIND, title: jobId, input: { seed, inputs } satisfies TestJobInput });
}

const stepNames = (summary: RunSummary): string => summary.steps.map((step) => `${step.name}:${step.disposition}`).join(" ");

describe("artifact store and studio home", () => {
  it("stores content once by hash, verifies it on read and keeps the home out of git", () => {
    const studio = openTestStudio();
    const first = studio.artifacts.putJson({ kind: "document", value: { b: 1, a: 2 }, origin: "derived" });
    const again = studio.artifacts.putJson({ kind: "document", value: { a: 2, b: 1 }, origin: "derived" });
    assert.equal(first.artifactId, again.artifactId);
    assert.deepEqual(studio.artifacts.readJson(first.artifactId), { a: 2, b: 1 });
    assert.equal(readFileSync(path.join(studio.home, ".gitignore"), "utf8"), "*\n");
  });

  it("detects tampered and missing content instead of returning it", () => {
    const studio = openTestStudio();
    const tampered = studio.artifacts.putJson({ kind: "document", value: { v: 1 }, origin: "derived" });
    writeFileSync(studio.artifacts.pathFor(tampered.artifactId), '{"v":2}');
    assert.throws(() => studio.artifacts.readBytes(tampered.artifactId), (error: unknown) => error instanceof ArtifactIntegrityError && /corrupt/.test(error.message));

    const missing = studio.artifacts.putJson({ kind: "document", value: { v: 3 }, origin: "derived" });
    writeFileSync(studio.artifacts.pathFor(missing.artifactId), "");
    assert.throws(() => studio.artifacts.verify(missing.artifactId), ArtifactIntegrityError);
  });

  it("repairs a corrupt blob when the same bytes are registered again instead of vouching for it", () => {
    const studio = openTestStudio();
    const record = studio.artifacts.putJson({ kind: "document", value: { v: 1 }, origin: "derived" });
    writeFileSync(studio.artifacts.pathFor(record.artifactId), "garbage");
    assert.throws(() => studio.artifacts.verify(record.artifactId), ArtifactIntegrityError);
    studio.artifacts.putJson({ kind: "document", value: { v: 1 }, origin: "derived" });
    assert.deepEqual(studio.artifacts.readJson(record.artifactId), { v: 1 });
  });

  it("refuses to relabel the same bytes with a different origin", () => {
    const studio = openTestStudio();
    studio.artifacts.putJson({ kind: "document", value: { same: true }, origin: "fixture" });
    assert.throws(
      () => studio.artifacts.putJson({ kind: "document", value: { same: true }, origin: "provider-generated", provider: { name: "someone" } }),
      ArtifactConflictError,
    );
    assert.doesNotThrow(() => studio.artifacts.putJson({ kind: "document", value: { same: true }, origin: "fixture" }));
  });

  it("never rewrites an ignore file that is already there", () => {
    const home = tempDir();
    openStudio({ home }).close();
    writeFileSync(path.join(home, ".gitignore"), "# owner-edited\n*\n");
    openStudio({ home }).close();
    assert.equal(readFileSync(path.join(home, ".gitignore"), "utf8"), "# owner-edited\n*\n");
  });
});

describe("runner: resume and reuse", () => {
  it("stops at a blocked step, then resumes without redoing completed work", async () => {
    const studio = openTestStudio();
    const world = newWorld({ checkBlocked: true });
    const definition = offlineTestJob(world);
    createJob(studio, "job-a");

    const blocked = await runJob(studio, definition, "job-a");
    assert.equal(blocked.state, "needs-setup");
    assert.equal(stepNames(blocked), "prepare:executed check:blocked");
    assert.equal(blocked.steps[1]?.detail?.code, "tool-missing");
    assert.equal(blocked.steps[1]?.detail?.remedy, "Install the offline check tool.");
    assert.equal(blocked.review, undefined);

    world.checkBlocked = false;
    const resumed = await runJob(studio, definition, "job-a");
    assert.equal(resumed.state, "awaiting-review");
    assert.equal(stepNames(resumed), "prepare:already-complete check:executed");
    assert.deepEqual(world.runs, { prepare: 1, check: 2, charge: 0 });
    assert.equal(resumed.steps[1]?.attempts, 2);

    const idle = await runJob(studio, definition, "job-a");
    assert.equal(stepNames(idle), "prepare:already-complete check:already-complete");
    assert.deepEqual(world.runs, { prepare: 1, check: 2, charge: 0 });
  });

  it("does not run steps after a blocked one", async () => {
    const studio = openTestStudio();
    const world = newWorld({ checkBlocked: true, withCharge: true });
    createJob(studio, "job-a");
    const summary = await runJob(studio, offlineTestJob(world), "job-a");
    assert.equal(stepNames(summary), "prepare:executed check:blocked charge:not-reached");
    assert.equal(world.runs.charge, 0);
  });

  it("keeps ledger and artifacts across a restart", async () => {
    const home = tempDir();
    const world = newWorld();
    const first = openStudio({ home });
    createJob(first, "job-a");
    await runJob(first, offlineTestJob(world), "job-a");
    first.close();

    const second = openStudio({ home });
    try {
      assert.equal(second.ledger.requireJob("job-a").state, "awaiting-review");
      const row = second.ledger.findStep("job-a", "prepare");
      assert.ok(row?.outputArtifactId);
      assert.deepEqual(second.artifacts.readJson(row.outputArtifactId), { seed: "seed" });
      const summary = await runJob(second, offlineTestJob(world), "job-a");
      assert.equal(stepNames(summary), "prepare:already-complete check:already-complete");
      assert.deepEqual(world.runs, { prepare: 1, check: 1, charge: 0 });
    } finally {
      second.close();
    }
  });

  it("reuses a shared step's result across jobs, but never lets one job borrow another's live observation", async () => {
    const studio = openTestStudio();
    const world = newWorld();
    const definition = offlineTestJob(world);
    createJob(studio, "job-a");
    createJob(studio, "job-b");
    await runJob(studio, definition, "job-a");
    const second = await runJob(studio, definition, "job-b");
    assert.equal(stepNames(second), "prepare:reused check:executed");
    assert.equal(second.steps[0]?.reusedFromJobId, "job-a");
    assert.deepEqual(world.runs, { prepare: 1, check: 2, charge: 0 });
  });

  it("re-runs a refreshed step and everything whose inputs depend on it", async () => {
    const studio = openTestStudio();
    const world = newWorld({ withCharge: true });
    const definition = offlineTestJob(world);
    createJob(studio, "job-a");
    await runJob(studio, definition, "job-a");
    const refreshed = await runJob(studio, definition, "job-a", { refresh: ["check"] });
    assert.equal(stepNames(refreshed), "prepare:already-complete check:executed charge:executed");
    assert.deepEqual(world.runs, { prepare: 1, check: 2, charge: 2 });
  });

  it("rejects unknown step names before doing anything", async () => {
    const studio = openTestStudio();
    createJob(studio, "job-a");
    await assert.rejects(runJob(studio, offlineTestJob(newWorld()), "job-a", { refresh: ["nope"] }), UsageError);
    await assert.rejects(runJob(studio, offlineTestJob(newWorld()), "job-a", { allowRepeat: ["nope"] }), UsageError);
    assert.equal(studio.ledger.requireJob("job-a").state, "pending");
  });

  it("records an unexpected exception in a side-effect-free step as failed, redacts it, and retries on the next run", async () => {
    const studio = openTestStudio();
    const world = newWorld({ checkThrows: `provider rejected ghp_${"Q1w2".repeat(9)}` });
    const definition = offlineTestJob(world);
    createJob(studio, "job-a");
    const failed = await runJob(studio, definition, "job-a");
    assert.equal(failed.state, "failed");
    assert.equal(failed.steps[1]?.detail?.code, "unexpected-error");
    assert.ok(!JSON.stringify(failed).includes("ghp_"));

    world.checkThrows = undefined;
    const retried = await runJob(studio, definition, "job-a");
    assert.equal(retried.state, "awaiting-review");
    assert.equal(retried.steps[1]?.attempts, 2);
  });

  it("re-runs a side-effect-free step whose recorded result no longer verifies", async () => {
    const studio = openTestStudio();
    const world = newWorld();
    const definition = offlineTestJob(world);
    createJob(studio, "job-a");
    await runJob(studio, definition, "job-a");
    writeFileSync(studio.artifacts.pathFor(studio.ledger.findStep("job-a", "check")?.outputArtifactId ?? ""), "garbage");
    const summary = await runJob(studio, definition, "job-a");
    assert.equal(stepNames(summary), "prepare:already-complete check:executed");
    assert.equal(summary.state, "awaiting-review");
  });
});

describe("runner: declared dependencies", () => {
  it("shows a step only the outputs it declared", async () => {
    const studio = openTestStudio();
    const seen: number[] = [];
    const peeking: JobDefinition = {
      kind: KIND,
      inputArtifacts: () => [],
      steps: [
        { ...offlineTestJob(newWorld()).steps[0]!, usesJobInputs: false, inputs: () => ({}) },
        {
          name: "peek",
          implVersion: "1",
          effects: "none",
          reuse: "job-only",
          reads: [],
          usesJobInputs: false,
          inputs: ({ outputs }) => {
            seen.push(outputs.size);
            return {};
          },
          async run({ outputs }) {
            seen.push(outputs.size);
            return { status: "succeeded", artifact: { kind: "document", content: { type: "json", value: { saw: outputs.size } }, origin: "derived" } };
          },
        },
      ],
    };
    createJob(studio, "job-a");
    await runJob(studio, peeking, "job-a");
    assert.ok(seen.length >= 2, "the step's inputs() and run() were both observed");
    assert.ok(
      seen.every((size) => size === 0),
      "an upstream output that was not declared in `reads` is invisible, in inputs(), in run() and in the review's currency check",
    );
  });

  it("taints a step's output from what it was allowed to read, without the step having to say so", async () => {
    const studio = openTestStudio();
    createJob(studio, "job-a");
    await runJob(studio, offlineTestJob(newWorld({ prepareOrigin: "fixture" })), "job-a");
    const checked = studio.ledger.findStep("job-a", "check");
    assert.equal(studio.artifacts.require(checked?.outputArtifactId ?? "").origin, "fixture");
  });

  it("keys results by the job inputs a step uses, so a different input artifact is never reused for", async () => {
    const studio = openTestStudio();
    const world = newWorld();
    const definition = offlineTestJob(world);
    const one = studio.artifacts.putJson({ kind: "document", value: { which: 1 }, origin: "owner-provided" });
    const two = studio.artifacts.putJson({ kind: "document", value: { which: 2 }, origin: "owner-provided" });
    createJob(studio, "job-a", "same-seed", [one.artifactId]);
    createJob(studio, "job-b", "same-seed", [two.artifactId]);
    await runJob(studio, definition, "job-a");
    const second = await runJob(studio, definition, "job-b");
    assert.equal(second.steps[0]?.disposition, "executed");
    assert.equal(world.runs.prepare, 2);
  });
});

describe("runner: external effects", () => {
  it("does not repeat an external step after an uncertain failure until the operator allows it", async () => {
    const studio = openTestStudio();
    const world = newWorld({ withCharge: true, chargeThrows: `timed out talking to the provider with ghp_${"Q1w2".repeat(9)}` });
    const definition = offlineTestJob(world);
    createJob(studio, "job-a");

    const first = await runJob(studio, definition, "job-a");
    assert.equal(first.state, "needs-input");
    assert.equal(first.steps[2]?.detail?.code, "needs-reconciliation");
    assert.match(first.steps[2]?.detail?.remedy ?? "", /--allow-repeat charge/);
    assert.ok(!JSON.stringify(first).includes("ghp_"));
    assert.equal(world.runs.charge, 1);

    world.chargeThrows = undefined;
    const second = await runJob(studio, definition, "job-a");
    assert.equal(second.state, "needs-input");
    assert.equal(world.runs.charge, 1, "must not be repeated automatically");

    const allowed = await runJob(studio, definition, "job-a", { allowRepeat: ["charge"] });
    assert.equal(allowed.state, "awaiting-review");
    assert.equal(world.runs.charge, 2);
  });

  it("does not silently redo an external step whose recorded result went missing", async () => {
    const studio = openTestStudio();
    const world = newWorld({ withCharge: true });
    const definition = offlineTestJob(world);
    createJob(studio, "job-a");
    await runJob(studio, definition, "job-a");
    const recorded = studio.ledger.findStep("job-a", "charge")?.outputArtifactId ?? "";
    writeFileSync(studio.artifacts.pathFor(recorded), "garbage");

    const held = await runJob(studio, definition, "job-a");
    assert.equal(held.state, "needs-input");
    assert.equal(held.steps[2]?.detail?.code, "needs-reconciliation");
    assert.equal(world.runs.charge, 1);

    const repaired = await runJob(studio, definition, "job-a", { allowRepeat: ["charge"] });
    assert.equal(repaired.state, "awaiting-review");
    assert.equal(world.runs.charge, 2);
    assert.doesNotThrow(() => studio.artifacts.verify(studio.ledger.findStep("job-a", "charge")?.outputArtifactId ?? ""));
  });

  it("does not repeat an interrupted external step until the operator allows it", async () => {
    const studio = openTestStudio();
    const world = newWorld({ withCharge: true });
    const definition = offlineTestJob(world);
    createJob(studio, "job-a");
    await runJob(studio, definition, "job-a");
    // Pretend the charge step was mid-flight when the worker died.
    studio.db.prepare("UPDATE steps SET state = 'running', output_artifact_id = NULL WHERE job_id = 'job-a' AND name = 'charge'").run();
    studio.db.prepare("UPDATE jobs SET lease_owner = 'dead-worker', lease_expires_at = '2025-12-31T23:59:00.000Z' WHERE job_id = 'job-a'").run();
    const chargesBefore = world.runs.charge;

    const held = await runJob(studio, definition, "job-a");
    assert.equal(held.state, "needs-input");
    assert.equal(held.steps[2]?.detail?.code, "needs-reconciliation");
    assert.equal(world.runs.charge, chargesBefore);
    assert.equal((await runJob(studio, definition, "job-a")).state, "needs-input");
    assert.equal(world.runs.charge, chargesBefore);

    const accepted = await runJob(studio, definition, "job-a", { allowRepeat: ["charge"] });
    assert.equal(accepted.state, "awaiting-review");
    assert.equal(world.runs.charge, chargesBefore + 1);
  });
});

describe("runner: leases and fencing", () => {
  it("refuses to run a job another worker holds, and takes over once that lease has expired", async () => {
    const clock = fakeClock();
    const studio = openTestStudio(clock);
    const world = newWorld();
    createJob(studio, "job-a");
    studio.db.prepare("UPDATE jobs SET lease_owner = 'someone-else', lease_expires_at = ? WHERE job_id = 'job-a'").run("2026-01-01T00:10:00.000Z");

    await assert.rejects(runJob(studio, offlineTestJob(world), "job-a"), JobBusyError);
    assert.equal(world.runs.prepare, 0);

    clock.advance(11 * 60_000);
    const summary = await runJob(studio, offlineTestJob(world), "job-a");
    assert.equal(summary.reclaimedLeaseFrom, "someone-else");
    assert.equal(summary.state, "awaiting-review");
    assert.equal(studio.ledger.requireJob("job-a").leaseOwner, null);
  });

  it("takes over at once from a lease whose owner process is provably gone, but never from a live one or another host", async () => {
    const studio = openTestStudio();
    const world = newWorld();
    const definition = offlineTestJob(world);
    const deadPid = spawnSync(process.execPath, ["-e", ""]).pid;
    const lease = (owner: string) => studio.db.prepare("UPDATE jobs SET lease_owner = ?, lease_expires_at = '2099-01-01T00:00:00.000Z' WHERE job_id = 'job-a'").run(owner);
    createJob(studio, "job-a");

    lease(`${hostname()}:${process.pid}:live-worker`);
    await assert.rejects(runJob(studio, definition, "job-a"), JobBusyError);
    lease("some-other-host:1:remote-worker");
    await assert.rejects(runJob(studio, definition, "job-a"), JobBusyError);
    lease("not-a-lease-owner");
    await assert.rejects(runJob(studio, definition, "job-a"), JobBusyError);
    assert.equal(world.runs.prepare, 0);

    lease(`${hostname()}:${deadPid}:crashed-worker`);
    const summary = await runJob(studio, definition, "job-a");
    assert.equal(summary.reclaimedLeaseFrom, `${hostname()}:${deadPid}:crashed-worker`);
    assert.equal(summary.state, "awaiting-review");
  });

  it("re-runs a side-effect-free step that a dead worker left running", async () => {
    const studio = openTestStudio();
    const world = newWorld();
    createJob(studio, "job-a");
    studio.db.prepare("UPDATE jobs SET lease_owner = 'dead-worker', lease_expires_at = '2025-12-31T23:59:00.000Z' WHERE job_id = 'job-a'").run();
    studio.db.prepare("INSERT INTO steps (job_id, name, state, input_hash, attempts, started_at) VALUES ('job-a', 'prepare', 'running', 'stale', 1, '2026-01-01T00:00:00.000Z')").run();
    const summary = await runJob(studio, offlineTestJob(world), "job-a");
    assert.equal(summary.state, "awaiting-review");
    assert.equal(world.runs.prepare, 1);
    assert.ok(studio.ledger.listEvents("job-a").some((event) => event.type === "step.interrupted"));
  });

  it("does not let the same owner id re-acquire a live lease", () => {
    const studio = openTestStudio();
    createJob(studio, "job-a");
    studio.ledger.acquireLease("job-a", "worker-1", 60_000);
    assert.throws(() => studio.ledger.acquireLease("job-a", "worker-1", 60_000), JobBusyError);
  });

  it("stops a worker that lost its lease from writing, and leaves its successor's job state alone", async () => {
    const studio = openTestStudio();
    createJob(studio, "job-a");
    const takenOver: JobDefinition = {
      kind: KIND,
      inputArtifacts: () => [],
      steps: [
        {
          name: "slow",
          implVersion: "1",
          effects: "none",
          reuse: "job-only",
          reads: [],
          usesJobInputs: false,
          inputs: () => ({}),
          async run() {
            // While this worker is "slow", another worker takes over the job and gets it approved.
            studio.db.prepare("UPDATE jobs SET lease_owner = 'successor', state = 'approved' WHERE job_id = 'job-a'").run();
            return { status: "succeeded", artifact: { kind: "document", content: { type: "json", value: { late: true } }, origin: "derived" } };
          },
        },
      ],
    };
    await assert.rejects(runJob(studio, takenOver, "job-a"), (error: unknown) => error instanceof StudioError && error.code === "lease-lost");
    const job = studio.ledger.requireJob("job-a");
    assert.equal(job.state, "approved", "the loser must not mark its successor's job failed");
    assert.equal(job.leaseOwner, "successor", "the loser must not release its successor's lease");
    assert.notEqual(studio.ledger.findStep("job-a", "slow")?.state, "succeeded", "the loser's result is discarded");
  });
});

describe("origin taint", () => {
  const originOf = (studio: TestStudio, jobId: string): string | undefined => {
    const row = studio.ledger.findStep(jobId, "prepare");
    return row?.outputArtifactId == null ? undefined : studio.artifacts.require(row.outputArtifactId).origin;
  };

  it("makes an output at best an illustrative sample when any input is one", async () => {
    const studio = openTestStudio();
    const sample = studio.artifacts.putJson({ kind: "document", value: { note: "sample" }, origin: "illustrative-sample" });
    createJob(studio, "job-a", "seed", [sample.artifactId]);
    await runJob(studio, offlineTestJob(newWorld({ prepareOrigin: "owner-provided" })), "job-a");
    assert.equal(originOf(studio, "job-a"), "illustrative-sample");
  });

  it("makes anything built from a fixture a fixture, whatever origin the step declares", async () => {
    const studio = openTestStudio();
    const sample = studio.artifacts.putJson({ kind: "document", value: { note: "sample" }, origin: "illustrative-sample" });
    const fixture = studio.artifacts.putJson({ kind: "document", value: { note: "fixture" }, origin: "fixture" });
    createJob(studio, "job-b", "other-seed", [sample.artifactId, fixture.artifactId]);
    await runJob(studio, offlineTestJob(newWorld({ prepareOrigin: "owner-provided" })), "job-b");
    assert.equal(originOf(studio, "job-b"), "fixture");
  });
});

describe("review gate", () => {
  async function completedJob(world = newWorld()) {
    const studio = openTestStudio();
    const definition = offlineTestJob(world);
    createJob(studio, "job-a");
    const summary = await runJob(studio, definition, "job-a");
    return { studio, definition, world, revision: summary.review?.revision ?? "" };
  }
  const approve = (studio: TestStudio, definition: JobDefinition, revision: string) =>
    decideReview(studio, definition, { jobId: "job-a", revision, decision: "approve", reviewer: "owner" });

  it("holds a finished job for owner approval and binds the decision to the revision that was reviewed", async () => {
    const { studio, definition, revision } = await completedJob();
    assert.equal(studio.ledger.requireJob("job-a").state, "awaiting-review");
    assert.throws(() => assertApproved(studio, definition, "job-a"), ReviewRequiredError);

    assert.throws(() => approve(studio, definition, "0".repeat(64)), StaleRevisionError);
    assert.throws(() => approve(studio, definition, revision.slice(0, 8)), StaleRevisionError);
    assert.equal(studio.ledger.requireJob("job-a").state, "awaiting-review");

    const approved = decideReview(studio, definition, { jobId: "job-a", revision: revision.slice(0, 16), decision: "approve", reviewer: "owner", note: "looks right" });
    assert.equal(approved.state, "approved");
    assert.equal(approved.decidedBy, "owner");
    assert.equal(studio.ledger.requireJob("job-a").state, "approved");
    assert.equal(assertApproved(studio, definition, "job-a").revision, revision);
    assert.throws(() => approve(studio, definition, revision), (error: unknown) => error instanceof StudioError && error.code === "already-decided");
  });

  it("invalidates an approval when the deliverable changes and requires a decision on the new revision", async () => {
    const { studio, definition, world, revision: first } = await completedJob();
    approve(studio, definition, first);
    assert.doesNotThrow(() => assertApproved(studio, definition, "job-a"));

    const rerun = await runJob(studio, definition, "job-a", { refresh: ["check"] });
    const second = rerun.review?.revision ?? "";
    assert.notEqual(second, first);
    assert.equal(rerun.review?.opened, true);
    assert.equal(studio.ledger.requireJob("job-a").state, "awaiting-review");
    assert.throws(() => assertApproved(studio, definition, "job-a"), ReviewRequiredError);
    assert.throws(() => approve(studio, definition, first), StaleRevisionError);

    approve(studio, definition, second);
    assert.equal(assertApproved(studio, definition, "job-a").revision, second);
    assert.equal(world.runs.check, 2);
    assert.deepEqual(studio.ledger.listReviews("job-a").map((review) => review.state), ["approved", "approved"]);
    const requested = studio.ledger.listEvents("job-a").filter((event) => event.type === "review.requested");
    assert.deepEqual((requested[1]?.payload as { previous?: { state: string } }).previous?.state, "approved");
  });

  it("supersedes an undecided review when a newer revision appears", async () => {
    const { studio, definition, revision: first } = await completedJob();
    const rerun = await runJob(studio, definition, "job-a", { refresh: ["check"] });
    assert.notEqual(rerun.review?.revision, first);
    assert.deepEqual(studio.ledger.listReviews("job-a").map((review) => review.state), ["superseded", "pending"]);
  });

  it("requires a reviewer, and a reason for anything other than approval", async () => {
    const { studio, definition, revision } = await completedJob();
    assert.throws(() => decideReview(studio, definition, { jobId: "job-a", revision, decision: "approve", reviewer: "  " }), UsageError);
    assert.throws(() => decideReview(studio, definition, { jobId: "job-a", revision, decision: "reject", reviewer: "owner" }), /note explaining why/);
    const changes = decideReview(studio, definition, { jobId: "job-a", revision, decision: "request-changes", reviewer: "owner", note: "tighten the intro" });
    assert.equal(changes.state, "changes-requested");
    assert.equal(studio.ledger.requireJob("job-a").state, "changes-requested");
    assert.throws(() => assertApproved(studio, definition, "job-a"), ReviewRequiredError);
  });

  it("can never approve fixture output, but can reject it", async () => {
    const { studio, definition, revision } = await completedJob(newWorld({ prepareOrigin: "fixture" }));
    const view = describeReview(studio, definition, "job-a");
    assert.ok(view.blockers.length >= 1);
    assert.match(view.blockers[0] ?? "", /offline test fixture/);
    assert.throws(() => approve(studio, definition, revision), ReviewBlockedError);
    assert.equal(studio.ledger.requireJob("job-a").state, "awaiting-review");
    const rejected = decideReview(studio, definition, { jobId: "job-a", revision, decision: "reject", reviewer: "owner", note: "fixture output" });
    assert.equal(rejected.state, "rejected");
  });

  it("warns, without blocking, when the deliverable derives from an illustrative sample", async () => {
    const studio = openTestStudio();
    const sample = studio.artifacts.putJson({ kind: "document", value: { note: "sample" }, origin: "illustrative-sample" });
    createJob(studio, "job-a", "seed", [sample.artifactId]);
    const definition = offlineTestJob(newWorld());
    const summary = await runJob(studio, definition, "job-a");
    const view = describeReview(studio, definition, "job-a");
    assert.equal(view.blockers.length, 0);
    assert.ok(view.warnings.length >= 2);
    assert.equal(approve(studio, definition, summary.review?.revision ?? "").state, "approved");
    const decision = studio.ledger.listEvents("job-a").find((event) => event.type === "review.approved");
    assert.ok(((decision?.payload as { warnings: string[] }).warnings ?? []).length >= 2, "the warnings shown are recorded with the decision");
  });

  it("refuses to approve, or to treat as released, content that no longer verifies", async () => {
    const { studio, definition, revision } = await completedJob();
    writeFileSync(studio.artifacts.pathFor(studio.ledger.findStep("job-a", "check")?.outputArtifactId ?? ""), '{"tampered":true}');
    assert.throws(() => approve(studio, definition, revision), ArtifactIntegrityError);
    assert.equal(studio.ledger.requireJob("job-a").state, "awaiting-review");
  });

  it("persists the supersession when the deliverable drifted under a pending review", async () => {
    const { studio, definition, revision } = await completedJob();
    const other = studio.artifacts.putJson({ kind: "document", value: { swapped: true }, origin: "derived" });
    studio.db.prepare("UPDATE steps SET output_artifact_id = ? WHERE job_id = 'job-a' AND name = 'check'").run(other.artifactId);
    assert.throws(() => approve(studio, definition, revision), StaleRevisionError);
    assert.equal(studio.ledger.latestReview("job-a")?.state, "superseded", "the refusal must not roll back the supersession");
    assert.ok(existsSync(studio.artifacts.pathFor(other.artifactId)));
  });

  it("refuses a decision, and a release, while the job is running or blocked behind a step", async () => {
    const { studio, definition, world, revision } = await completedJob();

    studio.ledger.setJobState("job-a", "running");
    assert.throws(() => approve(studio, definition, revision), (error: unknown) => error instanceof ReviewRequiredError && /not awaiting review/.test(error.message));
    studio.ledger.setJobState("job-a", "awaiting-review");

    world.checkBlocked = true;
    const blocked = await runJob(studio, definition, "job-a", { refresh: ["check"] });
    assert.equal(blocked.state, "needs-setup");
    assert.equal(studio.ledger.latestReview("job-a")?.state, "pending", "the old review is still on file");
    assert.throws(() => approve(studio, definition, revision), ReviewRequiredError);
  });

  it("also refuses a decision when it is a non-deliverable prerequisite that has stopped the job", async () => {
    const { studio, definition, world, revision } = await completedJob(newWorld({ withCharge: true }));
    assert.equal(studio.ledger.requireJob("job-a").state, "awaiting-review");

    world.chargeThrows = "provider timed out";
    const stopped = await runJob(studio, definition, "job-a", { refresh: ["check"] });
    assert.equal(stopped.state, "needs-input", "the external step is held for reconciliation");
    assert.equal(studio.ledger.latestReview("job-a")?.state, "pending", "the old review is still on file");
    assert.throws(() => approve(studio, definition, revision), (error: unknown) => error instanceof ReviewRequiredError && /not awaiting review/.test(error.message));
  });

  it("does not treat a result as current after the step's implementation or the job's stored input changed", async () => {
    const { studio, definition, world, revision } = await completedJob();
    approve(studio, definition, revision);
    assert.doesNotThrow(() => assertApproved(studio, definition, "job-a"));

    const newerLogic = offlineTestJob({ ...world, checkVersion: "2" });
    assert.throws(() => assertApproved(studio, newerLogic, "job-a"), (error: unknown) => error instanceof ReviewRequiredError && /not current/.test(error.message));
    assert.equal(describeReview(studio, newerLogic, "job-a").current, false);

    studio.db.prepare("UPDATE jobs SET input_json = ? WHERE job_id = 'job-a'").run(JSON.stringify({ seed: "someone edited the stored input", inputs: [] }));
    assert.throws(() => assertApproved(studio, definition, "job-a"), (error: unknown) => error instanceof ReviewRequiredError && /not current/.test(error.message));
  });

  it("will not take a decision inside an enclosing transaction, where a refusal would be rolled back", async () => {
    const { studio, definition, revision } = await completedJob();
    assert.throws(() => transaction(studio.db, () => approve(studio, definition, revision)), /must not run inside a transaction/);
    assert.equal(studio.ledger.requireJob("job-a").state, "awaiting-review");
  });
});
