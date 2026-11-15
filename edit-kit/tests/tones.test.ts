import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { NestedRingsPropsSchema, TONE_NAMES, parseComponentProps } from "../src/catalog/props.js";
import { parseEditInput } from "../src/inputs/edit-input.js";
import { parseCaptionWords, type CaptionWords } from "../src/inputs/words-schema.js";
import { planEdit } from "../src/plan/plan.js";
import { loadPreset } from "../src/preset/load.js";
import { resolveTokens } from "../src/preset/resolve.js";
import { insideRect, mixHex, planCardsRow, planStatement, rectsOverlap, type Rect } from "../src/remotion/graphics/layout.js";
import { planRings } from "../src/remotion/graphics/rings-logic.js";
import { contrastRatio, kickerMetrics, kickerRect, relativeLuminance, tonePalette } from "../src/remotion/graphics/tones.js";

const PRESET_FILE = fileURLToPath(new URL("../presets/ref-agents-course/style-spec.json", import.meta.url));
const preset = await loadPreset(PRESET_FILE);
const tokens = resolveTokens(preset, { width: 1920, height: 1080, fps: 30 });
const { canvas, captions, color, headline, safe } = tokens;
const GAP = Math.round(canvas.width * 0.02);
const KICKER = kickerMetrics(headline.fontSize, "The three rings");
/** The clear area of a 1080p scene with a kicker: the safe rectangle below the kicker band and above the caption plate. */
const plate = canvas.height - captions.offset - captions.maxHeight - Math.round(headline.fontSize * 0.3);
const CLEAR: Rect = { x: safe.rect.x, y: safe.rect.y + KICKER.reserve, w: safe.rect.w, h: plate - safe.rect.y - KICKER.reserve };
const grow = (rect: Rect, by: number): Rect => ({ x: rect.x - by, y: rect.y - by, w: rect.w + 2 * by, h: rect.h + 2 * by });

test("tone and kicker: the four graphic components accept them; bad values, the node diagram and a lone card do not", () => {
  const ok = (id: string, props: unknown): boolean => parseComponentProps(id, props).ok;
  const look = { tone: "dark", kicker: "The example" };
  assert.ok(ok("title-kinetic", { text: "Hello", ...look }));
  assert.ok(ok("statement-lines", { lines: ["One"], ...look }));
  assert.ok(ok("cards-row", { cards: [{ title: "A" }, { title: "B" }], ...look }));
  assert.ok(ok("nested-rings", { rings: [{ id: "a", label: "A" }, { id: "b", label: "B" }], steps: [{ atMs: 0 }], ...look }));
  for (const tone of TONE_NAMES) assert.ok(ok("statement-lines", { lines: ["One"], tone }), tone);
  assert.equal(ok("statement-lines", { lines: ["One"], tone: "neon" }), false);
  assert.equal(ok("statement-lines", { lines: ["One"], kicker: "" }), false);
  assert.equal(ok("statement-lines", { lines: ["One"], kicker: "x".repeat(33) }), false);
  assert.equal(ok("node-diagram", { nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [], tone: "dark" }), false);
  assert.equal(ok("cards-row", { cards: [{ title: "Lonely" }] }), false);
});

test("edit-input.v2 takes tone and kicker on graphic roles only; v1, the presenter roles and the diagram refuse them", () => {
  const base = { inputId: "look-input", title: "Look", language: "en", origin: "fixture", presenter: { mode: "placeholder" }, narration: { wavPath: "n.wav", wordsPath: "n.words.json" } };
  const parse = (schema: string, beat: Record<string, unknown>) => parseEditInput({ ...base, schema, beats: [{ beatId: "b1", ...beat }] });
  const pair = [{ title: "A" }, { title: "B" }];
  const graphic = [{ role: "statement", lines: ["One"] }, { role: "list", cards: pair }, { role: "recap", cards: pair }, { role: "section-title", headline: "Next" }, { role: "outro", headline: "Bye" }];
  for (const beat of graphic) assert.doesNotThrow(() => parse("edit-input.v2", { ...beat, tone: "sand", kicker: "Recap" }), beat.role);
  assert.doesNotThrow(() => parse("edit-input.v2", { role: "rings", rings: { rings: [{ id: "a", label: "A" }, { id: "b", label: "B" }], steps: [{ focus: "a" }] }, tone: "dark", kicker: "The rings" }));
  assert.throws(() => parse("edit-input.v2", { role: "hook", tone: "dark" }), /graphic roles/);
  assert.throws(() => parse("edit-input.v2", { role: "explain", kicker: "No" }), /graphic roles/);
  assert.throws(() => parse("edit-input.v2", { role: "diagram", diagram: { nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [] }, tone: "dark" }), /diagram/);
  assert.throws(() => parse("edit-input.v1", { role: "statement", lines: ["One"], tone: "dark" }), /needs schema/);
  assert.throws(() => parse("edit-input.v2", { role: "statement", lines: ["One"], tone: "neon" }));
});

/** Hand-made narration: 300 ms words, 100 ms apart, 600 ms between beats. */
function narrate(specs: ReadonlyArray<{ id: string; words: number }>): CaptionWords {
  const words: Array<{ text: string; startMs: number; endMs: number }> = [];
  const beats: Array<{ beatId: string; startMs: number; endMs: number; text: string }> = [];
  let time = 200;
  for (const spec of specs) {
    const first = words.length;
    for (let index = 0; index < spec.words; index++) {
      words.push({ text: `word${index}`, startMs: time, endMs: time + 300 });
      time += 400;
    }
    const mine = words.slice(first);
    beats.push({ beatId: spec.id, startMs: mine[0]?.startMs ?? 0, endMs: mine[mine.length - 1]?.endMs ?? 0, text: mine.map((word) => word.text).join(" ") });
    time += 500;
  }
  return parseCaptionWords({ schema: "caption-words.v1", language: "en", durationMs: (words[words.length - 1]?.endMs ?? 0) + 300, words, beats });
}

const PAIR = [{ title: "A" }, { title: "B" }];
const LOOK_BEATS: Array<{ id: string; words: number; beat: Record<string, unknown> }> = [
  { id: "a-hook", words: 12, beat: { role: "hook" } },
  { id: "b-dark", words: 14, beat: { role: "statement", lines: ["One", "Two"], tone: "dark", kicker: "Check yourself" } },
  { id: "c-light", words: 14, beat: { role: "list", cards: PAIR } },
  { id: "d-sand", words: 14, beat: { role: "section-title", headline: "Next", tone: "sand", kicker: "Next lesson" } },
  { id: "e-sand", words: 14, beat: { role: "statement", lines: ["Same"], tone: "sand" } },
  { id: "f-plain", words: 14, beat: { role: "statement", lines: ["Plain"] } },
];
const SEEDS = ["a", "b", "c", "d", "e", "f", "g", "h"];

/** `restyle`: "keep" as written, "none" = no tone or kicker anywhere, "light" = every graphic beat explicitly light. */
function planLook(seedNote: string, restyle: "keep" | "none" | "light" = "keep") {
  const beats = LOOK_BEATS.map((item) => {
    if (restyle === "keep") return { beatId: item.id, ...item.beat };
    const { tone: _tone, kicker: _kicker, ...rest } = item.beat;
    return { beatId: item.id, ...rest, ...(restyle === "light" && item.beat["role"] !== "hook" ? { tone: "light" } : {}) };
  });
  const input = parseEditInput({ schema: "edit-input.v2", inputId: "look-plan", title: "Look plan", language: "en", origin: "fixture", presenter: { mode: "placeholder" }, narration: { wavPath: "n.wav", wordsPath: "n.words.json" }, beats });
  return planEdit({ input, words: narrate(LOOK_BEATS), preset, presetPath: "preset.json", narrationPath: "n.wav", seedNote });
}
type Planned = ReturnType<typeof planLook>;

function layerProps(result: Planned, beatId: string, suffix: "graphic" | "presenter"): Record<string, unknown> | undefined {
  const scene = result.scenes.find((item) => item.beatId === beatId);
  const layers = result.job.timeline.scenes.find((item) => item.sceneId === scene?.sceneId)?.layers ?? [];
  const source = layers.find((layer) => layer.layerId.endsWith(`-${suffix}`))?.source;
  return source === undefined || source.type !== "component" ? undefined : (source.props as Record<string, unknown>);
}

test("the planner carries tone and kicker into the graphic props only; a tone change is a crossfade or a cut, never a slide", () => {
  const result = planLook("a");
  const dark = layerProps(result, "b-dark", "graphic");
  assert.deepEqual([dark?.["tone"], dark?.["kicker"]], ["dark", "Check yourself"]);
  const sand = layerProps(result, "d-sand", "graphic");
  assert.deepEqual([sand?.["tone"], sand?.["kicker"]], ["sand", "Next lesson"]);
  assert.deepEqual(Object.keys(layerProps(result, "f-plain", "graphic") ?? {}).filter((key) => key === "tone" || key === "kicker"), []);
  assert.equal(layerProps(result, "c-light", "graphic")?.["tone"], undefined);
  for (const item of result.job.timeline.scenes.flatMap((scene) => scene.layers).filter((layer) => layer.layerId.endsWith("-presenter"))) {
    assert.ok(item.source.type !== "component" || !("tone" in item.source.props), item.layerId);
  }

  const typesOf = (planned: Planned): Array<string | undefined> => planned.scenes.map((scene) => scene.transitionIn?.type);
  for (const seed of SEEDS) {
    const planned = planLook(seed);
    // dark -> light(default), light -> sand and sand -> light(default) are tone changes; sand -> sand and the presenter scene in front are not
    for (const beatId of ["c-light", "d-sand", "f-plain"]) assert.notEqual(planned.scenes.find((scene) => scene.beatId === beatId)?.transitionIn?.type, "slide", `${beatId} (${seed})`);
    assert.deepEqual(typesOf(planLook(seed, "none")), typesOf(planLook(seed, "light")), `no tone is the light tone (${seed})`);
  }
});

test("every tone keeps its text at 4.5:1 or better on its own surfaces, and the caption plate stays legible on each base", () => {
  const bases = new Set<string>();
  for (const tone of TONE_NAMES) {
    const p = tonePalette(tone, color);
    bases.add(p.base);
    const ratios: Array<[string, number]> = [
      ["ink on base", contrastRatio(p.ink, p.base)],
      ["muted on base", contrastRatio(p.muted, p.base)],
      ["accent on base", contrastRatio(p.accent, p.base)],
      ["ink on card", contrastRatio(p.cardInk, p.card)],
      ["muted on card", contrastRatio(p.cardMuted, p.card)],
      ["accent on card", contrastRatio(p.cardAccent, p.card)],
      ["caption text on the plate over the base", contrastRatio(captions.textColor, mixHex(p.base, captions.plateColor, captions.plateOpacity))],
    ];
    for (const [name, ratio] of ratios) assert.ok(ratio >= 4.5 && (name !== "caption text on the plate over the base" || ratio >= captions.minContrastRatio), `${tone}: ${name} is ${ratio.toFixed(2)}:1`);
  }
  assert.equal(bases.size, TONE_NAMES.length);
  assert.equal(tonePalette(undefined, color).base, color.background);
  assert.ok(relativeLuminance(tonePalette("dark", color).base) < 0.05);
});

test("the kicker is at least 26 px at 1080p, sits in the top-left safe corner and keeps clear of every bubble corner", () => {
  const metrics = kickerMetrics(headline.fontSize, "Sample data");
  assert.ok(metrics.font >= 26);
  assert.equal(metrics.text, "SAMPLE DATA");
  const home = kickerRect(metrics, safe.rect, undefined, GAP);
  assert.deepEqual([home.x, home.y], [safe.rect.x, safe.rect.y]);
  assert.ok(kickerRect(metrics, safe.rect, tokens.pipRect("topLeft"), GAP).x >= tokens.pipRect("topLeft").x + tokens.pipRect("topLeft").w);
  for (const corner of ["topLeft", "topRight", "bottomRight", "bottomLeft"] as const) {
    assert.equal(rectsOverlap(kickerRect(metrics, safe.rect, tokens.pipRect(corner), GAP), tokens.pipRect(corner)), false, corner);
  }
});

test("rings fill the clear height; type, chips and outlines keep their minimum sizes and gaps at 1080p", () => {
  // Two rings with short labels: the clean 34 px chips and 40 px labels need room. The three-ring look is judged on stills; long labels in thin bands shrink below that and the plan flags them.
  const props = NestedRingsPropsSchema.parse({
    heading: "Where does **AI** end?",
    rings: [{ id: "ai", label: "AI" }, { id: "ml", label: "ML" }],
    chips: [{ id: "spam", label: "Spam filter", at: "ai" }, { id: "rule", label: "Approval rule", at: "outside" }],
    steps: [
      { atMs: 0, focus: "ai", show: ["spam", "rule"], note: "AI is the big umbrella" },
      { atMs: 3000, focus: "ml", note: "Not every chatbot is generative" },
    ],
  });
  const plan = planRings({ area: CLEAR, baseFont: headline.fontSize, props });
  assert.deepEqual(plan.problems, []);
  assert.ok(plan.diameter >= 0.88 * CLEAR.h, "the diagram is at least 88 % of the clear height");
  assert.ok(plan.labels.every((label) => label.font >= 40), "ring labels are at least 40 px");
  assert.ok(plan.chipFont >= 34, "chip text is at least 34 px");
  assert.ok((plan.note?.font ?? 0) >= 56 && (plan.note?.lines.every((lines) => (lines?.length ?? 0) <= 3) ?? false), "the note is at least 56 px and at most three lines");
  assert.ok((plan.heading?.fit.fontSize ?? 0) >= 72, "the heading is at least 72 px");
  assert.ok(plan.note !== undefined && plan.heading !== undefined && !rectsOverlap(plan.note.panel, plan.heading.rect), "the heading and the panel do not touch");

  const { center, radii, margin } = plan;
  const slotRect = (id: string, band: string): Rect => {
    const chip = plan.chips[id];
    const slot = chip?.slots[band];
    if (chip === undefined || slot === undefined) throw new Error(`no slot for ${id} in ${band}`);
    return { x: slot.x - chip.w / 2, y: slot.y - chip.h / 2, w: chip.w, h: chip.h };
  };
  const far = (r: Rect): number => Math.hypot(Math.max(Math.abs(r.x - center.x), Math.abs(r.x + r.w - center.x)), Math.max(Math.abs(r.y - center.y), Math.abs(r.y + r.h - center.y)));
  const near = (r: Rect): number => Math.hypot(Math.min(Math.max(center.x, r.x), r.x + r.w) - center.x, Math.min(Math.max(center.y, r.y), r.y + r.h) - center.y);
  for (const chip of props.chips ?? []) {
    for (const band of Object.keys(plan.chips[chip.id]?.slots ?? {})) {
      const rect = slotRect(chip.id, band);
      const k = props.rings.findIndex((ring) => ring.id === band);
      if (k < 0) assert.ok(near(rect) >= (radii[0] ?? 0) + margin, `${chip.id} is clear of the outer outline`);
      else {
        assert.ok(far(rect) <= (radii[k] ?? 0) - margin + 0.5, `${chip.id} keeps ${margin} px from the outline of ${band}`);
        if (k + 1 < radii.length) assert.ok(near(rect) >= (radii[k + 1] ?? 0) + margin - 0.5, `${chip.id} keeps ${margin} px from the next ring in`);
      }
    }
  }
  assert.equal(rectsOverlap(grow(slotRect("spam", "ai"), margin - 1), slotRect("rule", "outside")), false, "chips keep a gap");
  for (const corner of ["topRight", "bottomRight"] as const) {
    const keepOut = grow(tokens.pipRect(corner), GAP);
    const withBubble = planRings({ area: CLEAR, keepOut, baseFont: headline.fontSize, props });
    const boxes: Rect[] = [...(withBubble.note === undefined ? [] : [withBubble.note.panel]), ...(withBubble.heading === undefined ? [] : [withBubble.heading.rect])];
    for (const box of boxes) assert.equal(rectsOverlap(box, keepOut), false, `${corner}: the heading and the panel keep clear of the bubble`);
    for (const chip of props.chips ?? []) {
      const placed = withBubble.chips[chip.id];
      for (const slot of Object.values(placed?.slots ?? {})) {
        const rect: Rect = { x: slot.x - (placed?.w ?? 0) / 2, y: slot.y - (placed?.h ?? 0) / 2, w: placed?.w ?? 0, h: placed?.h ?? 0 };
        assert.equal(rectsOverlap(rect, keepOut), false, `${corner}: ${chip.id} keeps clear of the bubble`);
      }
    }
  }
});

test("cards-row: two to four cards span the full width, are tall, use big type and whole words", () => {
  const sample = [
    { index: "01", title: "Plan", body: "Define the job and the finish line", icon: true },
    { index: "02", title: "Build", body: "Wire the model to a few tools", icon: true },
    { index: "03", title: "Check the output", body: "Run real cases and fix the gaps", icon: true },
    { index: "04", title: "Ship", body: "Deploy it and hand it over", icon: true },
  ];
  for (const count of [2, 3, 4]) {
    const plan = planCardsRow({ region: CLEAR, baseFont: headline.fontSize, gap: GAP, heading: "Four steps to a working agent", cards: sample.slice(0, count) });
    const left = Math.min(...plan.cards.map((card) => card.rect.x));
    const right = Math.max(...plan.cards.map((card) => card.rect.x + card.rect.w));
    assert.equal(plan.cards.length, count);
    assert.ok((right - left) / CLEAR.w >= 0.8, `${count} cards span at least 80 % of the width`);
    assert.ok(plan.cards.every((card) => card.rect.h >= 0.45 * CLEAR.h && insideRect(card.rect, CLEAR)), `${count} cards are at least 45 % of the height`);
    assert.ok(plan.cards.every((card) => card.fits && card.titleFont >= 52 && card.bodyFont >= 34), `${count} cards: title 52 px, body 34 px`);
    plan.cards.forEach((card, index) => assert.equal(card.titleLines.join(" "), sample[index]?.title, `${count} cards: no word is split`));
  }
});

test("statement-lines: one or two lines are set at 72 px or more; a longer block fills the clear region", () => {
  const plan = (lines: string[], heading?: string) => planStatement({ region: CLEAR, anchorX: headline.x, maxWidth: headline.maxWidth, baseFont: headline.fontSize, heading, lines });
  for (const lines of [["Where does AI end?"], ["Pick one narrow job.", "Check every result before it ships."]]) {
    const one = plan(lines);
    assert.ok(one.fits && one.lineFont >= 72 && insideRect(one.block, CLEAR), lines.join(" / "));
  }
  const four = plan(["Plan the work.", "Run the tools.", "Verify the output.", "Ship it to the client."], "The loop every agent runs");
  assert.ok(four.fits && four.lineFont >= 72 && four.fill >= 0.4, `four lines fill ${(four.fill * 100).toFixed(0)} % of the clear area`);
});
