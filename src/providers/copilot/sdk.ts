import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CopilotClient, CopilotClientOptions, ModelInfo } from "@github/copilot-sdk";
import { errorMessage } from "../../core/redact.js";
import { ProviderError, type ProviderModel, type ProviderQuota, type ProviderUsage } from "../types.js";
import { classifyCopilotError } from "./classify.js";
import type { CompletionRequest, CompletionResult, CopilotRuntime, RuntimeAuth, RuntimeInfo } from "./runtime.js";

type SdkSession = Awaited<ReturnType<CopilotClient["createSession"]>>;

export interface SdkRuntimeOptions {
  /** Ignore stored logins, gh CLI auth and environment tokens, as on a machine that has never signed in. */
  ignoreAmbientAuth?: boolean;
  startTimeoutMs?: number;
  requestTimeoutMs?: number;
  /** Upper bound for each best-effort cleanup call (abort, disconnect, delete, force-stop). */
  cleanupTimeoutMs?: number;
  /** Test seam. Production leaves this unset and gets the real `CopilotClient`, loaded lazily. */
  createClient?: (options: CopilotClientOptions) => Promise<CopilotClient> | CopilotClient;
}

const STOP_GRACE_MS = 10_000;

async function createRealClient(options: CopilotClientOptions): Promise<CopilotClient> {
  const sdk = await import("@github/copilot-sdk");
  return new sdk.CopilotClient(options);
}

/**
 * Copilot runtime backed by the supported `@github/copilot-sdk`. The SDK is loaded lazily so commands
 * that never talk to Copilot do not need it, and a missing or broken install surfaces as a typed
 * "unavailable" failure instead of a crash.
 */
export function createSdkRuntime(options: SdkRuntimeOptions = {}): CopilotRuntime {
  const startTimeoutMs = options.startTimeoutMs ?? 30_000;
  const requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
  const cleanupTimeoutMs = options.cleanupTimeoutMs ?? 5_000;
  let client: CopilotClient | undefined;

  const started = (): CopilotClient => {
    if (client === undefined) {
      throw new ProviderError({ kind: "unavailable", message: "The Copilot runtime has not been started.", retryable: false });
    }
    return client;
  };

  return {
    source: "live-sdk",

    async start() {
      const clientOptions: CopilotClientOptions = { logLevel: "error", ...(options.ignoreAmbientAuth === true ? { useLoggedInUser: false } : {}) };
      try {
        client = await (options.createClient ?? createRealClient)(clientOptions);
      } catch (cause) {
        throw new ProviderError(
          { kind: "unavailable", message: `@github/copilot-sdk could not be loaded: ${errorMessage(cause)}`, retryable: false },
          { cause },
        );
      }
      await guarded(client.start(), startTimeoutMs, "Starting the Copilot runtime");
    },

    async stop() {
      const current = client;
      client = undefined;
      if (current === undefined) return;
      const outcome = await Promise.race([
        current.stop().then(
          () => "stopped" as const,
          () => "slow" as const,
        ),
        delay(STOP_GRACE_MS).then(() => "slow" as const),
      ]);
      if (outcome === "slow") await bounded(current.forceStop(), cleanupTimeoutMs);
    },

    async info(): Promise<RuntimeInfo> {
      const status = await guarded(started().getStatus(), requestTimeoutMs, "Reading runtime status");
      return { runtimeVersion: status.version, protocolVersion: status.protocolVersion, sdkVersion: await readSdkVersion() };
    },

    async authStatus(): Promise<RuntimeAuth> {
      const auth = await guarded(started().getAuthStatus(), requestTimeoutMs, "Reading authentication status");
      return { isAuthenticated: auth.isAuthenticated, authType: auth.authType, host: auth.host, login: auth.login };
    },

    async listModels(): Promise<ProviderModel[]> {
      const active = started();
      const models = await guarded(active.listModels(), requestTimeoutMs, "Listing models");
      const units = new Map<string, string>();
      try {
        const priced = await guarded(active.rpc.models.listTokenPriceUnits(), requestTimeoutMs, "Reading token price units");
        for (const entry of priced.units) units.set(entry.modelId, entry.unit);
      } catch {
        // Price units are informational; their absence must not hide the model list.
      }
      return models.map((model) => normalizeModel(model, units));
    },

    async quota(): Promise<ProviderQuota> {
      const result = await guarded(started().rpc.account.getQuota({}), requestTimeoutMs, "Reading quota");
      const out: ProviderQuota = {};
      for (const [name, snapshot] of Object.entries(result.quotaSnapshots)) {
        if (snapshot === undefined) continue;
        const resetDate = toIso(snapshot.resetDate);
        out[clip(name, 60)] = {
          unlimited: snapshot.isUnlimitedEntitlement,
          entitlementRequests: snapshot.entitlementRequests,
          usedRequests: snapshot.usedRequests,
          remainingPercentage: snapshot.remainingPercentage,
          ...(resetDate === undefined ? {} : { resetDate }),
        };
      }
      return out;
    },

    complete: (request) => completeWithoutTools(started(), request, cleanupTimeoutMs),
  };
}

/** Best-effort cleanup step: never throws and never waits longer than `ms`. */
async function bounded(work: Promise<unknown> | undefined, ms: number): Promise<void> {
  if (work === undefined) return;
  await Promise.race([work.then(() => undefined, () => undefined), delay(ms)]);
}

async function discard(client: CopilotClient, session: SdkSession, cleanupMs: number): Promise<void> {
  await bounded(session.abort(), cleanupMs);
  await bounded(session.disconnect(), cleanupMs);
  await bounded(client.deleteSession(session.sessionId), cleanupMs);
}

async function completeWithoutTools(client: CopilotClient, request: CompletionRequest, cleanupMs: number): Promise<CompletionResult> {
  const scratch = await mkdtemp(path.join(tmpdir(), "course-studio-probe-"));
  let session: SdkSession | undefined;
  try {
    // Defence in depth: no allowed tools, every tool source excluded, and a permission handler that
    // rejects anything that still gets requested. The working directory is an empty throwaway folder.
    const creation = client.createSession({
      model: request.modelId,
      availableTools: [],
      excludedTools: ["builtin:*", "mcp:*", "custom:*"],
      workingDirectory: scratch,
      systemMessage: { mode: "replace", content: request.system },
      onPermissionRequest: () => ({ kind: "reject", feedback: "Tools are not permitted in capability probes." }),
      enableSessionStore: false,
      infiniteSessions: { enabled: false },
      ...(request.supportsReasoningEffort ? { reasoningEffort: "low" as const } : {}),
    });
    try {
      session = await guarded(creation, request.timeoutMs, "Creating the probe session");
    } catch (error) {
      // If creation completes after we gave up, the session still exists in the runtime: remove it when it arrives.
      void creation.then((late) => discard(client, late, cleanupMs), () => undefined);
      throw error;
    }

    const usage: ProviderUsage = {};
    const stopListening = session.on("assistant.usage", (event) => {
      const data = event.data;
      if (data.inputTokens !== undefined) usage.inputTokens = (usage.inputTokens ?? 0) + data.inputTokens;
      if (data.outputTokens !== undefined) usage.outputTokens = (usage.outputTokens ?? 0) + data.outputTokens;
      if (data.copilotUsage !== undefined) usage.totalNanoAiu = (usage.totalNanoAiu ?? 0) + data.copilotUsage.totalNanoAiu;
    });
    try {
      const reply = await guarded(session.sendAndWait(request.prompt, request.timeoutMs), request.timeoutMs + 5_000, "Waiting for the model reply");
      return { text: reply?.data.content ?? "", usage: Object.keys(usage).length === 0 ? undefined : usage };
    } finally {
      stopListening();
    }
  } finally {
    if (session !== undefined) await discard(client, session, cleanupMs);
    await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
  }
}

function normalizeModel(model: ModelInfo, units: ReadonlyMap<string, string>): ProviderModel {
  const limits = model.capabilities?.limits;
  const prices = model.billing?.tokenPrices;
  const entry: ProviderModel = {
    id: clip(model.id, 100),
    name: clip(model.name || model.id, 200),
    policy: model.policy?.state ?? "unreported",
    supportsVision: model.capabilities?.supports?.vision === true,
    supportsReasoningEffort: model.capabilities?.supports?.reasoningEffort === true,
  };
  if (limits?.max_context_window_tokens !== undefined) entry.contextWindowTokens = Math.max(0, Math.trunc(limits.max_context_window_tokens));
  if (limits?.max_output_tokens !== undefined) entry.maxOutputTokens = Math.max(0, Math.trunc(limits.max_output_tokens));
  if (prices !== undefined) {
    entry.pricing = {
      unit: clip(units.get(model.id) ?? "unspecified", 40),
      ...(positive(prices.batchSize) ? { batchSize: prices.batchSize } : {}),
      ...(nonNegative(prices.inputPrice) ? { inputPrice: prices.inputPrice } : {}),
      ...(nonNegative(prices.outputPrice) ? { outputPrice: prices.outputPrice } : {}),
      ...(nonNegative(prices.cacheReadPrice) ? { cacheReadPrice: prices.cacheReadPrice } : {}),
    };
  }
  return entry;
}

async function guarded<T>(operation: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new ProviderError({ kind: "timeout", message: `${label} timed out after ${timeoutMs} ms.`, retryable: true })),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([operation, timeout]);
  } catch (cause) {
    if (cause instanceof ProviderError) throw cause;
    throw new ProviderError(classifyCopilotError(cause), { cause });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    // The losing branch must not become an unhandled rejection.
    operation.catch(() => undefined);
  }
}

async function readSdkVersion(): Promise<string | undefined> {
  try {
    const entry = fileURLToPath(import.meta.resolve("@github/copilot-sdk"));
    const manifest = JSON.parse(await readFile(path.join(path.dirname(entry), "..", "package.json"), "utf8")) as { version?: unknown };
    return typeof manifest.version === "string" ? manifest.version : undefined;
  } catch {
    return undefined;
  }
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms).unref());
const clip = (text: string, max: number): string => (text.length <= max ? text : text.slice(0, max));
const positive = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0;
const nonNegative = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value >= 0;

function toIso(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const time = Date.parse(value);
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
}
