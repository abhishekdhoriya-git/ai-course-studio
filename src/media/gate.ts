import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { parseContract } from "../contracts/registry.js";
import type { MediaConsent } from "../contracts/media-consent.js";
import { MEDIA_CONSENT_V2_VERSION, type MediaConsentV2 } from "../contracts/media-consent-v2.js";
import { ContractValidationError } from "../core/errors.js";
import { errorMessage } from "../core/redact.js";

export const SPEND_LOG_VERSION = "media-spend.v1";

export type MediaProvider = "elevenlabs" | "heygen";

/** Names of the environment variables the keys are read from. They are never stored, logged or written anywhere. */
export const KEY_VARIABLE: Record<MediaProvider, string> = { elevenlabs: "ELEVENLABS_API_KEY", heygen: "HEYGEN_API_KEY" };

const SpendLog = z.strictObject({
  schemaVersion: z.literal(SPEND_LOG_VERSION),
  entries: z.array(z.strictObject({ at: z.string(), provider: z.enum(["elevenlabs", "heygen"]), cents: z.number().min(0), note: z.string().max(200) })),
});
type SpendLog = z.infer<typeof SpendLog>;

export function readSpend(file: string): SpendLog & { totalCents: number } {
  const log: SpendLog = existsSync(file) ? SpendLog.parse(JSON.parse(readFileSync(file, "utf8"))) : { schemaVersion: SPEND_LOG_VERSION, entries: [] };
  return { ...log, totalCents: log.entries.reduce((sum, entry) => sum + entry.cents, 0) };
}

/** Records money as committed before the paid call starts, so an interrupted call still counts against the ceiling. */
export function reserveSpend(file: string, entry: { provider: MediaProvider; cents: number; note: string; at: Date }): void {
  const log = readSpend(file);
  mkdirSync(path.dirname(file), { recursive: true });
  const next: SpendLog = { schemaVersion: SPEND_LOG_VERSION, entries: [...log.entries, { at: entry.at.toISOString(), provider: entry.provider, cents: entry.cents, note: entry.note.slice(0, 200) }] };
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
}

export type Loaded<T> = { ok: true; value: T } | { ok: false; problem: string };

/** Either version of the owner's consent record; both carry the voice, the confirmations and the AI-disclosure label. */
export type AnyMediaConsent = MediaConsent | MediaConsentV2;

/** The paid-media ceiling in US cents, or null when the record carries no budget (a local-voice-only v2 record). */
export const ceilingOf = (consent: AnyMediaConsent): number | null => consent.budget?.ceilingCents ?? null;

export function loadConsent(file: string): Loaded<AnyMediaConsent> {
  if (!existsSync(file)) return { ok: false, problem: `There is no consent file at ${file}.` };
  try {
    const json = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as { schemaVersion?: unknown };
    return { ok: true, value: json.schemaVersion === MEDIA_CONSENT_V2_VERSION ? parseContract("media-consent-v2", json) : parseContract("media-consent", json) };
  } catch (error) {
    if (error instanceof ContractValidationError) return { ok: false, problem: `The consent file ${file} is not valid: ${error.issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ")}` };
    return { ok: false, problem: `The consent file ${file} cannot be read: ${errorMessage(error)}` };
  }
}

export interface GateInput {
  provider: MediaProvider;
  consentFile: string;
  spendFile: string;
  env: NodeJS.ProcessEnv;
  estimateCents: number;
}

export type GateResult =
  | { ok: true; consent: AnyMediaConsent; apiKey: string; remainingCents: number; ceilingCents: number }
  | { ok: false; code: "consent-missing" | "key-missing" | "budget-exceeded"; message: string; remedy: string };

/**
 * Every paid call goes through here first and fails closed: it needs a valid consent record, the provider's key in the
 * environment, and enough of the budget ceiling left for the estimated cost. Nothing here makes a network call.
 */
export function checkPaidCall(input: GateInput): GateResult {
  const consent = loadConsent(input.consentFile);
  if (!consent.ok) return { ok: false, code: "consent-missing", message: consent.problem, remedy: "Fill in the media consent file (see the README, Real voice and presenter) with every confirmation set to true." };
  const variable = KEY_VARIABLE[input.provider];
  const apiKey = (input.env[variable] ?? "").trim();
  if (apiKey === "") return { ok: false, code: "key-missing", message: `${variable} is not set in the environment.`, remedy: `Set ${variable} in your user environment (outside the repository) and open a new terminal.` };
  const ceilingCents = ceilingOf(consent.value);
  if (ceilingCents === null) {
    return { ok: false, code: "budget-exceeded", message: `The consent record has no media budget, so no paid ${input.provider} call can run.`, remedy: "Add a budget (budget.ceilingCents) to the consent record if you accept paid calls; the local Voicebox voice never needs one." };
  }
  const remainingCents = ceilingCents - readSpend(input.spendFile).totalCents;
  if (input.estimateCents > remainingCents) {
    return {
      ok: false,
      code: "budget-exceeded",
      message: `The ${input.provider} call is estimated at ${input.estimateCents} cents but only ${Math.max(0, remainingCents)} of the ${ceilingCents}-cent media budget remain.`,
      remedy: "Raise budget.ceilingCents in the consent file if you accept the cost, or shorten the work.",
    };
  }
  return { ok: true, consent: consent.value, apiKey, remainingCents, ceilingCents };
}

export type LocalVoiceGate = { ok: true; consent: MediaConsentV2 } | { ok: false; message: string; remedy: string };

/**
 * The local voice costs nothing and needs no key or budget, but it clones a person's voice, so it still fails closed without the
 * owner's media-consent.v2 record: confirmations all true, the AI-disclosure label, and a record that names this very profile.
 */
export function checkLocalVoice(input: { consentFile: string; profileId: string }): LocalVoiceGate {
  const remedy = "Fill in a media-consent.v2 record for the local voice (examples/media-consent-v2.local-voice.template.json) with every confirmation set to true and the Voicebox profile id.";
  const consent = loadConsent(input.consentFile);
  if (!consent.ok) return { ok: false, message: consent.problem, remedy };
  if (consent.value.schemaVersion !== MEDIA_CONSENT_V2_VERSION) return { ok: false, message: "The consent file is media-consent.v1, which covers only the paid ElevenLabs voice, not a local cloned voice.", remedy };
  if (consent.value.voice.provider !== "voicebox") return { ok: false, message: `The consent file covers the ${consent.value.voice.provider} voice, not a local Voicebox voice.`, remedy };
  if (consent.value.voice.voiceId !== input.profileId) return { ok: false, message: "The consent file names a different Voicebox profile id than the one in use.", remedy: "Set voice.voiceId in the consent file to the profile id in VOICEBOX_PROFILE_ID, or fix VOICEBOX_PROFILE_ID." };
  return { ok: true, consent: consent.value };
}
