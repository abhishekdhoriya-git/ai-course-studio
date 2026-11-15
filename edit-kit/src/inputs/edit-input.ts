import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { AccentText, CardsRowPropsSchema, LowerThirdPropsSchema, NodeDiagramPropsSchema, RingsBeatSchema } from "../catalog/props.js";

/**
 * edit-input.v1 says what each narrated beat IS and what to show. Beat timing never lives here: it comes from the
 * caption-words.v1 file at `narration.wordsPath`, whose beats[].beatId must match `beats[].beatId` here, in order.
 * File paths are relative to the edit-input file.
 *
 * edit-input.v2 is v1 plus the role "rings" (field `rings`) and the beat fields `holdMs` (silence after the beat's last word, asked
 * from TTS and used by the planner to keep the scene through it) and `bubble` ("none" = no presenter bubble on a graphic beat).
 * v1 documents parse and plan exactly as before; the v2-only fields are rejected in them.
 */
export const EDIT_INPUT_SCHEMA = "edit-input.v1" as const;
export const EDIT_INPUT_SCHEMA_V2 = "edit-input.v2" as const;
export const BEAT_ROLES = ["hook", "section-title", "statement", "list", "diagram", "explain", "recap", "outro", "rings"] as const;
export type BeatRole = (typeof BEAT_ROLES)[number];
/** Roles that draw a graphic scene (the others show the presenter full frame). */
export const GRAPHIC_ROLES: readonly BeatRole[] = ["section-title", "outro", "statement", "list", "recap", "diagram", "rings"];
export const DEFAULT_CANVAS = { width: 1920, height: 1080, fps: 30 } as const;

const InputId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,47}$/, "lowercase letters, digits, '.', '_' or '-' (max 48 characters)");
const BeatId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/, "letters, digits, '.', '_' or '-' (max 48 characters)");
const FilePath = z.string().min(1);

const CanvasSchema = z
  .strictObject({ width: z.int().min(640).max(7680), height: z.int().min(360).max(4320), fps: z.int().min(12).max(60) })
  .refine((canvas) => canvas.width >= canvas.height, { message: "canvas must be landscape; portrait is not supported yet", path: ["width"] });

const BeatSchema = z.strictObject({
  beatId: BeatId,
  role: z.enum(BEAT_ROLES),
  headline: AccentText.optional(),
  subtitle: z.string().min(1).max(160).optional(),
  lines: z.array(z.string().min(1).max(120)).min(1).max(6).optional(),
  cards: CardsRowPropsSchema.shape.cards.optional(),
  diagram: NodeDiagramPropsSchema.omit({ avoidCorner: true }).optional(),
  rings: RingsBeatSchema.optional(),
  /** edit-input.v2: silence after the beat's last word in ms (any role). */
  holdMs: z.int().min(0).max(10000).optional(),
  /** edit-input.v2, graphic roles: "none" draws no presenter bubble on this beat's scene(s). */
  bubble: z.enum(["auto", "none"]).optional(),
  /** edit-input.v2, graphic roles except "diagram": the scene tone ("light" when omitted) and a short section label (drawn in capitals). */
  tone: CardsRowPropsSchema.shape.tone,
  kicker: CardsRowPropsSchema.shape.kicker,
  /** Only on the first beat; shown on the very first scene. */
  lowerThird: LowerThirdPropsSchema.optional(),
});

const FIELDS = ["headline", "subtitle", "lines", "cards", "diagram", "rings"] as const;
type Field = (typeof FIELDS)[number];
const V2_BEAT_FIELDS = ["rings", "holdMs", "bubble"] as const;

/** Which content fields each role needs and may use; anything else is rejected instead of silently ignored. */
const ROLE_FIELDS: Record<BeatRole, { required: readonly Field[]; optional: readonly Field[] }> = {
  hook: { required: [], optional: [] },
  explain: { required: [], optional: [] },
  "section-title": { required: ["headline"], optional: ["subtitle"] },
  outro: { required: ["headline"], optional: ["subtitle"] },
  statement: { required: ["lines"], optional: ["headline"] },
  list: { required: ["cards"], optional: ["headline"] },
  recap: { required: ["cards"], optional: ["headline"] },
  diagram: { required: ["diagram"], optional: ["headline"] },
  rings: { required: ["rings"], optional: [] },
};

export const EditInputSchema = z
  .strictObject({
    schema: z.literal([EDIT_INPUT_SCHEMA, EDIT_INPUT_SCHEMA_V2]),
    inputId: InputId,
    title: z.string().min(1).max(120),
    language: z.string().min(2).max(16),
    origin: z.enum(["illustrative-sample", "owner-provided", "fixture", "derived"]),
    presenter: z.strictObject({ mode: z.enum(["placeholder", "clip"]), clipPath: FilePath.optional(), label: z.string().min(1).max(80).optional() }),
    narration: z.strictObject({ wavPath: FilePath, wordsPath: FilePath }),
    music: z.strictObject({ wavPath: FilePath }).optional(),
    canvas: CanvasSchema.optional(),
    beats: z.array(BeatSchema).min(1).max(200),
  })
  .superRefine((input, ctx) => {
    const seen = new Set<string>();
    input.beats.forEach((beat, index) => {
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
      if (input.schema === EDIT_INPUT_SCHEMA) {
        for (const field of V2_BEAT_FIELDS) {
          if (beat[field] !== undefined) ctx.addIssue({ code: "custom", message: `"${field}" needs schema "${EDIT_INPUT_SCHEMA_V2}"`, path: [...path, field] });
        }
        if (beat.role === "rings") ctx.addIssue({ code: "custom", message: `role "rings" needs schema "${EDIT_INPUT_SCHEMA_V2}"`, path: [...path, "role"] });
      }
      if (beat.bubble !== undefined && !GRAPHIC_ROLES.includes(beat.role)) ctx.addIssue({ code: "custom", message: `"bubble" only applies to graphic roles, not "${beat.role}"`, path: [...path, "bubble"] });
      for (const field of ["tone", "kicker"] as const) {
        if (beat[field] === undefined) continue;
        if (input.schema === EDIT_INPUT_SCHEMA) ctx.addIssue({ code: "custom", message: `"${field}" needs schema "${EDIT_INPUT_SCHEMA_V2}"`, path: [...path, field] });
        else if (!GRAPHIC_ROLES.includes(beat.role)) ctx.addIssue({ code: "custom", message: `"${field}" only applies to graphic roles, not "${beat.role}"`, path: [...path, field] });
        else if (beat.role === "diagram") ctx.addIssue({ code: "custom", message: `"${field}" is not supported on role "diagram" yet (the node diagram has no ${field})`, path: [...path, field] });
      }
    });
    if (input.presenter.mode === "clip" && input.presenter.clipPath === undefined) {
      ctx.addIssue({ code: "custom", message: 'presenter.mode "clip" needs presenter.clipPath', path: ["presenter", "clipPath"] });
    }
  });

export type EditInput = z.infer<typeof EditInputSchema>;

export function formatIssues(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
}

export function parseEditInput(value: unknown): EditInput {
  const result = EditInputSchema.safeParse(value);
  if (!result.success) throw new Error(`invalid edit-input (${EDIT_INPUT_SCHEMA} or ${EDIT_INPUT_SCHEMA_V2}): ${formatIssues(result.error)}`);
  return result.data;
}

export interface LoadedEditInput {
  input: EditInput;
  file: string;
  /** Absolute paths, resolved against the edit-input file's folder. */
  wavPath: string;
  wordsPath: string;
  musicPath?: string;
  clipPath?: string;
}

export async function loadEditInput(file: string): Promise<LoadedEditInput> {
  const absolute = resolve(file);
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(absolute, "utf8"));
  } catch (error) {
    throw new Error(`cannot read ${absolute}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const input = parseEditInput(raw);
  const dir = dirname(absolute);
  return {
    input,
    file: absolute,
    wavPath: resolve(dir, input.narration.wavPath),
    wordsPath: resolve(dir, input.narration.wordsPath),
    ...(input.music !== undefined ? { musicPath: resolve(dir, input.music.wavPath) } : {}),
    ...(input.presenter.clipPath !== undefined ? { clipPath: resolve(dir, input.presenter.clipPath) } : {}),
  };
}
