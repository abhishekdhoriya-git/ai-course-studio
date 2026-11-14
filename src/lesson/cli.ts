import path from "node:path";
import { parseArgs } from "node:util";
import { EXIT } from "../core/errors.js";
import { errorMessage } from "../core/redact.js";
import { buildLesson, checkLesson, type LessonCheckResult, type Stage } from "./lesson.js";

const DEFAULT_LESSON_DIR = "courses/applied-ai-for-business/lessons/01-ai-ml-genai-in-plain-language";

export interface LessonCliIo {
  out(text: string): void;
  err(text: string): void;
  cwd: string;
  /** ISO date used for check-by dates. */
  today: string;
}

const CHECK_USAGE = [
  "Usage: npx tsx scripts/check-lesson.ts [lessonDir] [--stage script|full] [--today YYYY-MM-DD] [--json]",
  "",
  `Checks a lesson directory (default ${DEFAULT_LESSON_DIR}): claim coverage and evidence, spoken length at 145 words a minute,`,
  "reading level, sentence limits, spoken-text hygiene, beat runtimes, derived-file sync and supporting-material hashes.",
  "  --stage script   check the script and its research only (default: full, which also needs the handout, glossary and worked example)",
  "Exit codes: 0 no errors | 1 at least one error | 2 bad usage",
].join("\n");

function parse(argv: readonly string[], io: LessonCliIo): { dir: string; stage: Stage; today: string; json: boolean; help: boolean } {
  const { values, positionals } = parseArgs({
    args: [...argv],
    options: { stage: { type: "string" }, today: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" } },
    allowPositionals: true,
    strict: true,
  });
  const stage = values.stage ?? "full";
  if (stage !== "script" && stage !== "full") throw new Error(`--stage must be script or full, not "${stage}"`);
  const today = values.today ?? io.today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error(`--today must be YYYY-MM-DD, not "${today}"`);
  if (positionals.length > 1) throw new Error("Expected at most one lesson directory");
  return { dir: path.resolve(io.cwd, positionals[0] ?? DEFAULT_LESSON_DIR), stage, today, json: values.json === true, help: values.help === true };
}

function render(result: LessonCheckResult, dir: string, stage: Stage): string {
  const errors = result.findings.filter((finding) => finding.severity === "error");
  const warnings = result.findings.filter((finding) => finding.severity === "warning");
  const m = result.measurements;
  const lines = [`Lesson check (${stage}): ${path.basename(dir)}`];
  if (m) {
    lines.push(
      `  Spoken text: ${m.words} words, ${m.sentences} sentences, ${m.spokenMinutes} min at 145 words a minute (planned ${m.plannedSeconds} s)`,
      `  Reading level: Flesch-Kincaid grade ${m.fleschKincaidGrade}, reading ease ${m.fleschReadingEase}; ${m.wordsPerSentence} words per sentence, longest ${m.longestSentenceWords}`,
      `  Claims: ${m.claims} claims; ${m.claimSegments} claim segments, ${m.unclaimedSegments} segments without a claim, ${m.segments} segments`,
      `  Beat seconds: ${Object.entries(m.beatSeconds).sort().map(([beat, seconds]) => `${beat} ${seconds}`).join(", ")}`,
    );
    if (m.handoutWords !== null) lines.push(`  Handout: ${m.handoutWords} words, grade ${m.handoutFleschKincaidGrade}`);
  }
  for (const finding of [...errors, ...warnings]) lines.push(`  ${finding.severity === "error" ? "ERROR  " : "WARNING"} ${finding.code}: ${finding.message}`);
  lines.push(`Result: ${errors.length === 0 ? "OK" : "FAILED"} (${errors.length} errors, ${warnings.length} warnings)`);
  return lines.join("\n");
}

export function runLessonCheck(argv: readonly string[], io: LessonCliIo): number {
  try {
    const args = parse(argv, io);
    if (args.help) {
      io.out(CHECK_USAGE);
      return EXIT.ok;
    }
    const courseDir = path.dirname(path.dirname(args.dir));
    const result = checkLesson({ lessonDir: args.dir, courseDir, today: args.today, stage: args.stage });
    io.out(args.json ? JSON.stringify(result, null, 2) : render(result, args.dir, args.stage));
    return result.findings.some((finding) => finding.severity === "error") ? EXIT.failure : EXIT.ok;
  } catch (error) {
    io.err(`${errorMessage(error)}\nRun with --help for usage.`);
    return EXIT.invalidInput;
  }
}

export function runLessonBuild(argv: readonly string[], io: LessonCliIo): number {
  try {
    const dir = path.resolve(io.cwd, argv[0] ?? DEFAULT_LESSON_DIR);
    const { changed } = buildLesson(dir);
    io.out(changed.length === 0 ? "Derived files already up to date." : `Rewrote: ${changed.join(", ")}`);
    return EXIT.ok;
  } catch (error) {
    io.err(errorMessage(error));
    return EXIT.invalidInput;
  }
}
