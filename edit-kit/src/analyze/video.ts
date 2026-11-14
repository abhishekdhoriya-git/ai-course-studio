import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FrameCache } from "./decode.js";
import { FEATURE_COUNT, FI } from "./features.js";
import { distStats, durStatsFromFrames, round } from "./stats.js";

export const SHOT_CLASSES = ["presenter-full-frame", "light-graphic", "dark-screen", "screen-with-presenter-bubble", "other"] as const;
export type ShotClass = (typeof SHOT_CLASSES)[number];
export const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;
export type TransitionType = "cut" | "crossfade" | "slide-or-wipe" | "zoom" | "other";
export const BASES = ["light", "dark", "mid", "n/a"] as const;

/** Corner search box (fraction of the frame) and the warm-pixel share that marks a presenter bubble. */
export const BOX_W = 0.24;
export const BOX_H = 0.46;
const WARM_MIN = 0.3;

export interface Labels {
  kind: Uint8Array; // 0 none, 1 bubble in one corner, 2 presenter full frame
  corner: Int8Array;
  base: Uint8Array; // 0 light, 1 dark, 2 mid, 3 presenter
  sig: Int16Array;
}

export interface Boundary {
  frame: number;
  startFrame: number;
  endFrame: number;
  type: TransitionType;
  variant: string | null;
  tier: "scene" | "jump";
  lengthFrames: number;
  ncc: number;
  confidence: "high" | "medium" | "low";
}

export interface InSceneEvent {
  frame: number;
  endFrame: number;
  cls: ShotClass;
  kind: "spike" | "run" | "gradual";
}

export interface Shot {
  index: number;
  startFrame: number;
  endFrame: number;
  cls: ShotClass;
  base: (typeof BASES)[number];
  corner: (typeof CORNERS)[number] | null;
}

export interface Structure {
  shots: Shot[];
  boundaries: Boundary[];
  inScene: InSceneEvent[];
  labels: Labels;
}

export function cornerBox(w: number, h: number, corner: number): { x: number; y: number; w: number; h: number } {
  const bw = Math.round(w * BOX_W);
  const bh = Math.round(h * BOX_H);
  return { x: corner === 1 || corner === 3 ? w - bw : 0, y: corner >= 2 ? h - bh : 0, w: bw, h: bh };
}

/** Warm-pixel share inside each corner box, per frame (4 floats per frame), cached next to the thumbnails. */
export function cornerWarm(cache: FrameCache): Float32Array {
  const path = join(cache.dir, "corner.f32");
  const n = cache.frames;
  if (existsSync(path)) {
    const raw = readFileSync(path);
    if (raw.byteLength === n * 16) return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  }
  const w = cache.meta.thumbW;
  const h = cache.meta.thumbH;
  const boxes = [0, 1, 2, 3].map((k) => cornerBox(w, h, k));
  const out = new Float32Array(n * 4);
  cache.forEachThumb((f, rgb) => {
    for (let k = 0; k < 4; k++) {
      const box = boxes[k]!;
      let warm = 0;
      for (let y = box.y; y < box.y + box.h; y++) {
        for (let x = box.x; x < box.x + box.w; x++) {
          const o = (y * w + x) * 3;
          const r = rgb[o]!;
          const g = rgb[o + 1]!;
          const b = rgb[o + 2]!;
          const mx = Math.max(r, g, b);
          const mn = Math.min(r, g, b);
          if (r - b >= 14 && r >= 30 && mx > 0 && (mx - mn) / mx >= 0.12) warm++;
        }
      }
      out[f * 4 + k] = warm / (box.w * box.h);
    }
  });
  writeFileSync(path, Buffer.from(out.buffer));
  return out;
}

export function labelFrames(cache: FrameCache, warm: Float32Array): Labels {
  const n = cache.frames;
  const feat = cache.featureTable();
  const kind = new Uint8Array(n);
  const corner = new Int8Array(n).fill(-1);
  const base = new Uint8Array(n);
  const sig = new Int16Array(n);
  for (let f = 0; f < n; f++) {
    const y = feat[f * FEATURE_COUNT + FI.y]!;
    const skinC = feat[f * FEATURE_COUNT + FI.skinC]!;
    let nWarm = 0;
    let best = -1;
    let bestValue = 0;
    for (let k = 0; k < 4; k++) {
      const v = warm[f * 4 + k]!;
      if (v >= WARM_MIN) nWarm++;
      if (v > bestValue) {
        bestValue = v;
        best = k;
      }
    }
    let b = y >= 150 ? 0 : y <= 100 ? 1 : 2;
    if (nWarm >= 3 || (skinC >= 0.3 && b !== 0 && nWarm >= 2)) {
      kind[f] = 2;
      b = 3;
    } else if (nWarm === 1) {
      kind[f] = 1;
      corner[f] = best;
    }
    base[f] = b;
    sig[f] = kind[f] === 2 ? 300 : kind[f] === 1 ? 100 + corner[f]! * 10 + b : b;
  }
  return { kind, corner, base, sig };
}

function majoritySig(sig: Int16Array, from: number, to: number): number {
  const lo = Math.max(0, from);
  const hi = Math.min(sig.length - 1, to);
  if (hi < lo) return -1;
  const counts = new Map<number, number>();
  for (let i = lo; i <= hi; i++) counts.set(sig[i]!, (counts.get(sig[i]!) ?? 0) + 1);
  let best = -1;
  let bestCount = -1;
  for (const [s, c] of counts) {
    if (c > bestCount || (c === bestCount && s < best)) {
      best = s;
      bestCount = c;
    }
  }
  return best;
}

interface RawEvent {
  start: number;
  end: number;
  kind: "spike" | "run" | "gradual";
}

/**
 * Candidate events from the per-frame series: isolated single-frame spikes (hard-cut candidates), runs of large frame
 * changes (fast stylised transitions) and long low-slope colour drifts (classic dissolves/fades).
 */
export function findEvents(ncc: Float32Array, hist: Float32Array, chg: Float32Array): RawEvent[] {
  const n = ncc.length;
  const events: RawEvent[] = [];
  const blocked = new Uint8Array(n);
  const runs: { start: number; end: number }[] = [];
  for (let i = 1; i < n; i++) {
    if (!(ncc[i]! >= 0.5 || hist[i]! >= 0.1)) continue;
    const last = runs[runs.length - 1];
    if (last !== undefined && i - last.end <= 2) last.end = i;
    else runs.push({ start: i, end: i });
  }
  for (const r of runs) {
    if (r.end - r.start + 1 < 3) continue;
    events.push({ start: r.start, end: r.end, kind: "run" });
    for (let i = Math.max(0, r.start - 1); i <= Math.min(n - 1, r.end + 1); i++) blocked[i] = 1;
  }
  const win = 12;
  let sumH = 0;
  const marks = new Uint8Array(n);
  for (let t = 1; t < n; t++) {
    sumH += hist[t]!;
    if (t > win) sumH -= hist[t - win]!;
    if (t < win || sumH < 0.4) continue;
    let mx = 0;
    for (let k = t - win + 1; k <= t; k++) mx = Math.max(mx, hist[k]!);
    if (mx < 0.15) for (let k = t - win + 1; k <= t; k++) marks[k] = 1;
  }
  const grads: { start: number; end: number }[] = [];
  for (let i = 1; i < n; i++) {
    if (marks[i] === 0) continue;
    const last = grads[grads.length - 1];
    if (last !== undefined && i - last.end <= 3) last.end = i;
    else grads.push({ start: i, end: i });
  }
  for (const g of grads) {
    if (g.end - g.start + 1 < 8) continue;
    let overlaps = false;
    for (let i = g.start; i <= g.end; i++) if (blocked[i] === 1) overlaps = true;
    if (overlaps) continue;
    events.push({ start: g.start, end: g.end, kind: "gradual" });
    for (let i = g.start; i <= g.end; i++) blocked[i] = 1;
  }
  const spikes: { i: number; v: number }[] = [];
  for (let i = 3; i < n - 3; i++) {
    if (blocked[i] === 1) continue;
    if (!(ncc[i]! > 0.1 || hist[i]! > 0.08 || chg[i]! > 0.15)) continue;
    let neigh = 0;
    for (let k = -3; k <= 3; k++) if (k !== 0) neigh = Math.max(neigh, ncc[i + k]!);
    const strong = ncc[i]! >= 0.9 && hist[i]! >= 0.2;
    if (neigh < 0.5 * ncc[i]! || strong) spikes.push({ i, v: ncc[i]! });
  }
  let last: { i: number; v: number } | undefined;
  for (const s of spikes) {
    if (last !== undefined && s.i - last.i <= 2) {
      if (s.v > last.v) {
        last.i = s.i;
        last.v = s.v;
      }
      continue;
    }
    last = { ...s };
    events.push({ start: -1, end: -1, kind: "spike" });
    const ev = events[events.length - 1]!;
    const ref = last;
    Object.defineProperty(ev, "start", { get: () => ref.i, enumerable: true });
    Object.defineProperty(ev, "end", { get: () => ref.i, enumerable: true });
  }
  return events.map((e) => ({ start: e.start, end: e.end, kind: e.kind })).sort((a, b) => a.start - b.start);
}

function lumaInto(rgb: Uint8Array, p: number, out: Uint8Array): void {
  for (let q = 0, i = 0; q < p; q++, i += 3) out[q] = (54 * rgb[i]! + 183 * rgb[i + 1]! + 19 * rgb[i + 2]! + 128) >> 8;
}

function pairMetrics(a: Uint8Array, b: Uint8Array, w: number, h: number, corner: number): { ncc: number; chg: number; bubMad: number } {
  const p = w * h;
  const la = new Uint8Array(p);
  const lb = new Uint8Array(p);
  lumaInto(a, p, la);
  lumaInto(b, p, lb);
  let sa = 0;
  let sb = 0;
  let saa = 0;
  let sbb = 0;
  let sab = 0;
  let changed = 0;
  let bubSum = 0;
  let bubN = 0;
  const box = corner >= 0 ? cornerBox(w, h, corner) : null;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const q = y * w + x;
      const u = la[q]!;
      const v = lb[q]!;
      sa += u;
      sb += v;
      saa += u * u;
      sbb += v * v;
      sab += u * v;
      const d = u > v ? u - v : v - u;
      if (d > 24) changed++;
      if (box !== null && x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h) {
        bubSum += d;
        bubN++;
      }
    }
  }
  const va = p * saa - sa * sa;
  const vb = p * sbb - sb * sb;
  const flat = p * p;
  let ncc: number;
  if (va < flat && vb < flat) ncc = Math.abs(sa - sb) / p < 8 ? 0 : 1;
  else if (va < flat || vb < flat) ncc = 1;
  else ncc = 1 - (p * sab - sa * sb) / Math.sqrt(va * vb);
  return { ncc, chg: changed / p, bubMad: bubN > 0 ? bubSum / bubN : -1 };
}

function rmsDiff(x: Uint8Array, y: Uint8Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    const d = x[i]! - y[i]!;
    s += d * d;
  }
  return Math.sqrt(s / x.length);
}

function zoomResidual(f: Uint8Array, x: Uint8Array, w: number, h: number, s: number): number {
  let sum = 0;
  let count = 0;
  const cx = w / 2;
  const cy = h / 2;
  for (let yy = 0; yy < h; yy += 2) {
    for (let xx = 0; xx < w; xx += 2) {
      const sx = Math.min(w - 1, Math.max(0, Math.round(cx + (xx - cx) / s)));
      const sy = Math.min(h - 1, Math.max(0, Math.round(cy + (yy - cy) / s)));
      const o = (yy * w + xx) * 3;
      const q = (sy * w + sx) * 3;
      for (let c = 0; c < 3; c++) {
        const d = f[o + c]! - x[q + c]!;
        sum += d * d;
        count++;
      }
    }
  }
  return Math.sqrt(sum / count);
}

/**
 * Classifies a multi-frame transition from its end frames A and B and the frames in between:
 * burn (orange light-leak gradient), dip (through black/white), crossfade (frames collinear with A and B in pixel
 * space), slide/wipe (columns split coherently between A and B), blur dissolve, zoom (scaled copy of A or B), else other.
 */
export function classifyTransition(cache: FrameCache, start: number, end: number): { type: TransitionType; variant: string | null; confidence: "medium" | "low" } {
  const other = { type: "other" as TransitionType, variant: null, confidence: "low" as const };
  const w = cache.meta.thumbW;
  const h = cache.meta.thumbH;
  const p = w * h;
  const bytes = p * 3;
  const a = Math.max(0, start - 1);
  const b = Math.min(cache.frames - 1, end + 1);
  const count = b - a + 1;
  if (count < 4 || count > 60) return other;
  const block = cache.thumbs(a, count);
  if (block.length < count * bytes) return other;
  const fr = (i: number): Uint8Array => block.subarray(i * bytes, (i + 1) * bytes);
  const A = fr(0);
  const B = fr(count - 1);
  const D = rmsDiff(A, B);
  if (D < 6) return other;
  const stats = (x: Uint8Array): { y: number; chroma: number; orange: number; edge: number } => {
    let sy = 0;
    let sc = 0;
    let orange = 0;
    let strong = 0;
    const luma = new Uint8Array(p);
    for (let q = 0, i = 0; q < p; q++, i += 3) {
      const r = x[i]!;
      const g = x[i + 1]!;
      const bl = x[i + 2]!;
      luma[q] = (54 * r + 183 * g + 19 * bl + 128) >> 8;
      sy += luma[q]!;
      sc += Math.max(r, g, bl) - Math.min(r, g, bl);
      if (r >= 150 && g >= 40 && g <= 215 && bl < 110 && r - bl > 80) orange++;
    }
    for (let y = 1; y < h - 1; y++) {
      for (let xx = 1; xx < w - 1; xx++) {
        const q = y * w + xx;
        if (Math.abs(luma[q + 1]! - luma[q - 1]!) + Math.abs(luma[q + w]! - luma[q - w]!) > 40) strong++;
      }
    }
    return { y: sy / p, chroma: sc / p, orange: orange / p, edge: strong / p };
  };
  const sa = stats(A);
  const sb = stats(B);
  const cs: number[] = [];
  const coh: number[] = [];
  const share: number[] = [];
  let orangeFrames = 0;
  let dip = false;
  let edgeMin = 1;
  const mids: number[] = [];
  for (let i = 1; i < count - 1; i++) {
    const f = fr(i);
    mids.push(i);
    const dA = rmsDiff(f, A);
    const dB = rmsDiff(f, B);
    cs.push((dA + dB) / D);
    const st = stats(f);
    if (st.orange >= 0.2) orangeFrames++;
    if (st.y < Math.min(sa.y, sb.y) - 45 && st.chroma < 30) dip = true;
    if (st.y > Math.max(sa.y, sb.y) + 25 && st.chroma < 20 && st.y > 235) dip = true;
    edgeMin = Math.min(edgeMin, st.edge);
    const aLike = new Uint8Array(w);
    let bCount = 0;
    for (let x = 0; x < w; x++) {
      let ca = 0;
      let cb = 0;
      for (let y = 0; y < h; y++) {
        const o = (y * w + x) * 3;
        for (let c = 0; c < 3; c++) {
          ca += Math.abs(f[o + c]! - A[o + c]!);
          cb += Math.abs(f[o + c]! - B[o + c]!);
        }
      }
      if (cb < ca) {
        aLike[x] = 1;
        bCount++;
      }
    }
    share.push(bCount / w);
    const prefix = new Int32Array(w + 1);
    for (let x = 0; x < w; x++) prefix[x + 1] = prefix[x]! + aLike[x]!;
    let bestMismatch = w;
    for (let s = 0; s <= w; s++) {
      const bLeft = prefix[s]!;
      const m1 = bLeft + (w - s - (prefix[w]! - prefix[s]!));
      const m2 = s - bLeft + (prefix[w]! - prefix[s]!);
      bestMismatch = Math.min(bestMismatch, m1, m2);
    }
    coh.push(1 - bestMismatch / w);
  }
  const sorted = [...cs].sort((u, v) => u - v);
  const medC = sorted[Math.floor(sorted.length / 2)] ?? 9;
  const meanCoh = coh.reduce((u, v) => u + v, 0) / Math.max(1, coh.length);
  const span = Math.max(...share) - Math.min(...share);
  if (orangeFrames >= 2) return { type: "other", variant: "burn-flash", confidence: "medium" };
  if (dip) return { type: "other", variant: "dip-to-black-or-white", confidence: "medium" };
  if (medC <= 1.12) return { type: "crossfade", variant: null, confidence: "medium" };
  if (meanCoh >= 0.78 && span >= 0.4) return { type: "slide-or-wipe", variant: null, confidence: "medium" };
  if (edgeMin < 0.6 * Math.min(sa.edge, sb.edge) && medC <= 1.5) return { type: "crossfade", variant: "blur", confidence: "low" };
  let zoomBest = Infinity;
  for (const i of mids.filter((_, k) => k % 2 === 0).slice(0, 5)) {
    const f = fr(i);
    for (const s of [1.1, 1.25, 1.5, 1.8]) zoomBest = Math.min(zoomBest, zoomResidual(f, A, w, h, s), zoomResidual(f, B, w, h, s));
  }
  const unscaled = Math.min(...mids.slice(0, 5).map((i) => Math.min(rmsDiff(fr(i), A), rmsDiff(fr(i), B))));
  if (zoomBest < 0.6 * unscaled) return { type: "zoom", variant: null, confidence: "low" };
  return { type: "other", variant: null, confidence: "low" };
}

function decide(before: number, after: number, kind: RawEvent["kind"], m: { ncc: number; chg: number; bubMad: number }): "scene" | "jump" | null {
  if (before !== after) return "scene";
  if (before >= 300) return kind === "spike" && m.ncc >= 0.1 ? "jump" : null;
  if (before >= 100) return m.bubMad >= 6 && m.ncc >= 0.1 ? "jump" : null;
  return m.ncc >= 0.7 && m.chg >= 0.4 ? "scene" : null;
}

function shotOfFrame(shots: readonly Shot[], frame: number): Shot {
  let lo = 0;
  let hi = shots.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (shots[mid]!.startFrame <= frame) lo = mid;
    else hi = mid - 1;
  }
  return shots[lo]!;
}

export function shotIndexAt(shots: readonly Shot[], frame: number): number {
  return shotOfFrame(shots, frame).index;
}

function buildShot(labels: Labels, index: number, startFrame: number, endFrame: number): Shot {
  const len = endFrame - startFrame;
  const margin = Math.min(8, Math.floor(len / 4));
  const lo = startFrame + margin;
  const hi = Math.max(lo + 1, endFrame - margin);
  const kinds = [0, 0, 0];
  const bases = [0, 0, 0, 0];
  const corners = [0, 0, 0, 0];
  for (let f = lo; f < hi && f < labels.kind.length; f++) {
    kinds[labels.kind[f]!]!++;
    bases[labels.base[f]!]!++;
    if (labels.corner[f]! >= 0) corners[labels.corner[f]!]!++;
  }
  const kind = kinds[2]! >= kinds[1]! && kinds[2]! >= kinds[0]! ? 2 : kinds[1]! >= kinds[0]! ? 1 : 0;
  let base = 0;
  for (let b = 1; b < 3; b++) if (bases[b]! > bases[base]!) base = b;
  let corner = 0;
  for (let c = 1; c < 4; c++) if (corners[c]! > corners[corner]!) corner = c;
  const cls: ShotClass = kind === 2 ? "presenter-full-frame" : kind === 1 ? "screen-with-presenter-bubble" : base === 0 ? "light-graphic" : base === 1 ? "dark-screen" : "other";
  return { index, startFrame, endFrame, cls, base: kind === 2 ? "n/a" : (BASES[base] ?? "mid"), corner: kind === 1 ? CORNERS[corner]! : null };
}

export function analyzeStructure(cache: FrameCache): Structure {
  const n = cache.frames;
  const warm = cornerWarm(cache);
  const labels = labelFrames(cache, warm);
  const events = findEvents(cache.series(FI.ncc), cache.series(FI.hist), cache.series(FI.chg));
  const w = cache.meta.thumbW;
  const h = cache.meta.thumbH;
  const nccSeries = cache.series(FI.ncc);
  const accepted: Boundary[] = [];
  const rejected: { start: number; end: number; kind: RawEvent["kind"] }[] = [];
  for (const ev of events) {
    const before = majoritySig(labels.sig, ev.start - 9, ev.start - 4);
    const after = majoritySig(labels.sig, ev.end + 4, ev.end + 9);
    const a = Math.max(0, ev.start - 1);
    const b = Math.min(n - 1, ev.kind === "spike" ? ev.start : ev.end + 1);
    const corner = before >= 100 && before < 300 ? Math.floor((before - 100) / 10) : -1;
    const m = pairMetrics(cache.thumb(a), cache.thumb(b), w, h, corner);
    const tier = decide(before, after, ev.kind, m);
    if (tier === null) {
      rejected.push(ev);
      continue;
    }
    const length = ev.end - ev.start + 1;
    let peak = 0;
    for (let i = ev.start; i <= ev.end; i++) peak = Math.max(peak, nccSeries[i]!);
    if (ev.kind === "spike" || length <= 2) {
      accepted.push({ frame: ev.start, startFrame: ev.start, endFrame: ev.end, type: "cut", variant: tier === "jump" ? "jump-cut" : null, tier, lengthFrames: length, ncc: round(peak, 3), confidence: tier === "scene" ? "high" : "medium" });
    } else {
      const c = classifyTransition(cache, ev.start, ev.end);
      accepted.push({ frame: Math.round((ev.start + ev.end) / 2), startFrame: ev.start, endFrame: ev.end, type: c.type, variant: c.variant, tier, lengthFrames: length, ncc: round(peak, 3), confidence: c.confidence });
    }
  }
  accepted.sort((u, v) => u.frame - v.frame);
  const boundaries: Boundary[] = [];
  for (const bnd of accepted) {
    const last = boundaries[boundaries.length - 1];
    if (bnd.frame < 3 || bnd.frame > n - 3 || (last !== undefined && bnd.frame - last.frame < 3)) continue;
    boundaries.push(bnd);
  }
  const starts = [0, ...boundaries.map((x) => x.frame)];
  const ends = [...boundaries.map((x) => x.frame), n];
  const shots = starts.map((s, i) => buildShot(labels, i, s, ends[i]!));
  const inScene: InSceneEvent[] = rejected.map((ev) => ({ frame: ev.start, endFrame: ev.end, cls: shotOfFrame(shots, ev.start).cls, kind: ev.kind }));
  return { shots, boundaries, inScene, labels };
}

export interface ClassSummary {
  shots: number;
  shotShare: number;
  timeS: number;
  timeShare: number;
  length: ReturnType<typeof durStatsFromFrames>;
}

/** Plain-object summaries (durations in frames and ms) that the orchestrator validates against the zod schema. */
export function summarizeStructure(s: Structure, fps: number, startS: number, windowS: number): Record<string, unknown> {
  const lens = s.shots.map((x) => x.endFrame - x.startFrame);
  const totalFrames = lens.reduce((u, v) => u + v, 0);
  const minutes = Math.max(1, Math.ceil(windowS / 60));
  const perMinute = new Array<number>(minutes).fill(0);
  for (const b of s.boundaries) perMinute[Math.min(minutes - 1, Math.floor(b.frame / fps / 60))]!++;
  const types = ["cut", "crossfade", "slide-or-wipe", "zoom", "other"] as const;
  const byType: Record<string, unknown> = {};
  const variants: Record<string, number> = {};
  for (const t of types) {
    const sel = s.boundaries.filter((b) => b.type === t);
    byType[t] = { count: sel.length, share: round(sel.length / Math.max(1, s.boundaries.length), 4), length: durStatsFromFrames(sel.map((b) => b.lengthFrames), fps) };
  }
  for (const b of s.boundaries) if (b.variant !== null) variants[b.variant] = (variants[b.variant] ?? 0) + 1;
  const classes: Record<string, ClassSummary> = {};
  for (const cls of SHOT_CLASSES) {
    const sel = s.shots.filter((x) => x.cls === cls);
    const frames = sel.map((x) => x.endFrame - x.startFrame);
    const sum = frames.reduce((u, v) => u + v, 0);
    classes[cls] = { shots: sel.length, shotShare: round(sel.length / Math.max(1, s.shots.length), 4), timeS: round(sum / fps, 2), timeShare: round(sum / Math.max(1, totalFrames), 4), length: durStatsFromFrames(frames, fps) };
  }
  const bubbleShots = s.shots.filter((x) => x.cls === "screen-with-presenter-bubble");
  const bubbleFrames = bubbleShots.reduce((u, x) => u + (x.endFrame - x.startFrame), 0);
  const cornerShare: Record<string, number> = {};
  const baseShare: Record<string, number> = {};
  for (const x of bubbleShots) {
    const f = x.endFrame - x.startFrame;
    cornerShare[x.corner ?? "none"] = (cornerShare[x.corner ?? "none"] ?? 0) + f / Math.max(1, bubbleFrames);
    baseShare[x.base] = (baseShare[x.base] ?? 0) + f / Math.max(1, bubbleFrames);
  }
  for (const k of Object.keys(cornerShare)) cornerShare[k] = round(cornerShare[k]!, 4);
  for (const k of Object.keys(baseShare)) baseShare[k] = round(baseShare[k]!, 4);
  const inScene: Record<string, number> = { spike: 0, run: 0, gradual: 0 };
  const inSceneByClass: Record<string, number> = {};
  for (const e of s.inScene) {
    inScene[e.kind]!++;
    inSceneByClass[e.cls] = (inSceneByClass[e.cls] ?? 0) + 1;
  }
  const hard = s.boundaries.filter((b) => b.type === "cut");
  return {
    shots: {
      count: s.shots.length,
      length: durStatsFromFrames(lens, fps),
      meanS: round(totalFrames / fps / Math.max(1, s.shots.length), 2),
      medianS: round(distStats(lens.map((l) => l / fps)).median, 2),
      cutsPerMinute: { overall: round(s.boundaries.length / (windowS / 60), 3), hardCuts: round(hard.length / (windowS / 60), 3), perMinute, windowStartS: startS },
      sceneOnly: (() => {
        const b = [0, ...s.boundaries.filter((x) => x.tier === "scene").map((x) => x.frame), totalFrames];
        const l = b.slice(1).map((v, i) => v - b[i]!);
        return { note: "conservative pacing: scene-signature boundaries only (cuts and multi-frame transitions), without same-scene jump cuts whose bubble-pose evidence could not be verified by eye", count: l.length, length: durStatsFromFrames(l, fps), meanS: round(totalFrames / fps / l.length, 2), medianS: round(distStats(l.map((v) => v / fps)).median, 2), boundariesPerMinute: round((l.length - 1) / (windowS / 60), 3) };
      })(),
      counts: {
        boundaries: s.boundaries.length,
        hardCuts: hard.filter((b) => b.tier === "scene").length,
        jumpCuts: hard.filter((b) => b.tier === "jump").length,
        multiFrameTransitions: s.boundaries.filter((b) => b.type !== "cut").length,
        inSceneEvents: inScene,
        inSceneByClass,
      },
    },
    transitions: { total: s.boundaries.length, byType, variants },
    classes: { perClass: classes, bubbleCornerShare: cornerShare, bubbleBaseShare: baseShare },
  };
}
