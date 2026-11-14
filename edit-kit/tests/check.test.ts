import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkCaptions,
  checkDuration,
  checkLoudness,
  checkPacing,
  checkTransitions,
  expectedTransitionShares,
  pacingBand,
  plateContrast,
  runChecks,
  summarizeMeasurements,
  type CheckResult,
  type RenderMeasurements,
} from "../src/check/check.js";
import { loadPreset } from "../src/preset/load.js";

const PRESET_FILE = fileURLToPath(new URL("../presets/ref-agents-course/style-spec.json", import.meta.url));
const GOOD: RenderMeasurements = { durationS: 10.5, integratedLufs: -15.2, lra: 4, truePeakDbtp: -1.4, boundariesPerMinute: 6, transitionShares: { cut: 0.62, slide: 0.27, crossfade: 0.11 } };
const byName = (results: CheckResult[], name: string): CheckResult => results.find((result) => result.name === name) as CheckResult;

test("loudness: integrated within +-1 LU, true peak under the ceiling, LRA under its maximum, unmeasured fails", async () => {
  const preset = await loadPreset(PRESET_FILE);
  assert.ok(checkLoudness(GOOD, preset).every((result) => result.passed));
  assert.ok(byName(checkLoudness({ ...GOOD, integratedLufs: -14.1 }, preset), "loudness-integrated").passed);
  assert.ok(!byName(checkLoudness({ ...GOOD, integratedLufs: -13.9 }, preset), "loudness-integrated").passed);
  assert.ok(!byName(checkLoudness({ ...GOOD, integratedLufs: -16.2 }, preset), "loudness-integrated").passed);
  assert.ok(!byName(checkLoudness({ ...GOOD, truePeakDbtp: -0.5 }, preset), "true-peak").passed);
  assert.ok(!byName(checkLoudness({ ...GOOD, lra: 6.5 }, preset), "loudness-range").passed);
  assert.match(byName(checkLoudness({ ...GOOD, lra: null }, preset), "loudness-range").detail, /not measured/);
});

test("pacing band is [0.7 x conservative, 1.2 x overall] boundaries per minute", async () => {
  const preset = await loadPreset(PRESET_FILE);
  const band = pacingBand(preset);
  assert.ok(Math.abs(band.min - 0.7 * 5.794) < 1e-9 && Math.abs(band.max - 1.2 * 8.399) < 1e-9);
  for (const [value, expected] of [[4.06, true], [4.0, false], [10.0, true], [10.2, false]] as const) assert.equal(checkPacing({ ...GOOD, boundariesPerMinute: value }, preset).passed, expected, `${value}/min`);
});

test("transition shares fold 'other' into crossfade, derive a missing cut share, and tolerate noise but not a different mix", async () => {
  const preset = await loadPreset(PRESET_FILE);
  const expected = expectedTransitionShares(preset);
  assert.ok(Math.abs(expected.cut - 0.637) < 1e-9 && Math.abs(expected.slide - 0.2692) < 1e-9 && Math.abs(expected.crossfade - 0.0938) < 1e-9);
  assert.ok(checkTransitions({ cut: 0.64, slide: 0.27, other: 0.09 }, preset).passed);
  assert.ok(checkTransitions({ slide: 0.27, crossfade: 0.09 }, preset).passed);
  assert.ok(!checkTransitions({ cut: 0.2, slide: 0.7, crossfade: 0.1 }, preset).passed);
  assert.ok(!checkTransitions(null, preset).passed);
});

test("caption rules are recomputed from the job pages: cps, lines, minimum display, overlap, plate contrast", async () => {
  const preset = await loadPreset(PRESET_FILE);
  const page = (startFrame: number, endFrame: number, ...lines: string[]) => ({ startFrame, endFrame, lines });
  const good = checkCaptions([page(0, 90, "Hello there, this is a test", "of the checks."), page(90, 180, "Second page")], 30, preset);
  assert.equal(good.length, 4);
  assert.ok(good.every((result) => result.passed), JSON.stringify(good));
  const fast = checkCaptions([page(0, 60, "aaaa bbbb cccc dddd eeee ffff gggg", "hhhh iiii jjjj kkkk llll mmmm nnnn")], 30, preset);
  assert.ok(!byName(fast, "captions-cps").passed);
  assert.ok(!byName(checkCaptions([page(0, 20, "Short")], 30, preset), "captions-min-display").passed);
  assert.ok(!byName(checkCaptions([page(0, 90, "word ".repeat(10).trim())], 30, preset), "captions-lines").passed);
  assert.ok(!byName(checkCaptions([page(0, 90, "One"), page(60, 150, "Two")], 30, preset), "captions-min-display").passed);
  assert.ok(plateContrast(preset).worstCase >= preset.captions.minContrastRatio);
});

test("duration must be within 1.5 s of narration + 1.5 s tail", () => {
  assert.ok(checkDuration(10.5, 9200).passed);
  assert.ok(checkDuration(9.3, 9200).passed);
  assert.ok(!checkDuration(12.3, 9200).passed);
  assert.ok(checkDuration(10, null).passed && checkDuration(10, null).detail.startsWith("skipped"));
  assert.ok(!checkDuration(null, 9200).passed);
});

test("the analyzer document is summarised defensively and runChecks skips what it cannot know", async () => {
  const preset = await loadPreset(PRESET_FILE);
  const summary = summarizeMeasurements({
    window: { durationS: 12.3 },
    source: { durationS: 12.5 },
    measurements: {
      shots: { status: "ok", cutsPerMinute: { overall: 5.9 } },
      transitions: { status: "ok", byType: { cut: { share: 0.6 }, slide: { share: 0.3 }, other: { share: 0.1 } } },
      loudness: { status: "ok", integratedLufs: -15.1, lra: 3.2, truePeakDbfs: -1.3 },
    },
  });
  assert.deepEqual(summary, { durationS: 12.3, integratedLufs: -15.1, lra: 3.2, truePeakDbtp: -1.3, boundariesPerMinute: 5.9, transitionShares: { cut: 0.6, slide: 0.3, other: 0.1 } });
  const failed = summarizeMeasurements({ measurements: { loudness: { status: "failed", reason: "no audio" } } });
  assert.deepEqual([failed.integratedLufs, failed.transitionShares, failed.durationS], [null, null, null]);
  const results = runChecks({ preset, measurements: GOOD, job: null });
  assert.ok(results.every((result) => result.passed));
  assert.ok(results.some((result) => result.name === "captions" && result.detail.startsWith("skipped")));
});
