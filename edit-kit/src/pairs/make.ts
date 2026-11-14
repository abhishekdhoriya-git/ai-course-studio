import { createHash, randomInt } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";
import { scratchRoot } from "../media/paths.js";
import { measureAudio, renderAudioMarkdown, renderWavePanel, stackPanels, type AudioStats } from "./audio.js";
import { renderBrief } from "./brief.js";
import { keyFileName, type PairKey } from "./key.js";
import { encodePng } from "./png.js";
import { deriveProfile, probeSource, transcodeToProfile, type PairProfile, type SourceInfo } from "./profile.js";
import { composeSheet, extractTile, sheetGeometry, sheetTimes, stripTimes, type SheetLayout, type TileSize } from "./sheet.js";
import { mapLimit, UsageError } from "./usage.js";
import { oursSideFor, type TimeWindow } from "./windows.js";

export interface MakeOptions {
  ref: string;
  ours: string;
  refWindows: TimeWindow[];
  oursWindows: TimeWindow[];
  refAt: number[];
  oursAt: number[];
  piece: string;
  round: number;
  out: string;
  keyDir: string;
  mode: "sheet" | "strip";
  frames: number;
  cols: number;
  step: number;
  tileWidth: number;
  seed?: number | undefined;
  note?: string | undefined;
  waves: boolean;
}

export interface MakeResult {
  outDir: string;
  keyPath: string;
  files: string[];
  width: number;
  height: number;
  rows: number;
  framesPerRow: number;
  wavesSize: { width: number; height: number } | null;
}

/** Seconds of encode lead-in before the first sampled frame so rate control has settled, and a short tail. */
export const LEAD_SEC = 3;
export const TAIL_SEC = 1;
/** Half-width of the audio window around a strip instant when no explicit window is given. */
export const STRIP_AUDIO_HALF_SEC = 2;

const OUTPUT_NAMES = ["A.png", "B.png", "audio.md", "critic-brief.md", "A-audio.png", "B-audio.png"];

interface RowPlan {
  window: TimeWindow | null;
  at: number | null;
  audio: TimeWindow;
  frameTimes: number[];
}

function isInside(child: string, parent: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Throws when `text` carries a source path or file name, which would let a critic tell the two sides apart. */
export function assertNoSourceLeak(text: string, label: string, sources: readonly string[]): void {
  const haystack = text.toLowerCase().replaceAll("\\", "/");
  for (const source of sources) {
    const full = resolve(source).toLowerCase().replaceAll("\\", "/");
    const name = basename(source).toLowerCase();
    const stem = basename(source, extname(source)).toLowerCase();
    for (const needle of [full, name, stem.length >= 4 ? stem : ""]) {
      if (needle !== "" && haystack.includes(needle)) throw new UsageError(`${label} mentions a source path or file name ("${needle}"); remove it so the pair stays blind`);
    }
  }
}

async function requireFile(path: string, label: string): Promise<void> {
  try {
    if (!(await stat(path)).isFile()) throw new Error("not a file");
  } catch {
    throw new UsageError(`${label} not found: ${path}`);
  }
}

function planRows(label: string, windows: TimeWindow[], ats: number[], options: MakeOptions, info: SourceInfo, fps: number): RowPlan[] {
  const duration = info.durationSec;
  if (options.mode === "sheet") {
    return windows.map((window) => {
      if (window.end > duration + 0.05) throw new UsageError(`${label} window ${window.start}-${window.end} runs past the end of the video (${duration.toFixed(1)} s)`);
      return { window, at: null, audio: window, frameTimes: sheetTimes(window, options.frames, fps) };
    });
  }
  return ats.map((at, i) => {
    const frameTimes = stripTimes(at, options.frames, options.step, fps);
    const last = frameTimes[frameTimes.length - 1] ?? at;
    if (last + 1 / fps > duration + 0.05) throw new UsageError(`${label} instant ${at} s with ${options.frames} frames runs past the end of the video (${duration.toFixed(1)} s)`);
    const given = windows[i];
    const audio = given ?? { start: Math.max(0, at - STRIP_AUDIO_HALF_SEC), end: Math.min(duration, at + STRIP_AUDIO_HALF_SEC) };
    return { window: given ?? null, at, audio, frameTimes };
  });
}

function sha256(buffer: Buffer | string): string {
  return createHash("sha256").update(buffer).digest("hex");
}

interface SidePlan {
  hasAudio: boolean;
  /** Start in the encoded temp file's own clock of each row's source time 0 (0 for the untouched reference). */
  origin: number[];
}

/** Builds one blind pair: contact sheets A/B, audio table, critic brief, and the private key. */
export async function makePair(options: MakeOptions): Promise<MakeResult> {
  const { piece, round } = options;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(piece)) throw new UsageError("--piece must be letters, digits, dot, dash or underscore (it becomes part of a file name)");
  if (!Number.isInteger(round) || round < 0) throw new UsageError("--round must be a non-negative integer");
  if (!Number.isInteger(options.frames) || options.frames < 1 || options.frames > 64) throw new UsageError("--frames must be 1-64");
  if (!Number.isInteger(options.cols) || options.cols < 1 || options.cols > 12) throw new UsageError("--cols must be 1-12");
  if (!Number.isInteger(options.step) || options.step < 1) throw new UsageError("--step must be a positive integer");
  if (!Number.isInteger(options.tileWidth) || options.tileWidth < 64 || options.tileWidth > 1280) throw new UsageError("--tile-width must be 64-1280");
  const seed = options.seed ?? randomInt(1, 2 ** 31 - 1);
  if (!Number.isSafeInteger(seed)) throw new UsageError("--seed must be an integer");
  if (options.mode === "sheet") {
    if (options.refWindows.length === 0) throw new UsageError("sheet mode needs at least one --ref-window and one --ours-window");
    if (options.refWindows.length !== options.oursWindows.length) throw new UsageError(`--ref-window (${options.refWindows.length}) and --ours-window (${options.oursWindows.length}) must be given the same number of times`);
  } else {
    if (options.refAt.length === 0) throw new UsageError("strip mode needs at least one --ref-at and one --ours-at");
    if (options.refAt.length !== options.oursAt.length) throw new UsageError(`--ref-at (${options.refAt.length}) and --ours-at (${options.oursAt.length}) must be given the same number of times`);
    for (const [name, windows] of [["--ref-window", options.refWindows], ["--ours-window", options.oursWindows]] as const) {
      if (windows.length !== 0 && windows.length !== options.refAt.length) throw new UsageError(`${name} is optional in strip mode but, when given, needs one window per instant`);
    }
  }
  const sources = [options.ref, options.ours];
  assertNoSourceLeak(piece, "--piece", sources);
  if (options.note !== undefined) assertNoSourceLeak(options.note, "--note", sources);
  await requireFile(options.ref, "--ref");
  await requireFile(options.ours, "--ours");

  const out = resolve(options.out);
  const keyDir = resolve(options.keyDir);
  if (isInside(keyDir, out) || isInside(out, keyDir)) throw new UsageError("--key-dir and --out must be separate folders, neither inside the other, so the key never sits where a critic looks");
  await mkdir(out, { recursive: true });
  const existing = await readdir(out);
  const foreign = existing.filter((name) => !OUTPUT_NAMES.includes(name));
  if (foreign.length > 0) throw new UsageError(`--out must be empty or hold only an earlier pair's files; found: ${foreign.join(", ")}`);
  await mkdir(keyDir, { recursive: true });

  const [refInfo, oursInfo] = await Promise.all([probeSource(options.ref), probeSource(options.ours)]);
  if (refInfo.video === null) throw new UsageError("--ref has no video stream");
  if (oursInfo.video === null) throw new UsageError("--ours has no video stream");
  const profile = deriveProfile(refInfo);
  const fps = profile.fpsValue;
  const tile: TileSize = { width: options.tileWidth, height: Math.max(2, Math.round(((options.tileWidth * profile.height) / profile.width) / 2) * 2) };
  const refRows = planRows("reference", options.refWindows, options.refAt, options, refInfo, fps);
  const oursRows = planRows("ours", options.oursWindows, options.oursAt, options, oursInfo, fps);
  const oursSide = oursSideFor(seed, piece, round);

  await mkdir(join(scratchRoot(), "pairs"), { recursive: true });
  const work = await mkdtemp(join(scratchRoot(), "pairs", "tmp-"));
  try {
    const refPlan: SidePlan = { hasAudio: refInfo.audio !== null, origin: refRows.map(() => 0) };
    const spans = oursRows.map((row) => {
      const first = Math.min(row.frameTimes[0] ?? row.audio.start, row.audio.start);
      const last = Math.max((row.frameTimes[row.frameTimes.length - 1] ?? 0) + 2 / fps, row.audio.end);
      const start = Math.max(0, Math.floor((first - LEAD_SEC) * fps) / fps);
      const end = Math.min(oursInfo.durationSec, last + TAIL_SEC);
      return { start, duration: Math.max(1, end - start) };
    });
    const oursFiles = spans.map((_, i) => join(work, `s${i}.mp4`));
    await mapLimit(spans, 2, (span, i) => transcodeToProfile(options.ours, oursInfo, span.start, span.duration, profile, oursFiles[i] as string));
    const oursPlan: SidePlan = { hasAudio: oursInfo.audio !== null, origin: spans.map((s) => s.start) };

    const grab = async (rows: RowPlan[], streamFor: (row: number) => string, origins: number[]): Promise<Buffer[][]> =>
      Promise.all(
        rows.map((row, r) =>
          mapLimit(row.frameTimes, 4, (time) => extractTile(streamFor(r), time - (origins[r] ?? 0), fps, tile)),
        ),
      );
    const [refTiles, oursTiles] = await Promise.all([
      grab(refRows, () => options.ref, refPlan.origin),
      grab(oursRows, (r) => oursFiles[r] as string, oursPlan.origin),
    ]);

    const layout: SheetLayout = { tile, cols: options.cols, framesPerBlock: options.frames, blocks: refRows.length };
    const refSheet = composeSheet(layout, refTiles);
    const oursSheet = composeSheet(layout, oursTiles);
    if (refSheet.width !== oursSheet.width || refSheet.height !== oursSheet.height) throw new Error("internal error: the two sheets differ in size");

    const measure = (plan: SidePlan, rows: RowPlan[], fileFor: (row: number) => string): Promise<AudioStats[]> =>
      mapLimit(rows, 2, (row, r) => measureAudio(plan.hasAudio ? fileFor(r) : null, row.audio.start - (plan.origin[r] ?? 0), row.audio.end - row.audio.start));
    const [refAudio, oursAudio] = await Promise.all([measure(refPlan, refRows, () => options.ref), measure(oursPlan, oursRows, (r) => oursFiles[r] as string)]);
    const audioRows = refRows.map((_, i) => {
      const reference = refAudio[i] as AudioStats;
      const mine = oursAudio[i] as AudioStats;
      return oursSide === "A" ? { A: mine, B: reference } : { A: reference, B: mine };
    });

    const files = new Map<string, Buffer | string>();
    const sheetFor = (side: "A" | "B") => (side === oursSide ? oursSheet : refSheet);
    files.set("A.png", encodePng(sheetFor("A")));
    files.set("B.png", encodePng(sheetFor("B")));
    files.set("audio.md", renderAudioMarkdown(audioRows));
    let wavesSize: MakeResult["wavesSize"] = null;
    if (options.waves) {
      const panels = async (plan: SidePlan, rows: RowPlan[], fileFor: (row: number) => string) =>
        stackPanels(await mapLimit(rows, 2, (row, r) => renderWavePanel(plan.hasAudio ? fileFor(r) : null, row.audio.start - (plan.origin[r] ?? 0), row.audio.end - row.audio.start)));
      const [refWave, oursWave] = await Promise.all([panels(refPlan, refRows, () => options.ref), panels(oursPlan, oursRows, (r) => oursFiles[r] as string)]);
      files.set("A-audio.png", encodePng(oursSide === "A" ? oursWave : refWave));
      files.set("B-audio.png", encodePng(oursSide === "B" ? oursWave : refWave));
      wavesSize = { width: refWave.width, height: refWave.height };
    }
    const geometry = sheetGeometry(layout);
    files.set(
      "critic-brief.md",
      renderBrief({
        piece,
        round,
        mode: options.mode,
        rows: refRows.length,
        framesPerRow: options.frames,
        cols: options.cols,
        step: options.step,
        fps,
        pipeline: describePipeline(profile),
        waves: options.waves,
        note: options.note,
      }),
    );

    for (const [name, content] of files) {
      if (typeof content === "string") assertNoSourceLeak(content, name, sources);
    }
    for (const name of existing) await rm(join(out, name));
    const outputs: PairKey["outputs"] = {};
    for (const [name, content] of files) {
      await writeFile(join(out, name), content);
      outputs[name] = { sha256: sha256(content), bytes: Buffer.byteLength(content) };
    }

    const sourceRef = async (path: string) => {
      const info = await stat(path);
      return { path: resolve(path), sizeBytes: info.size, modifiedMs: Math.round(info.mtimeMs) };
    };
    const rowKey = (row: RowPlan) => ({ window: row.window, at: row.at, audio: row.audio, frameTimes: row.frameTimes });
    const key: PairKey = {
      schema: "blind-pair-key.v1",
      piece,
      round,
      seed,
      createdAt: new Date().toISOString(),
      mode: options.mode,
      oursSide,
      referenceSide: oursSide === "A" ? "B" : "A",
      sources: { reference: await sourceRef(options.ref), ours: await sourceRef(options.ours) },
      rows: { reference: refRows.map(rowKey), ours: oursRows.map(rowKey) },
      layout: { frames: options.frames, cols: options.cols, step: options.step, tile, waves: options.waves },
      profile: { ...profile },
      outputs,
    };
    const keyPath = join(keyDir, keyFileName(piece, round));
    await writeFile(keyPath, `${JSON.stringify(key, null, 2)}\n`, "utf8");
    return {
      outDir: out,
      keyPath,
      files: [...files.keys()],
      width: geometry.width,
      height: geometry.height,
      rows: refRows.length,
      framesPerRow: options.frames,
      wavesSize,
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

function describePipeline(profile: PairProfile): string {
  return `${profile.width}x${profile.height}, ${profile.fpsValue} fps, about ${profile.videoKbps} kbps video and ${profile.audioKbps} kbps audio`;
}
