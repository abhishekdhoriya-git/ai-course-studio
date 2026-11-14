import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { ffmpeg } from "../src/media/binaries.js";
import { parseEbur128 } from "../src/pairs/audio.js";
import { encodeBed, parseKey, synthesizeBed, type MusicOptions } from "../src/tools/music-synth.js";
import { readWavPcm16 } from "../src/tools/wav.js";
import { makeTempDir, removeDir } from "./helpers/tools-media.js";

const options: MusicOptions = { seconds: 20, bpm: 100, key: "A minor", mood: "focus", seed: 7, sampleRate: 48000 };

/** Tempo from the autocorrelation of positive high-frequency energy flux (5 ms frames), searched over 60-180 BPM. */
function estimateBpm(samples: Int16Array, rate: number): number {
  const channel = (i: number): number => (samples[i * 2] ?? 0) / 32768;
  const frame = Math.round(rate * 0.005);
  const envelope: number[] = [];
  for (let s = 2; s + frame <= samples.length / 2; s += frame) {
    let energy = 0;
    for (let i = 0; i < frame; i++) {
      const d = channel(s + i) - 2 * channel(s + i - 1) + channel(s + i - 2);
      energy += d * d;
    }
    envelope.push(Math.sqrt(energy / frame));
  }
  const flux = envelope.map((v, i) => Math.max(0, v - (envelope[i - 1] ?? v)));
  const lagMin = Math.round(60 / 180 / 0.005);
  const lagMax = Math.round(60 / 60 / 0.005);
  const acf: number[] = [];
  for (let lag = lagMin - 1; lag <= lagMax + 1; lag++) {
    let sum = 0;
    for (let i = 0; i + lag < flux.length; i++) sum += (flux[i] ?? 0) * (flux[i + lag] ?? 0);
    acf[lag] = sum / (flux.length - lag);
  }
  let best = lagMin;
  for (let lag = lagMin; lag <= lagMax; lag++) if ((acf[lag] ?? 0) > (acf[best] ?? 0)) best = lag;
  const a = acf[best - 1] ?? 0;
  const b = acf[best] ?? 0;
  const c = acf[best + 1] ?? 0;
  const shift = a - 2 * b + c === 0 ? 0 : (a - c) / (2 * (a - 2 * b + c));
  return 60 / ((best + shift) * 0.005);
}

describe("procedural music bed", () => {
  let root = "";
  let wav: Buffer;

  before(async () => {
    root = await makeTempDir("music-test-");
    wav = encodeBed(synthesizeBed(options));
  });

  after(() => removeDir(root));

  it("is deterministic per seed and differs across seeds", () => {
    assert.deepEqual(encodeBed(synthesizeBed(options)), wav);
    assert.notDeepEqual(encodeBed(synthesizeBed({ ...options, seed: 8 })), wav);
  });

  it("has the requested length and stays below 0 dBFS", () => {
    const audio = readWavPcm16(wav);
    assert.deepEqual([audio.sampleRate, audio.channels], [48000, 2]);
    assert.equal(audio.samples.length / 2, 20 * 48000);
    const peak = audio.samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    assert.ok(peak < 32767 * 0.95, `peak ${peak}`);
  });

  it("is normalised to about -23 LUFS (checked with ffmpeg ebur128)", async () => {
    const file = join(root, "bed.wav");
    await writeFile(file, wav);
    const result = await ffmpeg(["-i", file, "-af", "ebur128=peak=true", "-f", "null", "-"]);
    const { integrated, truePeak } = parseEbur128(result.stderr);
    assert.ok(integrated !== null && Math.abs(integrated + 23) <= 1, `integrated ${integrated}`);
    assert.ok(truePeak !== null && truePeak < 0, `true peak ${truePeak}`);
  });

  it("keeps the requested tempo within 3 BPM (onset autocorrelation)", async () => {
    for (const bpm of [100, 124]) {
      const audio = readWavPcm16(encodeBed(synthesizeBed({ ...options, bpm, seed: 3 })));
      const estimate = estimateBpm(audio.samples, 48000);
      assert.ok(Math.abs(estimate - bpm) <= 3, `asked ${bpm}, measured ${estimate.toFixed(1)}`);
    }
  });

  it("parses keys", () => {
    assert.deepEqual(parseKey("A minor"), { tonic: 9, minor: true });
    assert.deepEqual(parseKey("Bb major"), { tonic: 10, minor: false });
    assert.throws(() => parseKey("H dorian"));
  });
});
