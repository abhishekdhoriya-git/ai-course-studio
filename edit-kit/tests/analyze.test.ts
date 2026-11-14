import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { before, describe, test } from "node:test";
import { loudnessPass } from "../src/analyze/audio.js";
import { detectCaptionBand } from "../src/analyze/captions.js";
import { analyzeVideo } from "../src/analyze/run.js";
import { MeasurementsV1 } from "../src/analyze/schema.js";
import { makeCaptionFrame, makeCrossfadeClip, makeCutClip, makeGapClip, makeToneClip, tempDir } from "./helpers/synthetic-media.js";

interface Timeline {
  fps: number;
  boundaries: { timeS: number; frame: number; type: string; lengthFrames: number; tier: string }[];
}

const root = tempDir("edit-kit-analyze-");
const cache = join(root, "cache");

function timeline(outDir: string): Timeline {
  return JSON.parse(readFileSync(join(outDir, "shots-timeline.json"), "utf8")) as Timeline;
}

describe("analyze: shots and transitions on synthetic clips", () => {
  const cutClip = join(root, "cuts.mp4");
  const fadeClip = join(root, "fade.mp4");
  let cuts: Awaited<ReturnType<typeof makeCutClip>>;
  let fade: Awaited<ReturnType<typeof makeCrossfadeClip>>;

  before(async () => {
    cuts = await makeCutClip(cutClip);
    fade = await makeCrossfadeClip(fadeClip);
  });

  test("finds hard cuts within one frame and publishes durations as frames and ms", async () => {
    const outDir = join(root, "out-cuts");
    const result = await analyzeVideo({ file: cutClip, outDir, cacheRoot: cache, only: ["shots", "transitions"] });
    const t = timeline(outDir);
    for (const expected of cuts.cutFrames) {
      const hit = t.boundaries.find((b) => Math.abs(b.frame - expected) <= 1);
      assert.ok(hit, `no boundary within 1 frame of ${expected}: ${JSON.stringify(t.boundaries)}`);
      assert.equal(hit.type, "cut");
    }
    assert.ok(t.boundaries.length <= cuts.cutFrames.length + 1, `too many boundaries: ${JSON.stringify(t.boundaries)}`);
    const shots = result.measurements.measurements.shots;
    assert.equal(shots?.status, "ok");
    if (shots?.status !== "ok") return;
    const length = shots.length;
    assert.ok(Math.abs((length.ms.median ?? 0) - (length.frames.median ?? 0) * 40) < 1, "ms must equal frames x 40 at 25 fps");
    assert.ok(MeasurementsV1.safeParse(JSON.parse(readFileSync(join(outDir, "measurements.json"), "utf8"))).success);
  });

  test("a window of the video gives absolute times", async () => {
    const outDir = join(root, "out-window");
    const result = await analyzeVideo({ file: cutClip, outDir, cacheRoot: cache, only: ["shots"], startS: 1.0, endS: 3.2 });
    assert.equal(result.measurements.window.startS, 1);
    const t = timeline(outDir);
    for (const expectedS of [1.2, 2.8]) assert.ok(t.boundaries.some((b) => Math.abs(b.timeS - expectedS) <= 0.045), `no boundary near ${expectedS}s: ${JSON.stringify(t.boundaries)}`);
  });

  test("classifies a linear cross-fade as one multi-frame crossfade", async () => {
    const outDir = join(root, "out-fade");
    await analyzeVideo({ file: fadeClip, outDir, cacheRoot: cache, only: ["shots", "transitions"] });
    const t = timeline(outDir);
    const fadeHit = t.boundaries.find((b) => b.type === "crossfade");
    assert.ok(fadeHit, `no crossfade: ${JSON.stringify(t.boundaries)}`);
    assert.ok(fadeHit.lengthFrames >= fade.lengthFrames - 4 && fadeHit.lengthFrames <= fade.lengthFrames + 12, `unexpected length ${fadeHit.lengthFrames}`);
    assert.ok(Math.abs(fadeHit.frame - (fade.startFrame + fade.lengthFrames / 2)) <= 6);
  });
});

describe("analyze: loudness and silence", () => {
  test("tone level is within 0.5 LU and silence gaps within 100 ms", async () => {
    const tone = await makeToneClip(join(root, "tone.wav"));
    const loud = await loudnessPass(join(root, "tone.wav"), 0, tone.durationS);
    assert.ok(loud.integratedLufs !== null && Math.abs(loud.integratedLufs - tone.expectedLufs) <= 0.5, `integrated ${loud.integratedLufs}`);
    assert.ok(loud.truePeakDbfs !== null && Math.abs(loud.truePeakDbfs + 20) <= 0.6, `true peak ${loud.truePeakDbfs}`);

    const gaps = await makeGapClip(join(root, "gaps.wav"));
    const found = (await loudnessPass(join(root, "gaps.wav"), 0, gaps.durationS)).silence["s35"] ?? [];
    assert.equal(found.length, gaps.silences.length, JSON.stringify(found));
    gaps.silences.forEach(([start, end], i) => {
      assert.ok(Math.abs(found[i]!.startS - start) <= 0.1, `start ${found[i]!.startS} vs ${start}`);
      assert.ok(Math.abs(found[i]!.endS - end) <= 0.1, `end ${found[i]!.endS} vs ${end}`);
    });
  });
});

describe("analyze: caption band detector", () => {
  test("detects a synthetic bottom-third caption and rejects plain and text-dense frames", async () => {
    const withCaption = await makeCaptionFrame("caption");
    const hit = detectCaptionBand(withCaption.rgb, withCaption.width, withCaption.height);
    assert.equal(hit.present, true, JSON.stringify(hit));
    assert.ok(hit.band !== null && hit.band.topPct > 66 && hit.band.bottomPct < 98 && hit.lines === 2, JSON.stringify(hit));
    const plain = await makeCaptionFrame("plain");
    assert.equal(detectCaptionBand(plain.rgb, plain.width, plain.height).present, false);
    const dense = await makeCaptionFrame("text-dense");
    assert.equal(detectCaptionBand(dense.rgb, dense.width, dense.height).present, false);
  });
});
