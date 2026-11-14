import type { FailureKind } from "../../contracts/capability.js";
import { errorMessage } from "../../core/redact.js";
import type { ProviderFailure } from "../types.js";

interface ErrorLike {
  code?: unknown;
  message?: unknown;
  data?: { errorType?: unknown; errorCode?: unknown; statusCode?: unknown } | undefined;
}

const RETRYABLE: ReadonlySet<FailureKind> = new Set(["rate-limit", "timeout", "unavailable"]);

const BY_ERROR_TYPE: Record<string, FailureKind> = {
  authentication: "auth",
  authorization: "entitlement",
  policy: "entitlement",
  quota: "quota",
  rate_limit: "rate-limit",
  context_limit: "invalid-request",
  query: "invalid-request",
};

const BY_MESSAGE: [RegExp, FailureKind][] = [
  [/not authenticated|authenticate first|unauthori[sz]ed|bad credentials|invalid (token|credentials)|login required|sign in/i, "auth"],
  [/rate.?limit|too many requests/i, "rate-limit"],
  [/quota|credits? (exhausted|exceeded)|billing|usage limit/i, "quota"],
  [/not (enabled|licensed|entitled)|no copilot (seat|subscription|access)|forbidden|access denied|policy|upgrade (your )?plan|copilot is not enabled/i, "entitlement"],
  [/timed? ?out|etimedout/i, "timeout"],
  [/enoent|eacces|spawn|cannot find (module|package)|failed to start|exited|connection (closed|lost|refused)|econnrefused|epipe|not connected/i, "unavailable"],
];

/**
 * Maps whatever the Copilot SDK throws onto a typed failure. Structured fields (`data.errorType`,
 * HTTP status) win over message text; message patterns are only a fallback. Unknown errors stay
 * "unexpected" rather than being guessed into a friendlier category.
 */
export function classifyCopilotError(error: unknown, env: NodeJS.ProcessEnv = process.env): ProviderFailure {
  const shape: ErrorLike = typeof error === "object" && error !== null ? (error as ErrorLike) : {};
  const rawType = shape.data?.errorType;
  const errorType = typeof rawType === "string" ? rawType : undefined;
  const rawStatus = shape.data?.statusCode;
  const statusCode = typeof rawStatus === "number" ? rawStatus : undefined;
  const message = errorMessage(error, env).slice(0, 600);

  let kind: FailureKind | undefined = errorType === undefined ? undefined : BY_ERROR_TYPE[errorType];
  if (kind === undefined && statusCode !== undefined) kind = kindFromStatus(statusCode);
  if (kind === undefined) kind = BY_MESSAGE.find(([pattern]) => pattern.test(message))?.[1];
  const resolved: FailureKind = kind ?? "unexpected";

  return { kind: resolved, message, retryable: RETRYABLE.has(resolved), errorType, statusCode };
}

function kindFromStatus(status: number): FailureKind | undefined {
  if (status === 401) return "auth";
  if (status === 402) return "quota";
  if (status === 403) return "entitlement";
  if (status === 408 || status === 504) return "timeout";
  if (status === 429) return "rate-limit";
  if (status === 400 || status === 404 || status === 422) return "invalid-request";
  if (status >= 500) return "unavailable";
  return undefined;
}
