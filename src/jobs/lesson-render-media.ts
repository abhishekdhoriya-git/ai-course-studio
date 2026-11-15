import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { parseContract } from "../contracts/registry.js";
import type { PresenterProfile } from "../contracts/presenter.js";
import { ContractValidationError, UsageError } from "../core/errors.js";
import { errorMessage } from "../core/redact.js";
import { canonicalJson } from "../core/canonical.js";
import { CAPTION_WORDS_VERSION, buildTtsBeats, plannedCaptionWords } from "../lesson/storyboard.js";
import type { JobDefinition, StepContext, StepDefinition, StepOutcome } from "../ledger/job-types.js";
import type { JobRow } from "../ledger/ledger.js";
import type { Studio } from "../ledger/studio.js";
import {
  DEFAULT_ELEVENLABS_CENTS_PER_1K_CHARS,
  ELEVENLABS_MODEL_ID,
  ELEVENLABS_VOICE_ID,
  ProviderError,
  estimateNarration,
  synthesizeNarration,
  type Alignment,
  type HttpFetch,
} from "../media/elevenlabs.js";
import { checkPaidCall, loadConsent, readSpend, reserveSpend, type GateResult } from "../media/gate.js";
import { DEFAULT_HEYGEN_CENTS_PER_SECOND, estimatePresenter, heygenProvider } from "../media/presenter.js";
import {
  PRESENTER_VERSION,
  type LessonRenderDependencies,
  NarrationDocument,
  PlanDocument,
  checkStep,
  createLessonRenderJob,
  jsonBytes,
  kitProblem,
  loadLesson,
  narrateStep,
  output,
  parseInput,
  planStep,
  readArtifactJson,
  refOf,
  register,
  renderStep,
  setup,
  KIT_REMEDY,
  runKitCommand,
  type CreateLessonRenderInput,
} from "./lesson-render.js";

export const LESSON_RENDER_MEDIA_KIND = "lesson-render-media";
export const PLACEHOLDER_LABEL = "Placeholder presenter - not a real person";
const DRY_RUN_VERSION = "lesson-render-media-dry-run.v1";
const PAUSE_MS = 300;

export interface MediaDependencies extends LessonRenderDependencies {
  fetch: HttpFetch;
  env: NodeJS.ProcessEnv;
  sleep?: (milliseconds: number) => Promise<void>;
  baseUrls?: { elevenlabs?: string; heygen?: string };
}

const MediaFields = z.strictObject({
  consentFile: z.string().min(1),
  presenterProfileFile: z.string().min(1),
  spendFile: z.string().min(1),
  requireReal: z.boolean(),
  elevenlabsCentsPer1k: z.number().positive(),
  heygenCentsPerSecond: z.number().positive(),
  heygenEngine: z.string().min(1).optional(),
});
type MediaFields = z.infer<typeof MediaFields>;

const mediaOf = (job: JobRow): MediaFields => MediaFields.loose().parse(job.input);

export interface CreateLessonRenderMediaInput extends CreateLessonRenderInput {
  consentFile: string;
  presenterProfileFile: string;
  spendFile?: string;
  homeDir: string;
  requireReal?: boolean;
  elevenlabsCentsPer1k?: number;
  heygenCentsPerSecond?: number;
  heygenEngine?: string;
}

/** A new job (and so a new revision for the review gate) that uses the real voice and presenter when they are ready. */
export function createLessonRenderMediaJob(studio: Studio, input: CreateLessonRenderMediaInput): JobRow {
  const fields = MediaFields.safeParse({
    consentFile: path.resolve(input.consentFile),
    presenterProfileFile: path.resolve(input.presenterProfileFile),
    spendFile: path.resolve(input.spendFile ?? path.join(input.homeDir, "media-spend.json")),
    requireReal: input.requireReal ?? false,
    elevenlabsCentsPer1k: input.elevenlabsCentsPer1k ?? DEFAULT_ELEVENLABS_CENTS_PER_1K_CHARS,
    heygenCentsPerSecond: input.heygenCentsPerSecond ?? DEFAULT_HEYGEN_CENTS_PER_SECOND,
    ...(input.heygenEngine === undefined ? {} : { heygenEngine: input.heygenEngine }),
  });
  if (!fields.success) throw new UsageError(`Invalid media settings: ${fields.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`);
  return createLessonRenderJob(studio, input, { kind: LESSON_RENDER_MEDIA_KIND, titlePrefix: "Lesson render with real voice and presenter", extraInput: fields.data });
}

interface Beat {
  beatId: string;
  text: string;
  holdMs?: number | undefined;
}

const planHash = (beats: readonly Beat[], media: MediaFields): string =>
  createHash("sha256")
    .update(canonicalJson({ beats, voiceId: ELEVENLABS_VOICE_ID, modelId: ELEVENLABS_MODEL_ID, rates: [media.elevenlabsCentsPer1k, media.heygenCentsPerSecond], engine: media.heygenEngine ?? null }))
    .digest("hex");

const receiptFile = (workDir: string): string => path.join(workDir, "media", "dry-run.json");

const Receipt = z.looseObject({ schemaVersion: z.literal(DRY_RUN_VERSION), planHash: z.string() });

export interface DryRunReport {
  jobId: string;
  characters: number;
  beats: number;
  voiceId: string;
  narrationCents: number;
  presenterSecondsEstimate: number;
  presenterCents: number;
  totalCents: number;
  ceilingCents: number | null;
  spentCents: number;
  remainingCents: number | null;
  withinBudget: boolean | null;
  consent: string;
  keys: { ELEVENLABS_API_KEY: boolean; HEYGEN_API_KEY: boolean };
  presenterProfile: string;
  receipt: string;
}

/**
 * Costs nothing and calls no provider: counts the characters of the frozen narration, estimates both bills, reports what is
 * still missing (consent, keys, presenter profile), and writes the receipt a paid run requires.
 */
export function dryRunMedia(studio: Studio, job: JobRow, env: NodeJS.ProcessEnv, now: Date): DryRunReport {
  const input = parseInput(job);
  const media = mediaOf(job);
  const { pkg, plan, classes } = loadLesson(studio.artifacts, input);
  const beats: Beat[] = buildTtsBeats(pkg, plan);
  const narration = estimateNarration(beats, media.elevenlabsCentsPer1k);
  const seconds = Math.ceil((plannedCaptionWords(pkg, plan, classes).durationMs + 1500) / 1000);
  const presenter = estimatePresenter(seconds, media.heygenCentsPerSecond);
  const consent = loadConsent(media.consentFile);
  const spent = readSpend(media.spendFile).totalCents;
  const ceiling = consent.ok ? consent.value.budget.ceilingCents : null;
  const total = narration.estimatedCents + presenter.estimatedCents;
  const profile = loadProfile(media.presenterProfileFile);
  const report: DryRunReport = {
    jobId: job.jobId,
    characters: narration.characters,
    beats: narration.beats,
    voiceId: ELEVENLABS_VOICE_ID,
    narrationCents: narration.estimatedCents,
    presenterSecondsEstimate: seconds,
    presenterCents: presenter.estimatedCents,
    totalCents: total,
    ceilingCents: ceiling,
    spentCents: spent,
    remainingCents: ceiling === null ? null : ceiling - spent,
    withinBudget: ceiling === null ? null : total <= ceiling - spent,
    consent: consent.ok ? "valid" : consent.problem,
    keys: { ELEVENLABS_API_KEY: (env["ELEVENLABS_API_KEY"] ?? "").trim() !== "", HEYGEN_API_KEY: (env["HEYGEN_API_KEY"] ?? "").trim() !== "" },
    presenterProfile: profile.ok ? "ready" : profile.problem,
    receipt: receiptFile(input.workDir),
  };
  mkdirSync(path.dirname(report.receipt), { recursive: true });
  writeFileSync(report.receipt, `${JSON.stringify({ schemaVersion: DRY_RUN_VERSION, planHash: planHash(beats, media), createdAt: now.toISOString(), ...report }, null, 2)}\n`);
  return report;
}

type ProfileResult = { ok: true; profile: PresenterProfile } | { ok: false; problem: string };

/** The presenter must be a `ready` presenter-profile.v1: the contract itself refuses ready without a provider-verified identity. */
function loadProfile(file: string): ProfileResult {
  if (!existsSync(file)) return { ok: false, problem: `There is no presenter profile at ${file}.` };
  try {
    const profile = parseContract("presenter-profile", JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")));
    if (profile.appearance.state !== "ready" || profile.appearance.providerAvatarId === undefined) return { ok: false, problem: `The presenter's appearance is "${profile.appearance.state}", not ready.` };
    if (profile.identityVerification.state !== "verified") return { ok: false, problem: "The presenter's identity is not verified." };
    if (profile.voice.state === "ready" && profile.voice.providerVoiceId !== ELEVENLABS_VOICE_ID) return { ok: false, problem: "The presenter profile names a different voice id than the one in use." };
    return { ok: true, profile };
  } catch (error) {
    if (error instanceof ContractValidationError) return { ok: false, problem: `The presenter profile is not valid: ${error.issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ")}` };
    return { ok: false, problem: `The presenter profile cannot be read: ${errorMessage(error)}` };
  }
}

/** The plan step for this variant: the same plan, but its origin is not marked a sample (that depends on what is real later). */
const mediaPlanStep: StepDefinition = {
  ...planStep,
  implVersion: "2-media",
  async run(context, inputs): Promise<StepOutcome> {
    const outcome = await planStep.run(context, inputs);
    if (outcome.status !== "succeeded" || outcome.artifact.content.type !== "json") return outcome;
    const value = outcome.artifact.content.value as PlanDocument;
    return { status: "succeeded", artifact: { ...outcome.artifact, origin: "derived", content: { type: "json", value: { ...value, editInput: { ...value.editInput, origin: "derived" } } } } };
  },
};

const receiptProblem = (job: JobRow, beats: readonly Beat[]): string | undefined => {
  const input = parseInput(job);
  const file = receiptFile(input.workDir);
  if (!existsSync(file)) return `No dry run has been done for this job (run: media dry-run ${job.jobId}).`;
  const receipt = Receipt.safeParse(JSON.parse(readFileSync(file, "utf8")));
  return receipt.success && receipt.data.planHash === planHash(beats, mediaOf(job)) ? undefined : `The dry run for this job is out of date (run: media dry-run ${job.jobId} again).`;
};

const unavailable = (gate: Extract<GateResult, { ok: false }>): string => `${gate.message} ${gate.remedy}`;

/** Runs the local placeholder instead, clearly labelled, unless the job was created to require the real thing. */
async function narrateFallback(deps: MediaDependencies, context: StepContext, reason: string, requireReal: boolean): Promise<StepOutcome> {
  if (requireReal) return setup("media-not-ready", `Real narration is required but not available: ${reason}`, "Fix the above and run the job again, or create the job without --require-real to fall back to the labelled placeholder voice.");
  const outcome = await narrateStep(deps).run(context, undefined);
  if (outcome.status !== "succeeded" || outcome.artifact.content.type !== "json") return outcome;
  const value = NarrationDocument.parse(outcome.artifact.content.value);
  return { status: "succeeded", artifact: { ...outcome.artifact, label: "Narration and music (placeholder voice, local; real voice not used)", content: { type: "json", value: { ...value, fallbackReason: reason } } } };
}

function narrateMediaStep(deps: MediaDependencies): StepDefinition {
  return {
    name: "narrate",
    implVersion: "2-media",
    // Calls a billable service when everything is ready; a failure after that point may have cost money, so it is never repeated unasked.
    effects: "external",
    reuse: "job-only",
    reads: ["plan"],
    usesJobInputs: false,
    inputs: ({ job }) => {
      const { voice, rate } = parseInput(job);
      const media = mediaOf(job);
      return { voice, rate, pauseMs: PAUSE_MS, voiceId: ELEVENLABS_VOICE_ID, modelId: ELEVENLABS_MODEL_ID, requireReal: media.requireReal, elevenlabsCentsPer1k: media.elevenlabsCentsPer1k };
    },
    async run(context): Promise<StepOutcome> {
      const input = parseInput(context.job);
      const media = mediaOf(context.job);
      const plan = PlanDocument.parse(readArtifactJson(context.artifacts, output(context.outputs, "plan")));
      const beats: Beat[] = plan.ttsBeats;
      const fallback = (reason: string) => narrateFallback(deps, context, reason, media.requireReal);

      const missingKit = kitProblem(input.kitDir);
      if (missingKit !== undefined) return setup("kit-not-installed", missingKit, KIT_REMEDY);
      const stale = receiptProblem(context.job, beats);
      if (stale !== undefined) return fallback(stale);
      const estimate = estimateNarration(beats, media.elevenlabsCentsPer1k);
      const gate = checkPaidCall({ provider: "elevenlabs", consentFile: media.consentFile, spendFile: media.spendFile, env: deps.env, estimateCents: estimate.estimatedCents });
      if (!gate.ok) return fallback(unavailable(gate));
      if (gate.consent.voice.voiceId !== ELEVENLABS_VOICE_ID) return fallback(`The consent file covers voice ${gate.consent.voice.voiceId}, not ${ELEVENLABS_VOICE_ID}.`);

      const source = path.join(input.workDir, "source");
      const cacheDir = path.join(input.workDir, "media", "elevenlabs-cache");
      mkdirSync(source, { recursive: true });
      mkdirSync(cacheDir, { recursive: true });
      let remaining = gate.remainingCents;
      try {
        const synthesis = await synthesizeNarration({
          apiKey: gate.apiKey,
          fetch: deps.fetch,
          beats,
          language: "en",
          pauseMs: PAUSE_MS,
          env: deps.env,
          ...(deps.baseUrls?.elevenlabs === undefined ? {} : { baseUrl: deps.baseUrls.elevenlabs }),
          cache: {
            read: (key) => {
              const file = path.join(cacheDir, `${key}.json`);
              if (!existsSync(file)) return undefined;
              const saved = JSON.parse(readFileSync(file, "utf8")) as { pcm: string; alignment: Alignment };
              return { pcm: Buffer.from(saved.pcm, "base64"), alignment: saved.alignment };
            },
            write: (key, value) => writeFileSync(path.join(cacheDir, `${key}.json`), JSON.stringify({ pcm: value.pcm.toString("base64"), alignment: value.alignment })),
          },
          beforeBeat: (beat) => {
            const cents = estimateNarration([beat], media.elevenlabsCentsPer1k).estimatedCents;
            if (cents > remaining) throw new ProviderError(`The media budget is used up before beat ${beat.beatId}.`, true);
            reserveSpend(media.spendFile, { provider: "elevenlabs", cents, note: `narration beat ${beat.beatId} (${beat.text.length} characters)`, at: context.now() });
            remaining -= cents;
          },
        });
        const expected = beats.map((beat) => beat.beatId);
        if (synthesis.words.beats.length !== expected.length || synthesis.words.beats.some((beat, index) => beat.beatId !== expected[index])) {
          return { status: "failed", code: "words-mismatch", message: `The aligned words do not cover the planned beats [${expected.join(", ")}].`, retryable: false, effectUncertain: false };
        }
        writeFileSync(path.join(source, "narration.wav"), synthesis.wav);
        writeFileSync(path.join(source, "words.json"), jsonBytes(synthesis.words));
        const scratch = path.join(input.workDir, "scratch");
        mkdirSync(scratch, { recursive: true });
        const music = await runKitCommand(deps, input, ["music", "--out", path.join(source, "music.wav"), "--seconds", String(plan.music.seconds), "--bpm", String(plan.music.bpm), "--seed", String(plan.music.seed)]);
        if (music.status !== 0 || !existsSync(path.join(source, "music.wav"))) {
          return { status: "failed", code: "kit-music-failed", message: `kit music exited ${music.status}: ${music.stderr.trim().slice(-300)}`, retryable: true, effectUncertain: true };
        }

        const voiceLabel = `Narration in the owner's ElevenLabs voice (${ELEVENLABS_VOICE_ID})`;
        const narration = register(context, "narrate", { bytes: synthesis.wav, kind: "audio", mediaType: "audio/wav", label: voiceLabel, origin: "provider-generated", provider: { name: "elevenlabs", model: ELEVENLABS_MODEL_ID } });
        const words = register(context, "narrate", { bytes: jsonBytes(synthesis.words), kind: "other", mediaType: "application/json", label: `Narration word timings from ElevenLabs alignment (${CAPTION_WORDS_VERSION})`, origin: "derived" });
        const bed = register(context, "narrate", { bytes: readFileSync(path.join(source, "music.wav")), kind: "audio", mediaType: "audio/wav", label: "Procedural music bed (kit synthesiser)", origin: "derived" });
        const document: NarrationDocument = {
          schemaVersion: "lesson-render-narration.v1",
          voice: `elevenlabs:${ELEVENLABS_VOICE_ID}`,
          rate: 0,
          pauseMs: PAUSE_MS,
          durationMs: synthesis.words.durationMs,
          narration: refOf(narration),
          words: refOf(words),
          music: refOf(bed),
          provider: "elevenlabs",
        };
        return {
          status: "succeeded",
          artifact: { kind: "other", content: { type: "json", value: document }, origin: "provider-generated", provider: { name: "elevenlabs", model: ELEVENLABS_MODEL_ID }, label: "Narration and music (ElevenLabs voice)" },
        };
      } catch (error) {
        if (error instanceof ProviderError) {
          return { status: "failed", code: "elevenlabs-failed", message: error.message, retryable: true, ...(error.beforeEffect ? { effectUncertain: false } : {}) };
        }
        return { status: "failed", code: "narration-failed", message: errorMessage(error, deps.env), retryable: true };
      }
    },
  };
}

const placeholderDocument = (reason: string) => ({ schemaVersion: PRESENTER_VERSION, mode: "placeholder" as const, label: PLACEHOLDER_LABEL, fallbackReason: reason });

function presenterStep(deps: MediaDependencies): StepDefinition {
  return {
    name: "presenter",
    implVersion: "1",
    effects: "external",
    reuse: "job-only",
    reads: ["plan", "narrate"],
    usesJobInputs: false,
    inputs: ({ job }) => {
      const media = mediaOf(job);
      return { requireReal: media.requireReal, heygenCentsPerSecond: media.heygenCentsPerSecond, engine: media.heygenEngine ?? null, label: "presenter-clip.v1" };
    },
    async run(context): Promise<StepOutcome> {
      const media = mediaOf(context.job);
      const { artifacts } = context;
      const fallback = (reason: string): StepOutcome =>
        media.requireReal
          ? setup("media-not-ready", `A real presenter is required but not available: ${reason}`, "Fix the above and run the job again, or create the job without --require-real to fall back to the labelled placeholder presenter.")
          : { status: "succeeded", artifact: { kind: "other", content: { type: "json", value: placeholderDocument(reason) }, origin: "illustrative-sample", label: "Presenter: labelled placeholder (real presenter not used)" } };

      const narration = NarrationDocument.parse(readArtifactJson(artifacts, output(context.outputs, "narrate")));
      if (narration.provider === undefined) return fallback("The narration is the placeholder voice, so no presenter clip was paid for.");
      const profile = loadProfile(media.presenterProfileFile);
      if (!profile.ok) return fallback(profile.problem);
      const seconds = Math.ceil(narration.durationMs / 1000) + 1;
      const estimate = estimatePresenter(seconds, media.heygenCentsPerSecond);
      const gate = checkPaidCall({ provider: "heygen", consentFile: media.consentFile, spendFile: media.spendFile, env: deps.env, estimateCents: estimate.estimatedCents });
      if (!gate.ok) return fallback(unavailable(gate));

      const provider = heygenProvider({
        apiKey: gate.apiKey,
        avatarId: profile.profile.appearance.providerAvatarId as string,
        fetch: deps.fetch,
        centsPerSecond: media.heygenCentsPerSecond,
        env: deps.env,
        ...(media.heygenEngine === undefined ? {} : { engine: media.heygenEngine }),
        ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
        ...(deps.baseUrls?.heygen === undefined ? {} : { baseUrl: deps.baseUrls.heygen }),
      });
      reserveSpend(media.spendFile, { provider: "heygen", cents: estimate.estimatedCents, note: `presenter clip, about ${seconds} s`, at: context.now() });
      try {
        const clip = await provider.generate({ audio: artifacts.readBytes(narration.narration.artifactId), mediaType: "audio/wav", durationSeconds: seconds });
        const record = register(context, "presenter", {
          bytes: clip.video,
          kind: "video",
          mediaType: "video/mp4",
          label: "Presenter clip (HeyGen, AI-generated likeness of the owner)",
          origin: "provider-generated",
          provider: { name: "heygen", jobRef: clip.providerRef },
        });
        const document = { schemaVersion: PRESENTER_VERSION, mode: "clip" as const, label: gate.consent.aiDisclosure.label, provider: "heygen", providerRef: clip.providerRef, clip: refOf(record) };
        return { status: "succeeded", artifact: { kind: "other", content: { type: "json", value: document }, origin: "provider-generated", provider: { name: "heygen", jobRef: clip.providerRef }, label: "Presenter: HeyGen clip with AI disclosure label" } };
      } catch (error) {
        if (error instanceof ProviderError) return { status: "failed", code: "heygen-failed", message: error.message, retryable: true, ...(error.beforeEffect ? { effectUncertain: false } : {}) };
        return { status: "failed", code: "presenter-failed", message: errorMessage(error, deps.env), retryable: true };
      }
    },
  };
}

export function lessonRenderMediaJob(deps: MediaDependencies): JobDefinition {
  return {
    kind: LESSON_RENDER_MEDIA_KIND,
    steps: [mediaPlanStep, narrateMediaStep(deps), presenterStep(deps), renderStep(deps, true), checkStep(deps, true)],
    inputArtifacts: (job) => {
      const input = parseInput(job);
      return [
        { name: "lesson-package", artifactId: input.packageArtifactId },
        { name: "scene-plan", artifactId: input.scenePlanArtifactId },
        { name: "segment-classes", artifactId: input.classesArtifactId },
        { name: "style-spec", artifactId: input.styleArtifactId },
      ];
    },
  };
}
