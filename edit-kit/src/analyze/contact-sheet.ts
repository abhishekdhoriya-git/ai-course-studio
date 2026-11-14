import { run, ffmpegPath } from "../media/binaries.js";

/**
 * Review aid: tiles RGB frames into one JPEG with tiny burned-in labels so a human (or a critic) can check detector
 * output at a glance. Sheets are written wherever the caller says (always scratch), never into the repository.
 */

export interface SheetTile {
  rgb: Uint8Array;
  width: number;
  height: number;
  label?: string;
  /** RGB colour of a 2 px border drawn inside the tile. */
  border?: readonly [number, number, number];
}

export interface SheetOptions {
  columns: number;
  gap?: number;
  labelScale?: number;
  quality?: number;
}

const GLYPHS: Record<string, readonly string[]> = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "010", "010", "010"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  ".": ["000", "000", "000", "000", "010"],
  ":": ["000", "010", "000", "010", "000"],
  "-": ["000", "000", "111", "000", "000"],
  "+": ["000", "010", "111", "010", "000"],
  "/": ["001", "001", "010", "100", "100"],
  "#": ["101", "111", "101", "111", "101"],
  " ": ["000", "000", "000", "000", "000"],
  A: ["010", "101", "111", "101", "101"],
  B: ["110", "101", "110", "101", "110"],
  C: ["011", "100", "100", "100", "011"],
  D: ["110", "101", "101", "101", "110"],
  E: ["111", "100", "110", "100", "111"],
  F: ["111", "100", "110", "100", "100"],
  G: ["011", "100", "101", "101", "011"],
  H: ["101", "101", "111", "101", "101"],
  I: ["111", "010", "010", "010", "111"],
  J: ["001", "001", "001", "101", "010"],
  K: ["101", "101", "110", "101", "101"],
  L: ["100", "100", "100", "100", "111"],
  M: ["101", "111", "111", "101", "101"],
  N: ["110", "101", "101", "101", "101"],
  O: ["010", "101", "101", "101", "010"],
  P: ["110", "101", "110", "100", "100"],
  Q: ["010", "101", "101", "111", "011"],
  R: ["110", "101", "110", "101", "101"],
  S: ["011", "100", "010", "001", "110"],
  T: ["111", "010", "010", "010", "010"],
  U: ["101", "101", "101", "101", "111"],
  V: ["101", "101", "101", "101", "010"],
  W: ["101", "101", "111", "111", "101"],
  X: ["101", "101", "010", "101", "101"],
  Y: ["101", "101", "010", "010", "010"],
  Z: ["111", "001", "010", "100", "111"],
};

function drawLabel(canvas: Uint8Array, canvasW: number, x0: number, y0: number, text: string, scale: number): void {
  const glyphW = 3 * scale;
  const glyphH = 5 * scale;
  const pad = scale;
  const boxW = text.length * (glyphW + scale) + pad;
  for (let y = 0; y < glyphH + 2 * pad; y++) {
    for (let x = 0; x < boxW; x++) {
      const o = ((y0 + y) * canvasW + x0 + x) * 3;
      canvas[o] = 0;
      canvas[o + 1] = 0;
      canvas[o + 2] = 0;
    }
  }
  for (let c = 0; c < text.length; c++) {
    const glyph = GLYPHS[text[c]!.toUpperCase()] ?? GLYPHS[" "]!;
    for (let gy = 0; gy < 5; gy++) {
      for (let gx = 0; gx < 3; gx++) {
        if (glyph[gy]![gx] !== "1") continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const x = x0 + pad + c * (glyphW + scale) + gx * scale + sx;
            const y = y0 + pad + gy * scale + sy;
            const o = (y * canvasW + x) * 3;
            canvas[o] = 255;
            canvas[o + 1] = 255;
            canvas[o + 2] = 255;
          }
        }
      }
    }
  }
}

export function composeSheet(tiles: readonly SheetTile[], options: SheetOptions): { rgb: Uint8Array; width: number; height: number } {
  if (tiles.length === 0) throw new Error("contact sheet needs at least one tile");
  const first = tiles[0]!;
  const gap = options.gap ?? 2;
  const scale = options.labelScale ?? 1;
  const columns = options.columns;
  const rows = Math.ceil(tiles.length / columns);
  const width = columns * first.width + (columns + 1) * gap;
  const height = rows * first.height + (rows + 1) * gap;
  const canvas = new Uint8Array(width * height * 3).fill(24);
  tiles.forEach((tile, index) => {
    const x0 = gap + (index % columns) * (first.width + gap);
    const y0 = gap + Math.floor(index / columns) * (first.height + gap);
    const w = Math.min(tile.width, first.width);
    const h = Math.min(tile.height, first.height);
    for (let y = 0; y < h; y++) canvas.set(tile.rgb.subarray(y * tile.width * 3, y * tile.width * 3 + w * 3), ((y0 + y) * width + x0) * 3);
    if (tile.border !== undefined) {
      const [r, g, b] = tile.border;
      for (let t = 0; t < 2; t++) {
        for (let x = 0; x < w; x++) {
          for (const y of [t, h - 1 - t]) {
            const o = ((y0 + y) * width + x0 + x) * 3;
            canvas[o] = r;
            canvas[o + 1] = g;
            canvas[o + 2] = b;
          }
        }
        for (let y = 0; y < h; y++) {
          for (const x of [t, w - 1 - t]) {
            const o = ((y0 + y) * width + x0 + x) * 3;
            canvas[o] = r;
            canvas[o + 1] = g;
            canvas[o + 2] = b;
          }
        }
      }
    }
    if (tile.label !== undefined && tile.label !== "") drawLabel(canvas, width, x0, y0, tile.label, scale);
  });
  return { rgb: canvas, width, height };
}

export async function writeContactSheet(path: string, tiles: readonly SheetTile[], options: SheetOptions): Promise<{ width: number; height: number }> {
  const { rgb, width, height } = composeSheet(tiles, options);
  const quality = options.quality ?? 3;
  const result = await run(
    ffmpegPath,
    ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${width}x${height}`, "-i", "pipe:0", "-frames:v", "1", "-q:v", String(quality), path],
    { input: Buffer.from(rgb.buffer, rgb.byteOffset, rgb.byteLength) },
  );
  if (result.code !== 0) throw new Error(`contact sheet encode failed: ${result.stderr}`);
  return { width, height };
}

/** Crops an RGB image; the box is given in pixels and clamped to the image. */
export function cropRgb(rgb: Uint8Array, width: number, height: number, x: number, y: number, w: number, h: number): { rgb: Uint8Array; width: number; height: number } {
  const x0 = Math.max(0, Math.min(width - 1, Math.round(x)));
  const y0 = Math.max(0, Math.min(height - 1, Math.round(y)));
  const cw = Math.max(1, Math.min(width - x0, Math.round(w)));
  const ch = Math.max(1, Math.min(height - y0, Math.round(h)));
  const out = new Uint8Array(cw * ch * 3);
  for (let row = 0; row < ch; row++) out.set(rgb.subarray(((y0 + row) * width + x0) * 3, ((y0 + row) * width + x0 + cw) * 3), row * cw * 3);
  return { rgb: out, width: cw, height: ch };
}

/** Nearest-neighbour or box resize to an exact size; adequate for review tiles. */
export function resizeRgb(rgb: Uint8Array, width: number, height: number, newW: number, newH: number): Uint8Array {
  const out = new Uint8Array(newW * newH * 3);
  for (let y = 0; y < newH; y++) {
    const sy0 = Math.floor((y * height) / newH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * height) / newH));
    for (let x = 0; x < newW; x++) {
      const sx0 = Math.floor((x * width) / newW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * width) / newW));
      let r = 0;
      let g = 0;
      let b = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1 && sy < height; sy++) {
        for (let sx = sx0; sx < sx1 && sx < width; sx++) {
          const o = (sy * width + sx) * 3;
          r += rgb[o]!;
          g += rgb[o + 1]!;
          b += rgb[o + 2]!;
          count++;
        }
      }
      const o = (y * newW + x) * 3;
      out[o] = r / count;
      out[o + 1] = g / count;
      out[o + 2] = b / count;
    }
  }
  return out;
}
