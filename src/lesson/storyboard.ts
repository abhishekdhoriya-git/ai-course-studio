import { z } from "zod";
import { Id } from "../contracts/common.js";
import type { LessonPackage } from "../contracts/lesson.js";
import type { SegmentClasses } from "./lesson.js";
import { tokenizeWords } from "./spoken.js";

/**
 * The storyboard of a lesson: which segments share a scene (a "beat"), what each scene is and what it shows. `scene-plan.json`
 * holds the plan; the words that appear on screen live in the segments' `onScreenText`, so the plan can never invent text.
 * The content fields of a beat are the beat fields of the edit-kit's `edit-input.v2` (edit-kit/src/inputs/edit-input.ts); the kit
 * is a separate package, so its limits are mirrored here and checked again by the kit's own planner.
 */
export const SCENE_PLAN_VERSION = "scene-plan.v1";
export const EDIT_INPUT_VERSION = "edit-input.v2";
export const CAPTION_WORDS_VERSION = "caption-words.v1";

export const SCENE_ROLES = ["hook", "explain", "section-title", "outro", "statement", "list", "recap", "rings", "diagram"] as const;
export type SceneRole = (typeof SCENE_ROLES)[number];
/** Roles that draw a graphic scene; the others show the presenter full frame. */
export const GRAPHIC_ROLES: readonly SceneRole[] = ["section-title", "outro", "statement", "list", "recap", "rings", "diagram"];

/** Guidelines 6.3 and 6.4. */
export const MAX_SCREEN_WORDS = 12;
export const MAX_SCREEN_LINES = 3;
export const MIN_SCREEN_SECONDS = 4;
export const MAX_INTENT_CHARS = 300;
/** The kit splits a longer graphic scene into a graphic part and presenter parts (twice its conservative median shot). */
export const MAX_GRAPHIC_BEAT_SECONDS = 12;
export const INTENT_JOBS = ["show", "compare", "sequence", "highlight", "label"] as const;
/** The background tones of a graphic scene in edit-input.v2; "light" is the default. */
export const TONES = ["light", "dark", "blue", "green", "sand"] as const;
export type SceneTone = (typeof TONES)[number];
/** A kicker is a short section label, drawn in capitals at the top left of a graphic scene. */
export const MAX_KICKER_CHARS = 32;

const BeatId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/, "letters, digits, '.', '_' or '-' (max 48 characters)");
const RingId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,15}$/, "lowercase letters, digits, '_' or '-' (max 16 characters)");
const RESERVED_RING_IDS: ReadonlySet<string> = new Set(["all", "none", "outside"]);
const Band = RingId.or(z.literal("outside"));
const AccentText = z.string().min(1).max(160);

const CardSchema = z.strictObject({
  index: z.string().min(1).max(4).optional(),
  title: z.string().min(1).max(40),
  body: z.string().min(1).max(90).optional(),
  icon: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
});

const RingStepSchema = z.strictObject({
  cue: z.string().min(1).max(80).optional(),
  focus: RingId.or(z.enum(["all", "none"])).optional(),
  show: z.array(RingId).max(6).optional(),
  hide: z.array(RingId).max(6).optional(),
  move: z.array(z.strictObject({ chip: RingId, to: Band })).max(6).optional(),
  note: z.string().min(1).max(80).optional(),
});

const RingsSchema = z
  .strictObject({
    heading: AccentText.optional(),
    rings: z.array(z.strictObject({ id: RingId, label: z.string().min(1).max(32), sub: z.string().min(1).max(60).optional() })).min(2).max(4),
    chips: z.array(z.strictObject({ id: RingId, label: z.string().min(1).max(32), at: Band })).max(6).optional(),
    steps: z.array(RingStepSchema).min(1).max(12),
  })
  .superRefine((value, ctx) => {
    const issue = (message: string, path: Array<string | number>): void => ctx.addIssue({ code: "custom", message, path });
    const ringIds = new Set<string>();
    value.rings.forEach((ring, index) => {
      if (RESERVED_RING_IDS.has(ring.id)) issue(`"${ring.id}" is reserved and cannot be a ring id`, ["rings", index, "id"]);
      if (ringIds.has(ring.id)) issue(`duplicate ring id "${ring.id}"`, ["rings", index, "id"]);
      ringIds.add(ring.id);
    });
    const chipIds = new Set<string>();
    (value.chips ?? []).forEach((chip, index) => {
      if (chipIds.has(chip.id)) issue(`duplicate chip id "${chip.id}"`, ["chips", index, "id"]);
      chipIds.add(chip.id);
      if (chip.at !== "outside" && !ringIds.has(chip.at)) issue(`chip "${chip.id}" is at unknown ring "${chip.at}"`, ["chips", index, "at"]);
    });
    const chip = (id: string, path: Array<string | number>): void => {
      if (!chipIds.has(id)) issue(`unknown chip "${id}"`, path);
    };
    value.steps.forEach((step, index) => {
      if (step.focus !== undefined && step.focus !== "all" && step.focus !== "none" && !ringIds.has(step.focus)) issue(`focus names unknown ring "${step.focus}"`, ["steps", index, "focus"]);
      step.show?.forEach((id, at) => chip(id, ["steps", index, "show", at]));
      step.hide?.forEach((id, at) => chip(id, ["steps", index, "hide", at]));
      step.move?.forEach((move, at) => {
        chip(move.chip, ["steps", index, "move", at, "chip"]);
        if (move.to !== "outside" && !ringIds.has(move.to)) issue(`move targets unknown ring "${move.to}"`, ["steps", index, "move", at, "to"]);
      });
    });
  });

const NodeId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,31}$/);
/** An illustrated flow (the kit's node-diagram): 2 to 7 icon tiles joined by arrows, shown in `nodes` order. */
const DiagramSchema = z
  .strictObject({
    heading: AccentText.optional(),
    style: z.enum(["clean", "sketch"]).optional(),
    center: NodeId.optional(),
    nodes: z.array(z.strictObject({ id: NodeId, label: z.string().min(1).max(32), sub: z.string().min(1).max(60).optional(), icon: z.string().regex(/^[a-z0-9-]{1,40}$/).optional() })).min(2).max(7),
    edges: z.array(z.strictObject({ from: NodeId, to: NodeId, label: z.string().min(1).max(24).optional() })).max(12),
  })
  .superRefine((value, ctx) => {
    const ids = new Set(value.nodes.map((node) => node.id));
    if (ids.size !== value.nodes.length) ctx.addIssue({ code: "custom", message: "duplicate node id", path: ["nodes"] });
    value.edges.forEach((edge, index) => {
      if (!ids.has(edge.from) || !ids.has(edge.to)) ctx.addIssue({ code: "custom", message: "an arrow joins an unknown node", path: ["edges", index] });
    });
    if (value.center !== undefined && !ids.has(value.center)) ctx.addIssue({ code: "custom", message: `center names unknown node "${value.center}"`, path: ["center"] });
  });

const SceneBeatSchema = z.strictObject({
  beatId: BeatId,
  segmentIds: z.array(Id).min(1).max(20),
  role: z.enum(SCENE_ROLES),
  headline: AccentText.optional(),
  subtitle: z.string().min(1).max(160).optional(),
  lines: z.array(z.string().min(1).max(120)).min(1).max(6).optional(),
  cards: z.array(CardSchema).min(2).max(6).optional(),
  rings: RingsSchema.optional(),
  diagram: DiagramSchema.optional(),
  /** Silence after the beat's last word, in ms; it must equal the segment-classes hold of the beat's last segment. */
  holdMs: z.int().min(0).max(10000).optional(),
  bubble: z.enum(["auto", "none"]).optional(),
  /** Graphic roles only: the scene's background tone (the kit's default is "light"). */
  tone: z.enum(TONES).optional(),
  /** Graphic roles only: a short section label. Like a diagram's labels it persists across scenes, so it may come from any segment's onScreenText. */
  kicker: z.string().min(1).max(MAX_KICKER_CHARS).optional(),
  /** Only on the first beat. */
  lowerThird: z.strictObject({ title: z.string().min(1).max(60), subtitle: z.string().min(1).max(80).optional() }).optional(),
});

const FIELDS = ["headline", "subtitle", "lines", "cards", "rings", "diagram"] as const;
type Field = (typeof FIELDS)[number];
/** Which content fields each role needs and may use, as in the kit: anything else is rejected rather than silently ignored. */
const ROLE_FIELDS: Record<SceneRole, { required: readonly Field[]; optional: readonly Field[] }> = {
  hook: { required: [], optional: [] },
  explain: { required: [], optional: [] },
  "section-title": { required: ["headline"], optional: ["subtitle"] },
  outro: { required: ["headline"], optional: ["subtitle"] },
  statement: { required: ["lines"], optional: ["headline"] },
  list: { required: ["cards"], optional: ["headline"] },
  recap: { required: ["cards"], optional: ["headline"] },
  rings: { required: ["rings"], optional: [] },
  diagram: { required: ["diagram"], optional: [] },
};

export const ScenePlanSchema = z
  .strictObject({
    schemaVersion: z.literal(SCENE_PLAN_VERSION),
    lessonId: Id,
    beats: z.array(SceneBeatSchema).min(1).max(200),
  })
  .superRefine((plan, ctx) => {
    const seen = new Set<string>();
    plan.beats.forEach((beat, index) => {
      const path = ["beats", index];
      if (seen.has(beat.beatId)) ctx.addIssue({ code: "custom", message: `duplicate beatId "${beat.beatId}"`, path: [...path, "beatId"] });
      seen.add(beat.beatId);
      const rule = ROLE_FIELDS[beat.role];
      for (const field of FIELDS) {
        const present = beat[field] !== undefined;
        const required = rule.required.includes(field);
        if (required && !present) ctx.addIssue({ code: "custom", message: `role "${beat.role}" needs "${field}"`, path: [...path, field] });
        if (present && !required && !rule.optional.includes(field)) ctx.addIssue({ code: "custom", message: `role "${beat.role}" does not use "${field}"`, path: [...path, field] });
      }
      if (beat.lowerThird !== undefined && index > 0) ctx.addIssue({ code: "custom", message: "lowerThird is only supported on the first beat", path: [...path, "lowerThird"] });
      for (const field of ["bubble", "tone", "kicker"] as const) {
        if (beat[field] !== undefined && !GRAPHIC_ROLES.includes(beat.role)) ctx.addIssue({ code: "custom", message: `"${field}" only applies to graphic roles, not "${beat.role}"`, path: [...path, field] });
      }
    });
  });

export type ScenePlan = z.infer<typeof ScenePlanSchema>;
export type SceneBeat = ScenePlan["beats"][number];
export type RingsPayload = NonNullable<SceneBeat["rings"]>;

export interface ScenePlanIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
}

export function parseScenePlan(json: unknown): ScenePlan {
  const result = ScenePlanSchema.safeParse(json);
  if (!result.success) {
    throw new Error(`invalid ${SCENE_PLAN_VERSION}: ${result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ")}`);
  }
  return result.data;
}

type Segment = LessonPackage["script"]["segments"][number];

const round1 = (value: number): number => Math.round(value * 10) / 10;
const lineKey = (text: string): string => text.replace(/\*\*/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const wordKey = (text: string): string => tokenizeWords(text).join(" ").toLowerCase();
const textLines = (text: string | undefined): string[] => (text === undefined ? [] : text.split("\n"));
const ID_ON_SCREEN = /\bc-\d+\b|\bev-[a-z0-9]|\bs\d{2}-[a-z]/i;
const INTENT_FORMAT = new RegExp(`^Show: .+ \\| Job: (?:${INTENT_JOBS.join("|")}) \\| Spoken: .+$`, "s");
const INTENT_TOOLS = /\b(remotion|react|css|svg|html|ffmpeg|after effects|premiere|lottie|kinetic|template|component|crossfade|cross-fade|lower[- ]third|picture-in-picture|bubble|statement-lines|cards-row|nested-rings)\b/i;
const INTENT_REAL = /\b(screenshots?|screen captures?|logos?|photos?|photographs?|stock footage|real people|real person)\b/i;

function segmentsOf(pkg: LessonPackage): Map<string, Segment> {
  return new Map(pkg.script.segments.map((segment) => [segment.segmentId, segment] as const));
}

function need(map: Map<string, Segment>, id: string, beatId: string): Segment {
  const segment = map.get(id);
  if (segment === undefined) throw new Error(`beat "${beatId}" names segment "${id}", which is not in the lesson package`);
  return segment;
}

/** A beat's narration: its segments' narration joined with a single space. */
export function beatNarration(pkg: LessonPackage, beat: SceneBeat): string {
  const map = segmentsOf(pkg);
  return beat.segmentIds.map((id) => need(map, id, beat.beatId).narration).join(" ");
}

/** Planned seconds of a beat: its segments' targetSeconds, which already include the silent holds. */
export function beatSeconds(pkg: LessonPackage, beat: SceneBeat): number {
  const map = segmentsOf(pkg);
  return round1(beat.segmentIds.reduce((sum, id) => sum + need(map, id, beat.beatId).targetSeconds, 0));
}

interface ScreenString {
  text: string;
  /** "vocabulary" strings (diagram headings, ring and chip labels, section labels) persist and return across beats. */
  kind: "beat" | "vocabulary";
  where: string;
}

function screenStrings(beat: SceneBeat): ScreenString[] {
  const out: ScreenString[] = [];
  const add = (text: string | undefined, kind: ScreenString["kind"], where: string): void => {
    if (text !== undefined) out.push({ text, kind, where });
  };
  add(beat.kicker, "vocabulary", "kicker");
  add(beat.headline, "beat", "headline");
  add(beat.subtitle, "beat", "subtitle");
  beat.lines?.forEach((line, index) => add(line, "beat", `lines[${index}]`));
  beat.cards?.forEach((card, index) => {
    add(card.title, "beat", `cards[${index}].title`);
    add(card.body, "beat", `cards[${index}].body`);
  });
  add(beat.lowerThird?.title, "beat", "lowerThird.title");
  add(beat.lowerThird?.subtitle, "beat", "lowerThird.subtitle");
  const rings = beat.rings;
  if (rings !== undefined) {
    add(rings.heading, "vocabulary", "rings.heading");
    rings.rings.forEach((ring, index) => {
      add(ring.label, "vocabulary", `rings.rings[${index}].label`);
      add(ring.sub, "vocabulary", `rings.rings[${index}].sub`);
    });
    rings.chips?.forEach((chip, index) => add(chip.label, "vocabulary", `rings.chips[${index}].label`));
    rings.steps.forEach((step, index) => add(step.note, "beat", `rings.steps[${index}].note`));
  }
  const diagram = beat.diagram;
  if (diagram !== undefined) {
    add(diagram.heading, "beat", "diagram.heading");
    diagram.nodes.forEach((node, index) => {
      add(node.label, "beat", `diagram.nodes[${index}].label`);
      add(node.sub, "beat", `diagram.nodes[${index}].sub`);
    });
    diagram.edges.forEach((edge, index) => add(edge.label, "beat", `diagram.edges[${index}].label`));
  }
  return out;
}

function findPhrase(words: readonly string[], phrase: readonly string[], from: number): number {
  if (phrase.length === 0) return -1;
  for (let at = Math.max(0, from); at + phrase.length <= words.length; at += 1) {
    if (phrase.every((word, offset) => words[at + offset] === word)) return at;
  }
  return -1;
}

/** What makes two diagram scenes the same diagram: its rings and markers. The heading may change from scene to scene. */
const definitionOf = (rings: RingsPayload): string => JSON.stringify({ rings: rings.rings, chips: rings.chips ?? [] });

/**
 * Checks a scene plan against the lesson package: every segment sits in exactly one beat, in script order and without gaps;
 * the 6.3 and 6.4 limits hold; every word on screen is a line of the `onScreenText` of the beat's segments (the labels of a diagram
 * and the section label of a scene, which persist and return, may come from any segment); silent holds equal `segment-classes.json`;
 * invented examples are marked "Sample data" (9.1); a diagram's cues exist in the narration and its rings and markers stay the same
 * across consecutive beats.
 */
export function checkScenePlan(pkg: LessonPackage, plan: ScenePlan, classes: SegmentClasses): ScenePlanIssue[] {
  const issues: ScenePlanIssue[] = [];
  const add = (severity: ScenePlanIssue["severity"], code: string, message: string): void => {
    issues.push({ severity, code, message });
  };
  const segments = pkg.script.segments;
  const byId = segmentsOf(pkg);
  const holds = classes.holdSeconds ?? {};
  if (plan.lessonId !== pkg.lessonId) add("error", "lesson-id", `the plan is for lesson "${plan.lessonId}", the package is "${pkg.lessonId}"`);

  // Coverage, order and contiguity.
  const placed = new Set<string>();
  let cursor = 0;
  for (const beat of plan.beats) {
    for (const id of beat.segmentIds) {
      if (!byId.has(id)) {
        add("error", "segment-unknown", `beat ${beat.beatId} names ${id}, which is not a script segment`);
        continue;
      }
      if (placed.has(id)) {
        add("error", "segment-duplicate", `${id} is in more than one beat (second time in ${beat.beatId})`);
        continue;
      }
      placed.add(id);
      const expected = segments[cursor]?.segmentId;
      if (id !== expected) add("error", "segment-order", `beat ${beat.beatId} has ${id} where the script continues with ${expected ?? "nothing"}: beats must follow the script order without gaps`);
      cursor = segments.findIndex((segment) => segment.segmentId === id) + 1;
    }
  }
  for (const segment of segments) if (!placed.has(segment.segmentId)) add("error", "segment-missing", `${segment.segmentId} is in no beat`);

  // 6.3 on-screen text and 6.4 visual intent, per segment.
  const allLines = new Set<string>();
  for (const segment of segments) {
    const lines = textLines(segment.onScreenText);
    for (const line of lines) allLines.add(lineKey(line));
    if (segment.onScreenText !== undefined) {
      const words = segment.onScreenText.split(/\s+/).filter(Boolean).length;
      if (lines.some((line) => line.trim() === "")) add("error", "text-lines", `${segment.segmentId}: onScreenText has an empty line`);
      if (lines.length > MAX_SCREEN_LINES) add("error", "text-limit", `${segment.segmentId}: onScreenText has ${lines.length} lines; the limit is ${MAX_SCREEN_LINES} (6.3)`);
      if (words > MAX_SCREEN_WORDS) add("error", "text-limit", `${segment.segmentId}: onScreenText has ${words} words; the limit is ${MAX_SCREEN_WORDS} (6.3)`);
      if (ID_ON_SCREEN.test(segment.onScreenText)) add("error", "text-id", `${segment.segmentId}: onScreenText contains a claim, evidence or segment id`);
      const narration = wordKey(segment.narration);
      for (const line of lines) {
        const key = wordKey(line);
        if (key.split(" ").length >= 8 && narration.includes(key)) add("error", "text-narration", `${segment.segmentId}: "${line}" is pasted narration; show labels, terms or steps (6.3)`);
      }
    }
    const intent = segment.visualIntent;
    if (intent === undefined) {
      add("error", "intent-missing", `${segment.segmentId}: visualIntent is required (6.4)`);
    } else {
      if (intent.length > MAX_INTENT_CHARS) add("error", "intent-length", `${segment.segmentId}: visualIntent is ${intent.length} characters; the limit is ${MAX_INTENT_CHARS} (6.4)`);
      if (!INTENT_FORMAT.test(intent)) add("error", "intent-format", `${segment.segmentId}: visualIntent must read "Show: ... | Job: ${INTENT_JOBS.join("|")} | Spoken: ..." (6.4)`);
      if (ID_ON_SCREEN.test(intent)) add("error", "intent-id", `${segment.segmentId}: visualIntent contains a claim, evidence or segment id`);
      if (INTENT_TOOLS.test(intent)) add("error", "intent-tools", `${segment.segmentId}: visualIntent names a rendering tool or style (6.4)`);
      if (INTENT_REAL.test(intent)) add("error", "intent-real", `${segment.segmentId}: visualIntent shows real people, logos or screenshots (6.4)`);
      const hold = holds[segment.segmentId];
      const mentioned = /\bhold (\d+(?:\.\d+)?) s\b/.exec(intent)?.[1];
      if (hold !== undefined && mentioned !== String(hold)) add("error", "intent-hold", `${segment.segmentId}: visualIntent must write the silent hold as "hold ${hold} s" (6.4)`);
      if (hold === undefined && mentioned !== undefined) add("error", "intent-hold", `${segment.segmentId}: visualIntent mentions a hold that segment-classes.json does not have`);
    }
  }

  // Beats.
  for (const beat of plan.beats) {
    const own = beat.segmentIds.flatMap((id) => {
      const segment = byId.get(id);
      return segment === undefined ? [] : [segment];
    });
    const ownLines = new Set(own.flatMap((segment) => textLines(segment.onScreenText)).map(lineKey));
    const strings = screenStrings(beat);
    for (const item of strings) {
      if (ID_ON_SCREEN.test(item.text)) add("error", "screen-id", `beat ${beat.beatId}: "${item.text}" (${item.where}) shows an id`);
      const pool = item.kind === "vocabulary" ? allLines : ownLines;
      if (!pool.has(lineKey(item.text))) {
        add("error", "text-source", `beat ${beat.beatId}: "${item.text}" (${item.where}) is not a line of ${item.kind === "vocabulary" ? "any segment's" : "its segments'"} onScreenText`);
      }
    }
    const shown = new Set(strings.map((item) => lineKey(item.text)));
    for (const segment of own) {
      for (const line of textLines(segment.onScreenText)) {
        if (!shown.has(lineKey(line))) add("error", "text-unused", `beat ${beat.beatId}: ${segment.segmentId} lists "${line}" as on-screen text but the scene does not show it`);
      }
    }

    const seconds = round1(own.reduce((sum, segment) => sum + segment.targetSeconds, 0));
    const graphic = GRAPHIC_ROLES.includes(beat.role);
    if (strings.length > 0 && seconds < MIN_SCREEN_SECONDS) add("error", "text-duration", `beat ${beat.beatId} shows text for ${seconds} s; text stays on screen at least ${MIN_SCREEN_SECONDS} s (6.3)`);
    if (graphic && beat.role !== "rings" && seconds > MAX_GRAPHIC_BEAT_SECONDS) {
      add(beat.segmentIds.length > 1 ? "error" : "warning", "beat-long", `beat ${beat.beatId} is ${seconds} s of narration; the kit splits a graphic scene longer than ${MAX_GRAPHIC_BEAT_SECONDS} s into a graphic part and presenter parts${beat.segmentIds.length > 1 ? "" : " (one segment, so it cannot be shortened here)"}`);
    }
    if (beat.role === "rings" && seconds > 20) add("warning", "beat-long", `beat ${beat.beatId} is ${seconds} s; a diagram scene this long is hard to follow`);
    if (graphic && own.some((segment) => classes.classes[segment.segmentId] === "invented-example") && !strings.some((item) => /sample data/i.test(item.text))) {
      add("error", "sample-data", `beat ${beat.beatId} shows an invented example but nothing on screen says "Sample data" (9.1)`);
    }

    const holdSegments = beat.segmentIds.filter((id) => holds[id] !== undefined);
    if ((beat.holdMs ?? 0) > 0 && holdSegments.length === 0) add("error", "hold-unknown", `beat ${beat.beatId} has holdMs ${beat.holdMs} but segment-classes.json has no hold for its segments`);
  }
  for (const [id, seconds] of Object.entries(holds)) {
    const beat = plan.beats.find((candidate) => candidate.segmentIds.includes(id));
    if (beat === undefined) continue;
    if (beat.holdMs !== Math.round(seconds * 1000)) add("error", "hold-mismatch", `beat ${beat.beatId} has holdMs ${beat.holdMs ?? 0} but segment-classes.json holds ${id} for ${seconds} s`);
    if (beat.segmentIds[beat.segmentIds.length - 1] !== id) add("error", "hold-position", `the hold of ${id} must follow the last segment of beat ${beat.beatId}`);
  }

  // Diagrams: cues exist in the narration, and consecutive diagram beats share their rings and markers so the diagram keeps its place.
  let previous: SceneBeat | undefined;
  for (const beat of plan.beats) {
    const rings = beat.rings;
    if (beat.role !== "rings" || rings === undefined) {
      previous = undefined;
      continue;
    }
    const words = tokenizeWords(beat.segmentIds.flatMap((id) => byId.get(id)?.narration ?? []).join(" ")).map((word) => word.toLowerCase());
    let from = 0;
    rings.steps.forEach((step, index) => {
      if (step.cue === undefined) return;
      const at = findPhrase(words, tokenizeWords(step.cue).map((word) => word.toLowerCase()), from);
      if (at < 0) add("error", "rings-cue", `beat ${beat.beatId} step ${index + 1}: cue "${step.cue}" is not in the narration after the previous cue`);
      else from = at + 1;
    });
    if (previous?.rings !== undefined && definitionOf(previous.rings) !== definitionOf(rings)) {
      add("error", "rings-definition", `beats ${previous.beatId} and ${beat.beatId} are consecutive diagram scenes with different rings or chips, so the diagram would not keep its place`);
    }
    previous = beat;
  }
  return issues;
}

export interface EditInputOptions {
  inputId: string;
  narrationPath: string;
  wordsPath: string;
  musicPath?: string;
  origin: "illustrative-sample" | "owner-provided" | "fixture" | "derived";
  presenterLabel?: string;
}

/** The kit's edit-input.v2 for a lesson: one beat per scene, the content fields exactly as planned; tone and kicker only on graphic scenes. */
export function buildEditInput(pkg: LessonPackage, plan: ScenePlan, options: EditInputOptions): Record<string, unknown> {
  return {
    schema: EDIT_INPUT_VERSION,
    inputId: options.inputId,
    title: pkg.title,
    language: pkg.transcript?.language ?? "en",
    origin: options.origin,
    presenter: { mode: "placeholder", ...(options.presenterLabel === undefined ? {} : { label: options.presenterLabel }) },
    narration: { wavPath: options.narrationPath, wordsPath: options.wordsPath },
    ...(options.musicPath === undefined ? {} : { music: { wavPath: options.musicPath } }),
    beats: plan.beats.map((beat) => {
      const graphic = GRAPHIC_ROLES.includes(beat.role);
      return {
        beatId: beat.beatId,
        role: beat.role,
        ...(graphic && beat.tone !== undefined ? { tone: beat.tone } : {}),
        ...(graphic && beat.kicker !== undefined ? { kicker: beat.kicker } : {}),
        ...(beat.headline === undefined ? {} : { headline: beat.headline }),
        ...(beat.subtitle === undefined ? {} : { subtitle: beat.subtitle }),
        ...(beat.lines === undefined ? {} : { lines: beat.lines }),
        ...(beat.cards === undefined ? {} : { cards: beat.cards }),
        ...(beat.rings === undefined ? {} : { rings: beat.rings }),
        ...(beat.diagram === undefined ? {} : { diagram: beat.diagram }),
        ...(beat.holdMs === undefined ? {} : { holdMs: beat.holdMs }),
        ...(beat.bubble === undefined ? {} : { bubble: beat.bubble }),
        ...(beat.lowerThird === undefined ? {} : { lowerThird: beat.lowerThird }),
      };
    }),
  };
}

/** The beats.json of the kit's `tts` command: each beat's narration, and the silence to leave after it. */
export function buildTtsBeats(pkg: LessonPackage, plan: ScenePlan): Array<{ beatId: string; text: string; holdMs?: number }> {
  return plan.beats.map((beat) => ({
    beatId: beat.beatId,
    text: beatNarration(pkg, beat),
    ...(beat.holdMs === undefined || beat.holdMs === 0 ? {} : { holdMs: beat.holdMs }),
  }));
}

export interface CaptionWordsDocument {
  schema: typeof CAPTION_WORDS_VERSION;
  language: string;
  durationMs: number;
  words: Array<{ text: string; startMs: number; endMs: number }>;
  beats: Array<{ beatId: string; startMs: number; endMs: number; text: string }>;
}

const PLANNED_BEAT_PAUSE_MS = 500;
const SENTENCE_GAP_MS = 300;
const CLAUSE_GAP_MS = 120;

/**
 * Word timings from the plan alone (no audio): each segment spans its planned seconds minus its silent hold, words share that time
 * by length, sentences and clauses end with a short gap, and beats are separated by a pause plus the beat's hold. The same shape the
 * kit's `tts` writes, so the kit planner can place cuts before any narration exists.
 */
export function plannedCaptionWords(pkg: LessonPackage, plan: ScenePlan, classes: SegmentClasses, options: { pauseMs?: number } = {}): CaptionWordsDocument {
  const pauseMs = options.pauseMs ?? PLANNED_BEAT_PAUSE_MS;
  const holds = classes.holdSeconds ?? {};
  const byId = segmentsOf(pkg);
  const words: CaptionWordsDocument["words"] = [];
  const beats: CaptionWordsDocument["beats"] = [];
  let clock = 0;
  let durationMs = 0;
  for (const beat of plan.beats) {
    const startMs = clock;
    let lastEnd = clock;
    beat.segmentIds.forEach((id, position) => {
      const segment = need(byId, id, beat.beatId);
      const spokenMs = Math.max(500, Math.round((segment.targetSeconds - (holds[id] ?? 0)) * 1000));
      const tokens = segment.narration.split(/\s+/).filter(Boolean);
      const lastOfBeat = position === beat.segmentIds.length - 1;
      const gaps: number[] = tokens.map((token, index) => (lastOfBeat && index === tokens.length - 1 ? 0 : /[.!?:]["')\u201d]*$/.test(token) ? SENTENCE_GAP_MS : /[,;]$/.test(token) ? CLAUSE_GAP_MS : 0));
      const gapTotal = gaps.reduce((sum, gap) => sum + gap, 0);
      const gapScale = gapTotal > 0 ? Math.min(1, (0.35 * spokenMs) / gapTotal) : 0;
      const weights = tokens.map((token) => token.replace(/[^A-Za-z0-9]/g, "").length + 2);
      const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
      const wordTotal = spokenMs - gapTotal * gapScale;
      let at = clock;
      tokens.forEach((token, index) => {
        const start = Math.max(Math.round(at), lastEnd);
        const end = Math.max(start, Math.round(at + (wordTotal * (weights[index] ?? 0)) / weightTotal));
        words.push({ text: token, startMs: start, endMs: end });
        lastEnd = end;
        at += (wordTotal * (weights[index] ?? 0)) / weightTotal + (gaps[index] ?? 0) * gapScale;
      });
      clock = at;
    });
    beats.push({ beatId: beat.beatId, startMs, endMs: lastEnd, text: beatNarration(pkg, beat) });
    durationMs = lastEnd + (beat.holdMs ?? 0);
    clock = lastEnd + (beat.holdMs ?? 0) + pauseMs;
  }
  return { schema: CAPTION_WORDS_VERSION, language: pkg.transcript?.language ?? "en", durationMs, words, beats };
}

const ROLE_LABELS: Record<SceneRole, string> = {
  hook: "presenter, full frame",
  explain: "presenter, full frame",
  "section-title": "title",
  outro: "closing title",
  statement: "statement lines",
  list: "cards",
  recap: "recap cards",
  rings: "nested rings",
  diagram: "illustrated flow",
};

const TONE_LABELS: Record<SceneTone, string> = {
  light: "light (the default)",
  dark: "dark (deep navy)",
  blue: "pale blue",
  green: "pale mint",
  sand: "warm cream",
};

const stamp = (seconds: number): string => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;
const plain = (text: string): string => text.replace(/\*\*/g, "");
const cell = (text: string): string => text.replace(/\|/g, "\\|");

function describeBeat(beat: SceneBeat): string[] {
  const out: string[] = [];
  if (beat.role === "hook" || beat.role === "explain") out.push("The presenter fills the frame.");
  if (beat.lowerThird !== undefined) out.push(`Name plate: "${beat.lowerThird.title}"${beat.lowerThird.subtitle === undefined ? "" : ` / "${beat.lowerThird.subtitle}"`}.`);
  if (beat.tone !== undefined) out.push(`Background tone: ${TONE_LABELS[beat.tone]}.`);
  if (beat.kicker !== undefined) out.push(`Section label: "${beat.kicker}" (small capitals, top left).`);
  if (beat.headline !== undefined) out.push(`${beat.role === "section-title" || beat.role === "outro" ? "Title" : "Heading"}: "${plain(beat.headline)}".`);
  if (beat.subtitle !== undefined) out.push(`Subtitle: "${plain(beat.subtitle)}".`);
  beat.lines?.forEach((line, index) => out.push(`Line ${index + 1}: "${plain(line)}".`));
  beat.cards?.forEach((card, index) => out.push(`Card ${card.index ?? index + 1}: "${card.title}"${card.body === undefined ? "" : ` - ${card.body}`}.`));
  if (beat.role === "recap") out.push('The "Recap" label is added by the editing kit.');
  const rings = beat.rings;
  if (rings !== undefined) {
    if (rings.heading !== undefined) out.push(`Heading: "${plain(rings.heading)}".`);
    out.push(`Rings, outermost first: ${rings.rings.map((ring) => ring.label).join(" > ")}.`);
    if (rings.chips !== undefined && rings.chips.length > 0) out.push(`Markers: ${rings.chips.map((chip) => `${chip.label} (starts ${chip.at === "outside" ? "outside" : `in ${chip.at}`})`).join(", ")}.`);
    rings.steps.forEach((step, index) => {
      const parts = [
        step.focus === undefined ? "" : `lit: ${step.focus}`,
        step.show === undefined ? "" : `show: ${step.show.join(", ")}`,
        step.hide === undefined ? "" : `hide: ${step.hide.join(", ")}`,
        step.move === undefined ? "" : `move: ${step.move.map((move) => `${move.chip} to ${move.to}`).join(", ")}`,
        step.note === undefined ? "" : `note: "${step.note}"`,
      ].filter((part) => part !== "");
      out.push(`Step ${index + 1} (${step.cue === undefined ? "at the start" : `at "${step.cue}"`}): ${parts.join("; ")}.`);
    });
  }
  const diagram = beat.diagram;
  if (diagram !== undefined) {
    if (diagram.heading !== undefined) out.push(`Heading: "${plain(diagram.heading)}".`);
    out.push(`Flow, in order: ${diagram.nodes.map((node) => `${node.label}${node.sub === undefined ? "" : ` (${node.sub})`}`).join(" > ")}.`);
    diagram.edges.forEach((edge) => {
      if (edge.label !== undefined) out.push(`Arrow label: "${edge.label}".`);
    });
  }
  if (beat.bubble === "none") out.push("No presenter bubble on this scene.");
  if (beat.holdMs !== undefined && beat.holdMs > 0) out.push(`Silent hold of ${beat.holdMs / 1000} s after the last word; the scene stays up through it.`);
  return out;
}

function summaryOf(beat: SceneBeat): string {
  const notes = beat.rings?.steps.flatMap((step) => (step.note === undefined ? [] : [step.note])) ?? [];
  const parts =
    beat.rings === undefined
      ? [beat.headline, beat.subtitle, ...(beat.lines ?? []), ...(beat.cards ?? []).map((card) => card.title), ...(beat.diagram?.nodes.map((node) => node.label) ?? [])]
      : [beat.rings.heading, ...(notes.length > 0 ? notes : [beat.rings.rings.map((ring) => ring.label).join(" > ")])];
  const text = parts.flatMap((part) => (part === undefined ? [] : [plain(part)])).join(" / ");
  if (text === "") return beat.lowerThird === undefined ? "Presenter" : `Presenter, name plate "${beat.lowerThird.title}"`;
  return `${beat.rings === undefined ? "" : "Rings: "}${text.length > 110 ? `${text.slice(0, 107)}...` : text}`;
}

/** The storyboard as markdown: an overview table, then each scene with its narration, what is on screen and the segments' visual intent. */
export function renderStoryboard(pkg: LessonPackage, plan: ScenePlan): string {
  const byId = segmentsOf(pkg);
  const total = round1(pkg.script.segments.reduce((sum, segment) => sum + segment.targetSeconds, 0));
  const out: string[] = [
    `# Storyboard: ${pkg.title}`,
    "",
    `Lesson \`${pkg.lessonId}\`, ${plan.beats.length} scenes, ${pkg.script.segments.length} script segments, ${total} s of planned narration (145 words a minute plus silent holds; the final timings come from the measured narration).`,
    "",
    "Generated by `npx tsx scripts/build-timeline.ts` from `scene-plan.json` and the `visualIntent` and `onScreenText` of each segment in `lesson-package.json`. Change those, not this file. Every word on screen, section labels included, comes from a segment's `onScreenText`. Examples with invented people, tools and rules are marked \"Sample data\" while visible. Each graphic scene has a section label and a background tone chosen as a rhythm by part: dark marks the three questions (opening, recall, closing), light carries the three rings.",
    "",
    "## Overview",
    "",
    "| # | Scene | Starts | Seconds | Treatment | Tone | Segments | On screen |",
    "| ---: | --- | ---: | ---: | --- | --- | --- | --- |",
  ];
  let clock = 0;
  const starts = plan.beats.map((beat) => {
    const start = clock;
    clock = round1(clock + beatSeconds(pkg, beat));
    return start;
  });
  plan.beats.forEach((beat, index) => {
    const first = beat.segmentIds[0] ?? "";
    const last = beat.segmentIds[beat.segmentIds.length - 1] ?? "";
    out.push(`| ${index + 1} | \`${beat.beatId}\` | ${stamp(starts[index] ?? 0)} | ${beatSeconds(pkg, beat).toFixed(1)} | ${ROLE_LABELS[beat.role]} | ${beat.tone ?? "-"} | ${first === last ? first : `${first} to ${last}`} | ${cell(summaryOf(beat))} |`);
  });
  out.push("", "## Scenes");
  plan.beats.forEach((beat, index) => {
    out.push("", `### ${index + 1}. ${beat.beatId} (${stamp(starts[index] ?? 0)}, ${beatSeconds(pkg, beat).toFixed(1)} s): ${ROLE_LABELS[beat.role]}`, "", `Narration: ${beatNarration(pkg, beat)}`, "", "On screen:");
    for (const line of describeBeat(beat)) out.push(`- ${line}`);
    out.push("", "Visual intent:");
    for (const id of beat.segmentIds) out.push(`- \`${id}\`: ${need(byId, id, beat.beatId).visualIntent ?? "(none)"}`);
  });
  out.push("");
  return out.join("\n");
}
