/**
 * Pure logic of the nested-rings graphic: no React and no remotion import, so the step fold, the animation timeline and the layout
 * are unit-tested in Node (tests/rings.test.ts, tests/tones.test.ts). The component (NestedRings.tsx) only draws what this module returns.
 *
 * Three layers, all pure functions of (props, time):
 *  1. `ringsStateAt(props, ms)`: the discrete state after folding every step at or before `ms`.
 *  2. `ringsLook(...)`: the same state as continuous values (reveal, emphasis, chip opacity and position, notes) with eased transitions.
 *  3. `planRings(...)`: the geometry (radii, labels, chip slots, heading, note panel) for a canvas, independent of time.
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
  /** Usable rectangle: the safe rectangle without the caption band (and without the kicker band, when the scene has a kicker). */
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
  /** The callout panel: the note of the current step, and under it the definition (`sub`) of the lit ring. */
  panel: Rect;
  /** Text area inside the panel (right of the accent bar). */
  rect: Rect;
  font: number;
  lineHeight: number;
  barWidth: number;
  barGap: number;
  /** Padding between the panel edge and its content. */
  pad: number;
  /** Wrapped note lines per step (undefined when the step has no note). */
  lines: Array<string[] | undefined>;
  subFont: number;
  subLineHeight: number;
  /** Top of the definition, relative to `rect.y`. */
  subOffset: number;
  /** Wrapped definition per ring (undefined when the ring has no `sub`). */
  subLines: Array<string[] | undefined>;
}
export interface RingsPlan {
  heading: { rect: Rect; fit: TextFit } | undefined;
  center: { x: number; y: number };
  /** Outermost first. */
  radii: number[];
  /** Diameter of the diagram (the outer outline sits a few px inside it). */
  diameter: number;
  labels: PlacedLabel[];
  chipFont: number;
  chips: Record<string, ChipPlan>;
  note: NotePlan | undefined;
  /** Minimum clearance between chips, labels and outlines. */
  margin: number;
  /** False when something had to give (a font below its minimum, a chip without a free slot, a note over three lines). */
  fits: boolean;
  problems: string[];
}

/** Type sizes as shares of the headline size (76 px at 1080p): labels 41+, chips 34+, the note 56+, the heading 72+, a definition 35. */
const LABEL_FONT = 0.56;
const LABEL_FLOOR = 0.95;
const CHIP_FONT = 0.48;
const CHIP_MIN_FONT = 0.45;
const NOTE_FONT = 0.9;
const NOTE_FLOOR = 0.74;
const SUB_FONT = 0.46;
const HEADING_FONT = 1;
const HEADING_FLOOR = 0.95;
/** Share of the outer radius the innermost disc keeps, by ring count (more rings = thinner bands). */
const CORE_SHARE: Record<number, number> = { 2: 0.58, 3: 0.48, 4: 0.4 };

const overlap = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inflate = (rect: Rect, by: number): Rect => ({ x: rect.x - by, y: rect.y - by, w: rect.w + 2 * by, h: rect.h + 2 * by });
const around = (x: number, y: number, w: number, h: number): Rect => ({ x: x - w / 2, y: y - h / 2, w, h });
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const nearestDistance = (rect: Rect, px: number, py: number): number => Math.hypot(clamp(px, rect.x, rect.x + rect.w) - px, clamp(py, rect.y, rect.y + rect.h) - py);
const farthestDistance = (rect: Rect, px: number, py: number): number => Math.hypot(Math.max(Math.abs(rect.x - px), Math.abs(rect.x + rect.w - px)), Math.max(Math.abs(rect.y - py), Math.abs(rect.y + rect.h - py)));
const contains = (outer: Rect, inner: Rect): boolean => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

export function chipMetrics(label: string, font: number, measure: Measure): { w: number; h: number; padX: number; padY: number; dot: number; dotGap: number } {
  const padX = Math.round(font * 0.75);
  const padY = Math.round(font * 0.38);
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

/**
 * Geometry of the whole graphic. The diagram is a circle as tall as the clear area (so the bands are thick enough for 34 px chips and 41 px
 * labels), on the left; the text column on its right holds the large heading and, under it, one callout panel with the note of the current
 * step (and the definition of the lit ring). Chips and labels keep `margin` px from every outline and from each other; a chip outside every
 * ring finds a free spot beside the column. A bubble on the left shifts everything right; a bubble on the right takes the text column's
 * rows above or below it.
 */
export function planRings(input: RingsPlanInput): RingsPlan {
  const { area, keepOut, baseFont, props } = input;
  const measure = input.measure ?? estimateWidth;
  const problems: string[] = [];
  const n = props.rings.length;
  const margin = Math.max(6, Math.round(baseFont * 0.14));
  const keepsLeft = keepOut !== undefined && keepOut.x + keepOut.w / 2 < area.x + area.w / 2;
  const left = keepsLeft && keepOut !== undefined ? Math.max(area.x, keepOut.x + keepOut.w) : area.x;
  const right = area.x + area.w;
  const top = area.y;
  const bottom = area.y + area.h;

  const noteSteps = props.steps.map((step) => step.note);
  const subTexts = props.rings.map((ring) => ring.sub);
  const hasNotes = noteSteps.some((note) => note !== undefined);
  const hasSubs = subTexts.some((sub) => sub !== undefined);
  const hasPanel = hasNotes || hasSubs;
  const hasText = props.heading !== undefined || hasPanel;
  const colGap = Math.round(baseFont * 0.8);
  const minTextW = Math.round(baseFont * 7);
  let diameter = Math.max(1, Math.min(bottom - top, right - left));
  if (hasText) diameter = Math.max(1, Math.min(diameter, right - left - colGap - minTextW));
  const textMaxW = Math.max(1, right - (left + diameter + colGap));

  // Heading: the large title of the text column.
  const heading =
    props.heading === undefined
      ? undefined
      : fitText({ text: props.heading.replace(/\*\*/g, ""), maxWidth: textMaxW, maxHeight: Number.POSITIVE_INFINITY, maxFont: baseFont * HEADING_FONT, minFont: baseFont * HEADING_FLOOR, weight: 700, lineHeightEm: 1.12, maxLines: 3, measure });
  if (heading !== undefined && !heading.fits) problems.push("the heading does not fit in three lines");

  // Callout panel: the note (largest size in its range that keeps every note within three lines), the definitions under it.
  const pad = Math.round(baseFont * 0.45);
  const barWidth = Math.max(4, Math.round(baseFont * 0.07));
  const barGap = Math.round(baseFont * 0.28);
  const insets = 2 * pad + barWidth + barGap;
  const innerW = Math.max(1, textMaxW - insets);
  const wrapAll = (texts: ReadonlyArray<string | undefined>, font: number, weight: number): Array<string[] | undefined> => texts.map((text) => (text === undefined ? undefined : wrapWords(text, innerW, font, weight, measure)));
  const rowsOf = (lines: ReadonlyArray<string[] | undefined>): number => Math.max(0, ...lines.map((entry) => entry?.length ?? 0));
  const primary = hasNotes ? noteSteps : subTexts;
  let noteFont = Math.round(baseFont * NOTE_FONT);
  let primaryLines = wrapAll(primary, noteFont, 700);
  if (hasPanel) {
    let settled = false;
    for (let scale = 1; scale >= NOTE_FLOOR / NOTE_FONT - 1e-9 && !settled; scale -= 0.02) {
      const font = Math.round(baseFont * NOTE_FONT * scale);
      const lines = wrapAll(primary, font, 700);
      if (rowsOf(lines) <= 3) {
        settled = true;
        noteFont = font;
        primaryLines = lines;
      }
    }
    if (!settled) {
      noteFont = Math.round(baseFont * NOTE_FLOOR);
      primaryLines = wrapAll(primary, noteFont, 700);
      problems.push(hasNotes ? "a note needs more than three lines" : "a ring definition needs more than three lines");
    }
  }
  const noteLines: Array<string[] | undefined> = hasNotes ? primaryLines : noteSteps.map(() => undefined);
  const subFont = hasNotes ? Math.round(baseFont * SUB_FONT) : noteFont;
  const subWeight = hasNotes ? 500 : 700;
  const subLines = hasNotes ? wrapAll(subTexts, subFont, subWeight) : primaryLines;
  if (hasNotes && rowsOf(subLines) > 3) problems.push("a ring definition needs more than three lines");
  const noteLineHeight = Math.round(noteFont * 1.2);
  const subLineHeight = Math.round(subFont * (hasNotes ? 1.3 : 1.2));
  const noteBlock = hasNotes ? rowsOf(noteLines) * noteLineHeight : 0;
  const subBlock = hasSubs ? rowsOf(subLines) * subLineHeight : 0;
  const subOffset = hasNotes && hasSubs ? noteBlock + Math.round(baseFont * 0.2) : 0;
  const textBlock = hasNotes && hasSubs ? subOffset + subBlock : Math.max(noteBlock, subBlock);
  const panelH = hasPanel ? 2 * pad + textBlock : 0;
  const widest = (entries: ReadonlyArray<string[] | undefined>, font: number, weight: number): number => Math.ceil(Math.max(0, ...entries.flatMap((entry) => entry ?? []).map((line) => measure(line, font, weight))));
  const contentW = Math.max(widest(noteLines, noteFont, 700), widest(subLines, subFont, subWeight));
  // Pinned (no bubble): the text column sits at the left safe margin and the diagram at the right edge, so the heading's top-left corner, the
  // panel's x, y and width and the diagram's place and size never depend on the heading or the notes. The panel is as tall as the longest note
  // (and definition) needs; the heading zone above it is two lines, whatever the heading.
  const pinned = keepOut === undefined && hasText;
  const panelW = hasPanel ? (pinned ? textMaxW : Math.min(textMaxW, Math.max(contentW + insets, Math.round(textMaxW * 0.55)))) : 0;

  // Where things sit: unpinned, the diagram and the text column are centred together; the diagram is centred in the clear height.
  const headingH = heading === undefined ? 0 : Math.round(heading.height);
  const blockGap = headingH > 0 && hasPanel ? Math.round(baseFont * 0.5) : 0;
  const blockH = headingH + blockGap + panelH;
  const groupW = Math.max(heading === undefined ? 0 : Math.ceil(heading.width), panelW);
  const twoLines = Math.round(2 * baseFont * HEADING_FONT * 1.12);
  const headingZone = Math.max(headingH, twoLines);
  const pinnedGap = Math.round(baseFont * 0.5);
  const x0 = pinned ? right - diameter : left + Math.max(0, (right - left - diameter - (hasText ? colGap + groupW : 0)) / 2);
  const textLeft = pinned ? left : Math.round(x0 + diameter + colGap);
  const cx = Math.round(x0 + diameter / 2);
  const cy = Math.round(top + (bottom - top) / 2);
  const outer = Math.floor(diameter / 2 - Math.max(3, Math.round(baseFont * 0.06)));

  const { visits, together, peak } = chipOccupancy(props);
  const chipList = props.chips ?? [];
  const anyOutside = chipList.some((chip) => visits.get(chip.id)?.has("outside") === true);
  let textTop = top;
  let textBottom = bottom;
  if (keepOut !== undefined && !keepsLeft && keepOut.x < right && keepOut.x + keepOut.w > textLeft && keepOut.y < bottom && keepOut.y + keepOut.h > top) {
    if (bottom - (keepOut.y + keepOut.h) >= keepOut.y - top) textTop = keepOut.y + keepOut.h;
    else textBottom = keepOut.y;
  }
  const regionH = textBottom - textTop;
  const stackH = pinned ? headingZone + (hasPanel ? pinnedGap + panelH : 0) : blockH;
  if (hasText && stackH > regionH) problems.push("the heading and the note do not fit beside the diagram");
  if (pinned && headingH > twoLines + 1) problems.push("the heading needs more than two lines");
  // A chip outside every ring needs a free row beside the column: the block moves up by that much when there is room.
  const chipNominalH = Math.round(baseFont * CHIP_FONT * 1.2) + 2 * Math.round(baseFont * CHIP_FONT * 0.38);
  const slack = Math.max(0, regionH - blockH);
  const reserve = anyOutside ? Math.min(slack, chipNominalH + 2 * margin) : 0;
  const blockTop = pinned ? top : Math.round(textTop + (slack - reserve) / 2);

  const headingPlan = heading === undefined ? undefined : { rect: { x: textLeft, y: blockTop, w: Math.min(textMaxW, Math.ceil(heading.width) + 8), h: headingH }, fit: heading };
  const panel: Rect = { x: textLeft, y: pinned ? top + headingZone + pinnedGap : blockTop + headingH + blockGap, w: panelW, h: panelH };
  const note: NotePlan | undefined = hasPanel
    ? { panel, rect: { x: panel.x + pad + barWidth + barGap, y: panel.y + pad, w: Math.max(1, panelW - insets), h: textBlock }, font: noteFont, lineHeight: noteLineHeight, barWidth, barGap, pad, lines: noteLines, subFont, subLineHeight, subOffset, subLines }
    : undefined;

  // Radii, labels and chip slots, retried with smaller chips (and, a little, labels) until every chip finds a free place in its band.
  const scales = [1, 0.96, 0.93, 0.88, 0.82];
  let result: { radii: number[]; labels: PlacedLabel[]; chipFont: number; chips: Record<string, ChipPlan>; ok: boolean } | undefined;
  const coreShare = CORE_SHARE[n] ?? 0.45;
  for (const scale of scales) {
    const labelFont = Math.round(baseFont * LABEL_FONT * Math.max(scale, LABEL_FLOOR));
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

    // Chip slots: a grid search for the free spot nearest the band's anchor that keeps the whole pill inside the band, `margin` px from every outline.
    const step = Math.max(3, Math.round(baseFont * 0.08));
    const chips: Record<string, ChipPlan> = {};
    const placed = new Map<string, Array<{ chip: string; rect: Rect }>>();
    let ok = true;
    for (const chip of chipList) {
      const size = sizes.get(chip.id) as ReturnType<typeof chipMetrics>;
      const plan: ChipPlan = { w: size.w, h: size.h, padX: size.padX, dot: size.dot, dotGap: size.dotGap, slots: {} };
      for (const band of visits.get(chip.id) ?? []) {
        const k = props.rings.findIndex((ring) => ring.id === band);
        const taken = (placed.get(band) ?? []).filter((other) => together(chip.id, other.chip, band)).map((other) => inflate(other.rect, margin));
        const inBand = (rect: Rect): boolean => k >= 0 && farthestDistance(rect, cx, cy) <= (radii[k] as number) - margin && (k === n - 1 || nearestDistance(rect, cx, cy) >= (radii[k + 1] as number) + margin);
        const clearOfOutside = (rect: Rect): boolean =>
          nearestDistance(rect, cx, cy) >= outer + 2 * margin &&
          contains(area, rect) &&
          (keepOut === undefined || !overlap(rect, keepOut)) &&
          (note === undefined || !overlap(rect, inflate(note.panel, margin))) &&
          (headingPlan === undefined || !overlap(rect, inflate(headingPlan.rect, margin)));
        const avoid = k >= 0 ? [inflate((labels[k] as PlacedLabel).rect, margin)] : [];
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
    result = { radii, labels, chipFont, chips, ok: ok && sane };
    if (result.ok) break;
  }
  if (result === undefined) throw new Error("planRings could not lay out the rings");
  if (!result.ok) problems.push("a chip or label does not fit its band; shorten the text or use fewer chips per band");
  if (chipList.length > 0 && result.chipFont < Math.round(baseFont * CHIP_MIN_FONT)) problems.push("the chip text had to shrink below its minimum size");
  return { heading: headingPlan, center: { x: cx, y: cy }, radii: result.radii, diameter, labels: result.labels, chipFont: result.chipFont, chips: result.chips, note, margin, fits: problems.length === 0, problems };
}
