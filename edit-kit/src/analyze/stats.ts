/** Small deterministic statistics helpers shared by every analyzer (no randomness, no locale dependence). */

export interface DistStats {
  n: number;
  mean: number;
  median: number;
  p10: number;
  p25: number;
  p75: number;
  p90: number;
  min: number;
  max: number;
}

/** Duration quantities are always published twice: frames at the source fps and milliseconds. */
export interface Dur {
  frames: number;
  ms: number;
}

export interface DurStats {
  frames: DistStats;
  ms: DistStats;
}

export function round(value: number, digits = 3): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function framesToMs(frames: number, fps: number): number {
  return (frames * 1000) / fps;
}

export function msToFrames(ms: number, fps: number): number {
  return (ms * fps) / 1000;
}

export function dur(frames: number, fps: number): Dur {
  return { frames: round(frames, 2), ms: round(framesToMs(frames, fps), 1) };
}

export function durFromMs(ms: number, fps: number): Dur {
  return { frames: round(msToFrames(ms, fps), 2), ms: round(ms, 1) };
}

export function sum(values: ArrayLike<number>): number {
  let total = 0;
  for (let i = 0; i < values.length; i++) total += values[i]!;
  return total;
}

export function mean(values: ArrayLike<number>): number {
  return values.length === 0 ? Number.NaN : sum(values) / values.length;
}

/** Linear-interpolated percentile (type 7) of an already sorted array; q in [0,1]. */
export function percentileSorted(sorted: ArrayLike<number>, q: number): number {
  if (sorted.length === 0) return Number.NaN;
  if (sorted.length === 1) return sorted[0]!;
  const position = Math.min(Math.max(q, 0), 1) * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const low = sorted[lower]!;
  const high = sorted[upper]!;
  return low + (high - low) * (position - lower);
}

export function percentile(values: ArrayLike<number>, q: number): number {
  return percentileSorted(Float64Array.from(values).sort(), q);
}

export function median(values: ArrayLike<number>): number {
  return percentile(values, 0.5);
}

export function distStats(values: ArrayLike<number>, digits = 3): DistStats {
  const sorted = Float64Array.from(values).sort();
  const n = sorted.length;
  if (n === 0) return { n: 0, mean: Number.NaN, median: Number.NaN, p10: Number.NaN, p25: Number.NaN, p75: Number.NaN, p90: Number.NaN, min: Number.NaN, max: Number.NaN };
  return {
    n,
    mean: round(mean(sorted), digits),
    median: round(percentileSorted(sorted, 0.5), digits),
    p10: round(percentileSorted(sorted, 0.1), digits),
    p25: round(percentileSorted(sorted, 0.25), digits),
    p75: round(percentileSorted(sorted, 0.75), digits),
    p90: round(percentileSorted(sorted, 0.9), digits),
    min: round(sorted[0]!, digits),
    max: round(sorted[n - 1]!, digits),
  };
}

/** Stats of a quantity measured in frames, published as frames and as milliseconds at `fps`. */
export function durStatsFromFrames(frames: ArrayLike<number>, fps: number): DurStats {
  const ms = Array.from({ length: frames.length }, (_, i) => framesToMs(frames[i]!, fps));
  return { frames: distStats(frames, 2), ms: distStats(ms, 1) };
}

export function durStatsFromMs(ms: ArrayLike<number>, fps: number): DurStats {
  const frames = Array.from({ length: ms.length }, (_, i) => msToFrames(ms[i]!, fps));
  return { frames: distStats(frames, 2), ms: distStats(ms, 1) };
}

/** Counts per [edges[i], edges[i+1]) bin plus a final open bin; edges must ascend. */
export function histogram(values: ArrayLike<number>, edges: readonly number[]): number[] {
  const counts = new Array<number>(edges.length).fill(0);
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    let bin = -1;
    for (let e = 0; e < edges.length; e++) {
      if (v >= edges[e]!) bin = e;
      else break;
    }
    if (bin >= 0) counts[bin] = (counts[bin] ?? 0) + 1;
  }
  return counts;
}

export function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

export function dbToLinear(db: number): number {
  return 10 ** (db / 20);
}

export function linearToDb(linear: number): number {
  return linear <= 0 ? Number.NEGATIVE_INFINITY : 20 * Math.log10(linear);
}

/** Small seeded PRNG (mulberry32) for deterministic sampling. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
