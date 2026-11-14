import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ffmpegPath, run as runBinary } from "../media/binaries.js";
import { REFERENCE_VIDEO_SHA256 } from "../media/paths.js";
import { AudioSession, measureLoudness, measureMusic, measureSpeech } from "./audio.js";
import { writeContactSheet, type SheetTile } from "./contact-sheet.js";
import { CACHE_VERSION, cacheDirFor, decodePass, FrameCache } from "./decode.js";
import { FEATURE_COUNT, FI } from "./features.js";
import { probeFile, sha256File } from "./probe.js";
import { clean, MeasurementsV1, type MeasurementsV1Doc } from "./schema.js";
import { round } from "./stats.js";
import { analyzeStructure, shotIndexAt, summarizeStructure, type Structure } from "./video.js";
import { buildMoments, measureBubble, measureCaptions, measureLayout, measureMotion, measurePalette, pickEven, sampleInfos } from "./visual.js";

export const SECTION_NAMES = ["probe", "shots", "transitions", "classes", "bubble", "loudness", "speech", "music", "palette", "layout", "motion", "captions"] as const;
export type SectionName = (typeof SECTION_NAMES)[number];
const VIDEO_SECTIONS = new Set<SectionName>(["shots", "transitions", "classes", "bubble", "palette", "layout", "motion", "captions"]);

export interface AnalyzeOptions {
  file: string;
  outDir: string;
  only?: string[];
  /** Window of the source to analyse (absolute seconds); every measurement runs on the window only. */
  startS?: number;
  endS?: number;
  cacheRoot?: string;
  aggregatePath?: string;
  markdownPath?: string;
  momentsPath?: string;
  calibrationPath?: string;
  reviewDir?: string;
  reviewStartS?: number;
  log?: (message: string) => void;
}

export interface AnalyzeResult {
  measurements: MeasurementsV1Doc;
  files: string[];
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(clean(value), null, 2)}\n`);
}

const STRUCTURE_LIMITS = [
  "Boundaries are single-frame spikes, fast change runs and slow colour drifts accepted when the scene signature (base class + presenter-bubble corner) changes or the whole frame is replaced; screen-recording content jumps without a bubble/pose jump are counted as in-scene changes, so cut counts on screen demos are a judgement call.",
  "Shots shorter than about 3 frames merge; transitions shorter than the 9-frame signature windows next to another boundary can be mis-assigned.",
  "Class = presenter-full-frame (warm presenter in 3+ corners), screen-with-presenter-bubble (warm bubble in exactly one corner, light or dark base), light-graphic / dark-screen (no bubble, base by mean luma >= 150 / <= 100) and other (mid luma, no bubble).",
];

async function writeReview(cache: FrameCache, s: Structure, dir: string, startS: number): Promise<string[]> {
  mkdirSync(dir, { recursive: true });
  const w = cache.meta.thumbW;
  const h = cache.meta.thumbH;
  const picked = [
    ...pickEven(s.boundaries.filter((b) => b.type === "cut" && b.tier === "scene"), 16),
    ...pickEven(s.boundaries.filter((b) => b.tier === "jump"), 14),
    ...pickEven(s.boundaries.filter((b) => b.type !== "cut"), 20),
  ];
  const tiles: SheetTile[] = [];
  const entries = picked.map((b, i) => {
    const a = Math.max(0, b.type === "cut" ? b.startFrame - 1 : b.startFrame - 1);
    const z = Math.min(cache.frames - 1, b.type === "cut" ? b.startFrame : b.endFrame + 1);
    tiles.push({ rgb: cache.thumb(a), width: w, height: h, label: `${i + 1} ${b.type === "cut" ? (b.tier === "jump" ? "J" : "C") : "T"}` });
    tiles.push({ rgb: cache.thumb(z), width: w, height: h });
    return { k: i + 1, timeS: round(cache.timeOf(b.frame), 2), type: b.type, variant: b.variant, tier: b.tier };
  });
  const files: string[] = [];
  if (tiles.length > 0) {
    await writeContactSheet(join(dir, "precision.jpg"), tiles, { columns: 10, quality: 4 });
    writeJson(join(dir, "precision.json"), entries);
    files.push(join(dir, "precision.jpg"), join(dir, "precision.json"));
  }
  const recallTiles: SheetTile[] = [];
  const hits: number[] = [];
  for (let i = 0; i < 120; i++) {
    const t = startS + i;
    if (t >= cache.meta.endS) break;
    const f = cache.frameOfTime(t);
    const hit = s.boundaries.some((b) => b.frame >= f && b.frame < f + Math.round(cache.fps));
    if (hit) hits.push(i);
    recallTiles.push({ rgb: cache.thumb(f), width: w, height: h, label: String(i), ...(hit ? { border: [255, 60, 60] as const } : {}) });
  }
  if (recallTiles.length > 0) {
    await writeContactSheet(join(dir, "recall.jpg"), recallTiles, { columns: 10, quality: 4 });
    writeJson(join(dir, "recall.json"), { startS, tileSpacingS: 1, tilesWithDetectedBoundary: hits });
    files.push(join(dir, "recall.jpg"), join(dir, "recall.json"));
  }
  return files;
}

export async function analyzeVideo(opts: AnalyzeOptions): Promise<AnalyzeResult> {
  const log = opts.log ?? ((): void => undefined);
  const probe = await probeFile(opts.file);
  const startS = Math.min(Math.max(opts.startS ?? 0, 0), Math.max(0, probe.durationS - 0.2));
  const endS = Math.min(Math.max(opts.endS ?? probe.durationS, startS + 0.2), probe.durationS);
  const windowS = endS - startS;
  const unknown = (opts.only ?? []).filter((n) => !(SECTION_NAMES as readonly string[]).includes(n));
  if (unknown.length > 0) throw new Error(`unknown measurement(s): ${unknown.join(", ")}. Available: ${SECTION_NAMES.join(", ")}`);
  const wanted = new Set<SectionName>(opts.only !== undefined && opts.only.length > 0 ? (opts.only as SectionName[]) : SECTION_NAMES);
  const fps = probe.video.fps;
  const sha256 = await sha256File(opts.file);
  const isReference = sha256 === REFERENCE_VIDEO_SHA256;
  mkdirSync(opts.outDir, { recursive: true });
  const files: string[] = [];

  const needVideo = [...wanted].some((n) => VIDEO_SECTIONS.has(n)) || opts.momentsPath !== undefined || opts.reviewDir !== undefined;
  const decodeOptions = { file: opts.file, probe, window: { startS, endS }, ...(opts.cacheRoot !== undefined ? { cacheRoot: opts.cacheRoot } : {}) };
  let cache: FrameCache | null = null;
  let structure: Structure | null = null;
  if (needVideo) {
    log("decoding (single pass)");
    const dec = await decodePass({ ...decodeOptions, onProgress: (n) => log(`decoded ${n} frames`) });
    cache = new FrameCache(dec.dir, dec.meta);
    log("analysing shot structure");
    structure = analyzeStructure(cache);
  }
  const cacheDir = cache?.dir ?? cacheDirFor(decodeOptions);
  const infos = cache !== null && structure !== null ? sampleInfos(cache, structure) : [];
  const summary = cache !== null && structure !== null ? (summarizeStructure(structure, fps, startS, windowS) as Record<string, Record<string, unknown>>) : null;

  const sections: Record<string, unknown> = {};
  const add = async (name: SectionName, fn: () => unknown): Promise<void> => {
    if (!wanted.has(name)) return;
    log(`measuring ${name}`);
    try {
      sections[name] = { status: "ok", ...((await fn()) as Record<string, unknown>) };
    } catch (error) {
      sections[name] = { status: "failed", reason: error instanceof Error ? error.message : String(error) };
    }
  };
  const need = <T>(value: T | null, what: string): T => {
    if (value === null) throw new Error(`${what} is not available`);
    return value;
  };

  await add("probe", () => ({ method: "ffprobe stream/format facts", confidence: "high", limits: ["Frame rate is the container's average rate; variable-frame-rate sources are analysed as constant frame rate."], facts: { ...probe, sha256 } }));
  let calibration: unknown = null;
  if (opts.calibrationPath !== undefined && existsSync(opts.calibrationPath)) calibration = JSON.parse(readFileSync(opts.calibrationPath, "utf8"));
  await add("shots", () => ({
    method: "per-frame luma correlation, colour-histogram and changed-pixel series on 160x90 frames from one decode pass; event candidates + scene-signature test (see limits)",
    confidence: "medium",
    limits: STRUCTURE_LIMITS,
    ...need(summary, "video structure")["shots"],
    calibration,
  }));
  await add("transitions", () => ({
    method: "multi-frame events are classified from the frames between their end frames: burn (orange light-leak gradient), dip (through black/white), crossfade (frames collinear with both ends, residual (|f-A|+|f-B|)/|A-B| <= 1.12), slide/wipe (column-wise split between A and B), blur dissolve (edge density collapse), zoom (scaled copy of an end frame), else other; single- or two-frame events are cuts",
    confidence: "low",
    limits: ["Transition type rules were developed on a dozen hand-viewed examples (burn, dip, slide, blur) and are not independently validated; shares of the rarer types are indicative only.", "Durations are the span of high-change frames at 25 fps, not the designed transition length.", ...STRUCTURE_LIMITS.slice(1, 2)],
    ...need(summary, "video structure")["transitions"],
  }));
  await add("classes", () => ({
    method: "per shot, majority of per-frame labels (excluding up to 8 frames at each edge): presenter = warm pixels in >= 3 corner boxes; bubble = warm pixel share >= 30 % in exactly one corner box (24 % x 46 % of the frame); base from mean luma",
    confidence: "medium",
    limits: STRUCTURE_LIMITS.slice(2),
    ...need(summary, "video structure")["classes"],
  }));
  const c = cache;
  const s = structure;
  await add("bubble", () => ({ ...measureBubble(need(c, "frames"), infos), cornerTimeShare: need(summary, "video structure")["classes"]?.["bubbleCornerShare"], baseTimeShare: need(summary, "video structure")["classes"]?.["bubbleBaseShare"] }));
  const audio = probe.audio === null ? null : new AudioSession(opts.file, startS, windowS, cacheDir);
  const classAt = s !== null ? (t: number): string | null => s.shots[shotIndexAt(s.shots, Math.min(s.shots[s.shots.length - 1]!.endFrame - 1, Math.max(0, Math.round((t - startS) * fps))))]!.cls : null;
  await add("loudness", async () => measureLoudness(await need(audio, "audio stream").loud(), startS, classAt));
  await add("speech", async () => measureSpeech(await need(audio, "audio stream").loud(), await need(audio, "audio stream").feats(), fps, windowS));
  await add("music", async () => measureMusic(await need(audio, "audio stream").loud(), await need(audio, "audio stream").feats()));
  await add("palette", () => measurePalette(need(c, "frames"), infos));
  let layoutSamples: ReturnType<typeof measureLayout>["samples"] = [];
  const layoutRun = (): ReturnType<typeof measureLayout> => measureLayout(need(c, "frames"), infos);
  await add("layout", () => {
    const r = layoutRun();
    layoutSamples = r.samples;
    return r.section;
  });
  await add("motion", () => measureMotion(need(c, "frames"), need(s, "video structure")));
  await add("captions", () => measureCaptions(need(c, "frames"), infos));

  const doc = {
    schema: "measurements.v1" as const,
    tool: { name: "studio edit-kit analyze", ffmpeg: (await runBinary(ffmpegPath, ["-version"])).stdout.toString("utf8").split(/\r?\n/)[0] ?? "ffmpeg", cacheVersion: CACHE_VERSION },
    source: { fileName: probe.fileName, sha256, sizeBytes: probe.sizeBytes, width: probe.video.width, height: probe.video.height, fps, durationS: round(probe.durationS, 3), isReference },
    window: { startS: round(startS, 3), endS: round(endS, 3), durationS: round(windowS, 3), frames: c === null ? null : c.frames, fps },
    requested: [...wanted],
    measurements: sections,
  };
  const measurements = MeasurementsV1.parse(clean(doc));

  writeJson(join(opts.outDir, "measurements.json"), measurements);
  files.push(join(opts.outDir, "measurements.json"));
  for (const [name, value] of Object.entries(sections)) {
    writeJson(join(opts.outDir, `${name}.json`), value);
    files.push(join(opts.outDir, `${name}.json`));
  }
  if (c !== null && s !== null) {
    const shotRows = s.shots.map((x) => ({ index: x.index, startS: round(c.timeOf(x.startFrame), 3), endS: round(c.timeOf(x.endFrame), 3), lengthFrames: x.endFrame - x.startFrame, lengthMs: round(((x.endFrame - x.startFrame) * 1000) / fps, 1), class: x.cls, base: x.base, bubbleCorner: x.corner }));
    const boundaryRows = s.boundaries.map((b) => ({ timeS: round(c.timeOf(b.frame), 3), frame: b.frame, type: b.type, variant: b.variant, tier: b.tier, lengthFrames: b.lengthFrames, lengthMs: round((b.lengthFrames * 1000) / fps, 1), confidence: b.confidence }));
    const inSceneRows = s.inScene.map((e) => ({ timeS: round(c.timeOf(e.frame), 3), class: e.cls, kind: e.kind, lengthFrames: e.endFrame - e.frame + 1 }));
    writeJson(join(opts.outDir, "shots-timeline.json"), { fps, startS, shots: shotRows, boundaries: boundaryRows, inScene: inSceneRows });
    files.push(join(opts.outDir, "shots-timeline.json"));
    const feat = c.featureTable();
    const lines = ["frame,timeS,class,y,mad,chg,hist,ncc"];
    for (let f = 0; f < c.frames; f++) {
      const o = f * FEATURE_COUNT;
      lines.push(`${f},${c.timeOf(f).toFixed(3)},${s.shots[shotIndexAt(s.shots, f)]!.cls},${feat[o + FI.y]!.toFixed(1)},${feat[o + FI.mad]!.toFixed(3)},${feat[o + FI.chg]!.toFixed(4)},${feat[o + FI.hist]!.toFixed(4)},${feat[o + FI.ncc]!.toFixed(3)}`);
    }
    writeFileSync(join(opts.outDir, "frames-series.csv"), `${lines.join("\n")}\n`);
    files.push(join(opts.outDir, "frames-series.csv"));
    if (opts.momentsPath !== undefined) {
      if (layoutSamples.length === 0) layoutSamples = layoutRun().samples;
      writeJson(opts.momentsPath, buildMoments(c, s, layoutSamples));
      files.push(opts.momentsPath);
    }
    if (opts.reviewDir !== undefined) files.push(...(await writeReview(c, s, opts.reviewDir, opts.reviewStartS ?? startS + 0.2 * windowS)));
  }
  const report = renderReport(measurements);
  writeFileSync(join(opts.outDir, "report.md"), report);
  files.push(join(opts.outDir, "report.md"));
  if (opts.markdownPath !== undefined) {
    mkdirSync(dirname(opts.markdownPath), { recursive: true });
    writeFileSync(opts.markdownPath, report);
    files.push(opts.markdownPath);
  }
  if (opts.aggregatePath !== undefined) {
    writeJson(opts.aggregatePath, measurements);
    files.push(opts.aggregatePath);
  }
  return { measurements, files };
}

// ---------------------------------------------------------------- report

type Rec = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const f = (v: unknown, d = 2): string => (typeof v === "number" ? String(Math.round(v * 10 ** d) / 10 ** d) : v === null || v === undefined ? "n/a" : String(v));
const table = (headers: string[], rows: unknown[][]): string => [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map((x) => f(x)).join(" | ")} |`)].join("\n");
const durRow = (label: string, d: Rec | undefined): unknown[] => [label, d?.frames?.n, d?.frames?.median, d?.frames?.p10, d?.frames?.p90, d?.ms?.median, d?.ms?.p10, d?.ms?.p90];
const DUR_HEAD = ["Quantity", "n", "median fr", "p10 fr", "p90 fr", "median ms", "p10 ms", "p90 ms"];
const limitsOf = (m: Rec | undefined): string => (m?.limits as string[] | undefined)?.map((l) => `- ${l}`).join("\n") ?? "";
const head = (m: Rec | undefined): string => (m === undefined ? "_not requested_" : m.status !== "ok" ? `_${m.status}: ${m.reason}_` : `**Method.** ${m.method}\n\n**Confidence.** ${m.confidence}`);

export function renderReport(doc: MeasurementsV1Doc): string {
  const m = doc.measurements as Rec;
  const out: string[] = [];
  out.push(`# Reference measurements${doc.source.isReference ? " - AI-course reference video" : ""}`);
  out.push(`Generated by \`npm run kit -- analyze\` (schema \`${doc.schema}\`). Source: \`${doc.source.fileName}\` (${doc.source.width}x${doc.source.height}, ${f(doc.source.fps)} fps, ${f(doc.source.durationS, 1)} s, SHA-256 \`${doc.source.sha256}\`). Window analysed: ${f(doc.window.startS, 1)}-${f(doc.window.endS, 1)} s (${doc.window.frames ?? "?"} frames). All durations are given in frames at the source fps and in milliseconds. Only parameters are recorded: no footage, frames, transcript, on-screen text or music from the source is stored in the repository.`);
  const p = m["probe"] as Rec | undefined;
  if (p?.status === "ok") out.push(`## 1. Source facts\n\n${table(["Field", "Value"], [["Container", p["facts"].container], ["Video", `${p["facts"].video.codec} ${p["facts"].video.profile ?? ""} ${p["facts"].video.width}x${p["facts"].video.height} ${p["facts"].video.pixFmt}`], ["Frame rate", p["facts"].video.fpsRational], ["Video bitrate kbps", p["facts"].video.bitrateKbps], ["Colour", `${p["facts"].video.colorSpace} / ${p["facts"].video.colorRange}`], ["Audio", p["facts"].audio === null ? "none" : `${p["facts"].audio.codec} ${p["facts"].audio.profile ?? ""} ${p["facts"].audio.sampleRate} Hz ${p["facts"].audio.channels} ch ${p["facts"].audio.bitrateKbps} kbps`], ["Duration s", p["facts"].durationS], ["Size bytes", p["facts"].sizeBytes]])}`);
  const shots = m["shots"] as Rec | undefined;
  out.push(`## 2. Shots, pacing and in-scene change\n\n${head(shots)}`);
  if (shots?.status === "ok") {
    const l = shots.length;
    out.push(table(["Shot length", "n", "mean", "median", "p10", "p25", "p75", "p90", "max"], [["frames", l.frames.n, l.frames.mean, l.frames.median, l.frames.p10, l.frames.p25, l.frames.p75, l.frames.p90, l.frames.max], ["ms", l.ms.n, l.ms.mean, l.ms.median, l.ms.p10, l.ms.p25, l.ms.p75, l.ms.p90, l.ms.max]]));
    const pm = shots.cutsPerMinute.perMinute as number[];
    const sorted = [...pm].sort((a, b) => a - b);
    out.push(table(["Counts", "Value"], [["Shots", shots.count], ["Editorial boundaries", shots.counts.boundaries], ["Hard cuts (scene change)", shots.counts.hardCuts], ["Jump cuts (same scene, presenter/bubble jump)", shots.counts.jumpCuts], ["Multi-frame transitions", shots.counts.multiFrameTransitions], ["In-scene change events (animation entrances, UI changes; not boundaries)", JSON.stringify(shots.counts.inSceneEvents)], ["Boundaries per minute (overall)", shots.cutsPerMinute.overall], ["Hard cuts per minute", shots.cutsPerMinute.hardCuts], ["Per-minute series min / median / max", `${sorted[0]} / ${sorted[Math.floor(sorted.length / 2)]} / ${sorted[sorted.length - 1]}`]]));
    out.push(`Conservative pacing (scene-signature boundaries only, no same-scene jump cuts): ${JSON.stringify(shots.sceneOnly)}.\n\nIn-scene events by class: ${JSON.stringify(shots.counts.inSceneByClass)}. The full per-minute series is in \`measurements.json\`.\n\n**Limits**\n${limitsOf(shots)}`);
    if (shots.calibration) out.push(`### Detector calibration (hand check)\n\n\`\`\`json\n${JSON.stringify(shots.calibration, null, 2)}\n\`\`\``);
  }
  const tr = m["transitions"] as Rec | undefined;
  out.push(`## 3. Transition mix\n\n${head(tr)}`);
  if (tr?.status === "ok") {
    out.push(table(["Type", "count", "share", ...DUR_HEAD.slice(1)], Object.entries(tr.byType as Rec).map(([k, v]) => [k, v.count, v.share, ...durRow("", v.length).slice(1)])));
    out.push(`Variants: ${JSON.stringify(tr.variants)}\n\n**Limits**\n${limitsOf(tr)}`);
  }
  const cl = m["classes"] as Rec | undefined;
  out.push(`## 4. Shot classes\n\n${head(cl)}`);
  if (cl?.status === "ok") {
    out.push(table(["Class", "shots", "shot share", "time s", "time share", "median length fr", "median length ms"], Object.entries(cl.perClass as Rec).map(([k, v]) => [k, v.shots, v.shotShare, v.timeS, v.timeShare, v.length.frames.median, v.length.ms.median])));
    out.push(`Bubble corner share of bubble time: ${JSON.stringify(cl.bubbleCornerShare)}; base under the bubble: ${JSON.stringify(cl.bubbleBaseShare)}.\n\n**Limits**\n${limitsOf(cl)}`);
  }
  const bu = m["bubble"] as Rec | undefined;
  out.push(`## 5. Presenter bubble geometry\n\n${head(bu)}`);
  if (bu?.status === "ok") out.push(table(["Quantity", "median", "p10", "p90"], [["width % of frame", bu.widthPct?.median, bu.widthPct?.p10, bu.widthPct?.p90], ["height % of frame", bu.heightPct?.median, bu.heightPct?.p10, bu.heightPct?.p90], ["horizontal edge margin %", bu.edgeMarginHorizontalPct?.median, bu.edgeMarginHorizontalPct?.p10, bu.edgeMarginHorizontalPct?.p90], ["vertical edge margin %", bu.edgeMarginVerticalPct?.median, bu.edgeMarginVerticalPct?.p10, bu.edgeMarginVerticalPct?.p90]]) + `\n\nSamples ${bu.samples}; corners ${JSON.stringify(bu.cornerSamples)}; border colour ${bu.borderColour?.hex ?? "n/a"} (${bu.borderColour?.note}); border width about ${bu.borderWidthPxAt640} px at 640 wide; corner radius about ${bu.cornerRadius?.valuePctOfFrameWidth} % of the width (${bu.cornerRadius?.method}, ${bu.cornerRadius?.confidence}); aspect (height/width) ${bu.aspectHeightOverWidthPixels}.\n\n**Limits**\n${limitsOf(bu)}`);
  const lo = m["loudness"] as Rec | undefined;
  out.push(`## 6. Loudness\n\n${head(lo)}`);
  if (lo?.status === "ok") {
    const v = (lo.shortTermPer10s.valuesLufs as (number | null)[]).filter((x): x is number => x !== null).sort((a, b) => a - b);
    out.push(table(["Quantity", "Value"], [["Integrated LUFS", lo.integratedLufs], ["Loudness range LU", lo.lra], ["True peak dBFS", lo.truePeakDbfs], ["Max momentary LUFS", lo.maxMomentaryLufs], ["Max short-term LUFS", lo.maxShortTermLufs], ["Short-term per 10 s: min / median / max", `${v[0]} / ${v[Math.floor(v.length / 2)]} / ${v[v.length - 1]}`]]));
    out.push(table(["Class", "seconds", "integrated LUFS", "momentary median LUFS"], Object.entries(lo.perClass as Rec).map(([k, x]) => [k, x.seconds, x.integratedLufs, x.momentaryMedianLufs])) + `\n\n**Limits**\n${limitsOf(lo)}`);
  }
  const sp = m["speech"] as Rec | undefined;
  out.push(`## 7. Speech, pauses and speaking rate\n\n${head(sp)}`);
  if (sp?.status === "ok") {
    out.push(table(["Threshold", "pauses", "silent s", "speech ratio", "pauses/min", ...DUR_HEAD.slice(1)], Object.entries(sp.thresholds as Rec).map(([k, v]) => [k, v.pauses, v.silentSeconds, v.speechRatio, v.pausesPerMinute, ...durRow("", v.pauseLength).slice(1)])));
    out.push(table(["Quantity", "Value"], [["Noise floor in pauses, median / p10 / p90 dBFS", sp.noiseFloorInPausesDbfs === null ? "n/a" : `${sp.noiseFloorInPausesDbfs.medianDb} / ${sp.noiseFloorInPausesDbfs.p10Db} / ${sp.noiseFloorInPausesDbfs.p90Db}`], ["Speech level median / p90 dBFS (RMS 20 ms)", `${sp.speechLevelDbfs.medianDb} / ${sp.speechLevelDbfs.p90Db}`], ["Energy-VAD speech ratio", sp.energyVad.speechRatio], ["Speaking rate (words/min, proxy)", `${sp.speakingRate.wordsPerMinute.value} (${sp.speakingRate.wordsPerMinute.low}-${sp.speakingRate.wordsPerMinute.high})`]]));
    out.push(table(["Window start s", "seconds", "syllables/s", "articulation syllables/s", "words/min"], (sp.speakingRate.windows as Rec[]).map((w) => [w.startS, w.seconds, w.syllablesPerSecond, w.articulationSyllablesPerSecond, w.wordsPerMinute])) + `\n\nSpeaking-rate method: ${sp.speakingRate.method}. ${(sp.speakingRate.limits as string[]).join(" ")}\n\n**Limits**\n${limitsOf(sp)}`);
  }
  const mu = m["music"] as Rec | undefined;
  out.push(`## 8. Background music\n\n${head(mu)}`);
  if (mu?.status === "ok") out.push(table(["Evidence", "Value"], [["Verdict", mu.verdict], ["Pause floor dBFS", mu.pauseFloorDbfs], ["Spectral flatness in pauses / in speech", `${mu.pauseSpectralFlatness} / ${mu.speechSpectralFlatness}`], ["Side/mid dB in pauses / in speech", `${mu.pauseSideMidDb} / ${mu.speechSideMidDb}`], ["Tempo BPM / autocorr peak / confidence", `${mu.tempo.bpm} / ${mu.tempo.autocorrPeak} / ${mu.tempo.confidence}`], ["First / last 20 s quietest decile dBFS", `${mu.introQuietDecileDbfs} / ${mu.outroQuietDecileDbfs}`], ["Bed level offset to speech dB", mu.bedLevelOffsetToSpeechDb]]) + `\n\n**Limits**\n${limitsOf(mu)}`);
  const pa = m["palette"] as Rec | undefined;
  out.push(`## 9. Palette\n\n${head(pa)}`);
  if (pa?.status === "ok") {
    out.push(`Frames used: ${pa.framesUsed}.`);
    for (const [k, v] of Object.entries(pa.perClass as Rec)) out.push(`### ${k}\n\nFrames ${v.frames}; colour error (2 sigma of the background cluster) about +-${v.colourErrorRgb} RGB levels; roles ${JSON.stringify(v.roles)}${v.grade ? `; grade ${JSON.stringify(v.grade)}` : ""}\n\n${table(["hex", "share", "luma", "chroma"], (v.clusters as Rec[]).map((c) => [c.hex, c.share, c.luma, c.chroma]))}`);
    out.push(`**Limits**\n${limitsOf(pa)}`);
  }
  const la = m["layout"] as Rec | undefined;
  out.push(`## 10. Layout and typography (light scenes)\n\n${head(la)}`);
  if (la?.status === "ok") {
    const rows: unknown[][] = [];
    for (const [k, v] of Object.entries(la.perClass as Rec)) {
      const med = (x: Rec | undefined): unknown => x?.median;
      rows.push([k, v.samples, v.headlineDetected, med(v.headlineTopPct), med(v.headlineHeightPct), med(v.headlineCentreYPct), med(v.leftMarginPct), med(v.rightMarginPct), JSON.stringify(v.headlineLines ?? {}), v.accentWordShare?.pooled, v.headlineStrokeToHeight?.weightClass, JSON.stringify(v.safeMarginEstimatePct ?? {})]);
    }
    out.push(table(["Class", "samples", "headline found", "top % (median)", "height % (median)", "centre y %", "left margin %", "right margin %", "line counts", "accent-word share", "weight class", "safe margin p10 %"], rows));
    out.push(`Typeface: ${JSON.stringify(la.typeface)}\n\nCards: ${JSON.stringify(la.cards)}\n\n**Limits**\n${limitsOf(la)}`);
  }
  const mo = m["motion"] as Rec | undefined;
  out.push(`## 11. Motion\n\n${head(mo)}`);
  if (mo?.status === "ok") {
    for (const [k, v] of Object.entries(mo.perClass as Rec)) out.push(`### ${k}\n\nShots ${v.shots}, active-frame share ${v.activeFrameShare}, bursts per shot median ${v.burstsPerShot.median}, mean |frame difference| median ${v.frameDifferenceMeanAbsLuma.median} (p90 ${v.frameDifferenceMeanAbsLuma.p90}).\n\n${table(DUR_HEAD, [durRow("entrance burst", v.entranceBurst), durRow("stagger (start to start)", v.staggerStartToStart), durRow("hold before shot end", v.holdBeforeShotEnd), durRow("gap between bursts", v.gapBetweenBursts)])}`);
    out.push(`Easing: ${JSON.stringify(mo.easing)}\n\n**Limits**\n${limitsOf(mo)}`);
  }
  const ca = m["captions"] as Rec | undefined;
  out.push(`## 12. Burned-in captions\n\n${head(ca)}`);
  if (ca?.status === "ok") out.push(table(["Quantity", "Value"], [["Verdict", ca.verdict], ["Samples checked", ca.samples], ["Flagged samples", ca.flaggedSamples], ["Flagged share", ca.flaggedShare], ["Flagged share by class", JSON.stringify(ca.flaggedShareByClass)]]) + `\n\n**Limits**\n${limitsOf(ca)}`);
  out.push(`## What could not be measured\n\n- Exact typefaces, weights and kerning (360p; only a family class is stated) and card corner radius / shadow parameters (soft, anti-aliased edges).\n- The presenter-bubble corner radius is a visual estimate, not a measurement.\n- Easing curve family (spring vs ease): not attempted, 25 fps at compression cannot separate them.\n- A quiet music bed under speech cannot be excluded from 48 kbps HE-AAC audio; the verdict relies on gaps and the first/last 20 s.\n- Speaking rate comes from a syllable-nuclei proxy (+-25 %); speech recognition was not run.\n- Transition type rules and in-scene/boundary decisions are calibrated on hand-viewed samples only (see the calibration block); recall was checked on a limited window, not on 10 minutes.\n- Content-type exemplars (title, card, diagram) in the moments file are heuristic and unverified; stat/dashboard scenes have no validated detector.`);
  return `${out.join("\n\n")}\n`;
}
