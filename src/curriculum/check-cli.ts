import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { Id, Text } from "../contracts/common.js";
import type { Curriculum } from "../contracts/curriculum.js";
import type { EvidenceBundle } from "../contracts/evidence.js";
import { CONTRACTS, safeParseContract, toIssues, type ContractValue } from "../contracts/registry.js";
import { EXIT, StudioError, UsageError, type ContractIssue } from "../core/errors.js";
import { errorMessage } from "../core/redact.js";
import { analyzeCurriculum, compareToBaseline, renderStructureTable, type Analysis, type ExpectedTopic, type Finding } from "./analyze.js";

const DEFAULT_CURRICULUM = "courses/applied-ai-for-business/curriculum.json";
const DEFAULT_EVIDENCE_DIR = "courses/applied-ai-for-business/evidence";

export interface CheckIo {
  out(text: string): void;
  err(text: string): void;
  cwd: string;
}

const OPTIONS = {
  evidence: { type: "string", multiple: true },
  expect: { type: "string" },
  baseline: { type: "string" },
  json: { type: "boolean" },
  outline: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

const USAGE = [
  "Usage: npx tsx scripts/check-curriculum.ts [curriculum.json] [--evidence <file-or-dir>]... [--expect <file>] [--baseline <file>] [--json] [--outline]",
  "",
  "Validates a curriculum.v1 document, measures it and reports findings.",
  `  curriculum.json     defaults to ${DEFAULT_CURRICULUM}`,
  "  --evidence <path>   an evidence-bundle.v1 file, or a directory whose *.json files are bundles; repeatable.",
  `                      Without it, every *.json in ${DEFAULT_EVIDENCE_DIR}/ is used (skipped, with a note, when that directory is missing).`,
  '  --expect <file>     JSON array of expected topics: [{ "id": "...", "label": "...", "anyOfTopicIds": ["..."] }]',
  '                      (or an object holding that array as "expectedTopics"); a topic is met when any listed id is a lesson topicId',
  "  --baseline <file>   the approved curriculum.v1 this one was revised from. Owner locks and fundamental lessons are read from it, and any",
  "                      change to outcomes, locked or fundamental lessons, or to the lesson list or order that no trend revision records is an error",
  "  --json              print the report as JSON",
  "  --outline           print the structure table (markdown) instead of the report",
  "Exit codes: 0 no error findings (warnings allowed) | 1 at least one error finding | 2 invalid or unreadable input, or bad usage",
].join("\n");

const ExpectedTopics = z
  .array(z.strictObject({ id: Id, label: Text(200), anyOfTopicIds: z.array(Id).min(1).max(50) }))
  .min(1)
  .max(100);
const WrappedExpectedTopics = z.strictObject({ expectedTopics: ExpectedTopics });

class InvalidDocument extends StudioError {
  readonly file: string;
  readonly label: string;
  readonly issues: ContractIssue[];

  constructor(label: string, file: string, issues: ContractIssue[]) {
    super("contract-invalid", `${file} is not a valid ${label} (${issues.length} issue${issues.length === 1 ? "" : "s"})`, {
      exitCode: EXIT.invalidInput,
      details: issues,
    });
    this.file = file;
    this.label = label;
    this.issues = issues;
  }
}

const formatIssues = (issues: readonly ContractIssue[]): string => issues.map((issue) => `  - ${issue.path}: ${issue.message}`).join("\n");

function readText(io: CheckIo, file: string): string {
  try {
    return readFileSync(path.resolve(io.cwd, file), "utf8");
  } catch (error) {
    throw new UsageError(`Cannot read ${file}: ${errorMessage(error)}`);
  }
}

function readJson(io: CheckIo, label: string, file: string): unknown {
  const text = readText(io, file).replace(/^\uFEFF/, "");
  try {
    return JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new InvalidDocument(label, file, [{ path: "(document)", message: `not valid JSON: ${reason}`, kind: "invalid" }]);
  }
}

function loadContract<N extends "curriculum" | "evidence-bundle">(io: CheckIo, name: N, file: string): ContractValue<N> {
  const label = `${CONTRACTS[name].version} document`;
  const result = safeParseContract(name, readJson(io, label, file));
  if (!result.ok) throw new InvalidDocument(label, file, result.issues);
  return result.value;
}

function loadExpectedTopics(io: CheckIo, file: string): ExpectedTopic[] {
  const label = "expected-topics file";
  const raw = readJson(io, label, file);
  const wrapped = typeof raw === "object" && raw !== null && !Array.isArray(raw);
  const parsed = wrapped ? WrappedExpectedTopics.safeParse(raw) : ExpectedTopics.safeParse(raw);
  if (!parsed.success) throw new InvalidDocument(label, file, toIssues(parsed.error, raw));
  return Array.isArray(parsed.data) ? parsed.data : parsed.data.expectedTopics;
}

function isDirectory(location: string): boolean {
  try {
    return statSync(location).isDirectory();
  } catch {
    return false;
  }
}

const jsonFilesIn = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".json"))
    .map((entry) => entry.name)
    .sort();

function evidenceFiles(io: CheckIo, requested: readonly string[]): { files: string[]; notes: string[] } {
  if (requested.length === 0) {
    const directory = path.resolve(io.cwd, DEFAULT_EVIDENCE_DIR);
    if (!isDirectory(directory)) return { files: [], notes: [`no evidence directory at ${DEFAULT_EVIDENCE_DIR}; evidence references were not verified`] };
    const files = jsonFilesIn(directory).map((name) => `${DEFAULT_EVIDENCE_DIR}/${name}`);
    return { files, notes: files.length === 0 ? [`no evidence bundles in ${DEFAULT_EVIDENCE_DIR}; evidence references were not verified`] : [] };
  }

  const files: string[] = [];
  const seen = new Set<string>();
  const add = (file: string): void => {
    const resolved = path.resolve(io.cwd, file);
    if (seen.has(resolved)) return;
    seen.add(resolved);
    files.push(file);
  };
  for (const entry of requested) {
    const location = path.resolve(io.cwd, entry);
    try {
      statSync(location);
    } catch (error) {
      throw new UsageError(`Cannot read ${entry}: ${errorMessage(error)}`);
    }
    if (!isDirectory(location)) {
      add(entry);
      continue;
    }
    const inside = jsonFilesIn(location);
    if (inside.length === 0) throw new UsageError(`No .json evidence files in ${entry}`);
    for (const name of inside) add(path.join(entry, name));
  }
  return { files, notes: [] };
}

interface Checked {
  file: string;
  baseline: string | undefined;
  curriculum: Curriculum;
  evidenceFiles: string[];
  evidence: EvidenceBundle[];
  notes: string[];
  analysis: Analysis;
}

const countOf = (checked: Checked, severity: "error" | "warning"): number => checked.analysis.findings.filter((found) => found.severity === severity).length;
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

function abbreviate(values: readonly string[], limit: number): string {
  return values.length <= limit ? values.join(" -> ") : `${values.slice(0, limit).join(" -> ")} -> ... (${values.length - limit} more)`;
}

const MAX_LISTED_PER_CODE = 10;

// The report stays readable when one kind of finding repeats; --json always carries every finding.
function listFindings(findings: readonly Finding[]): string[] {
  const listed = new Map<string, number>();
  const unlisted = new Map<string, { severity: Finding["severity"]; count: number }>();
  const lines: string[] = [];
  for (const found of findings) {
    const count = (listed.get(found.code) ?? 0) + 1;
    listed.set(found.code, count);
    if (count <= MAX_LISTED_PER_CODE) {
      lines.push(`  ${found.severity === "error" ? "ERROR  " : "WARNING"} ${found.code}: ${found.message}`);
    } else {
      unlisted.set(found.code, { severity: found.severity, count: (unlisted.get(found.code)?.count ?? 0) + 1 });
    }
  }
  for (const [code, { severity, count }] of unlisted) lines.push(`  ... and ${count} more ${code} ${severity}${count === 1 ? "" : "s"} (use --json for every finding)`);
  return lines;
}

function renderReport(checked: Checked): string {
  const { curriculum, analysis } = checked;
  const { measurements: m, findings } = analysis;
  const errors = countOf(checked, "error");
  const warnings = countOf(checked, "warning");
  const row = (label: string, value: string): string => `  ${label.padEnd(16)}${value}`;
  const outOfPolicy = m.lessonsOutOfPolicy.map((lesson) => `${lesson.lessonId} (${lesson.targetMinutes})`).join(", ");

  const lines = [
    `${curriculum.title} (${curriculum.curriculumId}, ${curriculum.schemaVersion})`,
    `File: ${checked.file}`,
    ...(checked.baseline === undefined ? [] : [`Baseline: ${checked.baseline}`]),
    checked.evidenceFiles.length === 0
      ? "Evidence: none loaded"
      : `Evidence: ${plural(checked.evidence.length, "bundle")} with ${plural(checked.evidence.reduce((count, bundle) => count + bundle.items.length, 0), "item")} from ${checked.evidenceFiles.join(", ")}`,
    ...checked.notes.map((note) => `Note: ${note}`),
    "",
    "Measurements",
    row("Size", `${plural(m.lessons, "lesson")} in ${plural(m.modules, "module")}; ${plural(m.outcomes, "outcome")}; ${plural(m.concepts, "concept")}`),
    row(
      "Minutes",
      `${m.totalMinutes} planned (${m.declaredTotalMinutes} declared); per lesson mean ${m.meanLessonMinutes}, min ${m.minLessonMinutes}, max ${m.maxLessonMinutes}; policy ${curriculum.runtime.lessonMinMinutes}-${curriculum.runtime.lessonMaxMinutes}${outOfPolicy === "" ? "" : `; OUT OF POLICY: ${outOfPolicy}`}`,
    ),
    row("By module", curriculum.modules.map((module) => `${module.moduleId} ${m.minutesByModule[module.moduleId] ?? 0}`).join(", ")),
    row("By kind", Object.entries(m.minutesByKind).map(([kind, minutes]) => `${kind} ${minutes}`).join(", ")),
    row("Before hands-on", m.minutesBeforeFirstHandsOn === null ? "no hands-on lesson" : `${m.minutesBeforeFirstHandsOn} min before the first hands-on lesson`),
    row("Outcomes", m.outcomeCoverage.map((coverage) => `${coverage.outcomeId} ${plural(coverage.lessonIds.length, "lesson")}/${coverage.minutes} min`).join("; ")),
    row("Prerequisites", `longest chain ${plural(m.longestPrerequisiteChain.length, "lesson")}: ${abbreviate(m.longestPrerequisiteChain.lessonIds, 10)}`),
    row(
      "Structure",
      [
        `uncovered outcomes ${m.uncoveredOutcomes.length}`,
        `thin outcomes ${m.thinOutcomes.length}`,
        `concepts taught more than once ${m.conceptsTaughtMoreThanOnce.length}`,
        `never taught ${m.conceptsNeverTaught.length}`,
        `assumed before taught ${m.conceptsAssumedBeforeTaught.length}`,
        `assumed outside prerequisites ${m.assumedConceptsOutsidePrerequisiteClosure.length}`,
        `forward prerequisites ${m.forwardPrerequisites.length}`,
        `cycles ${m.cycles.length}`,
        `dangling handledIn ${m.danglingHandledIn.length}`,
        `possible duplicate lessons ${m.possibleDuplicateLessons.length}`,
        `unmet expected topics ${m.unmetExpectedTopics.length}`,
      ].join(", "),
    ),
    "",
    `Findings: ${plural(errors, "error")}, ${plural(warnings, "warning")}`,
    ...listFindings(findings),
    `Result: ${errors === 0 ? "OK" : "FAILED"}${errors === 0 && warnings > 0 ? ` (${plural(warnings, "warning")})` : ""}`,
  ];
  return lines.join("\n");
}

function jsonReport(checked: Checked): unknown {
  return {
    ok: countOf(checked, "error") === 0,
    contract: checked.curriculum.schemaVersion,
    file: checked.file,
    baseline: checked.baseline ?? null,
    curriculumId: checked.curriculum.curriculumId,
    title: checked.curriculum.title,
    evidence: {
      verified: checked.evidenceFiles.length > 0,
      files: checked.evidenceFiles,
      bundles: checked.evidence.length,
      items: checked.evidence.reduce((count, bundle) => count + bundle.items.length, 0),
    },
    notes: checked.notes,
    summary: { errors: countOf(checked, "error"), warnings: countOf(checked, "warning") },
    findings: checked.analysis.findings,
    measurements: checked.analysis.measurements,
  };
}

function check(argv: readonly string[], io: CheckIo): number {
  let parsed;
  try {
    parsed = parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(`${error instanceof Error ? error.message : String(error)}\nRun with --help for usage.`);
  }
  const { values, positionals } = parsed;
  if (values.help === true) {
    io.out(USAGE);
    return EXIT.ok;
  }
  if (positionals.length > 1) throw new UsageError(`Expected at most one curriculum file, got ${positionals.length}.\nRun with --help for usage.`);
  if (values.json === true && values.outline === true) throw new UsageError("--json and --outline cannot be combined.");

  const file = positionals[0] ?? DEFAULT_CURRICULUM;
  const curriculum = loadContract(io, "curriculum", file);
  const located = evidenceFiles(io, values.evidence ?? []);
  const evidence = located.files.map((evidenceFile): EvidenceBundle => loadContract(io, "evidence-bundle", evidenceFile));
  const expectedTopics = values.expect === undefined ? undefined : loadExpectedTopics(io, values.expect);
  const baseline = values.baseline === undefined ? undefined : loadContract(io, "curriculum", values.baseline);

  const analysis = analyzeCurriculum(curriculum, { evidence: located.files.length === 0 ? undefined : evidence, expectedTopics });
  if (baseline !== undefined) {
    // Comparison findings are all errors, so they join the other errors ahead of the warnings.
    const findings = [...analysis.findings, ...compareToBaseline(baseline, curriculum)];
    analysis.findings = [...findings.filter((found) => found.severity === "error"), ...findings.filter((found) => found.severity === "warning")];
  }
  const checked: Checked = { file, baseline: values.baseline, curriculum, evidenceFiles: located.files, evidence, notes: located.notes, analysis };

  if (values.json === true) {
    io.out(JSON.stringify(jsonReport(checked), null, 2));
  } else if (values.outline === true) {
    io.out(renderStructureTable(curriculum));
    const errorFindings = analysis.findings.filter((found) => found.severity === "error");
    if (errorFindings.length > 0) io.err(listFindings(errorFindings).join("\n"));
  } else {
    io.out(renderReport(checked));
  }
  return countOf(checked, "error") === 0 ? EXIT.ok : EXIT.failure;
}

function report(error: unknown, io: CheckIo, json: boolean): number {
  if (error instanceof InvalidDocument) {
    io.out(
      json
        ? JSON.stringify({ ok: false, status: "invalid", document: error.label, file: error.file, issues: error.issues }, null, 2)
        : `INVALID: ${error.message}:\n${formatIssues(error.issues)}`,
    );
    return error.exitCode;
  }
  if (error instanceof StudioError) {
    io.err(json ? JSON.stringify({ error: { code: error.code, message: error.message } }, null, 2) : error.message);
    return error.exitCode;
  }
  const message = errorMessage(error);
  io.err(json ? JSON.stringify({ error: { code: "unexpected", message } }, null, 2) : `Unexpected error: ${message}`);
  return EXIT.failure;
}

/** Exit 0: no error findings (warnings allowed). 1: at least one error finding. 2: invalid or unreadable input, or bad usage. */
export function runCheckCurriculum(argv: readonly string[], io: CheckIo): number {
  try {
    return check(argv, io);
  } catch (error) {
    return report(error, io, argv.includes("--json"));
  }
}
