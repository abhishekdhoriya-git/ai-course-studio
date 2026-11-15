import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { ContractValidationError } from "../src/core/errors.js";
import { LESSON_RENDER_KIND, createLessonRenderJob, lessonRenderJob } from "../src/jobs/lesson-render.js";
import { describeReview } from "../src/ledger/review.js";
import { runJob } from "../src/ledger/runner.js";
import { classes, fakeKit, fakeMachine, LESSON_DIR, plan, readJson } from "./lesson-render-fakes.js";
import { fakeClock, openTestStudio, tempDir } from "./helpers.js";
function harness(options: Parameters<typeof fakeMachine>[0] = {}) {
  const studio = openTestStudio(fakeClock());
  const machine = fakeMachine(options);
  const kitDir = fakeKit();
  const workDir = path.join(tempDir("lesson-work-"), "work");
  const job = createLessonRenderJob(studio, { lessonDir: LESSON_DIR, jobId: "lesson-a", kitDir, workDir });
  return { studio, machine, kitDir, workDir, job, definition: lessonRenderJob({ run: machine.run }) };
}

describe("creating a lesson-render job", () => {
  it("registers the lesson files byte for byte with the origins the contract names", () => {
    const { studio, definition, job } = harness();
    assert.equal(job.kind, LESSON_RENDER_KIND);
    const inputs = definition.inputArtifacts(job).map((input) => ({ name: input.name, record: studio.artifacts.require(input.artifactId) }));
    assert.deepEqual(
      inputs.map((input) => [input.name, input.record.kind, input.record.origin, input.record.provider?.name]),
      [
        ["lesson-package", "lesson-package", "model-generated", "copilot-agent"],
        ["scene-plan", "other", "model-generated", "copilot-agent"],
        ["segment-classes", "other", "model-generated", "copilot-agent"],
        ["style-spec", "style-spec", "derived", undefined],
      ],
    );
    assert.deepEqual(studio.artifacts.readBytes(inputs[1]?.record.artifactId ?? ""), readFileSync(path.join(LESSON_DIR, "scene-plan.json")));
  });

  it("refuses a scene plan with errors and persists nothing", () => {
    const studio = openTestStudio(fakeClock());
    const lesson = tempDir("lesson-copy-");
    cpSync(LESSON_DIR, lesson, { recursive: true });
    const broken = readJson(path.join(lesson, "scene-plan.json")) as { beats: unknown[] };
    broken.beats.shift();
    writeFileSync(path.join(lesson, "scene-plan.json"), JSON.stringify(broken));
    assert.throws(() => createLessonRenderJob(studio, { lessonDir: lesson, kitDir: fakeKit(), workDir: tempDir() }), ContractValidationError);
    assert.equal(studio.ledger.listJobs().length, 0);
    assert.equal(studio.db.prepare("SELECT COUNT(*) AS n FROM artifacts").get()?.n, 0);
  });
});

describe("running a lesson-render job", () => {
  it("runs plan, narrate, render and check through the kit in order, then holds the result for the owner", async () => {
    const { studio, machine, kitDir, workDir, definition } = harness();
    const summary = await runJob(studio, definition, "lesson-a");

    assert.equal(summary.state, "awaiting-review");
    assert.deepEqual(summary.steps.map((step) => [step.name, step.disposition]), [["plan", "executed"], ["narrate", "executed"], ["render", "executed"], ["check", "executed"]]);
    assert.deepEqual(machine.kitCommands(), ["tts", "music", "plan", "render", "check"]);
    for (const call of machine.calls.filter((entry) => !entry.command.includes("powershell") && !entry.command.includes("pwsh"))) {
      assert.equal(call.cwd, kitDir);
      assert.equal(call.scratch, path.join(workDir, "scratch"));
    }

    const tts = machine.calls.find((call) => call.args[2] === "tts")?.args ?? [];
    assert.deepEqual(tts.filter((arg) => arg === "Microsoft David Desktop" || arg === "--rate=-1" || arg === "300"), ["Microsoft David Desktop", "--rate=-1", "300"]);
    const beats = readJson(path.join(workDir, "source", "beats.json")) as { beatId: string; holdMs?: number }[];
    assert.deepEqual(beats.map((beat) => beat.beatId), plan.beats.map((beat) => beat.beatId));
    assert.equal(beats.some((beat) => beat.holdMs !== undefined), Object.keys(classes.holdSeconds ?? {}).length > 0);
    assert.equal(summary.steps.some((step) => step.reusedFromJobId !== undefined), false);
    assert.equal((readJson(path.join(workDir, "source", "edit-input.json")) as { schema: string }).schema, "edit-input.v2");
  });

  it("lists the plan, the captioned video and the manifest of every other artifact, each with its origin", async () => {
    const { studio, definition } = harness();
    await runJob(studio, definition, "lesson-a");

    const view = describeReview(studio, definition, "lesson-a");
    assert.deepEqual(view.blockers, []);
    assert.equal(view.current, true);
    const items = view.review?.manifest.items ?? [];
    assert.deepEqual(items.filter((item) => item.role === "deliverable").map((item) => [item.name, item.kind, item.origin]), [
      ["artifact-manifest", "other", "illustrative-sample"],
      ["captioned-video", "video", "illustrative-sample"],
      ["lesson-plan", "other", "illustrative-sample"],
    ]);
    assert.equal(view.warnings.length, items.filter((item) => item.origin === "illustrative-sample").length);

    const manifestItem = items.find((item) => item.name === "artifact-manifest");
    const manifest = studio.artifacts.readJson(manifestItem?.artifactId ?? "") as { artifacts: { name: string; artifactId: string; origin: string }[]; checks: { total: number; passed: number } };
    assert.deepEqual(
      manifest.artifacts.map((entry) => entry.name),
      ["captioned-video", "clean-master", "captions-srt", "captions-vtt", "timeline", "render-result", "checks", "narration", "words", "music"],
    );
    const producedIn: Record<string, string> = { narration: "narrate", words: "narrate", music: "narrate", checks: "check" };
    for (const entry of manifest.artifacts) {
      const record = studio.artifacts.verify(entry.artifactId);
      assert.equal(record.origin, "illustrative-sample");
      assert.equal(entry.origin, "illustrative-sample");
      assert.deepEqual(record.producedBy, { jobId: "lesson-a", step: producedIn[entry.name] ?? "render" });
    }
    assert.equal(manifest.checks.total, 8);
    assert.equal(studio.artifacts.require(manifest.artifacts.find((entry) => entry.name === "timeline")?.artifactId ?? "").kind, "scene-timeline");
    assert.equal(studio.artifacts.require(manifest.artifacts.find((entry) => entry.name === "render-result")?.artifactId ?? "").kind, "render-result");
  });

  it("skips finished steps when the job is run again", async () => {
    const { studio, machine, definition } = harness();
    await runJob(studio, definition, "lesson-a");
    const before = machine.calls.length;
    const again = await runJob(studio, definition, "lesson-a");
    assert.deepEqual(again.steps.map((step) => step.disposition), ["already-complete", "already-complete", "already-complete", "already-complete"]);
    assert.equal(again.review?.opened, false);
    assert.equal(machine.calls.length, before);
  });

  it("fails the job and opens no review when a lesson check fails, and recovers by re-rendering only", async () => {
    let delayMs = 800;
    const { studio, machine, definition } = harness({ captionDelayMs: () => delayMs });
    const failed = await runJob(studio, definition, "lesson-a");

    assert.equal(failed.state, "failed");
    assert.equal(failed.review, undefined);
    assert.equal(studio.ledger.latestReview("lesson-a"), undefined);
    const check = failed.steps.find((step) => step.name === "check");
    assert.equal(check?.state, "failed");
    assert.equal(check?.detail?.code, "checks-failed");
    assert.match(check?.detail?.message ?? "", /lesson-caption-timing/);
    const evidence = studio.artifacts.readJson(check?.detail?.evidenceArtifactId ?? "") as { passed: boolean; lesson: { name: string; passed: boolean }[] };
    assert.equal(evidence.passed, false);
    assert.deepEqual(evidence.lesson.filter((entry) => !entry.passed).map((entry) => entry.name), ["lesson-caption-timing"]);

    delayMs = 0;
    const before = machine.calls.length;
    const fixed = await runJob(studio, definition, "lesson-a", { refresh: ["render"] });
    assert.equal(fixed.state, "awaiting-review");
    assert.deepEqual(fixed.steps.map((step) => [step.name, step.disposition]), [["plan", "already-complete"], ["narrate", "already-complete"], ["render", "executed"], ["check", "executed"]]);
    assert.deepEqual(machine.calls.slice(before).map((call) => call.args[2]), ["plan", "render", "check"]);
  });

  it("stops at needs-setup, before doing anything, when the kit is not installed", async () => {
    const { studio, machine, kitDir, definition } = harness();
    rmSync(path.join(kitDir, "node_modules"), { recursive: true });
    const summary = await runJob(studio, definition, "lesson-a");

    assert.equal(summary.state, "needs-setup");
    assert.deepEqual(summary.steps.map((step) => [step.name, step.state]), [["plan", "succeeded"], ["narrate", "needs-setup"], ["render", "pending"], ["check", "pending"]]);
    assert.equal(summary.steps[1]?.detail?.code, "kit-not-installed");
    assert.match(summary.steps[1]?.detail?.remedy ?? "", /npm install/);
    assert.equal(machine.calls.length, 0);
  });

  it("stops at needs-setup, before synthesising, when the voice is not installed", async () => {
    const { studio, machine, workDir, definition } = harness({ voices: ["Microsoft Zira Desktop"] });
    const summary = await runJob(studio, definition, "lesson-a");

    assert.equal(summary.state, "needs-setup");
    assert.equal(summary.steps[1]?.detail?.code, "voice-not-installed");
    assert.match(summary.steps[1]?.detail?.message ?? "", /Microsoft Zira Desktop/);
    assert.deepEqual(machine.kitCommands(), []);
    assert.equal(existsSync(path.join(workDir, "source", "narration.wav")), false);
  });
});
