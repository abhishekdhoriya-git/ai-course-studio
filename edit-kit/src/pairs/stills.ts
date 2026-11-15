import { createHash, randomInt } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";
import { scratchRoot } from "../media/paths.js";
import { measureAudio, renderAudioMarkdown, type AudioStats } from "./audio.js";
import { renderStillsBrief } from "./brief.js";
import { keyFileName } from "./key.js";
import { assertNoSourceLeak, LEAD_SEC, STRIP_AUDIO_HALF_SEC, TAIL_SEC, type MakeResult } from "./make.js";
import { encodePng } from "./png.js";
import { deriveProfile, probeSource, transcodeToProfile, type PairProfile, type SourceInfo } from "./profile.js";
import { composeSheet, extractTile, sheetGeometry, type SheetLayout, type TileSize } from "./sheet.js";
import { mapLimit, UsageError } from "./usage.js";
import { oursSideFor, type TimeWindow } from "./windows.js";

/**
 * A still has no video to sample, so it is looped for the same lead-in and tail ours gets and sampled after the lead-in:
 * rate control has settled the same way it has for the frames taken from ours.
 */
export const STILL_CLIP_SEC = LEAD_SEC + TAIL_SEC;
export const STILL_SAMPLE_SEC = LEAD_SEC;
export const MAX_STILLS = 64;

const OUTPUT_NAMES = ["A.png", "B.png", "audio.md", "critic-brief.md", "A-audio.png", "B-audio.png"];

/** What the 640x360 / 25 fps / 72 kbps profile of a stills pair is derived from: no reference video, so the nominal one. */
const NOMINAL_REFERENCE: SourceInfo = {
  durationSec: 0,
  video: { width: 640, height: 360, fps: "25/1", bitrateKbps: 72, colorSpace: null, colorPrimaries: null, colorTransfer: null, colorRange: null },
  audio: null,
};

export function stillsProfile(): PairProfile {
  return deriveProfile(NOMINAL_REFERENCE);
}

export interface StillsMakeOptions {
  refStills: string[];
  ours: string;
  oursWindows: TimeWindow[];
  oursAt: number[];
  piece: string;
  round: number;
  out: string;
  keyDir: string;
  cols: number;
  tileWidth: number;
  seed?: number | undefined;
  note?: string | undefined;
}

const Side = z.enum(["A", "B"]);
const Span = z.object({ start: z.number(), end: z.number() });

/** Key of a stills pair. It is a new version, not an edit of blind-pair-key.v1: there is no reference video to record. */
export const StillsPairKeySchema = z.object({
  schema: z.literal("blind-pair-key.v2"),
  piece: z.string(),
  round: z.number().int(),
  seed: z.number().int(),
  createdAt: z.string(),
  mode: z.literal("stills"),
  oursSide: Side,
  referenceSide: Side,
  sources: z.object({
    referenceStills: z.array(z.object({ path: z.string(), sizeBytes: z.number(), modifiedMs: z.number(), sha256: z.string() })),
    ours: z.object({ path: z.string(), sizeBytes: z.number(), modifiedMs: z.number() }),
  }),
  rows: z.object({ ours: z.array(z.object({ window: Span.nullable(), at: z.number().nullable(), audio: Span, frameTimes: z.array(z.number()) })) }),
  layout: z.object({ frames: z.number().int(), cols: z.number().int(), tile: z.object({ width: z.number().int(), height: z.number().int() }), waves: z.boolean() }),
  stillPipeline: z.object({ clipSec: z.number(), sampleAtSec: z.number() }),
  profile: z.record(z.string(), z.unknown()),
  outputs: z.record(z.string(), z.object({ sha256: z.string(), bytes: z.number().int() })),
});

export type StillsPairKey = z.infer<typeof StillsPairKeySchema>;

export async function readStillsKey(path: string): Promise<StillsPairKey> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    throw new UsageError(`cannot read key file ${path}`);
  }
  const parsed = StillsPairKeySchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new UsageError(`${path} is not a blind-pair-key.v2 file: ${parsed.error.issues[0]?.message ?? "invalid"}`);
  return parsed.data;
}

interface OursRow {
  window: TimeWindow | null;
  at: number | null;
  audio: TimeWindow;
  frameTimes: number[];
}

/** `count` instants spread evenly over the windows laid end to end (centres of equal slices), grouped per window and snapped to the frame grid. */
export function sampleAcrossWindows(windows: readonly TimeWindow[], count: number, fps: number): number[][] {
  const total = windows.reduce((sum, window) => sum + (window.end - window.start), 0);
  if (total * fps < count) throw new UsageError(`the --ours-window total of ${total.toFixed(2)} s is too short for ${count} distinct frames at ${fps} fps`);
  const groups: number[][] = windows.map(() => []);
  for (let j = 0; j < count; j++) {
    let offset = ((j + 0.5) * total) / count;
    for (let w = 0; w < windows.length; w++) {
      const window = windows[w] as TimeWindow;
      const length = window.end - window.start;
      if (offset <= length || w === windows.length - 1) {
        (groups[w] as number[]).push(Math.round((window.start + Math.min(offset, length)) * fps) / fps);
        break;
      }
      offset -= length;
    }
  }
  return groups;
}

function planOursRows(options: StillsMakeOptions, count: number, info: SourceInfo, fps: number): OursRow[] {
  const duration = info.durationSec;
  if (options.oursWindows.length > 0) {
    for (const window of options.oursWindows) {
      if (window.end > duration + 0.05) throw new UsageError(`ours window ${window.start}-${window.end} runs past the end of the video (${duration.toFixed(1)} s)`);
    }
    const groups = sampleAcrossWindows(options.oursWindows, count, fps);
    return options.oursWindows.flatMap((window, i) => {
      const frameTimes = groups[i] ?? [];
      return frameTimes.length === 0 ? [] : [{ window, at: null, audio: window, frameTimes }];
    });
  }
  return options.oursAt.map((at) => {
    const time = Math.round(at * fps) / fps;
    if (at < 0 || time + 1 / fps > duration + 0.05) throw new UsageError(`ours instant ${at} s runs past the end of the video (${duration.toFixed(1)} s)`);
    return { window: null, at, audio: { start: Math.max(0, at - STRIP_AUDIO_HALF_SEC), end: Math.min(duration, at + STRIP_AUDIO_HALF_SEC) }, frameTimes: [time] };
  });
}

function isInside(child: string, parent: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

async function requireFile(path: string, label: string): Promise<void> {
  try {
    if (!(await stat(path)).isFile()) throw new Error("not a file");
  } catch {
    throw new UsageError(`${label} not found: ${path}`);
  }
}

function sha256(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

/** A still must be an image at least as large as the profile and 16:9, so it is only ever scaled down, like ours. */
async function probeStill(path: string, profile: PairProfile): Promise<SourceInfo> {
  if (!/\.(png|jpe?g)$/i.test(path)) throw new UsageError(`--ref-stills ${path} must be a .png or .jpg image`);
  const info = await probeSource(path);
  const video = info.video;
  if (video === null || video.width <= 0 || video.height <= 0) throw new UsageError(`--ref-stills ${path} is not a readable image`);
  if (video.width < profile.width || video.height < profile.height) {
    throw new UsageError(`--ref-stills ${path} is ${video.width}x${video.height}; a still must be at least ${profile.width}x${profile.height} so both sides are only scaled down`);
  }
  if (Math.abs(video.width / video.height / (profile.width / profile.height) - 1) > 0.03) {
    throw new UsageError(`--ref-stills ${path} is ${video.width}x${video.height}, not 16:9; crop it first so neither side is stretched`);
  }
  return info;
}

/** One still through the pair profile: looped, encoded exactly like a video span of ours, then sampled after the lead-in. */
async function stillTile(path: string, info: SourceInfo, profile: PairProfile, tile: TileSize, clip: string): Promise<Buffer> {
  await transcodeToProfile(path, info, 0, STILL_CLIP_SEC, profile, clip);
  return extractTile(clip, STILL_SAMPLE_SEC, profile.fpsValue, tile);
}

/**
 * Builds one blind pair from reference stills: A.png / B.png hold one block of N tiles each (N stills through the pair profile vs
 * N frames of ours through the same profile), audio.md keeps ours' loudness numbers, and the key records the stills and their hashes.
 */
export async function makeStillsPair(options: StillsMakeOptions): Promise<MakeResult> {
  const { piece, round } = options;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(piece)) throw new UsageError("--piece must be letters, digits, dot, dash or underscore (it becomes part of a file name)");
  if (!Number.isInteger(round) || round < 0) throw new UsageError("--round must be a non-negative integer");
  const count = options.refStills.length;
  if (count < 1 || count > MAX_STILLS) throw new UsageError(`--ref-stills needs 1-${MAX_STILLS} images (got ${count})`);
  if (!Number.isInteger(options.cols) || options.cols < 1 || options.cols > 12) throw new UsageError("--cols must be 1-12");
  if (!Number.isInteger(options.tileWidth) || options.tileWidth < 64 || options.tileWidth > 1280) throw new UsageError("--tile-width must be 64-1280");
  const seed = options.seed ?? randomInt(1, 2 ** 31 - 1);
  if (!Number.isSafeInteger(seed)) throw new UsageError("--seed must be an integer");
  if (options.oursWindows.length > 0 && options.oursAt.length > 0) throw new UsageError("give --ours-window or --ours-at, not both");
  if (options.oursWindows.length === 0 && options.oursAt.length === 0) throw new UsageError("stills mode needs --ours-window (one or more) or --ours-at (one per still)");
  if (options.oursAt.length > 0 && options.oursAt.length !== count) throw new UsageError(`--ours-at (${options.oursAt.length}) must be given once per still (${count})`);
  const stillPaths = options.refStills.map((path) => resolve(path));
  if (new Set(stillPaths).size !== stillPaths.length) throw new UsageError("--ref-stills lists the same file twice");
  const sources = [...options.refStills, options.ours];
  assertNoSourceLeak(piece, "--piece", sources);
  if (options.note !== undefined) assertNoSourceLeak(options.note, "--note", sources);
  for (const still of options.refStills) await requireFile(still, "--ref-stills");
  await requireFile(options.ours, "--ours");

  const out = resolve(options.out);
  const keyDir = resolve(options.keyDir);
  if (isInside(keyDir, out) || isInside(out, keyDir)) throw new UsageError("--key-dir and --out must be separate folders, neither inside the other, so the key never sits where a critic looks");
  await mkdir(out, { recursive: true });
  const existing = await readdir(out);
  const foreign = existing.filter((name) => !OUTPUT_NAMES.includes(name));
  if (foreign.length > 0) throw new UsageError(`--out must be empty or hold only an earlier pair's files; found: ${foreign.join(", ")}`);
  await mkdir(keyDir, { recursive: true });

  const profile = stillsProfile();
  const fps = profile.fpsValue;
  const tile: TileSize = { width: options.tileWidth, height: Math.max(2, Math.round((options.tileWidth * profile.height) / profile.width / 2) * 2) };
  const [oursInfo, stillInfos] = await Promise.all([probeSource(options.ours), Promise.all(options.refStills.map((still) => probeStill(still, profile)))]);
  if (oursInfo.video === null) throw new UsageError("--ours has no video stream");
  const oursRows = planOursRows(options, count, oursInfo, fps);
  const oursSide = oursSideFor(seed, piece, round);

  await mkdir(join(scratchRoot(), "pairs"), { recursive: true });
  const work = await mkdtemp(join(scratchRoot(), "pairs", "tmp-"));
  try {
    const spans = oursRows.map((row) => {
      const first = Math.min(row.frameTimes[0] ?? row.audio.start, row.audio.start);
      const last = Math.max((row.frameTimes[row.frameTimes.length - 1] ?? 0) + 2 / fps, row.audio.end);
      const start = Math.max(0, Math.floor((first - LEAD_SEC) * fps) / fps);
      const end = Math.min(oursInfo.durationSec, last + TAIL_SEC);
      return { start, duration: Math.max(1, end - start) };
    });
    const oursFiles = spans.map((_, i) => join(work, `s${i}.mp4`));
    await mapLimit(spans, 2, (span, i) => transcodeToProfile(options.ours, oursInfo, span.start, span.duration, profile, oursFiles[i] as string));

    const [oursTiles, stillTiles] = await Promise.all([
      Promise.all(
        oursRows.map((row, r) => mapLimit(row.frameTimes, 4, (time) => extractTile(oursFiles[r] as string, time - (spans[r]?.start ?? 0), fps, tile))),
      ),
      mapLimit(options.refStills, 3, (still, i) => stillTile(still, stillInfos[i] as SourceInfo, profile, tile, join(work, `still${i}.mp4`))),
    ]);
    const oursBlock = oursTiles.flat();
    if (oursBlock.length !== count || stillTiles.length !== count) throw new Error("internal error: the two sides differ in tile count");

    const layout: SheetLayout = { tile, cols: options.cols, framesPerBlock: count, blocks: 1 };
    const oursSheet = composeSheet(layout, [oursBlock]);
    const stillsSheet = composeSheet(layout, [stillTiles]);
    if (oursSheet.width !== stillsSheet.width || oursSheet.height !== stillsSheet.height) throw new Error("internal error: the two sheets differ in size");

    const measured = await mapLimit(oursRows, 2, (row, r) =>
      measureAudio(oursInfo.audio !== null ? (oursFiles[r] as string) : null, row.audio.start - (spans[r]?.start ?? 0), row.audio.end - row.audio.start),
    );
    const audioRows: { A: AudioStats | null; B: AudioStats | null }[] = measured.map((stats) => (oursSide === "A" ? { A: stats, B: null } : { A: null, B: stats }));

    const files = new Map<string, Buffer | string>();
    files.set("A.png", encodePng(oursSide === "A" ? oursSheet : stillsSheet));
    files.set("B.png", encodePng(oursSide === "B" ? oursSheet : stillsSheet));
    files.set("audio.md", renderAudioMarkdown(audioRows));
    files.set(
      "critic-brief.md",
      renderStillsBrief({
        piece,
        round,
        count,
        cols: options.cols,
        pipeline: `${profile.width}x${profile.height}, ${profile.fpsValue} fps, about ${profile.videoKbps} kbps video and ${profile.audioKbps} kbps audio`,
        note: options.note,
      }),
    );
    for (const [name, content] of files) {
      if (typeof content === "string") assertNoSourceLeak(content, name, sources);
    }
    for (const name of existing) await rm(join(out, name));
    const outputs: Record<string, { sha256: string; bytes: number }> = {};
    for (const [name, content] of files) {
      await writeFile(join(out, name), content);
      outputs[name] = { sha256: sha256(content), bytes: Buffer.byteLength(content) };
    }

    const referenceStills = await Promise.all(
      stillPaths.map(async (path) => {
        const info = await stat(path);
        return { path, sizeBytes: info.size, modifiedMs: Math.round(info.mtimeMs), sha256: sha256(await readFile(path)) };
      }),
    );
    const oursStat = await stat(options.ours);
    const key: StillsPairKey = {
      schema: "blind-pair-key.v2",
      piece,
      round,
      seed,
      createdAt: new Date().toISOString(),
      mode: "stills",
      oursSide,
      referenceSide: oursSide === "A" ? "B" : "A",
      sources: { referenceStills, ours: { path: resolve(options.ours), sizeBytes: oursStat.size, modifiedMs: Math.round(oursStat.mtimeMs) } },
      rows: { ours: oursRows.map((row) => ({ window: row.window, at: row.at, audio: row.audio, frameTimes: row.frameTimes })) },
      layout: { frames: count, cols: options.cols, tile, waves: false },
      stillPipeline: { clipSec: STILL_CLIP_SEC, sampleAtSec: STILL_SAMPLE_SEC },
      profile: { ...profile },
      outputs,
    };
    const keyPath = join(keyDir, keyFileName(piece, round));
    await writeFile(keyPath, `${JSON.stringify(key, null, 2)}\n`, "utf8");
    const geometry = sheetGeometry(layout);
    return { outDir: out, keyPath, files: [...files.keys()], width: geometry.width, height: geometry.height, rows: 1, framesPerRow: count, wavesSize: null };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
