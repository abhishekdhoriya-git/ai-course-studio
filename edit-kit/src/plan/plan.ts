import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { SceneTimelineSchema } from "../../../src/contracts/scene.js";
import type { StyleSpecV2 } from "../../../src/contracts/style-v2.js";
import { parseComponentProps } from "../catalog/props.js";
import { buildGainEnvelope, DEFAULT_TAIL_MS, duckSpecFromTokens, finalMixTargets, timelineFrames } from "../core/audio.js";
import { buildCaptionCues, cuesToPages, type CaptionCue, type CaptionException } from "../core/captions.js";
import { parseRenderJob, type RenderJob } from "../core/job.js";
import { hashSeed, mulberry32, weightedIndex } from "../core/rng.js";
import { toSrt, toVtt } from "../core/srt.js";
import { framesToMs, mapTimeline } from "../core/timeline-map.js";
import { DEFAULT_CANVAS, loadEditInput, type BeatRole, type EditInput } from "../inputs/edit-input.js";
import { parseCaptionWords, type CaptionWords } from "../inputs/words-schema.js";
import { loadPreset } from "../preset/load.js";
import { PIP_CORNERS, resolveTokens, type PipCorner } from "../preset/resolve.js";

/**
 * The deterministic edit planner: beats + word timings + preset + canvas -> RenderJob. No LLM, no network, no clocks.
 * Everything that looks like a number is read from the preset (pacing.conservative, sceneMix, transitions, pip, captions,
 * audio); the only randomness is a mulberry32 stream seeded from inputId + styleId (+ optional seed note).
 *
 * Time model: narration time == timeline time (the narration starts at frame 0). Between two scenes there is a planned cut
 * time c in a word gap. A hard cut switches at c; a transition of T frames is centred on c, so scene i+1 starts at
 * c - floor(T/2) and, with TransitionSeries semantics (start_i = start_{i-1} + D_{i-1} - T_i), the scene lengths are
 * D_i = (c_{i+1} + ceil(T_{i+1} / 2)) - (c_i - floor(T_i / 2)). The timeline ends DEFAULT_TAIL_MS after the narration.
 */
export class PlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanError";
  }
}

export const MIN_SCENE_MS = 1200;
export const CAPTION_SRT = "captions.srt";
export const CAPTION_VTT = "captions.vtt";
const LOWER_THIRD_DELAY_MS = 500;
const LOWER_THIRD_HOLD_MS = 4500;
const PLACEHOLDER_LABEL = "Placeholder presenter - not a real person";

type Beat = EditInput["beats"][number];
type Template = "presenter" | "title-kinetic" | "statement-lines" | "cards-row" | "node-diagram" | "nested-rings";
type GraphicTemplate = Exclude<Template, "presenter" | "nested-rings">;
type TimelineCorner = "top-right" | "bottom-right" | "bottom-left" | "top-left";

const CORNER_PROP: Record<PipCorner, TimelineCorner> = { topRight: "top-right", bottomRight: "bottom-right", bottomLeft: "bottom-left", topLeft: "top-left" };
const TEMPLATE_BY_ROLE: Record<BeatRole, Template> = {
  hook: "presenter",
  explain: "presenter",
  "section-title": "title-kinetic",
  outro: "title-kinetic",
  statement: "statement-lines",
  list: "cards-row",
  recap: "cards-row",
  diagram: "node-diagram",
  rings: "nested-rings",
};
/** The rings diagram needs the left and middle of the canvas for itself and its note, so its bubble (when it gets one) sits on the right. */
const RINGS_BUBBLE_CORNERS: readonly PipCorner[] = ["topRight", "bottomRight"];
/** A hold's cut: the next scene starts this long before the next beat's first word, when the gap is at least twice as long. */
const HOLD_CUT_LEAD_MS = 300;
const LICENCE: Record<EditInput["origin"], string> = {
  "illustrative-sample": "illustrative sample generated locally; not for release",
  "owner-provided": "owner-provided; the owner holds the rights",
  fixture: "test fixture generated locally",
  derived: "derived locally from owner-provided media",
};

export interface PlannedScene {
  sceneId: string;
  beatId: string;
  part: number;
  template: Template;
  /** Planned cut: the narration frame where this scene's content begins (midpoint of an incoming transition). */
  cutFrame: number;
  narrationFrames: number;
  narrationStartMs: number;
  narrationEndMs: number;
  startFrame: number;
  durationInFrames: number;
  bubbleCorner?: TimelineCorner;
  transitionIn?: { type: "crossfade" | "slide"; durationInFrames: number };
}

export interface PlanInputs {
  input: EditInput;
  words: CaptionWords;
  preset: StyleSpecV2;
  /** Paths exactly as written into job.json (relative to the job file's folder). */
  presetPath: string;
  narrationPath: string;
  musicPath?: string;
  clipPath?: string;
  /** Mixed into the PRNG seed to ask for a different (but still reproducible) edit. */
  seedNote?: string;
}

export interface PlanResult {
  job: RenderJob;
  cues: CaptionCue[];
  captionExceptions: CaptionException[];
  scenes: PlannedScene[];
  seed: number;
  totalFrames: number;
  warnings: string[];
}

interface Segment {
  beatIndex: number;
  part: number;
  startMs: number;
  endMs: number;
  template: Template;
}

interface Draw {
  bubble: number;
  corner: number;
  transition: number;
}

const describeIssues = (error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }> }): string =>
  error.issues.map((issue) => `${issue.path.map(String).join(".") || "(root)"}: ${issue.message}`).join("; ");

const slug = (beatId: string): string => beatId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "beat";

function need<T>(value: T | undefined, beat: Beat, field: string): T {
  if (value === undefined) throw new PlanError(`beat "${beat.beatId}" (${beat.role}) needs "${field}"`);
  return value;
}

/** Lower-case alphanumeric pieces of a text ("Spam-filter," -> spam, filter): cues match whole words and ignore case and punctuation. */
const cueTokens = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((token) => token !== "");

/**
 * Rings steps with `cue` replaced by `atMs`: the start of the cue's first word relative to the first frame of the scene's layer. Each cue is
 * searched forward from the token after the previous cue's first word; a missing cue (or one out of narration order) is a PlanError.
 */
function ringsSteps(beat: Beat, words: ReadonlyArray<{ text: string; startMs: number }>, layerStartMs: number): Array<Record<string, unknown>> {
  const rings = need(beat.rings, beat, "rings");
  const tokens = words.flatMap((word, index) => cueTokens(word.text).map((token) => ({ token, word: index })));
  let from = 0;
  return rings.steps.map((step, index) => {
    const { cue, ...rest } = step;
    if (cue === undefined) {
      if (index > 0) throw new PlanError(`beat "${beat.beatId}": rings step ${index + 1} has no cue, so it would start at the beat start, before step ${index}; only the first step may omit its cue`);
      return { atMs: 0, ...rest };
    }
    const wanted = cueTokens(cue);
    let found = -1;
    for (let at = from; wanted.length > 0 && found < 0 && at + wanted.length <= tokens.length; at++) {
      if (wanted.every((token, offset) => tokens[at + offset]?.token === token)) found = at;
    }
    if (found < 0) throw new PlanError(`beat "${beat.beatId}": rings step ${index + 1} cue "${cue}" is not in the beat's narration${from > 0 ? " after the previous cue" : ""}`);
    from = found + 1;
    const word = words[(tokens[found] as { word: number }).word] as { startMs: number };
    return { atMs: Math.max(0, Math.round(word.startMs - layerStartMs)), ...rest };
  });
}

function graphicProps(beat: Beat, template: GraphicTemplate, corner: TimelineCorner | undefined): Record<string, unknown> {
  const avoid = corner === undefined ? {} : { avoidCorner: corner };
  const heading = beat.headline === undefined ? {} : { heading: beat.headline };
  switch (template) {
    case "title-kinetic":
      return { text: need(beat.headline, beat, "headline"), ...(beat.subtitle === undefined ? {} : { subtitle: beat.subtitle }), ...avoid };
    case "statement-lines":
      return { ...heading, lines: need(beat.lines, beat, "lines"), ...avoid };
    case "cards-row":
      return { ...heading, ...(beat.role === "recap" ? { pill: "Recap" } : {}), cards: need(beat.cards, beat, "cards"), ...avoid };
    case "node-diagram": {
      const diagram = need(beat.diagram, beat, "diagram");
      return { ...diagram, ...(diagram.heading === undefined ? heading : {}), ...avoid };
    }
  }
}

export function planEdit(inputs: PlanInputs): PlanResult {
  const { input, words, preset } = inputs;
  const canvas = input.canvas ?? DEFAULT_CANVAS;
  const { fps } = canvas;
  const tokens = resolveTokens(preset, canvas);
  const warnings: string[] = [];
  const wordList = words.words;
  const wordAt = (index: number): CaptionWords["words"][number] => wordList[index] as CaptionWords["words"][number];
  const toFrames = (ms: number): number => Math.round((ms * fps) / 1000);

  // Beats <-> words: ids must match in order; a word belongs to the beat that contains its midpoint.
  const ids = input.beats.map((beat) => beat.beatId);
  const wordIds = words.beats.map((beat) => beat.beatId);
  if (ids.length !== wordIds.length || ids.some((id, index) => id !== wordIds[index])) {
    throw new PlanError(`beats in the words file [${wordIds.join(", ")}] must match the edit input beats [${ids.join(", ")}] in order`);
  }
  const lastBeat = words.beats.length - 1;
  const firstWord: number[] = [];
  const lastWord: number[] = [];
  wordList.forEach((word, index) => {
    const middle = (word.startMs + word.endMs) / 2;
    const owner = words.beats.findIndex((beat, beatIndex) => middle >= beat.startMs && (middle < beat.endMs || (beatIndex === lastBeat && middle <= beat.endMs)));
    if (owner < 0) throw new PlanError(`word "${word.text}" at ${word.startMs} ms is not inside any beat of the words file`);
    if (firstWord[owner] === undefined) firstWord[owner] = index;
    lastWord[owner] = index;
  });
  ids.forEach((id, index) => {
    if (firstWord[index] === undefined) throw new PlanError(`beat "${id}" has no words in the words file`);
  });

  const narrationMs = words.durationMs;
  const totalMs = narrationMs + DEFAULT_TAIL_MS;
  const totalFrames = timelineFrames(narrationMs, fps, DEFAULT_TAIL_MS);
  const beatCount = input.beats.length;

  // Cut times: the middle of the word gap between two beats; after a beat with a hold the scene runs through the hold and the next one starts shortly before its first word.
  const beatStart: number[] = [0];
  for (let k = 1; k < beatCount; k++) {
    const gapStart = wordAt(lastWord[k - 1] as number).endMs;
    const gapEnd = wordAt(firstWord[k] as number).startMs;
    const held = ((input.beats[k - 1] as Beat).holdMs ?? 0) > 0 && gapEnd - gapStart >= 2 * HOLD_CUT_LEAD_MS;
    const cut = held ? gapEnd - HOLD_CUT_LEAD_MS : Math.round((gapStart + gapEnd) / 2);
    beatStart[k] = Math.max(cut, (beatStart[k - 1] as number) + 1);
  }

  // Merge beats shorter than the minimum scene into the previous scene (the first one into the next).
  const specs: Array<{ beatIndex: number; startMs: number; endMs: number }> = [];
  input.beats.forEach((beat, k) => {
    const spec = { beatIndex: k, startMs: beatStart[k] as number, endMs: k + 1 < beatCount ? (beatStart[k + 1] as number) : totalMs };
    const previous = specs[specs.length - 1];
    if (previous !== undefined && spec.endMs - spec.startMs < MIN_SCENE_MS) {
      previous.endMs = spec.endMs;
      warnings.push(`beat "${beat.beatId}" is shorter than ${MIN_SCENE_MS} ms and was merged into the previous scene`);
    } else specs.push(spec);
  });
  const head = specs[0];
  const next = specs[1];
  if (head !== undefined && next !== undefined && head.endMs - head.startMs < MIN_SCENE_MS) {
    next.startMs = head.startMs;
    specs.shift();
    warnings.push(`beat "${ids[head.beatIndex]}" is shorter than ${MIN_SCENE_MS} ms and was merged into the next scene`);
  }

  // Cadence from the conservative pacing (the overall rate counts unverified same-scene jump cuts).
  const medianMs = preset.pacing.conservative.shotLengthMs.median;
  const p90Ms = preset.pacing.conservative.shotLengthMs.p90;
  const pauseMs = preset.audio.pauseMedianMs;
  const graphicTargetMs = preset.sceneMix.find((entry) => entry.kind === "explainer-graphic")?.medianShotMs ?? 1.5 * medianMs;
  const splitAboveMs = 2 * medianMs;

  const gapCuts = (from: number, to: number, minGapMs: number): number[] => {
    const cuts: number[] = [];
    for (let index = 0; index + 1 < wordList.length; index++) {
      const gapStart = wordAt(index).endMs;
      const gapEnd = wordAt(index + 1).startMs;
      if (gapEnd - gapStart < minGapMs) continue;
      const middle = Math.round((gapStart + gapEnd) / 2);
      if (middle > from && middle < to) cuts.push(middle);
    }
    return cuts;
  };
  const pick = (candidates: number[], from: number, to: number, target: number): number | undefined => {
    let best: number | undefined;
    for (const middle of candidates) {
      if (middle - from < MIN_SCENE_MS || to - middle < MIN_SCENE_MS) continue;
      if (best === undefined || Math.abs(middle - target) < Math.abs(best - target)) best = middle;
    }
    return best;
  };
  const splitEven = (from: number, to: number): number[] => {
    const parts = Math.ceil((to - from) / p90Ms);
    if (parts <= 1) return [];
    let candidates = gapCuts(from, to, pauseMs);
    if (candidates.length === 0) candidates = gapCuts(from, to, 0);
    const cuts: number[] = [];
    let previous = from;
    for (let part = 1; part < parts; part++) {
      const middle = pick(candidates, previous, to, from + (part * (to - from)) / parts);
      if (middle === undefined) break;
      cuts.push(middle);
      previous = middle;
    }
    return cuts;
  };

  // A long graphic beat becomes a graphic part followed by presenter-full; nothing runs past the conservative p90. A rings beat is never split: the diagram is the scene.
  // A beat with a silent hold is never split either: its graphic (for example a question) stays up through the hold.
  const segments: Segment[] = [];
  for (const spec of specs) {
    const base = TEMPLATE_BY_ROLE[(input.beats[spec.beatIndex] as Beat).role];
    if (base === "nested-rings" || (base !== "presenter" && ((input.beats[spec.beatIndex] as Beat).holdMs ?? 0) > 0)) {
      segments.push({ beatIndex: spec.beatIndex, part: 0, startMs: spec.startMs, endMs: spec.endMs, template: base });
      continue;
    }
    let graphicEnd: number | undefined;
    if (base !== "presenter" && spec.endMs - spec.startMs > splitAboveMs) {
      const target = spec.startMs + graphicTargetMs;
      graphicEnd = pick(gapCuts(spec.startMs, spec.endMs, pauseMs), spec.startMs, spec.endMs, target);
      if (graphicEnd === undefined && spec.endMs - spec.startMs > p90Ms) graphicEnd = pick(gapCuts(spec.startMs, spec.endMs, 0), spec.startMs, spec.endMs, target);
    }
    const inner = graphicEnd === undefined ? splitEven(spec.startMs, spec.endMs) : [graphicEnd, ...splitEven(graphicEnd, spec.endMs)];
    const edges = [spec.startMs, ...inner, spec.endMs];
    for (let part = 0; part + 1 < edges.length; part++) {
      segments.push({ beatIndex: spec.beatIndex, part, startMs: edges[part] as number, endMs: edges[part + 1] as number, template: part === 0 ? base : "presenter" });
    }
  }
  const count = segments.length;
  const cutFrame = (index: number): number => (index <= 0 ? 0 : index >= count ? totalFrames : toFrames((segments[index] as Segment).startMs));
  for (let index = 1; index <= count; index++) {
    if (cutFrame(index) <= cutFrame(index - 1)) throw new PlanError(`scene ${index} would have no frames at ${fps} fps`);
  }
  const narrationFrames = (index: number): number => cutFrame(index + 1) - cutFrame(index);

  // One fixed block of draws per scene, so a plan never depends on which branch an earlier scene took.
  const seed = hashSeed(input.inputId, preset.styleId, ...(inputs.seedNote === undefined ? [] : [inputs.seedNote]));
  const rng = mulberry32(seed);
  const draws: Draw[] = segments.map(() => ({ bubble: rng(), corner: rng(), transition: rng() }));

  // Graphic scenes carry the bubble like the reference's screen-with-bubble shots do among its non-presenter scenes.
  const mixShare = (kind: string): number => preset.sceneMix.find((entry) => entry.kind === kind)?.timeShare ?? 0;
  const bubbleDenominator = mixShare("screen-with-bubble") + mixShare("explainer-graphic") + mixShare("screen-full");
  const bubbleProbability = bubbleDenominator > 0 ? mixShare("screen-with-bubble") / bubbleDenominator : 0;

  // Transitions follow the preset shares; "other" (burn/dip flashes) is never emitted and falls back to a crossfade.
  const weights = tokens.transitions.map((entry) => entry.share);
  const transitionFor = (index: number): { type: "crossfade" | "slide"; durationInFrames: number } | undefined => {
    if (index === 0) return undefined;
    const previous = segments[index - 1] as Segment;
    const current = segments[index] as Segment;
    const picked = tokens.transitions[weightedIndex((draws[index] as Draw).transition, weights)];
    const pickedType = String(picked?.type ?? "cut");
    if (pickedType === "cut" || (previous.template === "presenter" && current.template === "presenter")) return undefined;
    if (previous.template === "nested-rings" && current.template === "nested-rings") return undefined; // the diagram keeps its place
    // A change of tone between two graphic scenes is a crossfade or a cut, never a slide (two different backgrounds would slide past each other); same-tone neighbours keep the preset's pick.
    const toneOf = (segment: Segment): string | undefined => (segment.template === "presenter" ? undefined : ((input.beats[segment.beatIndex] as Beat).tone ?? "light"));
    const toneChange = toneOf(previous) !== undefined && toneOf(current) !== undefined && toneOf(previous) !== toneOf(current);
    const type = pickedType === "slide" && !toneChange ? "slide" : "crossfade";
    const entry = tokens.transitions.find((candidate) => String(candidate.type) === type) ?? picked;
    const frames = Math.min(entry?.frames ?? toFrames(240), Math.floor(Math.min(narrationFrames(index - 1), narrationFrames(index)) / 3));
    return frames >= 1 ? { type, durationInFrames: frames } : undefined;
  };
  const transitions = segments.map((_, index) => transitionFor(index));
  const overlap = (index: number): number => transitions[index]?.durationInFrames ?? 0;
  const startFrames = segments.map((_, index) => (index === 0 ? 0 : cutFrame(index) - Math.floor(overlap(index) / 2)));
  const durations = segments.map((_, index) => (index + 1 < count ? (startFrames[index + 1] as number) + overlap(index + 1) : totalFrames) - (startFrames[index] as number));

  const label = input.presenter.label ?? (input.presenter.mode === "placeholder" ? PLACEHOLDER_LABEL : "Presenter clip");
  const presenterProps = (framing: "full" | "bubble", offsetMs: number, corner?: TimelineCorner): Record<string, unknown> => ({
    mode: input.presenter.mode,
    framing,
    ...(corner === undefined ? {} : { bubbleCorner: corner }),
    narrationOffsetMs: offsetMs,
    label,
  });
  const layer = (layerId: string, kind: "presenter" | "graphic", componentId: string, props: Record<string, unknown>, startFrame: number, durationInFrames: number, zIndex: number) => ({
    layerId,
    kind,
    source: { type: "component" as const, componentId, props },
    startFrame,
    durationInFrames,
    zIndex,
  });

  const lowerThird = input.beats[0]?.lowerThird;
  const planned: PlannedScene[] = [];
  const rawScenes = segments.map((segment, index) => {
    const beat = input.beats[segment.beatIndex] as Beat;
    const sceneId = `s${String(index + 1).padStart(2, "0")}-${slug(beat.beatId)}${segment.part > 0 ? `-p${segment.part + 1}` : ""}`;
    const start = startFrames[index] as number;
    const duration = durations[index] as number;
    const offsetMs = framesToMs(start, fps);
    const layers: unknown[] = [];
    let bubbleCorner: TimelineCorner | undefined;
    if (segment.template === "presenter") {
      layers.push(layer(`${sceneId}-presenter`, "presenter", "presenter", presenterProps("full", offsetMs), 0, duration, 1));
    } else {
      const draw = draws[index] as Draw;
      const rings = segment.template === "nested-rings";
      const previousScene = planned[planned.length - 1];
      if (rings && previousScene?.template === "nested-rings") {
        // Consecutive rings scenes share one layout, so the diagram stays exactly where it was across the cut.
        if (beat.bubble !== "none") bubbleCorner = previousScene.bubbleCorner;
      } else if (beat.bubble !== "none" && draw.bubble < bubbleProbability) {
        const sideShare = RINGS_BUBBLE_CORNERS.reduce((sum, name) => sum + preset.pip.cornerShare[name], 0);
        const corners = rings && sideShare > 0 ? RINGS_BUBBLE_CORNERS : PIP_CORNERS;
        const corner = corners[weightedIndex(draw.corner, corners.map((name) => preset.pip.cornerShare[name]))] as PipCorner;
        bubbleCorner = CORNER_PROP[corner];
      }
      const props = rings
        ? { ...need(beat.rings, beat, "rings"), steps: ringsSteps(beat, wordList.slice(firstWord[segment.beatIndex] as number, (lastWord[segment.beatIndex] as number) + 1), offsetMs), ...(bubbleCorner === undefined ? {} : { avoidCorner: bubbleCorner }) }
        : graphicProps(beat, segment.template as GraphicTemplate, bubbleCorner);
      // The scene look (tone, kicker) rides along in the props of the four graphic components; the planner adds nothing else for it.
      const look = { ...(beat.tone === undefined ? {} : { tone: beat.tone }), ...(beat.kicker === undefined ? {} : { kicker: beat.kicker }) };
      layers.push(layer(`${sceneId}-graphic`, "graphic", segment.template, { ...props, ...look }, 0, duration, 1));
      if (bubbleCorner !== undefined) layers.push(layer(`${sceneId}-presenter`, "presenter", "presenter", presenterProps("bubble", offsetMs, bubbleCorner), 0, duration, 10));
    }
    if (index === 0 && lowerThird !== undefined) {
      const delay = Math.min(toFrames(LOWER_THIRD_DELAY_MS), Math.floor(duration / 4));
      layers.push(layer(`${sceneId}-lower-third`, "graphic", "lower-third", lowerThird, delay, Math.min(toFrames(LOWER_THIRD_HOLD_MS), duration - delay), 20));
    }
    const transition = transitions[index];
    planned.push({
      sceneId,
      beatId: beat.beatId,
      part: segment.part,
      template: segment.template,
      cutFrame: cutFrame(index),
      narrationFrames: narrationFrames(index),
      narrationStartMs: segment.startMs,
      narrationEndMs: segment.endMs,
      startFrame: start,
      durationInFrames: duration,
      ...(bubbleCorner === undefined ? {} : { bubbleCorner }),
      ...(transition === undefined ? {} : { transitionIn: transition }),
    });
    return { sceneId, durationInFrames: duration, layers, ...(transition === undefined ? {} : { transitionIn: transition }) };
  });

  const parsedTimeline = SceneTimelineSchema.safeParse({
    schemaVersion: "scene-timeline.v1",
    timelineId: `${input.inputId}-timeline`,
    lessonId: input.inputId,
    styleId: preset.styleId,
    format: "long-form",
    fps,
    width: canvas.width,
    height: canvas.height,
    scenes: rawScenes,
  });
  if (!parsedTimeline.success) throw new PlanError(`planned timeline is invalid: ${describeIssues(parsedTimeline.error)}`);
  const timeline = parsedTimeline.data;
  for (const scene of timeline.scenes) {
    for (const item of scene.layers) {
      if (item.source.type !== "component") continue;
      const result = parseComponentProps(item.source.componentId, item.source.props);
      if (!result.ok) throw new PlanError(`scene "${scene.sceneId}" layer "${item.layerId}": ${result.message}`);
    }
  }
  const mapped = mapTimeline(timeline);
  if (mapped.totalFrames !== totalFrames) throw new PlanError(`planned timeline is ${mapped.totalFrames} frames, expected ${totalFrames}`);

  const { cues, exceptions } = preset.captions.present
    ? buildCaptionCues(wordList, preset.captions, { cutTimesMs: segments.slice(1).map((segment) => segment.startMs), pauseMs, endLimitMs: totalMs })
    : { cues: [] as CaptionCue[], exceptions: [] as CaptionException[] };
  const captionPages = cuesToPages(cues, fps);

  const duck = duckSpecFromTokens(tokens.audio.music);
  if (input.music !== undefined && duck === undefined) warnings.push("the preset has no music bed; the music track was left out of the job");
  const music =
    input.music !== undefined && duck !== undefined && inputs.musicPath !== undefined
      ? { path: inputs.musicPath, gainEnvelope: buildGainEnvelope({ words: wordList, narrationEndMs: narrationMs, fps, duck }) }
      : undefined;

  const mix = finalMixTargets(tokens);
  const source = `edit input "${input.inputId}"`;
  const assets = [
    { role: "narration", path: inputs.narrationPath, source, licence: LICENCE[input.origin] },
    ...(music === undefined ? [] : [{ role: "music", path: music.path, source, licence: LICENCE[input.origin] }]),
    ...(inputs.clipPath === undefined ? [] : [{ role: "presenter-clip", path: inputs.clipPath, source, licence: LICENCE[input.origin] }]),
  ];
  let job: RenderJob;
  try {
    job = parseRenderJob({
      schema: "render-job.v1",
      jobId: input.inputId,
      presetPath: inputs.presetPath,
      timeline,
      captionPages,
      ...(preset.captions.present ? { captionFiles: { srtPath: CAPTION_SRT, vttPath: CAPTION_VTT } } : {}),
      audio: {
        narrationPath: inputs.narrationPath,
        narrationDurationMs: narrationMs,
        ...(music === undefined ? {} : { music }),
        targetLufs: mix.targetLufs,
        truePeakDbtp: mix.truePeakDbtp,
        lraMax: mix.lraMax,
      },
      presenter: { mode: input.presenter.mode, ...(inputs.clipPath === undefined ? {} : { clipPath: inputs.clipPath }), label },
      provenance: { origin: input.origin, assets },
    });
  } catch (error) {
    throw new PlanError(`planned job is invalid: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { job, cues, captionExceptions: exceptions, scenes: planned, seed, totalFrames, warnings };
}

const rel = (fromDir: string, target: string): string => {
  const path = relative(fromDir, target);
  return isAbsolute(path) ? path : path.split(sep).join("/");
};

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw new PlanError(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const jsonText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/** Reads the edit input, its words file and the preset, plans, and writes job.json, captions.srt/.vtt and plan-report.json into `outDir`. */
export async function planFromFiles(options: { inputPath: string; presetPath: string; outDir: string; seedNote?: string }): Promise<{ result: PlanResult; files: string[] }> {
  const loaded = await loadEditInput(options.inputPath);
  const words = parseCaptionWords(await readJson(loaded.wordsPath));
  const presetFile = resolve(options.presetPath);
  const preset = await loadPreset(presetFile);
  const outDir = resolve(options.outDir);
  const result = planEdit({
    input: loaded.input,
    words,
    preset,
    presetPath: rel(outDir, presetFile),
    narrationPath: rel(outDir, loaded.wavPath),
    ...(loaded.musicPath === undefined ? {} : { musicPath: rel(outDir, loaded.musicPath) }),
    ...(loaded.clipPath === undefined ? {} : { clipPath: rel(outDir, loaded.clipPath) }),
    ...(options.seedNote === undefined ? {} : { seedNote: options.seedNote }),
  });
  const { timeline } = result.job;
  const report = {
    inputId: result.job.jobId,
    styleId: preset.styleId,
    seed: result.seed,
    ...(options.seedNote === undefined ? {} : { seedNote: options.seedNote }),
    canvas: { width: timeline.width, height: timeline.height, fps: timeline.fps },
    totalFrames: result.totalFrames,
    scenes: result.scenes,
    captionCues: result.cues.length,
    captionExceptions: result.captionExceptions,
    warnings: result.warnings,
  };
  await mkdir(outDir, { recursive: true });
  const outputs: Array<[string, string]> = [[join(outDir, "job.json"), jsonText(result.job)]];
  if (preset.captions.present) outputs.push([join(outDir, CAPTION_SRT), toSrt(result.cues)], [join(outDir, CAPTION_VTT), toVtt(result.cues)]);
  outputs.push([join(outDir, "plan-report.json"), jsonText(report)]);
  for (const [file, text] of outputs) await writeFile(file, text, "utf8");
  return { result, files: outputs.map(([file]) => file) };
}
