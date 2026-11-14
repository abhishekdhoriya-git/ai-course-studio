import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BEATS, buildLesson, checkLesson, type LessonFinding, type SegmentClasses } from "../src/lesson/lesson.js";
import { countSyllables, findBannedWords, findHygieneProblems, measureText, splitSentences, tokenizeWords, BANNED_WORDS, MENTAL_VERB_WORDS } from "../src/lesson/spoken.js";

const courseDir = fileURLToPath(new URL("../courses/applied-ai-for-business/", import.meta.url));
const lessonDir = path.join(courseDir, "lessons", "01-ai-ml-genai-in-plain-language");
const TODAY = "2026-11-15";

describe("spoken text measures", () => {
  it("counts syllables as they are spoken", () => {
    const expected: Record<string, number> = {
      cat: 1, learning: 2, machine: 2, intelligence: 4, artificial: 4, generative: 4, wanted: 2, boxes: 2, table: 2, rule: 1,
      example: 3, create: 2, business: 2, AI: 2, OECD: 4, NIST: 1, software: 2, learned: 1,
    };
    for (const [word, syllables] of Object.entries(expected)) assert.equal(countSyllables(word), syllables, word);
  });

  it("computes Flesch scores and lengths from first principles", () => {
    const measures = measureText("The cat sat on the mat.");
    assert.equal(measures.words, 6);
    assert.equal(measures.sentences, 1);
    assert.equal(measures.syllables, 6);
    assert.equal(measures.fleschKincaidGrade, -1.45);
    assert.equal(measures.fleschReadingEase, 116.1);
    assert.equal(measureText("one two three four five six seven eight nine ten.", 120).spokenSeconds, 5);
  });

  it("splits sentences at full stops only, and treats an ellipsis as a pause", () => {
    assert.deepEqual(splitSentences("It works: it learns. Does it? Yes... for now. Done!"), ["It works: it learns.", "Does it?", "Yes, for now.", "Done!"]);
    assert.deepEqual(tokenizeWords("well-known rules, it's 5"), ["well", "known", "rules", "it's", "5"]);
  });

  it("flags what a voice cannot say and what is not spoken words", () => {
    const codes = (text: string): string[] => findHygieneProblems(text).map((problem) => problem.code);
    assert.deepEqual(codes("A clear sentence. Another one, with commas."), []);
    assert.ok(codes("Costs 10 dollars.").includes("digits"));
    assert.ok(codes("Details (see below).").includes("brackets"));
    assert.ok(codes("Read ev-oecd-ai-system-definition-2024 next.").includes("evidence-id"));
    assert.ok(codes("This is claimed [c-01].").includes("claim-id"));
    assert.ok(codes("Go to https://example.com now.").includes("url"));
    assert.ok(codes("Visit example.org for more.").includes("url"));
    assert.ok(codes("It is fast \u2014 very fast.").includes("dashes"));
    assert.ok(codes("Tom & Jo.").includes("symbols"));
    assert.ok(codes("NARRATOR: hello.").includes("stage-direction"));
    assert.ok(codes("# Heading\nText.").includes("markdown"));
  });

  it("bans hype whole words only", () => {
    assert.deepEqual(findBannedWords("It just works.", BANNED_WORDS), ["just"]);
    assert.deepEqual(findBannedWords("Justice and unlocked doors.", BANNED_WORDS), []);
    assert.deepEqual(findBannedWords("It thinks and knows.", MENTAL_VERB_WORDS), ["thinks", "knows"]);
  });
});

const BANK = ["a", "clerk", "checks", "the", "invoice", "list", "on", "Monday", "morning", "before", "lunch", "today"];
/** Plain sentences of at most ten words each, exactly `words` words in total. */
const narration = (words: number): string => {
  const sentences: string[] = [];
  for (let left = words; left > 0; left -= 10) {
    const text = Array.from({ length: Math.min(10, left) }, (_, index) => BANK[index % BANK.length]).join(" ");
    sentences.push(`${text.charAt(0).toUpperCase()}${text.slice(1)}.`);
  }
  return sentences.join(" ");
};

interface Draft {
  pkg: Record<string, unknown>;
  classes: SegmentClasses;
}

/** A synthetic lesson that satisfies every script-stage check, built beat by beat at 145 words a minute. */
function draftLesson(): Draft {
  const targetSeconds = [20, 20, 100, 70, 14, 55, 25, 50, 40, 20];
  const segments: Array<Record<string, unknown>> = [];
  const classes: SegmentClasses["classes"] = {};
  BEATS.forEach((beat, index) => {
    const words = Math.round((targetSeconds[index] ?? 0) * (145 / 60));
    const parts = Math.max(1, Math.ceil(words / 27));
    for (let part = 0; part < parts; part += 1) {
      const segmentId = `${beat.id}-${beat.name}-${String.fromCharCode(97 + part)}`;
      const share = part === parts - 1 ? words - Math.floor(words / parts) * (parts - 1) : Math.floor(words / parts);
      const claimId = beat.id === "s04" && part < 2 ? `c-0${part + 1}` : undefined;
      segments.push({ segmentId, narration: narration(share), targetSeconds: 1, ...(claimId ? { claimIds: [claimId] } : {}) });
      classes[segmentId] = claimId ? "claim" : "instruction";
    }
  });
  const claim = (claimId: string, evidenceId: string): Record<string, unknown> => ({
    claimId,
    text: "[as of 2026-11-14; check by 2028-11-13] A definition taken from the source.",
    evidenceIds: [evidenceId],
    confidence: "high",
  });
  return {
    pkg: {
      schemaVersion: "lesson-package.v1",
      lessonId: "ai-ml-genai-in-plain-language",
      briefId: "applied-ai-business-pilot",
      order: 1,
      title: "AI, Machine Learning & Generative AI, in plain language",
      objective: "Explain what AI, machine learning and generative AI each mean.",
      targetRuntimeSeconds: 420,
      research: {
        summary: "Outcome: o1-explain-ai; topic: ai-ml-genai-differences; trend inputs: none",
        evidenceIds: ["ev-oecd-ai-system-definition-2024", "ev-nist-ai-rmf-1-0-2023"],
        claims: [claim("c-01", "ev-oecd-ai-system-definition-2024"), claim("c-02", "ev-nist-ai-rmf-1-0-2023")],
      },
      script: { segments },
      supportingMaterials: [],
    },
    classes: { schemaVersion: "segment-classes.v1", classes, holdSeconds: { "s05-recall-a": 6 } },
  };
}

function withLesson(mutate: (draft: Draft) => void, afterBuild?: (dir: string) => void): LessonFinding[] {
  const dir = mkdtempSync(path.join(tmpdir(), "lesson-check-"));
  try {
    const draft = draftLesson();
    mutate(draft);
    writeFileSync(path.join(dir, "lesson-package.json"), JSON.stringify(draft.pkg, null, 2));
    writeFileSync(path.join(dir, "segment-classes.json"), JSON.stringify(draft.classes, null, 2));
    for (const name of ["delivery-notes.md", "pronunciation-notes.md", "research-notes.md"]) writeFileSync(path.join(dir, name), "notes\n");
    buildLesson(dir);
    afterBuild?.(dir);
    return checkLesson({ lessonDir: dir, courseDir, today: TODAY, stage: "script" }).findings;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const segmentsOf = (draft: Draft): Array<Record<string, unknown>> => (draft.pkg["script"] as { segments: Array<Record<string, unknown>> }).segments;
const claimsOf = (draft: Draft): Array<Record<string, unknown>> => (draft.pkg["research"] as { claims: Array<Record<string, unknown>> }).claims;
const errorCodes = (findings: readonly LessonFinding[]): string[] => findings.filter((finding) => finding.severity === "error").map((finding) => finding.code);

describe("lesson check: claim coverage, length, reading level, hygiene", () => {
  it("accepts a lesson that meets every script-stage rule", () => {
    assert.deepEqual(errorCodes(withLesson(() => undefined)), []);
  });

  it("fails a claim that cites evidence that does not exist", () => {
    const codes = errorCodes(withLesson((draft) => {
      const claim = claimsOf(draft)[0];
      assert.ok(claim);
      claim["evidenceIds"] = ["ev-not-a-real-record"];
      (draft.pkg["research"] as { evidenceIds: string[] }).evidenceIds.push("ev-not-a-real-record");
    }));
    assert.ok(codes.includes("claim-evidence"));
  });

  it("fails a claim that no segment carries, and a segment that carries two claims", () => {
    assert.ok(errorCodes(withLesson((draft) => {
      const segment = segmentsOf(draft).find((candidate) => candidate["segmentId"] === "s04-idea-b");
      assert.ok(segment);
      delete segment["claimIds"];
      draft.classes.classes["s04-idea-b"] = "instruction";
    })).includes("claim-unused"));
    assert.ok(errorCodes(withLesson((draft) => {
      const segment = segmentsOf(draft).find((candidate) => candidate["segmentId"] === "s04-idea-a");
      assert.ok(segment);
      segment["claimIds"] = ["c-01", "c-02"];
    })).includes("segment-claims"));
  });

  it("fails a segment whose class and claim id disagree, and one with no class", () => {
    assert.ok(errorCodes(withLesson((draft) => { draft.classes.classes["s01-hook-a"] = "claim"; })).includes("segment-class"));
    assert.ok(errorCodes(withLesson((draft) => { delete draft.classes.classes["s01-hook-a"]; })).includes("segment-class"));
  });

  it("fails a high-confidence claim that rests only on vendor documentation, and a missing or wrong as-of date", () => {
    assert.ok(errorCodes(withLesson((draft) => {
      const claim = claimsOf(draft)[0];
      assert.ok(claim);
      claim["evidenceIds"] = ["ev-google-what-is-machine-learning-2026"];
      (draft.pkg["research"] as { evidenceIds: string[] }).evidenceIds.push("ev-google-what-is-machine-learning-2026");
    })).includes("claim-confidence"));
    assert.ok(errorCodes(withLesson((draft) => { claimsOf(draft)[0]!["text"] = "No date here."; })).includes("claim-date"));
    assert.ok(errorCodes(withLesson((draft) => { claimsOf(draft)[0]!["text"] = "[as of 2026-11-13; check by 2028-11-12] Wrong day."; })).includes("claim-date"));
  });

  it("fails a claim past its check-by date", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "lesson-check-"));
    try {
      const draft = draftLesson();
      writeFileSync(path.join(dir, "lesson-package.json"), JSON.stringify(draft.pkg));
      writeFileSync(path.join(dir, "segment-classes.json"), JSON.stringify(draft.classes));
      buildLesson(dir);
      const late = checkLesson({ lessonDir: dir, courseDir, today: "2028-11-14", stage: "script" }).findings;
      assert.ok(errorCodes(late).includes("claim-expired"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails a script that is too short or too long", () => {
    assert.ok(errorCodes(withLesson((draft) => {
      const segments = segmentsOf(draft);
      draft.classes.classes = Object.fromEntries(Object.entries(draft.classes.classes).filter(([id]) => !id.startsWith("s03")));
      (draft.pkg["script"] as { segments: unknown[] }).segments = segments.filter((segment) => !String(segment["segmentId"]).startsWith("s03"));
    })).includes("beat-missing"));
    assert.ok(errorCodes(withLesson((draft) => {
      const segment = segmentsOf(draft).find((candidate) => candidate["segmentId"] === "s03-example-a");
      assert.ok(segment);
      segment["narration"] = `${String(segment["narration"])} ${narration(250)}`;
    })).includes("spoken-length"));
  });

  it("fails digits, brackets, evidence ids and stage directions in the spoken words", () => {
    const codes = errorCodes(withLesson((draft) => {
      const segment = segmentsOf(draft).find((candidate) => candidate["segmentId"] === "s01-hook-a");
      assert.ok(segment);
      segment["narration"] = `${String(segment["narration"])} Over 10 firms (see ev-oecd-ai-system-definition-2024) agree.`;
    }));
    for (const code of ["hygiene-digits", "hygiene-brackets", "hygiene-evidence-id"]) assert.ok(codes.includes(code), code);
  });

  it("fails banned wording, over-long sentences and a lesson above the reading-level limit", () => {
    assert.ok(errorCodes(withLesson((draft) => {
      const segment = segmentsOf(draft).find((candidate) => candidate["segmentId"] === "s02-outcome-a");
      assert.ok(segment);
      segment["narration"] = `${String(segment["narration"])} It simply works.`;
    })).includes("banned-words"));
    const long = `${Array.from({ length: 30 }, () => "word").join(" ")}.`;
    assert.ok(errorCodes(withLesson((draft) => {
      const segment = segmentsOf(draft).find((candidate) => candidate["segmentId"] === "s02-outcome-a");
      assert.ok(segment);
      segment["narration"] = long;
    })).includes("sentence-length"));
    const hard = "Interdisciplinary organisational transformation necessitates comprehensive institutional collaboration.";
    assert.ok(errorCodes(withLesson((draft) => {
      for (const segment of segmentsOf(draft)) segment["narration"] = hard;
    })).includes("reading-level"));
  });

  it("fails derived files that drift from the package", () => {
    const codes = errorCodes(withLesson(() => undefined, (dir) => writeFileSync(path.join(dir, "script.md"), "Edited by hand.\n")));
    assert.ok(codes.includes("script-sync"));
  });
});

describe("the Lesson 1 package", () => {
  const present = existsSync(path.join(lessonDir, "lesson-package.json"));
  // The handout, glossary and worked example are derived from the script afterwards, so the script stage is checked on its own until they exist.
  const derivedExist = ["summary.md", "glossary.md", "worked-example.md"].every((name) => existsSync(path.join(lessonDir, name)));

  it("passes the check at the date this loop ran", { skip: !present && "lesson package not written yet" }, () => {
    const result = checkLesson({ lessonDir, courseDir, today: TODAY, stage: derivedExist ? "full" : "script" });
    assert.deepEqual(result.findings.filter((finding) => finding.severity === "error"), []);
    assert.ok(result.measurements);
    assert.ok(result.measurements.spokenMinutes >= 6 && result.measurements.spokenMinutes <= 8);
    assert.ok(result.measurements.fleschKincaidGrade <= 8);
  });

  it("keeps the owner-locked title and position", { skip: !present && "lesson package not written yet" }, () => {
    const pkg = JSON.parse(readFileSync(path.join(lessonDir, "lesson-package.json"), "utf8")) as { title: string; order: number };
    assert.equal(pkg.title, "AI, Machine Learning & Generative AI, in plain language");
    assert.equal(pkg.order, 1);
  });
});
