import type { FrameCache } from "./decode.js";
import { FI } from "./features.js";
import { detectCaptionBand } from "./captions.js";
import { CORNERS, cornerBox, shotIndexAt, type Shot, type Structure } from "./video.js";
import { distStats, durStatsFromFrames, median, percentile, round } from "./stats.js";

export interface SampleInfo {
  index: number;
  frame: number;
  timeS: number;
  shot: Shot;
  /** At least 8 frames away from a shot edge (outside transitions). */
  stable: boolean;
  /** Entrance animations are over: >= 0.8 s into the shot and >= 0.3 s before its end. */
  settled: boolean;
}

export function keysOfShot(s: Shot): string[] {
  return s.cls === "screen-with-presenter-bubble" ? [s.cls, `${s.cls}:${s.base}`] : [s.cls];
}

export function sampleInfos(cache: FrameCache, s: Structure): SampleInfo[] {
  const out: SampleInfo[] = [];
  for (let i = 0; i < cache.meta.sampleCount; i++) {
    const frame = Math.min(cache.frames - 1, Math.round((i * cache.fps) / cache.meta.sampleFps));
    const shot = s.shots[shotIndexAt(s.shots, frame)]!;
    out.push({
      index: i,
      frame,
      timeS: cache.sampleTime(i),
      shot,
      stable: frame - shot.startFrame >= 8 && shot.endFrame - frame >= 8,
      settled: frame - shot.startFrame >= Math.round(0.8 * cache.fps) && shot.endFrame - frame >= Math.round(0.3 * cache.fps),
    });
  }
  return out;
}

export function pickEven<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return [...items];
  const out: T[] = [];
  for (let k = 0; k < max; k++) out.push(items[Math.floor(((k + 0.5) * items.length) / max)]!);
  return out;
}

const hex = (r: number, g: number, b: number): string => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;

interface Cluster {
  hex: string;
  share: number;
  luma: number;
  chroma: number;
  stdRgb: number;
}

function paletteOf(samples: readonly Uint8Array[], k: number, radius: number): { clusters: Cluster[]; pixels: number } {
  const bins = 32768;
  const cnt = new Float64Array(bins);
  const sr = new Float64Array(bins);
  const sg = new Float64Array(bins);
  const sb = new Float64Array(bins);
  const sq = new Float64Array(bins);
  let pixels = 0;
  for (const rgb of samples) {
    for (let i = 0; i + 2 < rgb.length; i += 9) {
      const r = rgb[i]!;
      const g = rgb[i + 1]!;
      const b = rgb[i + 2]!;
      const idx = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      cnt[idx]!++;
      sr[idx] = sr[idx]! + r;
      sg[idx] = sg[idx]! + g;
      sb[idx] = sb[idx]! + b;
      sq[idx] = sq[idx]! + r * r + g * g + b * b;
      pixels++;
    }
  }
  const remaining = Float64Array.from(cnt);
  const clusters: Cluster[] = [];
  for (let c = 0; c < k; c++) {
    let top = -1;
    let topCount = 0;
    for (let i = 0; i < bins; i++) {
      if (remaining[i]! > topCount) {
        topCount = remaining[i]!;
        top = i;
      }
    }
    if (top < 0 || topCount < pixels * 0.0008) break;
    const cr = sr[top]! / cnt[top]!;
    const cg = sg[top]! / cnt[top]!;
    const cb = sb[top]! / cnt[top]!;
    let n = 0;
    let tr = 0;
    let tg = 0;
    let tb = 0;
    let tq = 0;
    for (let i = 0; i < bins; i++) {
      if (remaining[i]! <= 0) continue;
      const mr = sr[i]! / cnt[i]!;
      const mg = sg[i]! / cnt[i]!;
      const mb = sb[i]! / cnt[i]!;
      if ((mr - cr) ** 2 + (mg - cg) ** 2 + (mb - cb) ** 2 <= radius * radius) {
        n += cnt[i]!;
        tr += sr[i]!;
        tg += sg[i]!;
        tb += sb[i]!;
        tq += sq[i]!;
        remaining[i] = 0;
      }
    }
    const mr = tr / n;
    const mg = tg / n;
    const mb = tb / n;
    clusters.push({ hex: hex(mr, mg, mb), share: n / pixels, luma: 0.2126 * mr + 0.7152 * mg + 0.0722 * mb, chroma: Math.max(mr, mg, mb) - Math.min(mr, mg, mb), stdRgb: Math.sqrt(Math.max(0, tq / n - (mr * mr + mg * mg + mb * mb)) / 3) });
  }
  return { clusters, pixels };
}

function rolesOf(clusters: readonly Cluster[]): Record<string, string | null> | null {
  const bg = clusters[0];
  if (bg === undefined) return null;
  let text: Cluster | null = null;
  let accent: Cluster | null = null;
  let shadow: Cluster | null = null;
  for (const c of clusters.slice(1)) {
    if (c.share >= 0.004 && (text === null || Math.abs(c.luma - bg.luma) > Math.abs(text.luma - bg.luma))) text = c;
    if (c.chroma >= 60 && c.share >= 0.0004 && (accent === null || c.chroma > accent.chroma)) accent = c;
    const d = bg.luma - c.luma;
    if (d >= 6 && d <= 60 && c.chroma <= 30 && c.share >= 0.002 && (shadow === null || c.share > shadow.share)) shadow = c;
  }
  return { background: bg.hex, text: text?.hex ?? null, accent: accent?.hex ?? null, softShadow: shadow?.hex ?? null };
}

function gradeOf(samples: readonly Uint8Array[]): Record<string, unknown> {
  const hist = new Float64Array(256);
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (const rgb of samples) {
    for (let i = 0; i + 2 < rgb.length; i += 9) {
      r += rgb[i]!;
      g += rgb[i + 1]!;
      b += rgb[i + 2]!;
      hist[Math.round(0.2126 * rgb[i]! + 0.7152 * rgb[i + 1]! + 0.0722 * rgb[i + 2]!)]!++;
      n++;
    }
  }
  const at = (q: number): number => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v]!;
      if (acc >= q * n) return v;
    }
    return 255;
  };
  let meanY = 0;
  for (let v = 0; v < 256; v++) meanY += v * hist[v]!;
  meanY /= Math.max(1, n);
  let variance = 0;
  for (let v = 0; v < 256; v++) variance += hist[v]! * (v - meanY) ** 2;
  const mr = r / Math.max(1, n);
  const mb = b / Math.max(1, n);
  return { meanRgb: hex(mr, g / Math.max(1, n), mb), meanLuma: round(meanY, 1), contrastLumaStd: round(Math.sqrt(variance / Math.max(1, n)), 1), lumaP5: at(0.05), lumaP95: at(0.95), warmth: round((mr - mb) / Math.max(1, mr + mb), 3), cast: mr - mb >= 12 ? "warm" : mr - mb <= -12 ? "cool" : "neutral" };
}

export function measurePalette(cache: FrameCache, infos: readonly SampleInfo[]): Record<string, unknown> {
  const keys = new Set<string>();
  for (const i of infos) for (const k of keysOfShot(i.shot)) keys.add(k);
  const used = new Set<number>();
  const perClass: Record<string, unknown> = {};
  for (const key of [...keys].sort()) {
    const picked = pickEven(infos.filter((i) => i.stable && keysOfShot(i.shot).includes(key)), 150);
    if (picked.length === 0) continue;
    const frames = picked.map((i) => {
      used.add(i.index);
      return cache.sample(i.index);
    });
    const pal = paletteOf(frames, 16, 26);
    const entry: Record<string, unknown> = {
      frames: picked.length,
      clusters: pal.clusters.map((c) => ({ hex: c.hex, share: round(c.share, 4), luma: round(c.luma, 0), chroma: round(c.chroma, 0) })),
      roles: rolesOf(pal.clusters),
      colourErrorRgb: round(2 * (pal.clusters[0]?.stdRgb ?? 0), 1),
    };
    if (key === "presenter-full-frame") entry["grade"] = gradeOf(frames);
    perClass[key] = entry;
  }
  return {
    method: "greedy colour clustering (5-bit RGB histogram, merge radius 26/255) over evenly spaced settled hi-res samples (up to 150 per class); shares are pixel shares of the pooled samples; roles: background = biggest cluster, text = most contrasting cluster >= 0.4 % share, accent = most chromatic cluster >= 0.15 % share, softShadow = slightly darker neutral cluster",
    unit: "hex sRGB, pixel share",
    framesUsed: used.size,
    perClass,
    confidence: "medium",
    limits: [
      "Source is H.264 ~72 kbps with 4:2:0 chroma and limited range: flat-area colours carry roughly +-3 to +-6 levels per channel (colourErrorRgb = 2 sigma of the background cluster), and saturated thin strokes are washed towards their surroundings, so accent/text hexes are biased toward the background by a few levels.",
      "YUV->RGB uses the stream's BT.709 tag; thin text and shadows are anti-aliased with the background so their shares are lower bounds.",
    ],
  };
}

function isWarm(r: number, g: number, b: number): boolean {
  const mx = Math.max(r, g, b);
  return r - b >= 14 && r >= 30 && mx > 0 && (mx - Math.min(r, g, b)) / mx >= 0.12;
}

export function measureBubble(cache: FrameCache, infos: readonly SampleInfo[]): Record<string, unknown> {
  const w = cache.meta.sampleW;
  const h = cache.meta.sampleH;
  const picked = pickEven(infos.filter((i) => i.settled && i.shot.cls === "screen-with-presenter-bubble" && i.shot.corner !== null), 300);
  const boxes: { corner: string; x0: number; x1: number; y0: number; y1: number; dark: boolean }[] = [];
  const ringR: number[] = [];
  const ringG: number[] = [];
  const ringB: number[] = [];
  for (const info of picked) {
    const rgb = cache.sample(info.index);
    const ci = CORNERS.indexOf(info.shot.corner!);
    const regionW = Math.round(w * 0.3);
    const regionH = Math.round(h * 0.55);
    const rx = ci === 1 || ci === 3 ? w - regionW : 0;
    const ry = ci >= 2 ? h - regionH : 0;
    const cols = new Int32Array(regionW);
    const rows = new Int32Array(regionH);
    for (let y = 0; y < regionH; y++) {
      for (let x = 0; x < regionW; x++) {
        const o = ((ry + y) * w + rx + x) * 3;
        if (isWarm(rgb[o]!, rgb[o + 1]!, rgb[o + 2]!)) {
          cols[x]!++;
          rows[y]!++;
        }
      }
    }
    const maxC = Math.max(...cols);
    const maxR = Math.max(...rows);
    if (maxC < 20 || maxR < 20) continue;
    const span = (arr: Int32Array, thr: number): [number, number] => {
      let lo = 0;
      while (lo < arr.length && arr[lo]! < thr) lo++;
      let hi = arr.length - 1;
      while (hi > 0 && arr[hi]! < thr) hi--;
      return [lo, hi];
    };
    const [cx0, cx1] = span(cols, 0.35 * maxC);
    const [cy0, cy1] = span(rows, 0.35 * maxR);
    const box = { corner: info.shot.corner!, x0: rx + cx0, x1: rx + cx1, y0: ry + cy0, y1: ry + cy1, dark: info.shot.base === "dark" };
    boxes.push(box);
    if (box.dark) {
      const sample = (x: number, y: number): void => {
        if (x < 0 || y < 0 || x >= w || y >= h) return;
        const o = (y * w + x) * 3;
        const r = rgb[o]!;
        const g = rgb[o + 1]!;
        const b = rgb[o + 2]!;
        if (r >= 55 && g <= 0.5 * r && b <= 0.5 * r) {
          ringR.push(r);
          ringG.push(g);
          ringB.push(b);
        }
      };
      for (let y = box.y0 + Math.round((box.y1 - box.y0) * 0.2); y < box.y0 + Math.round((box.y1 - box.y0) * 0.8); y += 3) {
        for (let d = 1; d <= 4; d++) {
          sample(box.x0 - d, y);
          sample(box.x1 + d, y);
        }
      }
    }
  }
  const ring = 2;
  const pct = (values: number[], digits = 2): Record<string, number> => ({ median: round(median(values), digits), p10: round(percentile(values, 0.1), digits), p90: round(percentile(values, 0.9), digits) });
  const corners: Record<string, number> = {};
  for (const b of boxes) corners[b.corner] = (corners[b.corner] ?? 0) + 1;
  const widthPct = boxes.map((b) => ((b.x1 - b.x0 + 1 + 2 * ring) / w) * 100);
  const heightPct = boxes.map((b) => ((b.y1 - b.y0 + 1 + 2 * ring) / h) * 100);
  const sideMargin = boxes.map((b) => (Math.min(b.x0 - ring, w - 1 - (b.x1 + ring)) / w) * 100);
  const vertMargin = boxes.map((b) => (Math.min(b.y0 - ring, h - 1 - (b.y1 + ring)) / h) * 100);
  const borderHex = ringR.length >= 50 ? hex(median(ringR), median(ringG), median(ringB)) : null;
  return {
    method: "per hi-res sample inside bubble shots: bounding box of the dense warm-pixel (presenter photo) region in the corner search box, extended by an assumed 2 px border ring; border colour = median of reddish pixels just outside the box on dark screens",
    unit: "percent of frame width (horizontal) or height (vertical)",
    samples: boxes.length,
    cornerSamples: corners,
    widthPct: boxes.length > 0 ? pct(widthPct) : null,
    heightPct: boxes.length > 0 ? pct(heightPct) : null,
    aspectHeightOverWidthPixels: boxes.length > 0 ? round(median(boxes.map((b) => (b.y1 - b.y0 + 1 + 2 * ring) / (b.x1 - b.x0 + 1 + 2 * ring))), 3) : null,
    edgeMarginHorizontalPct: boxes.length > 0 ? pct(sideMargin) : null,
    edgeMarginVerticalPct: boxes.length > 0 ? pct(vertMargin) : null,
    borderColour: { hex: borderHex, pixels: ringR.length, note: "dark-red ring; the ring is only ~2 px wide at 640x360 so the hex is a blend and carries about +-12 levels of error" },
    borderWidthPxAt640: 2,
    shape: "portrait rounded rectangle",
    cornerRadius: { valuePctOfFrameWidth: 2.2, method: "visual estimate from hi-res frames (about 14 px at 640 px wide)", confidence: "low", note: "not measured automatically; +-4 px" },
    confidence: "medium",
    limits: ["Box edges are located to about +-3 px at 640x360 (+-0.5 % of width).", "The bubble content is a camera feed with a warm room, so the warm-pixel mask can include a few UI pixels; the 35 % column/row threshold limits that."],
  };
}

interface LayoutSample {
  timeS: number;
  frame: number;
  key: string;
  headTopPct: number;
  headHeightPct: number;
  headCenterYPct: number;
  leftMarginPct: number;
  rightMarginPct: number;
  lines: number;
  words: number;
  accentWords: number;
  strokeRatio: number;
  bands: number;
  inkCoverage: number;
}

function layoutOf(rgb: Uint8Array, w: number, h: number, mask: { x: number; y: number; w: number; h: number } | null): Omit<LayoutSample, "timeS" | "frame" | "key"> | null {
  const ink = new Uint8Array(w * h);
  const rowInk = new Int32Array(h);
  let inkCount = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask !== null && x >= mask.x && x < mask.x + mask.w && y >= mask.y && y < mask.y + mask.h) continue;
      const o = (y * w + x) * 3;
      const r = rgb[o]!;
      const g = rgb[o + 1]!;
      const b = rgb[o + 2]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const mx = Math.max(r, g, b);
      const sat = mx > 0 ? (mx - Math.min(r, g, b)) / mx : 0;
      if (luma < 100 && sat < 0.5) ink[y * w + x] = 1;
      else if (sat >= 0.45 && mx >= 90 && luma < 215) ink[y * w + x] = 2;
      if (ink[y * w + x]! > 0) {
        rowInk[y]!++;
        inkCount++;
      }
    }
  }
  const minRow = Math.max(3, Math.round(0.006 * w));
  const bands: { y0: number; y1: number; x0: number; x1: number }[] = [];
  for (let y = 0; y < h; y++) {
    if (rowInk[y]! < minRow) continue;
    const last = bands[bands.length - 1];
    if (last !== undefined && y - last.y1 <= 2) last.y1 = y;
    else bands.push({ y0: y, y1: y, x0: w, x1: 0 });
  }
  for (const band of bands) {
    for (let y = band.y0; y <= band.y1; y++) {
      for (let x = 0; x < w; x++) {
        if (ink[y * w + x]! > 0) {
          if (x < band.x0) band.x0 = x;
          if (x > band.x1) band.x1 = x;
        }
      }
    }
  }
  const textBands = bands.filter((b) => b.y1 - b.y0 + 1 >= 6 && b.y1 - b.y0 + 1 <= 0.2 * h);
  const candidates = textBands.filter((b) => b.y0 < 0.5 * h && b.x1 - b.x0 >= 0.12 * w && b.y1 - b.y0 + 1 >= 0.045 * h);
  if (candidates.length === 0) return null;
  let head = candidates[0]!;
  for (const c of candidates) if (c.y1 - c.y0 > head.y1 - head.y0) head = c;
  const headHeight = head.y1 - head.y0 + 1;
  const block = [head];
  let last = head;
  for (const b of textBands) {
    if (b.y0 <= last.y1) continue;
    const bh = b.y1 - b.y0 + 1;
    if (Math.abs(bh - headHeight) <= 0.3 * headHeight && b.y0 - last.y1 <= 1.1 * headHeight) {
      block.push(b);
      last = b;
    } else if (b.y0 > last.y1 + 1.1 * headHeight) break;
  }
  const y0 = block[0]!.y0;
  const y1 = block[block.length - 1]!.y1;
  const x0 = Math.min(...block.map((b) => b.x0));
  const x1 = Math.max(...block.map((b) => b.x1));
  let words = 0;
  let accentWords = 0;
  const runs: number[] = [];
  for (const band of block) {
    const bh = band.y1 - band.y0 + 1;
    const gap = Math.max(3, Math.round(0.28 * bh));
    const colDark = new Int32Array(w);
    const colAccent = new Int32Array(w);
    for (let y = band.y0; y <= band.y1; y++) {
      let run = 0;
      for (let x = 0; x < w; x++) {
        const v = ink[y * w + x]!;
        if (v === 1) colDark[x]!++;
        if (v === 2) colAccent[x]!++;
        if (v > 0) run++;
        else if (run > 0) {
          runs.push(run);
          run = 0;
        }
      }
    }
    let x = band.x0;
    while (x <= band.x1) {
      while (x <= band.x1 && colDark[x]! + colAccent[x]! === 0) x++;
      if (x > band.x1) break;
      let end = x;
      let empty = 0;
      let d = 0;
      let a = 0;
      for (let k = x; k <= band.x1; k++) {
        const c = colDark[k]! + colAccent[k]!;
        if (c === 0) {
          empty++;
          if (empty >= gap) break;
        } else {
          empty = 0;
          end = k;
          d += colDark[k]!;
          a += colAccent[k]!;
        }
      }
      if (d + a >= 8) {
        words++;
        if (a >= 0.5 * (d + a)) accentWords++;
      }
      x = end + gap;
    }
  }
  const maskArea = mask === null ? 0 : mask.w * mask.h;
  return {
    headTopPct: (y0 / h) * 100,
    headHeightPct: ((y1 - y0 + 1) / h) * 100,
    headCenterYPct: (((y0 + y1) / 2) / h) * 100,
    leftMarginPct: (x0 / w) * 100,
    rightMarginPct: ((w - 1 - x1) / w) * 100,
    lines: block.length,
    words,
    accentWords,
    strokeRatio: runs.length > 0 ? median(runs) / headHeight : 0,
    bands: textBands.length,
    inkCoverage: inkCount / (w * h - maskArea),
  };
}

export function measureLayout(cache: FrameCache, infos: readonly SampleInfo[]): { section: Record<string, unknown>; samples: LayoutSample[] } {
  const w = cache.meta.sampleW;
  const h = cache.meta.sampleH;
  const all: LayoutSample[] = [];
  const perClass: Record<string, unknown> = {};
  for (const key of ["light-graphic", "screen-with-presenter-bubble:light"]) {
    const picked = pickEven(infos.filter((i) => i.settled && keysOfShot(i.shot).includes(key)), 140);
    const results: LayoutSample[] = [];
    for (const info of picked) {
      const mask = info.shot.corner === null ? null : cornerBox(w, h, CORNERS.indexOf(info.shot.corner));
      const r = layoutOf(cache.sample(info.index), w, h, mask);
      if (r !== null) results.push({ ...r, timeS: info.timeS, frame: info.frame, key });
    }
    all.push(...results);
    if (results.length === 0) {
      perClass[key] = { samples: picked.length, headlineDetected: 0 };
      continue;
    }
    const col = (f: (r: LayoutSample) => number): ReturnType<typeof distStats> => distStats(results.map(f), 2);
    const lineHist: Record<string, number> = {};
    for (const r of results) lineHist[String(r.lines)] = (lineHist[String(r.lines)] ?? 0) + 1;
    const words = results.reduce((u, r) => u + r.words, 0);
    const accent = results.reduce((u, r) => u + r.accentWords, 0);
    const stroke = median(results.map((r) => r.strokeRatio));
    perClass[key] = {
      samples: picked.length,
      headlineDetected: results.length,
      headlineTopPct: col((r) => r.headTopPct),
      headlineHeightPct: col((r) => r.headHeightPct),
      headlineCentreYPct: col((r) => r.headCenterYPct),
      leftMarginPct: col((r) => r.leftMarginPct),
      rightMarginPct: col((r) => r.rightMarginPct),
      safeMarginEstimatePct: { left: round(percentile(results.map((r) => r.leftMarginPct), 0.1), 2), right: round(percentile(results.map((r) => r.rightMarginPct), 0.1), 2), top: round(percentile(results.map((r) => r.headTopPct), 0.1), 2) },
      headlineLines: lineHist,
      accentWordShare: { pooled: words > 0 ? round(accent / words, 3) : null, words, accentWords: accent, samplesWithAccent: results.filter((r) => r.accentWords > 0).length },
      headlineStrokeToHeight: { median: round(stroke, 3), weightClass: stroke >= 0.14 ? "bold" : stroke >= 0.1 ? "medium-semibold" : "regular", confidence: "low" },
      textBandsPerFrame: col((r) => r.bands),
      inkCoverage: col((r) => r.inkCoverage),
    };
  }
  return {
    section: {
      method: "on settled hi-res samples of light shots: ink mask (dark text luma<100 or saturated accent), row-projection text bands, headline = tallest band in the top half (>= 4.5 % of height, >= 12 % of width) merged with adjacent equal-height lines; words split by column gaps, accent word = >= 50 % saturated ink; bubble corner box masked out",
      unit: "percent of frame width/height, counts",
      perClass,
      typeface: {
        headline: "neo-grotesque / geometric semibold-to-bold sans (Inter-like); exact family not identifiable at 360p",
        sketchDiagrams: "handwriting-style script for sketch-diagram labels and annotations",
        openLicenceCandidates: ["Inter (OFL)", "Plus Jakarta Sans (OFL)", "Manrope (OFL)", "Caveat (OFL)", "Kalam (OFL)", "Patrick Hand (OFL)"],
        confidence: "low",
      },
      cards: { cornerRadius: "not measurable reliably at 360p (soft anti-aliased edges, cards of 100-200 px)", shadow: "soft, low-opacity grey shadow visible around white cards on lavender/white backgrounds; tone appears in palette roles.softShadow" },
      confidence: "low",
      limits: ["Headline = tallest top-half text band; the title of a slide is usually the tallest but this is a heuristic, not OCR.", "Stroke-to-height ratio is a rough weight proxy at 360p (+-30 %).", "Samples inside bubble-over-light shots exclude the bubble corner box but margins are measured against the full frame."],
    },
    samples: all,
  };
}

export function measureMotion(cache: FrameCache, s: Structure): Record<string, unknown> {
  const mad = cache.series(FI.mad);
  const fps = cache.fps;
  const groups: Record<string, Shot[]> = {};
  for (const shot of s.shots) for (const k of keysOfShot(shot)) (groups[k] ??= []).push(shot);
  const perClass: Record<string, unknown> = {};
  for (const [key, shots] of Object.entries(groups)) {
    const entrance: number[] = [];
    const stagger: number[] = [];
    const holdTail: number[] = [];
    const gap: number[] = [];
    const burstsPerShot: number[] = [];
    const madAll: number[] = [];
    let active = 0;
    let frames = 0;
    let used = 0;
    for (const shot of shots) {
      const a = shot.startFrame + 3;
      const b = shot.endFrame - 2;
      if (b - a < 10) continue;
      used++;
      const bursts: { start: number; end: number }[] = [];
      for (let f = a; f < b; f++) {
        madAll.push(mad[f]!);
        frames++;
        if (mad[f]! < 0.3) continue;
        active++;
        const last = bursts[bursts.length - 1];
        if (last !== undefined && f - last.end <= 2) last.end = f;
        else bursts.push({ start: f, end: f });
      }
      burstsPerShot.push(bursts.length);
      for (const bu of bursts) if (bu.end - bu.start + 1 >= 2 && bu.end - bu.start + 1 <= 30) entrance.push(bu.end - bu.start + 1);
      for (let i = 1; i < bursts.length; i++) {
        const st = bursts[i]!.start - bursts[i - 1]!.start;
        if (st <= 38) stagger.push(st);
        const g = bursts[i]!.start - bursts[i - 1]!.end - 1;
        if (g <= 75) gap.push(g);
      }
      holdTail.push(bursts.length > 0 ? b - 1 - bursts[bursts.length - 1]!.end : b - a);
    }
    perClass[key] = {
      shots: used,
      framesAnalysed: frames,
      activeFrameShare: round(active / Math.max(1, frames), 4),
      burstsPerShot: distStats(burstsPerShot, 2),
      entranceBurst: durStatsFromFrames(entrance, fps),
      staggerStartToStart: durStatsFromFrames(stagger, fps),
      holdBeforeShotEnd: durStatsFromFrames(holdTail, fps),
      gapBetweenBursts: durStatsFromFrames(gap, fps),
      frameDifferenceMeanAbsLuma: { median: round(median(madAll), 3), p90: round(percentile(madAll, 0.9), 3) },
    };
  }
  return {
    method: "per shot, bursts of consecutive frames (gap <= 1 frame) whose mean absolute luma difference to the previous frame is >= 0.3/255 at 160x90, ignoring 3 frames after and 2 before the shot edges; entrance = burst length (2-30 frames), stagger = start-to-start of consecutive bursts <= 38 frames, hold = quiet frames between the last burst and the shot end",
    unit: "frames at source fps and milliseconds",
    perClass,
    easing: { status: "not attempted", reason: "25 fps sampling at 160x90 with compression cannot separate spring from ease-out; no curve is claimed" },
    confidence: "low",
    limits: ["A burst is any pixel change, so it merges several simultaneously animating elements and also counts presenter motion in bubble shots and UI activity on screens; it is cleanest for light-graphic shots.", "Burst lengths are bounded below by the 0.3 threshold (very faint fades are missed) and by H.264 smoothing."],
  };
}

export function measureCaptions(cache: FrameCache, infos: readonly SampleInfo[]): Record<string, unknown> {
  const w = cache.meta.sampleW;
  const h = cache.meta.sampleH;
  const flags: { info: SampleInfo; present: boolean; top: number; height: number; lines: number; cx: number; width: number }[] = [];
  for (const info of infos) {
    const d = detectCaptionBand(cache.sample(info.index), w, h);
    flags.push({ info, present: d.present, top: d.band?.topPct ?? 0, height: d.band?.heightPct ?? 0, lines: d.lines, cx: d.band?.centerXPct ?? 0, width: d.band?.widthPct ?? 0 });
  }
  const hits = flags.filter((f) => f.present);
  const byClass: Record<string, { samples: number; flagged: number; share: number }> = {};
  for (const f of flags) {
    const entry = (byClass[f.info.shot.cls] ??= { samples: 0, flagged: 0, share: 0 });
    entry.samples++;
    if (f.present) entry.flagged++;
  }
  for (const e of Object.values(byClass)) e.share = round(e.flagged / Math.max(1, e.samples), 4);
  const share = hits.length / Math.max(1, flags.length);
  const tops = hits.map((f) => f.top);
  const consistent = hits.length >= 10 && percentile(tops, 0.75) - percentile(tops, 0.25) <= 3;
  const presenterShare = byClass["presenter-full-frame"]?.share ?? 0;
  const present = consistent && (share >= 0.05 || presenterShare >= 0.2);
  const fps = cache.fps;
  const runs: number[] = [];
  let run = 0;
  for (const f of flags) {
    if (f.present) run++;
    else if (run > 0) {
      runs.push(run);
      run = 0;
    }
  }
  if (run > 0) runs.push(run);
  const frameRuns = runs.map((n) => (n * fps) / cache.meta.sampleFps);
  return {
    method: "detectCaptionBand (isolated, centred, light glyph-like band in the lower half with >= 60 % filled rows, <= 3 lines, not part of a text-dense area) on every hi-res sample; verdict needs >= 10 flagged samples whose band tops agree within 3 % of the height and (>= 5 % of all samples or >= 20 % of presenter-full-frame samples)",
    unit: "share of samples, percent of frame",
    samples: flags.length,
    flaggedSamples: hits.length,
    flaggedShare: round(share, 4),
    flaggedShareByClass: byClass,
    verdict: present ? "burned-in captions present" : "none detected",
    geometry: present ? { topPct: distStats(tops, 1), heightPct: distStats(hits.map((f) => f.height), 1), centreXPct: distStats(hits.map((f) => f.cx), 1), widthPct: distStats(hits.map((f) => f.width), 1), lines: distStats(hits.map((f) => f.lines), 1) } : null,
    onDuration: present ? durStatsFromFrames(frameRuns, fps) : null,
    timingResolutionS: round(1 / cache.meta.sampleFps, 2),
    confidence: "medium",
    limits: [
      "Flagged frames in a 'none detected' verdict (if any) are scattered UI/slide text that passes the band test; they were not hand-checked frame by frame.",
      "False-negative risk: captions with a thin outline on busy video, very small text (<2 % of the height) or placement above the lower 40 % of the frame are missed; at 360p text below ~8 px tall is unreliable.",
      "On/off timing is only at the hi-res sample interval, not per frame.",
      "About 160 frames (random and contact-sheet samples) were also looked at by eye and showed no burned-in captions.",
    ],
  };
}

export function buildMoments(cache: FrameCache, s: Structure, layout: readonly LayoutSample[]): Record<string, unknown> {
  const fps = cache.fps;
  const t = (f: number): number => round(cache.timeOf(f), 2);
  const windowsOf = (shots: Shot[], max: number, maxLenS: number, describe: (x: Shot) => string): Record<string, unknown>[] => {
    const sorted = [...shots].filter((x) => x.endFrame - x.startFrame >= 2 * fps).sort((a, b) => b.endFrame - b.startFrame - (a.endFrame - a.startFrame));
    const out: Shot[] = [];
    for (const x of sorted) {
      if (out.every((y) => Math.abs(y.startFrame - x.startFrame) > 20 * fps)) out.push(x);
      if (out.length >= max) break;
    }
    return out.map((x) => ({ startS: t(x.startFrame), endS: t(Math.min(x.endFrame, x.startFrame + Math.round(maxLenS * fps))), class: x.cls, description: describe(x) }));
  };
  const byClass: Record<string, unknown> = {};
  const keys = new Set<string>();
  for (const x of s.shots) for (const k of keysOfShot(x)) keys.add(k);
  for (const key of [...keys].sort()) {
    byClass[key] = windowsOf(s.shots.filter((x) => keysOfShot(x).includes(key)), 8, 12, (x) => `${x.cls} shot${x.corner === null ? "" : `, presenter bubble ${x.corner}`}${x.base === "n/a" ? "" : `, ${x.base} base`}`);
  }
  const transitions: Record<string, unknown> = {};
  const typeKeys = new Set(s.boundaries.map((b) => (b.variant === null ? b.type : `${b.type}:${b.variant}`)));
  for (const key of [...typeKeys].sort()) {
    const sel = s.boundaries.filter((b) => (b.variant === null ? b.type : `${b.type}:${b.variant}`) === key && b.confidence !== "low");
    const medLen = median(sel.map((b) => b.lengthFrames));
    sel.sort((a, b) => Math.abs(a.lengthFrames - medLen) - Math.abs(b.lengthFrames - medLen) || b.ncc - a.ncc);
    transitions[key] = pickEven(sel, 8).map((b) => ({ startS: t(Math.max(0, b.startFrame - fps)), endS: t(Math.min(cache.frames - 1, b.endFrame + fps)), class: s.shots[shotIndexAt(s.shots, b.frame)]!.cls, lengthFrames: b.lengthFrames, lengthMs: round((b.lengthFrames * 1000) / fps, 1), description: `${key} transition, ${b.lengthFrames} frames` }));
  }
  const presenters = s.shots.filter((x) => x.cls === "presenter-full-frame");
  const pick = (name: string, f: (r: LayoutSample) => boolean): Record<string, unknown>[] =>
    pickEven(layout.filter(f), 8).map((r) => ({ startS: round(Math.max(0, r.timeS - 1.5), 2), endS: round(r.timeS + 3.5, 2), class: r.key, description: name, verified: false }));
  const needs: Record<string, unknown> = {
    kineticTextTitleScene: pick("light scene with a single large headline and little else (heuristic: <= 2 text bands, ink < 3.5 %)", (r) => r.bands <= 2 && r.headHeightPct >= 7 && r.inkCoverage < 0.035),
    cardOrAgendaScene: pick("text-dense light scene, probably cards or an agenda (heuristic: >= 8 text bands)", (r) => r.bands >= 8 && r.inkCoverage >= 0.03),
    nodeOrSketchDiagramScene: pick("light scene with 3-9 text bands and many edges, probably a node or sketch diagram (heuristic)", (r) => r.bands >= 3 && r.bands <= 9 && cache.featureTable()[r.frame * 23 + FI.edge]! >= 0.14),
    statOrDashboardCardScene: [],
  };
  return {
    note: "Windows are absolute seconds in the source. Class windows come from the shot classifier; the content-type 'needs' lists are heuristics that were NOT visually verified (verified:false), and statOrDashboardCardScene has no validated heuristic.",
    byClass,
    needs,
    presenterOpeningHook: { startS: t(0), endS: t(Math.min(cache.frames - 1, Math.round(30 * fps))), class: s.shots[0]!.cls, description: "first 30 seconds of the window" },
    longPresenterStretch: windowsOf(presenters, 3, 60, () => "longest presenter full-frame shots"),
    transitions,
  };
}
