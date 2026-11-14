import { hashJson } from "../core/canonical.js";
import type { JobDefinition, StepDefinition } from "./job-types.js";
import type { JobRow } from "./ledger.js";

export interface ResolvedStepInputs {
  /** Outputs of the declared `reads`, which is all a step may see of earlier steps. */
  reads: ReadonlyMap<string, string>;
  /** The job's input artifacts, when the step declares it uses them. */
  jobInputIds: readonly string[];
  inputs: unknown;
  /** Covers the step's name and version, its own inputs, every artifact it may read, and the job inputs it uses. */
  inputHash: string;
}

/** Programming-error checks on a job definition, run before anything is executed or reviewed. */
export function validateDefinition(definition: JobDefinition): void {
  const seen = new Set<string>();
  for (const step of definition.steps) {
    if (seen.has(step.name)) throw new Error(`Job definition "${definition.kind}" repeats step name "${step.name}".`);
    for (const name of step.reads) {
      if (!seen.has(name)) throw new Error(`Step "${step.name}" reads "${name}", which is not an earlier step of "${definition.kind}".`);
    }
    seen.add(step.name);
  }
}

/**
 * The single place that decides what a step's result depends on. The runner uses it to key reuse and taint, and
 * the review gate uses it to prove the recorded results are still current for the job as it is defined now.
 */
export function resolveStepInputs(
  definition: JobDefinition,
  step: StepDefinition,
  job: JobRow,
  completedOutputs: ReadonlyMap<string, string>,
): ResolvedStepInputs {
  const reads = new Map<string, string>();
  for (const name of step.reads) {
    const artifactId = completedOutputs.get(name);
    if (artifactId === undefined) throw new Error(`Step "${step.name}" reads "${name}", which has no output yet.`);
    reads.set(name, artifactId);
  }
  const jobInputIds = step.usesJobInputs ? definition.inputArtifacts(job).map((input) => input.artifactId).sort() : [];
  const inputs = step.inputs({ job, outputs: reads });
  const inputHash = hashJson({ step: step.name, impl: step.implVersion, inputs, reads: [...reads].sort(), jobInputs: jobInputIds });
  return { reads, jobInputIds, inputs, inputHash };
}
