import { findPrerequisiteCycles, prerequisiteClosure, type Curriculum } from "../contracts/curriculum.js";
import type { EvidenceBundle } from "../contracts/evidence.js";

type Lesson = Curriculum["lessons"][number];
type LessonKind = Lesson["kind"];
type EvidenceItem = EvidenceBundle["items"][number];
type TrendChange = Curriculum["trend"]["revisions"][number]["change"];

export interface Finding {
  severity: "error" | "warning";
  code: string;
  message: string;
  lessonIds?: string[];
}

export interface ExpectedTopic {
  id: string;
  label: string;
  anyOfTopicIds: string[];
}

export interface AnalyzeOptions {
  /** When given, evidence references in lesson specs and the trend are checked against these bundles, which must belong to the curriculum's brief. */
  evidence?: readonly EvidenceBundle[] | undefined;
  /** Topics the owner expects the course to cover; each is met when any of its topic ids is some lesson's topic. */
  expectedTopics?: readonly ExpectedTopic[] | undefined;
}

export interface Measurements {
  lessons: number;
  modules: number;
  outcomes: number;
  concepts: number;
  totalMinutes: number;
  declaredTotalMinutes: number;
  meanLessonMinutes: number;
  minLessonMinutes: number;
  maxLessonMinutes: number;
  lessonsOutOfPolicy: { lessonId: string; targetMinutes: number }[];
  minutesByModule: Record<string, number>;
  minutesByKind: Record<LessonKind, number>;
  /** Minutes of the lessons that come before the first hands-on lesson; null when no lesson is hands-on. */
  minutesBeforeFirstHandsOn: number | null;
  outcomeCoverage: { outcomeId: string; lessonIds: string[]; minutes: number }[];
  /** Outcomes covered by exactly one lesson. */
  thinOutcomes: string[];
  uncoveredOutcomes: string[];
  conceptsTaughtMoreThanOnce: { conceptId: string; lessonIds: string[] }[];
  conceptsNeverTaught: string[];
  conceptsAssumedBeforeTaught: { lessonId: string; conceptId: string; taughtBy: string }[];
  assumedConceptsOutsidePrerequisiteClosure: { lessonId: string; conceptId: string; taughtBy: string }[];
  /** The longest run of lessons where each is a prerequisite of the next, earliest first. */
  longestPrerequisiteChain: { length: number; lessonIds: string[] };
  forwardPrerequisites: { lessonId: string; prerequisiteId: string }[];
  cycles: string[][];
  possibleDuplicateLessons: { lessonIds: [string, string]; score: number }[];
  /** Boundaries whose handledIn names an unknown lesson or the lesson itself. */
  danglingHandledIn: { lessonId: string; boundaryIndex: number; handledIn: string }[];
  unmetExpectedTopics: { id: string; label: string }[];
}

export interface Analysis {
  findings: Finding[];
  measurements: Measurements;
}

const MINUTE_TOLERANCE = 0.001;
const DUPLICATE_THRESHOLD = 0.6;

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "but", "by", "can", "course", "do", "does", "for", "from", "how", "if", "in", "into", "is", "it", "its",
  "learner", "learners", "lesson", "lessons", "not", "of", "on", "or", "our", "so", "than", "that", "the", "their", "then", "these", "they", "this",
  "those", "to", "up", "use", "using", "via", "vs", "was", "we", "were", "what", "when", "where", "which", "who", "why", "will", "with", "you", "your",
]);

const round = (value: number, digits = 3): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);
const quoted = (ids: readonly string[]): string => ids.map((id) => `"${id}"`).join(", ");
const byOrder = (lessons: readonly Lesson[]): Lesson[] => [...lessons].sort((a, b) => a.order - b.order);

function finding(severity: Finding["severity"], code: string, message: string, lessonIds: readonly string[] = []): Finding {
  return lessonIds.length === 0 ? { severity, code, message } : { severity, code, message, lessonIds: [...lessonIds] };
}

function tokenize(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const word of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) if (word.length > 1 && !STOPWORDS.has(word)) tokens.add(word);
  return tokens;
}

function jaccard(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  const union = left.size + right.size - shared;
  return union === 0 ? 0 : shared / union;
}

function longestChain(lessons: readonly Lesson[]): { length: number; lessonIds: string[] } {
  const byId = new Map<string, Lesson>();
  for (const lesson of lessons) if (!byId.has(lesson.lessonId)) byId.set(lesson.lessonId, lesson);
  const memo = new Map<string, string[]>();
  const active = new Set<string>();

  const chainEndingAt = (lessonId: string): string[] => {
    const known = memo.get(lessonId);
    if (known !== undefined) return known;
    active.add(lessonId);
    let best: string[] = [];
    for (const prerequisiteId of byId.get(lessonId)?.prerequisites ?? []) {
      // An edge back into the chain being built is a cycle: reported separately, never used to extend a chain.
      if (!byId.has(prerequisiteId) || active.has(prerequisiteId)) continue;
      const candidate = chainEndingAt(prerequisiteId);
      if (candidate.length > best.length) best = candidate;
    }
    active.delete(lessonId);
    const chain = [...best, lessonId];
    memo.set(lessonId, chain);
    return chain;
  };

  let longest: string[] = [];
  for (const lesson of lessons) {
    const chain = chainEndingAt(lesson.lessonId);
    if (chain.length > longest.length) longest = chain;
  }
  return { length: longest.length, lessonIds: longest };
}

function measure(curriculum: Curriculum, options: AnalyzeOptions): Measurements {
  const lessons = byOrder(curriculum.lessons);
  const byId = new Map<string, Lesson>();
  for (const lesson of lessons) if (!byId.has(lesson.lessonId)) byId.set(lesson.lessonId, lesson);
  const { lessonMinMinutes, lessonMaxMinutes } = curriculum.runtime;
  const minutes = lessons.map((lesson) => lesson.targetMinutes);

  const moduleMinutes = new Map<string, number>();
  for (const module of curriculum.modules) moduleMinutes.set(module.moduleId, 0);
  const kindMinutes: Record<LessonKind, number> = { concept: 0, "hands-on": 0, judgement: 0, "wrap-up": 0 };
  for (const lesson of lessons) {
    moduleMinutes.set(lesson.moduleId, (moduleMinutes.get(lesson.moduleId) ?? 0) + lesson.targetMinutes);
    kindMinutes[lesson.kind] += lesson.targetMinutes;
  }
  const minutesByModule: Record<string, number> = {};
  for (const [moduleId, value] of moduleMinutes) minutesByModule[moduleId] = round(value);
  const firstHandsOn = lessons.findIndex((lesson) => lesson.kind === "hands-on");

  const outcomeCoverage = curriculum.outcomes.map((outcome) => {
    const covering = lessons.filter((lesson) => lesson.outcomeIds.includes(outcome.outcomeId));
    return {
      outcomeId: outcome.outcomeId,
      lessonIds: covering.map((lesson) => lesson.lessonId),
      minutes: round(sum(covering.map((lesson) => lesson.targetMinutes))),
    };
  });

  const teachers = new Map<string, Lesson[]>();
  for (const lesson of lessons) {
    for (const conceptId of new Set(lesson.teaches)) teachers.set(conceptId, [...(teachers.get(conceptId) ?? []), lesson]);
  }
  const closureOf = prerequisiteClosure(lessons);
  const assumedBeforeTaught: Measurements["conceptsAssumedBeforeTaught"] = [];
  const outsideClosure: Measurements["assumedConceptsOutsidePrerequisiteClosure"] = [];
  for (const lesson of lessons) {
    for (const conceptId of new Set(lesson.assumes)) {
      const teaching = teachers.get(conceptId) ?? [];
      const [firstTeacher] = teaching;
      if (firstTeacher === undefined) continue;
      const earlier = teaching.filter((teacher) => teacher.order < lesson.order);
      const [firstEarlier] = earlier;
      if (firstEarlier === undefined) {
        assumedBeforeTaught.push({ lessonId: lesson.lessonId, conceptId, taughtBy: firstTeacher.lessonId });
      } else if (!earlier.some((teacher) => closureOf(lesson.lessonId).has(teacher.lessonId))) {
        outsideClosure.push({ lessonId: lesson.lessonId, conceptId, taughtBy: firstEarlier.lessonId });
      }
    }
  }

  const tokenized = lessons.map((lesson) => ({ lessonId: lesson.lessonId, tokens: tokenize(`${lesson.title} ${lesson.topic.statement}`) }));
  const possibleDuplicateLessons: Measurements["possibleDuplicateLessons"] = [];
  tokenized.forEach((left, index) => {
    for (const right of tokenized.slice(index + 1)) {
      const score = jaccard(left.tokens, right.tokens);
      if (score >= DUPLICATE_THRESHOLD) possibleDuplicateLessons.push({ lessonIds: [left.lessonId, right.lessonId], score: round(score, 2) });
    }
  });
  possibleDuplicateLessons.sort((a, b) => b.score - a.score);

  const topicIds = new Set(lessons.map((lesson) => lesson.topic.topicId));

  return {
    lessons: lessons.length,
    modules: curriculum.modules.length,
    outcomes: curriculum.outcomes.length,
    concepts: curriculum.concepts.length,
    totalMinutes: round(sum(minutes)),
    declaredTotalMinutes: curriculum.runtime.totalMinutes,
    meanLessonMinutes: lessons.length === 0 ? 0 : round(sum(minutes) / lessons.length, 2),
    minLessonMinutes: lessons.length === 0 ? 0 : Math.min(...minutes),
    maxLessonMinutes: lessons.length === 0 ? 0 : Math.max(...minutes),
    lessonsOutOfPolicy: lessons
      .filter((lesson) => lesson.targetMinutes < lessonMinMinutes || lesson.targetMinutes > lessonMaxMinutes)
      .map((lesson) => ({ lessonId: lesson.lessonId, targetMinutes: lesson.targetMinutes })),
    minutesByModule,
    minutesByKind: {
      concept: round(kindMinutes.concept),
      "hands-on": round(kindMinutes["hands-on"]),
      judgement: round(kindMinutes.judgement),
      "wrap-up": round(kindMinutes["wrap-up"]),
    },
    minutesBeforeFirstHandsOn: firstHandsOn < 0 ? null : round(sum(minutes.slice(0, firstHandsOn))),
    outcomeCoverage,
    thinOutcomes: outcomeCoverage.filter((coverage) => coverage.lessonIds.length === 1).map((coverage) => coverage.outcomeId),
    uncoveredOutcomes: outcomeCoverage.filter((coverage) => coverage.lessonIds.length === 0).map((coverage) => coverage.outcomeId),
    conceptsTaughtMoreThanOnce: curriculum.concepts.flatMap((concept) => {
      const teaching = teachers.get(concept.conceptId) ?? [];
      return teaching.length > 1 ? [{ conceptId: concept.conceptId, lessonIds: teaching.map((teacher) => teacher.lessonId) }] : [];
    }),
    conceptsNeverTaught: curriculum.concepts.filter((concept) => !teachers.has(concept.conceptId)).map((concept) => concept.conceptId),
    conceptsAssumedBeforeTaught: assumedBeforeTaught,
    assumedConceptsOutsidePrerequisiteClosure: outsideClosure,
    longestPrerequisiteChain: longestChain(lessons),
    forwardPrerequisites: lessons.flatMap((lesson) =>
      lesson.prerequisites.flatMap((prerequisiteId) => {
        const prerequisite = byId.get(prerequisiteId);
        return prerequisite !== undefined && prerequisite.order >= lesson.order ? [{ lessonId: lesson.lessonId, prerequisiteId }] : [];
      }),
    ),
    cycles: findPrerequisiteCycles(lessons),
    possibleDuplicateLessons,
    danglingHandledIn: lessons.flatMap((lesson) =>
      lesson.boundaries.flatMap((boundary, boundaryIndex) =>
        boundary.handledIn !== undefined && (boundary.handledIn === lesson.lessonId || !byId.has(boundary.handledIn))
          ? [{ lessonId: lesson.lessonId, boundaryIndex, handledIn: boundary.handledIn }]
          : [],
      ),
    ),
    unmetExpectedTopics: (options.expectedTopics ?? [])
      .filter((topic) => !topic.anyOfTopicIds.some((topicId) => topicIds.has(topicId)))
      .map((topic) => ({ id: topic.id, label: topic.label })),
  };
}

function evidenceFindings(curriculum: Curriculum, lessons: readonly Lesson[], bundles: readonly EvidenceBundle[]): Finding[] {
  const items = new Map<string, EvidenceItem[]>();
  for (const bundle of bundles) {
    for (const item of bundle.items) items.set(item.evidenceId, [...(items.get(item.evidenceId) ?? []), item]);
  }
  const missingFrom = (ids: readonly string[]): string[] => [...new Set(ids)].filter((id) => !items.has(id));
  const found: Finding[] = [];

  for (const bundle of bundles) {
    if (bundle.briefId !== curriculum.briefId) {
      found.push(finding("error", "evidence-brief-mismatch", `evidence bundle "${bundle.bundleId}" is for brief "${bundle.briefId}", but this curriculum is for brief "${curriculum.briefId}"`));
    }
  }

  for (const lesson of lessons) {
    (lesson.spec?.evidenceNeeds ?? []).forEach((need, index) => {
      const missing = missingFrom(need.evidenceIds);
      if (missing.length > 0) {
        found.push(
          finding("error", "unknown-evidence", `lesson "${lesson.lessonId}" evidenceNeeds[${index}] (${need.kind}) cites evidence that is not in the bundles: ${quoted(missing)}`, [lesson.lessonId]),
        );
      }
    });
  }

  const { trend } = curriculum;
  const reviewedMissing = missingFrom(trend.reviewedEvidenceIds ?? []);
  if (reviewedMissing.length > 0) {
    found.push(finding("error", "unknown-evidence", `trend.reviewedEvidenceIds cites evidence that is not in the bundles: ${quoted(reviewedMissing)}`));
  }

  for (const revision of trend.revisions) {
    const missing = missingFrom(revision.evidenceIds);
    if (missing.length > 0) {
      found.push(finding("error", "unknown-evidence", `revision "${revision.revisionId}" cites evidence that is not in the bundles: ${quoted(missing)}`, revision.lessonIds));
    }

    const cited = [...new Set(revision.evidenceIds)].flatMap((evidenceId) => items.get(evidenceId) ?? []);
    const limited = [...new Set(cited.filter((item) => item.coverage === "limited-sample").map((item) => item.evidenceId))];
    if (revision.coverage === "full" && limited.length > 0) {
      found.push(
        finding("error", "trend-coverage-overstated", `revision "${revision.revisionId}" is labelled coverage "full" but cites limited-sample evidence: ${quoted(limited)}`, revision.lessonIds),
      );
    }

    // With nothing resolvable, the unknown-evidence error above already explains why the platforms cannot be shown.
    const represented = new Set<string>(cited.map((item) => item.platform));
    const unsupported = revision.platforms.filter((platform) => !represented.has(platform));
    if (cited.length > 0 && unsupported.length > 0) {
      found.push(
        finding(
          "error",
          "trend-platform-not-in-evidence",
          `revision "${revision.revisionId}" lists ${unsupported.join(", ")} but none of its evidence comes from ${unsupported.length === 1 ? "that platform" : "those platforms"}`,
          revision.lessonIds,
        ),
      );
    }
  }
  return found;
}

function findingsFrom(curriculum: Curriculum, measurements: Measurements, options: AnalyzeOptions): Finding[] {
  const lessons = byOrder(curriculum.lessons);
  const { lessonMinMinutes, lessonMaxMinutes } = curriculum.runtime;
  const found: Finding[] = [];
  const error = (code: string, message: string, lessonIds?: readonly string[]): void => void found.push(finding("error", code, message, lessonIds));
  const warning = (code: string, message: string, lessonIds?: readonly string[]): void => void found.push(finding("warning", code, message, lessonIds));

  if (Math.abs(measurements.totalMinutes - measurements.declaredTotalMinutes) > MINUTE_TOLERANCE) {
    error("total-minutes-mismatch", `runtime.totalMinutes is ${measurements.declaredTotalMinutes} but the lessons add up to ${measurements.totalMinutes} minutes`);
  }
  for (const { lessonId, targetMinutes } of measurements.lessonsOutOfPolicy) {
    error("lesson-out-of-policy", `lesson "${lessonId}" targets ${targetMinutes} minutes, outside the ${lessonMinMinutes}-${lessonMaxMinutes} minute runtime policy`, [lessonId]);
  }
  for (const outcomeId of measurements.uncoveredOutcomes) error("uncovered-outcome", `outcome "${outcomeId}" is not covered by any lesson`);
  for (const { conceptId, lessonIds } of measurements.conceptsTaughtMoreThanOnce) {
    error("concept-taught-more-than-once", `concept "${conceptId}" is taught by more than one lesson: ${quoted(lessonIds)}`, lessonIds);
  }
  for (const conceptId of measurements.conceptsNeverTaught) error("concept-never-taught", `concept "${conceptId}" is never taught by any lesson`);
  for (const { lessonId, conceptId, taughtBy } of measurements.conceptsAssumedBeforeTaught) {
    error("concept-assumed-before-taught", `lesson "${lessonId}" assumes concept "${conceptId}" before it is taught (first taught by lesson "${taughtBy}")`, [lessonId, taughtBy]);
  }
  for (const { lessonId, conceptId, taughtBy } of measurements.assumedConceptsOutsidePrerequisiteClosure) {
    error(
      "assumed-concept-outside-prerequisites",
      `lesson "${lessonId}" assumes concept "${conceptId}" taught by lesson "${taughtBy}", which is not among its prerequisites (direct or transitive)`,
      [lessonId, taughtBy],
    );
  }
  for (const { lessonId, prerequisiteId } of measurements.forwardPrerequisites) {
    error(
      "forward-prerequisite",
      lessonId === prerequisiteId
        ? `lesson "${lessonId}" lists itself as a prerequisite`
        : `lesson "${lessonId}" lists "${prerequisiteId}" as a prerequisite, but a prerequisite must come earlier in the sequence`,
      [lessonId, prerequisiteId],
    );
  }
  for (const cycle of measurements.cycles) error("prerequisite-cycle", `prerequisite cycle: ${[...cycle, cycle[0] ?? ""].join(" -> ")}`, cycle);
  for (const { lessonId, boundaryIndex, handledIn } of measurements.danglingHandledIn) {
    error(
      "dangling-handled-in",
      handledIn === lessonId
        ? `lesson "${lessonId}" boundaries[${boundaryIndex}] is handled in the lesson itself`
        : `lesson "${lessonId}" boundaries[${boundaryIndex}] is handled in unknown lesson "${handledIn}"`,
      [lessonId],
    );
  }
  const expected = new Map<string, ExpectedTopic>();
  for (const topic of options.expectedTopics ?? []) expected.set(topic.id, topic);
  for (const { id, label } of measurements.unmetExpectedTopics) {
    const accepted = expected.get(id)?.anyOfTopicIds ?? [];
    error("unmet-expected-topic", `expected topic "${id}" (${label}) is not covered: no lesson has any of the topic ids ${accepted.length === 0 ? "(none listed)" : accepted.join(", ")}`);
  }
  if (options.evidence !== undefined) found.push(...evidenceFindings(curriculum, lessons, options.evidence));

  // Warnings come last, so errors always lead the list.
  for (const coverage of measurements.outcomeCoverage) {
    const [only] = coverage.lessonIds;
    if (coverage.lessonIds.length === 1 && only !== undefined) warning("thin-outcome", `outcome "${coverage.outcomeId}" is covered by only one lesson ("${only}")`, [only]);
  }
  for (const { lessonIds, score } of measurements.possibleDuplicateLessons) {
    warning("possible-duplicate-lessons", `lessons ${lessonIds.map((id) => `"${id}"`).join(" and ")} may cover the same ground (title and topic overlap ${score})`, lessonIds);
  }
  for (const lesson of lessons) {
    const uncollected = (lesson.spec?.evidenceNeeds ?? []).flatMap((need, index) => (need.evidenceIds.length === 0 ? [`evidenceNeeds[${index}] (${need.kind})`] : []));
    if (uncollected.length > 0) warning("evidence-to-collect", `lesson "${lesson.lessonId}" has evidence still to collect for ${uncollected.join(", ")}`, [lesson.lessonId]);
  }
  if (curriculum.trend.status === "pending-inputs") {
    const inputs = curriculum.trend.pendingInputs ?? [];
    warning("trend-pending", `trend revision pending: ${inputs.length === 0 ? "(no inputs listed)" : inputs.join("; ")}`);
  }

  return found;
}

/** Measures a curriculum and reports what a person should look at. Pure and deterministic: the same input always gives the same output. */
export function analyzeCurriculum(curriculum: Curriculum, options: AnalyzeOptions = {}): Analysis {
  const measurements = measure(curriculum, options);
  return { findings: findingsFrom(curriculum, measurements, options), measurements };
}

const sorted = (values: readonly string[]): string => [...values].sort().join("\n");

const heaviest = <T extends { weight: number }>(runs: readonly T[]): T | undefined =>
  runs.reduce<T | undefined>((best, run) => (best === undefined || run.weight > best.weight ? run : best), undefined);

/**
 * The lessons that left their place when `before` became `after` (the same ids in two orders): all but the heaviest run that kept
 * its relative order. Anchored lessons weigh most, so a lesson that cannot move is never blamed for one that did.
 */
function displaced(before: readonly string[], after: readonly string[], anchored: ReadonlySet<string>): string[] {
  const places = new Map(before.map((id, place): [string, number] => [id, place]));
  const runs: { ids: string[]; last: number; weight: number }[] = [];
  for (const id of after) {
    const place = places.get(id) ?? 0;
    const base = heaviest(runs.filter((run) => run.last < place));
    runs.push({ ids: [...(base?.ids ?? []), id], last: place, weight: (base?.weight ?? 0) + (anchored.has(id) ? after.length + 1 : 1) });
  }
  const kept = new Set(heaviest(runs)?.ids);
  return after.filter((id) => !kept.has(id));
}

/**
 * Compares a curriculum with the approved baseline it was revised from; every finding is an error. A document can only declare its
 * own locks and policies, so they are read from the baseline, and each change must be accounted for by a revision recorded since.
 */
export function compareToBaseline(baseline: Curriculum, current: Curriculum): Finding[] {
  const found: Finding[] = [];
  const error = (code: string, message: string, lessonIds: readonly string[] = []): void => void found.push(finding("error", code, message, lessonIds));
  const approved = new Map(baseline.lessons.map((lesson): [string, Lesson] => [lesson.lessonId, lesson]));
  const revised = new Map(current.lessons.map((lesson): [string, Lesson] => [lesson.lessonId, lesson]));

  // A revision the baseline already carries is spent: only one recorded since can account for a change.
  const spent = new Set(baseline.trend.revisions.map((revision) => JSON.stringify(revision)));
  const recorded = (change: TrendChange): Set<string> =>
    new Set(current.trend.revisions.filter((revision) => revision.change === change && !spent.has(JSON.stringify(revision))).flatMap((revision) => revision.lessonIds));
  const retitled = recorded("retitle-for-search");
  const retired = recorded("retire-lesson");
  const reordered = recorded("reorder-lessons");
  const added = recorded("add-lesson");

  const wording = new Map(current.outcomes.map((outcome): [string, string] => [outcome.outcomeId, outcome.statement]));
  for (const { outcomeId, statement } of baseline.outcomes) {
    const now = wording.get(outcomeId);
    if (now === undefined) error("outcome-removed", `outcome "${outcomeId}" was removed; outcomes are fixed once approved`);
    else if (now !== statement) error("outcome-reworded", `outcome "${outcomeId}" was reworded; outcomes are fixed once approved`);
  }
  const approvedOutcomes = new Set(baseline.outcomes.map((outcome) => outcome.outcomeId));
  for (const { outcomeId } of current.outcomes) {
    if (!approvedOutcomes.has(outcomeId)) error("outcome-added", `outcome "${outcomeId}" was added; outcomes are fixed once approved`);
  }

  for (const was of baseline.lessons) {
    const id = was.lessonId;
    const fundamental = was.trendPolicy === "fundamental";
    const locked = was.ownerLocked ?? [];
    const now = revised.get(id);
    if (now === undefined) {
      const why = [
        ...(fundamental ? ["it was fundamental"] : []),
        ...(locked.includes("position") ? ["its position was owner-locked"] : []),
        ...(retired.has(id) ? [] : ["no retire-lesson revision names it"]),
      ];
      if (why.length > 0) error("lesson-removed", `lesson "${id}" cannot be removed: ${why.join("; ")}`, [id]);
      continue;
    }

    if (now.title !== was.title) {
      if (locked.includes("title")) error("locked-title-changed", `lesson "${id}" was retitled, but its title is owner-locked`, [id]);
      else if (fundamental && !retitled.has(id)) error("title-change-unrecorded", `fundamental lesson "${id}" was retitled, but no retitle-for-search revision names it`, [id]);
    }
    if (locked.includes("position") && now.order !== was.order) {
      error("locked-position-changed", `lesson "${id}" moved from order ${was.order} to ${now.order}, but its position is owner-locked`, [id]);
    }
    if (fundamental) {
      const facets: [string, string, string][] = [
        ["topic id", was.topic.topicId, now.topic.topicId],
        ["topic statement", was.topic.statement, now.topic.statement],
        ["outcomeIds", sorted(was.outcomeIds), sorted(now.outcomeIds)],
        ["teaches", sorted(was.teaches), sorted(now.teaches)],
        ["assumes", sorted(was.assumes), sorted(now.assumes)],
        ["prerequisites", sorted(was.prerequisites), sorted(now.prerequisites)],
      ];
      const changed = facets.filter(([, before, after]) => before !== after).map(([facet]) => facet);
      if (changed.length > 0) error("fundamental-lesson-changed", `fundamental lesson "${id}" changed its ${changed.join(", ")}; these are fixed for a fundamental lesson`, [id]);
    }
    const dropped = [
      ...(fundamental && now.trendPolicy !== "fundamental" ? ["its fundamental policy"] : []),
      ...locked.filter((lock) => !(now.ownerLocked ?? []).includes(lock)).map((lock) => `its owner lock on ${lock}`),
    ];
    if (dropped.length > 0) error("protection-dropped", `lesson "${id}" dropped ${dropped.join(" and ")}; protections change only when the approved baseline does`, [id]);
  }

  // Relative order is judged among the lessons both documents have, so lessons added or removed elsewhere never count as a move.
  const survivors = (curriculum: Curriculum): string[] =>
    byOrder(curriculum.lessons).map((lesson) => lesson.lessonId).filter((id) => approved.has(id) && revised.has(id));
  const originalOrder = survivors(baseline);
  const currentOrder = survivors(current);
  const isFundamental = (id: string): boolean => approved.get(id)?.trendPolicy === "fundamental";
  const anchored = new Set(originalOrder.filter((id) => isFundamental(id) || (approved.get(id)?.ownerLocked ?? []).includes("position")));
  const fundamentalOnly = (ids: readonly string[]): string[] => ids.filter(isFundamental);
  for (const id of displaced(fundamentalOnly(originalOrder), fundamentalOnly(currentOrder), new Set())) {
    error("fundamental-order-changed", `fundamental lesson "${id}" moved relative to the other fundamental lessons`, [id]);
  }
  // Anchored lessons are judged by the rules above; any other displaced lesson needs a reorder-lessons revision naming it.
  const unnamed = (ids: readonly string[]): string[] => ids.filter((id) => !reordered.has(id));
  for (const id of displaced(unnamed(originalOrder), unnamed(currentOrder), anchored)) {
    if (!anchored.has(id)) error("lesson-moved-unrecorded", `lesson "${id}" moved relative to the other surviving lessons, but no reorder-lessons revision names it`, [id]);
  }

  for (const lesson of current.lessons) {
    if (approved.has(lesson.lessonId)) continue;
    const why = [
      ...(lesson.trendPolicy === "adaptive" ? [] : ["it is not adaptive"]),
      ...(added.has(lesson.lessonId) ? [] : ["no add-lesson revision names it"]),
    ];
    if (why.length > 0) error("lesson-added", `lesson "${lesson.lessonId}" cannot be added: ${why.join("; ")}`, [lesson.lessonId]);
  }
  return found;
}

const cell = (text: string): string => text.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();

/** One markdown table per module (lesson number, title, minutes, kind), for human documents. */
export function renderStructureTable(curriculum: Curriculum): string {
  const lessons = byOrder(curriculum.lessons);
  return curriculum.modules
    .map((module, index) => {
      const inModule = lessons.filter((lesson) => lesson.moduleId === module.moduleId);
      const minutes = round(sum(inModule.map((lesson) => lesson.targetMinutes)));
      return [
        `### Module ${index + 1}: ${cell(module.title)} (${inModule.length} ${inModule.length === 1 ? "lesson" : "lessons"}, ${minutes} min)`,
        "",
        cell(module.purpose),
        "",
        "| # | Lesson | Minutes | Kind |",
        "| ---: | --- | ---: | --- |",
        ...inModule.map((lesson) => `| ${lesson.order} | ${cell(lesson.title)} | ${round(lesson.targetMinutes, 2)} | ${lesson.kind} |`),
      ].join("\n");
    })
    .join("\n\n");
}
