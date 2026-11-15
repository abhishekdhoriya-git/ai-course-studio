import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { parseContract } from "../src/contracts/registry.js";
import { ContractValidationError } from "../src/core/errors.js";
import { LESSON_RENDER_KIND, createLessonRenderJob, lessonRenderJob, type CommandRunner } from "../src/jobs/lesson-render.js";
import { SegmentClassesSchema } from "../src/lesson/lesson.js";
import { parseScenePlan, plannedCaptionWords } from "../src/lesson/storyboard.js";
import { describeReview } from "../src/ledger/review.js";
import { runJob } from "../src/ledger/runner.js";
import { fakeClock, openTestStudio, tempDir } from "./helpers.js";

const LESSON_DIR = path.resolve(import.meta.dirname, "..", "courses", "applied-ai-for-business", "lessons", "01-ai-ml-genai-in-plain-language");
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));
const pkg = parseContract("lesson-package", readJson(path.join(LESSON_DIR, "lesson-package.json")));
const plan = parseScenePlan(readJson(path.join(LESSON_DIR, "scene-plan.json")));
const classes = SegmentClassesSchema.parse(readJson(path.join(LESSON_DIR, "segment-classes.json")));
const words = plannedCaptionWords(pkg, plan, classes);

const stamp = (value: number, separator: string): string => {
  const ms = Math.round(value);
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)}${separator}${String(ms % 1000).padStart(3, "0")}`;
};

/** Captions the way a correct renderer would write them: seven words a cue, each cue on its words. `delayMs` makes them late. */
function captions(delayMs: number, kind: "srt" | "vtt"): string {
  const cues: string[] = [];
  for (let at = 0; at < words.words.length; at += 7) {
    const group = words.words.slice(at, at + 7);
    const first = group[0];
    const last = group.at(-1);
    if (first === undefined || last === undefined) continue;
    const separator = kind === "srt" ? "," : ".";
    const timing = `${stamp(first.startMs + delayMs, separator)} --> ${stamp(last.endMs + delayMs + 200, separator)}`;
    cues.push(`${kind === "srt" ? `${cues.length + 1}\n` : ""}${timing}\n${group.map((word) => word.text).join(" ")}`);
  }
  return `${kind === "vtt" ? "WEBVTT\n\n" : ""}${cues.join("\n\n")}\n`;
}

function timelineOf() {
  const scenes = plan.beats.map((beat, index) => {
    const start = words.beats[index]?.startMs ?? 0;
    const end = words.beats[index + 1]?.startMs ?? words.durationMs + 1500;
    const frames = Math.max(Math.round(((end - start) * 30) / 1000), 150);
    const props = JSON.parse(
      JSON.stringify({
        heading: beat.headline ?? beat.rings?.heading,
        subtitle: beat.subtitle,
        lines: beat.lines,
        cards: beat.cards,
        lowerThird: beat.lowerThird,
        rings: beat.rings?.rings,
        chips: beat.rings?.chips,
        steps: beat.rings?.steps.map((step) => ({ note: step.note })),
      }),
    ) as Record<string, unknown>;
    return {
      sceneId: `scene-${index}`,
      durationInFrames: frames,
      layers: [
        { layerId: "graphic", kind: "graphic", source: { type: "component", componentId: "statement-lines", props }, startFrame: 0, durationInFrames: frames },
        { layerId: "presenter", kind: "presenter", source: { type: "component", componentId: "presenter", props: { label: "Placeholder presenter - not a real person" } }, startFrame: 0, durationInFrames: frames },
      ],
    };
  });
  return { schemaVersion: "scene-timeline.v1", timelineId: "placeholder", lessonId: "placeholder", format: "long-form", fps: 30, width: 1920, height: 1080, scenes };
}

interface Call {
  command: string;
  args: string[];
  cwd: string;
  scratch: string | undefined;
}

/** A stand-in for the edit-kit and the Windows voices: it writes the files the real commands would, and records every call. */
function fakeMachine(options: { voices?: string[]; captionDelayMs?: () => number } = {}) {
  const calls: Call[] = [];
  const voices = options.voices ?? ["Microsoft David Desktop", "Microsoft Zira Desktop"];
  const run: CommandRunner = async (command, args, { cwd, env }) => {
    calls.push({ command, args: [...args], cwd, scratch: env["STUDIO_LOOP1_SCRATCH"] });
    if (command.includes("powershell") || command.includes("pwsh")) return command === "powershell.exe" ? { status: 0, stdout: voices.join("\r\n"), stderr: "" } : { status: 1, stdout: "", stderr: "not found" };
    const [, , kitCommand, ...rest] = args;
    const flag = new Map<string, string>();
    for (let at = 0; at < rest.length; at += 2) flag.set((rest[at] ?? "").replace(/^--/, ""), rest[at + 1] ?? "");
    const out = flag.get("out") ?? flag.get("render") ?? "";
    switch (kitCommand) {
      case "tts":
        mkdirSync(out, { recursive: true });
        writeFileSync(path.join(out, "narration.wav"), "RIFF placeholder narration");
        writeFileSync(path.join(out, "words.json"), JSON.stringify(words));
        break;
      case "music":
        mkdirSync(path.dirname(out), { recursive: true });
        writeFileSync(out, "RIFF placeholder music bed");
        break;
      case "plan":
        mkdirSync(out, { recursive: true });
        writeFileSync(path.join(out, "job.json"), JSON.stringify({ schema: "render-job.v1", jobId: "lesson-01", timeline: timelineOf(), audio: { narrationDurationMs: words.durationMs } }));
        break;
      case "render": {
        const delay = options.captionDelayMs?.() ?? 0;
        writeFileSync(path.join(out, "lesson.mp4"), "placeholder captioned mp4");
        writeFileSync(path.join(out, "lesson.clean.mp4"), "placeholder clean master");
        writeFileSync(path.join(out, "lesson.srt"), captions(delay, "srt"));
        writeFileSync(path.join(out, "lesson.vtt"), captions(delay, "vtt"));
        writeFileSync(
          path.join(out, "render-result.json"),
          JSON.stringify({
            schemaVersion: "render-result.v1",
            renderId: "render-0123456789abcdef",
            planArtifactId: "a".repeat(64),
            outputArtifactId: "b".repeat(64),
            durationSeconds: (words.durationMs + 1500) / 1000,
            sourceOrigins: ["illustrative-sample"],
            checks: [{ name: "duration", passed: true }],
            createdAt: "2026-01-01T00:00:00.000Z",
          }),
        );
        break;
      }
      case "check":
        writeFileSync(path.join(out, "checks.json"), JSON.stringify([{ name: "loudness", passed: true, detail: "-16.0 LUFS" }, { name: "duration", passed: true, detail: "within 1.5 s" }]));
        break;
    }
    return { status: 0, stdout: "", stderr: "" };
  };
  const kitCommands = (): string[] => calls.filter((call) => !call.command.includes("powershell") && !call.command.includes("pwsh")).map((call) => call.args[2] ?? "");
  return { run, calls, kitCommands };
}

function fakeKit(): string {
  const dir = tempDir("fake-kit-");
  for (const [file, text] of [["node_modules/tsx/dist/cli.mjs", ""], ["src/cli/main.ts", ""], ["presets/ref-agents-course/style-spec.json", '{"presetId":"test-preset"}']] as const) {
    const target = path.join(dir, ...file.split("/"));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  return dir;
}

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
