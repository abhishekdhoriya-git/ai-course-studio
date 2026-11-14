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
});

/** Lines appear one after another; the current line is ink, earlier lines settle to a muted tone. */
export const StatementLinesPropsSchema = z.strictObject({
  heading: AccentText.optional(),
  lines: z.array(z.string().min(1).max(120)).min(1).max(6),
  focus: z.enum(["sequential", "all"]).optional(),
  avoidCorner: Corner.optional(),
});

export const CardsRowPropsSchema = z.strictObject({
  heading: AccentText.optional(),
  pill: z.string().min(1).max(24).optional(),
  avoidCorner: Corner.optional(),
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

export const NodeDiagramPropsSchema = z.strictObject({
  heading: AccentText.optional(),
  style: z.enum(["clean", "sketch"]).optional(),
  center: NodeId.optional(),
  avoidCorner: Corner.optional(),
  nodes: z
    .array(z.strictObject({ id: NodeId, label: z.string().min(1).max(32), sub: z.string().min(1).max(60).optional(), icon: IconName.optional() }))
    .min(2)
    .max(7),
  edges: z.array(z.strictObject({ from: NodeId, to: NodeId, label: z.string().min(1).max(24).optional() })).max(12),
});

export const LowerThirdPropsSchema = z.strictObject({ title: z.string().min(1).max(60), subtitle: z.string().min(1).max(80).optional() });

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
export type CaptionPage = z.infer<typeof CaptionPageSchema>;

/** componentId -> props schema. Family 1 (presenter + explainer graphics). Later families add entries here. */
export const PROP_SCHEMAS = {
  presenter: PresenterPropsSchema,
  "title-kinetic": TitleKineticPropsSchema,
  "statement-lines": StatementLinesPropsSchema,
  "cards-row": CardsRowPropsSchema,
  "node-diagram": NodeDiagramPropsSchema,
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
