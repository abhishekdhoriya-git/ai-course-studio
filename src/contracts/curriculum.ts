import { z } from "zod";
import { Id, LanguageTag, Text, addDuplicateIssues } from "./common.js";
import { TrendPlatform } from "./course-brief.js";
import { EvidenceCoverage } from "./evidence.js";

export const CURRICULUM_VERSION = "curriculum.v1";

/**
 * There is deliberately no change type for outcomes or claims: a trend refreshes how the course is presented, never what it promises or asserts.
 * A retire-lesson revision may name lessons that are already gone from lessons[]; only comparing with the approved curriculum can check those.
 */
const TrendChange = z.enum(["refresh-example", "refresh-hook", "retitle-for-search", "reorder-lessons", "add-lesson", "retire-lesson"]);

const Boundary = z
  .strictObject({
    excluded: Text(200),
    handledIn: Id.optional(),
    notCoveredBecause: Text(200).optional(),
  })
  .superRefine((boundary, ctx) => {
    // A scope exclusion is either picked up by another lesson or consciously left out: exactly one of the two.
    if (boundary.handledIn !== undefined && boundary.notCoveredBecause !== undefined) {
      ctx.addIssue({ code: "custom", message: "give either handledIn or notCoveredBecause, not both", path: ["notCoveredBecause"] });
    }
    if (boundary.handledIn === undefined && boundary.notCoveredBecause === undefined) {
      ctx.addIssue({ code: "custom", message: "give handledIn (the lesson that covers it) or notCoveredBecause (why it is left out)", path: ["handledIn"] });
    }
  });

const EvidenceNeed = z.strictObject({
  need: Text(300),
  kind: z.enum(["definition", "statistic", "research-finding", "case", "vendor-capability", "regulation", "trend"]),
  evidenceIds: z.array(Id).max(20),
});

const LessonSpec = z.strictObject({
  learnerQuestion: Text(300),
  exampleScenario: Text(1200),
  commonMisconceptions: z.array(Text(300)).max(6),
  practice: Text(400),
  evidenceNeeds: z.array(EvidenceNeed).min(1).max(20),
});

const Lesson = z.strictObject({
  lessonId: Id,
  order: z.int().min(1),
  moduleId: Id,
  title: Text(200),
  topic: z.strictObject({ topicId: Id, statement: Text(300) }),
  kind: z.enum(["concept", "hands-on", "judgement", "wrap-up"]),
  trendPolicy: z.enum(["fundamental", "adaptive"]),
  ownerLocked: z.array(z.enum(["title", "position"])).max(2).optional(),
  outcomeIds: z.array(Id).min(1).max(3),
  targetMinutes: z.number().positive().max(180),
  prerequisites: z.array(Id).max(10),
  teaches: z.array(Id).min(1).max(6),
  assumes: z.array(Id).max(10),
  boundaries: z.array(Boundary).min(1).max(6),
  specStatus: z.enum(["outline", "ready-for-script"]),
  spec: LessonSpec.optional(),
});

const TrendRevision = z.strictObject({
  revisionId: Id,
  change: TrendChange,
  lessonIds: z.array(Id).min(1).max(200),
  summary: Text(500),
  platforms: z.array(TrendPlatform).min(1).max(3),
  evidenceIds: z.array(Id).min(1).max(50),
  coverage: EvidenceCoverage,
});

const Trend = z.strictObject({
  status: z.enum(["pending-inputs", "applied"]),
  pendingInputs: z.array(Text(300)).max(10).optional(),
  reviewedEvidenceIds: z.array(Id).max(200).optional(),
  revisions: z.array(TrendRevision).max(100),
});

const CurriculumObject = z.strictObject({
  schemaVersion: z.literal(CURRICULUM_VERSION),
  curriculumId: Id,
  briefId: Id,
  title: Text(120),
  promise: Text(300),
  language: LanguageTag,
  audience: z.strictObject({
    description: Text(600),
    level: z.enum(["beginner", "intermediate", "advanced", "mixed"]),
    priorKnowledge: z.array(Text(200)).max(20).optional(),
  }),
  runtime: z.strictObject({
    lessonMinMinutes: z.number().positive().max(180),
    lessonMaxMinutes: z.number().positive().max(180),
    totalMinutes: z.number().positive(),
  }),
  outcomes: z.array(z.strictObject({ outcomeId: Id, statement: Text(300) })).min(1).max(20),
  modules: z.array(z.strictObject({ moduleId: Id, title: Text(120), purpose: Text(300) })).min(1).max(30),
  concepts: z.array(z.strictObject({ conceptId: Id, label: Text(120) })).min(1).max(400),
  lessons: z.array(Lesson).min(1).max(200),
  trend: Trend,
});

type CurriculumShape = z.infer<typeof CurriculumObject>;
type LessonShape = CurriculumShape["lessons"][number];
type Path = (string | number)[];

export interface PrerequisiteNode {
  readonly lessonId: string;
  readonly prerequisites: readonly string[];
}

function indexById(lessons: readonly PrerequisiteNode[]): Map<string, PrerequisiteNode> {
  const byId = new Map<string, PrerequisiteNode>();
  for (const lesson of lessons) if (!byId.has(lesson.lessonId)) byId.set(lesson.lessonId, lesson);
  return byId;
}

/** The lessons a lesson leans on, directly or transitively. Terminates on cyclic input. */
export function prerequisiteClosure(lessons: readonly PrerequisiteNode[]): (lessonId: string) => ReadonlySet<string> {
  const byId = indexById(lessons);
  const cache = new Map<string, ReadonlySet<string>>();
  return (lessonId) => {
    const cached = cache.get(lessonId);
    if (cached !== undefined) return cached;
    const reached = new Set<string>();
    const pending = [...(byId.get(lessonId)?.prerequisites ?? [])];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      if (reached.has(next) || !byId.has(next)) continue;
      reached.add(next);
      pending.push(...(byId.get(next)?.prerequisites ?? []));
    }
    cache.set(lessonId, reached);
    return reached;
  };
}

/** Each prerequisite cycle found, once, listed from its earliest lesson; a lesson that lists itself is a cycle of one. */
export function findPrerequisiteCycles(lessons: readonly PrerequisiteNode[]): string[][] {
  const byId = indexById(lessons);
  const rank = new Map<string, number>();
  lessons.forEach((lesson, index) => {
    if (!rank.has(lesson.lessonId)) rank.set(lesson.lessonId, index);
  });
  const rankOf = (lessonId: string): number => rank.get(lessonId) ?? Number.MAX_SAFE_INTEGER;

  const found = new Map<string, string[]>();
  const finished = new Set<string>();
  const path: string[] = [];
  const onPath = new Set<string>();

  const visit = (lessonId: string): void => {
    path.push(lessonId);
    onPath.add(lessonId);
    for (const next of byId.get(lessonId)?.prerequisites ?? []) {
      if (!byId.has(next)) continue;
      if (onPath.has(next)) {
        const loop = path.slice(path.indexOf(next));
        let start = 0;
        loop.forEach((candidate, index) => {
          if (rankOf(candidate) < rankOf(loop[start] ?? candidate)) start = index;
        });
        const cycle = [...loop.slice(start), ...loop.slice(0, start)];
        found.set(cycle.join(" "), cycle);
      } else if (!finished.has(next)) {
        visit(next);
      }
    }
    path.pop();
    onPath.delete(lessonId);
    finished.add(lessonId);
  };

  for (const lesson of lessons) if (!finished.has(lesson.lessonId)) visit(lesson.lessonId);
  return [...found.values()].sort((a, b) => rankOf(a[0] ?? "") - rankOf(b[0] ?? "") || a.join(" ").localeCompare(b.join(" ")));
}

function flag(ctx: z.RefinementCtx, path: Path, message: string): void {
  ctx.addIssue({ code: "custom", message, path });
}

const total = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0);

// Ids are unique so every reference resolves to one thing; lesson titles and topic statements are unique ignoring case and spacing.
function checkIdentifiers(curriculum: CurriculumShape, ctx: z.RefinementCtx): void {
  addDuplicateIssues(ctx, curriculum.outcomes, (outcome) => outcome.outcomeId, ["outcomes"], "outcomeId");
  addDuplicateIssues(ctx, curriculum.modules, (module) => module.moduleId, ["modules"], "moduleId");
  addDuplicateIssues(ctx, curriculum.concepts, (concept) => concept.conceptId, ["concepts"], "conceptId");
  addDuplicateIssues(ctx, curriculum.lessons, (lesson) => lesson.lessonId, ["lessons"], "lessonId");
  addDuplicateIssues(ctx, curriculum.lessons, (lesson) => lesson.topic.topicId, ["lessons"], "topicId");
  addDuplicateIssues(ctx, curriculum.lessons, (lesson) => lesson.title.toLowerCase().replace(/\s+/g, " "), ["lessons"], "lesson title");
  addDuplicateIssues(ctx, curriculum.lessons, (lesson) => lesson.topic.statement.toLowerCase().replace(/\s+/g, " "), ["lessons"], "topic statement");
}

// The lesson length policy is a usable range, each lesson fits it, and the declared total is their sum.
function checkRuntime(curriculum: CurriculumShape, ctx: z.RefinementCtx): void {
  const { lessonMinMinutes, lessonMaxMinutes, totalMinutes } = curriculum.runtime;
  if (lessonMinMinutes > lessonMaxMinutes) flag(ctx, ["runtime", "lessonMinMinutes"], "lessonMinMinutes must not exceed lessonMaxMinutes");
  curriculum.lessons.forEach((lesson, index) => {
    if (lesson.targetMinutes < lessonMinMinutes || lesson.targetMinutes > lessonMaxMinutes) {
      flag(
        ctx,
        ["lessons", index, "targetMinutes"],
        `lesson "${lesson.lessonId}" targets ${lesson.targetMinutes} minutes, outside the runtime policy of ${lessonMinMinutes}-${lessonMaxMinutes} minutes`,
      );
    }
  });
  const planned = total(curriculum.lessons.map((lesson) => lesson.targetMinutes));
  if (Math.abs(planned - totalMinutes) > 0.001) {
    flag(ctx, ["runtime", "totalMinutes"], `totalMinutes is ${totalMinutes} but the lessons' targetMinutes add up to ${Number(planned.toFixed(3))}`);
  }
}

// Lessons are in teaching order; their modules run contiguously, in the order modules[] lists them.
function checkSequence(curriculum: CurriculumShape, ctx: z.RefinementCtx): void {
  const moduleRank = new Map<string, number>();
  curriculum.modules.forEach((module, index) => {
    if (!moduleRank.has(module.moduleId)) moduleRank.set(module.moduleId, index);
  });

  curriculum.lessons.forEach((lesson, index) => {
    if (lesson.order !== index + 1) {
      flag(
        ctx,
        ["lessons", index, "order"],
        `lesson "${lesson.lessonId}" has order ${lesson.order}; lessons are listed in teaching order numbered 1..${curriculum.lessons.length} (expected ${index + 1})`,
      );
    }
    if (!moduleRank.has(lesson.moduleId)) {
      flag(ctx, ["lessons", index, "moduleId"], `lesson "${lesson.lessonId}" references unknown module "${lesson.moduleId}"`);
    }
  });

  const used = new Set(curriculum.lessons.map((lesson) => lesson.moduleId));
  curriculum.modules.forEach((module, index) => {
    if (!used.has(module.moduleId)) flag(ctx, ["modules", index, "moduleId"], `module "${module.moduleId}" has no lessons`);
  });

  const finished = new Set<string>();
  let current: string | undefined;
  let currentRank = -1;
  curriculum.lessons.forEach((lesson, index) => {
    if (lesson.moduleId === current) return;
    if (current !== undefined) finished.add(current);
    const rank = moduleRank.get(lesson.moduleId);
    if (finished.has(lesson.moduleId)) {
      flag(ctx, ["lessons", index, "moduleId"], `lesson "${lesson.lessonId}" returns to module "${lesson.moduleId}" after module "${current}"; a module's lessons must be contiguous`);
    } else if (rank !== undefined && rank < currentRank) {
      flag(
        ctx,
        ["lessons", index, "moduleId"],
        `module "${lesson.moduleId}" starts at lesson "${lesson.lessonId}" after module "${current}", but modules[] lists "${lesson.moduleId}" first; lessons follow the order of modules[]`,
      );
    }
    current = lesson.moduleId;
    if (rank !== undefined) currentRank = rank;
  });
}

// Every lesson serves existing outcomes, and every outcome is covered by at least one lesson.
function checkOutcomes(curriculum: CurriculumShape, ctx: z.RefinementCtx): void {
  const known = new Set(curriculum.outcomes.map((outcome) => outcome.outcomeId));
  const covered = new Set<string>();
  curriculum.lessons.forEach((lesson, index) => {
    addDuplicateIssues(ctx, lesson.outcomeIds, (id) => id, ["lessons", index, "outcomeIds"], "outcomeId");
    lesson.outcomeIds.forEach((outcomeId, position) => {
      if (known.has(outcomeId)) covered.add(outcomeId);
      else flag(ctx, ["lessons", index, "outcomeIds", position], `lesson "${lesson.lessonId}" references unknown outcome "${outcomeId}"`);
    });
  });
  curriculum.outcomes.forEach((outcome, index) => {
    if (!covered.has(outcome.outcomeId)) flag(ctx, ["outcomes", index, "outcomeId"], `outcome "${outcome.outcomeId}" is not covered by any lesson`);
  });
}

// Prerequisites exist, are other lessons, come earlier in the sequence, and never form a cycle.
function checkPrerequisites(curriculum: CurriculumShape, ctx: z.RefinementCtx): void {
  const orders = new Map<string, number>();
  for (const lesson of curriculum.lessons) if (!orders.has(lesson.lessonId)) orders.set(lesson.lessonId, lesson.order);

  curriculum.lessons.forEach((lesson, index) => {
    addDuplicateIssues(ctx, lesson.prerequisites, (id) => id, ["lessons", index, "prerequisites"], "prerequisite");
    lesson.prerequisites.forEach((prerequisiteId, position) => {
      const at: Path = ["lessons", index, "prerequisites", position];
      const order = orders.get(prerequisiteId);
      if (prerequisiteId === lesson.lessonId) {
        flag(ctx, at, `lesson "${lesson.lessonId}" cannot be its own prerequisite`);
      } else if (order === undefined) {
        flag(ctx, at, `lesson "${lesson.lessonId}" has unknown prerequisite "${prerequisiteId}"`);
      } else if (order >= lesson.order) {
        flag(
          ctx,
          at,
          `lesson "${lesson.lessonId}" (order ${lesson.order}) lists "${prerequisiteId}" (order ${order}) as a prerequisite, but a prerequisite must come earlier in the sequence`,
        );
      }
    });
  });

  for (const cycle of findPrerequisiteCycles(curriculum.lessons)) {
    // A lesson listing itself is already reported above.
    if (cycle.length < 2) continue;
    const [first = "", second = ""] = cycle;
    const index = Math.max(curriculum.lessons.findIndex((lesson) => lesson.lessonId === first), 0);
    const position = Math.max(curriculum.lessons[index]?.prerequisites.indexOf(second) ?? 0, 0);
    flag(ctx, ["lessons", index, "prerequisites", position], `prerequisite cycle: ${[...cycle, first].join(" -> ")}`);
  }
}

// Each concept is taught by exactly one lesson; a lesson only assumes concepts taught earlier and reachable through its prerequisites.
function checkConcepts(curriculum: CurriculumShape, ctx: z.RefinementCtx): void {
  const known = new Set(curriculum.concepts.map((concept) => concept.conceptId));
  const teachers = new Map<string, LessonShape[]>();
  for (const lesson of curriculum.lessons) {
    for (const conceptId of new Set(lesson.teaches)) teachers.set(conceptId, [...(teachers.get(conceptId) ?? []), lesson]);
  }
  const closureOf = prerequisiteClosure(curriculum.lessons);

  curriculum.lessons.forEach((lesson, index) => {
    addDuplicateIssues(ctx, lesson.teaches, (id) => id, ["lessons", index, "teaches"], "concept");
    addDuplicateIssues(ctx, lesson.assumes, (id) => id, ["lessons", index, "assumes"], "concept");

    lesson.teaches.forEach((conceptId, position) => {
      const at: Path = ["lessons", index, "teaches", position];
      const teaching = teachers.get(conceptId) ?? [];
      if (!known.has(conceptId)) {
        flag(ctx, at, `lesson "${lesson.lessonId}" teaches unknown concept "${conceptId}"`);
      } else if (teaching.length > 1 && teaching[0] !== lesson) {
        flag(ctx, at, `concept "${conceptId}" is taught by lessons ${teaching.map((teacher) => `"${teacher.lessonId}"`).join(", ")}; exactly one lesson may teach it`);
      }
    });

    lesson.assumes.forEach((conceptId, position) => {
      const at: Path = ["lessons", index, "assumes", position];
      if (!known.has(conceptId)) {
        flag(ctx, at, `lesson "${lesson.lessonId}" assumes unknown concept "${conceptId}"`);
        return;
      }
      if (lesson.teaches.includes(conceptId)) {
        flag(ctx, at, `lesson "${lesson.lessonId}" both teaches and assumes concept "${conceptId}"`);
        return;
      }
      const teaching = teachers.get(conceptId) ?? [];
      const earlier = teaching.filter((teacher) => teacher.order < lesson.order);
      const [firstEarlier] = earlier;
      const [firstTeacher] = teaching;
      if (firstTeacher === undefined) return;
      if (firstEarlier === undefined) {
        flag(
          ctx,
          at,
          `lesson "${lesson.lessonId}" assumes concept "${conceptId}" before it is taught: lesson "${firstTeacher.lessonId}" (order ${firstTeacher.order}) does not come earlier`,
        );
      } else if (!earlier.some((teacher) => closureOf(lesson.lessonId).has(teacher.lessonId))) {
        flag(
          ctx,
          at,
          `lesson "${lesson.lessonId}" assumes concept "${conceptId}" taught by lesson "${firstEarlier.lessonId}", which is not among its prerequisites (direct or transitive)`,
        );
      }
    });
  });

  curriculum.concepts.forEach((concept, index) => {
    if (!teachers.has(concept.conceptId)) flag(ctx, ["concepts", index, "conceptId"], `concept "${concept.conceptId}" is never taught by any lesson`);
  });
}

// A boundary handled elsewhere points at a different, existing lesson.
function checkBoundaries(curriculum: CurriculumShape, ctx: z.RefinementCtx): void {
  const lessonIds = new Set(curriculum.lessons.map((lesson) => lesson.lessonId));
  curriculum.lessons.forEach((lesson, index) => {
    lesson.boundaries.forEach((boundary, position) => {
      if (boundary.handledIn === undefined) return;
      const at: Path = ["lessons", index, "boundaries", position, "handledIn"];
      if (boundary.handledIn === lesson.lessonId) flag(ctx, at, `boundary of lesson "${lesson.lessonId}" cannot be handled in the lesson itself`);
      else if (!lessonIds.has(boundary.handledIn)) flag(ctx, at, `boundary of lesson "${lesson.lessonId}" is handled in unknown lesson "${boundary.handledIn}"`);
    });
  });
}

// A lesson is only ready for scripting once its spec exists.
function checkSpecs(curriculum: CurriculumShape, ctx: z.RefinementCtx): void {
  curriculum.lessons.forEach((lesson, index) => {
    addDuplicateIssues(ctx, lesson.ownerLocked ?? [], (locked) => locked, ["lessons", index, "ownerLocked"], "ownerLocked value");
    if (lesson.specStatus === "ready-for-script" && lesson.spec === undefined) {
      flag(ctx, ["lessons", index, "spec"], `lesson "${lesson.lessonId}" is ready-for-script but has no spec`);
    }
    (lesson.spec?.evidenceNeeds ?? []).forEach((need, position) => {
      addDuplicateIssues(ctx, need.evidenceIds, (id) => id, ["lessons", index, "spec", "evidenceNeeds", position, "evidenceIds"], "evidenceId");
    });
  });
}

// A trend refreshes presentation only: it rests on reviewed evidence and touches only lessons it may touch.
function checkTrend(curriculum: CurriculumShape, ctx: z.RefinementCtx): void {
  const { trend } = curriculum;
  const reviewed = trend.reviewedEvidenceIds ?? [];
  const lessons = new Map<string, LessonShape>();
  for (const lesson of curriculum.lessons) if (!lessons.has(lesson.lessonId)) lessons.set(lesson.lessonId, lesson);

  addDuplicateIssues(ctx, trend.revisions, (revision) => revision.revisionId, ["trend", "revisions"], "revisionId");
  addDuplicateIssues(ctx, reviewed, (id) => id, ["trend", "reviewedEvidenceIds"], "evidenceId");

  // While owner inputs are pending, nothing has been reviewed or changed yet.
  if (trend.status === "pending-inputs") {
    if ((trend.pendingInputs ?? []).length === 0) flag(ctx, ["trend", "pendingInputs"], "a trend that is pending-inputs must list at least one pending input");
    if (trend.revisions.length > 0) flag(ctx, ["trend", "revisions"], `a trend that is pending-inputs cannot carry revisions (found ${trend.revisions.length})`);
    if (reviewed.length > 0) flag(ctx, ["trend", "reviewedEvidenceIds"], "a trend that is pending-inputs cannot list reviewed evidence");
  } else if (reviewed.length === 0) {
    flag(ctx, ["trend", "reviewedEvidenceIds"], "an applied trend must list the evidence it reviewed in reviewedEvidenceIds");
  }

  const reviewedSet = new Set(reviewed);
  trend.revisions.forEach((revision, index) => {
    const at: Path = ["trend", "revisions", index];
    addDuplicateIssues(ctx, revision.lessonIds, (id) => id, [...at, "lessonIds"], "lessonId");
    addDuplicateIssues(ctx, revision.evidenceIds, (id) => id, [...at, "evidenceIds"], "evidenceId");
    addDuplicateIssues(ctx, revision.platforms, (platform) => platform, [...at, "platforms"], "platform");

    // A revision may only cite evidence the review actually covered.
    if (trend.status === "applied") {
      revision.evidenceIds.forEach((evidenceId, position) => {
        if (!reviewedSet.has(evidenceId)) {
          flag(ctx, [...at, "evidenceIds", position], `revision "${revision.revisionId}" cites evidence "${evidenceId}" that is not in trend.reviewedEvidenceIds`);
        }
      });
    }

    // Owner-fixed titles and positions, and fundamental lessons, are protected from the changes that would move them.
    revision.lessonIds.forEach((lessonId, position) => {
      const where: Path = [...at, "lessonIds", position];
      const lesson = lessons.get(lessonId);
      if (lesson === undefined) {
        // A lesson retired after approval is no longer listed: nothing left here to protect.
        if (revision.change !== "retire-lesson") flag(ctx, where, `revision "${revision.revisionId}" references unknown lesson "${lessonId}"`);
        return;
      }
      const locked = lesson.ownerLocked ?? [];
      if (revision.change === "retitle-for-search" && locked.includes("title")) {
        flag(ctx, where, `revision "${revision.revisionId}" retitles lesson "${lessonId}", whose title is owner-locked`);
      }
      if (revision.change === "reorder-lessons" || revision.change === "retire-lesson") {
        const reasons: string[] = [];
        if (lesson.trendPolicy === "fundamental") reasons.push("it is fundamental");
        if (locked.includes("position")) reasons.push("its position is owner-locked");
        if (reasons.length > 0) {
          flag(ctx, where, `revision "${revision.revisionId}" cannot ${revision.change === "retire-lesson" ? "retire" : "reorder"} lesson "${lessonId}": ${reasons.join(" and ")}`);
        }
      }
      if (revision.change === "add-lesson" && lesson.trendPolicy !== "adaptive") {
        flag(ctx, where, `revision "${revision.revisionId}" cannot add lesson "${lessonId}": it is fundamental, and a trend can only add adaptive lessons`);
      }
    });
  });
}

/**
 * Cross-field rules keep the plan consistent enough to script from without guessing: one dedicated topic per lesson,
 * each concept taught once and only assumed after its lesson, every outcome covered, runtime that adds up, and a
 * trend that can refresh presentation but never outcomes or claims.
 */
export const CurriculumSchema = CurriculumObject.superRefine((curriculum, ctx) => {
  checkIdentifiers(curriculum, ctx);
  checkRuntime(curriculum, ctx);
  checkSequence(curriculum, ctx);
  checkOutcomes(curriculum, ctx);
  checkPrerequisites(curriculum, ctx);
  checkConcepts(curriculum, ctx);
  checkBoundaries(curriculum, ctx);
  checkSpecs(curriculum, ctx);
  checkTrend(curriculum, ctx);
});

export type Curriculum = z.infer<typeof CurriculumSchema>;
