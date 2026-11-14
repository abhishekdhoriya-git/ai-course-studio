import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { SceneTimeline } from "../../src/contracts/scene.js";
import { DETECTOR_RECALL_MIN, checkPlannedPacing, detectorRecall, plannedPacing, runChecks, type RenderMeasurements } from "../src/check/check.js";
import { loadPreset } from "../src/preset/index.js";

const presetPath = fileURLToPath(new URL("../presets/ref-agents-course/style-spec.json", import.meta.url));

function timeline(sceneFrames: number[], fps = 30): SceneTimeline {
  return {
    schemaVersion: "scene-timeline.v1",
    timelineId: "t-check",
    lessonId: "l-check",
    format: "long-form",
    fps,
    width: 1280,
    height: 720,
    scenes: sceneFrames.map((frames, index) => ({
      sceneId: `s${index}`,
      durationInFrames: frames,
      layers: [{ layerId: "l0", kind: "graphic", source: { type: "component", componentId: "title-kinetic", props: { text: "x" } }, startFrame: 0, durationInFrames: frames }],
    })),
  };
}

const measurements = (boundariesPerMinute: number): RenderMeasurements => ({
  durationS: 70,
  integratedLufs: -15,
  lra: 2,
  truePeakDbtp: -1.2,
  boundariesPerMinute,
  transitionShares: { cut: 1 },
});

test("planned pacing is read from the timeline and judged against the preset band", async () => {
  const preset = await loadPreset(presetPath);
  const planned = plannedPacing(timeline([300, 300, 300, 300, 300, 300, 300]));
  assert.ok(planned !== null);
  assert.equal(planned.boundaries, 6);
  assert.ok(Math.abs(planned.perMinute - 6 / (2100 / 30 / 60)) < 1e-9);
  assert.equal(checkPlannedPacing(planned, preset).passed, true);
  const slow = plannedPacing(timeline([3000, 3000]));
  assert.ok(slow !== null);
  assert.equal(checkPlannedPacing(slow, preset).passed, false);
  assert.equal(plannedPacing(timeline([300])), null);
});

test("an under-detecting cut detector is skipped, a trustworthy one is judged", async () => {
  const preset = await loadPreset(presetPath);
  const tl = timeline([300, 300, 300, 300, 300, 300, 300]);
  const planned = plannedPacing(tl);
  const job = { captionPages: [], audio: { narrationDurationMs: 68500 }, timeline: tl } as unknown as Parameters<typeof runChecks>[0]["job"];

  const low = detectorRecall(1, planned);
  assert.ok(low !== null && low < DETECTOR_RECALL_MIN);
  const skippedRun = runChecks({ preset, measurements: measurements(1), job });
  const pacing = skippedRun.find((result) => result.name === "pacing-boundaries-per-minute");
  assert.ok(pacing?.passed === true && pacing.detail.startsWith("skipped:"), "low-recall detector result is skipped, not failed");
  assert.equal(skippedRun.find((result) => result.name === "pacing-planned")?.passed, true);

  const honest = runChecks({ preset, measurements: measurements(5.1), job });
  assert.ok(!honest.find((result) => result.name === "pacing-boundaries-per-minute")?.detail.startsWith("skipped:"));
  const tooFast = runChecks({ preset, measurements: measurements(30), job });
  assert.equal(tooFast.find((result) => result.name === "pacing-boundaries-per-minute")?.passed, false);
});
