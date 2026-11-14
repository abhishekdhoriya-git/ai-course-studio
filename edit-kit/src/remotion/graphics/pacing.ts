import { revealProgress, staggerStarts, type MotionFrames } from "./layout.js";

/** Motion the pacing needs: `holdFrames` is the quiet time between the last change finishing and the visible end of the scene. */
export interface PacingMotion extends MotionFrames {
  holdFrames: number;
}
export interface PaceOptions {
  /** Start frame of the first step (default 0). */
  first?: number | undefined;
  /** Start frame of the last step; by default early enough that the last step and its `tail` are done one hold before the layer ends. */
  last?: number | undefined;
  /** Frames a step keeps moving after it starts (default: one entrance); a statement line also mutes its predecessor for longer. */
  tail?: number | undefined;
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const smoothstep = (t: number): number => t * t * (3 - 2 * t);

/**
 * A scene's visible end can come up to one transition before its layer ends (the next scene's slide overlaps it) and the layer cannot tell
 * which one follows: reserve the longest preset transition on top of the hold.
 */
export function withExit(motion: PacingMotion, transitions: ReadonlyArray<{ frames: number }>): PacingMotion {
  return { ...motion, holdFrames: motion.holdFrames + Math.max(0, ...transitions.map((transition) => transition.frames)) };
}

/**
 * Start frames for `count` reveal steps spread evenly from `first`, driven by the layer duration: the last step finishes about one hold
 * before the layer ends and the scene keeps developing in between. Neighbours are never closer than the preset stagger and no step starts
 * later than one entrance before the end; layers too short for that compress the spacing (down to one frame) instead of failing.
 */
export function revealStarts(count: number, durationFrames: number | undefined, motion: PacingMotion, options: PaceOptions = {}): number[] {
  const steps = Math.max(0, Math.floor(count));
  const first = Math.max(0, options.first ?? 0);
  if (steps <= 1 || durationFrames === undefined) return staggerStarts(steps, first, motion.staggerFrames);
  const latest = Math.max(first, durationFrames - motion.entranceFrames);
  const wanted = options.last ?? durationFrames - motion.holdFrames - (options.tail ?? motion.entranceFrames);
  const target = Math.min(latest, Math.max(first, wanted));
  const spread = Math.max((target - first) / (steps - 1), motion.staggerFrames);
  const interval = Math.max(1, Math.min(spread, (latest - first) / (steps - 1)));
  return Array.from({ length: steps }, (_, step) => Math.round(first + step * interval));
}

export const PUSH_IN = 0.025;

/** Slow continuous push-in: 1 on the first frame of the layer, growing linearly to 1 + `amount` on the last. */
export function pushInScale(frame: number, durationFrames: number | undefined, amount = PUSH_IN): number {
  if (durationFrames === undefined || durationFrames <= 1) return 1;
  return 1 + amount * clamp01(frame / (durationFrames - 1));
}

export interface FocusSlot {
  card: number;
  /** Frame the cross-fade into this card's focus starts. */
  inStart: number;
  /** Frame the cross-fade out of it starts; for every card but the last it is the next card's `inStart`. */
  outStart: number;
}

/**
 * Sequential spotlight over [from, to]: card k fades in at `inStart` and hands over to card k + 1 at `outStart` (the two cross-fade over
 * the same `crossfade` frames); the last card releases back to the neutral state, finishing at `to`. Empty when the span is too short
 * for the cross-fades not to overlap.
 */
export function focusSchedule(count: number, from: number, to: number, crossfade: number): FocusSlot[] {
  if (count < 1) return [];
  const step = (to - crossfade - from) / count;
  if (step < crossfade) return [];
  const at = (slot: number): number => Math.round(from + slot * step);
  return Array.from({ length: count }, (_, card) => ({ card, inStart: at(card), outStart: at(card + 1) }));
}

/** Focus weight 0..1 of each scheduled card at `frame`; consecutive slots share one cross-fade, so the weights sum to at most 1. */
export function focusWeights(frame: number, slots: FocusSlot[], crossfade: number, ease: (t: number) => number = smoothstep): number[] {
  const fade = (start: number): number => ease(revealProgress(frame, start, crossfade));
  return slots.map((slot) => fade(slot.inStart) * (1 - fade(slot.outStart)));
}

export interface CardsTimeline {
  cardStarts: number[];
  /** Length of one card entrance (twice a text entrance: a calmer rise). */
  enterFrames: number;
  /** First time each card's body text appears: with its first focus, or right after the card lands when there is no spotlight. */
  bodyStarts: number[];
  /** One slot per card, or empty when the layer is too short for a spotlight. */
  focus: FocusSlot[];
  /** Cross-fade length of one focus hand-over: 0.8 x the preset stagger (8 frames at 25 fps, 10 at 30). */
  crossfade: number;
}

/**
 * Cards scene: the heading settles, the cards enter spread over the first third of the active span, then the spotlight moves card by card
 * at equal intervals and releases to the neutral state one hold before the layer ends.
 */
export function cardsTimeline(count: number, durationFrames: number | undefined, motion: PacingMotion, hasHeading: boolean): CardsTimeline {
  const crossfade = Math.max(1, Math.round(motion.staggerFrames * 0.8));
  const enterFrames = Math.max(1, Math.round(motion.entranceFrames * 2));
  const settled = durationFrames === undefined ? undefined : Math.max(0, durationFrames - motion.holdFrames);
  const first = hasHeading ? Math.max(motion.staggerFrames, Math.round((settled ?? 0) * 0.06)) : motion.entranceFrames;
  const cardStarts = revealStarts(count, durationFrames, motion, { first, last: settled === undefined ? undefined : Math.round(settled * 0.3) });
  const lastStart = cardStarts[cardStarts.length - 1] ?? 0;
  const focus = settled === undefined ? [] : focusSchedule(count, lastStart + enterFrames + motion.staggerFrames, settled, crossfade);
  // Bodies arrive with their card (a card with an empty lower half read as unfinished); the spotlight then does the emphasis.
  const bodyStarts = cardStarts.map((start) => start + Math.round(enterFrames * 0.8));
  return { cardStarts, enterFrames, bodyStarts, focus, crossfade };
}

export const SPOTLIGHT = { lift: 0.1, liftPx: 14, dimOpacity: 0.42, blurPx: 2.6, referenceWidth: 1920 } as const;

export interface CardLook {
  scale: number;
  /** Upward shift in px. */
  lift: number;
  opacity: number;
  /** Blur in px. */
  blur: number;
  /** 0..1 strength of the lift shadow and accent glow. */
  glow: number;
  /** Canvas width relative to the 1920 reference, for scaling shadow geometry. */
  unit: number;
}

/** Spotlight look of one card: the focused one lifts and glows, the others soften (opacity 0.6, blur up to 1.5 px at 1920 wide) in step with the spotlight. */
export function cardLook(weight: number, spot: number, canvasWidth: number): CardLook {
  const snap = (value: number): number => (value < 0.002 ? 0 : clamp01(value));
  const focused = snap(weight);
  const pushedBack = snap(spot - focused);
  const unit = canvasWidth / SPOTLIGHT.referenceWidth;
  return {
    scale: 1 + SPOTLIGHT.lift * focused,
    lift: SPOTLIGHT.liftPx * unit * focused,
    opacity: 1 - (1 - SPOTLIGHT.dimOpacity) * pushedBack,
    blur: SPOTLIGHT.blurPx * unit * pushedBack,
    glow: focused,
    unit,
  };
}
