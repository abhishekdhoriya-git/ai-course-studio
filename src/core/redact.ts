const TOKEN_PATTERNS: RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/gi,
];

const KEY_VALUE = /\b(api[_-]?key|access[_-]?token|auth[_-]?token|secret|password)(["']?\s*[:=]\s*["']?)[^\s"',;]{6,}/gi;

const SENSITIVE_ENV_NAME = /(TOKEN|SECRET|PASSWORD|API[_-]?KEY|CREDENTIAL)/i;

/**
 * Best-effort scrubbing for text that may be stored in the ledger or printed. Removes
 * well-known token shapes, `key=value` secrets, and any literal value of a sensitive-looking
 * environment variable. It reduces accidental leakage; it is not a substitute for never logging credentials.
 */
export function redactSecrets(text: string, env: NodeJS.ProcessEnv = process.env): string {
  let out = text;
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && value.length >= 8 && SENSITIVE_ENV_NAME.test(name)) {
      out = out.split(value).join("[redacted]");
    }
  }
  for (const pattern of TOKEN_PATTERNS) out = out.replace(pattern, "[redacted]");
  return out.replace(KEY_VALUE, (_match, key: string, separator: string) => `${key}${separator}[redacted]`);
}

export function errorMessage(error: unknown, env: NodeJS.ProcessEnv = process.env): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : (JSON.stringify(error) ?? String(error));
  return redactSecrets(raw, env);
}
