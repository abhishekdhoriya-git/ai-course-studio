import type { MusicTokens } from "../preset/resolve.js";

/** Pure ducking math for the music bed: no I/O, no randomness. Envelope points are keyed by absolute frame. */
export interface Interval {
  startMs: number;
  endMs: number;
}

export interface GainPoint {
  frame: number;
  db: number;
}

export interface DuckSpec {
  bedDuringSpeechDb: number;
  bedInPausesDb: number;
  attackMs: number;
  releaseMs: number;
  holdMs: number;
}

export interface FinalMixTargets {
  targetLufs: number;
  truePeakDbtp: number;
  lraMax: number;
}

export const DEFAULT_TAIL_MS = 1500;
export const DEFAULT_FADE_FLOOR_DB = -60;

export function duckSpecFromTokens(music: MusicTokens): DuckSpec | undefined {
  if (!music.present) return undefined;
  return { bedDuringSpeechDb: music.bedDuringSpeechDb, bedInPausesDb: music.bedInPausesDb, attackMs: music.duck.attackMs, releaseMs: music.duck.releaseMs, holdMs: music.duck.holdMs };
}

/** Targets for the two-pass loudnorm that follows the render (read from the preset or its resolved tokens). */
export function finalMixTargets(source: { audio: { targetLufs: number; truePeakCeilingDbtp: number; lraMax: number } }): FinalMixTargets {
  return { targetLufs: source.audio.targetLufs, truePeakDbtp: source.audio.truePeakCeilingDbtp, lraMax: source.audio.lraMax };
}

/** Whole timeline length in frames: the narration plus the tail the music fades out over. */
export function timelineFrames(narrationMs: number, fps: number, tailMs = DEFAULT_TAIL_MS): number {
  return Math.round(((narrationMs + tailMs) * fps) / 1000);
}

/** Speech = words merged while the gap to the next word is shorter than `holdMs` (the duck holds through such gaps). */
export function mergeSpeech(words: readonly Interval[], holdMs: number): Interval[] {
  const sorted = [...words].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged: Interval[] = [];
  for (const word of sorted) {
    const last = merged[merged.length - 1];
    if (last !== undefined && word.startMs - last.endMs < holdMs) last.endMs = Math.max(last.endMs, word.endMs);
    else merged.push({ startMs: word.startMs, endMs: word.endMs });
  }
  return merged;
}

interface Dip {
  a: number;
  b: number;
}

/**
 * Music gain (dB relative to the bed file) per frame, as the minimum of independent trapezoids:
 *  - intro: bed at `bedInPausesDb`;
 *  - each speech block [a, b] (b = last word end + hold) holds `bedDuringSpeechDb`, reached by a linear attack that
 *    starts `attackMs` BEFORE the first word and left by a linear release over `releaseMs` after b;
 *  - after the narration the bed fades linearly to `fadeFloorDb` over the tail.
 * Taking the minimum means values never leave [fadeFloorDb, bedInPausesDb] (no overshoot) and slopes never exceed the
 * attack / release / fade slopes. The result lists only the frames where the slope changes, so it is short and exact.
 */
export function buildGainEnvelope(args: { words: readonly Interval[]; narrationEndMs: number; fps: number; duck: DuckSpec; tailMs?: number; fadeFloorDb?: number }): GainPoint[] {
  const { duck, fps } = args;
  const tailMs = Math.max(1, args.tailMs ?? DEFAULT_TAIL_MS);
  const floorDb = args.fadeFloorDb ?? DEFAULT_FADE_FLOOR_DB;
  const speechDb = duck.bedDuringSpeechDb;
  const pauseDb = Math.max(duck.bedInPausesDb, speechDb);
  const depth = pauseDb - speechDb;
  const attack = Math.max(1, duck.attackMs);
  const release = Math.max(1, duck.releaseMs);
  const dips: Dip[] = mergeSpeech(args.words, duck.holdMs).map((block) => ({ a: block.startMs, b: block.endMs + duck.holdMs }));
  const totalFrames = timelineFrames(args.narrationEndMs, fps, tailMs);

  const raw: GainPoint[] = [];
  let first = 0;
  for (let frame = 0; frame <= totalFrames; frame++) {
    const t = (frame * 1000) / fps;
    while (first < dips.length && (dips[first] as Dip).b + release < t) first++;
    let level = pauseDb;
    for (let index = first; index < dips.length; index++) {
      const dip = dips[index] as Dip;
      if (dip.a - attack > t) break;
      const value = t < dip.a ? pauseDb - (depth * (t - (dip.a - attack))) / attack : t <= dip.b ? speechDb : speechDb + (depth * (t - dip.b)) / release;
      level = Math.min(level, value);
    }
    if (t > args.narrationEndMs) level = Math.min(level, pauseDb + (floorDb - pauseDb) * Math.min(1, (t - args.narrationEndMs) / tailMs));
    raw.push({ frame, db: level });
  }

  const round = (value: number): number => Math.round(value * 1000) / 1000;
  const points: GainPoint[] = [];
  raw.forEach((point, index) => {
    const previous = raw[index - 1];
    const next = raw[index + 1];
    const kink = previous === undefined || next === undefined || Math.abs(point.db - previous.db - (next.db - point.db)) > 1e-6;
    if (kink) points.push({ frame: point.frame, db: round(point.db) });
  });
  return points;
}

/** Piecewise-linear value of an envelope at a frame (clamped to the first/last point). */
export function envelopeDbAt(points: readonly GainPoint[], frame: number): number {
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) throw new RangeError("empty gain envelope");
  if (frame <= first.frame) return first.db;
  if (frame >= last.frame) return last.db;
  for (let index = 1; index < points.length; index++) {
    const right = points[index] as GainPoint;
    if (frame <= right.frame) {
      const left = points[index - 1] as GainPoint;
      return left.db + ((right.db - left.db) * (frame - left.frame)) / (right.frame - left.frame);
    }
  }
  return last.db;
}
