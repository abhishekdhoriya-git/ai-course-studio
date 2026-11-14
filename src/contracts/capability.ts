import { z } from "zod";
import { Id, IsoTimestamp, Text } from "./common.js";

export const CAPABILITY_REPORT_VERSION = "capability-report.v1";

export const CapabilityStatus = z.enum(["ready", "needs-setup", "entitlement-denied", "unavailable", "error"]);
export type CapabilityStatus = z.infer<typeof CapabilityStatus>;

export const FailureKind = z.enum(["auth", "entitlement", "quota", "rate-limit", "timeout", "unavailable", "invalid-request", "unexpected"]);
export type FailureKind = z.infer<typeof FailureKind>;

const Issue = z.strictObject({
  code: Id,
  severity: z.enum(["error", "warning"]),
  message: Text(1000),
  remedy: Text(1000).optional(),
});

const ModelEntry = z.strictObject({
  id: Text(100),
  name: Text(200),
  /** "unreported" means the runtime did not state a policy; it is not the same as disabled. */
  policy: z.enum(["enabled", "disabled", "unconfigured", "unreported"]),
  contextWindowTokens: z.int().min(0).optional(),
  maxOutputTokens: z.int().min(0).optional(),
  supportsVision: z.boolean(),
  supportsReasoningEffort: z.boolean(),
  pricing: z
    .strictObject({
      unit: Text(40),
      batchSize: z.number().positive().optional(),
      inputPrice: z.number().min(0).optional(),
      outputPrice: z.number().min(0).optional(),
      cacheReadPrice: z.number().min(0).optional(),
    })
    .optional(),
});

const Invocation = z.strictObject({
  modelId: Text(100),
  outcome: z.enum(["ok", "error"]),
  latencyMs: z.int().min(0),
  replyPreview: Text(120).optional(),
  usage: z
    .strictObject({
      inputTokens: z.int().min(0).optional(),
      outputTokens: z.int().min(0).optional(),
      totalNanoAiu: z.number().min(0).optional(),
    })
    .optional(),
  failure: z
    .strictObject({
      kind: FailureKind,
      message: Text(1000),
      errorType: Text(100).optional(),
      statusCode: z.int().optional(),
    })
    .optional(),
});

const QuotaSnapshot = z.strictObject({
  unlimited: z.boolean(),
  entitlementRequests: z.number(),
  usedRequests: z.number(),
  remainingPercentage: z.number(),
  resetDate: IsoTimestamp.optional(),
});

/**
 * Evidence of what the supported Copilot SDK route can actually do for this account right now.
 * Nothing in it is assumed: models, policy and quota are what the runtime reported, and any
 * invocation is a real call whose usage is recorded.
 */
export const CapabilityReportSchema = z.strictObject({
  schemaVersion: z.literal(CAPABILITY_REPORT_VERSION),
  subject: z.literal("copilot-sdk-text-models"),
  generatedAt: IsoTimestamp,
  status: CapabilityStatus,
  summary: Text(500),
  issues: z.array(Issue),
  runtime: z.strictObject({
    /** "offline-fixture" marks a report produced by a test double. It can never be approved as a real result. */
    source: z.enum(["live-sdk", "offline-fixture"]),
    sdkPackage: z.literal("@github/copilot-sdk"),
    sdkVersion: Text(40).optional(),
    runtimeVersion: Text(40).optional(),
    protocolVersion: z.int().optional(),
  }),
  auth: z.strictObject({
    state: z.enum(["authenticated", "unauthenticated", "unknown"]),
    authType: Text(40).optional(),
    host: Text(200).optional(),
    login: Text(100).optional(),
  }),
  quota: z.record(z.string(), QuotaSnapshot).optional(),
  models: z.array(ModelEntry),
  invocations: z.array(Invocation),
  bounds: z.strictObject({ maxInvocations: z.int().min(0), invocationTimeoutMs: z.int().min(1) }),
});

export type CapabilityReport = z.infer<typeof CapabilityReportSchema>;
