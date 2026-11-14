import { ffmpeg } from "../media/binaries.js";
import type { RgbImage } from "./png.js";
import { UsageError } from "./usage.js";
import type { TimeWindow } from "./windows.js";

export interface TileSize {
  width: number;
  height: number;
}

export const BACKGROUND: readonly [number, number, number] = [32, 32, 32];

/** Frame instants for a sheet row: the centres of `frames` equal slices of the window, snapped to the frame grid. */
export function sheetTimes(window: TimeWindow, frames: number, fps: number): number[] {
  const duration = window.end - window.start;
  if (duration * fps < frames) throw new UsageError(`window of ${duration.toFixed(2)} s is too short for ${frames} distinct frames at ${fps} fps`);
  return Array.from({ length: frames }, (_, i) => Math.round((window.start + ((i + 0.5) * duration) / frames) * fps) / fps);
}

/** Consecutive frame instants (every `step` frames) around `at`; the frame nearest `at` sits at index floor(frames / 2). */
export function stripTimes(at: number, frames: number, step: number, fps: number): number[] {
  const first = Math.round(at * fps) - Math.floor(frames / 2) * step;
  if (first < 0) throw new UsageError(`instant ${at} s is too close to the start for ${frames} frames at step ${step}`);
  return Array.from({ length: frames }, (_, i) => (first + i * step) / fps);
}

/** Decodes one frame at (or the first frame after half a frame before) `timeSec` and scales it to the tile size. */
export async function extractTile(stream: string, timeSec: number, fps: number, tile: TileSize): Promise<Buffer> {
  const seek = Math.max(0, timeSec - 0.5 / fps);
  const result = await ffmpeg([
    "-ss", seek.toFixed(4), "-i", stream, "-an", "-sn", "-frames:v", "1",
    "-vf", `scale=${tile.width}:${tile.height}:flags=lanczos+accurate_rnd+full_chroma_int,format=rgb24`,
    "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
  ]);
  const expected = tile.width * tile.height * 3;
  if (result.stdout.length !== expected) throw new Error(`no frame decoded at ${timeSec.toFixed(3)} s (got ${result.stdout.length} of ${expected} bytes); is the instant inside the source?`);
  return result.stdout;
}

export interface SheetLayout {
  tile: TileSize;
  cols: number;
  framesPerBlock: number;
  blocks: number;
  margin?: number;
  gutter?: number;
  blockGap?: number;
}

export interface SheetGeometry {
  width: number;
  height: number;
  rowsPerBlock: number;
  position(block: number, frame: number): { x: number; y: number };
}

/** Pixel geometry of a contact sheet: every window starts a new row; frames beyond `cols` wrap onto further rows of that block. */
export function sheetGeometry(layout: SheetLayout): SheetGeometry {
  const margin = layout.margin ?? 8;
  const gutter = layout.gutter ?? 6;
  const blockGap = layout.blockGap ?? 16;
  const rowsPerBlock = Math.ceil(layout.framesPerBlock / layout.cols);
  const blockHeight = rowsPerBlock * layout.tile.height + (rowsPerBlock - 1) * gutter;
  return {
    width: margin * 2 + layout.cols * layout.tile.width + (layout.cols - 1) * gutter,
    height: margin * 2 + layout.blocks * blockHeight + (layout.blocks - 1) * blockGap,
    rowsPerBlock,
    position(block, frame) {
      const row = Math.floor(frame / layout.cols);
      const col = frame % layout.cols;
      return { x: margin + col * (layout.tile.width + gutter), y: margin + block * (blockHeight + blockGap) + row * (layout.tile.height + gutter) };
    },
  };
}

export function blankImage(width: number, height: number): RgbImage {
  const data = Buffer.alloc(width * height * 3);
  for (let i = 0; i < data.length; i += 3) {
    data[i] = BACKGROUND[0];
    data[i + 1] = BACKGROUND[1];
    data[i + 2] = BACKGROUND[2];
  }
  return { width, height, data };
}

export function blit(target: RgbImage, source: { width: number; height: number; data: Buffer }, x: number, y: number): void {
  for (let row = 0; row < source.height; row++) {
    const from = row * source.width * 3;
    source.data.copy(target.data, ((y + row) * target.width + x) * 3, from, from + source.width * 3);
  }
}

/** `blocks[b][f]` is the rgb24 tile for frame f of window b. */
export function composeSheet(layout: SheetLayout, blocks: Buffer[][]): RgbImage {
  const geometry = sheetGeometry(layout);
  const image = blankImage(geometry.width, geometry.height);
  blocks.forEach((tiles, b) => {
    tiles.forEach((data, f) => {
      const { x, y } = geometry.position(b, f);
      blit(image, { width: layout.tile.width, height: layout.tile.height, data }, x, y);
    });
  });
  return image;
}
