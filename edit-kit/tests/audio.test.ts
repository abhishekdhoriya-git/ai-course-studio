import assert from "node:assert/strict";
import { test } from "node:test";
import { buildGainEnvelope, envelopeDbAt, mergeSpeech, timelineFrames, type DuckSpec, type GainPoint } from "../src/core/audio.js";

const FPS = 30;
const DUCK: DuckSpec = { bedDuringSpeechDb: -20, bedInPausesDb: -16, attackMs: 120, releaseMs: 600, holdMs: 400 };
const WORDS = [
  { startMs: 1000, endMs: 1500 },
  { startMs: 1600, endMs: 2000 },
  { startMs: 6000, endMs: 6500 },
];
const envelope = (): GainPoint[] => buildGainEnvelope({ words: WORDS, narrationEndMs: 8000, fps: FPS, duck: DUCK });
const at = (points: GainPoint[], ms: number): number => envelopeDbAt(points, Math.round((ms * FPS) / 1000));
const near = (actual: number, expected: number, tolerance = 0.01): void => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

test("speech blocks merge across gaps shorter than the hold", () => {
  assert.deepEqual(mergeSpeech(WORDS, 400), [
    { startMs: 1000, endMs: 2000 },
    { startMs: 6000, endMs: 6500 },
  ]);
  assert.equal(mergeSpeech(WORDS, 50).length, 3);
});

test("the envelope hits the preset levels at known frames", () => {
  const points = envelope();
  near(at(points, 0), -16); // intro sits at the in-pauses level
  near(at(points, 866), -16); // attack starts attackMs before the first word (880 ms)
  near(at(points, 900), -16 - (4 * 20) / 120); // 20 ms into the 120 ms attack
  near(at(points, 1000), -20); // full depth when the first word starts
  near(at(points, 2400), -20); // last word ends at 2000 ms, then the 400 ms hold
  near(at(points, 2700), -18); // halfway through the 600 ms release
  near(at(points, 3000), -16); // released in the pause
  near(at(points, 6000), -20); // second sentence
  near(at(points, 8000), -16); // narration ends, fade starts from the in-pauses level
  near(at(points, 8500), -16 + (-60 + 16) * (500 / 1500)); // a third into the 1.5 s fade-out
  const last = points[points.length - 1] as GainPoint;
  assert.equal(last.frame, timelineFrames(8000, FPS));
  near(last.db, -60);
});

test("frames are whole, start at 0 and strictly increase; the list only keeps slope changes", () => {
  const points = envelope();
  assert.equal((points[0] as GainPoint).frame, 0);
  points.forEach((point, index) => {
    assert.ok(Number.isInteger(point.frame));
    if (index > 0) assert.ok(point.frame > (points[index - 1] as GainPoint).frame);
  });
  assert.ok(points.length < 30, `${points.length} points`);
});

test("values never overshoot [fade floor, in-pauses level] and slopes never exceed attack, release or fade", () => {
  const points = envelope();
  const maxSlope = Math.max(4 / 120, 4 / 600, 44 / 1500); // dB per ms
  points.forEach((point, index) => {
    assert.ok(point.db <= -16 + 1e-9 && point.db >= -60 - 1e-9, `${point.db} at frame ${point.frame}`);
    if (index === 0) return;
    const previous = points[index - 1] as GainPoint;
    const slope = Math.abs(point.db - previous.db) / (((point.frame - previous.frame) * 1000) / FPS);
    assert.ok(slope <= maxSlope + 1e-3, `slope ${slope} dB/ms into frame ${point.frame}`);
  });
  for (let frame = 30; frame <= 72; frame++) near(envelopeDbAt(points, frame), -20, 1e-6); // the whole speech block + hold sits at depth
});

test("the bed does not fully recover in a short pause between two sentences", () => {
  const points = buildGainEnvelope({
    words: [
      { startMs: 1000, endMs: 1500 },
      { startMs: 2200, endMs: 2700 },
    ],
    narrationEndMs: 4000,
    fps: FPS,
    duck: DUCK,
  });
  let peak = Number.NEGATIVE_INFINITY;
  for (let frame = 57; frame <= 66; frame++) peak = Math.max(peak, envelopeDbAt(points, frame));
  assert.ok(peak < -18 && peak > -19, `peak ${peak} dB between the sentences`);
});
