import { z } from "zod";
import { Id, IsoTimestamp, Text } from "./common.js";

export const MEDIA_CONSENT_V2_VERSION = "media-consent.v2";

/**
 * The owner's written consent for AI-generated voice (and, when a paid presenter is used, presenter) media. It adds the
 * local `voicebox` voice provider to media-consent.v1: a voice cloned and synthesised on the owner's own machine costs nothing,
 * so it needs no budget and no provider key, but it still needs the owner's confirmation that the voice is theirs or licensed
 * and the AI-disclosure label. A paid provider (`elevenlabs`) still needs `budget`. Each confirmation is the literal `true`,
 * so a blank template does not parse and nothing can start from it.
 */
export const MediaConsentV2Schema = z
  .strictObject({
    schemaVersion: z.literal(MEDIA_CONSENT_V2_VERSION),
    consentId: Id,
    owner: z.strictObject({ name: Text(120) }),
    confirmedAt: IsoTimestamp,
    voice: z.strictObject({
      provider: z.enum(["voicebox", "elevenlabs"]),
      /** The Voicebox voice profile id, or the ElevenLabs voice id. */
      voiceId: Text(100),
      relationship: z.enum(["own", "licensed"]),
      licenceNote: Text(300).optional(),
    }),
    confirmations: z.strictObject({
      voiceIsOwnOrLicensed: z.literal(true, { error: "the owner must confirm the voice profile is their own or licensed to them" }),
      consentToCloneLikeness: z.literal(true, { error: "the owner must consent to their likeness being cloned" }),
      consentToPublishAiGeneratedContent: z.literal(true, { error: "the owner must consent to publishing AI-generated content" }),
    }),
    /** The label shown on screen so viewers can tell the video is AI-generated. */
    aiDisclosure: z.strictObject({ label: Text(80).min(8) }),
    /** The most all paid media calls together may cost, in US cents. Not needed for the local voice alone; a paid provider fails closed without it. */
    budget: z
      .strictObject({
        currency: z.literal("USD"),
        ceilingCents: z.int().min(1).max(10_000_000),
      })
      .optional(),
  })
  .refine((consent) => consent.voice.provider !== "elevenlabs" || consent.budget !== undefined, { path: ["budget"], error: "a paid voice provider needs a budget" });

export type MediaConsentV2 = z.infer<typeof MediaConsentV2Schema>;
