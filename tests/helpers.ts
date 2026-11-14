import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CourseBrief } from "../src/contracts/course-brief.js";
import type { ProviderModel, ProviderQuota } from "../src/providers/types.js";
import { ProviderError, type ProviderFailure } from "../src/providers/types.js";
import type { CompletionRequest, CompletionResult, CopilotRuntime, RuntimeAuth, RuntimeInfo } from "../src/providers/copilot/runtime.js";
import { openStudio, type Studio } from "../src/ledger/studio.js";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
export { SHA_A, SHA_B };

export const ILLUSTRATIVE_BRIEF_PATH = path.resolve(import.meta.dirname, "..", "examples", "course-brief.illustrative.json");

export const illustrativeBriefText = (): string => readFileSync(ILLUSTRATIVE_BRIEF_PATH, "utf8");

/** The illustrative sample, optionally edited. Deep-cloned so tests cannot affect each other. */
export function sampleBrief(edit?: (brief: Record<string, unknown>) => void): Record<string, unknown> {
  const brief = JSON.parse(illustrativeBriefText()) as Record<string, unknown>;
  edit?.(brief);
  return brief;
}

/** A brief that claims owner provenance. Only used to exercise the code path; the values are test data. */
export function ownerProvidedTestBrief(edit?: (brief: Record<string, unknown>) => void): Record<string, unknown> {
  return sampleBrief((brief) => {
    brief.provenance = "owner-provided";
    brief.title = "Offline test brief";
    edit?.(brief);
  });
}

export function tempDir(prefix = "studio-test-"): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  onExit(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const cleanups: (() => void)[] = [];
let exitHookInstalled = false;

/** Runs at process exit, newest first, so databases are closed before their directories are removed. */
export function onExit(cleanup: () => void): void {
  cleanups.push(cleanup);
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.once("exit", () => {
    for (const run of cleanups.reverse()) {
      try {
        run();
      } catch {
        // Best-effort cleanup of temporary test data.
      }
    }
  });
}

export interface TestClock {
  now: () => Date;
  advance(ms: number): void;
}

export function fakeClock(startIso = "2026-01-01T00:00:00.000Z"): TestClock {
  let time = Date.parse(startIso);
  return { now: () => new Date(time), advance: (ms) => void (time += ms) };
}

export function openTestStudio(clock: TestClock = fakeClock(), home = tempDir()): Studio {
  const studio = openStudio({ home, now: clock.now });
  onExit(() => studio.close());
  return studio;
}

export const asBrief = (value: Record<string, unknown>): CourseBrief => value as unknown as CourseBrief;

export function model(id: string, policy: ProviderModel["policy"] = "enabled", extra: Partial<ProviderModel> = {}): ProviderModel {
  return { id, name: id, policy, supportsVision: false, supportsReasoningEffort: false, ...extra };
}

export interface OfflineFakeCopilotScript {
  startFailure?: ProviderFailure;
  info?: RuntimeInfo;
  auth?: RuntimeAuth;
  authFailure?: ProviderFailure;
  models?: ProviderModel[];
  listModelsFailure?: ProviderFailure;
  quota?: ProviderQuota;
  quotaFailure?: ProviderFailure;
  /** Per-model completion result or failure. */
  completions?: Record<string, CompletionResult | ProviderFailure>;
  stopFailure?: ProviderFailure;
}

const isFailure = (value: CompletionResult | ProviderFailure): value is ProviderFailure => "kind" in value;

/** The OFFLINE TEST DOUBLE. It never contacts Copilot or any provider and exists only so the probe, runner and CLI
 * can be exercised deterministically. Nothing it returns may be presented as a real capability result.
 */
export class OfflineFakeCopilotRuntime implements CopilotRuntime {
  source: CopilotRuntime["source"] = "offline-fixture";
  readonly calls: string[] = [];
  readonly completed: CompletionRequest[] = [];

  constructor(private readonly script: OfflineFakeCopilotScript = {}) {}

  async start(): Promise<void> {
    this.calls.push("start");
    if (this.script.startFailure) throw new ProviderError(this.script.startFailure);
  }

  async stop(): Promise<void> {
    this.calls.push("stop");
    if (this.script.stopFailure) throw new ProviderError(this.script.stopFailure);
  }

  async info(): Promise<RuntimeInfo> {
    this.calls.push("info");
    return this.script.info ?? { sdkVersion: "0.0.0-offline-fake", runtimeVersion: "0.0.0-offline-fake", protocolVersion: 0 };
  }

  async authStatus(): Promise<RuntimeAuth> {
    this.calls.push("authStatus");
    if (this.script.authFailure) throw new ProviderError(this.script.authFailure);
    return this.script.auth ?? { isAuthenticated: true, authType: "offline-fake", host: "https://offline.invalid", login: "offline-fake-user" };
  }

  async listModels(): Promise<ProviderModel[]> {
    this.calls.push("listModels");
    if (this.script.listModelsFailure) throw new ProviderError(this.script.listModelsFailure);
    return this.script.models ?? [model("offline-model-a"), model("offline-model-b", "disabled")];
  }

  async quota(): Promise<ProviderQuota> {
    this.calls.push("quota");
    if (this.script.quotaFailure) throw new ProviderError(this.script.quotaFailure);
    return this.script.quota ?? {};
  }

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    this.calls.push(`complete:${request.modelId}`);
    this.completed.push(request);
    const scripted = this.script.completions?.[request.modelId];
    if (scripted === undefined) return { text: "ok", usage: { inputTokens: 12, outputTokens: 1, totalNanoAiu: 5 } };
    if (isFailure(scripted)) throw new ProviderError(scripted);
    return scripted;
  }
}

export const failure = (kind: ProviderFailure["kind"], message: string, retryable = false): ProviderFailure => ({ kind, message, retryable });

/**
 * TEST ONLY. The offline double, but claiming to be a live runtime, so tests can exercise the approval path for
 * non-fixture content without a network. It is not evidence of any real capability and production code never builds one.
 */
export class LiveClaimingCopilotRuntimeForGateTests extends OfflineFakeCopilotRuntime {
  constructor(script: OfflineFakeCopilotScript = {}) {
    super(script);
    this.source = "live-sdk";
  }
}
