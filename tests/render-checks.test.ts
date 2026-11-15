import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  allowedScreenLines,
  checkCaptionTiming,
  checkHolds,
  checkNoIdsOnScreen,
  checkOnScreenText,
  checkRuntime,
  checkSceneDurations,
  parseCues,
  runLessonChecks,
  type TimelineLike,
  type WordsLike,
} from "../src/lesson/render-checks.js";

const words: WordsLike = {
  durationMs: 6000,
  words: [
    { text: "AI", startMs: 0, endMs: 300 },
    { text: "finds", startMs: 350, endMs: 700 },
    { text: "patterns.", startMs: 750, endMs: 1300 },
    { text: "Then", startMs: 4000, endMs: 4300 },
    { text: "it", startMs: 4350, endMs: 4500 },
    { text: "predicts.", startMs: 4550, endMs: 5200 },
  ],
  beats: [
    { beatId: "a", startMs: 0, endMs: 1300 },
    { beatId: "b", startMs: 4000, endMs: 5200 },
  ],
};

const srt = (second: string): string => `1\n00:00:00,000 --> 00:00:01,800\nAI finds patterns.\n\n2\n${second} --> 00:00:05,900\nThen it predicts.\n`;
const vtt = (second: string): string => `WEBVTT\n\n00:00:00.000 --> 00:00:01.800\nAI finds patterns.\n\n${second.replace(",", ".")} --> 00:00:05.900\nThen it predicts.\n`;
const ON_TIME = "00:00:03,950";

const presenter = { layerId: "presenter", source: { type: "component", componentId: "presenter", props: { label: "Placeholder presenter - not a real person" } } };
const timeline = (extra: TimelineLike["scenes"] = []): TimelineLike => ({
  fps: 30,
  scenes: [
    { sceneId: "s1", durationInFrames: 150, layers: [{ layerId: "g", source: { type: "component", componentId: "statement-lines", props: { lines: ["AI finds **patterns**"] } } }, presenter] },
    {
      sceneId: "s2",
      durationInFrames: 140,
      layers: [{ layerId: "c", source: { type: "component", componentId: "cards-row", props: { pill: "Recap", cards: [{ index: "01", title: "Predicts", body: "Then it predicts" }] } } }],
    },
    { sceneId: "s3", durationInFrames: 60, layers: [presenter] },
    ...extra,
  ],
});
const allowed = ["AI finds patterns", "Predicts\nThen it predicts"].flatMap((text) => allowedScreenLines([{ onScreenText: text }]));
const withText = (sceneId: string, durationInFrames: number, props: Record<string, unknown>): TimelineLike["scenes"] => [
  { sceneId, durationInFrames, layers: [{ layerId: "x", source: { type: "component", componentId: "statement-lines", props } }] },
];

describe("lesson-level render checks", () => {
  it("parses SRT and WebVTT cues, skipping headers", () => {
    assert.deepEqual(
      parseCues(srt(ON_TIME)).map((cue) => [cue.startMs, cue.endMs, cue.text]),
      [[0, 1800, "AI finds patterns."], [3950, 5900, "Then it predicts."]],
    );
    assert.deepEqual(parseCues(vtt(ON_TIME)).map((cue) => cue.startMs), [0, 3950]);
  });

  it("checks the runtime band and narration plus tail", () => {
    assert.equal(checkRuntime({ runtimeSeconds: 401.5, narrationSeconds: 400 }).passed, true);
    assert.equal(checkRuntime({ runtimeSeconds: 300, narrationSeconds: 298.5 }).passed, false);
    const drifted = checkRuntime({ runtimeSeconds: 410, narrationSeconds: 400 });
    assert.equal(drifted.passed, false);
    assert.match(drifted.detail, /plus the 1\.5 s tail/);
  });

  it("checks that every caption cue follows its words", () => {
    assert.equal(checkCaptionTiming({ srt: srt(ON_TIME), vtt: vtt(ON_TIME), words }).passed, true);
    const late = checkCaptionTiming({ srt: srt("00:00:04,500"), vtt: vtt(ON_TIME), words });
    assert.equal(late.passed, false);
    assert.match(late.detail, /SRT cue 2 appears 500 ms after its first word/);
    const early = checkCaptionTiming({ srt: srt("00:00:02,000"), vtt: vtt(ON_TIME), words });
    assert.match(early.detail, /2000 ms before its first word/);
    const reworded = checkCaptionTiming({ srt: srt(ON_TIME).replace("predicts", "forecasts"), vtt: vtt(ON_TIME), words });
    assert.match(reworded.detail, /not the next spoken words/);
    const short = checkCaptionTiming({ srt: "1\n00:00:00,000 --> 00:00:01,800\nAI finds patterns.\n", vtt: vtt(ON_TIME), words });
    assert.match(short.detail, /cover 3 of 6 spoken words/);
    const lingering = checkCaptionTiming({ srt: srt(ON_TIME).replace("00:00:05,900", "00:00:07,000"), vtt: vtt(ON_TIME), words });
    assert.match(lingering.detail, /stays 1800 ms after its last word/);
  });

  it("checks that the only words on screen are the script's, with the kit's own labels excepted", () => {
    assert.equal(checkOnScreenText({ timeline: timeline(), allowedLines: allowed }).passed, true);
    const invented = checkOnScreenText({ timeline: timeline(withText("s4", 150, { lines: ["Revolutionary breakthrough"] })), allowedLines: allowed });
    assert.equal(invented.passed, false);
    assert.match(invented.detail, /"Revolutionary breakthrough"/);
  });

  it("finds claim, evidence and segment ids on screen or in captions", () => {
    assert.equal(checkNoIdsOnScreen({ timeline: timeline(), srt: srt(ON_TIME), vtt: vtt(ON_TIME) }).passed, true);
    const onScreen = checkNoIdsOnScreen({ timeline: timeline(withText("s4", 150, { lines: ["See c-01"] })), srt: srt(ON_TIME), vtt: vtt(ON_TIME) });
    assert.match(onScreen.detail, /scene s4 shows "See c-01"/);
    const inCaption = checkNoIdsOnScreen({ timeline: timeline(), srt: srt(ON_TIME).replace("predicts", "ev-12 predicts"), vtt: vtt(ON_TIME) });
    assert.match(inCaption.detail, /SRT caption/);
  });

  it("requires scenes that carry text to last long enough, but not scenes that show only a kit label", () => {
    assert.equal(checkSceneDurations({ timeline: timeline() }).passed, true);
    const brief = checkSceneDurations({ timeline: timeline(withText("s4", 90, { lines: ["AI finds patterns"] })) });
    assert.equal(brief.passed, false);
    assert.match(brief.detail, /scene s4 carries text for 3\.00 s/);
  });

  it("finds a planned silent hold in the narration", () => {
    assert.equal(checkHolds({ holds: [{ beatId: "a", holdMs: 2000 }, { beatId: "b", holdMs: 500 }], words }).passed, true);
    const missing = checkHolds({ holds: [{ beatId: "a", holdMs: 3500 }, { beatId: "zz", holdMs: 100 }], words });
    assert.equal(missing.passed, false);
    assert.match(missing.detail, /beat a is followed by 2700 ms of silence, not the planned hold of 3500 ms/);
    assert.match(missing.detail, /beat zz is not in the narration words/);
  });

  it("returns every check with an Id-shaped name", () => {
    const results = runLessonChecks({ runtimeSeconds: 401.5, narrationSeconds: 400, srt: srt(ON_TIME), vtt: vtt(ON_TIME), words, timeline: timeline(), allowedLines: allowed, holds: [] });
    assert.equal(results.length, 6);
    for (const result of results) assert.match(result.name, /^[a-z0-9][a-z0-9._-]{0,63}$/);
    assert.equal(results.every((result) => result.passed), true);
  });
});
