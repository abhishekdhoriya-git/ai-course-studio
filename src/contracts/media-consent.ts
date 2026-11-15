import { z } from "zod";
import { Id, IsoTimestamp, Text } from "./common.js";

export const MEDIA_CONSENT_VERSION = "media-consent.v1";

export const DEFAULT_MEDIA_BUDGET_CENTS = 2500;

/**
 * The owner's written consent for paid, AI-generated voice and presenter media, plus the most the tool may spend on it.
 * Each confirmation is the literal `true`, so a blank or half-filled template does not parse and no paid call can start from it.
 */
export const MediaConsentSchema = z.strictObject({
  schemaVersion: z.literal(MEDIA_CONSENT_VERSION),
  consentId: Id,
  owner: z.strictObject({ name: Text(120) }),
  /** When the owner confirmed the statements below. */
  confirmedAt: IsoTimestamp,
  voice: z.strictObject({
    provider: z.literal("elevenlabs"),
    voiceId: Text(100),
    relationship: z.enum(["own", "licensed"]),
    licenceNote: Text(300).optional(),
  }),
  confirmations: z.strictObject({
    voiceIsOwnOrLicensed: z.literal(true, { error: "the owner must confirm the voice id is their own or licensed to them" }),
    consentToCloneLikeness: z.literal(true, { error: "the owner must consent to their likeness being cloned" }),
    consentToPublishAiGeneratedContent: z.literal(true, { error: "the owner must consent to publishing AI-generated content" }),
  }),
  /** The label shown on the presenter so viewers can tell the video is AI-generated. */
  aiDisclosure: z.strictObject({ label: Text(80).min(8) }),
  budget: z.strictObject({
    currency: z.literal("USD"),
    /** The most all paid media calls together may cost, in US cents. The owner may change it. */
    ceilingCents: z.int().min(1).max(10_000_000).default(DEFAULT_MEDIA_BUDGET_CENTS),
  }),
});

export type MediaConsent = z.infer<typeof MediaConsentSchema>;
