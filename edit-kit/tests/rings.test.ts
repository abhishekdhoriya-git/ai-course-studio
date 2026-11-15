import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { NestedRingsPropsSchema, parseComponentProps } from "../src/catalog/props.js";
import { framesToMs } from "../src/core/timeline-map.js";
import { parseEditInput } from "../src/inputs/edit-input.js";
import { parseCaptionWords, type CaptionWords } from "../src/inputs/words-schema.js";
import { PlanError, planEdit } from "../src/plan/plan.js";
import { loadPreset } from "../src/preset/load.js";
import { resolveTokens } from "../src/preset/resolve.js";
import { ringsStateAt } from "../src/remotion/graphics/NestedRings.js";
import { rectsOverlap } from "../src/remotion/graphics/layout.js";
import { planRings, ringsLook, ringsMotion, ringsTimeline } from "../src/remotion/graphics/rings-logic.js";

const PRESET_FILE = fileURLToPath(new URL("../presets/ref-agents-course/style-spec.json", import.meta.url));
const FPS = 30;

const RINGS = [
  { id: "ai", label: "AI" },
  { id: "ml", label: "Machine learning" },
  { id: "genai", label: "Generative AI" },
];
const CHIPS = [
  { id: "tax", label: "Tax-check tool", at: "ai" },
  { id: "spam", label: "Spam filter", at: "ml" },
  { id: "chat", label: "Chat assistant", at: "genai" },
  { id: "rule", label: "Approval rule", at: "outside" },
];
const propsOf = (steps: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> => ({ rings: RINGS, chips: CHIPS, steps, ...extra });
const STEPS = [
  { atMs: 0, focus: "ai", note: "AI is the big umbrella" },
  { atMs: 3000, focus: "ml" },
  { atMs: 6000, focus: "genai", show: ["tax", "spam", "chat", "rule"], note: "Three tools" },
  { atMs: 9000, move: [{ chip: "chat", to: "ml" }, { chip: "spam", to: "genai" }] },
];

test("nested-rings props accept a full example and reject dangling references, bad order and unknown fields", () => {
  const ok = (value: unknown): boolean => parseComponentProps("nested-rings", value).ok;
  assert.equal(ok(propsOf(STEPS, { avoidCorner: "top-right", heading: "Where does **AI** end?" })), true);
  assert.equal(ok(propsOf([{ atMs: 0, focus: "robots" }])), false); // unknown ring
  assert.equal(ok(propsOf([{ atMs: 0, show: ["nope"] }])), false); // unknown chip
  assert.equal(ok(propsOf([{ atMs: 0, move: [{ chip: "tax", to: "moon" }] }])), false); // unknown band
  assert.equal(ok(propsOf([{ atMs: 2000, focus: "ai" }, { atMs: 1000, focus: "ml" }])), false); // time order
  assert.equal(ok(propsOf([{ cue: "AI", focus: "ai" }])), false); // a cue belongs to the edit input; the timeline carries atMs
  assert.equal(ok({ rings: [RINGS[0]], steps: [{ atMs: 0 }] }), false); // 2 to 4 rings
  assert.equal(ok({ rings: [...RINGS, { id: "a", label: "A" }, { id: "b", label: "B" }], steps: [{ atMs: 0 }] }), false);
  assert.equal(ok({ rings: [{ id: "all", label: "All" }, RINGS[1]], steps: [{ atMs: 0 }] }), false); // reserved id
  assert.equal(ok(propsOf([{ atMs: 0, note: "x".repeat(81) }])), false);
});

test("edit-input.v2 accepts rings, holdMs and bubble; v1 documents are unchanged and refuse them", () => {
  const base = { inputId: "rings-input", title: "Rings", language: "en", origin: "fixture", presenter: { mode: "placeholder" }, narration: { wavPath: "n.wav", wordsPath: "n.words.json" } };
  const ringsBeat = { beatId: "b1", role: "rings", rings: { rings: RINGS, chips: CHIPS, steps: [{ focus: "ai" }, { cue: "machine learning", focus: "ml", note: "Learns from data" }] }, holdMs: 1500, bubble: "none" };
  assert.doesNotThrow(() => parseEditInput({ ...base, schema: "edit-input.v2", beats: [ringsBeat, { beatId: "b2", role: "statement", lines: ["One"], holdMs: 0, bubble: "auto" }] }));
  assert.throws(() => parseEditInput({ ...base, schema: "edit-input.v1", beats: [ringsBeat] }), /needs schema/);
  assert.throws(() => parseEditInput({ ...base, schema: "edit-input.v1", beats: [{ beatId: "b1", role: "statement", lines: ["One"], holdMs: 100 }] }), /needs schema/);
  assert.throws(() => parseEditInput({ ...base, schema: "edit-input.v2", beats: [{ ...ringsBeat, headline: "No" }] }), /does not use/); // the heading lives inside `rings`
  assert.throws(() => parseEditInput({ ...base, schema: "edit-input.v2", beats: [{ beatId: "b1", role: "hook", bubble: "none" }] }), /graphic roles/);
  assert.throws(() => parseEditInput({ ...base, schema: "edit-input.v2", beats: [{ ...ringsBeat, holdMs: 10001 }] }));
  assert.throws(() => parseEditInput({ ...base, schema: "edit-input.v2", beats: [{ ...ringsBeat, rings: { ...ringsBeat.rings, steps: [{ focus: "robots" }] } }] }), /unknown ring/);
  assert.doesNotThrow(() => parseEditInput({ ...base, schema: "edit-input.v1", beats: [{ beatId: "b1", role: "list", cards: [{ title: "A" }, { title: "B" }] }] }));
});

test("ringsStateAt folds the steps up to the time: rings appear when first focused, chips obey show/hide/move, a note belongs to its step", () => {
  const props = NestedRingsPropsSchema.parse(propsOf(STEPS));
  const before = ringsStateAt(props, -1);
  assert.deepEqual([before.stepIndex, before.focus, before.visibleRings], [-1, "none", 0]);
  assert.ok(Object.values(before.chips).every((chip) => !chip.shown)); // every chip is shown by some step, so it starts hidden
  const first = ringsStateAt(props, 0);
  assert.deepEqual([first.stepIndex, first.focus, first.visibleRings, first.note], [0, "ai", 1, "AI is the big umbrella"]);
  const second = ringsStateAt(props, 4000);
  assert.deepEqual([second.focus, second.visibleRings, second.note], ["ml", 2, undefined]);
  const third = ringsStateAt(props, 6000);
  assert.deepEqual([third.visibleRings, third.note, Object.values(third.chips).every((chip) => chip.shown)], [3, "Three tools", true]);
  const last = ringsStateAt(props, 12000);
  assert.deepEqual([last.chips["chat"]?.at, last.chips["spam"]?.at, last.chips["tax"]?.at, last.chips["rule"]?.at], ["ml", "genai", "ai", "outside"]);

  // focusing an inner ring reveals the outer ones; without any focus step every ring is there from the start
  assert.equal(ringsStateAt(NestedRingsPropsSchema.parse(propsOf([{ atMs: 0, focus: "genai" }])), 0).visibleRings, 3);
  assert.equal(ringsStateAt(NestedRingsPropsSchema.parse(propsOf([{ atMs: 500, note: "Only a note" }])), 0).visibleRings, 3);
  // a chip no step shows is there from the start; one that is only hidden starts visible and goes
  const hidden = NestedRingsPropsSchema.parse(propsOf([{ atMs: 0, focus: "all" }, { atMs: 2000, hide: ["rule"] }]));
  assert.ok(Object.values(ringsStateAt(hidden, 1000).chips).every((chip) => chip.shown));
  assert.equal(ringsStateAt(hidden, 2000).chips["rule"]?.shown, false);
});

test("rings grow in from the outside, focus and chips move with eased transitions, and notes hand over without overlapping", () => {
  const props = NestedRingsPropsSchema.parse(propsOf(STEPS));
  const motion = ringsMotion({ entranceFrames: 5, staggerFrames: 12 }, FPS);
  const timeline = ringsTimeline(props, motion);
  const at = (ms: number) => ringsLook(props, timeline, motion, ms, (t) => t);
  // what the first steps set is simply there at the first frame (no entrance), later rings are not
  assert.deepEqual([at(0).rings[0]?.progress, at(0).rings[1]?.progress, at(0).rings[0]?.emphasis], [1, 0, 2]);
  const growing = at(3000 + motion.enterMs / 2).rings[1]?.progress ?? -1;
  assert.ok(growing > 0.45 && growing < 0.55);
  assert.equal(at(5000).rings[1]?.progress, 1);
  assert.deepEqual([at(3000 + motion.fadeMs).rings[0]?.emphasis, at(3000 + motion.fadeMs).rings[1]?.emphasis], [0, 2]);
  // chips: hidden until their step, then fade in; a move glides from one slot to the other
  assert.deepEqual([at(5000).chips["tax"]?.opacity, at(6000 + motion.enterMs).chips["tax"]?.opacity], [0, 1]);
  const moving = at(9000 + motion.moveMs / 2).chips["chat"];
  assert.deepEqual([moving?.fromBand, moving?.toBand], ["genai", "ml"]);
  assert.ok(Math.abs((moving?.moved ?? 0) - 0.5) < 0.01);
  assert.deepEqual([at(9000 + motion.moveMs).chips["chat"]?.moved, at(8000).chips["chat"]?.toBand, at(8000).chips["rule"]?.inside], [1, "genai", 0]);
  // notes: one at a time, leaving just before the next step
  assert.deepEqual(at(100).notes.map((note) => note.text), ["AI is the big umbrella"]);
  const leaving = at(3000 - motion.exitMs / 2).notes[0]?.opacity ?? 1;
  assert.ok(leaving > 0 && leaving < 1);
  assert.deepEqual(at(3500).notes, []);
  assert.equal(at(6000 + motion.enterMs).notes[0]?.text, "Three tools");
});

test("the rings layout keeps to the design rules for every bubble corner: type sizes, chips inside their band, clear of the bubble and the caption plate", async () => {
  const preset = await loadPreset(PRESET_FILE);
  const tokens = resolveTokens(preset, { width: 1920, height: 1080, fps: 30 });
  const { canvas, captions, headline, safe } = tokens;
  const gap = Math.round(canvas.width * 0.02);
  const plate = canvas.height - captions.offset - captions.maxHeight;
  const area = { ...safe.rect, h: plate - Math.round(headline.fontSize * 0.3) - safe.rect.y };
  const props = NestedRingsPropsSchema.parse(
    propsOf([
      { atMs: 0, focus: "ai", note: "AI is the big umbrella" },
      { atMs: 3000, focus: "genai", show: ["tax", "spam", "chat", "rule"], note: "Machine learning finds patterns in data instead of following hand-made rules" },
    ]),
  );
  for (const corner of [undefined, "topRight", "bottomRight"] as const) {
    const bubble = corner === undefined ? undefined : tokens.pipRect(corner);
    const keepOut = bubble === undefined ? undefined : { x: bubble.x - gap, y: bubble.y - gap, w: bubble.w + 2 * gap, h: bubble.h + 2 * gap };
    const plan = planRings({ area, keepOut, baseFont: headline.fontSize, props });
    const where = `corner ${corner ?? "none"}`;
    assert.deepEqual(plan.problems, [], where);
    assert.ok(plan.labels.every((label) => label.font >= 30), `${where}: ring labels are at least 30 px`);
    assert.ok((plan.note?.font ?? 0) >= 44, `${where}: the note is at least 44 px`);
    assert.ok(plan.note?.lines.every((lines) => (lines?.length ?? 0) <= 3), `${where}: the note takes at most three lines`);
    const { center, radii } = plan;
    assert.ok(center.y - (radii[0] ?? 0) >= safe.rect.y && center.y + (radii[0] ?? 0) <= plate, `${where}: the diagram stays above the caption plate`);
    if (plan.note !== undefined) {
      const box = { x: plan.note.rect.x - plan.note.barWidth - plan.note.barGap, y: plan.note.rect.y, w: plan.note.rect.w + plan.note.barWidth + plan.note.barGap, h: plan.note.rect.h };
      assert.ok(keepOut === undefined || !rectsOverlap(box, keepOut), `${where}: the note keeps clear of the bubble`);
      assert.ok(box.y + box.h <= plate, `${where}: the note keeps clear of the caption plate`);
    }
    for (const chip of props.chips ?? []) {
      const placed = plan.chips[chip.id];
      assert.ok(placed !== undefined, `${where}: ${chip.id} has a slot`);
      for (const [band, slot] of Object.entries(placed.slots)) {
        const rect = { x: slot.x - placed.w / 2, y: slot.y - placed.h / 2, w: placed.w, h: placed.h };
        const farthest = Math.hypot(Math.max(Math.abs(rect.x - center.x), Math.abs(rect.x + rect.w - center.x)), Math.max(Math.abs(rect.y - center.y), Math.abs(rect.y + rect.h - center.y)));
        const nearest = Math.hypot(Math.min(Math.max(center.x, rect.x), rect.x + rect.w) - center.x, Math.min(Math.max(center.y, rect.y), rect.y + rect.h) - center.y);
        const k = props.rings.findIndex((ring) => ring.id === band);
        if (k < 0) assert.ok(nearest >= (radii[0] ?? 0), `${where}: ${chip.id} is outside every ring`);
        else {
          assert.ok(farthest <= (radii[k] ?? 0), `${where}: ${chip.id} stays inside the outline of ${band}`);
          if (k + 1 < radii.length) assert.ok(nearest >= (radii[k + 1] ?? 0), `${where}: ${chip.id} stays outside the next ring in`);
        }
        assert.ok(keepOut === undefined || !rectsOverlap(rect, keepOut), `${where}: ${chip.id} keeps clear of the bubble`);
        assert.ok(rect.y + rect.h <= plate, `${where}: ${chip.id} keeps clear of the caption plate`);
      }
    }
  }
});

// ---- planner ---------------------------------------------------------------------------------------------------

interface Spec {
  id: string;
  text: string;
  /** Silence after the beat's last word (default 600 ms). */
  gapAfterMs?: number | undefined;
  holdMs?: number | undefined;
  beat: Record<string, unknown>;
}

/** Hand-made narration: 300 ms words, 100 ms apart, each beat's text word by word. */
function narrate(specs: readonly Spec[]): CaptionWords {
  const words: Array<{ text: string; startMs: number; endMs: number }> = [];
  const beats: Array<{ beatId: string; startMs: number; endMs: number; text: string }> = [];
  let time = 200;
  for (const spec of specs) {
    const first = words.length;
    for (const text of spec.text.split(" ")) {
      words.push({ text, startMs: time, endMs: time + 300 });
      time += 400;
    }
    const mine = words.slice(first);
    beats.push({ beatId: spec.id, startMs: mine[0]?.startMs ?? 0, endMs: mine[mine.length - 1]?.endMs ?? 0, text: spec.text });
    time += (spec.gapAfterMs ?? 600) - 100;
  }
  return parseCaptionWords({ schema: "caption-words.v1", language: "en", durationMs: (words[words.length - 1]?.endMs ?? 0) + 300, words, beats });
}

async function planSpecs(specs: readonly Spec[], seedNote?: string) {
  const preset = await loadPreset(PRESET_FILE);
  const words = narrate(specs);
  const input = parseEditInput({
    schema: "edit-input.v2",
    inputId: "rings-plan",
    title: "Rings plan",
    language: "en",
    origin: "fixture",
    presenter: { mode: "placeholder" },
    narration: { wavPath: "n.wav", wordsPath: "n.words.json" },
    beats: specs.map((spec) => ({ beatId: spec.id, ...spec.beat, ...(spec.holdMs === undefined ? {} : { holdMs: spec.holdMs }) })),
  });
  const result = planEdit({ input, words, preset, presetPath: "preset.json", narrationPath: "n.wav", ...(seedNote === undefined ? {} : { seedNote }) });
  return { result, words };
}
type Planned = Awaited<ReturnType<typeof planSpecs>>["result"];

function sceneLayers(result: Planned, sceneId: string) {
  return result.job.timeline.scenes.find((scene) => scene.sceneId === sceneId)?.layers ?? [];
}
function graphicProps(result: Planned, sceneId: string): Record<string, unknown> {
  const source = sceneLayers(result, sceneId).find((layer) => layer.layerId.endsWith("-graphic"))?.source;
  if (source === undefined || source.type !== "component") throw new Error(`no graphic layer in ${sceneId}`);
  return source.props as Record<string, unknown>;
}
const ringsBeat = (steps: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> => ({ role: "rings", rings: { rings: RINGS, chips: CHIPS, steps }, ...extra });
const FILLER = Array.from({ length: 30 }, (_, index) => `filler${index}`).join(" ");
const LONG_TEXT = `Artificial intelligence is the big umbrella ${FILLER} machine learning learns patterns from data ${FILLER} generative AI creates new content`;
const SEEDS = ["a", "b", "c", "d", "e", "f", "g", "h"];

function lesson(first: Record<string, unknown>, second: Record<string, unknown>): Spec[] {
  return [
    { id: "a-hook", text: "Welcome to the lesson everyone", beat: { role: "hook" } },
    { id: "b-rings", text: LONG_TEXT, beat: first },
    { id: "c-rings", text: "Chips show where tools sit in the picture", beat: second },
    { id: "d-statement", text: "That is the whole picture for today", beat: { role: "statement", lines: ["One", "Two"] } },
  ];
}

test("rings cues become atMs from the layer start, a rings beat is never split, consecutive rings scenes cut and keep one layout", async () => {
  const specs = lesson(
    ringsBeat([{ focus: "ai", note: "AI" }, { cue: "Machine, learning!", focus: "ml" }, { cue: "generative AI", focus: "genai" }]),
    ringsBeat([{ focus: "all" }, { cue: "tools", show: ["tax"] }]),
  );
  for (const seed of SEEDS) {
    const { result, words } = await planSpecs(specs, seed);
    const ofBeat = (id: string) => result.scenes.filter((scene) => scene.beatId === id);
    const [long, next] = [ofBeat("b-rings"), ofBeat("c-rings")];
    assert.equal(long.length, 1, "30 s of narration, but the diagram is the scene");
    assert.equal(long[0]?.template, "nested-rings");
    assert.equal(next[0]?.transitionIn, undefined, "a cut between consecutive rings scenes");
    assert.equal(next[0]?.bubbleCorner, long[0]?.bubbleCorner, "the diagram keeps its place");
    const corners: Array<string | undefined> = [undefined, "top-right", "bottom-right"];
    assert.ok(corners.includes(long[0]?.bubbleCorner), "the bubble of a rings scene sits on the right");

    const layerStartMs = framesToMs(long[0]?.startFrame ?? 0, FPS);
    const atOf = (props: Record<string, unknown>) => (props["steps"] as Array<{ atMs: number }>).map((step) => step.atMs);
    const wordStart = (text: string): number => words.words.find((word) => word.text === text)?.startMs ?? Number.NaN;
    assert.deepEqual(atOf(graphicProps(result, long[0]?.sceneId ?? "")), [0, Math.round(wordStart("machine") - layerStartMs), Math.round(wordStart("generative") - layerStartMs)]);
    const following = graphicProps(result, next[0]?.sceneId ?? "");
    assert.equal(atOf(following)[1], Math.round(wordStart("tools") - framesToMs(next[0]?.startFrame ?? 0, FPS)));
    assert.equal(following["avoidCorner"], next[0]?.bubbleCorner);
    const parsed = parseComponentProps("nested-rings", following);
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
  }
});

test('bubble "none" keeps the presenter bubble and avoidCorner off the beat, and the next rings scene follows it', async () => {
  const specs = lesson(ringsBeat([{ focus: "ai" }], { bubble: "none" }), ringsBeat([{ focus: "all" }]));
  for (const seed of SEEDS) {
    const { result } = await planSpecs(specs, seed);
    for (const id of ["b-rings", "c-rings"]) {
      const scene = result.scenes.find((item) => item.beatId === id);
      assert.equal(scene?.bubbleCorner, undefined, `${id} (${seed})`);
      assert.ok(!sceneLayers(result, scene?.sceneId ?? "").some((layer) => layer.layerId.endsWith("-presenter")));
      assert.equal(graphicProps(result, scene?.sceneId ?? "")["avoidCorner"], undefined);
    }
  }
});

test("a cue that is not in the beat's narration, or a later step without a cue, is a PlanError naming the beat", async () => {
  await assert.rejects(
    planSpecs(lesson(ringsBeat([{ focus: "ai" }, { cue: "no such phrase", focus: "ml" }]), ringsBeat([{ focus: "all" }]))),
    (error: unknown) => error instanceof PlanError && error.message.includes("b-rings") && error.message.includes("no such phrase"),
  );
  await assert.rejects(
    planSpecs(lesson(ringsBeat([{ focus: "ai" }, { focus: "ml" }]), ringsBeat([{ focus: "all" }]))),
    (error: unknown) => error instanceof PlanError && error.message.includes("b-rings") && /only the first step/.test(error.message),
  );
});

test("a beat with holdMs keeps its scene through the hold: the next cut lands 300 ms before the next word, or mid-gap when the gap is under 600 ms", async () => {
  const pair = (holdMs: number | undefined, gapAfterMs: number): Spec[] => [
    { id: "h1", text: "One two three four five six seven eight nine ten", gapAfterMs, holdMs, beat: { role: "statement", lines: ["A"] } },
    { id: "h2", text: "Eleven twelve thirteen fourteen fifteen sixteen seventeen", beat: { role: "statement", lines: ["B"] } },
  ];
  const cutOf = async (specs: Spec[]) => {
    const { result, words } = await planSpecs(specs);
    const last = words.words[9];
    const next = words.words[10];
    return { cut: result.scenes[1]?.narrationStartMs, nextStart: next?.startMs ?? 0, middle: Math.round(((last?.endMs ?? 0) + (next?.startMs ?? 0)) / 2) };
  };
  const held = await cutOf(pair(1800, 2400));
  assert.equal(held.cut, held.nextStart - 300);
  const plain = await cutOf(pair(undefined, 2400));
  assert.equal(plain.cut, plain.middle);
  const tight = await cutOf(pair(1000, 500));
  assert.equal(tight.cut, tight.middle);
});
