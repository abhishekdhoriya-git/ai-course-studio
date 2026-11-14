import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CONTRACTS,
  combineOrigins,
  contractNames,
  exportJsonSchemas,
  parseContract,
  safeParseContract,
  summarizeCoverage,
  timelineDurationInFrames,
  type ContractName,
} from "../src/contracts/index.js";
import { ContractValidationError } from "../src/core/errors.js";
import { assessBrief, assessBriefText } from "../src/intake/assess.js";
import { SHA_A, ownerProvidedTestBrief, sampleBrief } from "./helpers.js";

const at = "2026-01-01T00:00:00Z";

function issues(name: ContractName, input: unknown) {
  const result = safeParseContract(name, input);
  assert.equal(result.ok, false, `expected ${name} to be rejected`);
  return result.ok ? [] : result.issues;
}

const messagesAt = (found: ReturnType<typeof issues>, path: string): string[] => found.filter((issue) => issue.path === path).map((issue) => issue.message);

const evidenceBundle = (edit?: (bundle: any) => void) => {
  const bundle = {
    schemaVersion: "evidence-bundle.v1",
    bundleId: "bundle-1",
    briefId: "brief-1",
    createdAt: at,
    items: [{ evidenceId: "e1", platform: "youtube", acquisition: "official-api", coverage: "full", title: "T", capturedAt: at, summary: "S" }],
  };
  edit?.(bundle);
  return bundle;
};

const lessonPackage = (edit?: (lesson: any) => void) => {
  const lesson = {
    schemaVersion: "lesson-package.v1",
    lessonId: "lesson-1",
    briefId: "brief-1",
    order: 1,
    title: "T",
    objective: "O",
    targetRuntimeSeconds: 600,
    research: { summary: "S", evidenceIds: ["e1"], claims: [{ claimId: "c1", text: "claim", evidenceIds: ["e1"], confidence: "high" }] },
    script: { segments: [{ segmentId: "s1", narration: "n", targetSeconds: 30, claimIds: ["c1"] }] },
    transcript: { language: "en", segments: [{ segmentId: "s1", startSeconds: 0, endSeconds: 30, text: "n" }] },
    supportingMaterials: [],
  };
  edit?.(lesson);
  return lesson;
};

const presenterProfile = (edit?: (profile: any) => void) => {
  const profile = {
    schemaVersion: "presenter-profile.v1",
    presenterId: "offline-test-presenter",
    displayName: "Offline test presenter",
    identityVerification: { state: "verified", verifiedAt: at, providerReference: "provider-ref-1" },
    appearance: { provider: "heygen", state: "ready", providerAvatarId: "avatar-1" },
    voice: { provider: "elevenlabs", state: "ready", providerVoiceId: "voice-1" },
  };
  edit?.(profile);
  return profile;
};

const styleSpec = (edit?: (style: any) => void) => {
  const style = {
    schemaVersion: "style-spec.v1",
    styleId: "style-1",
    name: "Offline test style",
    derivedFrom: [{ referenceId: "ref-1", contentArtifactId: SHA_A, durationSeconds: 120 }],
    originality: "parameters-only",
    pacing: { averageShotSeconds: 4.5, cutsPerMinute: 13 },
    transitions: [
      { type: "cut", share: 0.7, durationFrames: 0 },
      { type: "crossfade", share: 0.3, durationFrames: 12 },
    ],
    typography: { headingFont: "Inter", bodyFont: "Inter", captionStyle: "word-highlight" },
    color: { palette: ["#111111", "#eeeeee"], background: "#111111", accent: "#ffcc00" },
    music: { present: false },
    layout: { presenterPlacement: "right", safeMarginPct: 5, lowerThirds: true },
  };
  edit?.(style);
  return style;
};

const sceneTimeline = (edit?: (timeline: any) => void) => {
  const timeline = {
    schemaVersion: "scene-timeline.v1",
    timelineId: "timeline-1",
    lessonId: "lesson-1",
    format: "long-form",
    fps: 30,
    width: 1920,
    height: 1080,
    scenes: [
      {
        sceneId: "scene-1",
        durationInFrames: 300,
        layers: [
          { layerId: "presenter", kind: "presenter", source: { type: "artifact", artifactId: SHA_A }, startFrame: 0, durationInFrames: 300 },
          {
            layerId: "chart",
            kind: "chart",
            source: { type: "component", componentId: "bar-chart", props: { values: [1, 2, 3], nested: { a: null } } },
            startFrame: 30,
            durationInFrames: 120,
          },
        ],
      },
    ],
  };
  edit?.(timeline);
  return timeline;
};

describe("course brief", () => {
  it("accepts the illustrative sample", () => {
    assert.equal(safeParseContract("course-brief", sampleBrief()).ok, true);
  });

  it("separates values the owner has not supplied from values that are wrong", () => {
    const found = issues(
      "course-brief",
      sampleBrief((brief) => {
        delete brief.niche;
        brief.language = "not a tag";
      }),
    );
    assert.deepEqual(found.filter((issue) => issue.kind === "missing").map((issue) => issue.path), ["niche"]);
    assert.deepEqual(found.filter((issue) => issue.kind === "invalid").map((issue) => issue.path), ["language"]);
  });

  it("rejects unknown keys, other schema versions and non-long-form formats", () => {
    const found = issues(
      "course-brief",
      sampleBrief((brief) => {
        brief.surprise = true;
        brief.schemaVersion = "course-brief.v2";
        brief.format = "short-form";
      }),
    );
    assert.match(messagesAt(found, "(document)").join(), /unrecognized key: surprise/);
    assert.match(messagesAt(found, "schemaVersion").join(), /unsupported schemaVersion.*course-brief\.v1/);
    assert.equal(messagesAt(found, "format").length, 1);
  });

  it("rejects inverted runtime and lesson-count ranges", () => {
    const found = issues(
      "course-brief",
      sampleBrief((brief) => {
        brief.lessonRuntime = { minMinutes: 20, maxMinutes: 10 };
        brief.lessonCount = { min: 9, max: 3 };
      }),
    );
    assert.match(messagesAt(found, "lessonRuntime.minMinutes").join(), /must not exceed/);
    assert.match(messagesAt(found, "lessonCount.min").join(), /must not exceed/);
  });

  it("rejects duplicate platforms, samples for unlisted platforms and non-http sample links", () => {
    const found = issues(
      "course-brief",
      sampleBrief((brief) => {
        brief.trendResearch = {
          platforms: ["youtube", "youtube"],
          ownerSamples: [
            { platform: "instagram", url: "https://example.com/p/1" },
            { platform: "youtube", url: "javascript:alert(1)" },
          ],
        };
      }),
    );
    assert.match(messagesAt(found, "trendResearch.platforms[1]").join(), /duplicate platform/);
    assert.match(messagesAt(found, "trendResearch.ownerSamples[0].platform").join(), /not listed/);
    assert.equal(messagesAt(found, "trendResearch.ownerSamples[1].url").length, 1);
  });

  it("parseContract throws a typed error carrying the issues", () => {
    assert.throws(
      () => parseContract("course-brief", {}),
      (error: unknown) => error instanceof ContractValidationError && error.issues.length > 5 && error.issues.every((issue) => issue.kind === "missing"),
    );
  });

  it("rejects links that carry a credential, so one can never be stored or printed", () => {
    const withSampleUrl = (url: string) =>
      sampleBrief((brief) => {
        brief.trendResearch = { platforms: ["instagram"], ownerSamples: [{ platform: "instagram", url }] };
      });
    const at = "trendResearch.ownerSamples[0].url";
    assert.match(messagesAt(issues("course-brief", withSampleUrl("https://user:secret@example.com/p/1")), at).join(), /embed credentials/);
    assert.match(messagesAt(issues("course-brief", withSampleUrl("https://example.com/p/1?access_token=abc123")), at).join(), /"access_token" query parameter/);
    assert.match(messagesAt(issues("course-brief", withSampleUrl("https://example.com/p/1?X-Amz-Signature=abc")), at).join(), /query parameter/);
    assert.equal(safeParseContract("course-brief", withSampleUrl("https://example.com/p/1?utm_source=newsletter")).ok, true);
  });
});

describe("brief assessment", () => {
  it("reports malformed JSON as invalid", () => {
    const result = assessBriefText("{ not json");
    assert.equal(result.status, "invalid");
    assert.match(result.status === "invalid" ? (result.issues[0]?.message ?? "") : "", /not valid JSON/);
  });

  it("reports an empty object as incomplete rather than invalid", () => {
    const result = assessBrief({});
    assert.equal(result.status, "incomplete");
  });

  it("reports wrong values as invalid even when other values are missing", () => {
    const result = assessBrief({ niche: 42 });
    assert.equal(result.status, "invalid");
  });

  it("still reports an inverted range as wrong while other required values are missing", () => {
    const result = assessBrief({ schemaVersion: "course-brief.v1", briefId: "x", provenance: "owner-provided", lessonRuntime: { minMinutes: 20, maxMinutes: 10 } });
    assert.equal(result.status, "invalid");
    if (result.status === "invalid") {
      assert.ok(result.issues.some((issue) => issue.path === "lessonRuntime.minMinutes" && issue.kind === "invalid" && /must not exceed/.test(issue.message)));
      assert.ok(result.issues.some((issue) => issue.path === "niche" && issue.kind === "missing"));
    }
  });

  it("labels the illustrative sample and lists what the owner still has to supply", () => {
    const result = assessBrief(sampleBrief());
    assert.equal(result.status, "illustrative");
    if (result.status !== "illustrative") return;
    assert.deepEqual(
      result.outstanding.map((input) => input.id),
      ["owner-brief", "reference-videos", "social-samples-instagram", "social-samples-facebook"],
    );
  });

  it("treats owner-provided Instagram samples as limited pilot evidence, not as missing coverage", () => {
    const result = assessBrief(
      ownerProvidedTestBrief((brief) => {
        brief.referenceVideos = [{ referenceId: "ref-1", location: "owner-chosen-location" }];
        brief.trendResearch = {
          platforms: ["instagram"],
          ownerSamples: [{ platform: "instagram", url: "https://example.com/p/1" }],
        };
      }),
    );
    assert.equal(result.status, "ready");
    if (result.status !== "ready") return;
    assert.deepEqual(result.outstanding, []);
    assert.match(result.warnings.join(), /instagram.*limited pilot samples/);
  });
});

describe("evidence", () => {
  it("only lets an official API or permitted feed claim full coverage", () => {
    assert.equal(safeParseContract("evidence-bundle", evidenceBundle()).ok, true);
    const found = issues(
      "evidence-bundle",
      evidenceBundle((bundle) => {
        Object.assign(bundle.items[0], { platform: "instagram", acquisition: "owner-provided-export", coverage: "full" });
      }),
    );
    assert.match(messagesAt(found, "items[0].coverage").join(), /limited sample/);
  });

  it("rejects duplicate evidence ids and summarises coverage by acquisition", () => {
    const found = issues(
      "evidence-bundle",
      evidenceBundle((bundle) => bundle.items.push({ ...bundle.items[0] })),
    );
    assert.match(messagesAt(found, "items[1]").join(), /duplicate evidenceId/);

    const bundle = parseContract(
      "evidence-bundle",
      evidenceBundle((value) =>
        value.items.push({ evidenceId: "e2", platform: "facebook", acquisition: "owner-provided-link", coverage: "limited-sample", title: "T", capturedAt: at, summary: "S" }),
      ),
    );
    assert.deepEqual(
      summarizeCoverage(bundle).map((line) => `${line.platform}/${line.acquisition}/${line.coverage}/${line.items}`),
      ["facebook/owner-provided-link/limited-sample/1", "youtube/official-api/full/1"],
    );
  });
});

describe("lesson package", () => {
  it("accepts a lesson whose claims, script and transcript cross-reference correctly", () => {
    assert.equal(safeParseContract("lesson-package", lessonPackage()).ok, true);
  });

  it("rejects claims that cite evidence outside the lesson's research", () => {
    const found = issues("lesson-package", lessonPackage((lesson) => (lesson.research.claims[0].evidenceIds = ["ghost"])));
    assert.match(messagesAt(found, "research.claims[0].evidenceIds[0]").join(), /not listed in research\.evidenceIds/);
  });

  it("rejects script segments citing unknown claims and transcript segments with no script segment", () => {
    const found = issues(
      "lesson-package",
      lessonPackage((lesson) => {
        lesson.script.segments[0].claimIds = ["ghost"];
        lesson.transcript.segments[0].segmentId = "ghost";
      }),
    );
    assert.match(messagesAt(found, "script.segments[0].claimIds[0]").join(), /unknown claim/);
    assert.match(messagesAt(found, "transcript.segments[0].segmentId").join(), /does not match a script segment/);
  });
});

describe("presenter profile", () => {
  it("accepts a ready presenter only when the provider has verified identity", () => {
    assert.equal(safeParseContract("presenter-profile", presenterProfile()).ok, true);
    const found = issues(
      "presenter-profile",
      presenterProfile((profile) => (profile.identityVerification = { state: "pending-provider" })),
    );
    assert.match(messagesAt(found, "appearance.state").join(), /cannot be ready until the provider has verified/);
    assert.match(messagesAt(found, "voice.state").join(), /cannot be ready until the provider has verified/);
  });

  it("does not accept an owner-typed verification without the provider's reference", () => {
    const found = issues(
      "presenter-profile",
      presenterProfile((profile) => (profile.identityVerification = { state: "verified", verifiedAt: at })),
    );
    assert.match(messagesAt(found, "identityVerification.state").join(), /provider's verification reference/);
  });

  it("describes the honest starting point: nothing enrolled, no identifiers", () => {
    const start = presenterProfile((profile) => {
      profile.identityVerification = { state: "not-started" };
      profile.appearance = { provider: "heygen", state: "not-enrolled" };
      profile.voice = { provider: "heygen-native", state: "not-enrolled" };
    });
    assert.equal(safeParseContract("presenter-profile", start).ok, true);
    const found = issues(
      "presenter-profile",
      presenterProfile((profile) => {
        profile.identityVerification = { state: "not-started" };
        profile.appearance = { provider: "heygen", state: "not-enrolled", providerAvatarId: "avatar-1" };
        profile.voice = { provider: "elevenlabs", state: "not-enrolled" };
      }),
    );
    assert.match(messagesAt(found, "appearance.providerAvatarId").join(), /must not carry/);
  });
});

describe("style spec", () => {
  it("accepts parameters measured from references", () => {
    assert.equal(safeParseContract("style-spec", styleSpec()).ok, true);
  });

  it("requires transition shares to sum to one and music details to match music.present", () => {
    const found = issues(
      "style-spec",
      styleSpec((style) => {
        style.transitions[0].share = 0.2;
        style.music = { present: false, bpmMin: 100 };
      }),
    );
    assert.match(messagesAt(found, "transitions").join(), /sum to 1/);
    assert.match(messagesAt(found, "music.present").join(), /music\.present is false/);
  });
});

describe("scene timeline", () => {
  it("accepts a frame-accurate timeline with JSON component props", () => {
    const timeline = parseContract("scene-timeline", sceneTimeline());
    assert.equal(timelineDurationInFrames(timeline), 300);
  });

  it("rejects layers that run past their scene and duplicate ids", () => {
    const found = issues(
      "scene-timeline",
      sceneTimeline((timeline) => {
        timeline.scenes[0].layers[1].startFrame = 250;
        timeline.scenes[0].layers.push({ ...timeline.scenes[0].layers[0] });
      }),
    );
    assert.match(messagesAt(found, "scenes[0].layers[1].durationInFrames").join(), /after the scene's 300 frames/);
    assert.match(messagesAt(found, "scenes[0].layers[2]").join(), /duplicate layerId/);
  });

  it("keeps portrait canvases out of long-form so short-form must be added deliberately", () => {
    const found = issues("scene-timeline", sceneTimeline((timeline) => Object.assign(timeline, { width: 1080, height: 1920 })));
    assert.match(messagesAt(found, "width").join(), /landscape/);
  });
});

describe("artifacts and render contracts", () => {
  const record = (edit?: (value: any) => void) => {
    const value = { schemaVersion: "artifact-record.v1", artifactId: SHA_A, kind: "video", mediaType: "video/mp4", byteLength: 10, origin: "derived", createdAt: at };
    edit?.(value);
    return value;
  };

  it("requires generated artifacts to name their provider", () => {
    assert.equal(safeParseContract("artifact-record", record()).ok, true);
    const found = issues("artifact-record", record((value) => (value.origin = "provider-generated")));
    assert.match(messagesAt(found, "provider").join(), /must name the provider/);
  });

  it("lets the least trustworthy input decide the origin of an output", () => {
    assert.equal(combineOrigins("provider-generated", ["owner-provided", "fixture"]), "fixture");
    assert.equal(combineOrigins("derived", ["owner-provided", "illustrative-sample"]), "illustrative-sample");
    assert.equal(combineOrigins("derived", []), "derived");
    assert.equal(combineOrigins("fixture", ["owner-provided"]), "fixture");
  });

  it("does not let a render plan opt out of owner review", () => {
    const plan = {
      schemaVersion: "render-plan.v1",
      renderId: "render-1",
      lessonId: "lesson-1",
      timelineArtifactId: SHA_A,
      presenterId: "offline-test-presenter",
      composer: "remotion",
      finalizer: "ffmpeg",
      output: { container: "mp4", videoCodec: "h264", audioCodec: "aac", width: 1920, height: 1080, fps: 30, targetLoudnessLufs: -16 },
      requiresOwnerReview: true,
    };
    assert.equal(safeParseContract("render-plan", plan).ok, true);
    assert.equal(messagesAt(issues("render-plan", { ...plan, requiresOwnerReview: false }), "requiresOwnerReview").length, 1);
  });
});

describe("contract registry and JSON Schema", () => {
  it("exports a schema per contract whose schemaVersion const matches the registered version", () => {
    const schemas = exportJsonSchemas();
    assert.deepEqual(Object.keys(schemas).sort(), contractNames.map((name) => `${name}.schema.json`).sort());
    for (const name of contractNames) {
      const schema = schemas[`${name}.schema.json`] as { properties?: { schemaVersion?: { const?: string } }; additionalProperties?: unknown; title?: string };
      assert.equal(schema.properties?.schemaVersion?.const, CONTRACTS[name].version, name);
      assert.equal(schema.title, CONTRACTS[name].version);
      assert.equal(schema.additionalProperties, false, `${name} must reject unknown keys`);
    }
  });
});
