import assert from "node:assert/strict";
import { test } from "node:test";
import { auditCues, buildCaptionCues, cuesToPages, layoutLines, type CaptionRules } from "../src/core/captions.js";
import { formatTimestamp, toSrt, toVtt } from "../src/core/srt.js";
import type { CaptionWord } from "../src/inputs/words-schema.js";

const RULES: CaptionRules = { maxLines: 2, maxCharsPerLine: 38, maxCps: 20, minDisplayMs: 1000 };

/** Hand-made narration: 330 ms per word, 70 ms between words, 450 ms between sentences. */
function speak(sentences: string[]): CaptionWord[] {
  const words: CaptionWord[] = [];
  let time = 200;
  for (const sentence of sentences) {
    for (const text of sentence.split(" ")) {
      words.push({ text, startMs: time, endMs: time + 330 });
      time += 400;
    }
    time += 380;
  }
  return words;
}

const SENTENCES = [
  "An agent is a model that can call tools and keep going until the job is done.",
  "It reads the goal and plans the next step.",
  "Then it acts and checks the result.",
  "Short one.",
  "When the result looks wrong it tries again with a different approach.",
];

const endOf = (words: CaptionWord[]): number => (words[words.length - 1] as CaptionWord).endMs + 1500;

test("pages obey the rules, keep every word once, never split a word and never overlap", () => {
  const words = speak(SENTENCES);
  const end = endOf(words);
  const { cues, exceptions } = buildCaptionCues(words, RULES, { endLimitMs: end });
  assert.deepEqual(exceptions, []);
  assert.deepEqual(auditCues(cues, RULES), []);
  assert.deepEqual(cues.flatMap((cue) => cue.words.map((word) => word.text)), words.map((word) => word.text));
  cues.forEach((cue, index) => {
    assert.equal(cue.lines.join(" "), cue.words.map((word) => word.text).join(" "));
    assert.ok(cue.endMs > cue.startMs && cue.endMs <= end);
    if (index > 0) assert.ok(cue.startMs >= (cues[index - 1] as typeof cue).endMs);
  });
});

test("page breaks fall on sentence ends whenever the speech allows it", () => {
  const { cues } = buildCaptionCues(speak(SENTENCES), RULES, { endLimitMs: endOf(speak(SENTENCES)) });
  for (const cue of cues) {
    const early = cue.words.slice(0, -1).filter((word) => /[.!?]$/.test(word.text));
    assert.equal(early.length, 0, `"${cue.lines.join(" / ")}" has a sentence end before its last word`);
  }
  // The 77-character first sentence cannot fit one page, so it is the only sentence split over two pages.
  assert.equal(cues.length, 6);
});

test("a page never holds words from both sides of a forced cut", () => {
  const words = speak(SENTENCES);
  const cut = 2165; // the 70 ms gap between "model" and "that"
  const { cues } = buildCaptionCues(words, RULES, { cutTimesMs: [cut], endLimitMs: endOf(words) });
  for (const cue of cues) assert.ok(cue.words.every((word) => word.startMs < cut) || cue.words.every((word) => word.startMs >= cut));
  assert.ok(cues.some((cue) => cue.words[cue.words.length - 1]?.text === "model"));
});

test("speech too dense for the reading speed is reported as an exception, never hidden", () => {
  const words: CaptionWord[] = Array.from({ length: 14 }, (_, index) => ({ text: "word", startMs: 100 + index * 80, endMs: 100 + (index + 1) * 80 }));
  const { cues, exceptions } = buildCaptionCues(words, RULES, { endLimitMs: 1320 });
  assert.ok(exceptions.length > 0);
  const violations = auditCues(cues, RULES);
  assert.ok(violations.some((violation) => violation.kind === "cps" || violation.kind === "min-display"));
  assert.deepEqual(violations.filter((violation) => violation.kind === "overlap"), []);
  assert.ok(cues.every((cue) => cue.endMs <= 1320));
});

test("two-line pages are balanced and a lone overlong word is allowed on its own line", () => {
  assert.deepEqual(layoutLines(["An", "agent", "is", "a", "model", "that", "can", "call", "tools"], 2, 38), ["An agent is a model", "that can call tools"]);
  assert.deepEqual(layoutLines(["x".repeat(50)], 2, 38), ["x".repeat(50)]);
  assert.equal(layoutLines(["a".repeat(30), "b".repeat(30), "c".repeat(30)], 2, 38), null);
});

test("SRT and VTT are exact: numbering, ms precision, header", () => {
  const cues = [
    { startMs: 0, endMs: 2500, lines: ["Hello there,", "world."] },
    { startMs: 3661001, endMs: 3665000, lines: ["Second"] },
  ];
  assert.equal(formatTimestamp(3661001, ","), "01:01:01,001");
  assert.equal(toSrt(cues), "1\n00:00:00,000 --> 00:00:02,500\nHello there,\nworld.\n\n2\n01:01:01,001 --> 01:01:05,000\nSecond\n");
  assert.equal(toVtt(cues), "WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.500\nHello there,\nworld.\n\n2\n01:01:01.001 --> 01:01:05.000\nSecond\n");
});

test("pages in frames follow the cues, never overlap and are at least one frame long", () => {
  const cue = { startMs: 1000, endMs: 3500, lines: ["Hello"], words: [{ text: "Hello", startMs: 1000, endMs: 1400 }] };
  assert.deepEqual(cuesToPages([cue], 30), [{ startFrame: 30, endFrame: 105, lines: ["Hello"], words: [{ text: "Hello", startFrame: 30, endFrame: 42 }] }]);
  const pages = cuesToPages([cue, { ...cue, startMs: 3500, endMs: 3501 }], 30);
  assert.equal((pages[1] as (typeof pages)[number]).startFrame, 105);
  assert.equal((pages[1] as (typeof pages)[number]).endFrame, 106);
});
