import { UsageError } from "../pairs/usage.js";
import { writeWavPcm16 } from "./wav.js";

export type Mood = "calm" | "bright" | "focus";
export const MOODS: readonly Mood[] = ["calm", "bright", "focus"];
export const TARGET_LUFS = -23;
const PEAK_CEILING = 0.89;

export interface MusicOptions {
  seconds: number;
  bpm: number;
  key: string;
  mood: Mood;
  seed: number;
  sampleRate: number;
}

export interface Bed {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  lufs: number;
  peak: number;
}

interface MoodSpec {
  barsPerChord: number;
  padCutoff: number;
  padGain: number;
  bassGain: number;
  pluckProb: number;
  pluckStride: number;
  pluckGain: number;
  tick: number;
  kick: number;
  shaker: number;
}

const MOOD: Record<Mood, MoodSpec> = {
  calm: { barsPerChord: 2, padCutoff: 900, padGain: 0.55, bassGain: 0.3, pluckProb: 0.18, pluckStride: 2, pluckGain: 0.16, tick: 0, kick: 0, shaker: 0 },
  bright: { barsPerChord: 1, padCutoff: 1800, padGain: 0.4, bassGain: 0.3, pluckProb: 0.5, pluckStride: 1, pluckGain: 0.2, tick: 0.035, kick: 0, shaker: 0.02 },
  focus: { barsPerChord: 1, padCutoff: 1200, padGain: 0.42, bassGain: 0.32, pluckProb: 0.55, pluckStride: 1, pluckGain: 0.17, tick: 0.045, kick: 0.09, shaker: 0 },
};

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "A minor", "F# major", "Bb minor", "C" (major) -> tonic pitch class and mode. */
export function parseKey(text: string): { tonic: number; minor: boolean } {
  const match = /^\s*([A-Ga-g])([#b]?)\s*(major|minor|maj|min|m)?\s*$/.exec(text);
  if (match === null) throw new UsageError(`--key "${text}" is not like "A minor" or "F# major"`);
  let pitchClass = LETTERS[(match[1] ?? "C").toUpperCase()] ?? 0;
  if (match[2] === "#") pitchClass += 1;
  else if (match[2] === "b") pitchClass -= 1;
  const mode = (match[3] ?? "major").toLowerCase();
  return { tonic: (pitchClass + 12) % 12, minor: mode === "minor" || mode === "min" || mode === "m" };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TABLE_SIZE = 4096;
const SAW = (() => {
  const table = new Float64Array(TABLE_SIZE + 1);
  for (let i = 0; i <= TABLE_SIZE; i++) {
    let v = 0;
    for (let h = 1; h <= 6; h++) v += Math.sin((2 * Math.PI * h * i) / TABLE_SIZE) / h;
    table[i] = v * 0.5;
  }
  return table;
})();

/** Band-limited saw (six harmonics) from a wavetable; `phase` is in cycles. */
function osc(phase: number): number {
  const x = (phase - Math.floor(phase)) * TABLE_SIZE;
  const i = Math.floor(x);
  const a = SAW[i] ?? 0;
  const b = SAW[i + 1] ?? 0;
  return a + (b - a) * (x - i);
}

const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);
const add = (buffer: Float64Array, index: number, value: number): void => {
  buffer[index] = (buffer[index] ?? 0) + value;
};

function kWeight(input: Float32Array, rate: number): Float64Array {
  const f0 = 1681.974450955533;
  const gain = 3.999843853973347;
  const q = 0.7071752369554196;
  const k = Math.tan((Math.PI * f0) / rate);
  const vh = 10 ** (gain / 20);
  const vb = vh ** 0.4996667741545416;
  const a0 = 1 + k / q + k * k;
  const shelf = [(vh + (vb * k) / q + k * k) / a0, (2 * (k * k - vh)) / a0, (vh - (vb * k) / q + k * k) / a0, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  const kh = Math.tan((Math.PI * 38.13547087602444) / rate);
  const qh = 0.5003270373238773;
  const a0h = 1 + kh / qh + kh * kh;
  const high = [1, -2, 1, (2 * (kh * kh - 1)) / a0h, (1 - kh / qh + kh * kh) / a0h];
  let signal = Float64Array.from(input);
  for (const [b0, b1, b2, a1, a2] of [shelf, high] as const) {
    const out = new Float64Array(signal.length);
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let n = 0; n < signal.length; n++) {
      const x = signal[n] ?? 0;
      const y = (b0 ?? 0) * x + (b1 ?? 0) * x1 + (b2 ?? 0) * x2 - (a1 ?? 0) * y1 - (a2 ?? 0) * y2;
      out[n] = y;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
    }
    signal = out;
  }
  return signal;
}

/** ITU-R BS.1770 integrated loudness (400 ms blocks, 75 % overlap, -70 LUFS and -10 LU gates) of a stereo/mono signal. */
export function integratedLufs(channels: readonly Float32Array[], rate: number): number {
  const weighted = channels.map((c) => kWeight(c, rate));
  const length = weighted[0]?.length ?? 0;
  const prefix = weighted.map((w) => {
    const sums = new Float64Array(length + 1);
    for (let i = 0; i < length; i++) sums[i + 1] = (sums[i] ?? 0) + (w[i] ?? 0) ** 2;
    return sums;
  });
  const block = Math.round(0.4 * rate);
  const hop = Math.round(0.1 * rate);
  const energies: number[] = [];
  for (let start = 0; start + block <= length; start += hop) {
    let z = 0;
    for (const sums of prefix) z += ((sums[start + block] ?? 0) - (sums[start] ?? 0)) / block;
    energies.push(z);
  }
  const loudness = (z: number): number => -0.691 + 10 * Math.log10(Math.max(z, 1e-12));
  const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;
  const absolute = energies.filter((z) => loudness(z) > -70);
  if (absolute.length === 0) return Number.NEGATIVE_INFINITY;
  const gate = loudness(mean(absolute)) - 10;
  const gated = absolute.filter((z) => loudness(z) > gate);
  return gated.length === 0 ? Number.NEGATIVE_INFINITY : loudness(mean(gated));
}

export function synthesizeBed(options: MusicOptions): Bed {
  const { seconds, bpm, mood, seed, sampleRate: rate } = options;
  if (!(seconds >= 4 && seconds <= 3600)) throw new UsageError("--seconds must be 4-3600");
  if (!(bpm >= 40 && bpm <= 200)) throw new UsageError("--bpm must be 40-200");
  if (!MOODS.includes(mood)) throw new UsageError(`--mood must be one of ${MOODS.join(", ")}`);
  if (!Number.isInteger(seed)) throw new UsageError("--seed must be an integer");
  if (!Number.isInteger(rate) || rate < 22050 || rate > 96000) throw new UsageError("--sample-rate must be 22050-96000");
  const { tonic, minor } = parseKey(options.key);
  const spec = MOOD[mood];
  const rng = mulberry32(seed);
  const length = Math.round(seconds * rate);
  const tail = Math.round(Math.min(4, seconds / 2) * rate);
  const total = length + tail;
  const left = new Float64Array(total);
  const right = new Float64Array(total);
  const beat = 60 / bpm;
  const chordSeconds = beat * 4 * spec.barsPerChord;
  const chords = minor
    ? [{ root: 0, third: 3 }, { root: 8, third: 4 }, { root: 3, third: 4 }, { root: 10, third: 4 }]
    : [{ root: 0, third: 4 }, { root: 7, third: 4 }, { root: 9, third: 3 }, { root: 5, third: 4 }];
  const chordCount = Math.ceil(seconds / chordSeconds);
  const chordAt = (k: number) => chords[k % chords.length] ?? { root: 0, third: 4 };

  // Pad: three detuned band-limited saws per chord tone, one-pole low-passed, slow attack, long release (the release runs into the tail).
  const padLeft = new Float64Array(total);
  const padRight = new Float64Array(total);
  const attack = 1.2;
  const release = 1.5;
  for (let k = 0; k < chordCount; k++) {
    const t0 = k * chordSeconds;
    const t1 = Math.min(seconds, (k + 1) * chordSeconds);
    const chord = chordAt(k);
    let base = 48 + ((tonic + chord.root) % 12);
    if (base < 52) base += 12;
    const first = Math.round(t0 * rate);
    const last = Math.min(total, Math.round((t1 + release) * rate));
    for (const interval of [0, chord.third, 7]) {
      const f = hz(base + interval);
      const steps = [f * 0.99596 / rate, f / rate, f * 1.00405 / rate];
      const phases = [rng(), rng(), rng()];
      for (let i = first; i < last; i++) {
        const t = i / rate;
        const up = Math.min(1, (t - t0) / attack);
        const env = up * up * (3 - 2 * up) * (t < t1 ? 1 : 0.5 * (1 + Math.cos(Math.PI * Math.min(1, (t - t1) / release))));
        const a = osc(phases[0] as number);
        const b = osc(phases[1] as number);
        const c = osc(phases[2] as number);
        phases[0] = (phases[0] as number) + (steps[0] as number);
        phases[1] = (phases[1] as number) + (steps[1] as number);
        phases[2] = (phases[2] as number) + (steps[2] as number);
        add(padLeft, i, env * (a + 0.7 * b));
        add(padRight, i, env * (0.7 * b + c));
      }
    }
  }
  const alpha = 1 - Math.exp((-2 * Math.PI * spec.padCutoff) / rate);
  let yl = 0;
  let yr = 0;
  for (let i = 0; i < total; i++) {
    yl += alpha * ((padLeft[i] ?? 0) - yl);
    yr += alpha * ((padRight[i] ?? 0) - yr);
    add(left, i, yl * spec.padGain);
    add(right, i, yr * spec.padGain);
  }

  // Bass: a quiet sine with a little second harmonic on each chord root.
  for (let k = 0; k < chordCount; k++) {
    const t0 = k * chordSeconds;
    const t1 = Math.min(seconds, (k + 1) * chordSeconds);
    const f = hz(36 + ((tonic + chordAt(k).root) % 12));
    const first = Math.round(t0 * rate);
    const last = Math.min(total, Math.round((t1 + 0.4) * rate));
    for (let i = first; i < last; i++) {
      const t = i / rate;
      const env = Math.min(1, (t - t0) / 0.03) * (0.55 + 0.45 * Math.exp(-(t - t0) / 1.2)) * (t < t1 ? 1 : Math.max(0, 1 - (t - t1) / 0.4));
      const v = (Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t)) * env * spec.bassGain;
      add(left, i, v);
      add(right, i, v);
    }
  }

  // Pluck: a sparse arpeggio on the eighth-note grid (three random draws per step keep the stream seed-stable).
  for (let step = 0; ; step++) {
    const t = (step * beat) / 2;
    if (t >= seconds) break;
    const chance = rng();
    const pick = rng();
    const velocity = 0.85 + 0.3 * rng();
    if (step % spec.pluckStride !== 0 || chance >= spec.pluckProb) continue;
    const chord = chordAt(Math.floor(t / chordSeconds));
    const index = Math.floor(pick * 4);
    let midi = 72 + ((tonic + chord.root) % 12) + ([0, chord.third, 7, 12][index] ?? 0);
    if (midi > 88) midi -= 12;
    const w = 2 * Math.PI * hz(midi);
    const pan = (index - 1.5) / 6;
    const gl = Math.cos(((pan + 1) * Math.PI) / 4);
    const gr = Math.sin(((pan + 1) * Math.PI) / 4);
    const first = Math.round(t * rate);
    const count = Math.min(total - first, Math.round(1.6 * rate));
    for (let j = 0; j < count; j++) {
      const tt = j / rate;
      const env = Math.exp(-tt / 0.35) * Math.min(1, tt / 0.004);
      const v = (Math.sin(w * tt) + 0.3 * Math.sin(2 * w * tt) * Math.exp(-tt / 0.15)) * env * velocity * spec.pluckGain;
      add(left, first + j, v * gl);
      add(right, first + j, v * gr);
    }
  }

  // Very soft percussion: a high-passed noise tick, an offbeat shaker and a low sine kick, per mood.
  const burst = (t: number, level: number): void => {
    const first = Math.round(t * rate);
    const count = Math.min(total - first, Math.round(0.014 * rate));
    let previous = 0;
    for (let j = 0; j < count; j++) {
      const noise = rng() * 2 - 1;
      const v = (noise - previous) * Math.exp(-j / rate / 0.004) * level;
      previous = noise;
      add(left, first + j, v);
      add(right, first + j, v);
    }
  };
  for (let b = 0; b * beat < seconds; b++) {
    const t = b * beat;
    if (spec.tick > 0) burst(t, spec.tick * (b % 4 === 0 ? 1.5 : 1));
    if (spec.shaker > 0 && t + beat / 2 < seconds) burst(t + beat / 2, spec.shaker);
    if (spec.kick > 0 && b % 2 === 0) {
      const first = Math.round(t * rate);
      const count = Math.min(total - first, Math.round(0.16 * rate));
      let phase = 0;
      for (let j = 0; j < count; j++) {
        const tt = j / rate;
        phase += (50 + 70 * Math.exp(-tt / 0.03)) / rate;
        const v = Math.sin(2 * Math.PI * phase) * Math.exp(-tt / 0.06) * spec.kick;
        add(left, first + j, v);
        add(right, first + j, v);
      }
    }
  }

  // Loop seam: fold everything that rings past the end back onto the start, so the end continues into the beginning.
  for (let i = 0; i < tail; i++) {
    add(left, i, left[length + i] ?? 0);
    add(right, i, right[length + i] ?? 0);
  }
  const bedLeft = Float32Array.from(left.subarray(0, length));
  const bedRight = Float32Array.from(right.subarray(0, length));
  let gain = 10 ** ((TARGET_LUFS - integratedLufs([bedLeft, bedRight], rate)) / 20);
  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(bedLeft[i] ?? 0), Math.abs(bedRight[i] ?? 0));
  if (peak * gain > PEAK_CEILING) gain = PEAK_CEILING / peak;
  for (let i = 0; i < length; i++) {
    bedLeft[i] = (bedLeft[i] ?? 0) * gain;
    bedRight[i] = (bedRight[i] ?? 0) * gain;
  }
  return { left: bedLeft, right: bedRight, sampleRate: rate, lufs: integratedLufs([bedLeft, bedRight], rate), peak: peak * gain };
}

/** 16-bit stereo PCM WAV of a bed; the same bed always gives the same bytes. */
export function encodeBed(bed: Bed): Buffer {
  const samples = new Int16Array(bed.left.length * 2);
  const quantise = (v: number): number => Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
  for (let i = 0; i < bed.left.length; i++) {
    samples[i * 2] = quantise(bed.left[i] ?? 0);
    samples[i * 2 + 1] = quantise(bed.right[i] ?? 0);
  }
  return writeWavPcm16(samples, bed.sampleRate, 2);
}
