import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { auditCues } from "../src/core/captions.js";
import { parseRenderJob } from "../src/core/job.js";
import { mapTimeline } from "../src/core/timeline-map.js";
import { parseEditInput } from "../src/inputs/edit-input.js";
import { parseCaptionWords, type CaptionWords } from "../src/inputs/words-schema.js";
import { planEdit } from "../src/plan/plan.js";
import { loadPreset } from "../src/preset/load.js";

const PRESET_FILE = fileURLToPath(new URL("../presets/ref-agents-course/style-spec.json", import.meta.url));
const FPS = 30;

interface BeatSpec {
  id: string;
  words: number;
  beat: Record<string, unknown>;
}

const NODES = [
  { id: "goal", label: "Goal" },
  { id: "agent", label: "Agent" },
  { id: "tool", label: "Tool" },
];
const CARDS = [{ title: "Model" }, { title: "Tools" }, { title: "Loop" }];

const SPEC: BeatSpec[] = [
  { id: "b01-hook", words: 14, beat: { role: "hook", lowerThird: { title: "Sample presenter", subtitle: "Illustrative sample" } } },
  { id: "b02-title", words: 8, beat: { role: "section-title", headline: "Section **one**", subtitle: "Tools" } },
  { id: "b03-statement", words: 40, beat: { role: "statement", headline: "What an **agent** does", lines: ["Reads the goal", "Plans the step", "Calls a tool"] } },
  { id: "b04-list", words: 20, beat: { role: "list", headline: "Three **parts**", cards: CARDS } },
  { id: "b05-diagram", words: 24, beat: { role: "diagram", diagram: { nodes: NODES, edges: [{ from: "goal", to: "agent" }, { from: "agent", to: "tool" }] } } },
  { id: "b06-explain", words: 70, beat: { role: "explain" } },
  { id: "b07-recap", words: 16, beat: { role: "recap", cards: CARDS } },
  { id: "b08-outro", words: 4, beat: { role: "outro", headline: "See you **next time**" } },
];

/** Hand-made narration: 330 ms words, 70 ms apart, a sentence end every 9 words (450 ms pause), 570 ms between beats. */
function narration(spec: readonly BeatSpec[]): CaptionWords {
  const words: Array<{ text: string; startMs: number; endMs: number }> = [];
  const beats: Array<{ beatId: string; startMs: number; endMs: number; text: string }> = [];
  let time = 200;
  for (const { id, words: count } of spec) {
    const first = words.length;
    for (let index = 0; index < count; index++) {
      const sentenceEnd = (index + 1) % 9 === 0 || index === count - 1;
      words.push({ text: `word${index}${sentenceEnd ? "." : ""}`, startMs: time, endMs: time + 330 });
      time += sentenceEnd && index < count - 1 ? 780 : 400;
    }
    time += 500;
    const mine = words.slice(first);
    beats.push({ beatId: id, startMs: mine[0]?.startMs ?? 0, endMs: mine[mine.length - 1]?.endMs ?? 0, text: mine.map((word) => word.text).join(" ") });
  }
  return parseCaptionWords({ schema: "caption-words.v1", language: "en", durationMs: (words[words.length - 1]?.endMs ?? 0) + 300, words, beats });
}

async function plan(spec: readonly BeatSpec[] = SPEC, seedNote?: string) {
  const preset = await loadPreset(PRESET_FILE);
  const words = narration(spec);
  const input = parseEditInput({
    schema: "edit-input.v1",
    inputId: "plan-test",
    title: "Plan test",
    language: "en",
    origin: "fixture",
    presenter: { mode: "placeholder" },
    narration: { wavPath: "n.wav", wordsPath: "n.words.json" },
    music: { wavPath: "m.wav" },
    beats: spec.map((item) => ({ beatId: item.id, ...item.beat })),
  });
  const result = planEdit({ input, words, preset, presetPath: "preset.json", narrationPath: "n.wav", musicPath: "m.wav", ...(seedNote === undefined ? {} : { seedNote }) });
  return { result, words, preset };
}

test("the same input and preset give a byte-identical job; a seed note gives another reproducible edit", async () => {
  const a = await plan();
  const b = await plan();
  assert.equal(JSON.stringify(a.result.job), JSON.stringify(b.result.job));
  assert.doesNotThrow(() => parseRenderJob(JSON.parse(JSON.stringify(a.result.job))));
  const c = await plan(SPEC, "variant");
  assert.notEqual(c.result.seed, a.result.seed);
  assert.equal(JSON.stringify((await plan(SPEC, "variant")).result.job), JSON.stringify(c.result.job));
});

test("cuts land on planned narration times inside word gaps and transitions obey the TransitionSeries rules", async () => {
  const { result, words } = await plan();
  const { job } = result;
  const mapped = mapTimeline(job.timeline);
  assert.equal(mapped.totalFrames, Math.round(((words.durationMs + 1500) * FPS) / 1000)); // narration + 1.5 s tail
  assert.equal(job.timeline.scenes.length, result.scenes.length);
  result.scenes.forEach((scene, index) => {
    const mappedScene = mapped.scenes[index] as (typeof mapped.scenes)[number];
    assert.equal(mappedScene.startFrame, scene.startFrame);
    assert.ok(scene.narrationEndMs - scene.narrationStartMs >= 1200, `${scene.sceneId} is shorter than 1.2 s`);
    if (index === 0) {
      assert.equal(mappedScene.transitionIn, null);
      return;
    }
    const length = mappedScene.transitionIn?.durationInFrames ?? 0;
    assert.equal(scene.cutFrame, Math.round((scene.narrationStartMs * FPS) / 1000));
    assert.equal(mappedScene.startFrame + Math.floor(length / 2), scene.cutFrame);
    const previous = result.scenes[index - 1] as (typeof result.scenes)[number];
    assert.ok(length <= Math.floor(Math.min(previous.narrationFrames, scene.narrationFrames) / 3), `${scene.sceneId}: transition longer than a third of a neighbour`);
    assert.ok(scene.transitionIn === undefined || ["crossfade", "slide"].includes(scene.transitionIn.type));
    assert.ok(words.words.every((word) => scene.narrationStartMs <= word.startMs || scene.narrationStartMs >= word.endMs), `${scene.sceneId} cuts inside a word`);
    if (previous.template === "presenter" && scene.template === "presenter") assert.equal(scene.transitionIn, undefined); // jump cut
  });
});

test("roles map to templates, long beats split into graphic + presenter-full, the lower third sits on the first scene", async () => {
  const { result } = await plan();
  const templates = (id: string) => result.scenes.filter((scene) => scene.beatId === id).map((scene) => scene.template);
  assert.deepEqual(templates("b01-hook"), ["presenter"]);
  assert.deepEqual(templates("b02-title"), ["title-kinetic"]);
  assert.deepEqual(templates("b03-statement"), ["statement-lines", "presenter"]); // 17 s > 2 x the 6.28 s median
  assert.deepEqual(templates("b04-list"), ["cards-row"]);
  assert.deepEqual(templates("b05-diagram"), ["node-diagram"]);
  assert.deepEqual(templates("b06-explain"), ["presenter", "presenter"]); // 31 s > the 23.2 s p90
  assert.deepEqual(templates("b07-recap"), ["cards-row"]);
  assert.deepEqual(templates("b08-outro"), ["title-kinetic"]);

  const layersOf = (index: number) => (result.job.timeline.scenes[index] as (typeof result.job.timeline.scenes)[number]).layers;
  const componentOf = (layer: ReturnType<typeof layersOf>[number]): string => (layer.source.type === "component" ? layer.source.componentId : "artifact");
  result.job.timeline.scenes.forEach((_, index) => assert.equal(layersOf(index).some((layer) => componentOf(layer) === "lower-third"), index === 0));
  const split = result.scenes.findIndex((scene) => scene.sceneId.endsWith("-p2") && scene.beatId === "b03-statement");
  assert.deepEqual(layersOf(split).map(componentOf), ["presenter"]);

  const withBubble = result.scenes.filter((scene) => scene.bubbleCorner !== undefined);
  assert.ok(withBubble.length > 0);
  for (const scene of result.scenes.filter((item) => item.template !== "presenter")) {
    const layers = layersOf(result.scenes.indexOf(scene));
    const graphic = layers.find((layer) => componentOf(layer) === scene.template);
    const bubble = layers.find((layer) => componentOf(layer) === "presenter");
    const props = graphic?.source.type === "component" ? graphic.source.props : {};
    assert.equal(props["avoidCorner"], scene.bubbleCorner);
    assert.equal(bubble !== undefined, scene.bubbleCorner !== undefined);
  }
});

test("captions break at cuts and meet the preset rules; audio carries the ducked bed and the final-mix targets", async () => {
  const { result, preset } = await plan();
  const { job } = result;
  assert.deepEqual(result.captionExceptions, []);
  const cues = job.captionPages.map((page) => ({ startMs: (page.startFrame * 1000) / FPS, endMs: (page.endFrame * 1000) / FPS, lines: page.lines }));
  assert.deepEqual(auditCues(cues, preset.captions, 1000 / FPS), []);
  for (const scene of result.scenes.slice(1)) {
    for (const cue of result.cues) assert.ok(cue.words.every((word) => word.startMs < scene.narrationStartMs) || cue.words.every((word) => word.startMs >= scene.narrationStartMs));
  }
  const envelope = job.audio.music?.gainEnvelope ?? [];
  assert.ok(envelope.length >= 2);
  assert.equal((envelope[envelope.length - 1] as (typeof envelope)[number]).frame, result.totalFrames);
  assert.ok(envelope.every((point) => point.db <= preset.audio.music.bedOffsetInPausesLu! + 1e-9));
  assert.deepEqual([job.audio.targetLufs, job.audio.truePeakDbtp, job.audio.lraMax], [preset.audio.targetLufs, preset.audio.truePeakCeilingDbtp, preset.audio.lraMax]);
});

test("a beat shorter than the minimum scene is merged into the previous scene", async () => {
  const spec: BeatSpec[] = [
    { id: "a-statement", words: 20, beat: { role: "statement", lines: ["One", "Two"] } },
    { id: "b-tiny", words: 1, beat: { role: "statement", lines: ["Tiny"] } },
    { id: "c-explain", words: 20, beat: { role: "explain" } },
  ];
  const { result } = await plan(spec);
  assert.deepEqual(result.scenes.map((scene) => scene.beatId), ["a-statement", "c-explain"]);
  assert.ok(result.warnings.some((warning) => warning.includes("b-tiny")));
});
