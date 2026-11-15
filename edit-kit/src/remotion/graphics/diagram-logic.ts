/**
 * Geometry and timing of the node diagram: an illustrated flow of large tiles (a big icon in an accent circle, a label, an optional sub),
 * thick arrows with arrowheads and label chips. Pure (no React, no remotion), so the layout minimums are unit-tested in Node
 * (tests/diagram.test.ts). Every size derives from the headline size (`baseFont`, 76 px at 1080p): at the smallest scale the label is 0.6 x,
 * the sub 0.4 x, the icon glyph 1.27 x and the edge label 0.4 x (46, 30, 97 and 30 px) and everything grows up to 1.9 x while the clear area
 * has room. 2 to 4 nodes sit in one row across about 94 % of the clear width, 5 to 7 in two rows (the second runs right to left, so a chain
 * turns back under itself), a `center` node is a hub with the other nodes in a column on each side. The heading is pinned at the region's
 * top-left, so it starts at the same place in every scene.
 */
import { estimateWidth, fitText, insideRect, rectsOverlap, revealProgress, wrapWords, type Measure, type Rect, type TextFit } from "./layout.js";
import { revealStarts, type PacingMotion } from "./pacing.js";

export interface DiagramNodeSpec {
  id: string;
  label: string;
  sub?: string | undefined;
  icon: boolean;
}
export interface DiagramEdgeSpec {
  from: string;
  to: string;
  label?: string | undefined;
}
export interface DiagramPlanInput {
  region: Rect;
  /** tokens.headline.fontSize */
  baseFont: number;
  heading?: string | undefined;
  nodes: readonly DiagramNodeSpec[];
  edges: readonly DiagramEdgeSpec[];
  /** Id of the hub node: it sits in the middle and the others around it (three nodes or more). */
  center?: string | undefined;
  measure?: Measure;
}

export interface Point {
  x: number;
  y: number;
}
export interface TileText {
  rect: Rect;
  font: number;
  lines: string[];
}
export interface TileLayout {
  id: string;
  rect: Rect;
  /** The icon sits beside the text (used when the tiles are too short for it above the text). */
  inline: boolean;
  circle: Rect | undefined;
  glyph: number;
  label: TileText;
  sub: TileText | undefined;
}
export interface ChipLayout {
  rect: Rect;
  font: number;
  lines: string[];
  padX: number;
}
export interface EdgeLayout {
  from: number;
  to: number;
  /** SVG path of the visible line; it stops where the arrowhead starts. */
  d: string;
  length: number;
  /** Points of the arrowhead polygon. */
  head: string;
  chip: ChipLayout | undefined;
}
export interface DiagramPlan {
  region: Rect;
  heading: { rect: Rect; fit: TextFit } | undefined;
  tiles: TileLayout[];
  edges: EdgeLayout[];
  /** Tiles per row ([n] one row, [4, 3] two rows, [left, 1, right] a hub with a column on each side). */
  rows: number[];
  hub: boolean;
  /** Bounding box of the tiles. */
  span: Rect;
  scale: number;
  stroke: number;
  fonts: { label: number; sub: number; chip: number; glyph: number; heading: number };
  fits: boolean;
  problems: string[];
  score: number;
}

const LABEL_LH = 1.15;
const SUB_LH = 1.3;
const SCALE_FROM = 1.9;
const SCALE_STEP = 0.05;
const SCALE_COUNT = 19;

interface Sizes {
  label: number;
  sub: number;
  chip: number;
  glyph: number;
  circle: number;
  pad: number;
  iconGap: number;
  subGap: number;
  stroke: number;
}
const sizesAt = (base: number, scale: number): Sizes => {
  const glyph = Math.round(base * 1.27 * scale);
  return {
    label: Math.round(base * 0.6 * scale),
    sub: Math.round(base * 0.4 * scale),
    chip: Math.round(base * 0.4 * Math.min(scale, 1.3)),
    glyph,
    circle: Math.round(glyph * 1.28),
    pad: Math.round(base * 0.2 * scale),
    iconGap: Math.round(base * 0.14 * scale),
    subGap: Math.round(base * 0.08 * scale),
    stroke: Math.max(5, Math.round(base * 0.105 * Math.min(scale, 1.25))),
  };
};

interface TileNeed {
  ok: boolean;
  height: number;
  labelLines: string[];
  subLines: string[];
}

/** Wrapped text and the height one tile of `width` needs; `ok` is false when a word would be split or the text needs too many lines. */
function measureTile(node: DiagramNodeSpec, width: number, z: Sizes, inline: boolean, measure: Measure): TileNeed {
  const circle = node.icon ? z.circle : 0;
  const textW = Math.max(1, inline ? width - 2 * z.pad - (circle > 0 ? circle + z.iconGap : 0) : width - 2 * z.pad);
  const labelLines = wrapWords(node.label, textW, z.label, 700, measure);
  const subLines = node.sub === undefined ? [] : wrapWords(node.sub, textW, z.sub, 500, measure);
  const widest = (text: string, font: number, weight: number): number =>
    Math.max(0, ...text.split(/\s+/).filter((word) => word !== "").map((word) => measure(word, font, weight)));
  const ok = labelLines.length <= 2 && subLines.length <= 3 && widest(node.label, z.label, 700) <= textW && (node.sub === undefined || widest(node.sub, z.sub, 500) <= textW);
  const textH = labelLines.length * z.label * LABEL_LH + (subLines.length > 0 ? z.subGap + subLines.length * z.sub * SUB_LH : 0);
  const height = inline ? 2 * z.pad + Math.max(circle, textH) : 2 * z.pad + (circle > 0 ? circle + z.iconGap : 0) + textH;
  return { ok, height: Math.ceil(height), labelLines, subLines };
}

function placeTile(node: DiagramNodeSpec, rect: Rect, need: TileNeed, z: Sizes, inline: boolean): TileLayout {
  const circle = node.icon ? z.circle : 0;
  const labelH = need.labelLines.length * z.label * LABEL_LH;
  const subH = need.subLines.length * z.sub * SUB_LH;
  const textH = labelH + (subH > 0 ? z.subGap + subH : 0);
  const iconBlock = circle > 0 ? circle + z.iconGap : 0;
  let circleRect: Rect | undefined;
  let textX: number;
  let textW: number;
  let top: number;
  if (inline) {
    const left = rect.x + z.pad;
    circleRect = circle > 0 ? { x: left, y: rect.y + (rect.h - circle) / 2, w: circle, h: circle } : undefined;
    textX = left + iconBlock;
    textW = rect.x + rect.w - z.pad - textX;
    top = rect.y + (rect.h - textH) / 2;
  } else {
    top = rect.y + (rect.h - (iconBlock + textH)) / 2;
    circleRect = circle > 0 ? { x: rect.x + (rect.w - circle) / 2, y: top, w: circle, h: circle } : undefined;
    textX = rect.x + z.pad;
    textW = rect.w - 2 * z.pad;
    top += iconBlock;
  }
  const label: TileText = { rect: { x: textX, y: top, w: textW, h: labelH }, font: z.label, lines: need.labelLines };
  const sub: TileText | undefined = subH > 0 ? { rect: { x: textX, y: top + labelH + z.subGap, w: textW, h: subH }, font: z.sub, lines: need.subLines } : undefined;
  return { id: node.id, rect, inline, circle: circleRect, glyph: z.glyph, label, sub };
}

interface ChipSize {
  w: number;
  h: number;
  lines: string[];
  padX: number;
}
function chipSize(label: string, font: number, maxTextW: number, measure: Measure): ChipSize {
  const lines = wrapWords(label, maxTextW, font, 600, measure);
  const padX = Math.round(font * 0.5);
  const padY = Math.round(font * 0.28);
  const textW = Math.ceil(Math.max(0, ...lines.map((line) => measure(line, font, 600))));
  return { w: textW + 2 * padX, h: Math.round(lines.length * font * 1.2) + 2 * padY, lines, padX };
}

const centreOf = (rect: Rect): Point => ({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 });
const grow = (rect: Rect, by: number): Rect => ({ x: rect.x - by, y: rect.y - by, w: rect.w + 2 * by, h: rect.h + 2 * by });
const holds = (rect: Rect, point: Point): boolean => point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y && point.y <= rect.y + rect.h;

interface Route {
  d: string;
  length: number;
  head: string;
  /** 21 points along the visible line, for placing the label chip. */
  points: Point[];
}

/**
 * A quadratic curve from tile `a` to tile `b`, clipped `inset` px outside both tiles and ending in an arrowhead. It is straight when
 * that crosses no other tile; otherwise it bends (alternately to either side, up to about a quarter of its length) until it clears them.
 */
function routeEdge(a: Rect, b: Rect, others: readonly Rect[], inset: number, headLen: number, headHalf: number): Route | undefined {
  const ca = centreOf(a);
  const cb = centreOf(b);
  const dist = Math.hypot(cb.x - ca.x, cb.y - ca.y);
  if (dist < 1) return undefined;
  const normal = { x: -(cb.y - ca.y) / dist, y: (cb.x - ca.x) / dist };
  const solid = others.map((rect) => grow(rect, 2));
  const outA = grow(a, inset);
  const inB = grow(b, inset);
  const steps = 160;
  let first: Route | undefined;
  for (const bend of [0, 0.2, -0.2, 0.36, -0.36, 0.52, -0.52]) {
    const control = { x: (ca.x + cb.x) / 2 + normal.x * bend * dist, y: (ca.y + cb.y) / 2 + normal.y * bend * dist };
    const at = (t: number): Point => ({
      x: (1 - t) * (1 - t) * ca.x + 2 * (1 - t) * t * control.x + t * t * cb.x,
      y: (1 - t) * (1 - t) * ca.y + 2 * (1 - t) * t * control.y + t * t * cb.y,
    });
    let t0 = -1;
    let t1 = -1;
    for (let i = 0; i <= steps; i++) {
      const point = at(i / steps);
      if (t0 < 0 && !holds(outA, point)) t0 = i / steps;
      if (t0 >= 0 && holds(inB, point)) {
        t1 = i / steps;
        break;
      }
    }
    if (t0 < 0 || t1 <= t0) continue;
    const tip = at(t1);
    let tBase = t1;
    while (tBase > t0 && Math.hypot(at(tBase).x - tip.x, at(tBase).y - tip.y) < headLen) tBase -= 1 / steps;
    tBase = Math.max(t0, tBase);
    const base = at(tBase);
    const start = at(t0);
    // The control point of the sub-curve [t0, tBase] of a quadratic Bezier curve.
    const mix = (1 - t0) * tBase + t0 * (1 - tBase);
    const q1 = {
      x: (1 - t0) * (1 - tBase) * ca.x + mix * control.x + t0 * tBase * cb.x,
      y: (1 - t0) * (1 - tBase) * ca.y + mix * control.y + t0 * tBase * cb.y,
    };
    let length = 0;
    let previous = start;
    for (let i = 1; i <= 24; i++) {
      const point = at(t0 + ((tBase - t0) * i) / 24);
      length += Math.hypot(point.x - previous.x, point.y - previous.y);
      previous = point;
    }
    const reach = Math.hypot(tip.x - base.x, tip.y - base.y);
    const dir = reach < 0.5 ? { x: (cb.x - ca.x) / dist, y: (cb.y - ca.y) / dist } : { x: (tip.x - base.x) / reach, y: (tip.y - base.y) / reach };
    const side = { x: -dir.y * headHalf, y: dir.x * headHalf };
    const fixed = (point: Point): string => `${point.x.toFixed(1)},${point.y.toFixed(1)}`;
    const route: Route = {
      d: `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} Q ${q1.x.toFixed(1)} ${q1.y.toFixed(1)} ${base.x.toFixed(1)} ${base.y.toFixed(1)}`,
      length,
      head: [tip, { x: base.x + side.x, y: base.y + side.y }, { x: base.x - side.x, y: base.y - side.y }].map(fixed).join(" "),
      points: Array.from({ length: 21 }, (_, i) => at(t0 + ((Math.max(t0, tBase) - t0) * i) / 20)),
    };
    first ??= route;
    let crosses = false;
    for (let i = 0; i <= 24 && !crosses; i++) {
      const point = at(t0 + ((t1 - t0) * i) / 24);
      crosses = solid.some((rect) => holds(rect, point));
    }
    if (!crosses) return route;
  }
  return first;
}

interface Built {
  rects: Rect[];
  needs: TileNeed[];
  rows: number[];
  chips: Array<ChipSize | undefined>;
  ok: boolean;
}

export function planNodeDiagram(input: DiagramPlanInput): DiagramPlan {
  const measure = input.measure ?? estimateWidth;
  const { region, baseFont, nodes } = input;
  const count = nodes.length;
  const problems: string[] = [];
  const indexOf = new Map(nodes.map((node, index) => [node.id, index] as const));
  const centreIndex = input.center === undefined ? -1 : (indexOf.get(input.center) ?? -1);
  const kind: "row" | "rows" | "hub" = centreIndex >= 0 && count >= 3 ? "hub" : count <= 4 ? "row" : "rows";
  const pairs: Array<{ from: number; to: number; label: string | undefined }> = [];
  for (const edge of input.edges) {
    const from = indexOf.get(edge.from);
    const to = indexOf.get(edge.to);
    if (from === undefined || to === undefined || from === to) problems.push(`the edge ${edge.from} -> ${edge.to} does not join two different nodes`);
    else pairs.push({ from, to, label: edge.label });
  }

  // Heading: pinned at the region's top-left (never centred), so it starts at the same place in every scene.
  const heading =
    input.heading === undefined
      ? undefined
      : fitText({ text: input.heading, maxWidth: region.w, maxHeight: Number.POSITIVE_INFINITY, maxFont: baseFont * (count <= 4 ? 1.3 : 1), minFont: baseFont * 0.96, weight: 700, lineHeightEm: 1.12, maxLines: 2, measure });
  if (heading !== undefined && !heading.fits) problems.push("the heading does not fit in two lines");
  const headingH = heading === undefined ? 0 : Math.round(heading.height);
  const headingGap = heading === undefined ? 0 : Math.round(baseFont * 0.5);
  const area: Rect = { x: region.x, y: region.y + headingH + headingGap, w: region.w, h: Math.max(1, region.h - headingH - headingGap) };

  const stub = Math.round(baseFont * 0.28);
  const gMin = Math.round(area.w * 0.05);
  const chipTextW = Math.round(area.w * 0.16);
  const minFill = Math.round(0.42 * region.h);
  const indexes = nodes.map((_, k) => k);

  const build = (z: Sizes, inline: boolean): Built => {
    const chips = pairs.map((pair) => (pair.label === undefined ? undefined : chipSize(pair.label, z.chip, chipTextW, measure)));
    /** Width of the widest label chip on an edge between nodes a and b (0 when there is none). */
    const wanted = (a: number, b: number): number => {
      let widest = 0;
      pairs.forEach((pair, e) => {
        const chip = chips[e];
        if (chip !== undefined && ((pair.from === a && pair.to === b) || (pair.from === b && pair.to === a))) widest = Math.max(widest, chip.w);
      });
      return widest;
    };
    const measureAll = (widthOf: (k: number) => number): TileNeed[] => nodes.map((node, k) => measureTile(node, widthOf(k), z, inline, measure));
    const tallest = (needs: TileNeed[], of: readonly number[]): number => Math.max(0, ...of.map((k) => needs[k]?.height ?? 0));
    const span = Math.round(area.w * 0.94);

    if (kind === "row") {
      const gaps = Array.from({ length: count - 1 }, (_, i) => Math.max(gMin, wanted(i, i + 1) > 0 ? wanted(i, i + 1) + 2 * stub : 0));
      const gapSum = gaps.reduce((sum, value) => sum + value, 0);
      const tileW = Math.floor((span - gapSum) / count);
      const needs = measureAll(() => tileW);
      const rowH = tallest(needs, indexes);
      // An edge that skips a node arcs over the row: room is kept above it.
      const arcH = pairs.some((pair) => Math.abs(pair.from - pair.to) > 1) ? Math.round(0.16 * Math.max(rowH, minFill)) + stub : 0;
      const tileH = Math.min(area.h - arcH, Math.max(rowH, minFill));
      const top = area.y + arcH + Math.round((area.h - arcH - tileH) / 2);
      let x = area.x + Math.round((area.w - (count * tileW + gapSum)) / 2);
      const rects = nodes.map((_, k) => {
        const rect = { x, y: top, w: tileW, h: tileH };
        x += tileW + (gaps[k] ?? 0);
        return rect;
      });
      return { rects, needs, rows: [count], chips, ok: needs.every((need) => need.ok) && rowH <= area.h - arcH };
    }

    if (kind === "rows") {
      const c1 = Math.ceil(count / 2);
      const rowOf = (k: number): number => (k < c1 ? 0 : 1);
      const colOf = (k: number): number => (k < c1 ? k : c1 - 1 - (k - c1));
      let gap = gMin;
      let vGap = Math.round(baseFont * 0.4);
      pairs.forEach((pair, e) => {
        const chip = chips[e];
        if (chip === undefined) return;
        if (rowOf(pair.from) === rowOf(pair.to)) gap = Math.max(gap, chip.w + 2 * stub);
        else vGap = Math.max(vGap, chip.h + 2 * stub);
      });
      const tileW = Math.floor((span - (c1 - 1) * gap) / c1);
      const needs = measureAll(() => tileW);
      const rowH = tallest(needs, indexes);
      const availH = Math.floor((area.h - vGap) / 2);
      const tileH = Math.min(availH, Math.max(rowH, Math.round(0.3 * region.h)));
      const x0 = area.x + Math.round((area.w - (c1 * tileW + (c1 - 1) * gap)) / 2);
      const top = area.y + Math.round((area.h - (2 * tileH + vGap)) / 2);
      const rects = nodes.map((_, k) => ({ x: x0 + colOf(k) * (tileW + gap), y: top + rowOf(k) * (tileH + vGap), w: tileW, h: tileH }));
      return { rects, needs, rows: [c1, count - c1], chips, ok: needs.every((need) => need.ok) && rowH <= availH };
    }

    const spokes = indexes.filter((k) => k !== centreIndex);
    const left = spokes.slice(0, Math.ceil(spokes.length / 2));
    const right = spokes.slice(left.length);
    let gap = gMin;
    pairs.forEach((_, e) => {
      const chip = chips[e];
      if (chip !== undefined) gap = Math.max(gap, chip.w + 2 * stub);
    });
    const unit = Math.floor((span - 2 * gap) / 3.08);
    const hubW = Math.floor(unit * 1.08);
    const needs = measureAll((k) => (k === centreIndex ? hubW : unit));
    const rowGap = Math.round(baseFont * 0.3);
    const availH = Math.floor((area.h - (left.length - 1) * rowGap) / left.length);
    const spokeNeed = tallest(needs, spokes);
    const hubNeed = tallest(needs, [centreIndex]);
    const spokeH = Math.min(availH, Math.max(spokeNeed, Math.round(0.28 * region.h)));
    const hubH = Math.min(area.h, Math.max(hubNeed, minFill));
    const x0 = area.x + Math.round((area.w - (2 * unit + hubW + 2 * gap)) / 2);
    const rects: Rect[] = nodes.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
    const stack = (list: readonly number[], x: number): void => {
      const total = list.length * spokeH + (list.length - 1) * rowGap;
      list.forEach((k, i) => {
        rects[k] = { x, y: area.y + Math.round((area.h - total) / 2) + i * (spokeH + rowGap), w: unit, h: spokeH };
      });
    };
    stack(left, x0);
    stack(right, x0 + unit + gap + hubW + gap);
    rects[centreIndex] = { x: x0 + unit + gap, y: area.y + Math.round((area.h - hubH) / 2), w: hubW, h: hubH };
    return { rects, needs, rows: [left.length, 1, right.length], chips, ok: needs.every((need) => need.ok) && spokeNeed <= availH && hubNeed <= area.h };
  };

  // The icon above the text is the look: it is kept as long as any scale fits; beside the text is the fallback for short tiles.
  const scales = Array.from({ length: SCALE_COUNT }, (_, i) => Math.round((SCALE_FROM - i * SCALE_STEP) * 100) / 100);
  let chosen: { z: Sizes; built: Built; inline: boolean; scale: number } | undefined;
  for (const inline of [false, true]) {
    for (const scale of scales) {
      const z = sizesAt(baseFont, scale);
      const built = build(z, inline);
      if (built.ok) {
        chosen = { z, built, inline, scale };
        break;
      }
    }
    if (chosen !== undefined) break;
  }
  if (chosen === undefined) {
    const z = sizesAt(baseFont, 1);
    chosen = { z, built: build(z, false), inline: false, scale: 1 };
    problems.push("the nodes do not fit at the minimum type sizes; use fewer nodes or shorter text");
  }
  const { z, built, inline } = chosen;

  const tiles = nodes.map((node, k) => placeTile(node, built.rects[k] as Rect, built.needs[k] as TileNeed, z, inline));
  const inset = Math.round(baseFont * 0.13);
  const headLen = Math.round(z.stroke * 3.4);
  const headHalf = Math.round(z.stroke * 1.9);
  const edges: EdgeLayout[] = [];
  const taken: Rect[] = [];
  pairs.forEach((pair, e) => {
    const from = built.rects[pair.from] as Rect;
    const to = built.rects[pair.to] as Rect;
    const route = routeEdge(from, to, built.rects.filter((_, k) => k !== pair.from && k !== pair.to), inset, headLen, headHalf);
    if (route === undefined) return;
    const size = built.chips[e];
    let chip: ChipLayout | undefined;
    if (size !== undefined) {
      const rectAt = (point: Point): Rect => ({ x: Math.round(point.x - size.w / 2), y: Math.round(point.y - size.h / 2), w: size.w, h: size.h });
      for (const i of [10, 9, 11, 8, 12, 7, 13, 6, 14, 5, 15]) {
        const point = route.points[i];
        if (point === undefined) continue;
        const rect = rectAt(point);
        if (built.rects.every((tile) => !rectsOverlap(rect, grow(tile, 4))) && taken.every((other) => !rectsOverlap(rect, grow(other, 4))) && insideRect(rect, region)) {
          chip = { rect, font: z.chip, lines: size.lines, padX: size.padX };
          break;
        }
      }
      if (chip === undefined) {
        problems.push(`the label "${pair.label ?? ""}" does not fit beside its arrow`);
        chip = { rect: rectAt(route.points[10] ?? centreOf(from)), font: z.chip, lines: size.lines, padX: size.padX };
      }
      taken.push(chip.rect);
    }
    edges.push({ from: pair.from, to: pair.to, d: route.d, length: route.length, head: route.head, chip });
  });

  const minX = Math.min(...tiles.map((tile) => tile.rect.x));
  const minY = Math.min(...tiles.map((tile) => tile.rect.y));
  const maxX = Math.max(...tiles.map((tile) => tile.rect.x + tile.rect.w));
  const maxY = Math.max(...tiles.map((tile) => tile.rect.y + tile.rect.h));
  const fits = problems.length === 0;
  return {
    region,
    heading: heading === undefined ? undefined : { rect: { x: region.x, y: region.y, w: region.w, h: headingH }, fit: heading },
    tiles,
    edges,
    rows: built.rows,
    hub: kind === "hub",
    span: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
    scale: chosen.scale,
    stroke: z.stroke,
    fonts: { label: z.label, sub: z.sub, chip: z.chip, glyph: z.glyph, heading: heading?.fontSize ?? 0 },
    fits,
    problems,
    score: (fits ? 1_000_000 : 0) + tiles.reduce((sum, tile) => sum + tile.rect.w * tile.rect.h, 0),
  };
}

// ---- timing -------------------------------------------------------------------------------------------------

export interface DiagramTiming {
  nodeStarts: number[];
  edgeStarts: number[];
  edgeFrames: number;
  entranceFrames: number;
  /** Frame the newest node's emphasis starts to release (one hold before the layer ends); undefined without a duration. */
  settleStart: number | undefined;
  settleFrames: number;
}

/** Nodes enter in `nodes` order, spread over the layer (the last one about one hold before its end); an edge draws once both of its endpoints are on the page. */
export function diagramTiming(count: number, ends: ReadonlyArray<readonly [number, number]>, durationFrames: number | undefined, motion: PacingMotion): DiagramTiming {
  const entrance = Math.max(1, motion.entranceFrames);
  const nodeStarts = revealStarts(count, durationFrames, motion, { first: entrance, tail: entrance * 2 });
  return {
    nodeStarts,
    edgeStarts: ends.map(([from, to]) => Math.max(nodeStarts[from] ?? 0, nodeStarts[to] ?? 0) + Math.round(entrance * 0.7)),
    edgeFrames: Math.max(1, Math.round(entrance * 1.4)),
    entranceFrames: entrance,
    settleStart: durationFrames === undefined ? undefined : Math.max(0, durationFrames - motion.holdFrames),
    settleFrames: Math.max(1, Math.round(motion.staggerFrames * 0.8)),
  };
}

const smooth = (t: number): number => t * t * (3 - 2 * t);

/** 0..1 emphasis of node `index`: rises as it enters, settles when the next node enters (the last one at the end of the scene). */
export function diagramEmphasis(frame: number, timing: DiagramTiming, index: number): number {
  const appear = smooth(revealProgress(frame, timing.nodeStarts[index] ?? 0, timing.entranceFrames));
  const next = timing.nodeStarts[index + 1] ?? timing.settleStart;
  const fade = next === undefined ? 0 : smooth(revealProgress(frame, next, timing.settleFrames));
  return appear * (1 - fade);
}
