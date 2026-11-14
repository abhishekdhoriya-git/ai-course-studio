import type { ProviderModel, ProviderQuota, ProviderUsage } from "../types.js";

export interface RuntimeInfo {
  sdkVersion?: string | undefined;
  runtimeVersion?: string | undefined;
  protocolVersion?: number | undefined;
}

export interface RuntimeAuth {
  isAuthenticated: boolean;
  authType?: string | undefined;
  host?: string | undefined;
  login?: string | undefined;
}

export interface CompletionRequest {
  modelId: string;
  system: string;
  prompt: string;
  timeoutMs: number;
  supportsReasoningEffort: boolean;
}

export interface CompletionResult {
  text: string;
  usage?: ProviderUsage | undefined;
}

/**
 * The narrow surface this studio needs from the Copilot runtime. Methods throw ProviderError (or anything
 * `classifyCopilotError` understands). The SDK-backed implementation lives in `sdk.ts`; tests use an
 * explicitly named offline double.
 */
export interface CopilotRuntime {
  /** Whether this runtime talks to the real SDK or is an offline test double. Recorded in every report. */
  readonly source: "live-sdk" | "offline-fixture";
  start(): Promise<void>;
  stop(): Promise<void>;
  info(): Promise<RuntimeInfo>;
  authStatus(): Promise<RuntimeAuth>;
  listModels(): Promise<ProviderModel[]>;
  quota(): Promise<ProviderQuota>;
  /** One tool-less text completion. Billable: callers must have been asked for it explicitly. */
  complete(request: CompletionRequest): Promise<CompletionResult>;
}
