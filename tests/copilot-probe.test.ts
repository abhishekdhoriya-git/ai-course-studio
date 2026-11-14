import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UsageError } from "../src/core/errors.js";
import { DEFAULT_INVOCATION_TIMEOUT_MS, PROBE_PROMPT, PROBE_SYSTEM, probeCopilot } from "../src/providers/copilot/probe.js";
import { LiveClaimingCopilotRuntimeForGateTests, OfflineFakeCopilotRuntime, failure, model } from "./helpers.js";

const fixedNow = () => new Date("2026-01-01T00:00:00.000Z");
const codes = (report: Awaited<ReturnType<typeof probeCopilot>>): string[] => report.issues.map((issue) => `${issue.severity}:${issue.code}`);

describe("Copilot capability probe (offline double)", () => {
  it("reports what the runtime says, without inventing usability, and invokes nothing by default", async () => {
    const runtime = new OfflineFakeCopilotRuntime({
      models: [
        model("enabled-model", "enabled", { contextWindowTokens: 1000, pricing: { unit: "ai_credits", inputPrice: 10, outputPrice: 50 } }),
        model("silent-model", "unreported"),
        model("blocked-model", "disabled"),
      ],
      quota: { premium_interactions: { unlimited: false, entitlementRequests: 100, usedRequests: 3, remainingPercentage: 97 } },
    });
    const report = await probeCopilot(runtime, { now: fixedNow });

    assert.equal(report.status, "ready");
    assert.deepEqual(runtime.calls, ["start", "info", "authStatus", "listModels", "quota", "stop"]);
    assert.deepEqual(report.models.map((entry) => `${entry.id}:${entry.policy}`), ["enabled-model:enabled", "silent-model:unreported", "blocked-model:disabled"]);
    assert.equal(report.models[0]?.pricing?.unit, "ai_credits");
    assert.equal(report.quota?.premium_interactions?.usedRequests, 3);
    assert.equal(report.invocations.length, 0);
    assert.match(report.summary, /1 enabled, 1 policy unreported, 1 disabled.*usability is not yet proven/);
    assert.equal(report.generatedAt, "2026-01-01T00:00:00.000Z");
  });

  it("stops at missing authentication with an explicit needs-setup status and never asks for models", async () => {
    const runtime = new OfflineFakeCopilotRuntime({ auth: { isAuthenticated: false } });
    const report = await probeCopilot(runtime, { now: fixedNow, invokeModels: ["offline-model-a"] });

    assert.equal(report.status, "needs-setup");
    assert.equal(report.auth.state, "unauthenticated");
    assert.deepEqual(codes(report), ["error:not-authenticated"]);
    assert.match(report.issues[0]?.remedy ?? "", /COPILOT_GITHUB_TOKEN/);
    assert.deepEqual(runtime.calls, ["start", "info", "authStatus", "stop"]);
    assert.equal(report.models.length, 0);
    assert.equal(report.invocations.length, 0);
  });

  it("treats an authentication failure while listing models (for example an expired token) as needs-setup", async () => {
    const runtime = new OfflineFakeCopilotRuntime({ listModelsFailure: failure("auth", "Request models.list failed with message: Not authenticated.") });
    const report = await probeCopilot(runtime, { now: fixedNow });
    assert.equal(report.status, "needs-setup");
    assert.equal(report.auth.state, "authenticated");
    assert.match(report.issues[0]?.message ?? "", /Listing models failed/);
  });

  it("reports entitlement denial separately from missing authentication", async () => {
    const denied = await probeCopilot(new OfflineFakeCopilotRuntime({ listModelsFailure: failure("entitlement", "Copilot is not enabled for this account") }), { now: fixedNow });
    assert.equal(denied.status, "entitlement-denied");
    assert.match(denied.issues[0]?.remedy ?? "", /Copilot seat/);

    const none = await probeCopilot(new OfflineFakeCopilotRuntime({ models: [] }), { now: fixedNow });
    assert.equal(none.status, "entitlement-denied");
    assert.deepEqual(codes(none), ["error:no-models"]);

    const nothingEnabled = await probeCopilot(new OfflineFakeCopilotRuntime({ models: [model("a", "disabled"), model("b", "unconfigured")] }), { now: fixedNow });
    assert.equal(nothingEnabled.status, "entitlement-denied");
    assert.match(nothingEnabled.issues[0]?.message ?? "", /none is enabled \(1 disabled, 1 unconfigured\)/);
  });

  it("reports an unavailable runtime and still stops it", async () => {
    const runtime = new OfflineFakeCopilotRuntime({ startFailure: failure("unavailable", "spawn ENOENT", true) });
    const report = await probeCopilot(runtime, { now: fixedNow });
    assert.equal(report.status, "unavailable");
    assert.deepEqual(runtime.calls, ["start", "stop"]);
    assert.match(report.issues[0]?.remedy ?? "", /npm ci/);
  });

  it("does not let optional quota or a messy shutdown turn a ready account into a failure", async () => {
    const report = await probeCopilot(
      new OfflineFakeCopilotRuntime({ quotaFailure: failure("unexpected", "quota endpoint down"), stopFailure: failure("unexpected", "kill failed") }),
      { now: fixedNow },
    );
    assert.equal(report.status, "ready");
    assert.deepEqual(codes(report), ["warning:quota-unavailable", "warning:runtime-stop-failed"]);
  });

  it("does escalate an authentication failure that only shows up when reading quota", async () => {
    const report = await probeCopilot(new OfflineFakeCopilotRuntime({ quotaFailure: failure("auth", "token revoked") }), { now: fixedNow });
    assert.equal(report.status, "needs-setup");
    assert.deepEqual(codes(report), ["error:not-authenticated"]);
  });

  it("does not call a list of models with no reported policy proven usable, until one has been invoked", async () => {
    const unproven = await probeCopilot(new OfflineFakeCopilotRuntime({ models: [model("silent", "unreported")] }), { now: fixedNow });
    assert.equal(unproven.status, "ready");
    assert.deepEqual(codes(unproven), ["warning:no-model-confirmed-enabled"]);

    const proven = await probeCopilot(new OfflineFakeCopilotRuntime({ models: [model("silent", "unreported")] }), { now: fixedNow, invokeModels: ["silent"] });
    assert.deepEqual(codes(proven), []);
  });

  it("scrubs secrets that an adapter left in a failure message", async () => {
    const leaked = `ghp_${"Aa1B".repeat(9)}`;
    const report = await probeCopilot(new OfflineFakeCopilotRuntime({ listModelsFailure: failure("unexpected", `provider said ${leaked}`) }), { now: fixedNow, env: {} });
    assert.equal(report.status, "error");
    assert.ok(!JSON.stringify(report).includes("ghp_"));
  });

  it("records whether the runtime was live or an offline double, and labels the double in its own summary", async () => {
    const offline = await probeCopilot(new OfflineFakeCopilotRuntime(), { now: fixedNow });
    assert.equal(offline.runtime.source, "offline-fixture");
    assert.match(offline.summary, /^OFFLINE TEST DOUBLE, NOT A REAL RESULT\. /);

    const live = await probeCopilot(new LiveClaimingCopilotRuntimeForGateTests(), { now: fixedNow });
    assert.equal(live.runtime.source, "live-sdk");
    assert.doesNotMatch(live.summary, /OFFLINE/);
  });
});

describe("Copilot capability probe invocations (offline double)", () => {
  it("makes a tool-free, minimal request only for the models named, and records real usage", async () => {
    const runtime = new OfflineFakeCopilotRuntime({
      models: [model("cheap", "enabled", { supportsReasoningEffort: true }), model("other")],
      completions: { cheap: { text: "ok", usage: { inputTokens: 40, outputTokens: 1, totalNanoAiu: 7 } } },
    });
    const report = await probeCopilot(runtime, { now: fixedNow, invokeModels: ["cheap", "cheap"] });

    assert.equal(report.status, "ready");
    assert.equal(runtime.completed.length, 1, "duplicate model ids are invoked once");
    assert.deepEqual(runtime.completed[0], {
      modelId: "cheap",
      system: PROBE_SYSTEM,
      prompt: PROBE_PROMPT,
      timeoutMs: DEFAULT_INVOCATION_TIMEOUT_MS,
      supportsReasoningEffort: true,
    });
    const [invocation] = report.invocations;
    assert.equal(invocation?.outcome, "ok");
    assert.equal(invocation?.replyPreview, "ok");
    assert.deepEqual(invocation?.usage, { inputTokens: 40, outputTokens: 1, totalNanoAiu: 7 });
    assert.match(report.summary, /1 of 1 requested invocations succeeded/);
  });

  it("refuses to call a model the runtime says is disabled, or does not list, and says why", async () => {
    const runtime = new OfflineFakeCopilotRuntime({ models: [model("on"), model("off", "disabled")] });
    const report = await probeCopilot(runtime, { now: fixedNow, invokeModels: ["off", "ghost"] });

    assert.equal(report.status, "entitlement-denied");
    assert.equal(runtime.completed.length, 0);
    assert.deepEqual(report.invocations.map((entry) => `${entry.modelId}:${entry.failure?.kind}`), ["off:entitlement", "ghost:invalid-request"]);
  });

  it("surfaces a provider-side entitlement or quota denial from an invocation", async () => {
    const entitlement = await probeCopilot(
      new OfflineFakeCopilotRuntime({ models: [model("m")], completions: { m: failure("entitlement", "policy blocks this model") } }),
      { now: fixedNow, invokeModels: ["m"] },
    );
    assert.equal(entitlement.status, "entitlement-denied");
    assert.equal(entitlement.models.length, 1, "discovery results are kept alongside the failure");

    const quota = await probeCopilot(
      new OfflineFakeCopilotRuntime({ models: [model("m")], completions: { m: failure("quota", "quota_exceeded") } }),
      { now: fixedNow, invokeModels: ["m"] },
    );
    assert.equal(quota.status, "entitlement-denied");
    assert.deepEqual(codes(quota), ["error:quota-exhausted"]);
  });

  it("stops invoking further models once authentication or quota has failed", async () => {
    const runtime = new OfflineFakeCopilotRuntime({
      models: [model("a"), model("b")],
      completions: { a: failure("auth", "token revoked") },
    });
    const report = await probeCopilot(runtime, { now: fixedNow, invokeModels: ["a", "b"] });
    assert.equal(report.status, "needs-setup");
    assert.deepEqual(runtime.completed.map((request) => request.modelId), ["a"]);
  });

  it("redacts anything secret-looking from the reply preview and error text", async () => {
    const leaked = `ghp_${"Aa1B".repeat(9)}`;
    const report = await probeCopilot(new OfflineFakeCopilotRuntime({ models: [model("m")], completions: { m: { text: `ok ${leaked}` } } }), {
      now: fixedNow,
      invokeModels: ["m"],
      env: {},
    });
    assert.ok(!JSON.stringify(report).includes("ghp_"));
  });

  it("caps invocations before touching the runtime", async () => {
    const runtime = new OfflineFakeCopilotRuntime();
    await assert.rejects(probeCopilot(runtime, { invokeModels: ["a", "b", "c", "d"] }), UsageError);
    assert.deepEqual(runtime.calls, []);
  });
});
