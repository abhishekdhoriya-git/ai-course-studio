import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { LessonPackage } from "../src/contracts/lesson.js";
import { parseContract } from "../src/contracts/registry.js";
import { SegmentClassesSchema, type SegmentClasses } from "../src/lesson/lesson.js";
import { checkOnScreenText } from "../src/lesson/render-checks.js";
import { GRAPHIC_ROLES, beatSeconds, buildEditInput, buildTtsBeats, checkScenePlan, parseScenePlan, plannedCaptionWords, renderStoryboard, type SceneTone, type ScenePlanIssue } from "../src/lesson/storyboard.js";

const lessonDir = fileURLToPath(new URL("../courses/applied-ai-for-business/lessons/01-ai-ml-genai-in-plain-language/", import.meta.url));
const readJson = (name: string): unknown => JSON.parse(readFileSync(path.join(lessonDir, name), "utf8"));

const pkg = parseContract("lesson-package", readJson("lesson-package.json"));
const classes = SegmentClassesSchema.parse(readJson("segment-classes.json"));
const plan = parseScenePlan(readJson("scene-plan.json"));
const errorCodes = (issues: readonly ScenePlanIssue[]): string[] => issues.filter((issue) => issue.severity === "error").map((issue) => issue.code);
const graphicBeats = plan.beats.filter((beat) => GRAPHIC_ROLES.includes(beat.role));

describe("the Lesson 1 scene plan", () => {
  it("passes the plan check, covers every segment once in script order and stays within the beat limits", () => {
    const issues = checkScenePlan(pkg, plan, classes);
    assert.deepEqual(errorCodes(issues), []);
    // The only warnings are single segments longer than a graphic scene may be: regrouping cannot shorten them.
    assert.deepEqual(issues.filter((issue) => issue.code !== "beat-long"), []);
    assert.deepEqual(plan.beats.flatMap((beat) => beat.segmentIds), pkg.script.segments.map((segment) => segment.segmentId));
    assert.ok(plan.beats.length >= 40 && plan.beats.length <= 52, `${plan.beats.length} beats`);
    for (const beat of plan.beats) {
      if (GRAPHIC_ROLES.includes(beat.role) && beat.role !== "rings" && beat.segmentIds.length > 1) assert.ok(beatSeconds(pkg, beat) <= 12, `${beat.beatId} is ${beatSeconds(pkg, beat)} s`);
    }
  });

  it("marks every scene of the Priya example as sample data and holds the two silences", () => {
    for (const beat of plan.beats.filter((candidate) => candidate.segmentIds.some((id) => id.startsWith("s03-")))) assert.match(JSON.stringify(beat), /Sample data/, beat.beatId);
    const holds = plan.beats.filter((beat) => beat.holdMs !== undefined).map((beat) => [beat.segmentIds[beat.segmentIds.length - 1], beat.holdMs]);
    assert.deepEqual(holds, [["s05-recall-a", 6000], ["s09-recap-g", 3000]]);
  });

  it("gives every graphic scene a section label and a tone, chosen as a rhythm by part", () => {
    for (const beat of graphicBeats) {
      assert.ok(beat.kicker !== undefined && beat.kicker.length <= 32, `${beat.beatId} needs a kicker of 32 characters or fewer`);
      assert.ok(beat.tone !== undefined, `${beat.beatId} needs a tone`);
    }
    for (const beat of plan.beats.filter((candidate) => !GRAPHIC_ROLES.includes(candidate.role))) assert.deepEqual([beat.tone, beat.kicker], [undefined, undefined], beat.beatId);
    assert.ok(new Set(graphicBeats.map((beat) => beat.tone)).size >= 4, "at least four distinct tones");

    // Dark is kept for the three questions (the opening one takes two scenes) and light carries the rings explanation.
    assert.deepEqual(plan.beats.filter((beat) => beat.tone === "dark").map((beat) => beat.beatId), ["b02-tools", "b03-question", "b24-recall-q", "b46-recap-question"]);
    const explanation = plan.beats.filter((beat) => beat.segmentIds.every((id) => id.startsWith("s04-")));
    assert.equal(explanation.length, 6);
    for (const beat of explanation) assert.equal(beat.tone, "light", beat.beatId);

    // Apart from the dark emphasis scenes, the tone changes at most once in 25 s.
    let clock = 0;
    let tone: SceneTone | undefined;
    let lastChange: number | undefined;
    for (const beat of plan.beats) {
      const start = clock;
      clock += beatSeconds(pkg, beat);
      if (beat.tone === undefined) continue;
      if (tone !== undefined && beat.tone !== tone && beat.tone !== "dark" && tone !== "dark") {
        if (lastChange !== undefined) assert.ok(start - lastChange >= 25, `${beat.beatId} changes the tone only ${(start - (lastChange ?? 0)).toFixed(1)} s after the last change`);
        lastChange = start;
      }
      tone = beat.tone;
    }
  });

  it("keeps the rings for the explanation and the vendor scene, each with a heading of its own", () => {
    const rings = plan.beats.filter((beat) => beat.role === "rings");
    assert.deepEqual(rings.map((beat) => beat.beatId), ["b18-rings-ai", "b19-rings-tools", "b20-rings-ml", "b21-rings-model", "b22-rings-genai", "b23-rings-rules", "b31-outside-vendor"]);
    const headings = rings.map((beat) => (beat.rings?.heading ?? "").replace(/\*\*/g, ""));
    assert.equal(new Set(headings.map((heading) => heading.toLowerCase())).size, rings.length, "no two diagram scenes share a heading");
    for (const heading of headings) assert.ok(heading !== "" && heading.split(/\s+/).length <= 8, `"${heading}" is a heading of 1 to 8 words`);
  });

  it("gives every cards scene a heading and two to four cards, and no scene is a lone headline", () => {
    for (const beat of plan.beats.filter((candidate) => candidate.role === "list" || candidate.role === "recap")) {
      assert.ok(beat.headline !== undefined, `${beat.beatId} has no heading`);
      assert.ok((beat.cards?.length ?? 0) >= 2 && (beat.cards?.length ?? 0) <= 4, `${beat.beatId} has ${beat.cards?.length ?? 0} cards`);
    }
    for (const beat of graphicBeats.filter((candidate) => candidate.role !== "rings")) {
      assert.ok(beat.subtitle !== undefined || beat.lines !== undefined || beat.cards !== undefined || beat.diagram !== undefined, `${beat.beatId} shows nothing but a headline`);
    }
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
    const allowed = new Set(["beatId", "role", "tone", "kicker", "headline", "subtitle", "lines", "cards", "rings", "diagram", "holdMs", "bubble", "lowerThird"]);
    for (const beat of input.beats) for (const key of Object.keys(beat)) assert.ok(allowed.has(key), key);
    input.beats.forEach((built, index) => {
      const source = plan.beats[index];
      assert.equal(built["tone"], source?.tone, source?.beatId);
      assert.equal(built["kicker"], source?.kicker, source?.beatId);
    });
    assert.equal(input.beats.filter((beat) => beat["tone"] !== undefined && beat["kicker"] !== undefined).length, graphicBeats.length);

    const beats = buildTtsBeats(pkg, plan);
    assert.deepEqual(beats.map((beat) => beat.beatId), plan.beats.map((beat) => beat.beatId));
    assert.equal(beats.map((beat) => beat.text).join(" "), pkg.script.segments.map((segment) => segment.narration).join(" "));
    assert.deepEqual(beats.filter((beat) => beat.holdMs !== undefined).map((beat) => [beat.beatId, beat.holdMs]), [["b24-recall-q", 6000], ["b46-recap-question", 3000]]);
    assert.ok(beats.find((beat) => beat.beatId === "b18-rings-ai")?.text.startsWith("Priya draws rings, each inside the next. The widest ring is AI. AI is a computer system"));
  });

  it("renders the storyboard that is committed, and plans word timings with the silent holds in them", () => {
    const markdown = renderStoryboard(pkg, plan);
    assert.equal(markdown, renderStoryboard(pkg, plan));
    plan.beats.forEach((beat, index) => assert.ok(markdown.includes(`### ${index + 1}. ${beat.beatId} `), beat.beatId));
    assert.match(markdown, /Section label: "Sample data: made-up example"/);
    assert.match(markdown, /Background tone: dark \(deep navy\)\./);
    if (existsSync(path.join(lessonDir, "storyboard.md"))) assert.equal(readFileSync(path.join(lessonDir, "storyboard.md"), "utf8").replace(/\r\n/g, "\n"), markdown);

    const words = plannedCaptionWords(pkg, plan, classes);
    assert.equal(words.schema, "caption-words.v1");
    assert.deepEqual(words.beats.map((beat) => beat.beatId), plan.beats.map((beat) => beat.beatId));
    assert.ok(words.words.every((word, index) => word.endMs >= word.startMs && word.endMs <= words.durationMs && (index === 0 || word.startMs >= (words.words[index - 1]?.endMs ?? 0))));
    const recall = words.beats.findIndex((beat) => beat.beatId === "b24-recall-q");
    assert.ok((words.beats[recall + 1]?.startMs ?? 0) - (words.beats[recall]?.endMs ?? 0) >= 6500, "the six second hold is a gap before the answer");
    // 428.5 s of narration (holds included) plus the half-second pause between beats.
    assert.ok(Math.abs(words.durationMs / 1000 - (428.5 + 0.5 * (plan.beats.length - 1))) < 2, `${words.durationMs} ms`);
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

  it("shows a section label on the timeline like any other word on screen", () => {
    const timeline = { fps: 30, scenes: [{ sceneId: "s1", durationInFrames: 150, layers: [{ layerId: "l1", source: { type: "component", componentId: "title-kinetic", props: { headline: "Meet Priya", kicker: "A label nobody listed", tone: "dark" } } }] }] };
    const unlisted = checkOnScreenText({ timeline, allowedLines: ["Meet Priya"] });
    assert.equal(unlisted.passed, false);
    assert.match(unlisted.detail, /A label nobody listed/);
    assert.equal(checkOnScreenText({ timeline, allowedLines: ["Meet Priya", "A label nobody listed"] }).passed, true);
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

  it("takes a section label from the onScreenText of any segment, and lets it carry the sample-data mark", () => {
    assert.ok(check((draft) => void (beatOf(draft, "b2")["kicker"] = "A label nobody listed")).includes("text-source"));
    assert.ok(check((draft) => void (beatOf(draft, "b2")["kicker"] = "Meet c-01")).includes("screen-id"));
    assert.deepEqual(check((draft) => void (beatOf(draft, "b2")["kicker"] = "Wide")), []);
    assert.deepEqual(
      check((draft) => {
        delete beatOf(draft, "b1")["subtitle"];
        beatOf(draft, "b1")["kicker"] = "Sample data";
      }),
      [],
    );
    // A label that is listed on a segment must still be shown by that segment's own scene.
    assert.ok(check((draft) => void (segmentOf(draft, "s02-a")["onScreenText"] = "Why is it so?\nA label for later")).includes("text-unused"));
  });

  it("keeps silent holds equal to segment-classes.json", () => {
    assert.ok(check((draft) => void (beatOf(draft, "b2")["holdMs"] = 5000)).includes("hold-mismatch"));
    assert.ok(check((draft) => void delete beatOf(draft, "b2")["holdMs"]).includes("hold-mismatch"));
    assert.ok(check((draft) => void (beatOf(draft, "b1")["holdMs"] = 2000)).includes("hold-unknown"));
    // The hold segment sits first in a beat of two, so the silence would land in the middle of the beat.
    assert.ok(check((draft) => void (draft.plan["beats"] as Json[]).splice(1, 2, { beatId: "b2", segmentIds: ["s02-a", "s03-a"], role: "section-title", headline: "Why is it so?", holdMs: 6000 })).includes("hold-position"));
  });

  it("checks that a diagram's cues are spoken and that consecutive diagrams keep their rings and markers, whatever the heading", () => {
    assert.ok(check((draft) => void ((beatOf(draft, "b3")["rings"] as { steps: Json[] }).steps[1]!["cue"] = "nowhere")).includes("rings-cue"));
    assert.ok(check((draft) => void (beatOf(draft, "b4")["rings"] = { ...ringsOf([{ focus: "small", note: "Lit" }]), rings: [{ id: "wide", label: "Wide" }, { id: "small", label: "Lit" }] })).includes("rings-definition"));
    assert.deepEqual(check((draft) => void (beatOf(draft, "b4")["rings"] = { ...ringsOf([{ focus: "small", note: "Lit" }]), heading: "Wide" })), []);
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
    rejects((draft) => void (beatOf(draft, "b2")["tone"] = "purple"));
    rejects((draft) => void (beatOf(draft, "b2")["kicker"] = "x".repeat(33)));
    rejects((draft) => void ((draft.plan["beats"] as Json[])[0] = { beatId: "b1", segmentIds: ["s01-a"], role: "explain", kicker: "Hello" }));
    rejects((draft) => void ((draft.plan["beats"] as Json[])[0] = { beatId: "b1", segmentIds: ["s01-a"], role: "hook", tone: "dark" }));
  });

  it("passes the tone and the section label to the kit on graphic scenes only", () => {
    const draft = fixture();
    beatOf(draft, "b1")["tone"] = "dark";
    beatOf(draft, "b1")["kicker"] = "Sample data";
    const built = buildEditInput(draft.pkg, parseScenePlan(draft.plan), { inputId: "demo", narrationPath: "n.wav", wordsPath: "w.json", origin: "fixture" }) as { beats: Array<Record<string, unknown>> };
    assert.equal(built.beats[0]?.["tone"], "dark");
    assert.equal(built.beats[0]?.["kicker"], "Sample data");
    assert.ok(!("tone" in (built.beats[1] ?? {})) && !("kicker" in (built.beats[1] ?? {})));
  });
});
