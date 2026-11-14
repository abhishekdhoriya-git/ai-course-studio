import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseComponentProps } from "../src/catalog/props.js";
import { loadPreset } from "../src/preset/load.js";
import { PIP_CORNERS, resolveTokens, type Canvas, type PipCorner, type ResolvedTokens } from "../src/preset/resolve.js";
import { DEMO_SCENES } from "../src/remotion/graphics/demo-scenes.js";
import {
  accentWords,
  bestPlan,
  clearRegions,
  estimateWidth,
  fitStagger,
  fitText,
  insideRect,
  lineStarts,
  mixHex,
  planCardsRow,
  planStatement,
  planTitle,
  plainText,
  rectsOverlap,
  revealProgress,
  staggerStarts,
  wordStarts,
  wrapWords,
  type CardSpec,
} from "../src/remotion/graphics/layout.js";

const preset = await loadPreset(fileURLToPath(new URL("../presets/ref-agents-course/style-spec.json", import.meta.url)));
const CANVASES: Canvas[] = [
  { width: 1920, height: 1080, fps: 30 },
  { width: 1280, height: 720, fps: 30 },
  { width: 640, height: 360, fps: 25 },
];
const CORNERS: Array<PipCorner | undefined> = [undefined, ...PIP_CORNERS];

const HEADING = "A headline that is intentionally very long so we can check that shrinking keeps every word visible inside the safe area";
const PILL = "A pill label of 24 chars";
const TITLE_40 = "Observability for every single tool call";
const BODY_90 = "Write the job in one sentence, list what it may touch and say what done means. Extra bits!";
const LINE_120 = "Real scripts rarely fit one tidy line, so the longest sentence wraps and the type shrinks to keep the block clear.";
const extremeCards = (count: number): CardSpec[] => Array.from({ length: count }, (_, index) => ({ index: `0${index + 1}`, title: TITLE_40, body: BODY_90, icon: true }));

function areas(tokens: ResolvedTokens, corner: PipCorner | undefined) {
  const gap = Math.round(tokens.canvas.width * 0.02);
  const bubble = corner === undefined ? undefined : tokens.pipRect(corner);
  return { gap, bubble, regions: clearRegions(tokens.safe.rect, bubble, gap) };
}

test("the documented extremes really are the schema maxima", () => {
  assert.equal(TITLE_40.length, 40);
  assert.ok(BODY_90.length <= 90 && BODY_90.length >= 85);
  assert.ok(LINE_120.length <= 120 && LINE_120.length >= 110);
  assert.ok(HEADING.length <= 160 && PILL.length <= 24);
});

test("clear regions never touch the bubble, whatever the corner or canvas", () => {
  for (const canvas of CANVASES) {
    const tokens = resolveTokens(preset, canvas);
    for (const corner of CORNERS) {
      const { bubble, regions } = areas(tokens, corner);
      assert.ok(regions.length >= 1);
      for (const region of regions) {
        assert.ok(insideRect(region, tokens.safe.rect, 0), `${canvas.width}x${canvas.height} ${corner}: region inside the safe rectangle`);
        if (bubble !== undefined) assert.equal(rectsOverlap(region, bubble), false, `${canvas.width}x${canvas.height} ${corner}: region overlaps the bubble`);
      }
    }
  }
});

test("cards-row: every card and the heading stay in the clear region (2-6 cards, maximum text, all corners)", () => {
  for (const canvas of CANVASES) {
    const tokens = resolveTokens(preset, canvas);
    const exact = canvas.width >= 1280;
    for (const corner of CORNERS) {
      const { gap, bubble, regions } = areas(tokens, corner);
      for (let count = 2; count <= 6; count++) {
        const plans = regions.map((region) => planCardsRow({ region, baseFont: tokens.headline.fontSize, gap, heading: HEADING, pill: PILL, cards: extremeCards(count) }));
        for (const plan of plans) {
          assert.equal(plan.cards.length, count);
          const rects = [...plan.cards.map((card) => card.rect), ...(plan.headingRect === undefined ? [] : [plan.headingRect])];
          for (const rect of rects) {
            assert.ok(insideRect(rect, plan.region), `${canvas.width} ${corner} ${count} cards: inside region`);
            if (bubble !== undefined) assert.equal(rectsOverlap(rect, bubble), false, `${canvas.width} ${corner} ${count} cards: overlaps the bubble`);
          }
        }
        if (exact) assert.ok(bestPlan(plans).cards.every((card) => card.fits), `${canvas.width} ${corner} ${count} cards: text fits`);
      }
    }
  }
});

test("cards-row: four cards without a bubble form one centred row with equal gaps", () => {
  const tokens = resolveTokens(preset, CANVASES[0] as Canvas);
  const { gap, regions } = areas(tokens, undefined);
  const region = regions[0];
  assert.ok(region !== undefined);
  const plan = planCardsRow({ region, baseFont: tokens.headline.fontSize, gap, heading: "Four steps", pill: "~45 min", cards: extremeCards(4).map((card) => ({ ...card, title: "Plan", body: "Define the job" })) });
  assert.deepEqual(plan.rows, [4]);
  const rects = plan.cards.map((card) => card.rect);
  const first = rects[0];
  const last = rects[3];
  assert.ok(first !== undefined && last !== undefined && rects.length === 4);
  assert.ok(rects.every((rect) => rect.w === first.w && rect.y === first.y));
  const gaps = rects.slice(1).map((rect, index) => rect.x - ((rects[index]?.x ?? 0) + (rects[index]?.w ?? 0)));
  assert.ok(gaps.every((value) => value === gaps[0]));
  const centre = first.x + (last.x + last.w - first.x) / 2;
  assert.ok(Math.abs(centre - tokens.canvas.width / 2) <= 2);
});

test("statement-lines and title-kinetic: maximum text fits the clear region and never meets the bubble", () => {
  for (const canvas of CANVASES) {
    const tokens = resolveTokens(preset, canvas);
    const exact = canvas.width >= 1280;
    for (const corner of CORNERS) {
      const { bubble, regions } = areas(tokens, corner);
      const statements = regions.map((region) => planStatement({ region, anchorX: tokens.headline.x, maxWidth: tokens.headline.maxWidth, baseFont: tokens.headline.fontSize, heading: HEADING, lines: Array.from({ length: 6 }, () => LINE_120) }));
      const titles = regions.flatMap((region) => (["center", "left"] as const).map((align) => planTitle({ region, align, anchorX: tokens.headline.x, maxWidth: tokens.headline.maxWidth, baseFont: tokens.headline.fontSize, text: HEADING.repeat(1), subtitle: HEADING })));
      for (const plan of [bestPlan(statements)]) {
        const rects = [...plan.lines.map((line) => line.rect), ...(plan.headingRect === undefined ? [] : [plan.headingRect])];
        for (const rect of rects) {
          assert.ok(insideRect(rect, plan.region), `${canvas.width} ${corner}: statement inside region`);
          if (bubble !== undefined) assert.equal(rectsOverlap(rect, bubble), false);
        }
      }
      for (const plan of [bestPlan(titles)]) {
        for (const rect of [plan.headRect, ...(plan.subRect === undefined ? [] : [plan.subRect])]) {
          assert.ok(insideRect(rect, plan.region), `${canvas.width} ${corner}: title inside region`);
          if (bubble !== undefined) assert.equal(rectsOverlap(rect, bubble), false);
        }
      }
      if (exact) {
        assert.ok(bestPlan(statements).fits, `${canvas.width} ${corner}: statement fits`);
        assert.ok(bestPlan(titles).head.fits, `${canvas.width} ${corner}: headline fits`);
      }
    }
  }
});

test("text fitting: an over-long unbroken word is split instead of overflowing, and shrinking stays within limits", () => {
  const word = "W".repeat(40);
  const lines = wrapWords(word, 300, 40, 700);
  assert.ok(lines.length >= 2 && lines.every((line) => estimateWidth(line, 40, 700) <= 300));
  const fit = fitText({ text: LINE_120, maxWidth: 600, maxHeight: 200, maxFont: 80, minFont: 20, weight: 700, lineHeightEm: 1.2 });
  assert.ok(fit.fontSize < 80 && fit.fontSize >= 20 && fit.height <= 200.5 && fit.fits);
  const hopeless = fitText({ text: LINE_120, maxWidth: 100, maxHeight: 10, maxFont: 40, minFont: 20, weight: 700 });
  assert.equal(hopeless.fontSize, 20);
  assert.equal(hopeless.fits, false);
});

test("entrance and stagger timing", () => {
  const motion = { entranceFrames: 5, staggerFrames: 12 };
  assert.deepEqual(staggerStarts(4, 5, 12), [5, 17, 29, 41]);
  assert.equal(revealProgress(0, 5, 10), 0);
  assert.equal(revealProgress(10, 5, 10), 0.5);
  assert.equal(revealProgress(99, 5, 10), 1);
  assert.equal(fitStagger(4, 300, motion), 12);
  assert.equal(fitStagger(6, 60, motion), 6);
  assert.equal(fitStagger(1, 10, motion), 12);
  assert.deepEqual(lineStarts(3, 210, motion, 10), [10, 58, 106]);
  const tight = lineStarts(6, 60, motion, 0);
  assert.ok((tight[5] ?? 0) + motion.entranceFrames <= 60 * 0.9);
  assert.deepEqual(wordStarts(8, undefined, motion), [0, 3, 6, 9, 12, 15, 18, 21]);
  assert.equal(wordStarts(8, 30, motion)[7], 7);
});

test("accent splitting keeps flags per word and glued runs", () => {
  assert.deepEqual(
    accentWords("The **biggest** problem? Everyone says:").map((word) => [word.word, word.accent, word.spaceBefore]),
    [["The", false, false], ["biggest", true, true], ["problem?", false, true], ["Everyone", false, true], ["says:", false, true]],
  );
  assert.deepEqual(accentWords("**two words** then").map((word) => [word.word, word.accent]), [["two", true], ["words", true], ["then", false]]);
  assert.deepEqual(accentWords("un**believ**able").map((word) => [word.word, word.accent, word.spaceBefore]), [["un", false, false], ["believ", true, false], ["able", false, false]]);
  assert.equal(plainText("Today's **mini-course**"), "Today's mini-course");
  assert.equal(mixHex("#000000", "#ffffff", 0.5), "#808080");
});

test("every demo scene's props parse with the catalogue schema", () => {
  assert.ok(DEMO_SCENES.length >= 8);
  for (const scene of DEMO_SCENES) {
    const result = parseComponentProps(scene.graphic.componentId, scene.graphic.props);
    assert.ok(result.ok, `${scene.sceneId}: ${result.ok ? "" : result.message}`);
  }
});
