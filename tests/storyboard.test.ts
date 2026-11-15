import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { LessonPackage } from "../src/contracts/lesson.js";
import { parseContract } from "../src/contracts/registry.js";
import { SegmentClassesSchema, type SegmentClasses } from "../src/lesson/lesson.js";
import { GRAPHIC_ROLES, beatSeconds, buildEditInput, buildTtsBeats, checkScenePlan, parseScenePlan, plannedCaptionWords, renderStoryboard, type ScenePlanIssue } from "../src/lesson/storyboard.js";

const lessonDir = fileURLToPath(new URL("../courses/applied-ai-for-business/lessons/01-ai-ml-genai-in-plain-language/", import.meta.url));
const readJson = (name: string): unknown => JSON.parse(readFileSync(path.join(lessonDir, name), "utf8"));

const pkg = parseContract("lesson-package", readJson("lesson-package.json"));
const classes = SegmentClassesSchema.parse(readJson("segment-classes.json"));
const plan = parseScenePlan(readJson("scene-plan.json"));
const errorCodes = (issues: readonly ScenePlanIssue[]): string[] => issues.filter((issue) => issue.severity === "error").map((issue) => issue.code);

describe("the Lesson 1 scene plan", () => {
  it("passes the plan check, covers every segment once in script order and stays within the beat limits", () => {
    const issues = checkScenePlan(pkg, plan, classes);
    assert.deepEqual(errorCodes(issues), []);
    // The only warnings are single segments longer than a graphic scene may be: regrouping cannot shorten them.
    assert.deepEqual(issues.filter((issue) => issue.code !== "beat-long"), []);
    assert.deepEqual(plan.beats.flatMap((beat) => beat.segmentIds), pkg.script.segments.map((segment) => segment.segmentId));
    assert.ok(plan.beats.length >= 36 && plan.beats.length <= 46, `${plan.beats.length} beats`);
    for (const beat of plan.beats) {
      if (GRAPHIC_ROLES.includes(beat.role) && beat.role !== "rings" && beat.segmentIds.length > 1) assert.ok(beatSeconds(pkg, beat) <= 12, `${beat.beatId} is ${beatSeconds(pkg, beat)} s`);
    }
  });

  it("marks every scene of the Priya example as sample data and holds the two silences", () => {
    for (const beat of plan.beats.filter((candidate) => candidate.segmentIds.some((id) => id.startsWith("s03-")))) assert.match(JSON.stringify(beat), /Sample data/, beat.beatId);
    const holds = plan.beats.filter((beat) => beat.holdMs !== undefined).map((beat) => [beat.segmentIds[beat.segmentIds.length - 1], beat.holdMs]);
    assert.deepEqual(holds, [["s05-recall-a", 6000], ["s09-recap-g", 3000]]);
  });

  it("builds the kit's edit-input.v2 and the TTS beats from the plan", () => {
    const input = buildEditInput(pkg, plan, { inputId: "lesson-01", narrationPath: "narration.wav", wordsPath: "words.json", origin: "illustrative-sample" }) as {
      schema: string;
      title: string;
      presenter: unknown;
      beats: Array<Record<string, unknown>>;
    };
    assert.equal(input.schema, "edit-input.v2");
    assert.equal(input.title, pkg.title);
    assert.deepEqual(input.presenter, { mode: "placeholder" });
    assert.equal(input.beats.length, plan.beats.length);
    assert.deepEqual(input.beats[0], { beatId: "b01-hook", role: "hook", lowerThird: { title: "Lesson 1", subtitle: "AI in plain language" } });
    const allowed = new Set(["beatId", "role", "headline", "subtitle", "lines", "cards", "rings", "holdMs", "bubble", "lowerThird"]);
    for (const beat of input.beats) for (const key of Object.keys(beat)) assert.ok(allowed.has(key), key);

    const beats = buildTtsBeats(pkg, plan);
    assert.deepEqual(beats.map((beat) => beat.beatId), plan.beats.map((beat) => beat.beatId));
    assert.equal(beats.map((beat) => beat.text).join(" "), pkg.script.segments.map((segment) => segment.narration).join(" "));
    assert.deepEqual(beats.filter((beat) => beat.holdMs !== undefined).map((beat) => [beat.beatId, beat.holdMs]), [["b24-recall-q", 6000], ["b43-recap-question", 3000]]);
    assert.ok(beats.find((beat) => beat.beatId === "b18-rings-ai")?.text.startsWith("Priya draws rings, each inside the next. The widest ring is AI. AI is a computer system"));
  });

  it("renders the storyboard that is committed, and plans word timings with the silent holds in them", () => {
    const markdown = renderStoryboard(pkg, plan);
    assert.equal(markdown, renderStoryboard(pkg, plan));
    plan.beats.forEach((beat, index) => assert.ok(markdown.includes(`### ${index + 1}. ${beat.beatId} `), beat.beatId));
    assert.match(markdown, /Sample data: approval rule/);
    if (existsSync(path.join(lessonDir, "storyboard.md"))) assert.equal(readFileSync(path.join(lessonDir, "storyboard.md"), "utf8").replace(/\r\n/g, "\n"), markdown);

    const words = plannedCaptionWords(pkg, plan, classes);
    assert.equal(words.schema, "caption-words.v1");
    assert.deepEqual(words.beats.map((beat) => beat.beatId), plan.beats.map((beat) => beat.beatId));
    assert.ok(words.words.every((word, index) => word.endMs >= word.startMs && word.endMs <= words.durationMs && (index === 0 || word.startMs >= (words.words[index - 1]?.endMs ?? 0))));
    const recall = words.beats.findIndex((beat) => beat.beatId === "b24-recall-q");
    assert.ok((words.beats[recall + 1]?.startMs ?? 0) - (words.beats[recall]?.endMs ?? 0) >= 6500, "the six second hold is a gap before the answer");
    // 428.5 s of narration (holds included) plus the half-second pause between 46 beats.
    assert.ok(Math.abs(words.durationMs / 1000 - (428.5 + 0.5 * 45)) < 2, `${words.durationMs} ms`);
  });

  it("matches the committed scene timeline when there is one", { skip: !existsSync(path.join(lessonDir, "scene-timeline.json")) && "run npm run lesson:timeline" }, () => {
    const timeline = parseContract("scene-timeline", readJson("scene-timeline.json"));
    assert.equal(timeline.lessonId, pkg.lessonId);
    assert.match(timeline.timelineId, /^lesson-01-(planned|measured-[0-9a-f]{8})$/);
    assert.deepEqual([timeline.width, timeline.height, timeline.fps], [1920, 1080, 30]);
    for (const beat of plan.beats) assert.ok(timeline.scenes.some((scene) => scene.sceneId.includes(beat.beatId)), `no scene for ${beat.beatId}`);
    const diagrams = timeline.scenes.flatMap((scene) => scene.layers).filter((layer) => layer.source.type === "component" && layer.source.componentId === "nested-rings");
    assert.equal(diagrams.length, plan.beats.filter((beat) => beat.role === "rings").length);
  });
});

type Json = Record<string, unknown>;

interface Fixture {
  pkg: LessonPackage;
  plan: Json;
  classes: SegmentClasses;
}

const INTENT = (job: string, extra = ""): string => `Show: a plain scene${extra} | Job: ${job} | Spoken: the narration in short`;
const ringsOf = (steps: Json[]): Json => ({
  rings: [
    { id: "wide", label: "Wide" },
    { id: "small", label: "Small" },
  ],
  steps,
});

/** Four segments (an invented example, a recall question with a six second hold, two diagram scenes) and a plan that satisfies every rule. */
function fixture(): Fixture {
  const segments: Json[] = [
    { segmentId: "s01-a", narration: "Meet Priya at her desk today.", onScreenText: "Meet Priya\nSample data", visualIntent: INTENT("label"), targetSeconds: 5 },
    { segmentId: "s02-a", narration: "Wait and think about this question now.", onScreenText: "Why is it so?", visualIntent: INTENT("highlight", "; hold 6 s"), targetSeconds: 10 },
    { segmentId: "s03-a", narration: "The first ring is wide and the next ring is smaller.", onScreenText: "Wide\nSmall\nOne note", visualIntent: INTENT("show"), targetSeconds: 6 },
    { segmentId: "s03-b", narration: "Then the small ring lights up as well.", onScreenText: "Lit", visualIntent: INTENT("show"), targetSeconds: 5 },
  ];
  return {
    pkg: { lessonId: "demo", script: { segments } } as unknown as LessonPackage,
    classes: { schemaVersion: "segment-classes.v1", classes: { "s01-a": "invented-example", "s02-a": "question", "s03-a": "claim", "s03-b": "claim" }, holdSeconds: { "s02-a": 6 } },
    plan: {
      schemaVersion: "scene-plan.v1",
      lessonId: "demo",
      beats: [
        { beatId: "b1", segmentIds: ["s01-a"], role: "section-title", headline: "Meet **Priya**", subtitle: "Sample data" },
        { beatId: "b2", segmentIds: ["s02-a"], role: "section-title", headline: "Why is it so?", holdMs: 6000 },
        { beatId: "b3", segmentIds: ["s03-a"], role: "rings", rings: ringsOf([{ focus: "wide" }, { cue: "next", focus: "small", note: "One note" }]) },
        { beatId: "b4", segmentIds: ["s03-b"], role: "rings", rings: ringsOf([{ focus: "small", note: "Lit" }]) },
      ],
    },
  };
}

function check(mutate: (draft: Fixture) => void): string[] {
  const draft = fixture();
  mutate(draft);
  return errorCodes(checkScenePlan(draft.pkg, parseScenePlan(draft.plan), draft.classes));
}

const segmentOf = (draft: Fixture, id: string): Json => {
  const segment = (draft.pkg.script.segments as unknown as Json[]).find((candidate) => candidate["segmentId"] === id);
  assert.ok(segment);
  return segment;
};
const beatOf = (draft: Fixture, id: string): Json => {
  const beat = (draft.plan["beats"] as Json[]).find((candidate) => candidate["beatId"] === id);
  assert.ok(beat);
  return beat;
};

describe("scene plan check", () => {
  it("accepts a plan that meets every rule", () => {
    assert.deepEqual(check(() => undefined), []);
  });

  it("requires every segment in exactly one beat, in script order and without gaps", () => {
    assert.ok(check((draft) => void (draft.plan["beats"] as Json[]).pop()).includes("segment-missing"));
    assert.ok(check((draft) => void (draft.plan["beats"] as Json[]).reverse()).includes("segment-order"));
    assert.ok(check((draft) => void (beatOf(draft, "b3")["segmentIds"] as string[]).unshift("s01-a")).includes("segment-duplicate"));
    assert.ok(check((draft) => void (beatOf(draft, "b3")["segmentIds"] as string[]).push("s09-z")).includes("segment-unknown"));
  });

  it("enforces the on-screen text limits (6.3)", () => {
    const text = (value: string) => (draft: Fixture): void => void (segmentOf(draft, "s03-a")["onScreenText"] = value);
    assert.ok(check(text("Wide\nSmall\nOne note\nA fourth line")).includes("text-limit"));
    assert.ok(check(text("Wide\nSmall\nOne note and then many more words go here for the limit now")).includes("text-limit"));
    assert.ok(check(text("Wide\nSmall\nSee claim c-04")).includes("text-id"));
    assert.ok(
      check((draft) => {
        segmentOf(draft, "s02-a")["narration"] = "This whole sentence is read aloud and then shown again word for word.";
        segmentOf(draft, "s02-a")["onScreenText"] = "This whole sentence is read aloud and then shown again word for word";
      }).includes("text-narration"),
    );
  });

  it("enforces the visual intent format (6.4) and the written silent holds", () => {
    const intent = (value: string | undefined, id = "s01-a") => (draft: Fixture): void => void (segmentOf(draft, id)["visualIntent"] = value);
    assert.ok(check(intent(undefined)).includes("intent-missing"));
    assert.ok(check(intent("A plain title")).includes("intent-format"));
    assert.ok(check(intent(INTENT("label", `. ${"x".repeat(300)}`))).includes("intent-length"));
    assert.ok(check(intent(INTENT("label", " rendered with Remotion"))).includes("intent-tools"));
    assert.ok(check(intent(INTENT("label", " and a company logo"))).includes("intent-real"));
    assert.ok(check(intent(INTENT("label", " from ev-oecd-ai-2024"))).includes("intent-id"));
    assert.ok(check(intent(INTENT("highlight"), "s02-a")).includes("intent-hold"));
    assert.ok(check(intent(INTENT("label", "; hold 6 s"))).includes("intent-hold"));
  });

  it("takes every word on screen from the segments' onScreenText, and marks invented examples as sample data", () => {
    assert.ok(check((draft) => void (beatOf(draft, "b2")["headline"] = "A line nobody listed")).includes("text-source"));
    assert.ok(check((draft) => void (beatOf(draft, "b1")["headline"] = "Meet c-01")).includes("screen-id"));
    assert.ok(check((draft) => void (beatOf(draft, "b1")["subtitle"] = undefined)).includes("sample-data"));
    assert.ok(check((draft) => void (segmentOf(draft, "s01-a")["onScreenText"] = "Meet Priya\nSample data\nA promise the scene breaks")).includes("text-unused"));
    assert.ok(check((draft) => void (segmentOf(draft, "s01-a")["targetSeconds"] = 3.5)).includes("text-duration"));
  });

  it("keeps silent holds equal to segment-classes.json", () => {
    assert.ok(check((draft) => void (beatOf(draft, "b2")["holdMs"] = 5000)).includes("hold-mismatch"));
    assert.ok(check((draft) => void delete beatOf(draft, "b2")["holdMs"]).includes("hold-mismatch"));
    assert.ok(check((draft) => void (beatOf(draft, "b1")["holdMs"] = 2000)).includes("hold-unknown"));
    // The hold segment sits first in a beat of two, so the silence would land in the middle of the beat.
    assert.ok(check((draft) => void (draft.plan["beats"] as Json[]).splice(1, 2, { beatId: "b2", segmentIds: ["s02-a", "s03-a"], role: "section-title", headline: "Why is it so?", holdMs: 6000 })).includes("hold-position"));
  });

  it("checks that a diagram's cues are spoken and that consecutive diagrams keep one definition", () => {
    assert.ok(check((draft) => void ((beatOf(draft, "b3")["rings"] as { steps: Json[] }).steps[1]!["cue"] = "nowhere")).includes("rings-cue"));
    assert.ok(check((draft) => void (beatOf(draft, "b4")["rings"] = { ...ringsOf([{ focus: "small", note: "Lit" }]), rings: [{ id: "wide", label: "Wide" }, { id: "small", label: "Lit" }] })).includes("rings-definition"));
  });

  it("rejects a plan the kit would reject", () => {
    const rejects = (mutate: (draft: Fixture) => void): void => {
      const draft = fixture();
      mutate(draft);
      assert.throws(() => parseScenePlan(draft.plan), /invalid scene-plan\.v1/);
    };
    rejects((draft) => void delete beatOf(draft, "b1")["headline"]);
    rejects((draft) => void (beatOf(draft, "b1")["lines"] = ["A section title takes no lines"]));
    rejects((draft) => void (beatOf(draft, "b2")["lowerThird"] = { title: "Late" }));
    rejects((draft) => void ((beatOf(draft, "b3")["rings"] as { steps: Json[] }).steps[0]!["show"] = ["nobody"]));
    rejects((draft) => void (beatOf(draft, "b1")["beatId"] = "b2"));
  });
});
