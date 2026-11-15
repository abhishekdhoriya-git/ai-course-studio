import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseComponentProps } from "../src/catalog/props.js";
import { parseEditInput } from "../src/inputs/edit-input.js";
import { parseCaptionWords } from "../src/inputs/words-schema.js";
import { planEdit } from "../src/plan/plan.js";
import { loadPreset } from "../src/preset/load.js";
import { resolveTokens } from "../src/preset/resolve.js";
import { planNodeDiagram, type DiagramNodeSpec } from "../src/remotion/graphics/diagram-logic.js";
import { insideRect, planCardsRow, planStatement, planTitle, rectsOverlap, type Rect } from "../src/remotion/graphics/layout.js";
import { kickerMetrics } from "../src/remotion/graphics/tones.js";

const PRESET_FILE = fileURLToPath(new URL("../presets/ref-agents-course/style-spec.json", import.meta.url));
const preset = await loadPreset(PRESET_FILE);
const tokens = resolveTokens(preset, { width: 1920, height: 1080, fps: 30 });
const { canvas, captions, headline, safe } = tokens;
const GAP = Math.round(canvas.width * 0.02);
const RESERVE = kickerMetrics(headline.fontSize, "X").reserve;
/** The clear area of every 1080p scene: the safe rectangle below the kicker band and above the caption plate. */
const plate = canvas.height - captions.offset - captions.maxHeight - Math.round(headline.fontSize * 0.3);
const CLEAR: Rect = { x: safe.rect.x, y: safe.rect.y + RESERVE, w: safe.rect.w, h: plate - safe.rect.y - RESERVE };

test("node-diagram takes the scene tone and a kicker like the other graphic components; bad values are refused", () => {
  const nodes = [{ id: "a", label: "A", icon: "brain" }, { id: "b", label: "B" }];
  const ok = (extra: Record<string, unknown>): boolean => parseComponentProps("node-diagram", { nodes, edges: [{ from: "a", to: "b", label: "yes" }], ...extra }).ok;
  assert.ok(ok({ tone: "dark", kicker: "Four tools", heading: "A **fixed** rule", center: "a", style: "sketch" }));
  assert.equal(ok({ tone: "neon" }), false);
  assert.equal(ok({ kicker: "" }), false);
  assert.equal(ok({ kicker: "x".repeat(33) }), false);
});

test("a diagram beat plans to a node-diagram scene that carries the beat's tone, kicker and heading", () => {
  const input = parseEditInput({
    schema: "edit-input.v2",
    inputId: "diagram-input",
    title: "Diagram",
    language: "en",
    origin: "fixture",
    presenter: { mode: "placeholder" },
    narration: { wavPath: "n.wav", wordsPath: "n.words.json" },
    beats: [
      {
        beatId: "tools",
        role: "diagram",
        bubble: "none",
        tone: "blue",
        kicker: "Four tools",
        headline: "A **fixed rule** decides",
        diagram: { nodes: [{ id: "a", label: "Request", icon: "receipt" }, { id: "b", label: "Rule", icon: "scale" }], edges: [{ from: "a", to: "b", label: "yes" }] },
      },
    ],
  });
  const words = Array.from({ length: 12 }, (_, index) => ({ text: `word${index}`, startMs: 200 + index * 400, endMs: 500 + index * 400 }));
  const last = words[words.length - 1];
  const narration = parseCaptionWords({ schema: "caption-words.v1", language: "en", durationMs: (last?.endMs ?? 0) + 300, words, beats: [{ beatId: "tools", startMs: 200, endMs: last?.endMs ?? 0, text: words.map((word) => word.text).join(" ") }] });
  const result = planEdit({ input, words: narration, preset, presetPath: "preset.json", narrationPath: "n.wav" });
  const layer = result.job.timeline.scenes[0]?.layers.find((item) => item.source.type === "component" && item.source.componentId === "node-diagram");
  const props = (layer?.source as unknown as { props?: Record<string, unknown> } | undefined)?.props;
  assert.ok(props !== undefined, "the first scene has a node-diagram layer");
  assert.equal(props["tone"], "blue");
  assert.equal(props["kicker"], "Four tools");
  assert.equal(props["heading"], "A **fixed rule** decides");
  assert.ok(parseComponentProps("node-diagram", props).ok);
});

const LABELS = ["Request", "Rule", "Review", "Approve", "Notify", "Archive", "Report"];
/** `count` tiles with an icon; one short sub on every other tile while there is room for it (four or fewer). */
const content = (count: number): DiagramNodeSpec[] => LABELS.slice(0, count).map((label, index) => ({ id: `n${index}`, label, sub: count <= 4 && index % 2 === 0 ? "One short line" : undefined, icon: true }));
const chain = (count: number) => Array.from({ length: count - 1 }, (_, index) => ({ from: `n${index}`, to: `n${index + 1}`, ...(index === 0 ? { label: "yes" } : {}) }));

test("node diagram, 2 to 7 nodes: type and icon minimums, a row that fills the clear area, no overlap, the heading pinned top-left", () => {
  for (let count = 2; count <= 7; count++) {
    const where = `${count} nodes`;
    const plan = planNodeDiagram({ region: CLEAR, baseFont: headline.fontSize, heading: "Four tools, one idea", nodes: content(count), edges: chain(count) });
    assert.deepEqual(plan.problems, [], where);
    const { fonts } = plan;
    assert.ok(fonts.label >= 44 && fonts.sub >= 30 && fonts.chip >= 30 && fonts.glyph >= 96 && fonts.heading >= 72, `${where}: ${JSON.stringify(fonts)}`);
    assert.deepEqual([plan.heading?.rect.x, plan.heading?.rect.y], [CLEAR.x, CLEAR.y], `${where}: the heading is pinned at the top-left of the clear area`);
    plan.tiles.forEach((tile, index) => {
      assert.ok(insideRect(tile.rect, CLEAR), `${where}: ${tile.id} stays inside the clear area`);
      for (const other of plan.tiles.slice(index + 1)) assert.equal(rectsOverlap(tile.rect, other.rect), false, `${where}: ${tile.id} and ${other.id} overlap`);
      for (const edge of plan.edges) if (edge.chip !== undefined) assert.equal(rectsOverlap(edge.chip.rect, tile.rect), false, `${where}: an edge label covers ${tile.id}`);
    });
    if (count <= 4) {
      assert.deepEqual(plan.rows, [count], where);
      assert.ok(plan.span.w >= 0.85 * CLEAR.w, `${where}: the row spans ${plan.span.w} of ${CLEAR.w} px`);
      assert.ok(plan.span.h >= 0.4 * CLEAR.h, `${where}: the row is ${plan.span.h} of ${CLEAR.h} px tall`);
      assert.equal(new Set(plan.tiles.map((tile) => tile.rect.y)).size, 1, `${where}: one row`);
    } else assert.deepEqual(plan.rows, [Math.ceil(count / 2), Math.floor(count / 2)], where);
  }
  const hub = planNodeDiagram({ region: CLEAR, baseFont: headline.fontSize, nodes: content(5), edges: [1, 2, 3, 4].map((index) => ({ from: "n0", to: `n${index}` })), center: "n0" });
  const middle = hub.tiles[0]?.rect;
  assert.ok(hub.hub && hub.fits && middle !== undefined);
  assert.deepEqual(hub.rows, [2, 1, 2]);
  assert.ok(Math.abs(middle.x + middle.w / 2 - (CLEAR.x + CLEAR.w / 2)) <= 0.02 * CLEAR.w, "the hub is in the middle");
});

test("title, statement and cards fill the clear area: short text is large and centred, cards span it, the heading is never smaller than a card title", () => {
  const centred = (top: number, height: number): boolean => Math.abs(top + height / 2 - (CLEAR.y + CLEAR.h / 2)) <= 0.03 * CLEAR.h;
  const title = planTitle({ region: CLEAR, align: "center", anchorX: headline.x, maxWidth: headline.maxWidth, baseFont: headline.fontSize, text: "Where does AI end?", subtitle: "A map of the terms you hear every day" });
  const bottom = title.subRect === undefined ? title.headRect.y + title.headRect.h : title.subRect.y + title.subRect.h;
  assert.ok(bottom - title.headRect.y >= 0.6 * CLEAR.h, "a short title fills at least 60 % of the clear height");
  assert.ok(centred(title.headRect.y, bottom - title.headRect.y), "the title block is centred in the clear area");
  const statement = planStatement({ region: CLEAR, anchorX: headline.x, maxWidth: headline.maxWidth, baseFont: headline.fontSize, lines: ["Always check the output."] });
  assert.ok(statement.block.h >= 0.6 * CLEAR.h, "a short statement fills at least 60 % of the clear height");
  assert.ok(centred(statement.block.y, statement.block.h), "the statement block is centred in the clear area");
  for (const count of [2, 3]) {
    const cards = [
      { index: "01", title: "A model", body: "Reads the task", icon: true },
      { index: "02", title: "Some tools", body: "Search and code", icon: true },
      { index: "03", title: "A loop", body: "Act and check", icon: true },
    ].slice(0, count);
    const plan = planCardsRow({ region: CLEAR, baseFont: headline.fontSize, gap: GAP, heading: "What an agent needs", cards });
    const first = plan.cards[0]?.rect;
    const lastCard = plan.cards[count - 1]?.rect;
    assert.ok(first !== undefined && lastCard !== undefined && plan.heading !== undefined && plan.headingRect !== undefined);
    assert.ok(lastCard.x + lastCard.w - first.x >= 0.85 * CLEAR.w, `${count} cards span at least 85 % of the clear width`);
    for (const card of plan.cards) {
      assert.ok(card.rect.h >= 0.5 * CLEAR.h, `${count} cards are at least half the clear height`);
      assert.ok(card.stacked && card.glyph >= 96, `${count} cards: the icon is a stacked glyph of at least 96 px`);
      assert.ok(plan.heading.fontSize >= card.titleFont, "the heading is never smaller than a card title");
    }
    assert.deepEqual([plan.headingRect.x, plan.headingRect.y], [CLEAR.x, CLEAR.y], "the heading is pinned at the top-left of the clear area");
  }
});
