import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { CopilotClient } from "@github/copilot-sdk";
import { ProviderError } from "../src/providers/types.js";
import { createSdkRuntime } from "../src/providers/copilot/sdk.js";

const never = <T>(): Promise<T> => new Promise<T>(() => {});
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface StubSession {
  sessionId: string;
  on(event: string, handler: (event: { data: Record<string, unknown> }) => void): () => void;
  sendAndWait(prompt: string, timeout?: number): Promise<{ data: { content?: string } } | undefined>;
  abort(): Promise<void>;
  disconnect(): Promise<void>;
}

interface StubBehaviour {
  start?: () => Promise<void>;
  stop?: () => Promise<unknown>;
  createSession?: (config: Record<string, unknown>) => Promise<StubSession>;
  listTokenPriceUnits?: () => Promise<{ units: { modelId: string; unit: string }[] }>;
}

/** A stand-in for the SDK's client, used only by these offline tests. It never starts a process or touches the network. */
function stubClient(behaviour: StubBehaviour = {}) {
  const record = { deleted: [] as string[], forceStopped: 0, configs: [] as Record<string, unknown>[], scratchSeen: false };
  const client = {
    start: behaviour.start ?? (async () => undefined),
    stop: behaviour.stop ?? (async () => []),
    forceStop: async () => void (record.forceStopped += 1),
    getStatus: async () => ({ version: "9.9.9", protocolVersion: 3 }),
    getAuthStatus: async () => ({ isAuthenticated: true, authType: "stub", host: "https://stub.invalid", login: "stub-user" }),
    listModels: async () => [
      { id: "m1", name: "Model One", policy: { state: "enabled", terms: "" }, capabilities: { supports: { vision: false, reasoningEffort: true }, limits: { max_context_window_tokens: 1000 } }, billing: { tokenPrices: { inputPrice: 1, outputPrice: 2 } } },
    ],
    rpc: {
      models: { listTokenPriceUnits: behaviour.listTokenPriceUnits ?? (async () => ({ units: [{ modelId: "m1", unit: "ai_credits" }] })) },
      account: { getQuota: async () => ({ quotaSnapshots: {} }) },
    },
    createSession: async (config: Record<string, unknown>) => {
      record.configs.push(config);
      const dir = config.workingDirectory;
      record.scratchSeen = typeof dir === "string" && existsSync(dir);
      return (behaviour.createSession ?? defaultSession)(config);
    },
    deleteSession: async (id: string) => void record.deleted.push(id),
  };
  return { client: client as unknown as CopilotClient, record };
}

const defaultSession = async (): Promise<StubSession> => session("s-default");

function session(id: string, overrides: Partial<StubSession> = {}): StubSession {
  return {
    sessionId: id,
    on: () => () => undefined,
    sendAndWait: async () => ({ data: { content: "ok" } }),
    abort: async () => undefined,
    disconnect: async () => undefined,
    ...overrides,
  };
}

const request = { modelId: "m1", system: "system", prompt: "prompt", timeoutMs: 1_000, supportsReasoningEffort: true };

describe("SDK-backed runtime (stubbed client, offline)", () => {
  it("runs the call with no tools, every request denied, and an empty throwaway working directory it removes afterwards", async () => {
    const { client, record } = stubClient();
    const runtime = createSdkRuntime({ createClient: () => client });
    await runtime.start();
    await runtime.complete(request);

    const config = record.configs[0] as Record<string, unknown>;
    assert.deepEqual(config.availableTools, []);
    assert.deepEqual(config.excludedTools, ["builtin:*", "mcp:*", "custom:*"]);
    assert.deepEqual(config.systemMessage, { mode: "replace", content: "system" });
    assert.equal(config.enableSessionStore, false);
    assert.equal(config.reasoningEffort, "low");
    const denied = (config.onPermissionRequest as (request: unknown) => { kind: string })({ kind: "shell" });
    assert.equal(denied.kind, "reject");
    const directory = config.workingDirectory as string;
    assert.match(path.basename(directory), /^course-studio-probe-/);
    assert.equal(record.scratchSeen, true, "the directory existed while the session was created");
    assert.equal(existsSync(directory), false, "and is removed afterwards");
    assert.deepEqual(record.deleted, ["s-default"], "the session is deleted so nothing is left in the owner's session history");
  });

  it("sums the usage the runtime reports and returns the reply text", async () => {
    const { client } = stubClient({
      createSession: async () =>
        session("s-usage", {
          on: (_event, handler) => {
            handler({ data: { inputTokens: 40, outputTokens: 2, copilotUsage: { totalNanoAiu: 7 } } });
            handler({ data: { inputTokens: 5 } });
            return () => undefined;
          },
          sendAndWait: async () => ({ data: { content: "hello" } }),
        }),
    });
    const runtime = createSdkRuntime({ createClient: () => client });
    await runtime.start();
    assert.deepEqual(await runtime.complete(request), { text: "hello", usage: { inputTokens: 45, outputTokens: 2, totalNanoAiu: 7 } });
  });

  it("deletes a session whose creation finishes only after the caller gave up", async () => {
    const { client, record } = stubClient({
      createSession: async () => {
        await wait(80);
        return session("s-late");
      },
    });
    const runtime = createSdkRuntime({ createClient: () => client, cleanupTimeoutMs: 200 });
    await runtime.start();
    await assert.rejects(runtime.complete({ ...request, timeoutMs: 20 }), (error: unknown) => error instanceof ProviderError && error.failure.kind === "timeout");
    await wait(400);
    assert.deepEqual(record.deleted, ["s-late"]);
  });

  it("does not let a hanging abort or disconnect block cleanup", async () => {
    const { client, record } = stubClient({ createSession: async () => session("s-stuck", { abort: () => never<void>(), disconnect: () => never<void>() }) });
    const runtime = createSdkRuntime({ createClient: () => client, cleanupTimeoutMs: 40 });
    await runtime.start();
    const started = Date.now();
    assert.equal((await runtime.complete(request)).text, "ok");
    assert.ok(Date.now() - started < 1_500, "cleanup is bounded");
    assert.deepEqual(record.deleted, ["s-stuck"], "deletion is still attempted");
  });

  it("classifies a refused session as a typed failure", async () => {
    const { client } = stubClient({
      createSession: async () => {
        throw Object.assign(new Error("model not permitted"), { data: { errorType: "authorization", statusCode: 403 } });
      },
    });
    const runtime = createSdkRuntime({ createClient: () => client });
    await runtime.start();
    await assert.rejects(runtime.complete(request), (error: unknown) => error instanceof ProviderError && error.failure.kind === "entitlement" && error.failure.statusCode === 403);
  });

  it("does not hang listing models when the price-unit call stalls", async () => {
    const { client } = stubClient({ listTokenPriceUnits: () => never() });
    const runtime = createSdkRuntime({ createClient: () => client, requestTimeoutMs: 50 });
    await runtime.start();
    const models = await runtime.listModels();
    assert.equal(models[0]?.id, "m1");
    assert.equal(models[0]?.pricing?.unit, "unspecified");
    assert.equal(models[0]?.policy, "enabled");
  });

  it("reports an unloadable SDK or a failed start as typed, and force-stops when a graceful stop fails", async () => {
    const broken = createSdkRuntime({
      createClient: () => {
        throw new Error("Cannot find module '@github/copilot-sdk-win32-x64'");
      },
    });
    await assert.rejects(broken.start(), (error: unknown) => error instanceof ProviderError && error.failure.kind === "unavailable" && /could not be loaded/.test(error.message));

    const failing = stubClient({ start: async () => Promise.reject(new Error("spawn ENOENT")) });
    const startFails = createSdkRuntime({ createClient: () => failing.client });
    await assert.rejects(startFails.start(), (error: unknown) => error instanceof ProviderError && error.failure.kind === "unavailable");

    const messy = stubClient({ stop: async () => Promise.reject(new Error("will not stop")) });
    const runtime = createSdkRuntime({ createClient: () => messy.client });
    await runtime.start();
    await runtime.stop();
    assert.equal(messy.record.forceStopped, 1);
    await runtime.stop();
    assert.equal(messy.record.forceStopped, 1, "stopping twice is harmless");
  });

  it("identifies itself as the live SDK route", () => {
    assert.equal(createSdkRuntime().source, "live-sdk");
  });
});
