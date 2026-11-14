import { createHash } from "node:crypto";
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { WebpackOverrideFn } from "@remotion/bundler";
import type { RenderJob } from "../core/job.js";
import { mapTimeline } from "../core/timeline-map.js";
import { ffmpeg } from "../media/binaries.js";
import { scratchPath } from "../media/paths.js";
import type { ResolvedTokens } from "../preset/resolve.js";
import { serializeTokens, type LessonAssets, type LessonProps } from "../remotion/props.js";

/** The edit-kit folder (where package.json and node_modules live). */
export const kitRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

export class StageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StageError";
  }
}

// ---------------------------------------------------------------------------------------------------------------- WAV + speech envelope

export interface PcmAudio {
  sampleRate: number;
  /** Mono mix, -1..1. */
  samples: Float32Array;
}

function tag(view: DataView, offset: number): string {
  return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
}

export function encodeWavPcm16(samples: Int16Array, sampleRate: number, channels = 1): Buffer {
  const dataBytes = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVEfmt ", 8, "ascii");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels * 2, 28);
  buffer.writeUInt16LE(channels * 2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i++) buffer.writeInt16LE(samples[i] ?? 0, 44 + i * 2);
  return buffer;
}

/** Reads 16-bit PCM WAV (any channel count, mixed to mono). Throws StageError for anything else. */
export function parseWavPcm16(bytes: Uint8Array): PcmAudio {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 12 || tag(view, 0) !== "RIFF" || tag(view, 8) !== "WAVE") throw new StageError("not a RIFF/WAVE file");
  let format = 0;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let dataStart = -1;
  let dataLength = 0;
  for (let offset = 12; offset + 8 <= bytes.byteLength; ) {
    const id = tag(view, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt " && body + 16 <= bytes.byteLength) {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
    } else if (id === "data") {
      dataStart = body;
      dataLength = Math.min(size, bytes.byteLength - body);
      break;
    }
    offset = body + size + (size % 2);
  }
  if (dataStart < 0 || channels < 1 || sampleRate < 1) throw new StageError("WAV has no readable fmt/data chunks");
  if ((format !== 1 && format !== 0xfffe) || bits !== 16) throw new StageError(`only 16-bit PCM WAV is read directly (found format ${format}, ${bits}-bit)`);
  const frames = Math.floor(dataLength / (2 * channels));
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += view.getInt16(dataStart + (i * channels + c) * 2, true);
    samples[i] = sum / channels / 32768;
  }
  return { sampleRate, samples };
}

const ENVELOPE_ATTACK = 0.65;
const ENVELOPE_RELEASE = 0.28;
/** Levels under this share of the loud (95th percentile) level read as silence. */
const ENVELOPE_GATE = 0.08;

/** Per-frame RMS of the narration, smoothed (fast attack, slower release) and normalised to 0..1; one value per timeline frame. */
export function computeSpeechEnvelope(audio: PcmAudio, fps: number, totalFrames: number): number[] {
  const smoothed: number[] = [];
  let level = 0;
  for (let frame = 0; frame < totalFrames; frame++) {
    const from = Math.floor((frame * audio.sampleRate) / fps);
    const to = Math.min(audio.samples.length, Math.floor(((frame + 1) * audio.sampleRate) / fps));
    let sum = 0;
    for (let i = from; i < to; i++) {
      const sample = audio.samples[i] ?? 0;
      sum += sample * sample;
    }
    const rms = to > from ? Math.sqrt(sum / (to - from)) : 0;
    level += (rms - level) * (rms > level ? ENVELOPE_ATTACK : ENVELOPE_RELEASE);
    smoothed.push(level);
  }
  const sorted = smoothed.filter((value) => value > 0).sort((a, b) => a - b);
  const loud = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
  if (loud <= 1e-6) return smoothed.map(() => 0);
  return smoothed.map((value) => Math.round(Math.min(1, Math.max(0, (value / loud - ENVELOPE_GATE) / (1 - ENVELOPE_GATE))) * 1e4) / 1e4);
}

async function readNarration(source: string, jobId: string): Promise<PcmAudio> {
  try {
    return parseWavPcm16(readFileSync(source));
  } catch (error) {
    if (!(error instanceof StageError)) throw error;
  }
  const converted = scratchPath("jobs", jobId, "narration-analysis.wav");
  try {
    await ffmpeg(["-y", "-v", "error", "-i", source, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", converted]);
  } catch (error) {
    throw new StageError(`could not decode narration "${source}" with ffmpeg: ${error instanceof Error ? error.message : String(error)}`);
  }
  return parseWavPcm16(readFileSync(converted));
}

// ---------------------------------------------------------------------------------------------------------------- staging

export interface StagedAssets {
  /** Per-job folder (under scratch) to hand to bundleKit({ publicDir }). */
  publicDir: string;
  /** Public-folder names; the composition resolves them with staticFile(). */
  assets: LessonAssets;
  speechEnvelope: number[];
  totalFrames: number;
}

function stageFile(source: string, target: string): void {
  if (!existsSync(source)) throw new StageError(`asset not found: ${source}`);
  try {
    linkSync(source, target);
  } catch {
    copyFileSync(source, target);
  }
}

/** Copies (hard-links when possible) the job's narration, music and presenter clip into scratch and analyses the narration. */
export async function stageAssets(job: RenderJob, jobDir: string): Promise<StagedAssets> {
  const totalFrames = mapTimeline(job.timeline).totalFrames;
  const publicDir = dirname(scratchPath("jobs", job.jobId, "public", "narration"));
  rmSync(publicDir, { recursive: true, force: true });
  mkdirSync(publicDir, { recursive: true });

  const narrationSource = resolve(jobDir, job.audio.narrationPath);
  const assets: LessonAssets = { narrationSrc: `narration${extname(narrationSource).toLowerCase()}` };
  stageFile(narrationSource, join(publicDir, assets.narrationSrc));
  if (job.audio.music !== undefined) {
    const source = resolve(jobDir, job.audio.music.path);
    assets.musicSrc = `music${extname(source).toLowerCase()}`;
    stageFile(source, join(publicDir, assets.musicSrc));
  }
  if (job.presenter.mode === "clip") {
    if (job.presenter.clipPath === undefined) throw new StageError("presenter.mode is clip but presenter.clipPath is missing");
    const source = resolve(jobDir, job.presenter.clipPath);
    assets.presenterClipSrc = `presenter${extname(source).toLowerCase()}`;
    stageFile(source, join(publicDir, assets.presenterClipSrc));
  }
  const speechEnvelope = computeSpeechEnvelope(await readNarration(narrationSource, job.jobId), job.timeline.fps, totalFrames);
  return { publicDir, assets, speechEnvelope, totalFrames };
}

export function buildLessonInputProps(input: { job: RenderJob; tokens: ResolvedTokens; staged: StagedAssets; captions: boolean }): LessonProps {
  return { job: input.job, tokens: serializeTokens(input.tokens), assets: input.staged.assets, speechEnvelope: input.staged.speechEnvelope, captionsEnabled: input.captions };
}

// ---------------------------------------------------------------------------------------------------------------- bundle

const CODE_DIRS = ["src/remotion", "src/catalog", "src/core", "src/preset"];

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)]));
}

function hashFiles(root: string, files: string[]): string {
  const hash = createHash("sha256");
  for (const file of files.sort()) hash.update(relative(root, file).replaceAll("\\", "/")).update("\0").update(readFileSync(file)).update("\0");
  return hash.digest("hex");
}

/** Hash of everything the bundle is built from: the Remotion, catalog, core and preset sources plus package.json. */
export function hashSources(root: string = kitRoot): string {
  const files = CODE_DIRS.flatMap((dir) => listFiles(join(root, dir))).filter((file) => /\.(tsx?|jsx?|json|css)$/.test(file));
  return hashFiles(root, [...files, join(root, "package.json")]);
}

function fontsourceRoot(): string {
  for (let dir = kitRoot; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", "@fontsource");
    if (existsSync(join(candidate, "inter", "files"))) return candidate;
    if (dirname(dir) === dir) throw new Error("@fontsource packages not found; run npm install in edit-kit");
  }
}

/** Sources import with `.js` extensions (NodeNext), so webpack must try `.ts`/`.tsx` first; `kit-fonts` aliases @fontsource. */
const webpackOverride: WebpackOverrideFn = (config) => {
  const existing = config.resolve?.alias;
  const fonts = fontsourceRoot();
  const alias = Array.isArray(existing) ? [...existing, { name: "kit-fonts", alias: fonts }] : { ...existing, "kit-fonts": fonts };
  return { ...config, resolve: { ...config.resolve, extensionAlias: { ...config.resolve?.extensionAlias, ".js": [".ts", ".tsx", ".js"] }, alias } };
};

export interface BundleOptions {
  /** Staged assets (see stageAssets); their content is part of the cache key. */
  publicDir?: string;
  force?: boolean;
}

export interface BundleResult {
  /** Local folder to pass to selectComposition / renderStill / renderMedia as serveUrl. */
  serveUrl: string;
  cacheKey: string;
  cached: boolean;
}

/** Bundles src/remotion once per (sources, staged assets) pair under scratch; later calls reuse the folder. */
export async function bundleKit(options: BundleOptions = {}): Promise<BundleResult> {
  const publicHash = options.publicDir === undefined ? "" : hashFiles(options.publicDir, listFiles(options.publicDir));
  const cacheKey = createHash("sha256").update(hashSources()).update("|").update(publicHash).digest("hex").slice(0, 20);
  const outDir = scratchPath("bundle", cacheKey);
  if (options.force !== true && existsSync(join(outDir, "index.html"))) return { serveUrl: outDir, cacheKey, cached: true };

  const { bundle } = await import("@remotion/bundler");
  const building = `${outDir}.building`;
  rmSync(building, { recursive: true, force: true });
  rmSync(outDir, { recursive: true, force: true });
  await bundle({ entryPoint: join(kitRoot, "src", "remotion", "index.ts"), outDir: building, publicDir: options.publicDir ?? null, webpackOverride, enableCaching: true });
  renameSync(building, outDir);
  return { serveUrl: outDir, cacheKey, cached: false };
}
