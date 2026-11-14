import type { CapabilityReport, FailureKind } from "../contracts/capability.js";

export type ProviderModel = CapabilityReport["models"][number];
export type ProviderQuota = NonNullable<CapabilityReport["quota"]>;

export interface ProviderFailure {
  kind: FailureKind;
  message: string;
  /** Transient failures may succeed on a later attempt; auth, entitlement and invalid requests will not. */
  retryable: boolean;
  errorType?: string | undefined;
  statusCode?: number | undefined;
}

/** The one error type provider adapters throw, so callers can branch on `failure.kind` instead of parsing messages. */
export class ProviderError extends Error {
  readonly failure: ProviderFailure;

  constructor(failure: ProviderFailure, options?: { cause?: unknown }) {
    super(failure.message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ProviderError";
    this.failure = failure;
  }
}

export interface ProviderUsage {
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
  /** Cost the runtime reported for the call, in nano-AI units. */
  totalNanoAiu?: number | undefined;
}
