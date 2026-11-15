import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { CaptionWordsSchema } from "../src/inputs/words-schema.js";
import { synthesize, type BeatInput } from "../src/tools/tts.js";
import { readWavPcm16 } from "../src/tools/wav.js";
import { makeTempDir, removeDir } from "./helpers/tools-media.js";

const beats: BeatInput[] = [
  { beatId: "count", text: "One. Two. Three. Four. Five." },
  { beatId: "plan", text: "Plan, build, test, and ship." },
];

describe("caption-words.v1 schema", () => {
  it("rejects out-of-order words and words past the end", () => {
    const doc = { schema: "caption-words.v1", language: "en-US", durationMs: 1000, beats: [], words: [{ text: "a", startMs: 500, endMs: 600 }, { text: "b", startMs: 100, endMs: 200 }] };
    assert.equal(CaptionWordsSchema.safeParse(doc).success, false);
    assert.equal(CaptionWordsSchema.safeParse({ ...doc, words: [{ text: "a", startMs: 100, endMs: 2000 }] }).success, false);
    assert.equal(CaptionWordsSchema.safeParse({ ...doc, words: [{ text: "a", startMs: 100, endMs: 200 }] }).success, true);
  });
});

describe("tts (local SAPI voice)", { skip: process.platform !== "win32" }, () => {
  let root = "";

  before(async () => {
    root = await makeTempDir("tts-test-");
    process.env["STUDIO_LOOP1_SCRATCH"] = join(root, "scratch");
  });

  after(() => removeDir(root));

  it("writes a 48 kHz mono 16-bit wav and schema-valid, audio-verified word timings, deterministically", async () => {
    const first = await synthesize({ beats, voice: "Microsoft David Desktop", rate: 0, pauseMs: 300, outDir: join(root, "one") });
    const second = await synthesize({ beats, voice: "Microsoft David Desktop", rate: 0, pauseMs: 300, outDir: join(root, "two") });
    for (const file of ["narration.wav", "words.json"]) assert.deepEqual(await readFile(join(root, "one", file)), await readFile(join(root, "two", file)), `${file} differs between runs`);
    assert.equal(second.words.durationMs, first.words.durationMs);

    const doc = CaptionWordsSchema.parse(JSON.parse(await readFile(first.wordsPath, "utf8")));
    const wav = readWavPcm16(await readFile(first.wavPath));
    assert.deepEqual([wav.sampleRate, wav.channels], [48000, 1]);
    assert.equal(wav.samples.length, doc.durationMs * 48);
    assert.deepEqual(doc.words.map((w) => w.text), ["One.", "Two.", "Three.", "Four.", "Five.", "Plan,", "build,", "test,", "and", "ship."]);
    const [count, plan] = doc.beats;
    assert.equal(plan?.startMs, (count?.endMs ?? 0) + 300);
    assert.ok(doc.words.slice(0, 5).every((w) => w.endMs <= (count?.endMs ?? 0)));

    const rows = first.timingCheck.rows.filter((r) => r.startMs < (count?.endMs ?? 0));
    console.log("word start vs energy onset (ms), test sentence 'One. Two. Three. Four. Five.':", rows.map((r) => `${r.text} ${r.startMs}->${r.onsetMs} (${r.deltaMs})`).join("; "));
    console.log(`whole run: ${first.timingCheck.within}/${first.timingCheck.checked} pause-preceded starts within ${first.timingCheck.toleranceMs} ms, max |delta| ${first.timingCheck.maxAbsDeltaMs} ms`);
    assert.ok(rows.length >= 5);
    assert.ok(rows.every((r) => r.deltaMs !== null && Math.abs(r.deltaMs) <= 60), "every word start on the test sentence is within 60 ms of an energy onset");
  });

  it("adds holdMs of digital silence after a beat on top of the pause, and after the last beat too", async () => {
    const held: BeatInput[] = [
      { beatId: "one", text: "One. Two.", holdMs: 1200 },
      { beatId: "two", text: "Three. Four.", holdMs: 700 },
    ];
    const result = await synthesize({ beats: held, voice: "Microsoft David Desktop", rate: 0, pauseMs: 300, outDir: join(root, "held") });
    const [one, two] = result.words.beats;
    assert.equal(two?.startMs, (one?.endMs ?? 0) + 300 + 1200);
    assert.equal(result.words.durationMs, (two?.endMs ?? 0) + 700);
    const wav = readWavPcm16(await readFile(result.wavPath));
    const loudest = (fromMs: number, toMs: number): number => {
      let peak = 0;
      for (const sample of wav.samples.subarray(fromMs * 48, toMs * 48)) peak = Math.max(peak, Math.abs(sample));
      return peak;
    };
    assert.ok(loudest((one?.endMs ?? 0) + 30, (two?.startMs ?? 0) - 30) <= 2, "the hold between the beats is digital silence");
    assert.ok(loudest((two?.endMs ?? 0) + 30, result.words.durationMs) <= 2, "the hold after the last beat is digital silence");
  });
});
