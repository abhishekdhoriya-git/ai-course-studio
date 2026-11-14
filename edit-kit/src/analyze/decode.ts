import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync, writeSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { spawnFfmpeg } from "../media/binaries.js";
import { scratchPath } from "../media/paths.js";
import { FeatureExtractor, FEATURE_COUNT, FEATURE_NAMES } from "./features.js";
import { colorMatrixFor, type ProbeFacts } from "./probe.js";

/** Bump when the decode pass, thumbnail geometry or the feature definitions change. */
export const CACHE_VERSION = 3;

export interface WindowSpec {
  /** Absolute source time where the analysed window starts. */
  startS: number;
  /** Absolute source time where it ends (exclusive). */
  endS: number;
}

export interface FrameCacheMeta {
  version: number;
  key: string;
  startS: number;
  endS: number;
  fps: number;
  frames: number;
  thumbW: number;
  thumbH: number;
  sampleFps: number;
  sampleCount: number;
  sampleW: number;
  sampleH: number;
  featureNames: readonly string[];
  matrix: string;
  decodeSeconds: number;
}

export interface DecodeOptions {
  file: string;
  probe: ProbeFacts;
  window: WindowSpec;
  /** Directory that holds the caches; defaults to <scratch>/analyze-cache. */
  cacheRoot?: string;
  onProgress?: (frames: number) => void;
}

export function chooseSampleFps(windowS: number): number {
  if (windowS <= 30) return 5;
  if (windowS <= 120) return 2;
  return 1;
}

export function thumbSize(width: number, height: number): { w: number; h: number } {
  const w = 160;
  const h = Math.max(8, Math.round((w * height) / width / 2) * 2);
  return { w, h };
}

export function sampleSize(width: number, height: number): { w: number; h: number } {
  const w = Math.min(width, 640) - (Math.min(width, 640) % 2);
  const h = Math.max(2, Math.round((w * height) / width / 2) * 2);
  return { w, h };
}

function cacheKey(options: DecodeOptions): string {
  const stat = statSync(options.file);
  const { w, h } = thumbSize(options.probe.video.width, options.probe.video.height);
  const text = [CACHE_VERSION, options.file, stat.size, Math.round(stat.mtimeMs), options.window.startS.toFixed(3), options.window.endS.toFixed(3), w, h, options.probe.video.fps].join("|");
  return createHash("sha1").update(text).digest("hex").slice(0, 16);
}

export function cacheDirFor(options: DecodeOptions): string {
  const key = cacheKey(options);
  if (options.cacheRoot !== undefined) {
    const dir = join(options.cacheRoot, key);
    mkdirSync(dir, { recursive: true });
    return dir;
  }
  return join(scratchPath("analyze-cache", key, ".keep"), "..");
}

async function* readFrames(stream: Readable, frameBytes: number): AsyncGenerator<Buffer> {
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  for await (const chunk of stream) {
    let buffer = chunk as Buffer;
    if (pendingBytes > 0) {
      pending.push(buffer);
      pendingBytes += buffer.length;
      if (pendingBytes < frameBytes) continue;
      buffer = Buffer.concat(pending, pendingBytes);
      pending = [];
      pendingBytes = 0;
    }
    let offset = 0;
    while (buffer.length - offset >= frameBytes) {
      yield buffer.subarray(offset, offset + frameBytes);
      offset += frameBytes;
    }
    if (offset < buffer.length) {
      pending.push(buffer.subarray(offset));
      pendingBytes = buffer.length - offset;
    }
  }
}

/**
 * The single decode pass. One ffmpeg process decodes the window once and produces (a) every frame as an RGB thumbnail
 * on a pipe, from which Node computes per-frame features and writes the thumbnail cache, and (b) a sparse higher
 * resolution sample (rawvideo) written straight to disk for palette, layout and caption analysis.
 */
export async function decodePass(options: DecodeOptions): Promise<{ dir: string; meta: FrameCacheMeta; reused: boolean }> {
  const dir = cacheDirFor(options);
  const metaPath = join(dir, "meta.json");
  if (existsSync(metaPath)) {
    const meta = JSON.parse(readFileSync(metaPath, "utf8")) as FrameCacheMeta;
    if (meta.version === CACHE_VERSION && meta.key === cacheKey(options)) return { dir, meta, reused: true };
  }

  const { probe, window } = options;
  const fps = probe.video.fps;
  const windowS = window.endS - window.startS;
  const { w: tw, h: th } = thumbSize(probe.video.width, probe.video.height);
  const { w: sw, h: sh } = sampleSize(probe.video.width, probe.video.height);
  const sampleFps = chooseSampleFps(windowS);
  const matrix = colorMatrixFor(probe.video);
  const thumbsPath = join(dir, "thumbs.rgb");
  const samplePath = join(dir, "sample.rgb");
  const started = Date.now();

  const filter =
    `[0:v:0]fps=${probe.video.fpsRational},split=2[a][b];` +
    `[a]scale=${tw}:${th}:flags=area:in_color_matrix=${matrix},format=rgb24[a1];` +
    `[b]fps=${sampleFps},scale=${sw}:${sh}:flags=bicubic:in_color_matrix=${matrix},format=rgb24[b1]`;
  const args = [
    "-loglevel", "error", "-nostats", "-y",
    "-ss", window.startS.toFixed(3), "-t", windowS.toFixed(3), "-i", options.file,
    "-an", "-sn", "-dn",
    "-filter_complex", filter,
    "-map", "[a1]", "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
    "-map", "[b1]", "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", samplePath,
  ];
  const child = spawnFfmpeg(args);
  const stderr: Buffer[] = [];
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
  const exited = new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });

  const frameBytes = tw * th * 3;
  const extractor = new FeatureExtractor(tw, th);
  let capacity = Math.ceil(windowS * fps) + 256;
  let features = new Float32Array(capacity * FEATURE_COUNT);
  const batchFrames = 64;
  const batch = Buffer.allocUnsafe(batchFrames * frameBytes);
  let batched = 0;
  const fd = openSync(thumbsPath, "w");
  let frames = 0;
  try {
    for await (const frame of readFrames(child.stdout, frameBytes)) {
      if (frames >= capacity) {
        capacity *= 2;
        const grown = new Float32Array(capacity * FEATURE_COUNT);
        grown.set(features);
        features = grown;
      }
      extractor.extract(frame, features, frames * FEATURE_COUNT);
      frame.copy(batch, batched * frameBytes);
      batched++;
      frames++;
      if (batched === batchFrames) {
        writeSync(fd, batch, 0, batched * frameBytes);
        batched = 0;
      }
      if (options.onProgress !== undefined && frames % 5000 === 0) options.onProgress(frames);
    }
    if (batched > 0) writeSync(fd, batch, 0, batched * frameBytes);
  } finally {
    closeSync(fd);
  }
  const code = await exited;
  if (code !== 0) throw new Error(`ffmpeg decode pass exited ${code}: ${Buffer.concat(stderr).toString("utf8").split(/\r?\n/).slice(-8).join("\n")}`);
  if (frames === 0) throw new Error("decode pass produced no frames");

  writeFileSync(join(dir, "features.f32"), Buffer.from(features.buffer, 0, frames * FEATURE_COUNT * 4));
  const sampleBytes = sw * sh * 3;
  const sampleCount = Math.floor(statSync(samplePath).size / sampleBytes);
  const meta: FrameCacheMeta = {
    version: CACHE_VERSION,
    key: cacheKey(options),
    startS: window.startS,
    endS: window.endS,
    fps,
    frames,
    thumbW: tw,
    thumbH: th,
    sampleFps,
    sampleCount,
    sampleW: sw,
    sampleH: sh,
    featureNames: FEATURE_NAMES,
    matrix,
    decodeSeconds: Math.round((Date.now() - started) / 100) / 10,
  };
  writeFileSync(metaPath, JSON.stringify(meta, null, 2));
  return { dir, meta, reused: false };
}

/** Random access to the cached thumbnails, per-frame feature table and sparse hi-res samples. */
export class FrameCache {
  private features: Float32Array | null = null;

  constructor(
    readonly dir: string,
    readonly meta: FrameCacheMeta,
  ) {}

  get frames(): number {
    return this.meta.frames;
  }

  get fps(): number {
    return this.meta.fps;
  }

  /** Absolute source time of a frame index. */
  timeOf(frame: number): number {
    return this.meta.startS + frame / this.meta.fps;
  }

  frameOfTime(timeS: number): number {
    return Math.min(this.meta.frames - 1, Math.max(0, Math.round((timeS - this.meta.startS) * this.meta.fps)));
  }

  featureTable(): Float32Array {
    if (this.features === null) {
      const raw = readFileSync(join(this.dir, "features.f32"));
      this.features = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
    }
    return this.features;
  }

  /** One feature as a dense per-frame series. */
  series(featureIndex: number): Float32Array {
    const table = this.featureTable();
    const out = new Float32Array(this.meta.frames);
    for (let i = 0; i < out.length; i++) out[i] = table[i * FEATURE_COUNT + featureIndex]!;
    return out;
  }

  private readRange(fileName: string, frameBytes: number, first: number, count: number): Uint8Array {
    const fd = openSync(join(this.dir, fileName), "r");
    try {
      const buffer = Buffer.allocUnsafe(frameBytes * count);
      const read = readSync(fd, buffer, 0, buffer.length, first * frameBytes);
      return new Uint8Array(buffer.buffer, buffer.byteOffset, read);
    } finally {
      closeSync(fd);
    }
  }

  get thumbBytes(): number {
    return this.meta.thumbW * this.meta.thumbH * 3;
  }

  /** `count` consecutive thumbnails starting at `first`, concatenated. */
  thumbs(first: number, count: number): Uint8Array {
    const clampedFirst = Math.max(0, Math.min(first, this.meta.frames - 1));
    const clampedCount = Math.max(0, Math.min(count, this.meta.frames - clampedFirst));
    return this.readRange("thumbs.rgb", this.thumbBytes, clampedFirst, clampedCount);
  }

  thumb(frame: number): Uint8Array {
    return this.thumbs(frame, 1);
  }

  get sampleBytes(): number {
    return this.meta.sampleW * this.meta.sampleH * 3;
  }

  samples(first: number, count: number): Uint8Array {
    const clampedFirst = Math.max(0, Math.min(first, this.meta.sampleCount - 1));
    const clampedCount = Math.max(0, Math.min(count, this.meta.sampleCount - clampedFirst));
    return this.readRange("sample.rgb", this.sampleBytes, clampedFirst, clampedCount);
  }

  sample(index: number): Uint8Array {
    return this.samples(index, 1);
  }

  /** Absolute time of a hi-res sample. */
  sampleTime(index: number): number {
    return this.meta.startS + index / this.meta.sampleFps;
  }

  sampleIndexOfTime(timeS: number): number {
    return Math.min(this.meta.sampleCount - 1, Math.max(0, Math.round((timeS - this.meta.startS) * this.meta.sampleFps)));
  }

  /** Visits every thumbnail in order, reading the cache in large blocks. */
  forEachThumb(visit: (frame: number, rgb: Uint8Array) => void, blockFrames = 512): void {
    const bytes = this.thumbBytes;
    for (let first = 0; first < this.meta.frames; first += blockFrames) {
      const block = this.thumbs(first, blockFrames);
      const count = Math.floor(block.length / bytes);
      for (let i = 0; i < count; i++) visit(first + i, block.subarray(i * bytes, (i + 1) * bytes));
    }
  }
}
