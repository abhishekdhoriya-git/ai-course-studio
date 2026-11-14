import { z } from "zod";

/** Word-level timing for one narration track, as written by `kit tts` and read by the engine's caption builder. */
export const CAPTION_WORDS_SCHEMA = "caption-words.v1" as const;

const ms = z.number().int().nonnegative();

export const CaptionWordSchema = z
  .object({ text: z.string().min(1), startMs: ms, endMs: ms })
  .refine((word) => word.endMs >= word.startMs, { message: "word endMs must not be before startMs" });

export const CaptionBeatSchema = z
  .object({ beatId: z.string().min(1), startMs: ms, endMs: ms, text: z.string() })
  .refine((beat) => beat.endMs >= beat.startMs, { message: "beat endMs must not be before startMs" });

export const CaptionWordsSchema = z
  .object({
    schema: z.literal(CAPTION_WORDS_SCHEMA),
    language: z.string().min(2),
    durationMs: ms,
    words: z.array(CaptionWordSchema),
    beats: z.array(CaptionBeatSchema),
  })
  .refine((doc) => doc.words.every((word, i) => i === 0 || word.startMs >= (doc.words[i - 1]?.startMs ?? 0)), { message: "words must be ordered by startMs" })
  .refine((doc) => doc.words.every((word) => word.endMs <= doc.durationMs), { message: "every word must end within durationMs" })
  .refine((doc) => doc.beats.every((beat, i) => beat.endMs <= doc.durationMs && (i === 0 || beat.startMs >= (doc.beats[i - 1]?.endMs ?? 0))), {
    message: "beats must be ordered, non-overlapping and within durationMs",
  })
  .refine((doc) => new Set(doc.beats.map((beat) => beat.beatId)).size === doc.beats.length, { message: "beatId values must be unique" });

export type CaptionWord = z.infer<typeof CaptionWordSchema>;
export type CaptionBeat = z.infer<typeof CaptionBeatSchema>;
export type CaptionWords = z.infer<typeof CaptionWordsSchema>;

export function parseCaptionWords(value: unknown): CaptionWords {
  return CaptionWordsSchema.parse(value);
}
