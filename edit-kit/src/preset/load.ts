import { readFile } from "node:fs/promises";
import { safeParseContract } from "../../../src/contracts/registry.js";
import { STYLE_SPEC_V2_VERSION, type StyleSpecV2 } from "../../../src/contracts/style-v2.js";
import type { ContractIssue } from "../../../src/core/errors.js";

const MAX_ISSUES_SHOWN = 25;

/** A preset that cannot be read or does not satisfy style-spec.v2. `issues` carries the contract's path-addressed problems. */
export class PresetError extends Error {
  readonly issues: readonly ContractIssue[];

  constructor(message: string, issues: readonly ContractIssue[] = []) {
    super(message);
    this.name = "PresetError";
    this.issues = issues;
  }
}

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Validates an already-parsed preset. `label` names the source in the message (a file path, usually). */
export function parsePreset(raw: unknown, label = "preset"): StyleSpecV2 {
  const result = safeParseContract("style-spec-v2", raw);
  if (result.ok) return result.value;
  const shown = result.issues.slice(0, MAX_ISSUES_SHOWN).map((issue) => `  ${issue.path}: ${issue.message}`);
  const hidden = result.issues.length - shown.length;
  const count = `${result.issues.length} problem${result.issues.length === 1 ? "" : "s"}`;
  throw new PresetError(`${label} is not a valid ${STYLE_SPEC_V2_VERSION} preset (${count}):\n${shown.join("\n")}${hidden > 0 ? `\n  ... and ${hidden} more` : ""}`, result.issues);
}

async function readJson(file: string, what: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    throw new PresetError(`cannot read ${what} ${file}: ${reason(error)}`);
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new PresetError(`${file} is not valid JSON: ${reason(error)}`);
  }
}

/** Reads and validates a style-spec.v2 file. Throws PresetError with every problem, addressed by path. */
export async function loadPreset(file: string): Promise<StyleSpecV2> {
  return parsePreset(await readJson(file, "preset"), file);
}

/** Reads a reference's measurements.json untyped; presets only use it to check their measurementPaths and derivedFrom. */
export async function loadMeasurements(file: string): Promise<unknown> {
  return readJson(file, "measurements file");
}
