/**
 * Pure logic of the nested-rings graphic: no React and no remotion import, so the step fold, the animation timeline and the layout
 * are unit-tested in Node (tests/rings.test.ts). The component (NestedRings.tsx) only draws what this module returns.
 *
 * Three layers, all pure functions of (props, time):
 *  1. `ringsStateAt(props, ms)`: the discrete state after folding every step at or before `ms`.
 *  2. `ringsLook(...)`: the same state as continuous values (reveal, emphasis, chip opacity and position, notes) with eased transitions.
 *  3. `planRings(...)`: the geometry (radii, labels, chip slots, note column, callouts) for a canvas, independent of time.
 */
import type { NestedRingsProps } from "../../catalog/props.js";
import { estimateWidth, fitText, wrapWords, type Measure, type Rect, type TextFit } from "./layout.js";

export type RingsProps = NestedRingsProps;
type Step = RingsProps["steps"][number];

// ---- discrete state ------------------------------------------------------------------------------------------

export interface ChipState {
  shown: boolean;
  /** A ring id or "outside". */
  at: string;
}
export interface RingsState {
  /** Index of the latest step at or before the time (-1 before the first). */
  stepIndex: number;
  /** A ring id, "all" or "none". */
  focus: string;
  /** How many rings (outermost first) have been revealed. */
  visibleRings: number;
  chips: Record<string, ChipState>;
  /** The note of the current step only. */
  note: string | undefined;
}

const ringIndexOf = (props: RingsProps, id: string): number => props.rings.findIndex((ring) => ring.id === id);

/** Before any step: nothing lit. A chip that no step shows is there from the start; one that some step shows starts hidden. With no focus step at all every ring is visible. */
export function initialRingsState(props: RingsProps): RingsState {
  const everShown = new Set(props.steps.flatMap((step) => step.show ?? []));
  const unfocused = props.steps.every((step) => step.focus === undefined || step.focus === "none");
  return {
    stepIndex: -1,
    focus: "none",
    visibleRings: unfocused ? props.rings.length : 0,
    chips: Object.fromEntries((props.chips ?? []).map((chip) => [chip.id, { shown: !everShown.has(chip.id), at: chip.at }])),
    note: undefined,
  };
}

/** One step applied on top of a state (the input is not modified). A ring is revealed the first time it or an inner ring is focused, or "all" is used. */
export function applyRingsStep(props: RingsProps, state: RingsState, step: Step, index: number): RingsState {
  const chips: Record<string, ChipState> = Object.fromEntries(Object.entries(state.chips).map(([id, chip]) => [id, { ...chip }]));
  for (const id of step.show ?? []) {
    const chip = chips[id];
    if (chip !== undefined) chip.shown = true;
  }
  for (const id of step.hide ?? []) {
    const chip = chips[id];
    if (chip !== undefined) chip.shown = false;
  }
  for (const move of step.move ?? []) {
    const chip = chips[move.chip];
    if (chip !== undefined) chip.at = move.to;
  }
  let { focus, visibleRings } = state;
  if (step.focus !== undefined) {
    focus = step.focus;
    if (focus === "all") visibleRings = props.rings.length;
    else if (focus !== "none") visibleRings = Math.max(visibleRings, ringIndexOf(props, focus) + 1);
  }
  return { stepIndex: index, focus, visibleRings, chips, note: step.note };
}

/** The folded state at `ms` (layer time): every step with atMs <= ms applied in order. */
export function ringsStateAt(props: RingsProps, ms: number): RingsState {
  let state = initialRingsState(props);
  for (const [index, step] of props.steps.entries()) {
    if (step.atMs > ms) break;
    state = applyRingsStep(props, state, step, index);
  }
  return state;
}

/** A chip is drawn when some step has shown it and its band exists (rings still hidden hold no chips). */
const chipVisible = (props: RingsProps, state: RingsState, id: string): boolean => {
  const chip = state.chips[id];
  return chip !== undefined && chip.shown && (chip.at === "outside" || ringIndexOf(props, chip.at) < state.visibleRings);
};

// ---- animation -----------------------------------------------------------------------------------------------

export interface RingsMotion {
  /** A ring growing in, and a chip or note entering. */
  enterMs: number;
  /** Focus hand-over (dim <-> lit). */
  fadeMs: number;
  /** A chip gliding into another band. */
  moveMs: number;
  /** Gap between rings revealed by the same step (outside in). */
  ringStaggerMs: number;
  /** A note leaving ahead of the next step. */
  exitMs: number;
}

/** Durations in ms derived from the preset's motion tokens (frames at the canvas fps). */
export function ringsMotion(motion: { entranceFrames: number; staggerFrames: number }, fps: number): RingsMotion {
  const frame = 1000 / fps;
  return {
    enterMs: Math.round(motion.entranceFrames * 2 * frame),
    fadeMs: Math.round(motion.staggerFrames * 0.8 * frame),
    moveMs: Math.round(motion.staggerFrames * 2.2 * frame),
    ringStaggerMs: Math.round(motion.staggerFrames * 0.5 * frame),
    exitMs: Math.round(motion.entranceFrames * frame),
  };
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
export type Ease = (progress: number) => number;

/**
 * A value that moves to each event's target when the event time passes, over `durationMs`, eased. A new event interrupts a running
 * transition from where it currently is, so nothing jumps.
 */
export function animate(initial: number, events: ReadonlyArray<{ t: number; v: number }>, ms: number, durationMs: number, ease: Ease): number {
  let from = initial;
  let to = initial;
  let start = Number.NEGATIVE_INFINITY;
  const at = (time: number): number => (start === Number.NEGATIVE_INFINITY ? to : from + (to - from) * ease(clamp01((time - start) / Math.max(1, durationMs))));
  for (const event of events) {
    if (event.t > ms) break;
    from = at(event.t);
    to = event.v;
    start = event.t;
  }
  return at(ms);
}

interface ChipTrack {
  baselineVisible: boolean;
  baselineBand: string;
  visible: Array<{ t: number; v: number }>;
  band: Array<{ t: number; band: string }>;
}
export interface RingsTimeline {
  /** The state at the first frame: everything in it is simply there (no entrance), so a scene can repeat the previous scene's end state across a cut. */
  baseline: RingsState;
  /** Per ring: when its reveal starts (-Infinity = there from the first frame, Infinity = never). */
  ringStart: number[];
  /** Per ring: emphasis events (0 dim, 1 neutral, 2 lit). */
  emphasis: Array<Array<{ t: number; v: number }>>;
  chips: Record<string, ChipTrack>;
  after: RingsState[];
}

const emphasisFor = (focus: string, ringId: string): number => (focus === ringId ? 2 : focus === "all" ? 1 : 0);

export function ringsTimeline(props: RingsProps, motion: RingsMotion): RingsTimeline {
  const initial = initialRingsState(props);
  const after: RingsState[] = [];
  let state = initial;
  for (const [index, step] of props.steps.entries()) {
    state = applyRingsStep(props, state, step, index);
    after.push(state);
  }
  const baseline = ringsStateAt(props, 0);
  const before = (index: number): RingsState => (index === 0 ? initial : (after[index - 1] as RingsState));

  const ringStart = props.rings.map((_, k) => {
    if (k < baseline.visibleRings) return Number.NEGATIVE_INFINITY;
    for (const [index, step] of props.steps.entries()) {
      if (step.atMs <= 0) continue;
      if ((after[index] as RingsState).visibleRings > k) return step.atMs + (k - Math.max(baseline.visibleRings, before(index).visibleRings)) * motion.ringStaggerMs;
    }
    return Number.POSITIVE_INFINITY;
  });

  const emphasis = props.rings.map((ring) => {
    const events: Array<{ t: number; v: number }> = [];
    for (const [index, step] of props.steps.entries()) {
      const current = after[index] as RingsState;
      if (step.atMs > 0 && current.focus !== before(index).focus) events.push({ t: step.atMs, v: emphasisFor(current.focus, ring.id) });
    }
    return events;
  });

  const chips: Record<string, ChipTrack> = {};
  for (const chip of props.chips ?? []) {
    const track: ChipTrack = { baselineVisible: chipVisible(props, baseline, chip.id), baselineBand: (baseline.chips[chip.id] as ChipState).at, visible: [], band: [] };
    for (const [index, step] of props.steps.entries()) {
      if (step.atMs <= 0) continue;
      const previous = before(index);
      const current = after[index] as RingsState;
      const was = chipVisible(props, previous, chip.id);
      const now = chipVisible(props, current, chip.id);
      if (was !== now) {
        // A chip that was already shown waits for its ring to finish growing in.
        const ring = ringIndexOf(props, (current.chips[chip.id] as ChipState).at);
        const waits = now && (previous.chips[chip.id] as ChipState).shown && ring >= 0 && Number.isFinite(ringStart[ring] as number);
        track.visible.push({ t: waits ? (ringStart[ring] as number) + motion.enterMs * 0.55 : step.atMs, v: now ? 1 : 0 });
      }
      const at = (current.chips[chip.id] as ChipState).at;
      if (at !== (previous.chips[chip.id] as ChipState).at) track.band.push({ t: step.atMs, band: at });
    }
    track.visible.sort((a, b) => a.t - b.t);
    chips[chip.id] = track;
  }
  return { baseline, ringStart, emphasis, chips, after };
}

export interface RingLook {
  /** 0 = not there yet, 1 = fully grown. Radii and the outline opacity follow it. */
  progress: number;
  /** 0 dim, 1 neutral (all lit together), 2 lit (the focus). */
  emphasis: number;
}
export interface ChipLook {
  opacity: number;
  /** Eased blend between the slot of the band it left and the one it goes to; both are bands (ring id or "outside"). */
  fromBand: string;
  toBand: string;
  /** 0..1 along the move; 1 when at rest. */
  moved: number;
  /** 0 when outside every ring, 1 inside one (drives the dashed outline and hollow dot). */
  inside: number;
}
export interface NoteLook {
  /** The step index, a stable React key. */
  key: number;
  text: string;
  opacity: number;
  /** 0..1 entrance progress (the component turns it into the preset's rise). */
  enter: number;
}
export interface RingsLook {
  rings: RingLook[];
  chips: Record<string, ChipLook>;
  notes: NoteLook[];
}

export function ringsLook(props: RingsProps, timeline: RingsTimeline, motion: RingsMotion, ms: number, ease: Ease): RingsLook {
  const rings = props.rings.map((ring, k): RingLook => {
    const start = timeline.ringStart[k] as number;
    const progress = start === Number.NEGATIVE_INFINITY ? 1 : ease(clamp01((ms - start) / Math.max(1, motion.enterMs)));
    const events = timeline.emphasis[k] as Array<{ t: number; v: number }>;
    return { progress, emphasis: animate(emphasisFor(timeline.baseline.focus, ring.id), events, ms, motion.fadeMs, ease) };
  });

  const chips: Record<string, ChipLook> = {};
  for (const chip of props.chips ?? []) {
    const track = timeline.chips[chip.id] as ChipTrack;
    const opacity = animate(track.baselineVisible ? 1 : 0, track.visible, ms, motion.enterMs, ease);
    // The band the chip is moving away from and the one it moves to, at this time (a move that starts mid-move departs from the earlier target).
    let fromBand = track.baselineBand;
    let toBand = track.baselineBand;
    let startedAt = Number.NEGATIVE_INFINITY;
    for (const event of track.band) {
      if (event.t > ms) break;
      fromBand = toBand;
      toBand = event.band;
      startedAt = event.t;
    }
    const moved = startedAt === Number.NEGATIVE_INFINITY ? 1 : ease(clamp01((ms - startedAt) / Math.max(1, motion.moveMs)));
    const insideOf = (band: string): number => (band === "outside" ? 0 : 1);
    chips[chip.id] = { opacity, fromBand, toBand, moved, inside: insideOf(fromBand) + (insideOf(toBand) - insideOf(fromBand)) * moved };
  }

  const notes: NoteLook[] = [];
  props.steps.forEach((step, index) => {
    if (step.note === undefined || step.atMs > ms) return;
    const end = props.steps[index + 1]?.atMs ?? Number.POSITIVE_INFINITY;
    if (ms >= end) return;
    const enter = ease(clamp01((ms - step.atMs) / Math.max(1, motion.enterMs)));
    const exitFrom = Math.max(step.atMs + motion.enterMs, end - motion.exitMs);
    const exit = end === Number.POSITIVE_INFINITY ? 0 : ease(clamp01((ms - exitFrom) / Math.max(1, end - exitFrom)));
    const opacity = enter * (1 - exit);
    if (opacity > 0) notes.push({ key: index, text: step.note, opacity, enter });
  });
  return { rings, chips, notes };
}

// ---- layout --------------------------------------------------------------------------------------------------

export interface RingsPlanInput {
  /** Usable rectangle: the safe rectangle without the caption band. */
  area: Rect;
  /** The presenter bubble with the clear gap around it, when the scene has one. */
  keepOut?: Rect | undefined;
  /** tokens.headline.fontSize: every type size is a fraction of it. */
  baseFont: number;
  props: RingsProps;
  measure?: Measure;
}
export interface PlacedLabel {
  rect: Rect;
  font: number;
}
export interface ChipPlan {
  w: number;
  h: number;
  padX: number;
  dot: number;
  dotGap: number;
  /** Centre of the chip in each band it ever visits (ring id or "outside"). */
  slots: Record<string, { x: number; y: number }>;
}
export interface NotePlan {
  /** Text rect (without the accent bar); the block of a note is centred vertically inside it. */
  rect: Rect;
  font: number;
  lineHeight: number;
  barWidth: number;
  barGap: number;
  /** Wrapped lines per step (undefined when the step has no note). */
  lines: Array<string[] | undefined>;
}
export interface CalloutPlan {
  anchor: { x: number; y: number };
  rect: Rect;
  /** The leader line runs from the anchor to here, under the text. */
  lineEndX: number;
  font: number;
  lineHeight: number;
  lines: string[];
}
export interface RingsPlan {
  heading: { rect: Rect; fit: TextFit } | undefined;
  center: { x: number; y: number };
  /** Outermost first. */
  radii: number[];
  labels: PlacedLabel[];
  chipFont: number;
  chips: Record<string, ChipPlan>;
  note: NotePlan | undefined;
  callouts: Array<CalloutPlan | undefined>;
  /** Clearance kept between content and the outlines. */
  margin: number;
  /** False when something had to give (a font below its target, a chip without a free slot, a note over three lines). */
  fits: boolean;
  problems: string[];
}

const LABEL_FONT = 0.5;
const CHIP_FONT = 0.4;
const NOTE_FONT = 0.72;
const HEADING_FONT = 0.6;
const CALLOUT_FONT = 0.36;
/** Share of the outer radius the innermost disc keeps, by ring count (more rings = thinner bands). */
const CORE_SHARE: Record<number, number> = { 2: 0.58, 3: 0.48, 4: 0.4 };
const CALLOUT_ANGLE = (50 * Math.PI) / 180;

const overlap = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inflate = (rect: Rect, by: number): Rect => ({ x: rect.x - by, y: rect.y - by, w: rect.w + 2 * by, h: rect.h + 2 * by });
const around = (x: number, y: number, w: number, h: number): Rect => ({ x: x - w / 2, y: y - h / 2, w, h });
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const nearestDistance = (rect: Rect, px: number, py: number): number => Math.hypot(clamp(px, rect.x, rect.x + rect.w) - px, clamp(py, rect.y, rect.y + rect.h) - py);
const farthestDistance = (rect: Rect, px: number, py: number): number => Math.hypot(Math.max(Math.abs(rect.x - px), Math.abs(rect.x + rect.w - px)), Math.max(Math.abs(rect.y - py), Math.abs(rect.y + rect.h - py)));
const contains = (outer: Rect, inner: Rect): boolean => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

export function chipMetrics(label: string, font: number, measure: Measure): { w: number; h: number; padX: number; padY: number; dot: number; dotGap: number } {
  const padX = Math.round(font * 0.7);
  const padY = Math.round(font * 0.34);
  const dot = Math.max(6, Math.round(font * 0.42));
  const dotGap = Math.round(font * 0.5);
  return { w: Math.ceil(measure(label, font, 600)) + dot + dotGap + 2 * padX, h: Math.round(font * 1.2) + 2 * padY, padX, padY, dot, dotGap };
}

/** The discrete states a chip can be in (at the start and after each step): used to decide which chips can share a slot. */
function chipOccupancy(props: RingsProps): { visits: Map<string, Set<string>>; together: (a: string, b: string, band: string) => boolean; peak: Map<string, number> } {
  const states: RingsState[] = [initialRingsState(props)];
  for (const [index, step] of props.steps.entries()) states.push(applyRingsStep(props, states[states.length - 1] as RingsState, step, index));
  const visits = new Map<string, Set<string>>();
  const peak = new Map<string, number>();
  for (const state of states) {
    const counts = new Map<string, number>();
    for (const [id, chip] of Object.entries(state.chips)) {
      (visits.get(id) ?? visits.set(id, new Set()).get(id))?.add(chip.at);
      if (chip.shown) counts.set(chip.at, (counts.get(chip.at) ?? 0) + 1);
    }
    for (const [band, count] of counts) peak.set(band, Math.max(peak.get(band) ?? 0, count));
  }
  const together = (a: string, b: string, band: string): boolean => states.some((state) => state.chips[a]?.at === band && state.chips[b]?.at === band && state.chips[a].shown && state.chips[b].shown);
  return { visits, together, peak };
}

export function planRings(input: RingsPlanInput): RingsPlan {
  const { area, keepOut, baseFont, props } = input;
  const measure = input.measure ?? estimateWidth;
  const problems: string[] = [];
  const n = props.rings.length;
  const margin = Math.max(4, Math.round(baseFont * 0.1));
  const keepsLeft = keepOut !== undefined && keepOut.x + keepOut.w / 2 < area.x + area.w / 2;

  // Heading: the top row, left aligned, kept out of the bubble's way.
  let top = area.y;
  let heading: RingsPlan["heading"];
  if (props.heading !== undefined) {
    const row: Rect = { x: area.x, y: area.y, w: area.w, h: baseFont * 1.8 };
    let { x, w } = row;
    if (keepOut !== undefined && overlap(row, keepOut)) {
      if (keepsLeft) {
        x = keepOut.x + keepOut.w;
        w = area.x + area.w - x;
      } else w = Math.max(baseFont * 6, keepOut.x - area.x);
    }
    const fit = fitText({ text: props.heading.replace(/\*\*/g, ""), maxWidth: w, maxHeight: baseFont * 1.6, maxFont: baseFont * HEADING_FONT, minFont: baseFont * 0.4, weight: 700, lineHeightEm: 1.15, maxLines: 2, measure });
    heading = { rect: { x, y: area.y, w, h: Math.round(fit.height) }, fit };
    top = area.y + Math.round(fit.height) + Math.round(baseFont * 0.35);
    if (!fit.fits) problems.push("the heading does not fit in two lines");
  }
  const bottom = area.y + area.h;
  const contentH = Math.max(1, bottom - top);
  const left = keepsLeft && keepOut !== undefined ? keepOut.x + keepOut.w : area.x;
  const right = area.x + area.w;

  // Diagram size against the note column: the note keeps a large size and at most three lines; the diagram gives up a little room before the note shrinks.
  const noteSteps = props.steps.map((step) => step.note);
  const hasNotes = noteSteps.some((note) => note !== undefined);
  const hasColumn = hasNotes || props.rings.some((ring) => ring.sub !== undefined);
  const colGap = Math.round(baseFont * 0.7);
  const barWidth = Math.max(4, Math.round(baseFont * 0.07));
  const barGap = Math.round(baseFont * 0.28);
  const maxD = Math.max(1, Math.min(contentH, right - left));
  const textWidth = (d: number): number => right - (left + d + colGap) - barWidth - barGap;
  const wrapNotes = (font: number, width: number): Array<string[] | undefined> => noteSteps.map((note) => (note === undefined ? undefined : wrapWords(note, width, font, 700, measure)));
  const tallest = (lines: Array<string[] | undefined>): number => Math.max(0, ...lines.map((entry) => entry?.length ?? 0));
  let diameter = maxD;
  let noteFont = Math.round(baseFont * NOTE_FONT);
  let noteLines = wrapNotes(noteFont, textWidth(diameter));
  if (hasNotes) {
    let settled = false;
    const tries: Array<[number, number]> = [[1, 0.86], [0.9, 0.86], [0.82, 0.86], [0.82, 0.6]];
    for (const [scale, floor] of tries) {
      const font = Math.round(baseFont * NOTE_FONT * scale);
      for (let d = maxD; d >= Math.round(maxD * floor) && !settled; d -= Math.max(2, Math.round(maxD * 0.02))) {
        const lines = wrapNotes(font, textWidth(d));
        if (tallest(lines) <= 3) {
          settled = true;
          diameter = d;
          noteFont = font;
          noteLines = lines;
        }
      }
      if (settled) break;
    }
    if (!settled) {
      diameter = Math.round(maxD * 0.6);
      noteFont = Math.round(baseFont * NOTE_FONT * 0.82);
      noteLines = wrapNotes(noteFont, textWidth(diameter));
      problems.push("a note needs more than three lines");
    }
  }
  // The diagram and its column are centred together; a bubble on the right only limits a diagram that has no column.
  const calloutFont = Math.round(baseFont * CALLOUT_FONT);
  const noteUsed = Math.ceil(Math.max(0, ...noteLines.flatMap((entry) => entry ?? []).map((line) => measure(line, noteFont, 700))));
  const subUsed = Math.min(calloutFont * 24, Math.max(0, ...props.rings.map((ring) => (ring.sub === undefined ? 0 : Math.ceil(measure(ring.sub, calloutFont, 500))))));
  const columnW = Math.max(hasNotes ? barWidth + barGap + noteUsed : 0, subUsed);
  const availRight = keepOut !== undefined && !keepsLeft && keepOut.y < bottom && keepOut.y + keepOut.h > top ? Math.min(right, keepOut.x) : right;
  const x0 = left + Math.max(0, ((hasColumn ? right : availRight) - left - diameter - (hasColumn ? colGap + columnW : 0)) / 2);
  const columnX = Math.round(x0 + diameter + colGap);
  const y0 = top + (contentH - diameter) / 2;
  const cx = Math.round(x0 + diameter / 2);
  const cy = Math.round(y0 + diameter / 2);
  const outer = Math.floor(diameter / 2 - Math.max(2, Math.round(baseFont * 0.05)));

  // Note slot: centred beside the diagram, moved under (or over) the bubble when it would touch it.
  const lineHeight = Math.round(noteFont * 1.2);
  let note: NotePlan | undefined;
  if (hasNotes) {
    const rows = tallest(noteLines);
    const slotH = rows * lineHeight;
    const rect: Rect = { x: columnX + barWidth + barGap, y: Math.round(cy - slotH / 2), w: Math.max(1, Math.min(right - (columnX + barWidth + barGap), Math.ceil(noteUsed * 1.04) + 2)), h: slotH };
    const bar = (r: Rect): Rect => ({ x: r.x - barWidth - barGap, y: r.y, w: r.w + barWidth + barGap, h: r.h });
    if (keepOut !== undefined && overlap(bar(rect), keepOut)) {
      const under = keepOut.y + keepOut.h / 2 < cy;
      rect.y = Math.round(clamp(under ? keepOut.y + keepOut.h : keepOut.y - slotH, top, bottom - slotH));
      if (overlap(bar(rect), keepOut)) problems.push("the note column cannot keep clear of the bubble");
    }
    note = { rect, font: noteFont, lineHeight, barWidth, barGap, lines: noteLines };
  }

  // Callouts for a ring's `sub`: a dot on the ring, a leader line to the right and the text on it, in the same column as the note.
  const calloutLine = Math.round(calloutFont * 1.3);
  const textX = columnX;
  const calloutRects: Rect[] = [];
  const buildCallouts = (radii: number[]): Array<CalloutPlan | undefined> =>
    props.rings.map((ring, k) => {
      if (ring.sub === undefined) return undefined;
      const radius = radii[k] as number;
      const anchor = { x: cx + radius * Math.sin(CALLOUT_ANGLE), y: cy - radius * Math.cos(CALLOUT_ANGLE) };
      let width = Math.min(right - textX, calloutFont * 24);
      const place = (w: number): { lines: string[]; rect: Rect } => {
        const lines = wrapWords(ring.sub as string, w, calloutFont, 500, measure).slice(0, 2);
        const h = lines.length * calloutLine;
        return { lines, rect: { x: textX, y: Math.round(anchor.y - 6 - h), w, h } };
      };
      let placed = place(width);
      if (keepOut !== undefined && overlap(placed.rect, keepOut) && keepOut.x > textX) {
        width = Math.max(calloutFont * 6, keepOut.x - textX);
        placed = place(width);
      }
      const used = Math.max(...placed.lines.map((line) => measure(line, calloutFont, 500)));
      calloutRects.push(placed.rect);
      return { anchor, rect: placed.rect, lineEndX: Math.round(textX + Math.min(width, used)), font: calloutFont, lineHeight: calloutLine, lines: placed.lines };
    });

  // Radii, labels and chip slots, retried with smaller chips (and, a little, labels) until every chip finds a free place in its band.
  const { visits, together, peak } = chipOccupancy(props);
  const chipList = props.chips ?? [];
  const labelFloor = 0.8;
  const scales = [1, 0.94, 0.88, 0.82, 0.78];
  let result: { radii: number[]; labels: PlacedLabel[]; chipFont: number; chips: Record<string, ChipPlan>; callouts: Array<CalloutPlan | undefined>; ok: boolean } | undefined;
  const coreShare = CORE_SHARE[n] ?? 0.45;
  for (const scale of scales) {
    calloutRects.length = 0;
    const labelFont = Math.round(baseFont * LABEL_FONT * Math.max(scale, labelFloor));
    const chipFont = Math.round(baseFont * CHIP_FONT * scale);
    const labelH = Math.round(labelFont * 1.2) + 2 * Math.round(labelFont * 0.12);
    const labelW = props.rings.map((ring) => Math.ceil(measure(ring.label, labelFont, 700)) + 2 * Math.round(labelFont * 0.4));
    const sizes = new Map(chipList.map((chip) => [chip.id, chipMetrics(chip.label, chipFont, measure)]));
    const chipH = Math.max(0, ...[...sizes.values()].map((size) => size.h));
    const bandChipW = (band: string): number => Math.max(0, ...chipList.filter((chip) => visits.get(chip.id)?.has(band) === true).map((chip) => (sizes.get(chip.id) as { w: number }).w));
    // Room is reserved for one chip per band; a second chip in the same band has to find a free spot by search (or the type scale drops).
    const stack = (band: string): number => ((peak.get(band) ?? 0) === 0 ? 0 : chipH + margin);

    const radii = [outer];
    for (let k = 0; k < n - 1; k++) {
      const rk = radii[k] as number;
      const reach = (width: number): number => Math.sqrt(Math.max(0, (rk - margin) ** 2 - (width / 2) ** 2));
      const natural = outer - ((k + 1) * outer * (1 - coreShare)) / (n - 1);
      let next = Math.min(natural, reach(labelW[k] as number) - labelH - margin, rk - labelH - 2 * margin);
      const hosted = stack(props.rings[k]?.id as string);
      if (hosted > 0) next = Math.min(next, reach(bandChipW(props.rings[k]?.id as string)) - margin - hosted);
      radii.push(Math.floor(next));
    }
    const core = radii[n - 1] as number;
    const bands = radii.map((radius, k) => radius - (radii[k + 1] ?? 0));
    const coreId = props.rings[n - 1]?.id as string;
    const coreStack = stack(coreId);
    // The innermost disc must hold its label and the chips that sit in it, stacked, with room around them.
    const coreNeed = Math.sqrt((Math.max(labelW[n - 1] as number, bandChipW(coreId)) / 2) ** 2 + ((labelH + coreStack) / 2) ** 2) + margin;
    const sane = core >= Math.max(outer * 0.2, coreNeed) && bands.every((band, k) => k === n - 1 || band >= labelH + margin);
    if (!sane && scale > (scales[scales.length - 1] as number)) continue;

    // Label of ring k: top of its band, as high as the curve allows for its width, centred in the band at the axis otherwise.
    const labels: PlacedLabel[] = props.rings.map((_, k) => {
      const rk = radii[k] as number;
      const width = labelW[k] as number;
      const thickness = k === n - 1 ? rk : (bands[k] as number);
      const pocket = rk - Math.sqrt(Math.max(0, (rk - margin) ** 2 - (width / 2) ** 2));
      const centred = k === n - 1 ? Math.round(rk * 0.14) : (thickness - labelH) / 2;
      return { rect: { x: Math.round(cx - width / 2), y: Math.round(cy - rk + Math.max(pocket, centred, margin)), w: width, h: labelH }, font: labelFont };
    });

    // Chip slots: a grid search for the free spot nearest the band's anchor that keeps the whole pill inside the band.
    const callouts = buildCallouts(radii);
    const step = Math.max(3, Math.round(baseFont * 0.08));
    const chips: Record<string, ChipPlan> = {};
    const placed = new Map<string, Array<{ chip: string; rect: Rect }>>();
    let ok = true;
    for (const chip of chipList) {
      const size = sizes.get(chip.id) as ReturnType<typeof chipMetrics>;
      const plan: ChipPlan = { w: size.w, h: size.h, padX: size.padX, dot: size.dot, dotGap: size.dotGap, slots: {} };
      for (const band of visits.get(chip.id) ?? []) {
        const k = props.rings.findIndex((ring) => ring.id === band);
        const taken = (placed.get(band) ?? []).filter((other) => together(chip.id, other.chip, band)).map((other) => inflate(other.rect, Math.round(margin * 0.8)));
        const inBand = (rect: Rect): boolean => k >= 0 && farthestDistance(rect, cx, cy) <= (radii[k] as number) - margin && (k === n - 1 || nearestDistance(rect, cx, cy) >= (radii[k + 1] as number) + margin);
        const clearOfOutside = (rect: Rect): boolean =>
          nearestDistance(rect, cx, cy) >= outer + margin + Math.round(baseFont * 0.06) &&
          contains(area, rect) &&
          (keepOut === undefined || !overlap(rect, keepOut)) &&
          (note === undefined || !overlap(rect, inflate({ ...note.rect, x: note.rect.x - barWidth - barGap, w: note.rect.w + barWidth + barGap }, margin))) &&
          !calloutRects.some((box) => overlap(rect, inflate(box, margin))) &&
          (heading === undefined || !overlap(rect, inflate(heading.rect, margin)));
        const avoid = k >= 0 ? [inflate((labels[k] as PlacedLabel).rect, Math.round(margin * 0.6))] : [];
        const anchorX = k >= 0 ? cx : cx + outer * 0.72 + size.w / 2 + Math.round(baseFont * 0.15);
        const anchorY = k < 0 ? cy + outer * 0.7 : k === n - 1 ? ((labels[k] as PlacedLabel).rect.y + (labels[k] as PlacedLabel).rect.h + cy + (radii[k] as number)) / 2 : cy + (radii[k] as number);
        const [x1, x2, y1, y2] = k >= 0 ? [cx - (radii[k] as number), cx + (radii[k] as number), cy - (radii[k] as number), cy + (radii[k] as number)] : [area.x, area.x + area.w, top, bottom];
        let best: { x: number; y: number; cost: number } | undefined;
        for (let y = y1; y <= y2; y += step) {
          for (let x = x1; x <= x2; x += step) {
            const rect = around(x, y, size.w, size.h);
            if (k >= 0 ? !inBand(rect) : !clearOfOutside(rect)) continue;
            if (avoid.some((box) => overlap(rect, box)) || taken.some((box) => overlap(rect, box))) continue;
            const cost = 3 * (x - anchorX) ** 2 + (y - anchorY) ** 2;
            if (best === undefined || cost < best.cost) best = { x, y, cost };
          }
        }
        if (best === undefined) {
          ok = false;
          best = { x: anchorX, y: anchorY, cost: 0 };
        }
        plan.slots[band] = { x: Math.round(best.x), y: Math.round(best.y) };
        placed.set(band, [...(placed.get(band) ?? []), { chip: chip.id, rect: around(best.x, best.y, size.w, size.h) }]);
      }
      chips[chip.id] = plan;
    }
    result = { radii, labels, chipFont, chips, callouts, ok: ok && sane };
    if (result.ok) break;
  }
  if (result === undefined) throw new Error("planRings could not lay out the rings");
  if (!result.ok) problems.push("a chip or label does not fit its band; shorten the text or use fewer chips per band");
  return { heading, center: { x: cx, y: cy }, radii: result.radii, labels: result.labels, chipFont: result.chipFont, chips: result.chips, note, callouts: result.callouts, margin, fits: problems.length === 0, problems };
}
