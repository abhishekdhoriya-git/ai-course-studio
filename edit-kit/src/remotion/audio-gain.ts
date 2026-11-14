export interface GainPoint {
  frame: number;
  db: number;
}

export const dbToGain = (db: number): number => 10 ** (db / 20);

/** Piecewise-linear dB envelope; holds the first value before and the last value after its range. An empty envelope is 0 dB. */
export function dbAtFrame(envelope: readonly GainPoint[], frame: number): number {
  const first = envelope[0];
  const last = envelope[envelope.length - 1];
  if (first === undefined || last === undefined) return 0;
  if (frame <= first.frame) return first.db;
  if (frame >= last.frame) return last.db;
  let low = 0;
  let high = envelope.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if ((envelope[mid]?.frame ?? Number.POSITIVE_INFINITY) <= frame) low = mid;
    else high = mid;
  }
  const a = envelope[low];
  const b = envelope[high];
  if (a === undefined || b === undefined || b.frame === a.frame) return last.db;
  return a.db + ((b.db - a.db) * (frame - a.frame)) / (b.frame - a.frame);
}

/** Linear gain for Remotion's `volume` callback: interpolated in dB, then clamped to 0..maxGain (default 1, no boost). */
export function gainAtFrame(envelope: readonly GainPoint[], frame: number, maxGain = 1): number {
  return Math.min(maxGain, Math.max(0, dbToGain(dbAtFrame(envelope, frame))));
}

/** Speech level (0..1) at a frame; indexes are clamped so frames past the narration read the last value. */
export function envelopeAt(envelope: readonly number[], frame: number): number {
  if (envelope.length === 0) return 0;
  return envelope[Math.min(envelope.length - 1, Math.max(0, Math.round(frame)))] ?? 0;
}
