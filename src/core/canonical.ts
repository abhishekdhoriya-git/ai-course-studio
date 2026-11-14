import { createHash } from "node:crypto";

type CanonicalJson = null | boolean | number | string | CanonicalJson[] | { [key: string]: CanonicalJson };

/**
 * Deterministic JSON: object keys sorted by UTF-16 code unit, no insignificant whitespace.
 * `undefined` object properties are dropped (as JSON.stringify does); anything JSON cannot
 * represent faithfully (NaN, Infinity, functions, class instances, undefined array items) throws
 * so a hash can never silently cover less than the caller thinks it does.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value, "$"));
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function hashJson(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

function canonicalize(value: unknown, path: string): CanonicalJson {
  if (value === null) return null;
  switch (typeof value) {
    case "string":
    case "boolean":
      return value;
    case "number":
      if (!Number.isFinite(value)) throw new TypeError(`Cannot canonicalize a non-finite number at ${path}`);
      return value;
    case "object": {
      if (Array.isArray(value)) {
        const items: CanonicalJson[] = [];
        for (let index = 0; index < value.length; index += 1) {
          if (!(index in value) || value[index] === undefined) {
            throw new TypeError(`Cannot canonicalize a sparse or undefined array item at ${path}[${index}]`);
          }
          items.push(canonicalize(value[index], `${path}[${index}]`));
        }
        return items;
      }
      const prototype = Object.getPrototypeOf(value) as unknown;
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError(`Cannot canonicalize a non-plain object at ${path}`);
      }
      const record = value as Record<string, unknown>;
      // A null-prototype target makes `__proto__` an ordinary own key, so it can never be silently dropped.
      const out = Object.create(null) as Record<string, CanonicalJson>;
      for (const key of Object.keys(record).sort()) {
        const item = record[key];
        if (item !== undefined) out[key] = canonicalize(item, `${path}.${key}`);
      }
      return out;
    }
    default:
      throw new TypeError(`Cannot canonicalize a value of type ${typeof value} at ${path}`);
  }
}
