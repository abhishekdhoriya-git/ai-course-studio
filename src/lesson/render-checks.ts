import { RUNTIME_MAX_SECONDS, RUNTIME_MIN_SECONDS } from "./lesson.js";
import { MIN_SCREEN_SECONDS } from "./storyboard.js";

/**
 * Lesson-level checks on a finished render. The edit-kit's own `check` measures the video (loudness, pacing, transitions); these
 * check what only the lesson knows: its runtime band, that the captions follow the narration, that the only words on screen are the
 * script's, and that the silent holds survived. Pure functions over parsed files, shaped like the checks of `render-result.v1`.
 */
export interface LessonCheck {
  /** An Id (lowercase letters, digits, '.', '_' or '-'), like the names in render-result.v1. */
  name: string;
  passed: boolean;
  detail: string;
}

export interface TimedWord {
  text: string;
  startMs: number;
  endMs: number;
}

/** The part of caption-words.v1 these checks need. */
export interface WordsLike {
  durationMs?: number;
  words: readonly TimedWord[];
  beats: readonly { beatId: string; startMs: number; endMs: number }[];
}

export interface Cue {
  startMs: number;
  endMs: number;
  text: string;
}

/** The part of scene-timeline.v1 these checks need. */
export interface TimelineLike {
  fps: number;
  scenes: readonly {
    sceneId: string;
    durationInFrames: number;
    layers: readonly { layerId: string; source: { type: string; componentId?: string; props?: Record<string, unknown> } }[];
  }[];
}

/** The edit-kit adds this much silence after the narration (DEFAULT_TAIL_MS), and its own duration check allows 1.5 s. */
export const KIT_TAIL_SECONDS = 1.5;
export const RUNTIME_TOLERANCE_SECONDS = 1.5;
export const CUE_LEAD_MS = 120;
export const CUE_LAG_MS = 1200;
/** Captions are placed on whole frames (33 ms at 30 fps), so a cue may sit one frame off its word. */
const FRAME_SLACK_MS = 40;

const ID_ON_SCREEN = /\bc-\d+\b|\bev-[a-z0-9]|\bs\d{2}-[a-z]/i;
/** Props keys that hold words a viewer reads. Ids, icon names, colours and positions are not on this list. */
const TEXT_KEYS: ReadonlySet<string> = new Set(["title", "heading", "headline", "subtitle", "text", "body", "label", "sub", "pill", "note", "lines", "kicker"]);

const clip = (text: string, max = 480): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);
const shorten = (text: string, max = 40): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);
const lineKey = (text: string): string => text.replace(/\*\*/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const wordKey = (text: string): string => text.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^\p{L}\p{N}']+/gu, "");
const wordKeys = (text: string): string[] => text.split(/\s+/).map(wordKey).filter((key) => key !== "");

function conclude(name: string, problems: readonly string[], ok: string): LessonCheck {
  const shown = problems.slice(0, 4).join("; ");
  return { name, passed: problems.length === 0, detail: clip(problems.length === 0 ? ok : `${shown}${problems.length > 4 ? `; and ${problems.length - 4} more` : ""}`) };
}

const TIMING = /(\d{1,2}):(\d{2}):(\d{2})[.,](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[.,](\d{1,3})/;
const toMs = (hours: string | undefined, minutes: string | undefined, seconds: string | undefined, fraction: string | undefined): number =>
  ((Number(hours ?? 0) * 60 + Number(minutes ?? 0)) * 60 + Number(seconds ?? 0)) * 1000 + Number((fraction ?? "0").padEnd(3, "0"));

/** Cues of an SRT or WebVTT file; a cue's lines are joined with a space. Headers and notes are skipped. */
export function parseCues(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of text.replace(/^\uFEFF/, "").split(/\r?\n[ \t]*\r?\n/)) {
    const lines = block.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
    const at = lines.findIndex((line) => TIMING.test(line));
    const match = at < 0 ? null : TIMING.exec(lines[at] ?? "");
    if (match === null) continue;
    cues.push({
      startMs: toMs(match[1], match[2], match[3], match[4]),
      endMs: toMs(match[5], match[6], match[7], match[8]),
      text: lines.slice(at + 1).join(" ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(),
    });
  }
  return cues;
}

export function checkRuntime(input: { runtimeSeconds: number; narrationSeconds: number; tailSeconds?: number; toleranceSeconds?: number }): LessonCheck {
  const tail = input.tailSeconds ?? KIT_TAIL_SECONDS;
  const tolerance = input.toleranceSeconds ?? RUNTIME_TOLERANCE_SECONDS;
  const expected = input.narrationSeconds + tail;
  const problems: string[] = [];
  if (input.runtimeSeconds < RUNTIME_MIN_SECONDS || input.runtimeSeconds > RUNTIME_MAX_SECONDS) {
    problems.push(`runtime ${input.runtimeSeconds.toFixed(1)} s is outside ${RUNTIME_MIN_SECONDS}-${RUNTIME_MAX_SECONDS} s`);
  }
  if (Math.abs(input.runtimeSeconds - expected) > tolerance) {
    problems.push(`runtime ${input.runtimeSeconds.toFixed(1)} s is not the narration ${input.narrationSeconds.toFixed(1)} s plus the ${tail} s tail (off by ${Math.abs(input.runtimeSeconds - expected).toFixed(1)} s, allowed ${tolerance} s)`);
  }
  return conclude("lesson-runtime", problems, `runtime ${input.runtimeSeconds.toFixed(1)} s is within ${RUNTIME_MIN_SECONDS}-${RUNTIME_MAX_SECONDS} s and equals the narration ${input.narrationSeconds.toFixed(1)} s plus the ${tail} s tail`);
}

function cueProblems(label: string, cues: readonly Cue[], words: readonly TimedWord[]): string[] {
  if (cues.length === 0) return [`${label}: no cues found`];
  const spoken = words.map((word) => ({ key: wordKey(word.text), word })).filter((entry) => entry.key !== "");
  const problems: string[] = [];
  let at = 0;
  for (const [index, cue] of cues.entries()) {
    const wanted = wordKeys(cue.text);
    const span = spoken.slice(at, at + wanted.length);
    const first = span[0]?.word;
    const last = span.at(-1)?.word;
    if (first === undefined || last === undefined || span.length !== wanted.length || span.some((entry, offset) => entry.key !== wanted[offset])) {
      // Once a cue departs from the narration every later cue is misaligned, so say so once.
      problems.push(`${label} cue ${index + 1} ("${shorten(cue.text)}") is not the next spoken words`);
      return problems;
    }
    at += wanted.length;
    const lead = first.startMs - cue.startMs;
    if (lead > CUE_LEAD_MS) problems.push(`${label} cue ${index + 1} appears ${lead} ms before its first word (limit ${CUE_LEAD_MS} ms)`);
    else if (lead < -FRAME_SLACK_MS) problems.push(`${label} cue ${index + 1} appears ${-lead} ms after its first word`);
    const lag = cue.endMs - last.endMs;
    if (lag < -FRAME_SLACK_MS) problems.push(`${label} cue ${index + 1} ends ${-lag} ms before its last word`);
    else if (lag > CUE_LAG_MS) problems.push(`${label} cue ${index + 1} stays ${lag} ms after its last word (limit ${CUE_LAG_MS} ms)`);
  }
  if (at < spoken.length) problems.push(`${label}: the cues cover ${at} of ${spoken.length} spoken words`);
  return problems;
}

export function checkCaptionTiming(input: { srt: string; vtt: string; words: WordsLike }): LessonCheck {
  const srt = parseCues(input.srt);
  const vtt = parseCues(input.vtt);
  const problems = [...cueProblems("SRT", srt, input.words.words), ...cueProblems("VTT", vtt, input.words.words)];
  return conclude(
    "lesson-caption-timing",
    problems,
    `${srt.length} SRT and ${vtt.length} VTT cues carry every spoken word in order; each starts at most ${CUE_LEAD_MS} ms before its first word and ends at most ${CUE_LAG_MS} ms after its last`,
  );
}

function gather(value: unknown, textual: boolean, out: string[]): void {
  if (typeof value === "string") {
    if (textual) out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) gather(item, textual, out);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value)) gather(child, TEXT_KEYS.has(key), out);
  }
}

type SceneLike = TimelineLike["scenes"][number];

function sceneStrings(scene: SceneLike): string[] {
  const out: string[] = [];
  for (const layer of scene.layers) if (layer.source.type === "component" && layer.source.props !== undefined) gather(layer.source.props, false, out);
  return out;
}

/** Every string a viewer reads in the timeline's layer props, with the scene it is in. */
export function screenStrings(timeline: TimelineLike): { sceneId: string; text: string }[] {
  return timeline.scenes.flatMap((scene) => sceneStrings(scene).map((text) => ({ sceneId: scene.sceneId, text })));
}

/** Strings the edit-kit adds itself (the "Recap" pill and the placeholder presenter's label), which are not script text. */
function isKitLabel(text: string, extra: readonly string[]): boolean {
  const key = lineKey(text);
  return key === "recap" || key.startsWith("placeholder presenter") || extra.some((label) => lineKey(label) === key);
}

/** The lines of every segment's onScreenText: the only text the script allows on screen. */
export function allowedScreenLines(segments: readonly { onScreenText?: string | undefined }[]): string[] {
  return segments.flatMap((segment) => (segment.onScreenText ?? "").split("\n").map((line) => line.trim()).filter((line) => line !== ""));
}

export function checkOnScreenText(input: { timeline: TimelineLike; allowedLines: readonly string[]; kitLabels?: readonly string[] }): LessonCheck {
  const allowed = new Set(input.allowedLines.map(lineKey));
  const foreign = new Set<string>();
  let checked = 0;
  for (const { text } of screenStrings(input.timeline)) {
    if (isKitLabel(text, input.kitLabels ?? [])) continue;
    for (const line of text.split("\n")) {
      if (line.trim() === "") continue;
      checked += 1;
      if (!allowed.has(lineKey(line))) foreign.add(shorten(line.trim(), 60));
    }
  }
  return conclude("lesson-on-screen-text", [...foreign].map((text) => `"${text}" is not a line of the script's onScreenText`), `all ${checked} on-screen strings are lines of the script's onScreenText (kit labels excepted)`);
}

export function checkNoIdsOnScreen(input: { timeline: TimelineLike; srt: string; vtt: string }): LessonCheck {
  const found: string[] = [];
  for (const { sceneId, text } of screenStrings(input.timeline)) if (ID_ON_SCREEN.test(text)) found.push(`scene ${sceneId} shows "${shorten(text)}"`);
  for (const [label, source] of [["SRT", input.srt], ["VTT", input.vtt]] as const) {
    for (const cue of parseCues(source)) if (ID_ON_SCREEN.test(cue.text)) found.push(`${label} caption "${shorten(cue.text)}"`);
  }
  return conclude("lesson-no-ids-on-screen", found, "no claim, evidence or segment id appears on screen or in the captions");
}

export function checkSceneDurations(input: { timeline: TimelineLike; minSeconds?: number; kitLabels?: readonly string[] }): LessonCheck {
  const minimum = input.minSeconds ?? MIN_SCREEN_SECONDS;
  const problems: string[] = [];
  let withText = 0;
  for (const scene of input.timeline.scenes) {
    if (!sceneStrings(scene).some((text) => !isKitLabel(text, input.kitLabels ?? []))) continue;
    withText += 1;
    const seconds = scene.durationInFrames / input.timeline.fps;
    if (seconds + 0.001 < minimum) problems.push(`scene ${scene.sceneId} carries text for ${seconds.toFixed(2)} s (minimum ${minimum} s)`);
  }
  return conclude("lesson-scene-durations", problems, `all ${withText} scenes that carry text last at least ${minimum} s`);
}

/** A beat's silent hold is a longer gap before the next beat's first word (or before the end of the narration, for the last beat). */
export function checkHolds(input: { holds: readonly { beatId: string; holdMs: number }[]; words: WordsLike; toleranceMs?: number }): LessonCheck {
  const tolerance = input.toleranceMs ?? 20;
  const problems: string[] = [];
  for (const { beatId, holdMs } of input.holds) {
    const index = input.words.beats.findIndex((beat) => beat.beatId === beatId);
    const beat = input.words.beats[index];
    if (beat === undefined) {
      problems.push(`beat ${beatId} is not in the narration words`);
      continue;
    }
    const next = input.words.beats[index + 1];
    const gap = next === undefined ? (input.words.durationMs ?? beat.endMs) - beat.endMs : next.startMs - beat.endMs;
    if (gap + tolerance < holdMs) problems.push(`beat ${beatId} is followed by ${Math.round(gap)} ms of silence, not the planned hold of ${holdMs} ms`);
  }
  return conclude("lesson-holds", problems, input.holds.length === 0 ? "no silent holds are planned" : `all ${input.holds.length} planned silent holds are present in the narration`);
}

export interface LessonCheckInput {
  runtimeSeconds: number;
  narrationSeconds: number;
  srt: string;
  vtt: string;
  words: WordsLike;
  timeline: TimelineLike;
  allowedLines: readonly string[];
  holds: readonly { beatId: string; holdMs: number }[];
  kitLabels?: readonly string[];
}

export function runLessonChecks(input: LessonCheckInput): LessonCheck[] {
  const labels = input.kitLabels === undefined ? {} : { kitLabels: input.kitLabels };
  return [
    checkRuntime({ runtimeSeconds: input.runtimeSeconds, narrationSeconds: input.narrationSeconds }),
    checkCaptionTiming({ srt: input.srt, vtt: input.vtt, words: input.words }),
    checkOnScreenText({ timeline: input.timeline, allowedLines: input.allowedLines, ...labels }),
    checkNoIdsOnScreen({ timeline: input.timeline, srt: input.srt, vtt: input.vtt }),
    checkSceneDurations({ timeline: input.timeline, ...labels }),
    checkHolds({ holds: input.holds, words: input.words }),
  ];
}
