import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { CaptionPage } from "../catalog/props.js";
import { parseRenderJob, type RenderJob } from "../core/job.js";
import { framesToMs } from "../core/timeline-map.js";
import { scratchPath } from "../media/paths.js";
import { loadPreset } from "../preset/load.js";
import { resolveTokens, type Canvas } from "../preset/resolve.js";
import { COMPOSITION_ID } from "../remotion/props.js";
import { buildLessonInputProps, bundleKit, encodeWavPcm16, kitRoot, stageAssets } from "./bundle.js";

const PRESET_FILE = join(kitRoot, "presets", "ref-agents-course", "style-spec.json");
const CATALOG_CORNER = { topRight: "top-right", bottomRight: "bottom-right", bottomLeft: "bottom-left", topLeft: "top-left" } as const;

/** A placeholder voice: a pitched tone gated into word-like bursts. No speech, no third-party audio. */
function synthNarration(seconds: number, sampleRate: number): Int16Array {
  const samples = new Int16Array(Math.round(seconds * sampleRate));
  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate;
    const word = t % 1.1 < 0.86 ? 1 : 0;
    const syllable = Math.max(0, Math.sin(2 * Math.PI * 3.4 * t)) ** 0.7;
    const gate = word * (0.25 + 0.75 * syllable) * Math.min(1, t * 8) * Math.min(1, (seconds - t) * 8);
    const pitch = 128 + 14 * Math.sin(2 * Math.PI * 0.45 * t);
    let tone = 0;
    for (let h = 1; h <= 5; h++) tone += Math.sin(2 * Math.PI * pitch * h * t) / h;
    samples[i] = Math.round(tone * gate * 0.22 * 32767);
  }
  return samples;
}

function captionPage(spec: { start: number; end: number; lines: string[] }, fps: number): CaptionPage {
  const startFrame = Math.round(spec.start * fps);
  const endFrame = Math.round(spec.end * fps);
  const words = spec.lines.flatMap((line) => line.split(/\s+/).filter((word) => word !== ""));
  const weights = words.map((word) => word.length + 2);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let cursor = startFrame;
  const timed = words.map((text, index) => {
    const wordStart = Math.round(cursor);
    cursor += ((endFrame - startFrame) * (weights[index] ?? 1)) / total;
    return { text, startFrame: wordStart, endFrame: Math.max(wordStart + 1, Math.round(cursor)) };
  });
  return { startFrame, endFrame, lines: spec.lines, words: timed };
}

/**
 * A small self-contained job (generated tone narration, placeholder presenter full then in the preset's bubble corner,
 * fallback cards, a few caption pages) written under scratch so the pipeline can be checked with no other inputs.
 */
export async function buildSampleJob(canvas: Canvas = { width: 1920, height: 1080, fps: 30 }): Promise<{ job: RenderJob; jobDir: string; jobFile: string }> {
  const { fps } = canvas;
  const seconds = (value: number): number => Math.round(value * fps);
  const [d0, d1, d2] = [seconds(5), seconds(6), seconds(5)] as [number, number, number];
  const fade = Math.max(2, seconds(0.4));
  const start1 = d0 - fade;
  const start2 = start1 + d1 - fade;
  const totalFrames = start2 + d2;
  const tokens = resolveTokens(await loadPreset(PRESET_FILE), canvas);
  const corner = CATALOG_CORNER[tokens.pip.defaultCorner];

  const component = (layerId: string, kind: "presenter" | "graphic", componentId: string, props: Record<string, unknown>, durationInFrames: number, zIndex: number) => ({
    layerId,
    kind,
    source: { type: "component", componentId, props },
    startFrame: 0,
    durationInFrames,
    zIndex,
  });
  const bubble = (narrationStart: number) => ({ mode: "placeholder", framing: "bubble", narrationOffsetMs: framesToMs(narrationStart, fps) });

  const timeline = {
    schemaVersion: "scene-timeline.v1",
    timelineId: "sample-timeline",
    lessonId: "sample-lesson",
    format: "long-form",
    fps,
    width: canvas.width,
    height: canvas.height,
    scenes: [
      { sceneId: "scene-intro", durationInFrames: d0, layers: [component("layer-intro-presenter", "presenter", "presenter", { mode: "placeholder", framing: "full", narrationOffsetMs: 0 }, d0, 1)] },
      {
        sceneId: "scene-title",
        durationInFrames: d1,
        transitionIn: { type: "crossfade", durationInFrames: fade },
        layers: [
          component("layer-title-card", "graphic", "title-kinetic", { text: "How **agents** actually work", subtitle: "Placeholder card until the real title component lands", avoidCorner: corner }, d1, 1),
          component("layer-title-presenter", "presenter", "presenter", bubble(start1), d1, 2),
        ],
      },
      {
        sceneId: "scene-cards",
        durationInFrames: d2,
        transitionIn: { type: "slide", durationInFrames: fade },
        layers: [
          component(
            "layer-cards",
            "graphic",
            "cards-row",
            {
              heading: "Three **building** blocks",
              avoidCorner: corner,
              cards: [
                { index: "01", title: "A model", body: "Reads the task and decides" },
                { index: "02", title: "A few tools", body: "Search, code and files" },
                { index: "03", title: "A loop", body: "Act, check, repeat" },
              ],
            },
            d2,
            1,
          ),
          component("layer-cards-presenter", "presenter", "presenter", bubble(start2), d2, 2),
        ],
      },
    ],
  };

  const pages = [
    { start: 0.3, end: 2.3, lines: ["Welcome to the course."] },
    { start: 2.5, end: 5, lines: ["Today we build agents", "that actually finish work."] },
    { start: 5.4, end: 8.4, lines: ["An agent is a model,", "a loop and a few tools."] },
    { start: 8.7, end: 11.5, lines: ["Each step is small", "and easy to check."] },
    { start: 11.8, end: 14.8, lines: ["Start with one building block,", "then add the next."] },
  ];

  const sampleRate = 24000;
  const narration = synthNarration(totalFrames / fps + 0.3, sampleRate);
  const narrationFile = scratchPath("sample", "narration.wav");
  writeFileSync(narrationFile, encodeWavPcm16(narration, sampleRate));
  const jobFile = scratchPath("sample", "job.json");
  const job = parseRenderJob({
    schema: "render-job.v1",
    jobId: "sample",
    presetPath: PRESET_FILE,
    timeline,
    captionPages: pages.map((page) => captionPage(page, fps)),
    audio: { narrationPath: "narration.wav", narrationDurationMs: Math.round((narration.length / sampleRate) * 1000), targetLufs: -16, truePeakDbtp: -1.5, lraMax: 11 },
    presenter: { mode: "placeholder", label: "PLACEHOLDER PRESENTER - not a real person" },
    provenance: { origin: "fixture", assets: [{ role: "narration", path: "narration.wav", source: "generated tone burst (edit-kit still --sample)", licence: "original, no third-party content" }] },
  });
  writeFileSync(jobFile, `${JSON.stringify(job, null, 2)}\n`);
  return { job, jobDir: dirname(jobFile), jobFile };
}

export interface StillOptions {
  job: RenderJob;
  /** Folder the job's relative paths resolve against. */
  jobDir: string;
  frame: number;
  out: string;
  scale?: number;
  captions?: boolean;
}

export interface StillResult {
  out: string;
  frame: number;
  durationInFrames: number;
  width: number;
  height: number;
  bundleCached: boolean;
}

/** Bundles the kit, stages the job's assets and renders one PNG of the Lesson composition. */
export async function renderKitStill(options: StillOptions): Promise<StillResult> {
  const { job, jobDir } = options;
  const { width, height, fps } = job.timeline;
  const tokens = resolveTokens(await loadPreset(resolve(jobDir, job.presetPath)), { width, height, fps });
  const staged = await stageAssets(job, jobDir);
  const bundle = await bundleKit({ publicDir: staged.publicDir });
  const inputProps = buildLessonInputProps({ job, tokens, staged, captions: options.captions ?? true });
  const { renderStill, selectComposition } = await import("@remotion/renderer");
  const composition = await selectComposition({ serveUrl: bundle.serveUrl, id: COMPOSITION_ID, inputProps, logLevel: "error" });
  if (!Number.isInteger(options.frame) || options.frame < 0 || options.frame >= composition.durationInFrames) {
    throw new RangeError(`--frame must be a whole number from 0 to ${composition.durationInFrames - 1}`);
  }
  const out = resolve(options.out);
  mkdirSync(dirname(out), { recursive: true });
  await renderStill({ composition, serveUrl: bundle.serveUrl, output: out, frame: options.frame, inputProps, scale: options.scale ?? 1, imageFormat: "png", overwrite: true, logLevel: "error" });
  return { out, frame: options.frame, durationInFrames: composition.durationInFrames, width: Math.round(width * (options.scale ?? 1)), height: Math.round(height * (options.scale ?? 1)), bundleCached: bundle.cached };
}
