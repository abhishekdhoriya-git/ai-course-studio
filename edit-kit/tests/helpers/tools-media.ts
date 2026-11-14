import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpeg } from "../../src/media/binaries.js";
import type { RgbImage } from "../../src/pairs/png.js";

export function makeTempDir(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

export function removeDir(dir: string): Promise<void> {
  return rm(dir, { recursive: true, force: true });
}

export interface ClipSpec {
  path: string;
  color: string;
  width: number;
  height: number;
  fps: number;
  seconds: number;
  toneHz: number;
  videoKbps?: number;
}

/** A solid-colour clip with a sine tone, made from ffmpeg lavfi sources (no media files needed). */
export async function makeClip(spec: ClipSpec): Promise<void> {
  const rate = spec.videoKbps === undefined ? [] : ["-b:v", `${spec.videoKbps}k`];
  await ffmpeg([
    "-y", "-f", "lavfi", "-i", `color=c=${spec.color}:s=${spec.width}x${spec.height}:r=${spec.fps}:d=${spec.seconds}`,
    "-f", "lavfi", "-i", `sine=frequency=${spec.toneHz}:sample_rate=44100:duration=${spec.seconds}`,
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", ...rate,
    "-c:a", "aac", "-b:a", "48k", "-shortest", spec.path,
  ]);
}

export function pixel(image: RgbImage, x: number, y: number): [number, number, number] {
  const o = (Math.floor(y) * image.width + Math.floor(x)) * 3;
  return [image.data[o] ?? 0, image.data[o + 1] ?? 0, image.data[o + 2] ?? 0];
}
