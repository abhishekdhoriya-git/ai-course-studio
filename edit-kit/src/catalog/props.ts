import { z } from "zod";

/**
 * Props contract between the planner (which writes scene-timeline layers) and the Remotion components (which read them).
 * A layer with `source: { type: "component", componentId, props }` is valid only if `props` parse with the schema
 * registered here for `componentId`. Props are plain JSON; every on-screen string is data, never code.
 *
 * Layout rule for every component: fill the canvas (AbsoluteFill), read geometry and colours from the preset tokens,
 * and derive sizes from width/height - never hard-code 1080p - so the same components can later serve portrait short-form.
 */

/** Text where `**word**` marks an accent word (drawn in the preset's accent colour). */
export const AccentText = z.string().min(1).max(160);

const NodeId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,31}$/);
const IconName = z.string().regex(/^[a-z0-9-]{1,40}$/); // a lucide icon name such as "brain" or "file-text"
const Corner = z.enum(["top-right", "bottom-right", "bottom-left", "top-left"]);

/** Scene tones: each repaints its scene's own background and switches ink, card and accent colours (derived in graphics/tones.ts). */
export const TONE_NAMES = ["light", "dark", "blue", "green", "sand"] as const;
export type ToneName = (typeof TONE_NAMES)[number];
export const isToneName = (value: unknown): value is ToneName => typeof value === "string" && (TONE_NAMES as readonly string[]).includes(value);
const ToneSchema = z.enum(TONE_NAMES);
/** A short section label, drawn in capitals with an accent bar at the top-left safe margin. */
const KickerSchema = z.string().min(1).max(32);
/** The scene look the four graphic components share (title-kinetic, statement-lines, cards-row, nested-rings). */
const LookShape = { tone: ToneSchema.optional(), kicker: KickerSchema.optional() };

export const PresenterPropsSchema = z.strictObject({
  mode: z.enum(["placeholder", "clip"]),
  /** "full" fills the canvas; "bubble" draws the preset's picture-in-picture rectangle in `bubbleCorner`. */
  framing: z.enum(["full", "bubble"]),
  bubbleCorner: Corner.optional(),
  /** Narration time (ms) at this scene's first frame: seeks a presenter clip so lips stay in sync with the narration. */
  narrationOffsetMs: z.number().min(0),
  /** The placeholder always shows this label so it cannot be mistaken for the owner's likeness. */
  label: z.string().min(1).max(80).optional(),
});

export const TitleKineticPropsSchema = z.strictObject({
  text: AccentText,
  subtitle: z.string().min(1).max(160).optional(),
  align: z.enum(["center", "left"]).optional(),
  /** Corner occupied by the presenter bubble in the same scene; the layout keeps that region clear. */
  avoidCorner: Corner.optional(),
  ...LookShape,
});

/** Lines are all on the page from the first frame (the upcoming ones faint); the current line is ink, earlier lines settle to a muted tone. */
export const StatementLinesPropsSchema = z.strictObject({
  heading: AccentText.optional(),
  lines: z.array(z.string().min(1).max(120)).min(1).max(6),
  focus: z.enum(["sequential", "all"]).optional(),
  avoidCorner: Corner.optional(),
  ...LookShape,
});

export const CardsRowPropsSchema = z.strictObject({
  heading: AccentText.optional(),
  pill: z.string().min(1).max(24).optional(),
  avoidCorner: Corner.optional(),
  ...LookShape,
  cards: z
    .array(
      z.strictObject({
        index: z.string().min(1).max(4).optional(),
        title: z.string().min(1).max(40),
        body: z.string().min(1).max(90).optional(),
        icon: IconName.optional(),
      }),
    )
    .min(2)
    .max(6),
});

/**
 * An illustrated flow: 2 to 7 nodes (big icon, label, optional sub) joined by arrows; `center` makes one node the hub. Like the other graphic
 * components it takes the scene `tone` and a `kicker` (so five components share LookShape now, the node diagram included).
 */
export const NodeDiagramPropsSchema = z.strictObject({
  heading: AccentText.optional(),
  style: z.enum(["clean", "sketch"]).optional(),
  center: NodeId.optional(),
  avoidCorner: Corner.optional(),
  ...LookShape,
  nodes: z
    .array(z.strictObject({ id: NodeId, label: z.string().min(1).max(32), sub: z.string().min(1).max(60).optional(), icon: IconName.optional() }))
    .min(2)
    .max(7),
  edges: z.array(z.strictObject({ from: NodeId, to: NodeId, label: z.string().min(1).max(24).optional() })).max(12),
});

export const LowerThirdPropsSchema = z.strictObject({ title: z.string().min(1).max(60), subtitle: z.string().min(1).max(80).optional() });

/** Ring and chip ids; "all", "none" and "outside" are reserved words of the step fields and never ring ids. */
const RingId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,15}$/);
const RESERVED_RING_IDS: ReadonlySet<string> = new Set(["all", "none", "outside"]);
const Band = RingId.or(z.literal("outside"));
const RingSpecSchema = z.strictObject({ id: RingId, label: z.string().min(1).max(32), sub: z.string().min(1).max(60).optional() });
const RingChipSchema = z.strictObject({ id: RingId, label: z.string().min(1).max(32), at: Band });
const RingsStepShape = {
  /** The lit ring (the others dim); "all" lights every visible ring, "none" dims them all. Omitted = unchanged. */
  focus: RingId.or(z.enum(["all", "none"])).optional(),
  show: z.array(RingId).max(6).optional(),
  hide: z.array(RingId).max(6).optional(),
  move: z.array(z.strictObject({ chip: RingId, to: Band })).max(6).optional(),
  /** One short line (at most 12 words) shown beside the diagram while the step is current. */
  note: z.string().min(1).max(80).optional(),
};

interface RingsRefs {
  rings: ReadonlyArray<{ id: string }>;
  chips?: ReadonlyArray<{ id: string; at: string }> | undefined;
  steps: ReadonlyArray<{ focus?: string | undefined; show?: readonly string[] | undefined; hide?: readonly string[] | undefined; move?: ReadonlyArray<{ chip: string; to: string }> | undefined }>;
}

/** Every id a step or chip mentions must exist; ids are unique; reserved words never name a ring. */
function checkRingsRefs(value: RingsRefs, ctx: z.RefinementCtx): void {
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
}

const RingsShape = {
  heading: AccentText.optional(),
  /** Outermost ring first. */
  rings: z.array(RingSpecSchema).min(2).max(4),
  chips: z.array(RingChipSchema).max(6).optional(),
};

/**
 * Nested rings: concentric circles (outermost first) with labelled chips that move between the bands, driven by narration-timed steps.
 * `atMs` counts from the first frame of the layer. The component folds the steps up to the current time, so it stays a pure function of the frame.
 */
export const NestedRingsPropsSchema = z
  .strictObject({
    ...RingsShape,
    steps: z.array(z.strictObject({ atMs: z.int().min(0), ...RingsStepShape })).min(1).max(12),
    avoidCorner: Corner.optional(),
    ...LookShape,
  })
  .superRefine((value, ctx) => {
    checkRingsRefs(value, ctx);
    value.steps.forEach((step, index) => {
      if (index > 0 && step.atMs < (value.steps[index - 1]?.atMs ?? 0)) ctx.addIssue({ code: "custom", message: "steps must be in time order (atMs never decreases)", path: ["steps", index, "atMs"] });
    });
  });

/** The same payload as an edit-input beat: a step is placed by `cue`, a word or phrase of the beat's narration (omitted = beat start). */
export const RingsBeatSchema = z
  .strictObject({
    ...RingsShape,
    steps: z.array(z.strictObject({ cue: z.string().min(1).max(80).optional(), ...RingsStepShape })).min(1).max(12),
  })
  .superRefine(checkRingsRefs);

export const CaptionPageSchema = z
  .strictObject({
    /** Global timeline frames at the canvas fps (captions are one overlay above every scene, not per-scene layers). */
    startFrame: z.int().min(0),
    endFrame: z.int().min(1),
    lines: z.array(z.string().min(1).max(80)).min(1).max(3),
    words: z.array(z.strictObject({ text: z.string().min(1).max(40), startFrame: z.int().min(0), endFrame: z.int().min(1) })).optional(),
  })
  .refine((page) => page.endFrame > page.startFrame, { message: "endFrame must be after startFrame", path: ["endFrame"] });

export type PresenterProps = z.infer<typeof PresenterPropsSchema>;
export type TitleKineticProps = z.infer<typeof TitleKineticPropsSchema>;
export type StatementLinesProps = z.infer<typeof StatementLinesPropsSchema>;
export type CardsRowProps = z.infer<typeof CardsRowPropsSchema>;
export type NodeDiagramProps = z.infer<typeof NodeDiagramPropsSchema>;
export type LowerThirdProps = z.infer<typeof LowerThirdPropsSchema>;
export type NestedRingsProps = z.infer<typeof NestedRingsPropsSchema>;
export type RingsBeat = z.infer<typeof RingsBeatSchema>;
export type CaptionPage = z.infer<typeof CaptionPageSchema>;

/** componentId -> props schema. Family 1 (presenter + explainer graphics). Later families add entries here. */
export const PROP_SCHEMAS = {
  presenter: PresenterPropsSchema,
  "title-kinetic": TitleKineticPropsSchema,
  "statement-lines": StatementLinesPropsSchema,
  "cards-row": CardsRowPropsSchema,
  "node-diagram": NodeDiagramPropsSchema,
  "nested-rings": NestedRingsPropsSchema,
  "lower-third": LowerThirdPropsSchema,
} as const;

export type ComponentId = keyof typeof PROP_SCHEMAS;
export const componentIds = Object.keys(PROP_SCHEMAS) as ComponentId[];

export function isComponentId(value: string): value is ComponentId {
  return Object.hasOwn(PROP_SCHEMAS, value);
}

export function parseComponentProps(componentId: string, props: unknown): { ok: true } | { ok: false; message: string } {
  if (!isComponentId(componentId)) return { ok: false, message: `unknown componentId "${componentId}"` };
  const result = PROP_SCHEMAS[componentId].safeParse(props);
  return result.success ? { ok: true } : { ok: false, message: result.error.issues.map((issue) => `${issue.path.join(".") || "(props)"}: ${issue.message}`).join("; ") };
}

/** Splits `The **biggest** problem` into runs for rendering; unmatched markers are kept as plain text. */
export function splitAccentText(text: string): Array<{ text: string; accent: boolean }> {
  const runs: Array<{ text: string; accent: boolean }> = [];
  const pattern = /\*\*([^*]+)\*\*/g;
  let last = 0;
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    if (match.index > last) runs.push({ text: text.slice(last, match.index), accent: false });
    runs.push({ text: match[1] ?? "", accent: true });
    last = match.index + match[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), accent: false });
  return runs;
}
