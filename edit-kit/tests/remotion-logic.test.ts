import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import type { SceneTimeline } from "../../src/contracts/scene.js";
import { parseRenderJob } from "../src/core/job.js";
import { mapTimeline } from "../src/core/timeline-map.js";
import { scratchPath } from "../src/media/paths.js";
import { dbToGain, envelopeAt, gainAtFrame } from "../src/remotion/audio-gain.js";
import { buildSeriesPlan, mapTransitionType, planTotalFrames } from "../src/remotion/transitions.js";
import { computeSpeechEnvelope, encodeWavPcm16, parseWavPcm16, stageAssets } from "../src/render/bundle.js";

const approx = (actual: number, expected: number, tolerance = 1e-6): void => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

interface SceneSpec {
  duration: number;
  transition?: readonly [string, number];
}

function timelineWith(specs: SceneSpec[]): SceneTimeline {
  return {
    schemaVersion: "scene-timeline.v1",
    timelineId: "timeline-test",
    lessonId: "lesson-test",
    format: "long-form",
    fps: 30,
    width: 1280,
    height: 720,
    scenes: specs.map((spec, index) => ({
      sceneId: `scene-${index}`,
      durationInFrames: spec.duration,
      layers: [{ layerId: `layer-${index}`, kind: "graphic", source: { type: "component", componentId: "title-kinetic", props: { text: "Hello" } }, startFrame: 0, durationInFrames: spec.duration }],
      ...(spec.transition === undefined ? {} : { transitionIn: { type: spec.transition[0], durationInFrames: spec.transition[1] } }),
    })),
  } as SceneTimeline;
}

/** 1 s of a 220 Hz tone followed by 1 s of silence. */
function burst(sampleRate: number): Int16Array {
  const samples = new Int16Array(sampleRate * 2);
  for (let i = 0; i < sampleRate; i++) samples[i] = Math.round(12000 * Math.sin((2 * Math.PI * 220 * i) / sampleRate));
  return samples;
}

test("dbToGain converts decibels to linear gain", () => {
  approx(dbToGain(0), 1);
  approx(dbToGain(-20), 0.1);
  approx(dbToGain(-6.020599913), 0.5);
});

test("gainAtFrame interpolates in dB, holds the ends and clamps to maxGain", () => {
  const envelope = [
    { frame: 10, db: -20 },
    { frame: 110, db: 0 },
    { frame: 150, db: 6 },
  ];
  approx(gainAtFrame(envelope, 0), 0.1);
  approx(gainAtFrame(envelope, 60), dbToGain(-10));
  approx(gainAtFrame(envelope, 110), 1);
  approx(gainAtFrame(envelope, 130), 1);
  approx(gainAtFrame(envelope, 130, 4), dbToGain(3));
  approx(gainAtFrame(envelope, 9999), 1);
  approx(gainAtFrame(envelope, 9999, 4), dbToGain(6));
  approx(gainAtFrame([], 5), 1);
  approx(envelopeAt([0, 0.5, 1], 99), 1);
  approx(envelopeAt([0, 0.5, 1], -3), 0);
});

test("transition types map to presentations and flag fallbacks", () => {
  const types = ["cut", "crossfade", "slide", "wipe", "zoom", "whip-pan"];
  assert.deepEqual(types.map((type) => mapTransitionType(type).kind), ["none", "fade", "slide", "wipe", "fade", "slide"]);
  assert.deepEqual(types.map((type) => mapTransitionType(type).fallback), [false, false, false, false, true, true]);
  assert.equal(mapTransitionType("something-new").kind, "fade");
});

test("mapTimeline total equals the TransitionSeries total (scenes minus transitions)", () => {
  const mapped = mapTimeline(
    timelineWith([{ duration: 150 }, { duration: 180, transition: ["crossfade", 12] }, { duration: 150, transition: ["slide", 10] }, { duration: 120, transition: ["zoom", 8] }, { duration: 90, transition: ["cut", 1] }]),
  );
  const plan = buildSeriesPlan(mapped);
  assert.equal(planTotalFrames(plan), mapped.totalFrames);
  assert.equal(mapped.totalFrames, 150 + 180 + 150 + 120 + 90 - (12 + 10 + 8 + 1));
  assert.deepEqual(
    plan.map((item) => item.kind),
    ["scene", "transition", "scene", "transition", "scene", "transition", "scene", "transition", "scene"],
  );
});

test("speech envelope has one value per frame in 0..1, is high while speaking and 0 in silence", () => {
  const sampleRate = 24000;
  const audio = parseWavPcm16(encodeWavPcm16(burst(sampleRate), sampleRate));
  assert.equal(audio.sampleRate, sampleRate);
  assert.equal(audio.samples.length, sampleRate * 2);
  const envelope = computeSpeechEnvelope(audio, 30, 90);
  assert.equal(envelope.length, 90);
  assert.ok(envelope.every((value) => value >= 0 && value <= 1));
  assert.ok(envelope.slice(4, 28).every((value) => value > 0.5), "speaking frames are high");
  assert.ok(envelope.slice(45).every((value) => value === 0), "silence and frames past the narration are 0");
});

test("parseWavPcm16 rejects other sample formats", () => {
  const wav = encodeWavPcm16(new Int16Array(100), 24000);
  wav.writeUInt16LE(8, 34);
  assert.throws(() => parseWavPcm16(wav), /16-bit PCM/);
});

const dir = dirname(scratchPath("tests", "remotion-logic", "x"));
const SAMPLE_RATE = 24000;

function makeJob(withExtras: boolean) {
  return parseRenderJob({
    schema: "render-job.v1",
    jobId: "b1a-stage-test",
    presetPath: "preset.json",
    timeline: timelineWith([{ duration: 60 }, { duration: 60, transition: ["crossfade", 10] }]),
    captionPages: [],
    audio: {
      narrationPath: "narration.wav",
      narrationDurationMs: 3000,
      ...(withExtras ? { music: { path: "bed.wav", gainEnvelope: [{ frame: 0, db: -18 }, { frame: 50, db: -18 }] } } : {}),
      targetLufs: -16,
      truePeakDbtp: -1.5,
      lraMax: 11,
    },
    presenter: withExtras ? { mode: "clip", clipPath: "clip.mp4", label: "Test presenter" } : { mode: "placeholder", label: "Test presenter" },
    provenance: { origin: "fixture", assets: [] },
  });
}

test("stageAssets copies assets to a per-job public folder and returns static names and an envelope", async () => {
  writeFileSync(join(dir, "narration.wav"), encodeWavPcm16(burst(SAMPLE_RATE), SAMPLE_RATE));
  writeFileSync(join(dir, "bed.wav"), encodeWavPcm16(new Int16Array(SAMPLE_RATE), SAMPLE_RATE));
  writeFileSync(join(dir, "clip.mp4"), Buffer.from("not really a video"));

  const full = await stageAssets(makeJob(true), dir);
  assert.deepEqual(full.assets, { narrationSrc: "narration.wav", musicSrc: "music.wav", presenterClipSrc: "presenter.mp4" });
  for (const name of ["narration.wav", "music.wav", "presenter.mp4"]) assert.ok(existsSync(join(full.publicDir, name)), name);
  assert.equal(full.totalFrames, 110);
  assert.equal(full.speechEnvelope.length, 110);

  const bare = await stageAssets(makeJob(false), dir);
  assert.deepEqual(bare.assets, { narrationSrc: "narration.wav" });
  assert.equal(existsSync(join(bare.publicDir, "music.wav")), false, "files from an earlier staging are removed");
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(dirname(scratchPath("jobs", "b1a-stage-test", "x")), { recursive: true, force: true });
});
