/**
 * Per-frame features computed from a small RGB thumbnail (default 160x90). Everything here is O(pixels), allocation
 * free in the hot loop and deterministic. The same extractor runs inside the single decode pass and offline over the
 * thumbnail cache, so thresholds can be recalibrated without decoding the video again.
 */

export const FEATURE_NAMES = [
  "r", // mean red 0..255
  "g",
  "b",
  "y", // mean luma 0..255 (BT.709 weights on gamma-coded RGB)
  "yStd", // luma standard deviation
  "chroma", // mean (max-min) of RGB
  "sat", // mean HSV saturation 0..1
  "light", // fraction of pixels with luma >= 200
  "white", // fraction of pixels with min(r,g,b) >= 232
  "dark", // fraction of pixels with luma <= 50
  "vdark", // fraction of pixels with luma <= 24
  "skin", // skin-tone fraction of the frame (YCbCr box AND r>g, r>b)
  "skinC", // skin-tone fraction inside the central 60% box
  "edge", // fraction of strong luma edges (|gx|+|gy| > 40)
  "grad", // mean clipped gradient magnitude
  "accent", // fraction of saturated blue pixels (the reference accent family)
  "mad", // mean |luma - previous frame luma|
  "chg", // fraction of pixels with |luma - previous| > 24
  "hist", // colour histogram distance to the previous frame, 0..1
  "ncc", // 1 - Pearson correlation of luma with the previous frame, 0..2
  "yTop",
  "yMid",
  "yBot",
] as const;

export type FeatureName = (typeof FEATURE_NAMES)[number];
export const FEATURE_COUNT = FEATURE_NAMES.length;

const index = Object.fromEntries(FEATURE_NAMES.map((name, i) => [name, i])) as Record<FeatureName, number>;
export const FI: Readonly<Record<FeatureName, number>> = index;

const BINS = 16;

export class FeatureExtractor {
  readonly pixels: number;
  private readonly luma: Uint8Array;
  private readonly prevLuma: Uint8Array;
  private readonly hist: Float32Array;
  private readonly prevHist: Float32Array;
  private hasPrev = false;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.pixels = width * height;
    this.luma = new Uint8Array(this.pixels);
    this.prevLuma = new Uint8Array(this.pixels);
    this.hist = new Float32Array(BINS * 3);
    this.prevHist = new Float32Array(BINS * 3);
  }

  /** Resets the previous-frame state so the next frame reports zero difference. */
  reset(): void {
    this.hasPrev = false;
  }

  extract(rgb: Uint8Array, out: Float32Array, offset: number): void {
    const { width: w, height: h, pixels: n, luma, hist } = this;
    hist.fill(0);
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let sy = 0;
    let sy2 = 0;
    let schroma = 0;
    let ssat = 0;
    let cLight = 0;
    let cWhite = 0;
    let cDark = 0;
    let cVdark = 0;
    let cSkin = 0;
    let cSkinC = 0;
    let cAccent = 0;
    const x0 = Math.floor(w * 0.2);
    const x1 = Math.ceil(w * 0.8);
    const y0 = Math.floor(h * 0.2);
    const y1 = Math.ceil(h * 0.8);
    const third = h / 3;
    let sTop = 0;
    let sMid = 0;
    let sBot = 0;
    let p = 0;
    for (let y = 0; y < h; y++) {
      const inBandY = y >= y0 && y < y1;
      let rowSum = 0;
      for (let x = 0; x < w; x++, p++) {
        const i = p * 3;
        const r = rgb[i]!;
        const g = rgb[i + 1]!;
        const b = rgb[i + 2]!;
        const yy = (54 * r + 183 * g + 19 * b + 128) >> 8;
        luma[p] = yy;
        rowSum += yy;
        sr += r;
        sg += g;
        sb += b;
        sy += yy;
        sy2 += yy * yy;
        const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
        const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
        const chroma = mx - mn;
        schroma += chroma;
        if (mx > 0) ssat += chroma / mx;
        if (yy >= 200) cLight++;
        if (mn >= 232) cWhite++;
        if (yy <= 50) cDark++;
        if (yy <= 24) cVdark++;
        const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
        if (cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 && yy >= 35 && r > g && r > b) {
          cSkin++;
          if (inBandY && x >= x0 && x < x1) cSkinC++;
        }
        if (b > r + 30 && b > g + 5 && mx > 0 && chroma / mx > 0.35) cAccent++;
        hist[(r >> 4)]!++;
        hist[BINS + (g >> 4)]!++;
        hist[2 * BINS + (b >> 4)]!++;
      }
      if (y < third) sTop += rowSum;
      else if (y < 2 * third) sMid += rowSum;
      else sBot += rowSum;
    }

    let strong = 0;
    let gradSum = 0;
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const q = row + x;
        const gx = Math.abs(luma[q + 1]! - luma[q - 1]!);
        const gy = Math.abs(luma[q + w]! - luma[q - w]!);
        const gm = gx + gy;
        if (gm > 40) strong++;
        gradSum += gm > 255 ? 255 : gm;
      }
    }

    let mad = 0;
    let chg = 0;
    let histDist = 0;
    let nccDist = 0;
    if (this.hasPrev) {
      const prev = this.prevLuma;
      let sp = 0;
      let sp2 = 0;
      let syp = 0;
      let sAbs = 0;
      for (let q = 0; q < n; q++) {
        const a = luma[q]!;
        const c = prev[q]!;
        const d = a > c ? a - c : c - a;
        sAbs += d;
        if (d > 24) chg++;
        sp += c;
        sp2 += c * c;
        syp += a * c;
      }
      mad = sAbs / n;
      chg /= n;
      const prevHist = this.prevHist;
      let acc = 0;
      for (let k = 0; k < BINS * 3; k++) acc += Math.abs(hist[k]! - prevHist[k]!);
      histDist = acc / (2 * n * 3);
      const varY = n * sy2 - sy * sy;
      const varP = n * sp2 - sp * sp;
      const flat = n * n * 1;
      if (varY < flat && varP < flat) nccDist = Math.abs(sy - sp) / n < 8 ? 0 : 1;
      else if (varY < flat || varP < flat) nccDist = 1;
      else nccDist = 1 - (n * syp - sy * sp) / Math.sqrt(varY * varP);
    }

    const meanY = sy / n;
    const varianceY = Math.max(0, sy2 / n - meanY * meanY);
    const inner = Math.max(1, (w - 2) * (h - 2));
    const o = offset;
    out[o + FI.r] = sr / n;
    out[o + FI.g] = sg / n;
    out[o + FI.b] = sb / n;
    out[o + FI.y] = meanY;
    out[o + FI.yStd] = Math.sqrt(varianceY);
    out[o + FI.chroma] = schroma / n;
    out[o + FI.sat] = ssat / n;
    out[o + FI.light] = cLight / n;
    out[o + FI.white] = cWhite / n;
    out[o + FI.dark] = cDark / n;
    out[o + FI.vdark] = cVdark / n;
    out[o + FI.skin] = cSkin / n;
    out[o + FI.skinC] = cSkinC / Math.max(1, (x1 - x0) * (y1 - y0));
    out[o + FI.edge] = strong / inner;
    out[o + FI.grad] = gradSum / inner;
    out[o + FI.accent] = cAccent / n;
    out[o + FI.mad] = mad;
    out[o + FI.chg] = chg;
    out[o + FI.hist] = histDist;
    out[o + FI.ncc] = nccDist;
    const rowsPerThird = third * w;
    out[o + FI.yTop] = sTop / rowsPerThird;
    out[o + FI.yMid] = sMid / rowsPerThird;
    out[o + FI.yBot] = sBot / rowsPerThird;

    this.prevLuma.set(luma);
    this.prevHist.set(hist);
    this.hasPrev = true;
  }
}
