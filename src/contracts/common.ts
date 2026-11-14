import { z } from "zod";

/** Lowercase slug used for every identifier that appears in file names, CLI arguments or cross-references. */
export const Id = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, "must be 1-64 characters of a-z, 0-9, '.', '_' or '-', starting with a letter or digit");

export const Sha256 = z.string().regex(/^[a-f0-9]{64}$/, "must be a lowercase hex SHA-256 digest");

export const IsoTimestamp = z.iso.datetime({ offset: true });

export const LanguageTag = z
  .string()
  .regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "must be a BCP 47 language tag such as en, en-US or hi-IN");

export const HexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "must be a #RRGGBB hex colour");

const SENSITIVE_QUERY_PARAMETER = /^(access[_-]?token|auth(orization)?|api[_-]?key|key|token|secret|password|passwd|sig(nature)?|session(id)?|x-amz-(signature|credential|security-token))$/i;

/**
 * http(s) links only, and never ones that carry a credential: embedded user:password, or a query parameter whose
 * name says it is a token or key. Such a link would otherwise be stored and printed verbatim.
 */
export const HttpUrl = z.url({ protocol: /^https?$/ }).superRefine((value, ctx) => {
  const url = new URL(value);
  if (url.username !== "" || url.password !== "") {
    ctx.addIssue({ code: "custom", message: "URL must not embed credentials (user:password@)" });
  }
  for (const name of url.searchParams.keys()) {
    if (SENSITIVE_QUERY_PARAMETER.test(name)) ctx.addIssue({ code: "custom", message: `URL must not carry a credential in the "${name}" query parameter` });
  }
});

/** Trimmed, non-empty text with an upper bound so a malformed file cannot smuggle in megabytes. */
export const Text = (maxLength: number) => z.string().trim().min(1).max(maxLength);

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** JSON-serialisable props, e.g. for Remotion compositions. */
export const JsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(JsonValueSchema), z.record(z.string(), JsonValueSchema)]),
);

export function addDuplicateIssues<T>(
  ctx: z.RefinementCtx,
  items: readonly T[],
  key: (item: T) => string,
  path: (string | number)[],
  label: string,
): void {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    const id = key(item);
    if (seen.has(id)) ctx.addIssue({ code: "custom", message: `duplicate ${label} "${id}"`, path: [...path, index] });
    seen.add(id);
  });
}
