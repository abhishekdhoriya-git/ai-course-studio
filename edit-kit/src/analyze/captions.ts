/**
 * Reusable burned-in caption detector. It looks for an isolated, horizontally centred band of high-contrast, light
 * glyph-like structure in the lower half of a frame (white/yellow text on a darker plate or outline) and rejects text
 * that is part of a text-dense area (UI, slides), which is what separates captions from content text.
 */
export interface CaptionBand {
  topPct: number;
  bottomPct: number;
  heightPct: number;
  centerXPct: number;
  widthPct: number;
}

export interface CaptionDetection {
  present: boolean;
  score: number;
  lines: number;
  band: CaptionBand | null;
}

const NONE: CaptionDetection = { present: false, score: 0, lines: 0, band: null };

export function detectCaptionBand(rgb: Uint8Array, width: number, height: number): CaptionDetection {
  const luma = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < luma.length; p++, i += 3) luma[p] = (54 * rgb[i]! + 183 * rgb[i + 1]! + 19 * rgb[i + 2]! + 128) >> 8;
  const yStart = Math.floor(height * 0.4);
  const yEnd = Math.floor(height * 0.985);
  const tr = new Int32Array(height);
  const minX = new Int32Array(height).fill(width);
  const maxX = new Int32Array(height).fill(-1);
  for (let y = yStart; y < yEnd; y++) {
    const row = y * width;
    for (let x = 1; x < width; x++) {
      if (Math.abs(luma[row + x]! - luma[row + x - 1]!) >= 60) {
        tr[y]!++;
        if (x < minX[y]!) minX[y] = x;
        if (x > maxX[y]!) maxX[y] = x;
      }
    }
  }
  const need = Math.max(6, Math.round(0.04 * width));
  const flagged = new Uint8Array(height);
  const textLike = new Uint8Array(height);
  for (let y = yStart; y < yEnd; y++) {
    if (tr[y]! < need) continue;
    textLike[y] = 1;
    const span = (maxX[y]! - minX[y]!) / width;
    const centre = (maxX[y]! + minX[y]!) / 2 / width;
    if (span >= 0.12 && span <= 0.95 && centre >= 0.25 && centre <= 0.75) flagged[y] = 1;
  }
  const bands: { y0: number; y1: number }[] = [];
  for (let y = yStart; y < yEnd; y++) {
    if (flagged[y] === 0) continue;
    const last = bands[bands.length - 1];
    if (last !== undefined && y - last.y1 <= 2) last.y1 = y;
    else bands.push({ y0: y, y1: y });
  }
  let best: { y0: number; y1: number; fill: number; bright: number; x0: number; x1: number } | null = null;
  for (const band of bands) {
    const rows = band.y1 - band.y0 + 1;
    if (rows < 0.02 * height || rows > 0.14 * height) continue;
    let flaggedRows = 0;
    let x0 = width;
    let x1 = 0;
    for (let y = band.y0; y <= band.y1; y++) {
      if (flagged[y] === 1) flaggedRows++;
      x0 = Math.min(x0, minX[y]!);
      x1 = Math.max(x1, maxX[y]!);
    }
    let bright = 0;
    let total = 0;
    for (let y = band.y0; y <= band.y1; y++) {
      for (let x = x0; x <= x1; x++) {
        total++;
        if (luma[y * width + x]! >= 200) bright++;
      }
    }
    const fill = flaggedRows / rows;
    const candidate = { y0: band.y0, y1: band.y1, fill, bright: bright / Math.max(1, total), x0, x1 };
    if (best === null || fill * rows > best.fill * (best.y1 - best.y0 + 1)) best = candidate;
  }
  if (best === null) return NONE;
  let top = best.y0;
  let bottom = best.y1;
  let lines = 1;
  const unit = best.y1 - best.y0 + 1;
  const joined = new Set<number>();
  for (let grew = true; grew; ) {
    grew = false;
    bands.forEach((band, index) => {
      if (joined.has(index) || (band.y0 === best!.y0 && band.y1 === best!.y1) || band.y1 - band.y0 + 1 < 0.02 * height) return;
      const gap = band.y0 > bottom ? band.y0 - bottom : band.y1 < top ? top - band.y1 : -1;
      if (gap < 0 || gap >= 1.5 * unit) return;
      top = Math.min(top, band.y0);
      bottom = Math.max(bottom, band.y1);
      lines++;
      joined.add(index);
      grew = true;
    });
  }
  const lookFrom = Math.max(yStart, top - Math.round(0.18 * height));
  let denseAbove = 0;
  const lookRows = Math.max(1, top - 2 - lookFrom);
  for (let y = lookFrom; y < top - 2; y++) if (textLike[y] === 1) denseAbove++;
  const isolated = denseAbove / lookRows <= 0.35;
  const lightText = best.bright >= 0.04 && best.bright <= 0.45;
  const score = best.fill * (isolated ? 1 : 0.3) * (lightText ? 1 : 0.3);
  const present = best.fill >= 0.6 && isolated && lightText && lines <= 3;
  return {
    present,
    score: Math.round(score * 1000) / 1000,
    lines,
    band: { topPct: (top / height) * 100, bottomPct: ((bottom + 1) / height) * 100, heightPct: ((bottom + 1 - top) / height) * 100, centerXPct: ((best.x0 + best.x1) / 2 / width) * 100, widthPct: ((best.x1 - best.x0) / width) * 100 },
  };
}
