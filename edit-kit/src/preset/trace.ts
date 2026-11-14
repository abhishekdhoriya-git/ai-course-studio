import { styleV2LeafPaths, valueAtDotPath, type StyleSpecV2, type StyleSpecV2Traceability } from "../../../src/contracts/style-v2.js";

export interface TraceabilitySummary {
  /** Parameters in the preset: every scalar or scalar list outside the identity fields. */
  parameters: number;
  covered: number;
  uncovered: string[];
  bySource: Record<StyleSpecV2Traceability["source"], number>;
  byConfidence: Record<StyleSpecV2Traceability["confidence"], number>;
}

export function summarizeTraceability(preset: StyleSpecV2): TraceabilitySummary {
  const parameters = styleV2LeafPaths(preset);
  const entries = new Map(preset.traceability.map((entry) => [entry.path, entry] as const));
  const bySource = { measured: 0, "owner-requirement": 0, "kit-default": 0 };
  const byConfidence = { high: 0, medium: 0, low: 0, "n/a": 0 };
  const uncovered: string[] = [];
  for (const path of parameters) {
    const entry = entries.get(path);
    if (entry === undefined) {
      uncovered.push(path);
      continue;
    }
    bySource[entry.source] += 1;
    byConfidence[entry.confidence] += 1;
  }
  return { parameters: parameters.length, covered: parameters.length - uncovered.length, uncovered, bySource, byConfidence };
}

export interface MeasurementCheck {
  /** Traceability entries that cite a measurementPath. */
  checked: number;
  /** "<parameter path> -> <measurement path>" for every citation that does not resolve in the measurements file. */
  missing: string[];
  problems: string[];
}

/** Checks the preset's citations against the reference's measurements.json: every path resolves and derivedFrom names that file. */
export function verifyAgainstMeasurements(preset: StyleSpecV2, measurements: unknown): MeasurementCheck {
  const missing: string[] = [];
  let checked = 0;
  for (const entry of preset.traceability) {
    if (entry.measurementPath === undefined) continue;
    checked += 1;
    if (valueAtDotPath(measurements, entry.measurementPath) === undefined) missing.push(`${entry.path} -> ${entry.measurementPath}`);
  }
  const problems: string[] = [];
  const sha = valueAtDotPath(measurements, "source.sha256");
  const duration = valueAtDotPath(measurements, "source.durationS");
  const reference = preset.derivedFrom.find((candidate) => candidate.contentArtifactId === sha);
  if (reference === undefined) {
    problems.push(`no derivedFrom reference has the SHA-256 of the measured file (${String(sha)})`);
  } else if (typeof duration === "number" && Math.abs(reference.durationSeconds - duration) > 0.01) {
    problems.push(`derivedFrom ${reference.referenceId} says ${reference.durationSeconds} s but the measurements say ${duration} s`);
  }
  return { checked, missing, problems };
}
