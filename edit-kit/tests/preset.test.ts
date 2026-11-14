import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { safeParseContract } from "../../src/contracts/registry.js";
import { styleV2LeafPaths, valueAtDotPath } from "../../src/contracts/style-v2.js";
import { execute } from "../src/cli/commands/preset.js";
import { loadMeasurements, loadPreset, parsePreset, PresetError } from "../src/preset/load.js";
import { PIP_CORNERS, resolveTokens, type ResolvedTokens } from "../src/preset/resolve.js";
import { summarizeTraceability, verifyAgainstMeasurements } from "../src/preset/trace.js";

const PRESET_FILE = fileURLToPath(new URL("../presets/ref-agents-course/style-spec.json", import.meta.url));
const MEASUREMENTS_FILE = fileURLToPath(new URL("../presets/ref-agents-course/measurements.json", import.meta.url));
const PACKAGE_FILE = fileURLToPath(new URL("../package.json", import.meta.url));

const rawPreset = (): any => JSON.parse(readFileSync(PRESET_FILE, "utf8"));

type Found = { path: string; message: string }[];

function rejected(edit: (doc: any) => void): Found {
  const doc = rawPreset();
  edit(doc);
  const result = safeParseContract("style-spec-v2", doc);
  assert.equal(result.ok, false, "expected the corrupted preset to be rejected");
  return result.ok ? [] : result.issues;
}

const messagesAt = (found: Found, path: string): string => found.filter((issue) => issue.path === path).map((issue) => issue.message).join(" | ");

function entryIndex(doc: any, path: string): number {
  const index = doc.traceability.findIndex((entry: any) => entry.path === path);
  assert.ok(index >= 0, `no traceability entry for ${path}`);
  return index;
}

async function cli(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await execute(args, { out: (text) => void out.push(text), err: (text) => void err.push(text) });
  return { code, stdout: out.join(""), stderr: err.join("") };
}

describe("reference preset", () => {
  it("loads, and agrees with the measurements it was derived from", async () => {
    const preset = await loadPreset(PRESET_FILE);
    assert.equal(preset.schemaVersion, "style-spec.v2");
    assert.equal(preset.styleId, "ref-agents-course-v1");
    assert.equal(preset.originality, "parameters-only");
    const check = verifyAgainstMeasurements(preset, await loadMeasurements(MEASUREMENTS_FILE));
    assert.deepEqual(check.problems, []);
    assert.deepEqual(check.missing, []);
    assert.ok(check.checked > 60, `only ${check.checked} cited measurement paths`);
  });

  it("has shares that add up and the reference's dominant choices", async () => {
    const preset = await loadPreset(PRESET_FILE);
    const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);
    assert.ok(Math.abs(total(preset.transitions.map((transition) => transition.share)) - 1) <= 0.01);
    assert.ok(Math.abs(total(preset.sceneMix.map((scene) => scene.timeShare)) - 1) <= 0.02);
    assert.ok(Math.abs(total(Object.values(preset.pip.cornerShare)) - 1) <= 0.01);
    assert.equal(preset.transitions[0]?.type, "cut");
    assert.equal(preset.sceneMix[0]?.kind, "screen-with-bubble");
    assert.ok(preset.pacing.conservative.boundariesPerMinute < preset.pacing.boundariesPerMinute);
  });

  it("copies every directly measured number exactly and converts only the three documented ones", async () => {
    const preset = await loadPreset(PRESET_FILE);
    const measurements = await loadMeasurements(MEASUREMENTS_FILE);
    const converted = new Set(["transitions.0.durationMs", "pip.borderWidthPct", "audio.targetLufs"]);
    let compared = 0;
    for (const entry of preset.traceability) {
      if (entry.source !== "measured" || converted.has(entry.path) || entry.measurementPath === undefined) continue;
      const cited = valueAtDotPath(measurements, entry.measurementPath);
      if (typeof cited !== typeof entry.value || (typeof cited !== "number" && typeof cited !== "string")) continue;
      assert.equal(entry.value, cited, `${entry.path} should equal ${entry.measurementPath}`);
      compared += 1;
    }
    assert.ok(compared > 50, `only ${compared} values compared`);
  });

  it("traces every parameter and is honest about what the reference does not contain", async () => {
    const preset = await loadPreset(PRESET_FILE);
    const parameters = styleV2LeafPaths(preset);
    const entries = new Map(preset.traceability.map((entry) => [entry.path, entry] as const));
    assert.ok(parameters.length > 90, `only ${parameters.length} parameters found`);
    assert.deepEqual(parameters.filter((path) => !entries.has(path)), []);
    assert.equal(preset.traceability.length, parameters.length, "traceability has entries for things that are not parameters");

    const summary = summarizeTraceability(preset);
    assert.equal(summary.covered, summary.parameters);
    for (const source of ["measured", "owner-requirement", "kit-default"] as const) assert.ok(summary.bySource[source] > 0, source);

    for (const path of ["audio.music.present", "captions.present"]) {
      const entry = entries.get(path);
      assert.equal(entry?.source, "owner-requirement", path);
      assert.match(entry?.note ?? "", /reference has none/i, path);
    }
    for (const role of ["heading", "body", "script", "mono"]) {
      for (const field of ["family", "weights"]) {
        const entry = entries.get(`typography.fonts.${role}.${field}`);
        assert.equal(entry?.source, "kit-default", `${role}.${field}`);
        assert.match(entry?.note ?? "", /not measured/i, `${role}.${field}`);
      }
    }
    const measurements = await loadMeasurements(MEASUREMENTS_FILE);
    assert.ok(Number(valueAtDotPath(measurements, "measurements.loudness.truePeakDbfs")) > 0, "the reference peaks hot");
    assert.equal(entries.get("audio.truePeakCeilingDbtp")?.source, "kit-default");
    assert.ok(preset.audio.truePeakCeilingDbtp <= -1, "the hot reference peak must not be copied");
  });

  it("names only fonts the kit installs", async () => {
    const preset = await loadPreset(PRESET_FILE);
    const dependencies = JSON.parse(readFileSync(PACKAGE_FILE, "utf8")).dependencies as Record<string, string>;
    const tokens = resolveTokens(preset, { width: 1920, height: 1080, fps: 30 });
    for (const role of ["heading", "body", "script", "mono"] as const) {
      assert.ok(tokens.font[role].fontsourcePackage in dependencies, `${tokens.font[role].fontsourcePackage} is not a dependency`);
    }
    assert.deepEqual([tokens.font.heading.fontsourcePackage, tokens.font.script.fontsourcePackage, tokens.font.mono.fontsourcePackage], ["@fontsource/inter", "@fontsource/caveat", "@fontsource/jetbrains-mono"]);
  });
});

describe("style-spec.v2 contract", () => {
  it("rejects another version and unknown keys, naming the path", () => {
    const found = rejected((doc) => {
      doc.schemaVersion = "style-spec.v1";
      doc.motion.bounce = 1;
    });
    assert.match(messagesAt(found, "schemaVersion"), /unsupported schemaVersion.*style-spec\.v2/);
    assert.match(messagesAt(found, "motion"), /unrecognized key: bounce/);
  });

  it("requires shares to add up", () => {
    const found = rejected((doc) => {
      doc.transitions[0].share = 0.2;
      doc.sceneMix[0].timeShare = 0.5;
      doc.pip.cornerShare.topRight = 0.9;
    });
    assert.match(messagesAt(found, "transitions"), /sum to 1/);
    assert.match(messagesAt(found, "sceneMix"), /sum to about 1/);
    assert.match(messagesAt(found, "pip.cornerShare"), /sum to 1/);
  });

  it("rejects a hot true peak, a duck that releases before it attacks, and music details without music", () => {
    assert.ok(messagesAt(rejected((doc) => (doc.audio.truePeakCeilingDbtp = 1)), "audio.truePeakCeilingDbtp").length > 0);
    assert.match(messagesAt(rejected((doc) => (doc.audio.music.duck.attackMs = 900)), "audio.music.duck.attackMs"), /attack must not be slower than release/);
    assert.match(messagesAt(rejected((doc) => (doc.audio.music.present = false)), "audio.music.present"), /music details were given but music\.present is false/);
    assert.match(messagesAt(rejected((doc) => (doc.audio.music.bedOffsetInPausesLu = -30)), "audio.music.bedOffsetInPausesLu"), /quieter in pauses/);
  });

  it("checks caption contrast from the colours and keeps the two caption styles in step", () => {
    assert.match(messagesAt(rejected((doc) => (doc.captions.plateOpacity = 0.15)), "captions.minContrastRatio"), /below the required 7:1/);
    assert.match(messagesAt(rejected((doc) => (doc.typography.captionStyle = "block")), "typography.captionStyle"), /must equal captions\.style/);
  });

  it("rejects a parameter without provenance, a stale value, an unknown path and a measurement nobody cites", () => {
    const missing = rejected((doc) => {
      doc.traceability = doc.traceability.filter((entry: any) => entry.path !== "motion.staggerMs");
    });
    assert.match(messagesAt(missing, "traceability"), /parameter "motion\.staggerMs" has no traceability entry/);

    const index = entryIndex(rawPreset(), "motion.entranceMs");
    assert.match(messagesAt(rejected((doc) => (doc.motion.entranceMs = 200)), `traceability[${index}].value`), /differs from the document's 200/);

    assert.match(messagesAt(rejected((doc) => (doc.traceability[0].path = "motion.bounce")), "traceability[0].path"), /does not exist in this document/);
    assert.match(messagesAt(rejected((doc) => (doc.traceability[0].path = "pacing.shotLengthMs")), "traceability[0].path"), /not a single parameter/);

    const pip = entryIndex(rawPreset(), "pip.widthPct");
    assert.match(messagesAt(rejected((doc) => delete doc.traceability[pip].measurementPath), `traceability[${pip}].measurementPath`), /must name the measurement/);

    const captions = entryIndex(rawPreset(), "captions.present");
    assert.match(messagesAt(rejected((doc) => (doc.traceability[captions].confidence = "high")), `traceability[${captions}].confidence`), /was not measured/);
  });

  it("gives parsePreset and loadPreset readable errors", async () => {
    const doc = rawPreset();
    doc.motion.easing = "bouncy";
    assert.throws(
      () => parsePreset(doc, "broken.json"),
      (error: unknown) =>
        error instanceof PresetError &&
        /broken\.json is not a valid style-spec\.v2 preset \(1 problem\)/.test(error.message) &&
        /motion\.easing:/.test(error.message) &&
        error.issues.some((issue) => issue.path === "motion.easing"),
    );
    await assert.rejects(loadPreset(`${PRESET_FILE}.missing`), /cannot read preset/);
  });
});

describe("resolveTokens", () => {
  const sizes: [string, (tokens: ResolvedTokens) => number][] = [
    ["safe.left", (t) => t.safe.left],
    ["safe.top", (t) => t.safe.top],
    ["headline.y", (t) => t.headline.y],
    ["headline.fontSize", (t) => t.headline.fontSize],
    ["headline.maxWidth", (t) => t.headline.maxWidth],
    ["card.radius", (t) => t.card.radius],
    ["card.shadow.blur", (t) => t.card.shadow.blur],
    ["captions.fontSize", (t) => t.captions.fontSize],
    ["captions.maxWidth", (t) => t.captions.maxWidth],
    ["captions.offset", (t) => t.captions.offset],
    ["pip.x", (t) => t.pipRect("topRight").x],
    ["pip.y", (t) => t.pipRect("topRight").y],
    ["pip.w", (t) => t.pipRect("topRight").w],
    ["pip.h", (t) => t.pipRect("topRight").h],
    ["pip.radius", (t) => t.pipRect("topRight").radius],
    ["pip.border", (t) => t.pipRect("topRight").border],
  ];

  it("reproduces the reference's own geometry on the reference canvas", async () => {
    const preset = await loadPreset(PRESET_FILE);
    const tokens = resolveTokens(preset, { width: 640, height: 360, fps: 25 });
    assert.deepEqual(tokens.pipRect("topRight"), { x: 496, y: 10, w: 136, h: 156, radius: 14, border: 2 });
    assert.deepEqual([tokens.motion.entranceFrames, tokens.motion.staggerFrames, tokens.motion.holdFrames], [4, 10, 34]);
    const frames = Object.fromEntries(tokens.transitions.map((transition) => [transition.type, transition.frames]));
    assert.deepEqual(frames, { cut: 0, slide: 14, other: 7, crossfade: 6 });
    assert.equal(tokens.pip.defaultCorner, "topRight");
  });

  it("scales a 16:9 canvas uniformly and does not assume 1080p", async () => {
    const preset = await loadPreset(PRESET_FILE);
    const hd = resolveTokens(preset, { width: 1920, height: 1080, fps: 30 });
    const hd720 = resolveTokens(preset, { width: 1280, height: 720, fps: 30 });
    assert.deepEqual(hd.pipRect("topRight"), { x: 1488, y: 30, w: 408, h: 468, radius: 42, border: 6 });
    assert.deepEqual(hd.pipRect("bottomLeft"), { x: 24, y: 582, w: 408, h: 468, radius: 42, border: 6 });
    assert.deepEqual([hd.headline.y, hd.headline.fontSize, hd.captions.fontSize, hd.safe.left, hd.safe.top], [276, 77, 43, 132, 84]);
    assert.deepEqual([hd.card.borderRadius, hd.card.boxShadow], ["17px", "0px 8px 31px rgba(224, 224, 247, 1)"]);
    for (const [label, get] of sizes) {
      assert.notEqual(get(hd), get(hd720), `${label} should differ between 1920x1080 and 1280x720`);
      assert.ok(Math.abs(get(hd) - 1.5 * get(hd720)) <= 1, `${label}: ${get(hd)} is not 1.5 x ${get(hd720)}`);
    }
  });

  it("keeps every axis proportional on a portrait canvas", async () => {
    const preset = await loadPreset(PRESET_FILE);
    const hd = resolveTokens(preset, { width: 1920, height: 1080, fps: 30 });
    const portrait = resolveTokens(preset, { width: 1080, height: 1920, fps: 30 });
    assert.equal(portrait.canvas.orientation, "portrait");
    assert.equal(portrait.canvas.designWidth, 1080);
    for (const [label, get] of sizes) assert.notEqual(get(portrait), get(hd), `${label} should differ between landscape and portrait`);

    const pip = portrait.pipRect("topRight");
    assert.ok(Math.abs(pip.w - 0.2125 * 1080) <= 0.5, "pip width is a share of the width");
    assert.equal(pip.x + pip.w, 1080 - Math.round(0.0125 * 1080), "pip keeps its right-edge margin");
    assert.ok(Math.abs(pip.h / pip.w - hd.pipRect("topRight").h / hd.pipRect("topRight").w) < 0.01, "pip keeps its own shape");
    assert.ok(Math.abs(portrait.headline.y / 1920 - 0.2556) < 0.001, "headline y is a share of the height");
    assert.ok(Math.abs(portrait.headline.maxWidth / 1080 - 0.8) < 0.001, "headline width is a share of the width");
    assert.ok(Math.abs(portrait.safe.left / 1080 - 0.0688) < 0.001 && Math.abs(portrait.safe.top / 1920 - 0.0778) < 0.001, "safe margins follow their own axes");
    assert.ok(portrait.captions.maxWidth <= portrait.safe.rect.w, "captions fit inside the safe area");
  });

  it("converts milliseconds at the given frame rate and carries the audio numbers", async () => {
    const preset = await loadPreset(PRESET_FILE);
    const at60 = resolveTokens(preset, { width: 1920, height: 1080, fps: 60 });
    assert.deepEqual([at60.motion.entranceFrames, at60.motion.staggerFrames, at60.motion.holdFrames], [10, 24, 82]);
    const at30 = resolveTokens(preset, { width: 1920, height: 1080, fps: 30 });
    assert.deepEqual(at30.transitions.map((transition) => transition.frames), [0, 17, 8, 7]);
    assert.equal(at30.motion.easing.name, "ease-out");

    const { music, targetLufs, truePeakCeilingDbtp } = at30.audio;
    assert.equal(targetLufs, -15);
    assert.equal(truePeakCeilingDbtp, -1);
    assert.equal(music.present, true);
    if (!music.present) return;
    assert.deepEqual([music.bedDuringSpeechDb, music.bedInPausesDb, music.duckDepthDb], [-20, -16, 4]);
    assert.ok(Math.abs(music.gainDuringSpeech - 0.1) < 1e-9);
    assert.deepEqual([music.duck.attackFrames, music.duck.releaseFrames, music.duck.holdFrames], [4, 18, 12]);
  });

  it("puts the caption plate inside the safe area with a readable contrast", async () => {
    const preset = await loadPreset(PRESET_FILE);
    const { captions, safe } = resolveTokens(preset, { width: 1920, height: 1080, fps: 30 });
    assert.equal(captions.anchor, "bottom");
    assert.equal(captions.offset, safe.bottom);
    assert.ok(captions.maxWidth <= safe.rect.w);
    assert.ok(captions.maxHeight <= safe.rect.h / 4);
    assert.equal(captions.plateRgba, "rgba(22, 21, 22, 0.82)");
  });

  it("rejects canvases that are not whole, positive pixels", async () => {
    const preset = await loadPreset(PRESET_FILE);
    assert.throws(() => resolveTokens(preset, { width: 0, height: 1080, fps: 30 }), RangeError);
    assert.throws(() => resolveTokens(preset, { width: 1920, height: 1080, fps: -1 }), RangeError);
    assert.throws(() => resolveTokens(preset, { width: 1920.5, height: 1080, fps: 30 }), /whole pixels/);
    assert.deepEqual([...PIP_CORNERS].sort(), ["bottomLeft", "bottomRight", "topLeft", "topRight"]);
  });
});

describe("preset command", () => {
  it("checks the reference preset in text and JSON form", async () => {
    const text = await cli(["check", PRESET_FILE]);
    assert.equal(text.code, 0, text.stderr);
    assert.match(text.stdout, /style-spec\.v2 "ref-agents-course-v1"/);
    assert.match(text.stdout, /traceability: (\d+)\/\1 parameters covered/);
    assert.match(text.stdout, /cited paths resolve in measurements\.json/);

    const json = await cli(["check", PRESET_FILE, "--json"]);
    const report = JSON.parse(json.stdout);
    assert.equal(json.code, 0);
    assert.equal(report.ok, true);
    assert.equal(report.traceability.covered, report.traceability.parameters);
    assert.deepEqual(report.measurements.missing, []);
  });

  it("exits 1 for an unreadable or invalid preset and 2 for bad usage", async () => {
    const missing = await cli(["check", `${PRESET_FILE}.missing`]);
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /cannot read preset/);
    assert.equal((await cli([])).code, 2);
    assert.equal((await cli(["check"])).code, 2);
    assert.equal((await cli(["bogus", PRESET_FILE])).code, 2);
    assert.equal((await cli(["check", PRESET_FILE, "--nope"])).code, 2);
    assert.equal((await cli(["tokens", PRESET_FILE, "--canvas", "wide"])).code, 2);
  });

  it("prints the resolved tokens for a canvas", async () => {
    const result = await cli(["tokens", PRESET_FILE, "--canvas", "1280x720@25"]);
    assert.equal(result.code, 0, result.stderr);
    const tokens = JSON.parse(result.stdout);
    assert.deepEqual([tokens.canvas.width, tokens.canvas.fps, tokens.pipRect.topRight.w, tokens.motion.entranceFrames], [1280, 25, 272, 4]);
  });
});
