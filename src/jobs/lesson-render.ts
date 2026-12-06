import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { ArtifactKind, ArtifactRecord } from "../contracts/asset.js";
import { Id } from "../contracts/common.js";
import { parseContract } from "../contracts/registry.js";
import { canonicalJson, sha256Hex } from "../core/canonical.js";
import { ContractValidationError, UsageError } from "../core/errors.js";
import { errorMessage } from "../core/redact.js";
import { SegmentClassesSchema } from "../lesson/lesson.js";
import { allowedScreenLines, runLessonChecks, type LessonCheck } from "../lesson/render-checks.js";
import { CAPTION_WORDS_VERSION, buildEditInput, buildTtsBeats, checkScenePlan, parseScenePlan, renderStoryboard } from "../lesson/storyboard.js";
import type { ArtifactStore } from "../ledger/artifacts.js";
import { transaction } from "../ledger/db.js";
import type { JobDefinition, StepArtifact, StepContext, StepDefinition, StepOutcome } from "../ledger/job-types.js";
import type { JobRow } from "../ledger/ledger.js";
import type { Studio } from "../ledger/studio.js";

export const LESSON_RENDER_KIND = "lesson-render";
export const DEFAULT_VOICE = "Microsoft David Desktop";
export const DEFAULT_RATE = -1;
export const DEFAULT_MUSIC_SEED = 1;
export const DEFAULT_MUSIC_BPM = 90;

const PAUSE_MS = 300;
const MUSIC_SECONDS = 60;
const CANVAS = { width: 1920, height: 1080, fps: 30 } as const;
const PRESET_PARTS = ["presets", "ref-agents-course", "style-spec.json"] as const;
const PLAN_VERSION = "lesson-render-plan.v1";
const NARRATION_VERSION = "lesson-render-narration.v1";
const MANIFEST_VERSION = "lesson-render-manifest.v1";
const CHECKS_VERSION = "lesson-render-checks.v1";
const KEEP_OUTPUT_CHARS = 200_000;

export interface CommandResult {
  status: number;
  stdout: string;
  stderr: string;
}

export interface CommandOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
}

/** Runs one command on this machine. Production spawns it; tests pass a fake, so no Remotion, ffmpeg or SAPI voice is needed. */
export type CommandRunner = (command: string, args: readonly string[], options: CommandOptions) => Promise<CommandResult>;

/** Asynchronous on purpose: a render takes minutes, and the job runner must keep renewing its lease meanwhile. */
export const spawnRunner: CommandRunner = (command, args, { cwd, env }) =>
  new Promise<CommandResult>((resolve) => {
    let stdout = "";
    let stderr = "";
    const child = spawn(command, [...args], { cwd, env, windowsHide: true });
    child.stdout.on("data", (chunk: Buffer) => {
      stdout = (stdout + chunk.toString("utf8")).slice(-KEEP_OUTPUT_CHARS);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-KEEP_OUTPUT_CHARS);
    });
    child.on("error", (error) => resolve({ status: 1, stdout, stderr: `${stderr}${errorMessage(error)}` }));
    child.on("close", (code) => resolve({ status: code ?? 1, stdout, stderr }));
  });

export interface LessonRenderDependencies {
  run: CommandRunner;
}

const ArtifactId = z.string().regex(/^[a-f0-9]{64}$/);

export const JobInput = z.strictObject({
  lessonId: Id,
  packageArtifactId: ArtifactId,
  scenePlanArtifactId: ArtifactId,
  styleArtifactId: ArtifactId,
  classesArtifactId: ArtifactId,
  kitDir: z.string().min(1),
  workDir: z.string().min(1),
  voice: z.string().min(1).max(100),
  rate: z.int().min(-5).max(5),
  musicSeed: z.int().min(0).max(1_000_000),
  musicBpm: z.int().min(50).max(160),
  canvas: z.strictObject({ width: z.literal(CANVAS.width), height: z.literal(CANVAS.height), fps: z.literal(CANVAS.fps) }),
});
export type JobInput = z.infer<typeof JobInput>;

/** Loose on purpose: a job variant adds its own fields to the same input. */
export const parseInput = (job: JobRow): JobInput => JobInput.loose().parse(job.input);

export const PlanDocument = z.looseObject({
  schemaVersion: z.literal(PLAN_VERSION),
  lessonId: z.string(),
  inputId: z.string(),
  editInput: z.record(z.string(), z.unknown()),
  ttsBeats: z.array(z.strictObject({ beatId: z.string(), text: z.string(), holdMs: z.int().optional() })),
  storyboard: z.string(),
  music: z.strictObject({ seed: z.int(), bpm: z.int(), seconds: z.int() }),
});
export type PlanDocument = z.infer<typeof PlanDocument>;

export const ArtifactRef = z.strictObject({ artifactId: ArtifactId, kind: z.string(), mediaType: z.string(), byteLength: z.int(), origin: z.string(), label: z.string().optional() });
export const NarrationDocument = z.strictObject({
  schemaVersion: z.literal(NARRATION_VERSION),
  voice: z.string(),
  rate: z.int(),
  pauseMs: z.int(),
  durationMs: z.number(),
  narration: ArtifactRef,
  words: ArtifactRef,
  music: ArtifactRef,
  /** Set when a paid provider made the narration; absent for the local placeholder voice. */
  provider: z.string().optional(),
  fallbackReason: z.string().optional(),
});
export type NarrationDocument = z.infer<typeof NarrationDocument>;

const WordsDocument = z.looseObject({
  schema: z.literal(CAPTION_WORDS_VERSION),
  durationMs: z.number(),
  words: z.array(z.looseObject({ text: z.string(), startMs: z.number(), endMs: z.number() })),
  beats: z.array(z.looseObject({ beatId: z.string(), startMs: z.number(), endMs: z.number() })),
});

const KitJob = z.looseObject({
  timeline: z.record(z.string(), z.unknown()),
  audio: z.looseObject({ narrationDurationMs: z.number() }),
});

const KitChecks = z.array(z.looseObject({ name: z.string(), passed: z.boolean(), detail: z.string().optional() }));

export const newLessonRenderId = (): string => `${LESSON_RENDER_KIND}-${randomBytes(4).toString("hex")}`;

const kitFiles = (kitDir: string) => ({
  tsx: path.join(kitDir, "node_modules", "tsx", "dist", "cli.mjs"),
  main: path.join(kitDir, "src", "cli", "main.ts"),
  preset: path.join(kitDir, ...PRESET_PARTS),
});

export interface CreateLessonRenderInput {
  lessonDir: string;
  kitDir: string;
  workDir: string;
  jobId?: string;
  voice?: string;
  rate?: number;
  musicSeed?: number;
  musicBpm?: number;
}

function readFileOrUsage(file: string): Buffer {
  try {
    return readFileSync(file);
  } catch (error) {
    throw new UsageError(`Cannot read ${file}: ${errorMessage(error)}`);
  }
}

function parseJsonOrUsage(name: string, bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new UsageError(`${name} is not valid JSON: ${errorMessage(error)}`);
  }
}

export interface LessonRenderVariant {
  kind: string;
  titlePrefix: string;
  /** Fields the variant adds to the job input; the variant validates them itself. */
  extraInput: Record<string, unknown>;
}

/**
 * Validates the lesson folder and its scene plan before anything is persisted, so a lesson that cannot be rendered creates no job.
 * The lesson package, scene plan, segment classes and the kit's style preset are registered byte for byte, so the owner reviews the
 * exact files the render was made from. Nothing here calls a service: the whole job runs on this machine.
 */
export function createLessonRenderJob(studio: Studio, input: CreateLessonRenderInput, variant?: LessonRenderVariant): JobRow {
  const jobId = input.jobId ?? newLessonRenderId();
  if (!Id.safeParse(jobId).success) throw new UsageError(`Invalid job id "${jobId}": use 1-64 characters of a-z, 0-9, '.', '_' or '-'.`);
  const voice = input.voice ?? DEFAULT_VOICE;
  const rate = input.rate ?? DEFAULT_RATE;
  if (voice.trim() === "") throw new UsageError("--voice must not be empty.");
  if (!Number.isInteger(rate) || rate < -5 || rate > 5) throw new UsageError("--rate must be a whole number from -5 to 5.");
  const lessonDir = path.resolve(input.lessonDir);
  const kitDir = path.resolve(input.kitDir);
  const workDir = path.resolve(input.workDir);

  const packageBytes = readFileOrUsage(path.join(lessonDir, "lesson-package.json"));
  const planBytes = readFileOrUsage(path.join(lessonDir, "scene-plan.json"));
  const classesBytes = readFileOrUsage(path.join(lessonDir, "segment-classes.json"));
  const presetFile = kitFiles(kitDir).preset;
  if (!existsSync(presetFile)) throw new UsageError(`The edit-kit preset is not at ${presetFile}. Pass --kit <the edit-kit folder>.`);
  const presetBytes = readFileOrUsage(presetFile);

  const pkg = parseContract("lesson-package", parseJsonOrUsage("lesson-package.json", packageBytes));
  let plan: ReturnType<typeof parseScenePlan>;
  try {
    plan = parseScenePlan(parseJsonOrUsage("scene-plan.json", planBytes));
  } catch (error) {
    throw error instanceof UsageError ? error : new UsageError(`scene-plan.json: ${errorMessage(error)}`);
  }
  const classes = SegmentClassesSchema.safeParse(parseJsonOrUsage("segment-classes.json", classesBytes));
  if (!classes.success) throw new UsageError(`segment-classes.json is not valid: ${classes.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ")}`);
  const errors = checkScenePlan(pkg, plan, classes.data).filter((issue) => issue.severity === "error");
  if (errors.length > 0) throw new ContractValidationError("scene-plan", errors.map((issue) => ({ path: issue.code, message: issue.message, kind: "invalid" as const })));

  return transaction(studio.db, () => {
    const agent = { name: "copilot-agent" };
    const store = (bytes: Buffer, kind: ArtifactKind, origin: "model-generated" | "derived", label: string) =>
      studio.artifacts.put({ bytes, kind, mediaType: "application/json", origin, label, ...(origin === "model-generated" ? { provider: agent } : {}) });
    const jobInput = JobInput.parse({
      lessonId: pkg.lessonId,
      packageArtifactId: store(packageBytes, "lesson-package", "model-generated", `Lesson package: ${pkg.title}`.slice(0, 200)).artifactId,
      scenePlanArtifactId: store(planBytes, "other", "model-generated", "Scene plan (scene-plan.v1)").artifactId,
      styleArtifactId: store(presetBytes, "style-spec", "derived", "Style preset ref-agents-course (style-spec.v2)").artifactId,
      classesArtifactId: store(classesBytes, "other", "model-generated", "Segment classes (segment-classes.v1)").artifactId,
      kitDir,
      workDir,
      voice,
      rate,
      musicSeed: input.musicSeed ?? DEFAULT_MUSIC_SEED,
      musicBpm: input.musicBpm ?? DEFAULT_MUSIC_BPM,
      canvas: CANVAS,
    });
    return studio.ledger.createJob({
      jobId,
      kind: variant?.kind ?? LESSON_RENDER_KIND,
      title: `${variant?.titlePrefix ?? "Lesson render"}: ${pkg.title}`,
      input: variant === undefined ? jobInput : { ...jobInput, ...variant.extraInput },
    });
  });
}

export const readArtifactJson = (artifacts: ArtifactStore, artifactId: string): unknown => JSON.parse(artifacts.readBytes(artifactId).toString("utf8").replace(/^\uFEFF/, ""));
export const readFileJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
export const jsonBytes = (value: unknown): Uint8Array => new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);

export function output(outputs: ReadonlyMap<string, string>, step: string): string {
  const artifactId = outputs.get(step);
  if (artifactId === undefined) throw new Error(`The output of step "${step}" is not available.`);
  return artifactId;
}

export const setup = (code: string, message: string, remedy: string): StepOutcome => ({ status: "needs-setup", code, message, remedy });

export const KIT_REMEDY = "Install the edit-kit's dependencies (cd edit-kit; npm install; see the README, Running the checks), or create the job with --kit <an installed edit-kit folder>. Then run the job again.";

export function kitProblem(kitDir: string): string | undefined {
  const missing = Object.values(kitFiles(kitDir))
    .filter((file) => !existsSync(file))
    .map((file) => path.relative(kitDir, file));
  if (missing.length === 0) return undefined;
  return existsSync(kitDir) ? `The edit-kit at ${kitDir} is not ready: missing ${missing.join(", ")}.` : `There is no edit-kit folder at ${kitDir}.`;
}

/** The kit's preset is hashed into the job when it is created; a changed preset must be reviewed as a new job, not slipped in. */
function presetProblem(input: JobInput): string | undefined {
  return sha256Hex(readFileSync(kitFiles(input.kitDir).preset)) === input.styleArtifactId
    ? undefined
    : `The preset ${kitFiles(input.kitDir).preset} is not the one this job was created with (its content changed). Create a new job so the owner reviews the new preset.`;
}

export function runKitCommand(deps: LessonRenderDependencies, input: JobInput, args: readonly string[]): Promise<CommandResult> {
  const files = kitFiles(input.kitDir);
  const scratch = path.join(input.workDir, "scratch");
  mkdirSync(scratch, { recursive: true });
  return deps.run(process.execPath, [files.tsx, files.main, ...args], { cwd: input.kitDir, env: { ...process.env, STUDIO_LOOP1_SCRATCH: scratch } });
}

function tailOf(result: CommandResult, max = 4000): string {
  const text = [result.stderr.trim(), result.stdout.trim()].filter((part) => part !== "").join("\n");
  return text.length <= max ? text : text.slice(-max);
}

function kitFailure(code: string, command: string, result: CommandResult): StepOutcome {
  const last = tailOf(result, 600).split(/\r?\n/).filter((line) => line.trim() !== "").slice(-3).join(" | ");
  return {
    status: "failed",
    code,
    message: `kit ${command} exited ${result.status}${last === "" ? "" : `: ${last}`}`,
    retryable: true,
    evidence: {
      kind: "other",
      origin: "illustrative-sample",
      label: `Output tail of kit ${command} (exit ${result.status})`,
      content: { type: "json", value: { command: `kit ${command}`, exitCode: result.status, tail: tailOf(result) } },
    },
  };
}

const VOICE_SCRIPT = "Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name }";

/** The Windows SAPI voices both PowerShell hosts can see (the kit's tts uses either). */
async function installedVoices(deps: LessonRenderDependencies): Promise<string[]> {
  const found = new Set<string>();
  for (const host of ["powershell.exe", "pwsh.exe"]) {
    const result = await deps.run(host, ["-NoProfile", "-NonInteractive", "-Command", VOICE_SCRIPT], { cwd: process.cwd(), env: process.env });
    if (result.status !== 0) continue;
    for (const line of result.stdout.split(/\r?\n/)) if (line.trim() !== "") found.add(line.trim());
  }
  return [...found];
}

export function register(context: StepContext, step: string, spec: { bytes: Uint8Array; kind: ArtifactKind; mediaType: string; label: string; origin?: ArtifactRecord["origin"]; provider?: ArtifactRecord["provider"] }): ArtifactRecord {
  return context.artifacts.put({ ...spec, origin: spec.origin ?? "illustrative-sample", producedBy: { jobId: context.job.jobId, step } });
}

export const refOf = (record: ArtifactRecord) => ({
  artifactId: record.artifactId,
  kind: record.kind,
  mediaType: record.mediaType,
  byteLength: record.byteLength,
  origin: record.origin,
  ...(record.label === undefined ? {} : { label: record.label }),
});

function place(file: string, bytes: Uint8Array): void {
  if (existsSync(file) && sha256Hex(readFileSync(file)) === sha256Hex(bytes)) return;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

export function loadLesson(artifacts: ArtifactStore, input: JobInput) {
  return {
    pkg: parseContract("lesson-package", readArtifactJson(artifacts, input.packageArtifactId)),
    plan: parseScenePlan(readArtifactJson(artifacts, input.scenePlanArtifactId)),
    classes: SegmentClassesSchema.parse(readArtifactJson(artifacts, input.classesArtifactId)),
  };
}

export const planStep: StepDefinition = {
  name: "plan",
  implVersion: "1",
  effects: "none",
  // A pure function of the lesson files and the music settings: any job built from identical inputs may reuse it.
  reuse: "shared",
  reads: [],
  usesJobInputs: true,
  deliverableAs: "lesson-plan",
  inputs: ({ job }) => {
    const { musicSeed, musicBpm, canvas } = parseInput(job);
    return { musicSeed, musicBpm, canvas };
  },
  async run({ job, artifacts }): Promise<StepOutcome> {
    const input = parseInput(job);
    const { pkg, plan, classes } = loadLesson(artifacts, input);
    const errors = checkScenePlan(pkg, plan, classes).filter((issue) => issue.severity === "error");
    if (errors.length > 0) {
      return { status: "failed", code: "scene-plan-invalid", message: `The scene plan has ${errors.length} error(s): ${errors.slice(0, 3).map((issue) => `${issue.code}: ${issue.message}`).join("; ")}`, retryable: false };
    }
    const inputId = `lesson-${String(pkg.order).padStart(2, "0")}`;
    const document = {
      schemaVersion: PLAN_VERSION,
      lessonId: pkg.lessonId,
      inputId,
      editInput: buildEditInput(pkg, plan, { inputId, narrationPath: "narration.wav", wordsPath: "words.json", musicPath: "music.wav", origin: "illustrative-sample" }),
      ttsBeats: buildTtsBeats(pkg, plan),
      storyboard: renderStoryboard(pkg, plan),
      music: { seed: input.musicSeed, bpm: input.musicBpm, seconds: MUSIC_SECONDS },
    };
    return {
      status: "succeeded",
      artifact: { kind: "other", content: { type: "json", value: document }, origin: "illustrative-sample", label: "Lesson render plan: edit-input.v2, narration beats and storyboard" },
    };
  },
};

export function narrateStep(deps: LessonRenderDependencies): StepDefinition {
  return {
    name: "narrate",
    implVersion: "1",
    // Local only: Windows SAPI and the kit's own synthesiser. No service is called and nothing leaves this machine.
    effects: "none",
    // The narration is whatever SAPI voices this machine has installed render: identical inputs on another machine give different
    // audio, so another job's result is never borrowed.
    reuse: "job-only",
    reads: ["plan"],
    usesJobInputs: false,
    inputs: ({ job }) => {
      const { voice, rate } = parseInput(job);
      return { voice, rate, pauseMs: PAUSE_MS };
    },
    async run(context): Promise<StepOutcome> {
      const input = parseInput(context.job);
      const missingKit = kitProblem(input.kitDir);
      if (missingKit !== undefined) return setup("kit-not-installed", missingKit, KIT_REMEDY);
      const voices = await installedVoices(deps);
      if (!voices.some((name) => name.toLowerCase() === input.voice.toLowerCase())) {
        return setup(
          "voice-not-installed",
          voices.length === 0 ? "No Windows speech voice could be listed on this machine." : `The voice "${input.voice}" is not installed here (installed: ${voices.join(", ")}).`,
          'Install a Windows speech voice, or create the job with --voice "<an installed voice>".',
        );
      }

      const plan = PlanDocument.parse(readArtifactJson(context.artifacts, output(context.outputs, "plan")));
      const source = path.join(input.workDir, "source");
      mkdirSync(source, { recursive: true });
      const beatsFile = path.join(source, "beats.json");
      writeFileSync(beatsFile, jsonBytes(plan.ttsBeats));
      // The inline form, because the kit's argument parser refuses a separate value that starts with a dash (a negative rate).
      const spoken = await runKitCommand(deps, input, ["tts", "--beats", beatsFile, "--out", source, "--voice", input.voice, `--rate=${input.rate}`, "--pause-ms", String(PAUSE_MS)]);
      if (spoken.status !== 0) return kitFailure("kit-tts-failed", "tts", spoken);
      const music = await runKitCommand(deps, input, ["music", "--out", path.join(source, "music.wav"), "--seconds", String(plan.music.seconds), "--bpm", String(plan.music.bpm), "--seed", String(plan.music.seed)]);
      if (music.status !== 0) return kitFailure("kit-music-failed", "music", music);

      const files = { narration: path.join(source, "narration.wav"), words: path.join(source, "words.json"), music: path.join(source, "music.wav") };
      const absent = Object.values(files).filter((file) => !existsSync(file));
      if (absent.length > 0) return { status: "failed", code: "narration-output-missing", message: `The kit finished but did not write ${absent.map((file) => path.basename(file)).join(", ")}.`, retryable: true };
      const wordsBytes = readFileSync(files.words);
      const words = WordsDocument.safeParse(JSON.parse(wordsBytes.toString("utf8")));
      const expected = plan.ttsBeats.map((beat) => beat.beatId);
      if (!words.success || words.data.beats.length !== expected.length || words.data.beats.some((beat, index) => beat.beatId !== expected[index])) {
        return { status: "failed", code: "words-mismatch", message: `words.json is not a ${CAPTION_WORDS_VERSION} file for the planned beats [${expected.join(", ")}].`, retryable: true };
      }

      const narration = register(context, "narrate", { bytes: readFileSync(files.narration), kind: "audio", mediaType: "audio/wav", label: `Placeholder narration (local Windows voice ${input.voice})`.slice(0, 200) });
      const wordsRecord = register(context, "narrate", { bytes: wordsBytes, kind: "other", mediaType: "application/json", label: "Narration word timings (caption-words.v1)" });
      const musicRecord = register(context, "narrate", { bytes: readFileSync(files.music), kind: "audio", mediaType: "audio/wav", label: "Procedural music bed (kit synthesiser)" });
      const document: NarrationDocument = {
        schemaVersion: NARRATION_VERSION,
        voice: input.voice,
        rate: input.rate,
        pauseMs: PAUSE_MS,
        durationMs: words.data.durationMs,
        narration: refOf(narration),
        words: refOf(wordsRecord),
        music: refOf(musicRecord),
      };
      return { status: "succeeded", artifact: { kind: "other", content: { type: "json", value: document }, origin: "illustrative-sample", label: "Narration and music (placeholder voice, local)" } };
    },
  };
}

const deriveTimeline = (jobFile: string, plan: PlanDocument, wordsBytes: Uint8Array) =>
  parseContract("scene-timeline", {
    ...KitJob.parse(readFileJson(jobFile)).timeline,
    timelineId: `${plan.inputId}-measured-${sha256Hex(wordsBytes).slice(0, 8)}`,
    lessonId: plan.lessonId,
  });

const timelineBytes = (timeline: unknown): Uint8Array => new TextEncoder().encode(canonicalJson(timeline));

export const PRESENTER_VERSION = "lesson-render-presenter.v1";

export const PresenterDocument = z.strictObject({
  schemaVersion: z.literal(PRESENTER_VERSION),
  mode: z.enum(["clip", "placeholder"]),
  /** The text drawn on the presenter: the AI disclosure for a real clip, or the placeholder notice. */
  label: z.string(),
  provider: z.string().optional(),
  providerRef: z.string().optional(),
  clip: ArtifactRef.optional(),
  fallbackReason: z.string().optional(),
});
export type PresenterDocument = z.infer<typeof PresenterDocument>;

/** `media` builds the variant of the render step that takes the presenter step's clip (or placeholder) and its disclosure label. */
export function renderStep(deps: LessonRenderDependencies, media = false): StepDefinition {
  return {
    name: "render",
    implVersion: media ? "2-media" : "1",
    effects: "none",
    // Follows the narration of this machine and leaves its files in this job's work folder, which `check` reads: never borrowed.
    reuse: "job-only",
    reads: media ? ["plan", "narrate", "presenter"] : ["plan", "narrate"],
    usesJobInputs: true,
    deliverableAs: "captioned-video",
    inputs: ({ job }) => ({ canvas: parseInput(job).canvas }),
    async run(context): Promise<StepOutcome> {
      const input = parseInput(context.job);
      const missingKit = kitProblem(input.kitDir);
      if (missingKit !== undefined) return setup("kit-not-installed", missingKit, KIT_REMEDY);
      const changed = presetProblem(input);
      if (changed !== undefined) return { status: "failed", code: "preset-changed", message: changed, retryable: false };

      const { artifacts } = context;
      const plan = PlanDocument.parse(readArtifactJson(artifacts, output(context.outputs, "plan")));
      const narration = NarrationDocument.parse(readArtifactJson(artifacts, output(context.outputs, "narrate")));
      const presenter = media ? PresenterDocument.parse(readArtifactJson(artifacts, output(context.outputs, "presenter"))) : undefined;
      const realVoice = narration.provider !== undefined;
      const realClip = presenter?.mode === "clip" && presenter.clip !== undefined;
      const source = path.join(input.workDir, "source");
      const renderDir = path.join(input.workDir, "render");
      // The recorded artifacts are the truth; the work folder is rebuilt from them, so deleting it never changes the result.
      const wordsBytes = artifacts.readBytes(narration.words.artifactId);
      let editInput: Record<string, unknown> = plan.editInput;
      if (presenter !== undefined) {
        editInput = {
          ...editInput,
          origin: realVoice && realClip ? "derived" : "illustrative-sample",
          presenter: realClip ? { mode: "clip", clipPath: "presenter.mp4", label: presenter.label } : { mode: "placeholder", label: presenter.label },
        };
        if (realClip && presenter.clip !== undefined) place(path.join(source, "presenter.mp4"), artifacts.readBytes(presenter.clip.artifactId));
      }
      place(path.join(source, "edit-input.json"), jsonBytes(editInput));
      place(path.join(source, "narration.wav"), artifacts.readBytes(narration.narration.artifactId));
      place(path.join(source, "words.json"), wordsBytes);
      place(path.join(source, "music.wav"), artifacts.readBytes(narration.music.artifactId));
      rmSync(renderDir, { recursive: true, force: true });
      mkdirSync(renderDir, { recursive: true });

      const preset = kitFiles(input.kitDir).preset;
      const planned = await runKitCommand(deps, input, ["plan", "--input", path.join(source, "edit-input.json"), "--preset", preset, "--out", renderDir]);
      if (planned.status !== 0) return kitFailure("kit-plan-failed", "plan", planned);
      const rendered = await runKitCommand(deps, input, ["render", "--job", path.join(renderDir, "job.json"), "--out", renderDir]);
      if (rendered.status !== 0) return kitFailure("kit-render-failed", "render", rendered);

      const names = ["lesson.mp4", "lesson.clean.mp4", "lesson.srt", "lesson.vtt", "render-result.json", "job.json"];
      const absent = names.filter((name) => !existsSync(path.join(renderDir, name)));
      if (absent.length > 0) return { status: "failed", code: "render-output-missing", message: `The kit finished but did not write ${absent.join(", ")} in ${renderDir}.`, retryable: true };

      let timeline: ReturnType<typeof deriveTimeline>;
      try {
        timeline = deriveTimeline(path.join(renderDir, "job.json"), plan, wordsBytes);
        parseContract("render-result", readFileJson(path.join(renderDir, "render-result.json")));
      } catch (error) {
        return { status: "failed", code: "render-output-invalid", message: `The kit's job.json or render-result.json is not valid: ${errorMessage(error)}`, retryable: false };
      }

      const file = (name: string): Buffer => readFileSync(path.join(renderDir, name));
      const real = realVoice && realClip;
      const who = realClip ? "AI-generated presenter" : "placeholder presenter";
      const origin = media && real ? "derived" : "illustrative-sample";
      register(context, "render", { bytes: file("lesson.clean.mp4"), kind: "video", mediaType: "video/mp4", label: `Clean master without burned-in captions (${who})`, origin });
      register(context, "render", { bytes: file("lesson.srt"), kind: "document", mediaType: "application/x-subrip", label: "Captions (SRT)" });
      register(context, "render", { bytes: file("lesson.vtt"), kind: "document", mediaType: "text/vtt", label: "Captions (WebVTT)" });
      register(context, "render", { bytes: file("render-result.json"), kind: "render-result", mediaType: "application/json", label: "Kit render result (render-result.v1)" });
      register(context, "render", { bytes: timelineBytes(timeline), kind: "scene-timeline", mediaType: "application/json", label: "Scene timeline from the kit planner (scene-timeline.v1)" });
      return {
        status: "succeeded",
        artifact: {
          kind: "video",
          content: { type: "bytes", bytes: file("lesson.mp4"), mediaType: "video/mp4" },
          origin,
          label: media ? `Captioned lesson MP4 (${who}, ${realVoice ? "ElevenLabs voice" : "local placeholder voice"})` : "Captioned lesson MP4 (placeholder presenter, local placeholder voice)",
        },
      };
    },
  };
}

/** Finds the record the render step made for these bytes; anything else in the work folder is not what the owner would review. */
function renderedRecord(context: StepContext, bytes: Uint8Array | undefined, kind: ArtifactKind): ArtifactRecord | undefined {
  if (bytes === undefined) return undefined;
  const record = context.artifacts.find(sha256Hex(bytes));
  const by = record?.producedBy;
  return record !== undefined && record.kind === kind && by !== undefined && by.jobId === context.job.jobId && by.step === "render" ? record : undefined;
}

const readOptional = (file: string): Buffer | undefined => (existsSync(file) ? readFileSync(file) : undefined);

export function checkStep(deps: LessonRenderDependencies, media = false): StepDefinition {
  return {
    name: "check",
    implVersion: media ? "2-media" : "1",
    effects: "none",
    // Reads the files in this job's work folder, so its result belongs to this job.
    reuse: "job-only",
    reads: media ? ["plan", "narrate", "presenter", "render"] : ["plan", "narrate", "render"],
    usesJobInputs: true,
    deliverableAs: "artifact-manifest",
    inputs: () => ({ lessonChecks: "runtime, caption-timing, on-screen-text, ids, scene-durations, holds" }),
    async run(context): Promise<StepOutcome> {
      const input = parseInput(context.job);
      const missingKit = kitProblem(input.kitDir);
      if (missingKit !== undefined) return setup("kit-not-installed", missingKit, KIT_REMEDY);
      const changed = presetProblem(input);
      if (changed !== undefined) return { status: "failed", code: "preset-changed", message: changed, retryable: false };

      const { artifacts, job } = context;
      const plan = PlanDocument.parse(readArtifactJson(artifacts, output(context.outputs, "plan")));
      const narration = NarrationDocument.parse(readArtifactJson(artifacts, output(context.outputs, "narrate")));
      const presenter = media ? PresenterDocument.parse(readArtifactJson(artifacts, output(context.outputs, "presenter"))) : undefined;
      const videoId = output(context.outputs, "render");
      const renderDir = path.join(input.workDir, "render");
      const jobFile = path.join(renderDir, "job.json");

      // Tie the work folder to the ledger first: the checks must judge the very files the owner will be shown.
      const wanted = [
        { name: "captioned-video", file: "lesson.mp4", kind: "video" },
        { name: "clean-master", file: "lesson.clean.mp4", kind: "video" },
        { name: "captions-srt", file: "lesson.srt", kind: "document" },
        { name: "captions-vtt", file: "lesson.vtt", kind: "document" },
        { name: "render-result", file: "render-result.json", kind: "render-result" },
      ] as const;
      const records = new Map<string, ArtifactRecord>();
      const stale: string[] = [];
      for (const item of wanted) {
        const record = renderedRecord(context, readOptional(path.join(renderDir, item.file)), item.kind);
        if (record === undefined || (item.name === "captioned-video" && record.artifactId !== videoId)) stale.push(item.file);
        else records.set(item.name, record);
      }
      let timeline: ReturnType<typeof deriveTimeline> | undefined;
      try {
        timeline = deriveTimeline(jobFile, plan, artifacts.readBytes(narration.words.artifactId));
      } catch {
        stale.push("job.json");
      }
      const timelineRecord = timeline === undefined ? undefined : renderedRecord(context, timelineBytes(timeline), "scene-timeline");
      if (timeline !== undefined && timelineRecord === undefined) stale.push("job.json");
      if (stale.length > 0 || timeline === undefined || timelineRecord === undefined) {
        return {
          status: "failed",
          code: "work-folder-changed",
          message: `The rendered files in ${renderDir} are missing or are not the ones the render step recorded (${[...new Set(stale)].join(", ")}).`,
          retryable: true,
        };
      }
      records.set("timeline", timelineRecord);

      const preset = kitFiles(input.kitDir).preset;
      rmSync(path.join(renderDir, "checks.json"), { force: true });
      const measured = await runKitCommand(deps, input, ["check", "--render", renderDir, "--preset", preset]);
      if (measured.status > 1) return kitFailure("kit-check-failed", "check", measured);
      const kitChecks = KitChecks.safeParse(existsSync(path.join(renderDir, "checks.json")) ? readFileJson(path.join(renderDir, "checks.json")) : undefined);
      if (!kitChecks.success) return kitFailure("kit-check-failed", "check", measured);

      const words = WordsDocument.parse(readArtifactJson(artifacts, narration.words.artifactId));
      const kitJob = KitJob.parse(readFileJson(jobFile));
      const renderResult = parseContract("render-result", readFileJson(path.join(renderDir, "render-result.json")));
      const { pkg } = loadLesson(artifacts, input);
      const lesson: LessonCheck[] = runLessonChecks({
        runtimeSeconds: renderResult.durationSeconds,
        narrationSeconds: kitJob.audio.narrationDurationMs / 1000,
        srt: readFileSync(path.join(renderDir, "lesson.srt"), "utf8"),
        vtt: readFileSync(path.join(renderDir, "lesson.vtt"), "utf8"),
        words,
        timeline,
        allowedLines: allowedScreenLines(pkg.script.segments),
        ...(presenter === undefined ? {} : { kitLabels: [presenter.label] }),
        holds: plan.ttsBeats.flatMap((beat) => (beat.holdMs === undefined || beat.holdMs === 0 ? [] : [{ beatId: beat.beatId, holdMs: beat.holdMs }])),
      });

      const kit = kitChecks.data.map((check) => ({ name: check.name, passed: check.passed, detail: check.detail ?? "" }));
      const failed = [...kit, ...lesson].filter((check) => !check.passed);
      const report = { schemaVersion: CHECKS_VERSION, passed: failed.length === 0, kit, lesson };
      if (failed.length > 0) {
        const evidence: StepArtifact = { kind: "other", content: { type: "json", value: report }, origin: "illustrative-sample", label: `Render checks: ${failed.length} failed` };
        return { status: "failed", code: "checks-failed", message: `${failed.length} render check(s) failed: ${failed.map((check) => check.name).join(", ")}. No review is opened.`, retryable: false, evidence };
      }

      records.set("checks", register(context, "check", { bytes: jsonBytes(report), kind: "other", mediaType: "application/json", label: `Render checks: ${kit.length} kit and ${lesson.length} lesson checks passed` }));
      const entry = (name: string, record: ArtifactRecord) => ({ name, ...refOf(record) });
      const real = media && narration.provider !== undefined && presenter?.mode === "clip";
      const fallbacks = [narration.fallbackReason === undefined ? undefined : `voice: ${narration.fallbackReason}`, presenter?.fallbackReason === undefined ? undefined : `presenter: ${presenter.fallbackReason}`].filter((line) => line !== undefined);
      const manifest = {
        schemaVersion: MANIFEST_VERSION,
        jobId: job.jobId,
        lessonId: plan.lessonId,
        origin: real ? "derived" : "illustrative-sample",
        status: "held for the owner's decision; nothing is released",
        note: !media
          ? "Placeholder presenter and local placeholder voice from a draft script. Every artifact below is an illustrative sample."
          : real
            ? `AI-generated presenter and ${narration.provider === "voicebox" ? "locally cloned (Voicebox)" : narration.provider === "elevenlabs" ? "ElevenLabs" : (narration.provider ?? "")} voice, labelled on screen "${presenter?.label ?? ""}". Held for the owner; nothing is released.`
            : `Not fully real: ${fallbacks.join("; ")}. Parts that fell back are labelled placeholders and every artifact below is an illustrative sample.`,
        ...(presenter === undefined ? {} : { voice: narration.provider ?? "placeholder", presenter: presenter.mode, aiDisclosure: presenter.mode === "clip" ? presenter.label : null }),
        artifacts: [
          ...["captioned-video", "clean-master", "captions-srt", "captions-vtt", "timeline", "render-result", "checks"].map((name) => entry(name, records.get(name) as ArtifactRecord)),
          entry("narration", artifacts.require(narration.narration.artifactId)),
          entry("words", artifacts.require(narration.words.artifactId)),
          entry("music", artifacts.require(narration.music.artifactId)),
          ...(presenter?.clip === undefined ? [] : [entry("presenter-clip", artifacts.require(presenter.clip.artifactId))]),
        ],
        checks: { total: kit.length + lesson.length, passed: kit.length + lesson.length },
      };
      return { status: "succeeded", artifact: { kind: "other", content: { type: "json", value: manifest }, origin: real ? "derived" : "illustrative-sample", label: "Manifest of the lesson render's artifacts and their origins" } };
    },
  };
}

export function lessonRenderJob(deps: LessonRenderDependencies): JobDefinition {
  return {
    kind: LESSON_RENDER_KIND,
    steps: [planStep, narrateStep(deps), renderStep(deps), checkStep(deps)],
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
