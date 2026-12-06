import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { exportJsonSchemas } from "../contracts/registry.js";
import { ContractValidationError, EXIT, StudioError, UsageError, type ExitCode } from "../core/errors.js";
import { errorMessage, redactSecrets } from "../core/redact.js";
import { assessBriefText } from "../intake/assess.js";
import { INTAKE_PROOF_KIND, createIntakeProofJob, intakeProofJob } from "../jobs/intake-proof.js";
import { LESSON_RENDER_MEDIA_KIND, createLessonRenderMediaJob, dryRunMedia, lessonRenderMediaJob } from "../jobs/lesson-render-media.js";
import { LESSON_RENDER_KIND, createLessonRenderJob, lessonRenderJob, newLessonRenderId, spawnRunner } from "../jobs/lesson-render.js";
import type { JobDefinition } from "../ledger/job-types.js";
import { decideReview, describeReview, type ReviewDecision } from "../ledger/review.js";
import { runJob } from "../ledger/runner.js";
import { openStudio, resolveHome, type Studio } from "../ledger/studio.js";
import { DEFAULT_INVOCATION_TIMEOUT_MS, probeCopilot } from "../providers/copilot/probe.js";
import type { CopilotRuntime } from "../providers/copilot/runtime.js";
import {
  renderBriefAssessment,
  renderCapabilityReport,
  renderIssues,
  renderJobList,
  renderJobStatus,
  renderReview,
  renderRunSummary,
} from "./render.js";

export interface CliIo {
  out(text: string): void;
  err(text: string): void;
  cwd: string;
  env: NodeJS.ProcessEnv;
}

export interface CliDeps {
  /** Creates the Copilot runtime. Production passes the SDK-backed one; tests pass an explicitly offline double. */
  createRuntime(options: { ignoreAmbientAuth: boolean }): CopilotRuntime;
  now?: () => Date;
}

const OPTIONS = {
  home: { type: "string" },
  json: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  out: { type: "string" },
  dir: { type: "string" },
  invoke: { type: "string", multiple: true },
  "ignore-ambient-auth": { type: "boolean" },
  "timeout-ms": { type: "string" },
  brief: { type: "string" },
  id: { type: "string" },
  "allow-illustrative": { type: "boolean" },
  "require-owner-provided": { type: "boolean" },
  refresh: { type: "string", multiple: true },
  "allow-repeat": { type: "string", multiple: true },
  events: { type: "boolean" },
  revision: { type: "string" },
  decision: { type: "string" },
  reviewer: { type: "string" },
  note: { type: "string" },
  lesson: { type: "string" },
  kit: { type: "string" },
  work: { type: "string" },
  voice: { type: "string" },
  rate: { type: "string" },
  consent: { type: "string" },
  profile: { type: "string" },
  "spend-file": { type: "string" },
  "require-real": { type: "boolean" },
  "eleven-cents-per-1k": { type: "string" },
  "heygen-cents-per-second": { type: "string" },
  "heygen-engine": { type: "string" },
  narration: { type: "string" },
  "voicebox-url": { type: "string" },
  "voicebox-profile": { type: "string" },
  "voicebox-align": { type: "boolean" },
} as const;

type Flag = keyof typeof OPTIONS;
type Values = Record<string, string | boolean | (string | boolean)[] | undefined>;

interface Context {
  values: Values;
  args: string[];
  io: CliIo;
  deps: CliDeps;
  json: boolean;
}

interface Command {
  usage: string;
  summary: string;
  flags: readonly Flag[];
  args: { min: number; max: number };
  run(context: Context): Promise<number> | number;
}

const text = (values: Values, flag: Flag): string | undefined => {
  const value = values[flag];
  return typeof value === "string" ? value : undefined;
};
const list = (values: Values, flag: Flag): string[] => {
  const value = values[flag];
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
};
const on = (values: Values, flag: Flag): boolean => values[flag] === true;

function required(values: Values, flag: Flag, command: string): string {
  const value = text(values, flag);
  if (value === undefined || value.trim() === "") throw new UsageError(`"${command}" needs --${flag}.`);
  return value;
}

function emit(context: Context, human: string, data: unknown): void {
  context.io.out(context.json ? JSON.stringify(data, null, 2) : human);
}

function readTextFile(io: CliIo, file: string): string {
  try {
    return readFileSync(path.resolve(io.cwd, file), "utf8");
  } catch (error) {
    throw new UsageError(`Cannot read ${file}: ${errorMessage(error, io.env)}`);
  }
}

function packageRoot(): string {
  let directory = import.meta.dirname;
  for (let depth = 0; depth < 6; depth += 1) {
    if (existsSync(path.join(directory, "package.json"))) return directory;
    directory = path.dirname(directory);
  }
  throw new Error("Cannot locate the package root.");
}

const SYNCED_FOLDER = /[\\/](OneDrive|Dropbox|iCloud ?Drive|Google ?Drive)\b/i;

function withStudio<T>(context: Context, work: (studio: Studio) => Promise<T> | T): Promise<T> | T {
  const home = resolveHome(text(context.values, "home"), context.io.env, context.io.cwd);
  if (SYNCED_FOLDER.test(home)) {
    context.io.err(`Note: the data directory ${home} is inside a cloud-synced folder, so its database and private files may sync. Set STUDIO_HOME or --home to a local path to avoid that.`);
  }
  const studio = openStudio({ home, ...(context.deps.now === undefined ? {} : { now: context.deps.now }) });
  const finish = () => studio.close();
  try {
    const result = work(studio);
    if (result instanceof Promise) return result.finally(finish);
    finish();
    return result;
  } catch (error) {
    finish();
    throw error;
  }
}

function definitionFor(kind: string, context: Context, ignoreAmbientAuth: boolean): JobDefinition {
  if (kind === INTAKE_PROOF_KIND) {
    return intakeProofJob({
      authMode: ignoreAmbientAuth ? "ignore-ambient" : "ambient",
      runtimeFactory: () => context.deps.createRuntime({ ignoreAmbientAuth }),
    });
  }
  if (kind === LESSON_RENDER_KIND) return lessonRenderJob({ run: spawnRunner });
  if (kind === LESSON_RENDER_MEDIA_KIND) return lessonRenderMediaJob({ run: spawnRunner, fetch: (url, init) => fetch(url, init), env: context.io.env });
  throw new UsageError(`Unknown job kind "${kind}".`);
}

const exitForJobState = (state: string): ExitCode =>
  state === "failed" ? EXIT.failure : state === "needs-setup" || state === "needs-input" ? EXIT.needsSetupOrInput : EXIT.ok;

const DECISIONS: readonly ReviewDecision[] = ["approve", "reject", "request-changes"];

const COMMANDS: Record<string, Command> = {
  "brief check": {
    usage: "brief check <file> [--require-owner-provided]",
    summary: "Validate a course brief. Exit 0 valid, 2 malformed, 3 incomplete (or illustrative with --require-owner-provided).",
    flags: ["require-owner-provided", "json"],
    args: { min: 1, max: 1 },
    run(context) {
      const file = context.args[0] as string;
      const assessment = assessBriefText(readTextFile(context.io, file));
      emit(context, renderBriefAssessment(file, assessment), assessment);
      if (assessment.status === "invalid") return EXIT.invalidInput;
      if (assessment.status === "incomplete") return EXIT.needsSetupOrInput;
      if (assessment.status === "illustrative" && on(context.values, "require-owner-provided")) return EXIT.needsSetupOrInput;
      return EXIT.ok;
    },
  },

  "brief sample": {
    usage: "brief sample",
    summary: "Print the illustrative sample brief (placeholder values that demonstrate the schema).",
    flags: [],
    args: { min: 0, max: 0 },
    run(context) {
      context.io.out(readFileSync(path.join(packageRoot(), "examples", "course-brief.illustrative.json"), "utf8").trimEnd());
      return EXIT.ok;
    },
  },

  "schema export": {
    usage: "schema export --out <dir>",
    summary: "Write the JSON Schema for every contract.",
    flags: ["out", "json"],
    args: { min: 0, max: 0 },
    run(context) {
      const out = path.resolve(context.io.cwd, required(context.values, "out", "schema export"));
      mkdirSync(out, { recursive: true });
      const written = Object.entries(exportJsonSchemas()).map(([file, schema]) => {
        writeFileSync(path.join(out, file), `${JSON.stringify(schema, null, 2)}\n`);
        return file;
      });
      emit(context, `Wrote ${written.length} schemas to ${out}:\n${written.map((file) => `  ${file}`).join("\n")}`, { directory: out, files: written });
      return EXIT.ok;
    },
  },

  "schema check": {
    usage: "schema check --dir <dir>",
    summary: "Verify that committed JSON Schemas match the contracts. Exit 1 if they have drifted.",
    flags: ["dir", "json"],
    args: { min: 0, max: 0 },
    run(context) {
      const dir = path.resolve(context.io.cwd, required(context.values, "dir", "schema check"));
      const expected = exportJsonSchemas();
      const problems: string[] = [];
      for (const [file, schema] of Object.entries(expected)) {
        const target = path.join(dir, file);
        if (!existsSync(target)) problems.push(`${file}: missing`);
        else if (readFileSync(target, "utf8") !== `${JSON.stringify(schema, null, 2)}\n`) problems.push(`${file}: out of date`);
      }
      if (existsSync(dir)) {
        for (const file of readdirSync(dir)) if (file.endsWith(".schema.json") && !(file in expected)) problems.push(`${file}: no such contract`);
      }
      emit(context, problems.length === 0 ? `All ${Object.keys(expected).length} schemas in ${dir} match the contracts.` : `Schemas in ${dir} have drifted:\n${problems.map((problem) => `  - ${problem}`).join("\n")}\nRun: npm run schemas:export`, { ok: problems.length === 0, problems });
      return problems.length === 0 ? EXIT.ok : EXIT.failure;
    },
  },

  probe: {
    usage: "probe [--invoke <model>]... [--ignore-ambient-auth] [--timeout-ms <n>]",
    summary: "Live-check the supported Copilot SDK route: auth, models, quota. Invokes a model only when --invoke names it (max 3).",
    flags: ["invoke", "ignore-ambient-auth", "timeout-ms", "json"],
    args: { min: 0, max: 0 },
    async run(context) {
      const timeout = text(context.values, "timeout-ms");
      const timeoutMs = timeout === undefined ? DEFAULT_INVOCATION_TIMEOUT_MS : Number(timeout);
      if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000) throw new UsageError("--timeout-ms must be an integer of at least 1000.");
      const report = await probeCopilot(context.deps.createRuntime({ ignoreAmbientAuth: on(context.values, "ignore-ambient-auth") }), {
        invokeModels: list(context.values, "invoke"),
        invocationTimeoutMs: timeoutMs,
        env: context.io.env,
        ...(context.deps.now === undefined ? {} : { now: context.deps.now }),
      });
      emit(context, renderCapabilityReport(report), report);
      if (report.status === "ready") return EXIT.ok;
      return report.status === "needs-setup" || report.status === "entitlement-denied" ? EXIT.needsSetupOrInput : EXIT.failure;
    },
  },

  "job create": {
    usage: "job create --brief <file> [--id <id>] [--invoke <model>]... [--allow-illustrative]",
    summary: "Validate a brief and create an intake-and-capability-proof job. Malformed or incomplete briefs create nothing.",
    flags: ["brief", "id", "invoke", "allow-illustrative", "home", "json"],
    args: { min: 0, max: 0 },
    run: (context) =>
      withStudio(context, (studio) => {
        const job = createIntakeProofJob(studio, {
          briefText: readTextFile(context.io, required(context.values, "brief", "job create")),
          invokeModels: list(context.values, "invoke"),
          allowIllustrative: on(context.values, "allow-illustrative"),
          ...(text(context.values, "id") === undefined ? {} : { jobId: text(context.values, "id") as string }),
        });
        emit(context, `Created job ${job.jobId} (${job.kind}).\nRun it with: job run ${job.jobId}`, { jobId: job.jobId, kind: job.kind, state: job.state });
        return EXIT.ok;
      }),
  },

  "job create-lesson-render": {
    usage: "job create-lesson-render --lesson <dir> [--id <id>] [--kit <dir>] [--work <dir>] [--voice <name>] [--rate <n>]",
    summary:
      "Create a local lesson render job (plan, narrate, render, check) from a lesson folder. It runs only on this machine, and every output is an illustrative sample held for the owner.",
    flags: ["lesson", "id", "kit", "work", "voice", "rate", "home", "json"],
    args: { min: 0, max: 0 },
    run: (context) =>
      withStudio(context, (studio) => {
        const { values, io } = context;
        const jobId = text(values, "id") ?? newLessonRenderId();
        const home = resolveHome(text(values, "home"), io.env, io.cwd);
        const voice = text(values, "voice");
        const rate = text(values, "rate");
        const job = createLessonRenderJob(studio, {
          lessonDir: path.resolve(io.cwd, required(values, "lesson", "job create-lesson-render")),
          kitDir: path.resolve(io.cwd, text(values, "kit") ?? path.join(packageRoot(), "edit-kit")),
          workDir: path.resolve(io.cwd, text(values, "work") ?? path.join(home, "work", jobId)),
          jobId,
          ...(voice === undefined ? {} : { voice }),
          ...(rate === undefined ? {} : { rate: Number(rate) }),
        });
        const { kitDir, workDir } = job.input as { kitDir: string; workDir: string };
        emit(context, `Created job ${job.jobId} (${job.kind}).\nEdit-kit: ${kitDir}\nWork folder: ${workDir}\nRun it with: job run ${job.jobId}`, { jobId: job.jobId, kind: job.kind, state: job.state, kitDir, workDir });
        return EXIT.ok;
      }),
  },

  "job create-lesson-render-media": {
    usage: "job create-lesson-render-media --lesson <dir> --consent <file> [--narration voicebox|elevenlabs|placeholder] [--voicebox-url <url>] [--voicebox-profile <id>] [--voicebox-align] [--profile <file>] [--id <id>] [--kit <dir>] [--work <dir>] [--require-real] [--spend-file <file>] [--eleven-cents-per-1k <n>] [--heygen-cents-per-second <n>] [--heygen-engine <name>]",
    summary:
      "Create a new lesson render job narrated by the owner's cloned voice running locally in Voicebox (default; free, no key; VOICEBOX_URL and VOICEBOX_PROFILE_ID), by ElevenLabs, or by the placeholder voice, with a HeyGen presenter when --profile and everything it needs are ready and a labelled placeholder otherwise. Nothing paid happens until `media dry-run` and then `job run`; the result is a new revision for the review gate.",
    flags: ["lesson", "id", "kit", "work", "voice", "rate", "consent", "profile", "spend-file", "require-real", "eleven-cents-per-1k", "heygen-cents-per-second", "heygen-engine", "narration", "voicebox-url", "voicebox-profile", "voicebox-align", "home", "json"],
    args: { min: 0, max: 0 },
    run: (context) =>
      withStudio(context, (studio) => {
        const { values, io } = context;
        const jobId = text(values, "id") ?? newLessonRenderId().replace("lesson-render", "lesson-render-media");
        const home = resolveHome(text(values, "home"), io.env, io.cwd);
        const voice = text(values, "voice");
        const rate = text(values, "rate");
        const spend = text(values, "spend-file");
        const eleven = text(values, "eleven-cents-per-1k");
        const heygen = text(values, "heygen-cents-per-second");
        const engine = text(values, "heygen-engine");
        const profile = text(values, "profile");
        const narration = text(values, "narration") ?? "voicebox";
        if (narration !== "voicebox" && narration !== "elevenlabs" && narration !== "placeholder") throw new UsageError(`--narration must be voicebox, elevenlabs or placeholder, not "${narration}".`);
        const voiceboxUrl = text(values, "voicebox-url") ?? (io.env["VOICEBOX_URL"] ?? "").trim();
        const voiceboxProfile = text(values, "voicebox-profile") ?? (io.env["VOICEBOX_PROFILE_ID"] ?? "").trim();
        const job = createLessonRenderMediaJob(studio, {
          lessonDir: path.resolve(io.cwd, required(values, "lesson", "job create-lesson-render-media")),
          kitDir: path.resolve(io.cwd, text(values, "kit") ?? path.join(packageRoot(), "edit-kit")),
          workDir: path.resolve(io.cwd, text(values, "work") ?? path.join(home, "work", jobId)),
          consentFile: path.resolve(io.cwd, required(values, "consent", "job create-lesson-render-media")),
          homeDir: home,
          requireReal: on(values, "require-real"),
          jobId,
          narrationProvider: narration,
          voiceboxAlignment: on(values, "voicebox-align") ? "transcribe" : "weighted",
          ...(voiceboxUrl === "" ? {} : { voiceboxUrl }),
          ...(voiceboxProfile === "" ? {} : { voiceboxProfileId: voiceboxProfile }),
          ...(profile === undefined ? {} : { presenterProfileFile: path.resolve(io.cwd, profile) }),
          ...(spend === undefined ? {} : { spendFile: path.resolve(io.cwd, spend) }),
          ...(voice === undefined ? {} : { voice }),
          ...(rate === undefined ? {} : { rate: Number(rate) }),
          ...(eleven === undefined ? {} : { elevenlabsCentsPer1k: Number(eleven) }),
          ...(heygen === undefined ? {} : { heygenCentsPerSecond: Number(heygen) }),
          ...(engine === undefined ? {} : { heygenEngine: engine }),
        });
        emit(context, `Created job ${job.jobId} (${job.kind}).\nNext: media dry-run ${job.jobId}   (free; prints the cost), then: job run ${job.jobId}`, { jobId: job.jobId, kind: job.kind, state: job.state });
        return EXIT.ok;
      }),
  },

  "media dry-run": {
    usage: "media dry-run <jobId>",
    summary: "Free: count the narration characters, estimate the ElevenLabs and HeyGen cost against the budget, and list what is still missing. Calls no provider. A paid run needs this receipt.",
    flags: ["home", "json"],
    args: { min: 1, max: 1 },
    run: (context) =>
      withStudio(context, (studio) => {
        const job = studio.ledger.requireJob(context.args[0] as string);
        if (job.kind !== LESSON_RENDER_MEDIA_KIND) throw new UsageError(`Job ${job.jobId} is a ${job.kind} job, not a ${LESSON_RENDER_MEDIA_KIND} job.`);
        const report = dryRunMedia(studio, job, context.io.env, (context.deps.now ?? (() => new Date()))());
        const dollars = (cents: number): string => `$${(cents / 100).toFixed(2)}`;
        const lines = [
          `Dry run for ${report.jobId}: nothing was sent to any provider and nothing was spent.`,
          report.narrationProvider === "voicebox"
            ? `Narration: ${report.characters} characters in ${report.beats} beats, in your cloned voice on local Voicebox at ${report.voicebox?.url ?? ""} (profile ${report.voiceId}); cost ${dollars(0)} (local, no key, no budget). Word times: ${report.voicebox?.alignment === "transcribe" ? "from Voicebox's local Whisper" : "estimated from the audio length"}.`
            : report.narrationProvider === "placeholder"
              ? `Narration: ${report.characters} characters in ${report.beats} beats, placeholder voice; cost ${dollars(0)}.`
              : `Narration: ${report.characters} characters in ${report.beats} beats, voice ${report.voiceId}; estimated ${dollars(report.narrationCents)}.`,
          `Presenter: ${report.presenterCents === 0 ? "labelled placeholder (no HeyGen clip is paid for)" : `about ${report.presenterSecondsEstimate} s of video; estimated ${dollars(report.presenterCents)}`}.`,
          `Estimated total ${dollars(report.totalCents)}${report.totalCents === 0 ? " (nothing paid is involved)" : report.ceilingCents === null ? " (no budget ceiling in the consent record, so a paid step would stop)" : `; ceiling ${dollars(report.ceilingCents)}, already spent ${dollars(report.spentCents)}, ${report.withinBudget === true ? "within budget" : "OVER BUDGET: a paid step would stop"}`}.`,
          `Consent file: ${report.consent}`,
          `Presenter profile: ${report.presenterProfile}`,
          report.narrationProvider === "elevenlabs"
            ? `Keys in the environment: ELEVENLABS_API_KEY ${report.keys.ELEVENLABS_API_KEY ? "set" : "NOT set"}, HEYGEN_API_KEY ${report.keys.HEYGEN_API_KEY ? "set" : "NOT set"}.`
            : `Keys in the environment: ELEVENLABS_API_KEY is not needed; HEYGEN_API_KEY ${report.keys.HEYGEN_API_KEY ? "set" : "NOT set"} (only used for a HeyGen presenter).`,
          `Receipt written: ${report.receipt}`,
          `Estimates are planning figures from public price lists, not a quote.`,
        ];
        emit(context, lines.join("\n"), report);
        return EXIT.ok;
      }),
  },
  "job run": {
    usage: "job run <jobId> [--refresh <step>]... [--allow-repeat <step>]... [--ignore-ambient-auth]",
    summary: "Run or resume a job. Finished steps are skipped; the first step that needs setup or input stops the run. --allow-repeat confirms an external step may be repeated after you checked its earlier attempt.",
    flags: ["refresh", "allow-repeat", "ignore-ambient-auth", "home", "json"],
    args: { min: 1, max: 1 },
    run: (context) =>
      withStudio(context, async (studio) => {
        const jobId = context.args[0] as string;
        const job = studio.ledger.requireJob(jobId);
        const definition = definitionFor(job.kind, context, on(context.values, "ignore-ambient-auth"));
        const summary = await runJob(studio, definition, jobId, {
          refresh: list(context.values, "refresh"),
          allowRepeat: list(context.values, "allow-repeat"),
        });
        emit(context, renderRunSummary(summary), summary);
        return exitForJobState(summary.state);
      }),
  },

  "job status": {
    usage: "job status [<jobId>] [--events]",
    summary: "Show one job (steps, review, optionally the audit trail) or list all jobs.",
    flags: ["events", "home", "json"],
    args: { min: 0, max: 1 },
    run: (context) =>
      withStudio(context, (studio) => {
        const jobId = context.args[0];
        if (jobId === undefined) {
          const jobs = studio.ledger.listJobs();
          emit(context, renderJobList(jobs), jobs);
          return EXIT.ok;
        }
        const job = studio.ledger.requireJob(jobId);
        const steps = studio.ledger.listSteps(jobId);
        const review = studio.ledger.latestReview(jobId);
        const events = on(context.values, "events") ? studio.ledger.listEvents(jobId) : [];
        emit(context, renderJobStatus(job, steps, review, events), { job, steps, review: review ?? null, events });
        return EXIT.ok;
      }),
  },

  "review show": {
    usage: "review show <jobId>",
    summary: "Show exactly what the owner would be approving: the revision, its artifacts and their origins.",
    flags: ["home", "json"],
    args: { min: 1, max: 1 },
    run: (context) =>
      withStudio(context, (studio) => {
        const jobId = context.args[0] as string;
        const view = describeReview(studio, definitionFor(studio.ledger.requireJob(jobId).kind, context, false), jobId);
        emit(context, renderReview(view), view);
        return EXIT.ok;
      }),
  },

  "review decide": {
    usage: "review decide <jobId> --revision <hash> --decision approve|reject|request-changes --reviewer <name> [--note <text>]",
    summary: "Record the owner's decision on one exact revision. Refused if the revision is stale, blocked or unverifiable.",
    flags: ["revision", "decision", "reviewer", "note", "home", "json"],
    args: { min: 1, max: 1 },
    run: (context) =>
      withStudio(context, (studio) => {
        const jobId = context.args[0] as string;
        const decision = required(context.values, "decision", "review decide");
        if (!DECISIONS.includes(decision as ReviewDecision)) throw new UsageError(`--decision must be one of: ${DECISIONS.join(", ")}.`);
        const review = decideReview(studio, definitionFor(studio.ledger.requireJob(jobId).kind, context, false), {
          jobId,
          revision: required(context.values, "revision", "review decide"),
          decision: decision as ReviewDecision,
          reviewer: required(context.values, "reviewer", "review decide"),
          note: text(context.values, "note"),
        });
        emit(context, `Recorded: revision ${review.revision.slice(0, 12)} is ${review.state} (by ${review.decidedBy}).`, review);
        return EXIT.ok;
      }),
  },
};

export function usage(): string {
  const width = Math.max(...Object.values(COMMANDS).map((command) => command.usage.length));
  const lines = ["course-studio: intake, capability proof and a durable, owner-gated job ledger.", "", "Commands:"];
  for (const command of Object.values(COMMANDS)) lines.push(`  ${command.usage.padEnd(width)}`, `      ${command.summary}`);
  lines.push(
    "",
    "Global options: --home <dir> (or STUDIO_HOME; default ./.studio), --json, --help",
    "Exit codes: 0 ok | 1 failure | 2 invalid input or usage | 3 needs setup or owner input | 4 refused (stale revision, blocked review, busy job)",
  );
  return lines.join("\n");
}

export async function runCli(argv: readonly string[], io: CliIo, deps: CliDeps): Promise<number> {
  let json = argv.includes("--json");
  try {
    const parsed = parse(argv);
    json = parsed.values.json === true;
    if (parsed.values.help === true || parsed.positionals.length === 0) {
      io.out(usage());
      return parsed.values.help === true ? EXIT.ok : EXIT.invalidInput;
    }

    const [first = "", second = "", ...rest] = parsed.positionals;
    const twoWord = COMMANDS[`${first} ${second}`];
    const command = twoWord ?? COMMANDS[first];
    const args = twoWord === undefined ? [second, ...rest].filter((value) => value !== "") : rest;
    if (command === undefined) throw new UsageError(`Unknown command "${parsed.positionals.join(" ")}". Run with --help.`);

    for (const flag of Object.keys(parsed.values) as Flag[]) {
      if (flag !== "help" && !command.flags.includes(flag)) throw new UsageError(`--${flag} does not apply to "${command.usage.split(" ").slice(0, twoWord === undefined ? 1 : 2).join(" ")}".`);
    }
    if (args.length < command.args.min || args.length > command.args.max) throw new UsageError(`Usage: ${command.usage}`);
    return await command.run({ values: parsed.values, args, io, deps, json });
  } catch (error) {
    return report(error, io, json);
  }
}

function parse(argv: readonly string[]) {
  try {
    return parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

function report(error: unknown, io: CliIo, json: boolean): number {
  if (error instanceof StudioError) {
    if (json) {
      io.err(JSON.stringify({ error: { code: error.code, message: error.message, details: error.details ?? null } }, null, 2));
    } else {
      const lines = [error instanceof ContractValidationError ? `${error.message}:\n${renderIssues(error.issues)}` : `${error.message}`];
      if (Array.isArray(error.details) && error.code !== "contract-invalid") {
        for (const detail of error.details) {
          if (typeof detail === "string") lines.push(`  - ${detail}`);
          else if (typeof detail === "object" && detail !== null && "summary" in detail) lines.push(`  - ${(detail as { id: string }).id}: ${(detail as { summary: string }).summary}`);
        }
      }
      io.err(lines.join("\n"));
    }
    return error.exitCode;
  }
  const message = errorMessage(error, io.env);
  io.err(json ? JSON.stringify({ error: { code: "unexpected", message } }, null, 2) : `Unexpected error: ${message}`);
  if (io.env.STUDIO_DEBUG === "1" && error instanceof Error && error.stack !== undefined) io.err(redactSecrets(error.stack, io.env));
  return EXIT.failure;
}
