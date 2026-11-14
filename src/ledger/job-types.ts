import type { ArtifactKind, ArtifactOrigin, ArtifactRecord } from "../contracts/asset.js";
import type { ArtifactStore } from "./artifacts.js";
import type { JobRow } from "./ledger.js";

export type StepContent = { type: "json"; value: unknown } | { type: "bytes"; bytes: Uint8Array; mediaType: string };

export interface StepArtifact {
  kind: ArtifactKind;
  content: StepContent;
  /**
   * Declared origin. The runner raises it to the least trustworthy origin among the artifacts the step is allowed to
   * read (its declared `reads` and, if `usesJobInputs`, the job's inputs), so a step cannot launder what it consumed.
   */
  origin: ArtifactOrigin;
  provider?: ArtifactRecord["provider"];
  label?: string;
}

export type StepOutcome =
  | { status: "succeeded"; artifact: StepArtifact }
  /** Something outside the tool must change first (credentials, entitlement, tooling). Raise it before causing external effects. */
  | { status: "needs-setup"; code: string; message: string; remedy?: string; evidence?: StepArtifact }
  /** The owner has to supply or decide something. Raise it before causing external effects. */
  | { status: "needs-input"; code: string; message: string; remedy?: string; evidence?: StepArtifact }
  | {
      status: "failed";
      code: string;
      message: string;
      retryable: boolean;
      evidence?: StepArtifact;
      /**
       * For steps with external effects: set to false only when the failure is known to have happened before any effect
       * (for example a request rejected for authentication). Left unset, the effect is assumed possible and the step waits
       * for the operator to reconcile it instead of repeating itself.
       */
      effectUncertain?: boolean;
    };

export interface StepContext {
  job: JobRow;
  artifacts: ArtifactStore;
  /** Output artifact ids of the steps named in `reads`, and no others. */
  outputs: ReadonlyMap<string, string>;
  now: () => Date;
}

export type Effects = "none" | "external";

export interface StepDefinition {
  name: string;
  /** Bump when the step's logic changes so cached results and earlier approvals stop being treated as current. */
  implVersion: string;
  /**
   * "external" means a run may change something outside this machine (for example a billable provider call).
   * An interrupted or uncertain external attempt is never repeated automatically; it waits for `--allow-repeat`.
   */
  effects: Effects | ((job: JobRow) => Effects);
  /**
   * "shared": a result any job produced from identical inputs may be reused. "job-only": the step records a snapshot of
   * something live; it is reused only within its own job, and every other job must observe for itself.
   */
  reuse: "shared" | "job-only";
  /** Names of earlier steps whose outputs this step may read. Anything else is invisible to it. */
  reads: readonly string[];
  /** Whether the step reads the job's input artifacts. If so, their ids key the result and their origins taint it. */
  usesJobInputs: boolean;
  /** Name under which this step's output belongs to the owner-reviewed deliverable; omit for intermediates. */
  deliverableAs?: string;
  /** Everything else the result depends on. JSON-serialisable. */
  inputs(context: { job: JobRow; outputs: ReadonlyMap<string, string> }): unknown;
  run(context: StepContext, inputs: unknown): Promise<StepOutcome>;
}

export interface JobDefinition {
  kind: string;
  steps: readonly StepDefinition[];
  /** Artifacts handed to the job rather than produced by it. They are part of what the owner reviews. */
  inputArtifacts(job: JobRow): { name: string; artifactId: string }[];
}

export function effectsOf(step: StepDefinition, job: JobRow): Effects {
  return typeof step.effects === "function" ? step.effects(job) : step.effects;
}
