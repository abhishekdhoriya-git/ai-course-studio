import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { CapabilityReport } from "../contracts/capability.js";
import { Id } from "../contracts/common.js";
import { CourseBriefSchema } from "../contracts/course-brief.js";
import { INTAKE_ASSESSMENT_VERSION, IntakeAssessmentSchema } from "../contracts/intake.js";
import { ContractValidationError, NeedsInputError, UsageError } from "../core/errors.js";
import { assessBriefText, outstandingInputs } from "../intake/assess.js";
import { transaction } from "../ledger/db.js";
import type { JobDefinition, StepArtifact, StepDefinition, StepOutcome } from "../ledger/job-types.js";
import type { JobRow } from "../ledger/ledger.js";
import type { Studio } from "../ledger/studio.js";
import { MAX_PROBE_INVOCATIONS, probeCopilot } from "../providers/copilot/probe.js";
import type { CopilotRuntime } from "../providers/copilot/runtime.js";

export const INTAKE_PROOF_KIND = "intake-proof";

const JobInput = z.strictObject({
  briefArtifactId: z.string().regex(/^[a-f0-9]{64}$/),
  invokeModels: z.array(z.string().min(1).max(100)).max(MAX_PROBE_INVOCATIONS),
});
type JobInput = z.infer<typeof JobInput>;

export interface IntakeProofDependencies {
  /** Creates the runtime used for the probe: the SDK-backed one in production, an explicit offline double in tests. */
  runtimeFactory: () => CopilotRuntime;
  /** Recorded in the step's input hash so results observed with ambient credentials ignored are never reused. */
  authMode: "ambient" | "ignore-ambient";
}

export interface CreateIntakeProofInput {
  briefText: string;
  jobId?: string;
  invokeModels?: readonly string[];
  /** Explicit choice to proceed with a brief that is only an illustrative sample (demonstration runs). */
  allowIllustrative?: boolean;
}

/**
 * Validates the brief before anything is persisted, so a malformed or incomplete brief creates no job. A valid
 * but illustrative brief is refused unless the caller explicitly opts into a demonstration run.
 */
export function createIntakeProofJob(studio: Studio, input: CreateIntakeProofInput): JobRow {
  const jobId = input.jobId ?? `${INTAKE_PROOF_KIND}-${randomBytes(4).toString("hex")}`;
  if (!Id.safeParse(jobId).success) {
    throw new UsageError(`Invalid job id "${jobId}": use 1-64 characters of a-z, 0-9, '.', '_' or '-'.`);
  }
  const assessment = assessBriefText(input.briefText);
  if (assessment.status === "invalid") throw new ContractValidationError("course-brief", assessment.issues);
  if (assessment.status === "incomplete") {
    throw new NeedsInputError(
      `The brief is missing ${assessment.missing.length} required owner value(s): ${assessment.missing.map((issue) => issue.path).join(", ")}.`,
      assessment.missing,
    );
  }
  if (assessment.status === "illustrative" && input.allowIllustrative !== true) {
    throw new NeedsInputError(
      'This brief is an illustrative sample, not an owner decision. Supply the owner\'s brief (provenance "owner-provided"), or pass --allow-illustrative for a demonstration run.',
      assessment.outstanding,
    );
  }

  const brief = assessment.brief;
  // One transaction: a job that cannot be created must not leave its brief behind in the ledger.
  return transaction(studio.db, () => {
    const record = studio.artifacts.putJson({
      kind: "course-brief",
      value: brief,
      origin: brief.provenance === "owner-provided" ? "owner-provided" : "illustrative-sample",
      label: brief.title,
    });
    const jobInput: JobInput = JobInput.parse({ briefArtifactId: record.artifactId, invokeModels: [...new Set(input.invokeModels ?? [])] });
    return studio.ledger.createJob({ jobId, kind: INTAKE_PROOF_KIND, title: `Intake and capability proof: ${brief.title}`, input: jobInput });
  });
}

const parseJobInput = (job: JobRow): JobInput => JobInput.parse(job.input);

const intakeStep: StepDefinition = {
  name: "intake",
  implVersion: "2",
  effects: "none",
  reuse: "shared",
  reads: [],
  usesJobInputs: true,
  deliverableAs: "intake-assessment",
  inputs: ({ job }) => ({ briefArtifactId: parseJobInput(job).briefArtifactId }),
  async run({ job, artifacts }): Promise<StepOutcome> {
    const { briefArtifactId } = parseJobInput(job);
    const parsed = CourseBriefSchema.safeParse(artifacts.readJson(briefArtifactId));
    if (!parsed.success) {
      return { status: "failed", code: "brief-invalid", message: "The stored brief no longer validates against course-brief.v1.", retryable: false };
    }
    const { outstanding, warnings } = outstandingInputs(parsed.data);
    const assessment = IntakeAssessmentSchema.parse({
      schemaVersion: INTAKE_ASSESSMENT_VERSION,
      briefId: parsed.data.briefId,
      briefArtifactId,
      provenance: parsed.data.provenance,
      outstanding,
      warnings,
    });
    return { status: "succeeded", artifact: { kind: "intake-assessment", content: { type: "json", value: assessment }, origin: "derived" } };
  },
};

/** Failure kinds that mean a request was refused before it could do anything. Anything else may have had an effect. */
const REFUSED_BEFORE_EFFECT: ReadonlySet<string> = new Set(["auth", "entitlement", "quota", "rate-limit", "invalid-request"]);

function probeStep(dependencies: IntakeProofDependencies): StepDefinition {
  return {
    name: "probe-copilot",
    implVersion: "2",
    // Invoking a model is a billable call outside this machine; a metadata-only probe is not.
    effects: (job) => (parseJobInput(job).invokeModels.length > 0 ? "external" : "none"),
    // A live observation is a snapshot of one job's moment. Another job, account or credential must observe for itself.
    reuse: "job-only",
    reads: [],
    usesJobInputs: false,
    deliverableAs: "capability-report",
    inputs: ({ job }) => ({ invokeModels: parseJobInput(job).invokeModels, authMode: dependencies.authMode }),
    async run({ job, now }): Promise<StepOutcome> {
      const report = await probeCopilot(dependencies.runtimeFactory(), { invokeModels: parseJobInput(job).invokeModels, now });
      const evidence: StepArtifact = {
        kind: "capability-report",
        content: { type: "json", value: report },
        // A report from an offline test double is a fixture, whatever it says; the review gate will not approve it.
        origin: report.runtime.source === "offline-fixture" ? "fixture" : "derived",
        provider: { name: "copilot-sdk" },
      };
      return outcomeFor(report, evidence);
    },
  };
}

function outcomeFor(report: CapabilityReport, evidence: StepArtifact): StepOutcome {
  const firstError = report.issues.find((issue) => issue.severity === "error");
  const code = firstError?.code ?? report.status;
  const message = firstError?.message ?? report.summary;
  switch (report.status) {
    case "ready":
      return { status: "succeeded", artifact: evidence };
    case "needs-setup":
    case "entitlement-denied":
      return { status: "needs-setup", code, message, ...(firstError?.remedy === undefined ? {} : { remedy: firstError.remedy }), evidence };
    case "unavailable":
    case "error": {
      const effectUncertain = report.invocations.some(
        (invocation) => invocation.outcome === "error" && invocation.failure !== undefined && !REFUSED_BEFORE_EFFECT.has(invocation.failure.kind),
      );
      return { status: "failed", code, message, retryable: true, evidence, effectUncertain };
    }
  }
}

export function intakeProofJob(dependencies: IntakeProofDependencies): JobDefinition {
  return {
    kind: INTAKE_PROOF_KIND,
    steps: [intakeStep, probeStep(dependencies)],
    inputArtifacts: (job) => [{ name: "course-brief", artifactId: parseJobInput(job).briefArtifactId }],
  };
}
