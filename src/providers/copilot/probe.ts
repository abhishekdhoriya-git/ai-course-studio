import { CapabilityReportSchema, type CapabilityReport, type CapabilityStatus, type FailureKind } from "../../contracts/capability.js";
import { UsageError } from "../../core/errors.js";
import { redactSecrets } from "../../core/redact.js";
import { ProviderError, type ProviderFailure, type ProviderModel } from "../types.js";
import { classifyCopilotError } from "./classify.js";
import type { CopilotRuntime, RuntimeAuth } from "./runtime.js";

export const MAX_PROBE_INVOCATIONS = 3;
export const DEFAULT_INVOCATION_TIMEOUT_MS = 60_000;
export const PROBE_SYSTEM = "You are a connectivity check. Reply with exactly the one word requested and nothing else.";
export const PROBE_PROMPT = "Reply with exactly one word: ok";

export interface ProbeOptions {
  /** Models to invoke once each. Invocation is billable, so it only happens when named here. */
  invokeModels?: readonly string[];
  invocationTimeoutMs?: number;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
}

type Issue = CapabilityReport["issues"][number];
type Invocation = CapabilityReport["invocations"][number];

const REMEDY_AUTH =
  "Sign in with the Copilot CLI (run `copilot`, then /login) or provide a token through COPILOT_GITHUB_TOKEN, GH_TOKEN or GITHUB_TOKEN, then re-run.";

const BY_KIND: Record<FailureKind, { code: string; status: CapabilityStatus; remedy?: string }> = {
  auth: { code: "not-authenticated", status: "needs-setup", remedy: REMEDY_AUTH },
  entitlement: {
    code: "not-entitled",
    status: "entitlement-denied",
    remedy: "Confirm the GitHub account has an active Copilot seat and that organisation policy enables the model.",
  },
  quota: {
    code: "quota-exhausted",
    status: "entitlement-denied",
    remedy: "Wait for the Copilot allowance to reset or raise the account's usage limit, then re-run.",
  },
  "rate-limit": { code: "rate-limited", status: "error", remedy: "Retry later." },
  timeout: { code: "timed-out", status: "error", remedy: "Retry; if it persists, check network access to GitHub Copilot." },
  unavailable: {
    code: "runtime-unavailable",
    status: "unavailable",
    remedy: "Check that @github/copilot-sdk and its platform runtime package are installed (npm ci) and that Node can start child processes.",
  },
  "invalid-request": { code: "request-rejected", status: "error" },
  unexpected: { code: "unexpected-failure", status: "error" },
};

/** Higher wins when several things went wrong: the most actionable explanation is reported. */
const STATUS_RANK: Record<CapabilityStatus, number> = { ready: 0, error: 1, unavailable: 2, "entitlement-denied": 3, "needs-setup": 4 };

const isUsable = (model: ProviderModel): boolean => model.policy === "enabled" || model.policy === "unreported";

/**
 * Finds out what the Copilot SDK route can actually do for this account. Metadata only unless models are
 * named in `invokeModels`. Provider problems never throw: they become explicit issues and a status, and
 * the probe stops at the first blocker that makes later steps meaningless (for example, no authentication).
 */
export async function probeCopilot(runtime: CopilotRuntime, options: ProbeOptions = {}): Promise<CapabilityReport> {
  const now = options.now ?? (() => new Date());
  const env = options.env ?? process.env;
  const requested = [...new Set(options.invokeModels ?? [])];
  if (requested.length > MAX_PROBE_INVOCATIONS) {
    throw new UsageError(`At most ${MAX_PROBE_INVOCATIONS} models can be invoked per probe (got ${requested.length}).`);
  }
  const invocationTimeoutMs = options.invocationTimeoutMs ?? DEFAULT_INVOCATION_TIMEOUT_MS;

  const issues: Issue[] = [];
  const invocations: Invocation[] = [];
  let status: CapabilityStatus = "ready";
  let auth: CapabilityReport["auth"] = { state: "unknown" };
  let runtimeInfo: CapabilityReport["runtime"] = { source: runtime.source, sdkPackage: "@github/copilot-sdk" };
  let models: ProviderModel[] = [];
  let quota: CapabilityReport["quota"];

  const fail = (failure: ProviderFailure, context: string): void => {
    const mapping = BY_KIND[failure.kind];
    issues.push({
      code: mapping.code,
      severity: "error",
      message: `${context}: ${failure.message}`.slice(0, 1000),
      ...(mapping.remedy === undefined ? {} : { remedy: mapping.remedy }),
    });
    if (STATUS_RANK[mapping.status] > STATUS_RANK[status]) status = mapping.status;
  };
  const failWith = (code: string, mappedStatus: CapabilityStatus, message: string, remedy?: string): void => {
    issues.push({ code, severity: "error", message, ...(remedy === undefined ? {} : { remedy }) });
    if (STATUS_RANK[mappedStatus] > STATUS_RANK[status]) status = mappedStatus;
  };
  const warn = (code: string, message: string): void => {
    issues.push({ code, severity: "warning", message: message.slice(0, 1000) });
  };

  try {
    const startup = await attempt(() => runtime.start(), env);
    if (!startup.ok) {
      fail(startup.failure, "Starting the Copilot runtime failed");
    } else {
      const info = await attempt(() => runtime.info(), env);
      if (info.ok) {
        runtimeInfo = {
          source: runtime.source,
          sdkPackage: "@github/copilot-sdk",
          ...(info.value.sdkVersion === undefined ? {} : { sdkVersion: info.value.sdkVersion }),
          ...(info.value.runtimeVersion === undefined ? {} : { runtimeVersion: info.value.runtimeVersion }),
          ...(info.value.protocolVersion === undefined ? {} : { protocolVersion: info.value.protocolVersion }),
        };
      } else {
        warn("runtime-info-unavailable", info.failure.message);
      }

      const authResult = await attempt(() => runtime.authStatus(), env);
      if (!authResult.ok) {
        auth = { state: authResult.failure.kind === "auth" ? "unauthenticated" : "unknown" };
        fail(authResult.failure, "Reading the authentication status failed");
      } else {
        auth = describeAuth(authResult.value, env);
        if (!authResult.value.isAuthenticated) {
          failWith("not-authenticated", "needs-setup", "The Copilot runtime is not authenticated, so models and entitlement cannot be checked.", REMEDY_AUTH);
        }
      }

      if (auth.state === "authenticated") {
        const listed = await attempt(() => runtime.listModels(), env);
        if (!listed.ok) {
          fail(listed.failure, "Listing models failed");
        } else {
          models = listed.value;
          const usable = models.filter(isUsable);
          if (models.length === 0) {
            failWith("no-models", "entitlement-denied", "The account is authenticated but the runtime lists no models.", BY_KIND.entitlement.remedy);
          } else if (usable.length === 0) {
            const disabled = models.filter((model) => model.policy === "disabled").length;
            failWith(
              "no-usable-models",
              "entitlement-denied",
              `${models.length} models are listed but none is enabled (${disabled} disabled, ${models.length - disabled} unconfigured).`,
              BY_KIND.entitlement.remedy,
            );
          }
        }

        const quotaResult = await attempt(() => runtime.quota(), env);
        if (quotaResult.ok) quota = quotaResult.value;
        else if (quotaResult.failure.kind === "auth") fail(quotaResult.failure, "Reading quota failed");
        else warn("quota-unavailable", `Quota could not be read: ${quotaResult.failure.message}`);

        if (models.length > 0) {
          for (const modelId of requested) {
            const outcome = await invoke(runtime, models, modelId, invocationTimeoutMs, env);
            invocations.push(outcome.invocation);
            if (outcome.failure !== undefined) fail(outcome.failure, `Invoking ${modelId} failed`);
            if (outcome.failure !== undefined && ["auth", "quota", "unavailable"].includes(outcome.failure.kind)) break;
          }
          if (status === "ready" && !models.some((entry) => entry.policy === "enabled") && !invocations.some((entry) => entry.outcome === "ok")) {
            warn(
              "no-model-confirmed-enabled",
              'No listed model reports policy "enabled" and none was invoked successfully, so usability is unproven. Re-run with --invoke <model> to prove one.',
            );
          }
        }
      }
    }
  } finally {
    const stopped = await attempt(() => runtime.stop(), env);
    if (!stopped.ok) warn("runtime-stop-failed", `The Copilot runtime did not stop cleanly: ${stopped.failure.message}`);
  }

  const report: CapabilityReport = {
    schemaVersion: "capability-report.v1",
    subject: "copilot-sdk-text-models",
    generatedAt: now().toISOString(),
    status,
    summary: summarize(status, auth, models, invocations, runtime.source),
    issues,
    runtime: runtimeInfo,
    auth,
    ...(quota === undefined ? {} : { quota }),
    models,
    invocations,
    bounds: { maxInvocations: MAX_PROBE_INVOCATIONS, invocationTimeoutMs },
  };
  return CapabilityReportSchema.parse(report);
}

async function invoke(
  runtime: CopilotRuntime,
  models: readonly ProviderModel[],
  modelId: string,
  timeoutMs: number,
  env: NodeJS.ProcessEnv,
): Promise<{ invocation: Invocation; failure?: ProviderFailure }> {
  const model = models.find((candidate) => candidate.id === modelId);
  if (model === undefined) {
    const failure: ProviderFailure = { kind: "invalid-request", message: `Model "${modelId}" is not in the runtime's model list.`, retryable: false };
    return { invocation: failed(modelId, 0, failure), failure };
  }
  if (!isUsable(model)) {
    const failure: ProviderFailure = {
      kind: "entitlement",
      message: `Model "${modelId}" is ${model.policy} for this account; it was not invoked.`,
      retryable: false,
    };
    return { invocation: failed(modelId, 0, failure), failure };
  }

  const started = performance.now();
  const result = await attempt(
    () => runtime.complete({ modelId, system: PROBE_SYSTEM, prompt: PROBE_PROMPT, timeoutMs, supportsReasoningEffort: model.supportsReasoningEffort }),
    env,
  );
  const latencyMs = Math.round(performance.now() - started);
  if (!result.ok) return { invocation: failed(modelId, latencyMs, result.failure), failure: result.failure };

  const preview = redactSecrets(result.value.text.trim(), env).slice(0, 120);
  const usage = result.value.usage;
  return {
    invocation: {
      modelId,
      outcome: "ok",
      latencyMs,
      ...(preview === "" ? {} : { replyPreview: preview }),
      ...(usage === undefined
        ? {}
        : {
            usage: {
              ...(usage.inputTokens === undefined ? {} : { inputTokens: usage.inputTokens }),
              ...(usage.outputTokens === undefined ? {} : { outputTokens: usage.outputTokens }),
              ...(usage.totalNanoAiu === undefined ? {} : { totalNanoAiu: usage.totalNanoAiu }),
            },
          }),
    },
  };
}

function failed(modelId: string, latencyMs: number, failure: ProviderFailure): Invocation {
  return {
    modelId,
    outcome: "error",
    latencyMs,
    failure: {
      kind: failure.kind,
      message: failure.message.slice(0, 1000),
      ...(failure.errorType === undefined ? {} : { errorType: failure.errorType }),
      ...(failure.statusCode === undefined || !Number.isInteger(failure.statusCode) ? {} : { statusCode: failure.statusCode }),
    },
  };
}

function describeAuth(auth: RuntimeAuth, env: NodeJS.ProcessEnv): CapabilityReport["auth"] {
  return {
    state: auth.isAuthenticated ? "authenticated" : "unauthenticated",
    ...(auth.authType === undefined ? {} : { authType: auth.authType }),
    ...(auth.host === undefined ? {} : { host: redactSecrets(auth.host, env).slice(0, 200) }),
    ...(auth.login === undefined ? {} : { login: redactSecrets(auth.login, env).slice(0, 100) }),
  };
}

function summarize(
  status: CapabilityStatus,
  auth: CapabilityReport["auth"],
  models: readonly ProviderModel[],
  invocations: readonly Invocation[],
  source: CapabilityReport["runtime"]["source"],
): string {
  const prefix = source === "offline-fixture" ? "OFFLINE TEST DOUBLE, NOT A REAL RESULT. " : "";
  switch (status) {
    case "ready": {
      const count = (policy: ProviderModel["policy"]): number => models.filter((model) => model.policy === policy).length;
      const unverified = models.length - count("disabled") - count("unconfigured") - count("enabled");
      const ok = invocations.filter((invocation) => invocation.outcome === "ok").length;
      const via = auth.authType === undefined ? "" : ` via ${auth.authType}`;
      const policies = `${count("enabled")} enabled, ${unverified} policy unreported, ${count("disabled")} disabled, ${count("unconfigured")} unconfigured`;
      const proof =
        invocations.length === 0
          ? "no invocation requested, so usability is not yet proven"
          : `${ok} of ${invocations.length} requested invocations succeeded`;
      return `${prefix}Authenticated${via}; ${models.length} models listed (${policies}); ${proof}.`;
    }
    case "needs-setup":
      return `${prefix}Copilot authentication is missing or invalid; nothing further could be checked.`;
    case "entitlement-denied":
      return `${prefix}Authenticated, but the account has no usable model or allowance for what was requested.`;
    case "unavailable":
      return `${prefix}The Copilot runtime could not be started or reached.`;
    case "error":
      return `${prefix}The probe hit an error; see the issues for details.`;
  }
}

async function attempt<T>(operation: () => Promise<T>, env: NodeJS.ProcessEnv): Promise<{ ok: true; value: T } | { ok: false; failure: ProviderFailure }> {
  try {
    return { ok: true, value: await operation() };
  } catch (error) {
    // Adapters are trusted to classify, not to scrub: redact at this boundary whatever they put in the message.
    const failure = error instanceof ProviderError ? error.failure : classifyCopilotError(error, env);
    return { ok: false, failure: { ...failure, message: redactSecrets(failure.message, env) } };
  }
}
