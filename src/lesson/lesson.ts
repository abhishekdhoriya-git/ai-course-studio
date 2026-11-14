import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { Id } from "../contracts/common.js";
import type { Curriculum } from "../contracts/curriculum.js";
import type { LessonPackage } from "../contracts/lesson.js";
import { parseContract, safeParseContract } from "../contracts/registry.js";
import { sha256Hex } from "../core/canonical.js";
import { loadEvidenceBundles } from "../curriculum/evidence-index.js";
import {
  BANNED_CLAIM_WORDS,
  BANNED_WORDS,
  MENTAL_VERB_WORDS,
  SPOKEN_WORDS_PER_MINUTE,
  SPOKEN_WORDS_PER_SECOND,
  findBannedWords,
  findHygieneProblems,
  measureText,
  tokenizeWords,
} from "./spoken.js";

/** The ten beats of guidelines section 6, with their allowed seconds. */
export const BEATS = [
  { id: "s01", name: "hook", min: 15, max: 25 },
  { id: "s02", name: "outcome", min: 15, max: 25 },
  { id: "s03", name: "example", min: 90, max: 110 },
  { id: "s04", name: "idea", min: 60, max: 80 },
  { id: "s05", name: "recall", min: 15, max: 25 },
  { id: "s06", name: "limits", min: 50, max: 60 },
  { id: "s07", name: "responsible", min: 20, max: 30 },
  { id: "s08", name: "tryit", min: 45, max: 55 },
  { id: "s09", name: "recap", min: 35, max: 45 },
  { id: "s10", name: "close", min: 15, max: 25 },
] as const;

export const RUNTIME_MIN_SECONDS = 360;
export const RUNTIME_MAX_SECONDS = 480;
export const MAX_CLAIMS = 12;
export const MAX_AVERAGE_SENTENCE_WORDS = 15;
export const MAX_SENTENCE_WORDS = 25;
export const MAX_FLESCH_KINCAID_GRADE = 8;
export const MAX_HANDOUT_WORDS = 300;
const ALLOWED_OBJECTIVE_VERBS = ["explain", "identify", "choose", "write", "check", "compare"];
const FORBIDDEN_OBJECTIVE_VERBS = ["understand", "know", "learn", "appreciate"];
const CLAIM_DATE_WINDOWS = [90, 180, 365, 730];
const VENDOR_EVIDENCE = /^ev-(?:google|openai|anthropic|microsoft|ibm)-/;
const CLAIM_PREFIX = /^\[as of (\d{4}-\d{2}-\d{2}); check by (\d{4}-\d{2}-\d{2})\]/;

export const SEGMENT_CLASSES_VERSION = "segment-classes.v1";

/**
 * Sidecar to lesson-package.json (the package schema has no field for it): what each segment is, so a segment without a
 * claim id is a deliberate decision rather than an omission, plus silent holds that add time but no words.
 */
export const SegmentClassesSchema = z.strictObject({
  schemaVersion: z.literal(SEGMENT_CLASSES_VERSION),
  classes: z.record(Id, z.enum(["claim", "invented-example", "instruction", "question", "navigation", "stance"])),
  holdSeconds: z.record(Id, z.number().positive().max(15)).optional(),
});
export type SegmentClasses = z.infer<typeof SegmentClassesSchema>;

export type Stage = "script" | "full";

export interface LessonFinding {
  severity: "error" | "warning";
  code: string;
  message: string;
}

export interface LessonMeasurements {
  words: number;
  sentences: number;
  wordsPerSentence: number;
  longestSentenceWords: number;
  fleschKincaidGrade: number;
  fleschReadingEase: number;
  spokenMinutes: number;
  plannedSeconds: number;
  segments: number;
  claims: number;
  claimSegments: number;
  unclaimedSegments: number;
  beatSeconds: Record<string, number>;
  handoutWords: number | null;
  handoutFleschKincaidGrade: number | null;
}

export interface LessonCheckOptions {
  lessonDir: string;
  courseDir: string;
  /** ISO date (YYYY-MM-DD) used for check-by dates. */
  today: string;
  stage: Stage;
}

export interface LessonCheckResult {
  findings: LessonFinding[];
  measurements: LessonMeasurements | undefined;
}

const MATERIAL_FILES = {
  summary: { file: "summary.md", materialId: "m-summary", title: "Lesson 1 one-page summary" },
  glossary: { file: "glossary.md", materialId: "m-glossary", title: "Lesson 1 glossary with spoken forms" },
  worksheet: { file: "worked-example.md", materialId: "m-worked-example", title: "Lesson 1 worked example" },
} as const;

const REQUIRED_FILES_SCRIPT = ["lesson-package.json", "segment-classes.json", "script.md", "transcript.md", "delivery-notes.md", "pronunciation-notes.md", "research-notes.md"];
const REQUIRED_FILES_FULL = [...REQUIRED_FILES_SCRIPT, "glossary.md", "summary.md", "worked-example.md"];

const round1 = (value: number): number => Math.round(value * 10) / 10;
const beatOf = (segmentId: string): string | undefined => /^s(\d{2})(?:-|$)/.exec(segmentId)?.[0]?.replace(/-$/, "");
const fileHash = (text: string): string => sha256Hex(text.replace(/\r\n/g, "\n"));
const dayNumber = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

export function readText(file: string): string {
  return readFileSync(file, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
}

export interface Derived {
  segments: LessonPackage["script"]["segments"];
  targetRuntimeSeconds: number;
  transcript: NonNullable<LessonPackage["transcript"]>;
  scriptMd: string;
  transcriptMd: string;
}

/** Everything that follows mechanically from the narration: timings at 145 words a minute, transcript and script views. */
export function deriveLesson(pkg: LessonPackage, classes: SegmentClasses): Derived {
  const holds = classes.holdSeconds ?? {};
  let cursor = 0;
  const segments = pkg.script.segments.map((segment) => {
    const spoken = round1(tokenizeWords(segment.narration).length / SPOKEN_WORDS_PER_SECOND);
    return { ...segment, targetSeconds: round1(spoken + (holds[segment.segmentId] ?? 0)) };
  });
  const transcriptSegments = segments.map((segment) => {
    const startSeconds = round1(cursor);
    cursor = round1(cursor + segment.targetSeconds);
    return { segmentId: segment.segmentId, startSeconds, endSeconds: cursor, text: segment.narration };
  });

  const byBeat = new Map<string, string[]>();
  for (const segment of segments) {
    const beat = beatOf(segment.segmentId) ?? "s??";
    byBeat.set(beat, [...(byBeat.get(beat) ?? []), segment.narration]);
  }
  const scriptMd = `${[...byBeat.values()].map((parts) => parts.join(" ")).join("\n\n")}\n`;

  const stamp = (seconds: number): string => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;
  const transcriptMd = [
    `# Reference transcript: ${pkg.title}`,
    "",
    "Language: en. These are the planned spoken words, timed at 145 words a minute plus the silent holds in `segment-classes.json`. They are not measured from audio: reconcile them to the real narration when it exists.",
    "",
    "| Segment | Start | End | Words |",
    "| --- | ---: | ---: | --- |",
    ...transcriptSegments.map((segment) => `| ${segment.segmentId} | ${stamp(segment.startSeconds)} | ${stamp(segment.endSeconds)} | ${segment.text} |`),
    "",
  ].join("\n");

  return {
    segments,
    targetRuntimeSeconds: round1(cursor),
    transcript: { language: "en", segments: transcriptSegments },
    scriptMd,
    transcriptMd,
  };
}

/** Rewrites the derived parts of a lesson directory: timings, transcript, script.md, transcript.md and material hashes. */
export function buildLesson(lessonDir: string): { changed: string[] } {
  const packagePath = path.join(lessonDir, "lesson-package.json");
  const classes = SegmentClassesSchema.parse(JSON.parse(readText(path.join(lessonDir, "segment-classes.json"))));
  const pkg = parseContract("lesson-package", JSON.parse(readText(packagePath)));
  const derived = deriveLesson(pkg, classes);

  const supportingMaterials = (Object.keys(MATERIAL_FILES) as Array<keyof typeof MATERIAL_FILES>).flatMap((kind) => {
    const meta = MATERIAL_FILES[kind];
    const file = path.join(lessonDir, meta.file);
    return existsSync(file) ? [{ materialId: meta.materialId, kind, title: meta.title, artifactId: fileHash(readText(file)) }] : [];
  });

  const next: LessonPackage = {
    ...pkg,
    targetRuntimeSeconds: derived.targetRuntimeSeconds,
    script: { segments: derived.segments },
    transcript: derived.transcript,
    supportingMaterials,
  };
  const outputs: Array<[string, string]> = [
    [packagePath, `${JSON.stringify(next, null, 2)}\n`],
    [path.join(lessonDir, "script.md"), derived.scriptMd],
    [path.join(lessonDir, "transcript.md"), derived.transcriptMd],
  ];
  const changed: string[] = [];
  for (const [file, content] of outputs) {
    if (!existsSync(file) || readText(file) !== content) {
      writeFileSync(file, content, "utf8");
      changed.push(path.basename(file));
    }
  }
  return { changed };
}

function checkMaterial(
  file: string,
  text: string,
  claimIds: ReadonlySet<string>,
  add: (severity: "error" | "warning", code: string, message: string) => void,
  maxWords: number | undefined,
): { words: number; grade: number } {
  const measures = measureText(text.replace(/\[c-\d+\]/g, " ").replace(/\]\(\S*?\)/g, "]").replace(/\bhttps?:\/\/\S+/g, " "));
  if (maxWords !== undefined && measures.words > maxWords) add("error", "handout-length", `${file} has ${measures.words} words; the limit is ${maxWords} (6.5)`);
  for (const match of text.matchAll(/\[(c-[a-z0-9._-]+)\]/gi)) {
    const id = match[1] ?? "";
    if (!claimIds.has(id)) add("error", "handout-claim-id", `${file} cites [${id}], which is not a claim in lesson-package.json (G3)`);
  }
  if (measures.fleschKincaidGrade > MAX_FLESCH_KINCAID_GRADE) add("error", "handout-reading-level", `${file} is grade ${measures.fleschKincaidGrade}; the limit is ${MAX_FLESCH_KINCAID_GRADE} (8.2)`);
  return { words: measures.words, grade: measures.fleschKincaidGrade };
}

export function checkLesson(options: LessonCheckOptions): LessonCheckResult {
  const findings: LessonFinding[] = [];
  const add = (severity: "error" | "warning", code: string, message: string): void => {
    findings.push({ severity, code, message });
  };
  const { lessonDir, courseDir, stage } = options;

  for (const name of stage === "full" ? REQUIRED_FILES_FULL : REQUIRED_FILES_SCRIPT) {
    if (!existsSync(path.join(lessonDir, name))) add("error", "missing-file", `${name} is missing from ${path.basename(lessonDir)}`);
  }
  if (!existsSync(path.join(lessonDir, "lesson-package.json")) || !existsSync(path.join(lessonDir, "segment-classes.json"))) {
    return { findings, measurements: undefined };
  }

  const parsed = safeParseContract("lesson-package", JSON.parse(readText(path.join(lessonDir, "lesson-package.json"))));
  if (!parsed.ok) {
    for (const issue of parsed.issues) add("error", "package-invalid", `${issue.path}: ${issue.message}`);
    return { findings, measurements: undefined };
  }
  const pkg = parsed.value;
  const classesResult = SegmentClassesSchema.safeParse(JSON.parse(readText(path.join(lessonDir, "segment-classes.json"))));
  if (!classesResult.success) {
    add("error", "classes-invalid", classesResult.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "));
    return { findings, measurements: undefined };
  }
  const classes = classesResult.data;

  // Identity and outcome mapping against curriculum.json (G2).
  const curriculum: Curriculum = parseContract("curriculum", JSON.parse(readText(path.join(courseDir, "curriculum.json"))));
  const entry = curriculum.lessons.find((lesson) => lesson.lessonId === pkg.lessonId);
  if (!entry) {
    add("error", "lesson-identity", `lessonId "${pkg.lessonId}" is not in curriculum.json`);
  } else {
    if (pkg.title !== entry.title) add("error", "lesson-identity", `title must equal the curriculum title exactly ("${entry.title}")`);
    if (pkg.order !== entry.order) add("error", "lesson-identity", `order must be ${entry.order}`);
    if (pkg.briefId !== curriculum.briefId) add("error", "lesson-identity", `briefId must be ${curriculum.briefId}`);
    const firstLine = pkg.research.summary.split("\n")[0]?.trim() ?? "";
    const mapped = entry.outcomeIds.some((outcomeId) => firstLine === `Outcome: ${outcomeId}; topic: ${entry.topic.topicId}; trend inputs: none`);
    if (!mapped) add("error", "outcome-mapping", `research.summary must begin "Outcome: <outcomeId>; topic: ${entry.topic.topicId}; trend inputs: none" with an outcome of this lesson (6.1, G2)`);
  }

  // The objective: one allowed verb, within 25 words (5.1, G1, G2).
  const objectiveWords = tokenizeWords(pkg.objective);
  const verbsUsed = ALLOWED_OBJECTIVE_VERBS.filter((verb) => objectiveWords.some((word) => word.toLowerCase() === verb));
  if (verbsUsed.length !== 1) add("error", "objective", `objective must use exactly one allowed verb (${ALLOWED_OBJECTIVE_VERBS.join(", ")}); found ${verbsUsed.length === 0 ? "none" : verbsUsed.join(", ")}`);
  if (objectiveWords.length > 25) add("error", "objective", `objective has ${objectiveWords.length} words; the limit is 25 (5.1)`);
  for (const verb of FORBIDDEN_OBJECTIVE_VERBS) {
    if (objectiveWords.some((word) => word.toLowerCase() === verb)) add("error", "objective", `objective must not use "${verb}": use an observable verb (5.1)`);
  }

  // Evidence: every id exists, with a capture date (G3).
  const bundles = loadEvidenceBundles(path.join(courseDir, "evidence"));
  const evidence = new Map(bundles.flatMap((bundle) => bundle.items.map((item) => [item.evidenceId, item] as const)));
  const claimIds = new Set(pkg.research.claims.map((claim) => claim.claimId));
  if (pkg.research.claims.length > MAX_CLAIMS) add("error", "claims-limit", `${pkg.research.claims.length} claims; the limit is ${MAX_CLAIMS} (5.2)`);
  const cited = new Set<string>();
  const segmentsByClaim = new Map<string, string[]>();
  for (const segment of pkg.script.segments) for (const id of segment.claimIds ?? []) segmentsByClaim.set(id, [...(segmentsByClaim.get(id) ?? []), segment.segmentId]);
  const narrationByClaim = (claimId: string): string => (segmentsByClaim.get(claimId) ?? []).map((id) => pkg.script.segments.find((segment) => segment.segmentId === id)?.narration ?? "").join(" ");

  for (const claim of pkg.research.claims) {
    const items = claim.evidenceIds.map((id) => evidence.get(id));
    claim.evidenceIds.forEach((id, index) => {
      cited.add(id);
      if (!items[index]) add("error", "claim-evidence", `claim ${claim.claimId} cites "${id}", which is not in any evidence bundle (7.1, G3)`);
    });
    if (!segmentsByClaim.has(claim.claimId)) add("error", "claim-unused", `claim ${claim.claimId} is carried by no script segment`);
    if (claim.confidence === "high" && claim.evidenceIds.length > 0 && claim.evidenceIds.every((id) => VENDOR_EVIDENCE.test(id))) {
      add("error", "claim-confidence", `claim ${claim.claimId} is "high" but cites only vendor documentation (7.4)`);
    }
    if (claim.confidence === "low") {
      const bad = (segmentsByClaim.get(claim.claimId) ?? []).filter((id) => ["s01", "s02", "s09"].includes(beatOf(id) ?? ""));
      if (bad.length > 0) add("error", "claim-confidence", `low-confidence claim ${claim.claimId} appears in the hook, outcome or recap (${bad.join(", ")}) (7.7)`);
    }
    const banned = findBannedWords(`${claim.text} ${narrationByClaim(claim.claimId)}`, BANNED_CLAIM_WORDS);
    if (banned.length > 0) add("error", "claim-wording", `claim ${claim.claimId} uses banned wording: ${banned.join(", ")} (7.7)`);

    const known = items.filter((item): item is NonNullable<typeof item> => item !== undefined);
    const prefix = CLAIM_PREFIX.exec(claim.text);
    if (!prefix) {
      add("error", "claim-date", `claim ${claim.claimId} must begin "[as of YYYY-MM-DD; check by YYYY-MM-DD]" (7.5)`);
    } else if (known.length > 0) {
      const asOf = known.map((item) => item.capturedAt.slice(0, 10)).sort()[0] ?? "";
      const checkBy = prefix[2] ?? "";
      const window = dayNumber(checkBy) - dayNumber(asOf);
      if (prefix[1] !== asOf) add("error", "claim-date", `claim ${claim.claimId} as-of date is ${prefix[1]}; the earliest cited capture is ${asOf} (7.5)`);
      if (!CLAIM_DATE_WINDOWS.includes(window)) add("error", "claim-date", `claim ${claim.claimId} check-by is ${window} days after as-of; it must be one of ${CLAIM_DATE_WINDOWS.join(", ")} (7.5)`);
      if (checkBy < options.today) add("error", "claim-expired", `claim ${claim.claimId} is past its check-by date ${checkBy} (7.5, G3)`);
    }
  }
  for (const id of pkg.research.evidenceIds) {
    if (!evidence.has(id)) add("error", "claim-evidence", `research.evidenceIds lists "${id}", which is not in any evidence bundle`);
    else if (!cited.has(id)) add("warning", "evidence-unused", `research.evidenceIds lists "${id}" but no claim cites it`);
  }

  // Segments: one claim id each at most, classes agree, timings follow the narration (6.1, 6.2, G4).
  const segmentIds = new Set(pkg.script.segments.map((segment) => segment.segmentId));
  for (const id of Object.keys(classes.classes)) if (!segmentIds.has(id)) add("error", "classes-unknown", `segment-classes.json names "${id}", which is not a script segment`);
  for (const id of Object.keys(classes.holdSeconds ?? {})) if (!segmentIds.has(id)) add("error", "classes-unknown", `holdSeconds names "${id}", which is not a script segment`);
  const holds = classes.holdSeconds ?? {};
  const beatSeconds: Record<string, number> = {};
  let claimSegments = 0;
  let unclaimed = 0;
  let spokenSeconds = 0;
  for (const segment of pkg.script.segments) {
    const beat = beatOf(segment.segmentId);
    if (!beat || !BEATS.some((candidate) => candidate.id === beat)) {
      add("error", "segment-id", `segment id "${segment.segmentId}" must start with a beat id s01 to s10 (6.1)`);
      continue;
    }
    beatSeconds[beat] = round1((beatSeconds[beat] ?? 0) + segment.targetSeconds);
    const claimCount = segment.claimIds?.length ?? 0;
    const kind = classes.classes[segment.segmentId];
    if (claimCount > 1) add("error", "segment-claims", `segment ${segment.segmentId} carries ${claimCount} claim ids; a factual segment carries exactly one (6.1)`);
    if (kind === undefined) add("error", "segment-class", `segment ${segment.segmentId} has no entry in segment-classes.json`);
    else if (kind === "claim" && claimCount !== 1) add("error", "segment-class", `segment ${segment.segmentId} is classed "claim" but carries ${claimCount} claim ids`);
    else if (kind !== "claim" && claimCount > 0) add("error", "segment-class", `segment ${segment.segmentId} is classed "${kind}" but carries a claim id`);
    if (claimCount === 1) claimSegments += 1;
    else unclaimed += 1;

    const words = tokenizeWords(segment.narration).length;
    const spoken = segment.targetSeconds - (holds[segment.segmentId] ?? 0);
    spokenSeconds += spoken;
    if (segment.targetSeconds > 45) add("error", "segment-length", `segment ${segment.segmentId} is ${segment.targetSeconds} s; no segment may exceed 45 s (6.1)`);
    else if (segment.targetSeconds > 15 || spoken < 2) add("warning", "segment-length", `segment ${segment.segmentId} is ${segment.targetSeconds} s; segments are about 3 to 15 s (6.1)`);
    const rate = spoken > 0 ? words / spoken : 0;
    if (rate < 2 || rate > 2.7) add("warning", "segment-rate", `segment ${segment.segmentId} runs ${rate.toFixed(2)} words per spoken second; the plan is 2.2 to 2.5 (6.2)`);

    const hygiene = findHygieneProblems(segment.narration);
    for (const problem of hygiene) add("error", `hygiene-${problem.code}`, `segment ${segment.segmentId}: ${problem.message} ("${problem.excerpt}")`);
    const banned = findBannedWords(segment.narration, BANNED_WORDS);
    if (banned.length > 0) add("error", "banned-words", `segment ${segment.segmentId} uses banned wording: ${banned.join(", ")} (4.3, G6)`);
    const mental = findBannedWords(segment.narration, MENTAL_VERB_WORDS);
    if (mental.length > 0) add("warning", "mental-verbs", `segment ${segment.segmentId} uses ${mental.join(", ")}: banned when the subject is AI (4.3); a person checks the subject`);
    const longest = measureText(segment.narration).longestSentenceWords;
    if (longest > MAX_SENTENCE_WORDS) add("error", "sentence-length", `segment ${segment.segmentId} has a sentence of ${longest} words; the limit is ${MAX_SENTENCE_WORDS} (4.2)`);
  }

  // Runtime by beat and in total (G4).
  const plannedSeconds = round1(pkg.script.segments.reduce((sum, segment) => sum + segment.targetSeconds, 0));
  if (Math.abs(plannedSeconds - pkg.targetRuntimeSeconds) > 0.15) add("error", "runtime", `targetRuntimeSeconds is ${pkg.targetRuntimeSeconds} but the segments sum to ${plannedSeconds} (6.1, G4)`);
  if (plannedSeconds < RUNTIME_MIN_SECONDS || plannedSeconds > RUNTIME_MAX_SECONDS) add("error", "runtime", `planned runtime is ${plannedSeconds} s; it must be ${RUNTIME_MIN_SECONDS} to ${RUNTIME_MAX_SECONDS} s (G4)`);
  for (const beat of BEATS) {
    const seconds = beatSeconds[beat.id];
    if (seconds === undefined) add("error", "beat-missing", `beat ${beat.id}-${beat.name} has no segments (section 6)`);
    else if (seconds < beat.min || seconds > beat.max) add("error", "beat-runtime", `beat ${beat.id}-${beat.name} is ${seconds} s; it must be ${beat.min} to ${beat.max} s (section 6, G4)`);
  }

  // The spoken script as a whole: length, reading level, sentences, hygiene.
  const scriptPath = path.join(lessonDir, "script.md");
  const derived = deriveLesson(pkg, classes);
  const spokenText = pkg.script.segments.map((segment) => segment.narration).join(" ");
  const measures = measureText(spokenText);
  const rate = spokenSeconds > 0 ? measures.words / spokenSeconds : 0;
  if (rate < 2.2 || rate > 2.5) add("error", "pace", `the script runs ${rate.toFixed(2)} words per spoken second; the allowed range is 2.2 to 2.5 (6.2, G4)`);
  const minutes = measures.words / SPOKEN_WORDS_PER_MINUTE;
  if (minutes < 6 || minutes > 8) add("error", "spoken-length", `${measures.words} words at ${SPOKEN_WORDS_PER_MINUTE} a minute is ${minutes.toFixed(2)} minutes; it must be 6 to 8`);
  if (measures.fleschKincaidGrade > MAX_FLESCH_KINCAID_GRADE) add("error", "reading-level", `Flesch-Kincaid grade ${measures.fleschKincaidGrade} is above ${MAX_FLESCH_KINCAID_GRADE} (8.2, G5)`);
  if (measures.wordsPerSentence > MAX_AVERAGE_SENTENCE_WORDS) add("error", "sentence-length", `average sentence length ${measures.wordsPerSentence} words is above ${MAX_AVERAGE_SENTENCE_WORDS} (4.2)`);

  if (existsSync(scriptPath)) {
    const scriptText = readText(scriptPath);
    for (const problem of findHygieneProblems(scriptText)) add("error", `hygiene-${problem.code}`, `script.md: ${problem.message} ("${problem.excerpt}")`);
    if (scriptText !== derived.scriptMd) add("error", "script-sync", "script.md differs from the package narration; run `npx tsx scripts/build-lesson.ts` to regenerate it");
  }
  const transcriptPath = path.join(lessonDir, "transcript.md");
  if (existsSync(transcriptPath) && readText(transcriptPath) !== derived.transcriptMd) add("error", "transcript-sync", "transcript.md differs from the package narration and timings; run `npx tsx scripts/build-lesson.ts`");
  if (JSON.stringify(pkg.transcript) !== JSON.stringify(derived.transcript)) add("error", "transcript-sync", "the package transcript differs from the narration and timings; run `npx tsx scripts/build-lesson.ts`");
  pkg.script.segments.forEach((segment, index) => {
    if (segment.targetSeconds !== derived.segments[index]?.targetSeconds) add("error", "timing-sync", `segment ${segment.segmentId} targetSeconds is ${segment.targetSeconds}; the narration implies ${derived.segments[index]?.targetSeconds}`);
  });

  // Supporting materials: hashes of the stored files, and the handout (6.1, 6.5).
  let handout: { words: number; grade: number } | undefined;
  if (stage === "full") {
    for (const kind of Object.keys(MATERIAL_FILES) as Array<keyof typeof MATERIAL_FILES>) {
      const meta = MATERIAL_FILES[kind];
      const file = path.join(lessonDir, meta.file);
      const material = pkg.supportingMaterials.find((candidate) => candidate.materialId === meta.materialId);
      if (!material) add("error", "material", `supportingMaterials lacks ${meta.materialId} (${meta.file}); run build-lesson`);
      else if (existsSync(file) && material.artifactId !== fileHash(readText(file))) add("error", "material", `${meta.materialId} artifactId does not match the SHA-256 of ${meta.file}; run build-lesson`);
      if (existsSync(file)) {
        const measured = checkMaterial(meta.file, readText(file), claimIds, add, kind === "summary" ? MAX_HANDOUT_WORDS : undefined);
        if (kind === "summary") handout = measured;
      }
    }
  }

  return {
    findings,
    measurements: {
      words: measures.words,
      sentences: measures.sentences,
      wordsPerSentence: measures.wordsPerSentence,
      longestSentenceWords: measures.longestSentenceWords,
      fleschKincaidGrade: measures.fleschKincaidGrade,
      fleschReadingEase: measures.fleschReadingEase,
      spokenMinutes: Math.round(minutes * 100) / 100,
      plannedSeconds,
      segments: pkg.script.segments.length,
      claims: pkg.research.claims.length,
      claimSegments,
      unclaimedSegments: unclaimed,
      beatSeconds,
      handoutWords: handout?.words ?? null,
      handoutFleschKincaidGrade: handout?.grade ?? null,
    },
  };
}
