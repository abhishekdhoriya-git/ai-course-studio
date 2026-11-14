/** Deterministic randomness for the planner: no Math.random, no clocks. */

/** FNV-1a (32 bit) over the UTF-8 bytes of the parts, joined with NUL so ("ab", "c") differs from ("a", "bc"). */
export function hashSeed(...parts: string[]): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(parts.join("\u0000"))) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** mulberry32: small, fast PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Index drawn with probability proportional to `weights` (all >= 0, total > 0) from one uniform draw `u` in [0, 1). */
export function weightedIndex(u: number, weights: readonly number[]): number {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!(total > 0)) throw new RangeError("weightedIndex needs a positive total weight");
  let target = u * total;
  let lastPositive = 0;
  for (let index = 0; index < weights.length; index++) {
    const weight = weights[index] ?? 0;
    if (weight > 0) lastPositive = index;
    target -= weight;
    if (target < 0 && weight > 0) return index;
  }
  return lastPositive;
}
