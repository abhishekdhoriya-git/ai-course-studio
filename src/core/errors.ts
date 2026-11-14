export type ExitCode = 0 | 1 | 2 | 3 | 4;

/** Process exit codes shared by the CLI. 3 means "honestly incomplete", not "broken". */
export const EXIT = {
  ok: 0,
  failure: 1,
  invalidInput: 2,
  needsSetupOrInput: 3,
  refused: 4,
} as const satisfies Record<string, ExitCode>;

export class StudioError extends Error {
  readonly code: string;
  readonly exitCode: ExitCode;
  readonly details: unknown;

  constructor(code: string, message: string, options: { exitCode?: ExitCode; details?: unknown; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.exitCode = options.exitCode ?? EXIT.failure;
    this.details = options.details;
  }
}

export interface ContractIssue {
  path: string;
  message: string;
  /** "missing" = the owner has not supplied a required value yet; "invalid" = a supplied value is wrong. */
  kind: "missing" | "invalid";
}

export class ContractValidationError extends StudioError {
  readonly issues: ContractIssue[];

  constructor(contract: string, issues: ContractIssue[]) {
    super("contract-invalid", `${contract} failed validation (${issues.length} issue${issues.length === 1 ? "" : "s"})`, {
      exitCode: EXIT.invalidInput,
      details: issues,
    });
    this.issues = issues;
  }
}

export class UsageError extends StudioError {
  constructor(message: string) {
    super("usage", message, { exitCode: EXIT.invalidInput });
  }
}

/** The tool cannot honestly continue until the owner supplies something. Not a malfunction. */
export class NeedsInputError extends StudioError {
  constructor(message: string, details?: unknown) {
    super("needs-input", message, { exitCode: EXIT.needsSetupOrInput, details });
  }
}

export class NotFoundError extends StudioError {
  constructor(what: string, id: string) {
    super("not-found", `${what} not found: ${id}`, { exitCode: EXIT.invalidInput });
  }
}

export class JobBusyError extends StudioError {
  constructor(jobId: string, owner: string, until: string) {
    super("job-busy", `Job ${jobId} is being worked on by ${owner} (lease valid until ${until}).`, { exitCode: EXIT.refused });
  }
}

export class StaleRevisionError extends StudioError {
  constructor(message: string, details: { expected?: string; supplied?: string }) {
    super("stale-revision", message, { exitCode: EXIT.refused, details });
  }
}

export class ReviewBlockedError extends StudioError {
  constructor(message: string, blockers: string[]) {
    super("review-blocked", message, { exitCode: EXIT.refused, details: blockers });
  }
}

export class ReviewRequiredError extends StudioError {
  constructor(message: string, details?: unknown) {
    super("review-required", message, { exitCode: EXIT.refused, details });
  }
}

export class ArtifactIntegrityError extends StudioError {
  constructor(message: string) {
    super("artifact-integrity", message, { exitCode: EXIT.failure });
  }
}

export class ArtifactConflictError extends StudioError {
  constructor(message: string) {
    super("artifact-conflict", message, { exitCode: EXIT.refused });
  }
}
