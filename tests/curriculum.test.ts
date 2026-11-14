import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { findPrerequisiteCycles, prerequisiteClosure } from "../src/contracts/curriculum.js";
import { parseContract, safeParseContract } from "../src/contracts/index.js";
import { analyzeCurriculum, compareToBaseline, renderStructureTable, type AnalyzeOptions } from "../src/curriculum/analyze.js";
import { runCheckCurriculum } from "../src/curriculum/check-cli.js";
import { tempDir } from "./helpers.js";

const at = "2026-01-01T00:00:00Z";

/** A small but realistic course: three modules, six lessons, one transitive prerequisite and an applied trend. */
const curriculum = (edit?: (value: any) => void) => {
  const value = {
    schemaVersion: "curriculum.v1",
    curriculumId: "ai-at-work",
    briefId: "brief-1",
    title: "AI at Work: A Practical Start",
    promise: "Use generative AI for everyday business tasks with confidence, and know when not to trust its answer.",
    language: "en",
    audience: {
      description: "Managers and team leads in small and mid-sized companies who have never used generative AI for work.",
      level: "beginner",
      priorKnowledge: ["Comfortable with email and spreadsheets"],
    },
    runtime: { lessonMinMinutes: 8, lessonMaxMinutes: 14, totalMinutes: 62 },
    outcomes: [
      { outcomeId: "o1", statement: "Explain what generative AI can and cannot do for a business task." },
      { outcomeId: "o2", statement: "Write and refine a prompt that produces a usable first draft." },
      { outcomeId: "o3", statement: "Decide whether an AI output is safe to use as it is." },
      { outcomeId: "o4", statement: "Choose one workflow to pilot and say how success will be measured." },
    ],
    modules: [
      { moduleId: "m1", title: "Foundations", purpose: "Build an accurate mental model of what generative AI does and where it fails." },
      { moduleId: "m2", title: "Prompting in practice", purpose: "Get useful drafts from a model and improve them deliberately." },
      { moduleId: "m3", title: "Judgement and rollout", purpose: "Check outputs before use and pick a first pilot." },
    ],
    concepts: [
      { conceptId: "c1", label: "Generative AI" },
      { conceptId: "c2", label: "Hallucination and other limits" },
      { conceptId: "c3", label: "Prompt anatomy" },
      { conceptId: "c4", label: "Context supplied to the model" },
      { conceptId: "c5", label: "Iterating on a prompt" },
      { conceptId: "c6", label: "Verifying an output" },
      { conceptId: "c7", label: "Scoping a pilot" },
    ],
    lessons: [
      {
        lessonId: "l1",
        order: 1,
        moduleId: "m1",
        title: "What generative AI actually does",
        topic: { topicId: "t1", statement: "Generative AI predicts plausible text, images or code from patterns in its training data." },
        kind: "concept",
        trendPolicy: "fundamental",
        ownerLocked: ["title", "position"],
        outcomeIds: ["o1"],
        targetMinutes: 9,
        prerequisites: [],
        teaches: ["c1"],
        assumes: [],
        boundaries: [
          { excluded: "How models are trained and tuned", notCoveredBecause: "Technical depth is not needed to use these tools well at work" },
          { excluded: "Checking outputs before use", handledIn: "l5" },
        ],
        specStatus: "ready-for-script",
        spec: {
          learnerQuestion: "What is this tool really doing when it answers me?",
          exampleScenario: "A sales manager asks an assistant to draft a follow-up email and gets three fluent but different versions, none looked up from a source.",
          commonMisconceptions: ["The model looks facts up in a database", "A fluent answer is a correct answer"],
          practice: "List two tasks from your week and mark which suit a text predictor.",
          evidenceNeeds: [{ need: "A plain-language vendor definition of generative AI", kind: "definition", evidenceIds: ["ev-web-1"] }],
        },
      },
      {
        lessonId: "l2",
        order: 2,
        moduleId: "m1",
        title: "Where AI goes wrong: hallucinations and limits",
        topic: { topicId: "t2", statement: "Models can state false things fluently, so every output needs a human check proportionate to its risk." },
        kind: "concept",
        trendPolicy: "fundamental",
        outcomeIds: ["o1", "o3"],
        targetMinutes: 10,
        prerequisites: ["l1"],
        teaches: ["c2"],
        assumes: ["c1"],
        boundaries: [{ excluded: "A systematic method for checking outputs", handledIn: "l5" }],
        specStatus: "outline",
      },
      {
        lessonId: "l3",
        order: 3,
        moduleId: "m2",
        title: "Writing your first useful prompt",
        topic: { topicId: "t3", statement: "A good first prompt names the task, the audience and the format you want back." },
        kind: "hands-on",
        trendPolicy: "adaptive",
        outcomeIds: ["o2"],
        targetMinutes: 12,
        prerequisites: ["l2"],
        teaches: ["c3", "c4"],
        assumes: ["c1"],
        boundaries: [{ excluded: "Improving a weak first draft", handledIn: "l4" }],
        specStatus: "ready-for-script",
        spec: {
          learnerQuestion: "How do I ask for what I actually want?",
          exampleScenario: "A marketing lead needs a reply to an unhappy customer and tries a one-line request, then a prompt that spells out task, tone and length.",
          commonMisconceptions: ["Longer prompts are always better"],
          practice: "Write a prompt for a real email you must send this week and compare it with a one-line version.",
          evidenceNeeds: [
            { need: "Which business prompting tasks people search for most right now", kind: "trend", evidenceIds: ["ev-yt-1"] },
            { need: "A worked business prompt from a vendor guide", kind: "case", evidenceIds: [] },
          ],
        },
      },
      {
        lessonId: "l4",
        order: 4,
        moduleId: "m2",
        title: "Improving a prompt step by step",
        topic: { topicId: "t4", statement: "Weak output is usually fixed by adding context or constraints one change at a time, not by starting over." },
        kind: "hands-on",
        trendPolicy: "adaptive",
        outcomeIds: ["o2"],
        targetMinutes: 12,
        prerequisites: ["l3"],
        teaches: ["c5"],
        assumes: ["c3"],
        boundaries: [{ excluded: "Prompt libraries for whole teams", notCoveredBecause: "Team rollout belongs to a later course" }],
        specStatus: "outline",
      },
      {
        lessonId: "l5",
        order: 5,
        moduleId: "m3",
        title: "Checking AI output before you use it",
        topic: { topicId: "t5", statement: "Match the depth of checking to the cost of being wrong: sources, numbers, tone and policy each need a different test." },
        kind: "judgement",
        trendPolicy: "fundamental",
        ownerLocked: ["position"],
        outcomeIds: ["o3"],
        targetMinutes: 10,
        prerequisites: ["l2", "l4"],
        teaches: ["c6"],
        assumes: ["c2", "c3"],
        boundaries: [{ excluded: "Legal advice on regulated data", notCoveredBecause: "Rules differ by company and jurisdiction" }],
        specStatus: "outline",
      },
      {
        lessonId: "l6",
        order: 6,
        moduleId: "m3",
        title: "Choosing your first AI pilot",
        topic: { topicId: "t6", statement: "Pick one repeatable, low-risk workflow and decide in advance how you will tell whether the pilot worked." },
        kind: "wrap-up",
        trendPolicy: "adaptive",
        outcomeIds: ["o4", "o3"],
        targetMinutes: 9,
        prerequisites: ["l5"],
        teaches: ["c7"],
        assumes: ["c6"],
        boundaries: [{ excluded: "Vendor selection and procurement", notCoveredBecause: "Out of scope for a first course" }],
        specStatus: "outline",
      },
    ],
    trend: {
      status: "applied",
      reviewedEvidenceIds: ["ev-yt-1", "ev-ig-1", "ev-web-1"],
      revisions: [
        {
          revisionId: "rev-1",
          change: "refresh-example",
          lessonIds: ["l3"],
          summary: "Swapped the generic prompt example for the customer-email task that dominates current tutorials.",
          platforms: ["youtube", "instagram"],
          evidenceIds: ["ev-yt-1", "ev-ig-1"],
          coverage: "limited-sample",
        },
      ],
    },
  };
  edit?.(value);
  return value;
};

const evidenceBundle = (edit?: (bundle: any) => void) => {
  const bundle = {
    schemaVersion: "evidence-bundle.v1",
    bundleId: "bundle-1",
    briefId: "brief-1",
    createdAt: at,
    items: [
      { evidenceId: "ev-yt-1", platform: "youtube", acquisition: "official-api", coverage: "full", title: "Most-viewed business prompting tutorials", capturedAt: at, summary: "Tutorials on writing customer emails with an assistant dominate recent views." },
      { evidenceId: "ev-ig-1", platform: "instagram", acquisition: "owner-provided-link", coverage: "limited-sample", title: "Owner-saved reel on prompt templates", capturedAt: at, summary: "A short reel showing a reusable email prompt template." },
      { evidenceId: "ev-web-1", platform: "web", acquisition: "public-web", coverage: "limited-sample", title: "Vendor glossary: generative AI", capturedAt: at, summary: "The vendor defines generative AI in plain language." },
    ],
  };
  edit?.(bundle);
  return bundle;
};

const parsedCurriculum = (edit?: (value: any) => void) => parseContract("curriculum", curriculum(edit));
const parsedBundle = (edit?: (bundle: any) => void) => parseContract("evidence-bundle", evidenceBundle(edit));

function issues(input: unknown) {
  const result = safeParseContract("curriculum", input);
  assert.equal(result.ok, false, "expected the curriculum to be rejected");
  return result.ok ? [] : result.issues;
}

const messagesAt = (found: ReturnType<typeof issues>, location: string): string[] => found.filter((issue) => issue.path === location).map((issue) => issue.message);

const revision = (revisionId: string, change: string, lessonIds: string[]) => ({
  revisionId,
  change,
  lessonIds,
  summary: "Recorded after the baseline was approved.",
  platforms: ["youtube"],
  evidenceIds: ["ev-yt-1"],
  coverage: "limited-sample",
});

const renumber = (value: any) => value.lessons.forEach((lesson: any, index: number) => (lesson.order = index + 1));

/** Distinct topic statements made only of stopwords, so they add nothing to the title-and-topic overlap measure. */
const quietStatements = ["The", "That", "This", "These", "Those", "Then"];

/** Retires l6 after approval: its outcome moves to l4, its concept goes and the total shrinks. */
const retireL6 = (value: any) => {
  value.lessons.pop();
  value.concepts.pop();
  value.lessons[3].outcomeIds.push("o4");
  value.runtime.totalMinutes = 53;
  value.trend.revisions.push(revision("rev-2", "retire-lesson", ["l6"]));
};

/** Adds an adaptive lesson l7 after approval. */
const addL7 = (value: any) => {
  value.lessons.push({
    lessonId: "l7",
    order: 7,
    moduleId: "m3",
    title: "Reviewing a pilot after a month",
    topic: { topicId: "t7", statement: "Compare pilot results with the success measure agreed up front, then stop, adjust or scale." },
    kind: "judgement",
    trendPolicy: "adaptive",
    outcomeIds: ["o4"],
    targetMinutes: 9,
    prerequisites: ["l6"],
    teaches: ["c8"],
    assumes: ["c7"],
    boundaries: [{ excluded: "Scaling a pilot across the company", notCoveredBecause: "Rollout belongs to a later course" }],
    specStatus: "outline",
  });
  value.concepts.push({ conceptId: "c8", label: "Reviewing pilot results" });
  value.runtime.totalMinutes = 71;
  value.trend.revisions.push(revision("rev-2", "add-lesson", ["l7"]));
};

/** Frees the lessons from each other and from their locks, so lessons of one module can trade places. */
const flatten = (value: any) => {
  for (const lesson of value.lessons) {
    lesson.prerequisites = [];
    lesson.assumes = [];
    delete lesson.ownerLocked;
  }
};

const swap = (value: any, first: number, second: number) => {
  [value.lessons[first], value.lessons[second]] = [value.lessons[second], value.lessons[first]];
  renumber(value);
};

/** Removes the fundamental lesson l2 from a flattened curriculum, with a retire-lesson revision naming it. */
const retireL2 = (value: any) => {
  flatten(value);
  value.lessons.splice(1, 1);
  renumber(value);
  value.concepts.splice(1, 1);
  value.runtime.totalMinutes = 52;
  value.trend.revisions.push(revision("rev-2", "retire-lesson", ["l2"]));
};

describe("curriculum contract", () => {
  it("accepts a realistic curriculum, including a prerequisite reached only transitively", () => {
    assert.equal(safeParseContract("curriculum", curriculum()).ok, true);
    const pending = curriculum((value) => (value.trend = { status: "pending-inputs", pendingInputs: ["The owner's list of competitor channels"], revisions: [] }));
    assert.equal(safeParseContract("curriculum", pending).ok, true);
  });

  it("rejects duplicate ids, and titles that differ only by case", () => {
    const found = issues(
      curriculum((value) => {
        value.outcomes.push({ ...value.outcomes[0] });
        value.modules.push({ ...value.modules[0] });
        value.concepts.push({ ...value.concepts[0] });
        value.trend.revisions.push({ ...value.trend.revisions[0] });
        value.lessons[5].lessonId = "l1";
        value.lessons[5].topic.topicId = "t1";
        value.lessons[4].title = value.lessons[3].title.toUpperCase();
      }),
    );
    assert.match(messagesAt(found, "outcomes[4]").join(), /duplicate outcomeId "o1"/);
    assert.match(messagesAt(found, "modules[3]").join(), /duplicate moduleId "m1"/);
    assert.match(messagesAt(found, "concepts[7]").join(), /duplicate conceptId "c1"/);
    assert.match(messagesAt(found, "trend.revisions[1]").join(), /duplicate revisionId "rev-1"/);
    assert.match(messagesAt(found, "lessons[5]").join(), /duplicate lessonId "l1"/);
    assert.match(messagesAt(found, "lessons[5]").join(), /duplicate topicId "t1"/);
    assert.match(messagesAt(found, "lessons[4]").join(), /duplicate lesson title "improving a prompt step by step"/);
  });

  it("requires lessons in order 1..N, in known modules that run contiguously and in modules[] order", () => {
    const wrongOrder = issues(curriculum((value) => (value.lessons[2].order = 5)));
    assert.match(messagesAt(wrongOrder, "lessons[2].order").join(), /lesson "l3" has order 5.*\(expected 3\)/);

    const unknownModule = issues(curriculum((value) => (value.lessons[1].moduleId = "m9")));
    assert.match(messagesAt(unknownModule, "lessons[1].moduleId").join(), /unknown module "m9"/);

    const emptyModule = issues(curriculum((value) => value.modules.push({ moduleId: "m4", title: "Extras", purpose: "Nothing is taught here yet." })));
    assert.match(messagesAt(emptyModule, "modules[3].moduleId").join(), /module "m4" has no lessons/);

    const interleaved = issues(curriculum((value) => (value.lessons[3].moduleId = "m1")));
    assert.match(messagesAt(interleaved, "lessons[3].moduleId").join(), /lesson "l4" returns to module "m1" after module "m2"; a module's lessons must be contiguous/);

    const misordered = issues(curriculum((value) => value.modules.reverse()));
    assert.match(messagesAt(misordered, "lessons[2].moduleId").join(), /module "m2" starts at lesson "l3" after module "m1", but modules\[\] lists "m2" first/);
  });

  it("requires every lesson outcome to exist and every outcome to be covered by a lesson", () => {
    const found = issues(
      curriculum((value) => {
        value.lessons[0].outcomeIds = ["o9"];
        value.lessons[1].outcomeIds = ["o3"];
      }),
    );
    assert.match(messagesAt(found, "lessons[0].outcomeIds[0]").join(), /lesson "l1" references unknown outcome "o9"/);
    assert.match(messagesAt(found, "outcomes[0].outcomeId").join(), /outcome "o1" is not covered by any lesson/);
  });

  it("keeps prerequisites real, distinct and earlier in the sequence", () => {
    const found = issues(curriculum((value) => (value.lessons[1].prerequisites = ["l2", "l9", "l1", "l1"])));
    assert.deepEqual(messagesAt(found, "lessons[1].prerequisites[0]"), ['lesson "l2" cannot be its own prerequisite']);
    assert.match(messagesAt(found, "lessons[1].prerequisites[1]").join(), /unknown prerequisite "l9"/);
    assert.match(messagesAt(found, "lessons[1].prerequisites[3]").join(), /duplicate prerequisite "l1"/);

    const later = issues(curriculum((value) => (value.lessons[1].prerequisites = ["l3"])));
    assert.match(
      messagesAt(later, "lessons[1].prerequisites[0]").join(),
      /lesson "l2" \(order 2\) lists "l3" \(order 3\) as a prerequisite, but a prerequisite must come earlier in the sequence/,
    );

    const sameOrder = issues(curriculum((value) => (value.lessons[2].order = 2)));
    assert.match(
      messagesAt(sameOrder, "lessons[2].prerequisites[0]").join(),
      /lesson "l3" \(order 2\) lists "l2" \(order 2\) as a prerequisite, but a prerequisite must come earlier in the sequence/,
    );
  });

  it("names the lessons in a prerequisite cycle", () => {
    const found = issues(curriculum((value) => (value.lessons[0].prerequisites = ["l3"])));
    const messages = messagesAt(found, "lessons[0].prerequisites[0]");
    assert.ok(messages.some((message) => /^prerequisite cycle: l1 -> l3 -> l2 -> l1$/.test(message)), messages.join());
    assert.ok(messages.some((message) => /prerequisite must come earlier in the sequence/.test(message)), messages.join());
  });

  it("lets exactly one lesson teach each concept, and names the duplicate teachers", () => {
    const found = issues(
      curriculum((value) => {
        value.lessons[3].teaches = ["c5", "c1"];
        value.lessons[0].teaches.push("c9");
        value.concepts.push({ conceptId: "c8", label: "A concept nobody teaches" });
      }),
    );
    assert.match(messagesAt(found, "lessons[3].teaches[1]").join(), /concept "c1" is taught by lessons "l1", "l4"/);
    assert.match(messagesAt(found, "lessons[0].teaches[1]").join(), /teaches unknown concept "c9"/);
    assert.match(messagesAt(found, "concepts[7].conceptId").join(), /concept "c8" is never taught by any lesson/);
  });

  it("only lets a lesson assume concepts taught earlier and reachable through its prerequisites", () => {
    const unknown = issues(curriculum((value) => (value.lessons[1].assumes = ["c9"])));
    assert.match(messagesAt(unknown, "lessons[1].assumes[0]").join(), /assumes unknown concept "c9"/);

    const both = issues(curriculum((value) => (value.lessons[2].assumes = ["c3"])));
    assert.match(messagesAt(both, "lessons[2].assumes[0]").join(), /lesson "l3" both teaches and assumes concept "c3"/);

    const early = issues(curriculum((value) => (value.lessons[1].assumes = ["c3"])));
    assert.match(messagesAt(early, "lessons[1].assumes[0]").join(), /lesson "l2" assumes concept "c3" before it is taught: lesson "l3" \(order 3\) does not come earlier/);

    const unreachable = issues(curriculum((value) => (value.lessons[2].prerequisites = [])));
    assert.match(
      messagesAt(unreachable, "lessons[2].assumes[0]").join(),
      /lesson "l3" assumes concept "c1" taught by lesson "l1", which is not among its prerequisites \(direct or transitive\)/,
    );
  });

  it("requires a boundary to name exactly one of handledIn and notCoveredBecause, and a real other lesson", () => {
    const found = issues(
      curriculum((value) => {
        value.lessons[0].boundaries = [
          { excluded: "Both given", handledIn: "l5", notCoveredBecause: "Also a reason" },
          { excluded: "Neither given" },
          { excluded: "Unknown lesson", handledIn: "l9" },
          { excluded: "The lesson itself", handledIn: "l1" },
        ];
      }),
    );
    assert.match(messagesAt(found, "lessons[0].boundaries[0].notCoveredBecause").join(), /not both/);
    assert.match(messagesAt(found, "lessons[0].boundaries[1].handledIn").join(), /give handledIn .* or notCoveredBecause/);
    assert.match(messagesAt(found, "lessons[0].boundaries[2].handledIn").join(), /handled in unknown lesson "l9"/);
    assert.match(messagesAt(found, "lessons[0].boundaries[3].handledIn").join(), /cannot be handled in the lesson itself/);
  });

  it("keeps the runtime usable: a valid range, lessons inside it, and a total that adds up", () => {
    const inverted = issues(curriculum((value) => (value.runtime.lessonMinMinutes = 15)));
    assert.match(messagesAt(inverted, "runtime.lessonMinMinutes").join(), /must not exceed lessonMaxMinutes/);

    const found = issues(curriculum((value) => (value.lessons[2].targetMinutes = 20)));
    assert.match(messagesAt(found, "lessons[2].targetMinutes").join(), /lesson "l3" targets 20 minutes, outside the runtime policy of 8-14 minutes/);
    assert.match(messagesAt(found, "runtime.totalMinutes").join(), /totalMinutes is 62 but the lessons' targetMinutes add up to 70/);

    assert.equal(safeParseContract("curriculum", curriculum((value) => (value.runtime.totalMinutes = 62.0005))).ok, true);
    assert.equal(messagesAt(issues(curriculum((value) => (value.runtime.totalMinutes = 62.01))), "runtime.totalMinutes").length, 1);
  });

  it("requires a spec before a lesson is ready for script", () => {
    const found = issues(curriculum((value) => delete value.lessons[0].spec));
    assert.match(messagesAt(found, "lessons[0].spec").join(), /lesson "l1" is ready-for-script but has no spec/);
  });

  it("rejects a repeated entry in the lists that name outcomes, concepts, evidence, lessons and platforms", () => {
    const found = issues(
      curriculum((value) => {
        value.lessons[1].outcomeIds = ["o1", "o1"];
        value.lessons[0].teaches = ["c1", "c1"];
        value.lessons[1].assumes = ["c1", "c1"];
        value.lessons[0].ownerLocked = ["title", "title"];
        value.lessons[0].spec.evidenceNeeds[0].evidenceIds = ["ev-web-1", "ev-web-1"];
        value.trend.reviewedEvidenceIds.push("ev-yt-1");
        Object.assign(value.trend.revisions[0], { lessonIds: ["l3", "l3"], evidenceIds: ["ev-yt-1", "ev-yt-1"], platforms: ["youtube", "youtube"] });
      }),
    );
    assert.match(messagesAt(found, "lessons[1].outcomeIds[1]").join(), /duplicate outcomeId "o1"/);
    assert.match(messagesAt(found, "lessons[0].teaches[1]").join(), /duplicate concept "c1"/);
    assert.match(messagesAt(found, "lessons[1].assumes[1]").join(), /duplicate concept "c1"/);
    assert.match(messagesAt(found, "lessons[0].ownerLocked[1]").join(), /duplicate ownerLocked value "title"/);
    assert.match(messagesAt(found, "lessons[0].spec.evidenceNeeds[0].evidenceIds[1]").join(), /duplicate evidenceId "ev-web-1"/);
    assert.match(messagesAt(found, "trend.reviewedEvidenceIds[3]").join(), /duplicate evidenceId "ev-yt-1"/);
    assert.match(messagesAt(found, "trend.revisions[0].lessonIds[1]").join(), /duplicate lessonId "l3"/);
    assert.match(messagesAt(found, "trend.revisions[0].evidenceIds[1]").join(), /duplicate evidenceId "ev-yt-1"/);
    assert.match(messagesAt(found, "trend.revisions[0].platforms[1]").join(), /duplicate platform "youtube"/);
  });

  it("only lets a trend that is waiting for inputs say so, and only lets an applied trend cite what it reviewed", () => {
    const pending = issues(curriculum((value) => (value.trend.status = "pending-inputs")));
    assert.match(messagesAt(pending, "trend.pendingInputs").join(), /must list at least one pending input/);
    assert.match(messagesAt(pending, "trend.revisions").join(), /cannot carry revisions \(found 1\)/);
    assert.match(messagesAt(pending, "trend.reviewedEvidenceIds").join(), /cannot list reviewed evidence/);

    const unreviewed = issues(curriculum((value) => delete value.trend.reviewedEvidenceIds));
    assert.match(messagesAt(unreviewed, "trend.reviewedEvidenceIds").join(), /applied trend must list the evidence it reviewed/);

    const outsideReview = issues(curriculum((value) => (value.trend.reviewedEvidenceIds = ["ev-web-1"])));
    assert.match(messagesAt(outsideReview, "trend.revisions[0].evidenceIds[0]").join(), /revision "rev-1" cites evidence "ev-yt-1" that is not in trend\.reviewedEvidenceIds/);
    assert.match(messagesAt(outsideReview, "trend.revisions[0].evidenceIds[1]").join(), /"ev-ig-1" that is not in trend\.reviewedEvidenceIds/);
  });

  it("keeps a trend revision to lessons it may touch, and gives it no way to change outcomes or claims", () => {
    const revise = (change: string, lessonIds: string[], extra?: (value: any) => void) =>
      curriculum((value) => {
        Object.assign(value.trend.revisions[0], { change, lessonIds });
        extra?.(value);
      });
    const lessonAt = (position: number) => `trend.revisions[0].lessonIds[${position}]`;

    for (const [change, lessonIds] of [
      ["refresh-hook", ["l1", "l2"]],
      ["retitle-for-search", ["l2", "l3"]],
      ["reorder-lessons", ["l3", "l6"]],
      ["retire-lesson", ["l6"]],
      ["add-lesson", ["l3", "l6"]],
    ] as const) {
      assert.equal(safeParseContract("curriculum", revise(change, [...lessonIds])).ok, true, change);
    }

    assert.match(messagesAt(issues(revise("refresh-example", ["l9"])), lessonAt(0)).join(), /revision "rev-1" references unknown lesson "l9"/);

    const retitle = issues(revise("retitle-for-search", ["l1", "l3"]));
    assert.match(messagesAt(retitle, lessonAt(0)).join(), /retitles lesson "l1", whose title is owner-locked/);
    assert.deepEqual(messagesAt(retitle, lessonAt(1)), []);

    const reorder = issues(revise("reorder-lessons", ["l2", "l5", "l6"], (value) => (value.lessons[5].ownerLocked = ["position"])));
    assert.match(messagesAt(reorder, lessonAt(0)).join(), /cannot reorder lesson "l2": it is fundamental$/);
    assert.match(messagesAt(reorder, lessonAt(1)).join(), /cannot reorder lesson "l5": it is fundamental and its position is owner-locked$/);
    assert.match(messagesAt(reorder, lessonAt(2)).join(), /cannot reorder lesson "l6": its position is owner-locked$/);

    assert.match(messagesAt(issues(revise("retire-lesson", ["l1"])), lessonAt(0)).join(), /cannot retire lesson "l1": it is fundamental and its position is owner-locked/);

    const add = issues(revise("add-lesson", ["l1", "l6"]));
    assert.match(messagesAt(add, lessonAt(0)).join(), /cannot add lesson "l1": it is fundamental, and a trend can only add adaptive lessons/);
    assert.deepEqual(messagesAt(add, lessonAt(1)), []);

    assert.equal(messagesAt(issues(revise("change-outcome", ["l3"])), "trend.revisions[0].change").length, 1);
  });

  it("rejects two lessons with the same topic statement, ignoring case and spacing", () => {
    const found = issues(curriculum((value) => (value.lessons[4].topic.statement = `  ${value.lessons[3].topic.statement.toUpperCase().replace(/ /g, "   ")} `)));
    assert.match(messagesAt(found, "lessons[4]").join(), /duplicate topic statement "weak output is usually fixed by adding context or constraints/);
    assert.equal(safeParseContract("curriculum", curriculum((value) => (value.lessons[4].topic.statement = `${value.lessons[3].topic.statement} Always.`))).ok, true);
  });

  it("lets a retire-lesson revision name lessons already removed, and still protects those that remain", () => {
    const retire = (lessonIds: string[], change = "retire-lesson") =>
      curriculum((value) => {
        retireL6(value);
        Object.assign(value.trend.revisions[1], { change, lessonIds });
      });
    assert.equal(safeParseContract("curriculum", retire(["l6"])).ok, true);
    assert.equal(safeParseContract("curriculum", retire(["l6", "l3"])).ok, true);
    assert.match(messagesAt(issues(retire(["l6", "l5"])), "trend.revisions[1].lessonIds[1]").join(), /cannot retire lesson "l5": it is fundamental and its position is owner-locked/);
    assert.match(messagesAt(issues(retire(["l6"], "refresh-hook")), "trend.revisions[1].lessonIds[0]").join(), /references unknown lesson "l6"/);
  });
});

describe("curriculum analysis", () => {
  it("measures a curriculum: minutes, coverage, concepts and the prerequisite chain", () => {
    const input = parsedCurriculum();
    const before = structuredClone(input);
    const options = { evidence: [parsedBundle()] };
    const { measurements, findings } = analyzeCurriculum(input, options);
    assert.deepEqual(input, before, "analysis must not change its input");
    assert.deepEqual(analyzeCurriculum(input, options), { measurements, findings }, "analysis must be deterministic");
    assert.deepEqual(measurements, {
      lessons: 6,
      modules: 3,
      outcomes: 4,
      concepts: 7,
      totalMinutes: 62,
      declaredTotalMinutes: 62,
      meanLessonMinutes: 10.33,
      minLessonMinutes: 9,
      maxLessonMinutes: 12,
      lessonsOutOfPolicy: [],
      minutesByModule: { m1: 19, m2: 24, m3: 19 },
      minutesByKind: { concept: 19, "hands-on": 24, judgement: 10, "wrap-up": 9 },
      minutesBeforeFirstHandsOn: 19,
      outcomeCoverage: [
        { outcomeId: "o1", lessonIds: ["l1", "l2"], minutes: 19 },
        { outcomeId: "o2", lessonIds: ["l3", "l4"], minutes: 24 },
        { outcomeId: "o3", lessonIds: ["l2", "l5", "l6"], minutes: 29 },
        { outcomeId: "o4", lessonIds: ["l6"], minutes: 9 },
      ],
      thinOutcomes: ["o4"],
      uncoveredOutcomes: [],
      conceptsTaughtMoreThanOnce: [],
      conceptsNeverTaught: [],
      conceptsAssumedBeforeTaught: [],
      assumedConceptsOutsidePrerequisiteClosure: [],
      longestPrerequisiteChain: { length: 6, lessonIds: ["l1", "l2", "l3", "l4", "l5", "l6"] },
      forwardPrerequisites: [],
      cycles: [],
      possibleDuplicateLessons: [],
      danglingHandledIn: [],
      unmetExpectedTopics: [],
    });
    assert.deepEqual(
      findings.map((found) => `${found.severity} ${found.code} ${found.lessonIds?.join("+") ?? ""}`.trim()),
      ["warning thin-outcome l6", "warning evidence-to-collect l3"],
    );
    assert.match(findings[1]?.message ?? "", /lesson "l3" has evidence still to collect for evidenceNeeds\[1\] \(case\)/);

    const reversed = { ...input, lessons: [...input.lessons].reverse() };
    assert.deepEqual(analyzeCurriculum(reversed, options), { measurements, findings }, "analysis follows each lesson's order, not its place in the list");
  });

  it("flags lesson pairs whose title and topic overlap by 0.6 or more, with the score", () => {
    const withTitles = (titles: Record<number, string>) =>
      parsedCurriculum((value) => {
        for (const [index, title] of Object.entries(titles)) Object.assign(value.lessons[Number(index)], { title, topic: { topicId: `topic-${index}`, statement: quietStatements[Number(index)] } });
      });
    const { measurements, findings } = analyzeCurriculum(
      withTitles({ 0: "Alpha bravo charlie delta", 1: "Alpha bravo charlie echo", 2: "Kilo lima mike", 3: "Kilo lima oscar" }),
    );
    assert.deepEqual(measurements.possibleDuplicateLessons, [{ lessonIds: ["l1", "l2"], score: 0.6 }]);
    const duplicate = findings.find((found) => found.code === "possible-duplicate-lessons");
    assert.equal(duplicate?.severity, "warning");
    assert.deepEqual(duplicate?.lessonIds, ["l1", "l2"]);
    assert.match(duplicate?.message ?? "", /"l1" and "l2".*overlap 0\.6/);

    const identical = analyzeCurriculum(
      parsedCurriculum((value) => {
        value.lessons[3].title = "Writing a useful first prompt";
        value.lessons[3].topic.statement = value.lessons[2].topic.statement.replace(/\.$/, "");
      }),
    );
    assert.deepEqual(identical.measurements.possibleDuplicateLessons, [{ lessonIds: ["l3", "l4"], score: 1 }]);
  });

  it("warns that a trend revision is pending, with what it is waiting for", () => {
    const pending = parsedCurriculum((value) => (value.trend = { status: "pending-inputs", pendingInputs: ["Owner's list of competitor channels", "Instagram export"], revisions: [] }));
    const found = analyzeCurriculum(pending).findings.find((finding) => finding.code === "trend-pending");
    assert.equal(found?.severity, "warning");
    assert.equal(found?.message, "trend revision pending: Owner's list of competitor channels; Instagram export");
  });

  it("checks evidence references against the bundles: unknown ids, overstated coverage and missing platforms", () => {
    const errors = (value: ReturnType<typeof parsedCurriculum>, bundle = parsedBundle()) =>
      analyzeCurriculum(value, { evidence: [bundle] }).findings.filter((found) => found.severity === "error");

    assert.deepEqual(errors(parsedCurriculum()), []);

    const withoutInstagram = errors(parsedCurriculum(), parsedBundle((bundle) => bundle.items.splice(1, 1)));
    assert.deepEqual(
      withoutInstagram.map((found) => found.code),
      ["unknown-evidence", "unknown-evidence", "trend-platform-not-in-evidence"],
    );
    assert.match(withoutInstagram[0]?.message ?? "", /trend\.reviewedEvidenceIds cites evidence that is not in the bundles: "ev-ig-1"/);
    assert.match(withoutInstagram[2]?.message ?? "", /revision "rev-1" lists instagram but none of its evidence comes from that platform/);

    const unknownNeed = errors(parsedCurriculum((value) => (value.lessons[0].spec.evidenceNeeds[0].evidenceIds = ["ev-nope"])));
    assert.equal(unknownNeed[0]?.code, "unknown-evidence");
    assert.deepEqual(unknownNeed[0]?.lessonIds, ["l1"]);
    assert.match(unknownNeed[0]?.message ?? "", /lesson "l1" evidenceNeeds\[0\] \(definition\) cites evidence that is not in the bundles: "ev-nope"/);

    const overstated = errors(parsedCurriculum((value) => (value.trend.revisions[0].coverage = "full")));
    assert.deepEqual(overstated.map((found) => found.code), ["trend-coverage-overstated"]);
    assert.match(overstated[0]?.message ?? "", /labelled coverage "full" but cites limited-sample evidence: "ev-ig-1"/);

    const missingPlatform = errors(parsedCurriculum((value) => (value.trend.revisions[0].platforms = ["youtube", "instagram", "facebook"])));
    assert.deepEqual(missingPlatform.map((found) => found.code), ["trend-platform-not-in-evidence"]);
    assert.match(missingPlatform[0]?.message ?? "", /lists facebook but none of its evidence/);
  });

  it("does not check evidence references unless bundles are supplied", () => {
    const value = parsedCurriculum((curriculumValue) => (curriculumValue.lessons[0].spec.evidenceNeeds[0].evidenceIds = ["ev-nope"]));
    assert.equal(analyzeCurriculum(value).findings.some((found) => found.severity === "error"), false);
    assert.equal(analyzeCurriculum(value, { evidence: [] }).findings.filter((found) => found.code === "unknown-evidence").length, 4);
  });

  it("reports an evidence bundle that belongs to another brief", () => {
    const found = analyzeCurriculum(parsedCurriculum(), { evidence: [parsedBundle((bundle) => (bundle.briefId = "brief-2"))] }).findings.filter((item) => item.code === "evidence-brief-mismatch");
    assert.equal(found.length, 1);
    assert.equal(found[0]?.severity, "error");
    assert.match(found[0]?.message ?? "", /evidence bundle "bundle-1" is for brief "brief-2", but this curriculum is for brief "brief-1"/);
    assert.equal(analyzeCurriculum(parsedCurriculum(), { evidence: [parsedBundle()] }).findings.some((item) => item.code === "evidence-brief-mismatch"), false);
  });

  it("reports an expected topic that no lesson covers", () => {
    const options: AnalyzeOptions = {
      expectedTopics: [
        { id: "prompting", label: "Prompting basics", anyOfTopicIds: ["t3", "t4"] },
        { id: "governance", label: "AI governance", anyOfTopicIds: ["t-gov", "t-policy"] },
      ],
    };
    const { measurements, findings } = analyzeCurriculum(parsedCurriculum(), options);
    assert.deepEqual(measurements.unmetExpectedTopics, [{ id: "governance", label: "AI governance" }]);
    const unmet = findings.find((found) => found.code === "unmet-expected-topic");
    assert.equal(unmet?.severity, "error");
    assert.match(unmet?.message ?? "", /expected topic "governance" \(AI governance\).*t-gov, t-policy/);
  });

  it("still measures, without failing, a curriculum that breaks the structural rules the schema normally enforces", () => {
    const broken = curriculum((value) => {
      value.lessons[0].prerequisites = ["l2"];
      value.lessons[1].assumes = ["c3"];
      value.lessons[2].prerequisites = [];
      value.lessons[2].targetMinutes = 20;
      value.lessons[3].teaches = ["c5", "c1"];
      value.lessons[4].boundaries = [{ excluded: "Unknown target", handledIn: "l9" }];
      value.lessons[5].boundaries = [{ excluded: "Itself", handledIn: "l6" }];
      value.concepts.push({ conceptId: "c8", label: "A concept nobody teaches" });
      value.outcomes.push({ outcomeId: "o5", statement: "An outcome no lesson serves." });
    });
    const { measurements, findings } = analyzeCurriculum(broken as never);

    assert.deepEqual(measurements.forwardPrerequisites, [{ lessonId: "l1", prerequisiteId: "l2" }]);
    assert.deepEqual(measurements.cycles, [["l1", "l2"]]);
    assert.deepEqual(measurements.conceptsTaughtMoreThanOnce, [{ conceptId: "c1", lessonIds: ["l1", "l4"] }]);
    assert.deepEqual(measurements.conceptsNeverTaught, ["c8"]);
    assert.deepEqual(measurements.conceptsAssumedBeforeTaught, [{ lessonId: "l2", conceptId: "c3", taughtBy: "l3" }]);
    assert.deepEqual(measurements.assumedConceptsOutsidePrerequisiteClosure, [{ lessonId: "l3", conceptId: "c1", taughtBy: "l1" }]);
    assert.deepEqual(measurements.danglingHandledIn, [
      { lessonId: "l5", boundaryIndex: 0, handledIn: "l9" },
      { lessonId: "l6", boundaryIndex: 0, handledIn: "l6" },
    ]);
    assert.deepEqual(measurements.lessonsOutOfPolicy, [{ lessonId: "l3", targetMinutes: 20 }]);
    assert.deepEqual(measurements.uncoveredOutcomes, ["o5"]);
    assert.deepEqual(
      [...new Set(findings.filter((found) => found.severity === "error").map((found) => found.code))].sort(),
      [
        "assumed-concept-outside-prerequisites",
        "concept-assumed-before-taught",
        "concept-never-taught",
        "concept-taught-more-than-once",
        "dangling-handled-in",
        "forward-prerequisite",
        "lesson-out-of-policy",
        "prerequisite-cycle",
        "total-minutes-mismatch",
        "uncovered-outcome",
      ],
    );
    assert.match(findings.find((found) => found.code === "prerequisite-cycle")?.message ?? "", /^prerequisite cycle: l1 -> l2 -> l1$/);
    const severities = findings.map((found) => found.severity);
    assert.ok(severities.includes("warning"), "the fixture still has warnings");
    assert.deepEqual(severities, [...severities].sort((a, b) => Number(a === "warning") - Number(b === "warning")), "errors are listed before warnings");
  });

  it("finds each prerequisite cycle once, from its earliest lesson, and terminates on cyclic input", () => {
    const lessons = [
      { lessonId: "a", prerequisites: ["b"] },
      { lessonId: "b", prerequisites: ["c", "a"] },
      { lessonId: "c", prerequisites: ["a"] },
      { lessonId: "d", prerequisites: ["d"] },
      { lessonId: "e", prerequisites: ["a", "unknown"] },
    ];
    assert.deepEqual(findPrerequisiteCycles(lessons), [["a", "b"], ["a", "b", "c"], ["d"]]);
    assert.deepEqual([...prerequisiteClosure(lessons)("e")].sort(), ["a", "b", "c"]);
    assert.deepEqual(findPrerequisiteCycles([{ lessonId: "x", prerequisites: [] }, { lessonId: "y", prerequisites: ["x"] }]), []);
  });

  it("renders one markdown table per module with lesson number, title, minutes and kind", () => {
    const table = renderStructureTable(parsedCurriculum((value) => (value.lessons[0].title = "AI | what it does")));
    assert.equal(table.match(/^### /gm)?.length, 3);
    assert.match(table, /^### Module 1: Foundations \(2 lessons, 19 min\)$/m);
    assert.match(table, /^### Module 3: Judgement and rollout \(2 lessons, 19 min\)$/m);
    assert.match(table, /^\| 1 \| AI \\\| what it does \| 9 \| concept \|$/m);
    assert.match(table, /^\| 3 \| Writing your first useful prompt \| 12 \| hands-on \|$/m);
    assert.match(table, /^\| 6 \| Choosing your first AI pilot \| 9 \| wrap-up \|$/m);
  });
});

describe("baseline comparison", () => {
  const compare = (editBaseline?: (value: any) => void, editCurrent?: (value: any) => void) => compareToBaseline(parsedCurriculum(editBaseline), parsedCurriculum(editCurrent));
  const codes = (found: ReturnType<typeof compare>) => found.map((item) => item.code);

  it("finds nothing when a curriculum is compared with itself, or when only a spec is refreshed", () => {
    assert.deepEqual(compare(), []);
    const refreshed = compare(undefined, (value) => {
      value.lessons[0].spec.exampleScenario = "A finance lead asks an assistant to summarise a contract and gets a confident summary that misses a clause.";
      value.lessons[2].spec.practice = "Rewrite a prompt you used last week so it names the task, the audience and the format.";
    });
    assert.deepEqual(refreshed, []);
  });

  it("treats outcomes as fixed: an outcome added, removed or reworded is an error", () => {
    assert.deepEqual(codes(compare(undefined, (value) => (value.outcomes[0].statement = "Explain what generative AI can do."))), ["outcome-reworded"]);
    assert.deepEqual(
      codes(
        compare(undefined, (value) => {
          value.outcomes.pop();
          value.lessons[5].outcomeIds = ["o3"];
        }),
      ),
      ["outcome-removed"],
    );
    assert.deepEqual(
      codes(
        compare(undefined, (value) => {
          value.outcomes.push({ outcomeId: "o5", statement: "Brief a colleague on what was learned." });
          value.lessons[5].outcomeIds.push("o5");
        }),
      ),
      ["outcome-added"],
    );
  });

  it("reads owner locks from the baseline, so dropping a lock in the new document unlocks nothing", () => {
    const retitled = compare(undefined, (value) => {
      delete value.lessons[0].ownerLocked;
      value.lessons[0].title = "How generative AI really works";
      value.trend.revisions.push(revision("rev-2", "retitle-for-search", ["l1"]));
    });
    assert.deepEqual(codes(retitled), ["locked-title-changed", "protection-dropped"]);
    assert.deepEqual(retitled[0]?.lessonIds, ["l1"]);

    const moved = compare(
      (value) => {
        flatten(value);
        value.lessons[2].ownerLocked = ["position"];
      },
      (value) => {
        flatten(value);
        swap(value, 2, 3);
        value.trend.revisions.push(revision("rev-2", "reorder-lessons", ["l3", "l4"]));
      },
    );
    assert.deepEqual(codes(moved), ["locked-position-changed", "protection-dropped"]);
    assert.match(moved[0]?.message ?? "", /lesson "l3" moved from order 3 to 4, but its position is owner-locked/);
  });

  it("keeps the topic, outcomes, concepts and prerequisites of a fundamental lesson fixed", () => {
    const changed = compare(undefined, (value) => {
      const [, l2, l3] = value.lessons;
      l2.topic = { topicId: "t2b", statement: "Models state false things fluently, so check every output." };
      l2.outcomeIds = ["o1"];
      l2.teaches = ["c2", "c4"];
      l2.assumes = [];
      l2.prerequisites = [];
      l3.teaches = ["c3"];
      l3.prerequisites = ["l1", "l2"];
    });
    assert.deepEqual(codes(changed), ["fundamental-lesson-changed"]);
    assert.match(changed[0]?.message ?? "", /fundamental lesson "l2" changed its topic id, topic statement, outcomeIds, teaches, assumes, prerequisites;/);
  });

  it("lets a fundamental lesson be retitled only through a retitle-for-search revision recorded since the baseline", () => {
    const retitle = (recorded: boolean) => (value: any) => {
      value.lessons[1].title = "Why AI gets things wrong";
      if (recorded) value.trend.revisions.push(revision("rev-2", "retitle-for-search", ["l2"]));
    };
    assert.deepEqual(codes(compare(undefined, retitle(false))), ["title-change-unrecorded"]);
    assert.deepEqual(compare(undefined, retitle(true)), []);
    assert.deepEqual(compare(undefined, (value) => (value.lessons[3].title = "Fixing a weak prompt, one change at a time")), []);

    const again = compare(retitle(true), (value) => {
      retitle(true)(value);
      value.lessons[1].title = "Why AI makes things up";
    });
    assert.deepEqual(codes(again), ["title-change-unrecorded"]);
  });

  it("removes a lesson only through a retire-lesson revision, and only an adaptive one that was not position-locked", () => {
    assert.deepEqual(compare(undefined, retireL6), []);

    const unrecorded = compare(undefined, (value) => {
      retireL6(value);
      value.trend.revisions.pop();
    });
    assert.deepEqual(codes(unrecorded), ["lesson-removed"]);
    assert.match(unrecorded[0]?.message ?? "", /lesson "l6" cannot be removed: no retire-lesson revision names it$/);

    const locked = compare((value) => (value.lessons[5].ownerLocked = ["position"]), retireL6);
    assert.match(locked[0]?.message ?? "", /lesson "l6" cannot be removed: its position was owner-locked$/);

    const fundamental = compare(flatten, retireL2);
    assert.deepEqual(codes(fundamental), ["lesson-removed"]);
    assert.match(fundamental[0]?.message ?? "", /lesson "l2" cannot be removed: it was fundamental$/);
  });

  it("adds a lesson only through an add-lesson revision, and only an adaptive one", () => {
    assert.deepEqual(compare(undefined, addL7), []);

    const unrecorded = compare(undefined, (value) => {
      addL7(value);
      value.trend.revisions.pop();
      value.lessons[6].trendPolicy = "fundamental";
    });
    assert.deepEqual(codes(unrecorded), ["lesson-added"]);
    assert.match(unrecorded[0]?.message ?? "", /lesson "l7" cannot be added: it is not adaptive; no add-lesson revision names it/);
  });

  it("asks for a reorder-lessons revision when a lesson moves among the surviving lessons, not when others are added or removed", () => {
    const swapped =
      (...named: string[][]) =>
      (value: any) => {
        flatten(value);
        swap(value, 2, 3);
        named.forEach((lessonIds, index) => value.trend.revisions.push(revision(`rev-${index + 2}`, "reorder-lessons", lessonIds)));
      };
    const unrecorded = compare(flatten, swapped());
    assert.deepEqual(codes(unrecorded), ["lesson-moved-unrecorded"]);
    assert.match(unrecorded[0]?.message ?? "", /moved relative to the other surviving lessons, but no reorder-lessons revision names it/);
    assert.deepEqual(compare(flatten, swapped(["l3", "l4"])), []);
    assert.deepEqual(codes(compare(flatten, swapped(["l6"]))), ["lesson-moved-unrecorded"]);

    // l7 slips in before l5 and l6, which shift down a place without moving relative to anything.
    const inserted = (value: any) => {
      addL7(value);
      flatten(value);
      const [added] = value.lessons.splice(6, 1);
      value.lessons.splice(4, 0, added);
      renumber(value);
    };
    assert.deepEqual(compare(flatten, inserted), []);
  });

  it("keeps fundamental lessons in their relative order whatever a revision says, and blames an adaptive lesson that crosses one", () => {
    const swappedFoundations = (value: any) => {
      flatten(value);
      swap(value, 0, 1);
    };
    assert.deepEqual(codes(compare(flatten, swappedFoundations)), ["fundamental-order-changed"]);

    const excused = compare(flatten, (value) => {
      swappedFoundations(value);
      for (const lesson of value.lessons.slice(0, 2)) lesson.trendPolicy = "adaptive";
      value.trend.revisions.push(revision("rev-2", "reorder-lessons", ["l1", "l2"]));
    });
    assert.ok(codes(excused).includes("fundamental-order-changed"));

    const crossed = (value: any) => {
      flatten(value);
      swap(value, 4, 5);
    };
    assert.deepEqual(compare(flatten, crossed).map((item) => item.lessonIds), [["l6"]]);
    assert.deepEqual(
      compare(flatten, (value) => {
        crossed(value);
        value.trend.revisions.push(revision("rev-2", "reorder-lessons", ["l6"]));
      }),
      [],
    );
  });
});

describe("check-curriculum", () => {
  function workspace(files: Record<string, unknown>) {
    const cwd = tempDir("curriculum-check-");
    for (const [name, content] of Object.entries(files)) {
      const target = path.join(cwd, name);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content, null, 2));
    }
    const run = (...argv: string[]) => {
      const out: string[] = [];
      const err: string[] = [];
      const code = runCheckCurriculum(argv, { out: (text) => out.push(text), err: (text) => err.push(text), cwd });
      return { code, out: out.join("\n"), err: err.join("\n") };
    };
    return { cwd, run };
  }

  const DEFAULT_CURRICULUM = "courses/applied-ai-for-business/curriculum.json";
  const DEFAULT_EVIDENCE = "courses/applied-ai-for-business/evidence/bundle.json";

  it("checks the default curriculum and every default evidence bundle, exiting 0 when only warnings remain", () => {
    const { run } = workspace({ [DEFAULT_CURRICULUM]: curriculum(), [DEFAULT_EVIDENCE]: evidenceBundle() });
    const result = run();
    assert.equal(result.code, 0, result.out + result.err);
    assert.match(result.out, /AI at Work: A Practical Start \(ai-at-work, curriculum\.v1\)/);
    assert.match(result.out, /Evidence: 1 bundle with 3 items from courses\/applied-ai-for-business\/evidence\/bundle\.json/);
    assert.match(result.out, /6 lessons in 3 modules; 4 outcomes; 7 concepts/);
    assert.match(result.out, /62 planned \(62 declared\)/);
    assert.match(result.out, /longest chain 6 lessons: l1 -> l2 -> l3 -> l4 -> l5 -> l6/);
    assert.match(result.out, /Findings: 0 errors, 2 warnings/);
    assert.match(result.out, /WARNING thin-outcome: /);
    assert.match(result.out, /Result: OK \(2 warnings\)/);
  });

  it("skips a missing default evidence directory with a note", () => {
    const { run } = workspace({ [DEFAULT_CURRICULUM]: curriculum() });
    const result = run();
    assert.equal(result.code, 0, result.out + result.err);
    assert.match(result.out, /Evidence: none loaded/);
    assert.match(result.out, /Note: no evidence directory at courses\/applied-ai-for-business\/evidence; evidence references were not verified/);
  });

  it("reads JSON saved with a byte-order mark, as Windows editors often do", () => {
    const { run } = workspace({ "plan.json": `\uFEFF${JSON.stringify(curriculum())}` });
    assert.equal(run("plan.json").code, 0);
  });

  it("lists at most ten findings of one kind in the report and says how many it left out, while --json keeps all", () => {
    const nearDuplicates = curriculum((value) => {
      ["", " a", " of", " to", " the", " and"].forEach((suffix, index) => {
        Object.assign(value.lessons[index], { title: `Alpha bravo charlie${suffix}`, topic: { topicId: `t${index + 1}`, statement: quietStatements[index] } });
      });
    });
    const { run } = workspace({ "plan.json": nearDuplicates });
    const report = run("plan.json");
    assert.equal(report.code, 0, report.out + report.err);
    assert.equal(report.out.match(/WARNING possible-duplicate-lessons/g)?.length, 10);
    assert.match(report.out, /\.\.\. and 5 more possible-duplicate-lessons warnings \(use --json for every finding\)/);

    const everything = JSON.parse(run("plan.json", "--json").out);
    assert.equal(everything.findings.filter((found: { code: string }) => found.code === "possible-duplicate-lessons").length, 15);
  });

  it("exits 1 when a finding is an error, and prints it", () => {
    const { run } = workspace({ "plan.json": curriculum(), "evidence/only.json": evidenceBundle((bundle) => bundle.items.splice(1, 1)) });
    const result = run("plan.json", "--evidence", "evidence");
    assert.equal(result.code, 1);
    assert.match(result.out, /ERROR\s+unknown-evidence: trend\.reviewedEvidenceIds cites evidence that is not in the bundles: "ev-ig-1"/);
    assert.match(result.out, /Result: FAILED/);
  });

  it("exits 2 and lists every issue with its path when the curriculum is invalid", () => {
    const { run } = workspace({
      "plan.json": curriculum((value) => {
        value.lessons[2].order = 5;
        value.runtime.totalMinutes = 99;
      }),
      "broken.json": "{ nope",
    });
    const invalid = run("plan.json");
    assert.equal(invalid.code, 2);
    assert.match(invalid.out, /INVALID: plan\.json is not a valid curriculum\.v1 document \(\d+ issues?\)/);
    assert.match(invalid.out, /- lessons\[2\]\.order: lesson "l3" has order 5/);
    assert.match(invalid.out, /- runtime\.totalMinutes: totalMinutes is 99 but the lessons' targetMinutes add up to 62/);

    const malformed = run("broken.json");
    assert.equal(malformed.code, 2);
    assert.match(malformed.out, /- \(document\): not valid JSON/);
  });

  it("exits 2 for unreadable files, invalid evidence and bad usage", () => {
    const { cwd, run } = workspace({ "plan.json": curriculum(), "bad-bundle.json": { schemaVersion: "evidence-bundle.v1" } });
    mkdirSync(path.join(cwd, "empty"));
    assert.match(run("missing.json").err, /Cannot read missing\.json/);
    assert.equal(run("missing.json").code, 2);

    const invalidEvidence = run("plan.json", "--evidence", "bad-bundle.json");
    assert.equal(invalidEvidence.code, 2);
    assert.match(invalidEvidence.out, /INVALID: bad-bundle\.json is not a valid evidence-bundle\.v1 document/);

    assert.equal(run("plan.json", "--evidence", "nowhere.json").code, 2);
    const emptyDirectory = run("plan.json", "--evidence", "empty");
    assert.equal(emptyDirectory.code, 2);
    assert.match(emptyDirectory.err, /No \.json evidence files in empty/);
    assert.equal(run("plan.json", "--bogus").code, 2);
    assert.equal(run("plan.json", "other.json").code, 2);
    const both = run("plan.json", "--json", "--outline");
    assert.equal(both.code, 2);
    assert.match(both.err, /--json and --outline cannot be combined/);
  });

  it("prints the same findings as JSON", () => {
    const { run } = workspace({ "plan.json": curriculum(), "evidence.json": evidenceBundle() });
    const result = run("plan.json", "--evidence", "evidence.json", "--json");
    assert.equal(result.code, 0);
    const report = JSON.parse(result.out);
    assert.equal(report.ok, true);
    assert.deepEqual(report.summary, { errors: 0, warnings: 2 });
    assert.deepEqual(report.evidence, { verified: true, files: ["evidence.json"], bundles: 1, items: 3 });
    assert.equal(report.measurements.lessons, 6);
    assert.deepEqual(report.findings.map((found: { code: string }) => found.code), ["thin-outcome", "evidence-to-collect"]);

    const invalid = run("missing-fields.json", "--json");
    assert.equal(invalid.code, 2);
  });

  it("prints only the structure table with --outline, and still exits 1 on error findings", () => {
    const { run } = workspace({ "plan.json": curriculum(), "evidence.json": evidenceBundle((bundle) => bundle.items.splice(1, 1)) });
    const clean = run("plan.json", "--outline");
    assert.equal(clean.code, 0);
    assert.match(clean.out, /^### Module 1: Foundations \(2 lessons, 19 min\)$/m);
    assert.doesNotMatch(clean.out, /Measurements/);

    const failing = run("plan.json", "--evidence", "evidence.json", "--outline");
    assert.equal(failing.code, 1);
    assert.match(failing.out, /^\| 3 \| Writing your first useful prompt \| 12 \| hands-on \|$/m);
    assert.match(failing.err, /ERROR\s+unknown-evidence/);
    assert.doesNotMatch(failing.err, /WARNING/);
  });

  it("checks expected topics from --expect, exiting 1 for an uncovered one and 2 for a bad file", () => {
    const { run } = workspace({
      "plan.json": curriculum(),
      "met.json": [{ id: "prompting", label: "Prompting basics", anyOfTopicIds: ["t3"] }],
      "wrapped.json": { expectedTopics: [{ id: "prompting", label: "Prompting basics", anyOfTopicIds: ["t-other", "t3"] }] },
      "unmet.json": [{ id: "governance", label: "AI governance", anyOfTopicIds: ["t-gov"] }],
      "bad.json": [{ id: "governance" }],
    });
    assert.equal(run("plan.json", "--expect", "met.json").code, 0);
    assert.equal(run("plan.json", "--expect", "wrapped.json").code, 0);
    const unmet = run("plan.json", "--expect", "unmet.json");
    assert.equal(unmet.code, 1);
    assert.match(unmet.out, /ERROR\s+unmet-expected-topic: expected topic "governance" \(AI governance\)/);

    const bad = run("plan.json", "--expect", "bad.json");
    assert.equal(bad.code, 2);
    assert.match(bad.out, /INVALID: bad\.json is not a valid expected-topics file/);
  });

  it("compares with --baseline, prints its findings with the others and exits 1 on any error", () => {
    const { run } = workspace({
      "plan.json": curriculum(),
      "approved.json": curriculum(),
      "reworded.json": curriculum((value) => (value.outcomes[0].statement = "Explain what generative AI can do.")),
      "bad.json": { schemaVersion: "curriculum.v1" },
    });
    const same = run("plan.json", "--baseline", "approved.json");
    assert.equal(same.code, 0, same.out + same.err);
    assert.match(same.out, /Baseline: approved\.json/);
    assert.match(same.out, /Findings: 0 errors, 2 warnings/);

    const drifted = run("reworded.json", "--baseline", "approved.json");
    assert.equal(drifted.code, 1);
    assert.match(drifted.out, /ERROR\s+outcome-reworded: outcome "o1" was reworded/);
    assert.ok(drifted.out.indexOf("ERROR") < drifted.out.indexOf("WARNING"), "errors lead the findings");
    assert.match(drifted.out, /Result: FAILED/);
    const json = JSON.parse(run("reworded.json", "--baseline", "approved.json", "--json").out);
    assert.equal(json.baseline, "approved.json");
    assert.deepEqual(json.findings.map((item: { code: string }) => item.code), ["outcome-reworded", "thin-outcome", "evidence-to-collect"]);

    const invalid = run("plan.json", "--baseline", "bad.json");
    assert.equal(invalid.code, 2);
    assert.match(invalid.out, /INVALID: bad\.json is not a valid curriculum\.v1 document/);
    assert.equal(run("plan.json", "--baseline", "nowhere.json").code, 2);
  });

  it("exits with the documented codes when run as a process", () => {
    const { cwd } = workspace({
      "plan.json": curriculum(),
      "full.json": evidenceBundle(),
      "short.json": evidenceBundle((bundle) => bundle.items.splice(1, 1)),
    });
    const launch = (...args: string[]) =>
      spawnSync(process.execPath, ["--import", "tsx", path.join(import.meta.dirname, "..", "scripts", "check-curriculum.ts"), ...args], { cwd: path.join(import.meta.dirname, ".."), encoding: "utf8" });
    const file = (name: string) => path.join(cwd, name);

    const ok = launch(file("plan.json"), "--evidence", file("full.json"));
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /Result: OK \(2 warnings\)/);

    const failing = launch(file("plan.json"), "--evidence", file("short.json"));
    assert.equal(failing.status, 1, failing.stderr);
    assert.match(failing.stdout, /Result: FAILED/);

    const unreadable = launch(file("nowhere.json"));
    assert.equal(unreadable.status, 2);
    assert.match(unreadable.stderr, /Cannot read .*nowhere\.json/);
  });
});
