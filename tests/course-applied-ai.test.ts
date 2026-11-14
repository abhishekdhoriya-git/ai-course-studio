import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseContract } from "../src/contracts/registry.js";
import { analyzeCurriculum } from "../src/curriculum/analyze.js";
import { loadEvidenceBundles, renderEvidenceIndex } from "../src/curriculum/evidence-index.js";

const courseDir = fileURLToPath(new URL("../courses/applied-ai-for-business/", import.meta.url));
const read = (name: string) => readFileSync(`${courseDir}${name}`, "utf8");
const curriculum = parseContract("curriculum", JSON.parse(read("curriculum.json")));
const bundles = loadEvidenceBundles(`${courseDir}evidence`);

describe("applied AI for business course", () => {
  it("passes the contract and the measurable half without errors", () => {
    const { findings, measurements } = analyzeCurriculum(curriculum, { evidence: bundles });
    assert.deepEqual(findings.filter((finding) => finding.severity === "error"), []);
    assert.equal(measurements.lessonsOutOfPolicy.length, 0);
    assert.equal(measurements.totalMinutes, measurements.declaredTotalMinutes);
  });

  it("records the owner's runtime decision and keeps the trend revision pending until inputs exist", () => {
    assert.equal(curriculum.runtime.lessonMinMinutes, 6);
    assert.equal(curriculum.runtime.lessonMaxMinutes, 8);
    assert.equal(curriculum.trend.status, "pending-inputs");
    assert.deepEqual(curriculum.trend.revisions, []);
  });

  it("keeps Lesson 1 as the owner specified and ready for lesson-content work", () => {
    const lesson = curriculum.lessons[0];
    assert.ok(lesson);
    assert.equal(lesson.title, "AI, Machine Learning & Generative AI, in plain language");
    assert.equal(lesson.order, 1);
    assert.deepEqual([...(lesson.ownerLocked ?? [])].sort(), ["position", "title"]);
    assert.equal(lesson.specStatus, "ready-for-script");
    assert.deepEqual(lesson.prerequisites, []);
    assert.ok((lesson.spec?.evidenceNeeds.length ?? 0) >= 4);
    assert.ok(lesson.boundaries.length >= 2);
  });

  it("has an evidence index that matches the bundles and lesson entries", () => {
    assert.equal(read("evidence-index.md"), renderEvidenceIndex(bundles, curriculum));
  });
});
