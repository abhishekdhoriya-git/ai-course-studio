import assert from "node:assert/strict";
import { test } from "node:test";
import { RenderResultSchema } from "../../src/contracts/render.js";
import { LOUDNESS_TOLERANCE_LU, isWithinTolerance, linearFeasibility, loudnormFilter, parseEbur128Summary, parseLoudnormJson, type LoudnessReading, type LoudnessTargets } from "../src/render/finalize.js";
import { RenderReportSchema, buildRenderResult, evaluateChecks, type RenderReport } from "../src/render/report.js";
import { createProgressLogger, parseRangeSeconds, rangeToFrames } from "../src/render/render.js";

const TARGETS: LoudnessTargets = { targetLufs: -16, truePeakDbtp: -1.5, lraMax: 11 };

const LOUDNORM_LOG = `[Parsed_loudnorm_0 @ 000001d3a4b5c6d0]
{
\t"input_i" : "-27.61",
\t"input_tp" : "-4.47",
\t"input_lra" : "18.06",
\t"input_thresh" : "-39.20",
\t"output_i" : "-16.58",
\t"output_tp" : "-1.50",
\t"output_lra" : "14.40",
\t"output_thresh" : "-27.71",
\t"normalization_type" : "dynamic",
\t"target_offset" : "0.58"
}
`;

const EBUR128_LOG = `[Parsed_ebur128_0 @ 000001d3a4b5c6d0] Summary:

  Integrated loudness:
    I:         -16.1 LUFS
    Threshold: -26.1 LUFS

  Loudness range:
    LRA:         5.3 LU
    Threshold: -36.3 LUFS
    LRA low:   -19.2 LUFS
    LRA high:  -13.9 LUFS

  True peak:
    Peak:       -1.2 dBFS
`;

test("range seconds become an inclusive frame range (end exclusive in time, clamped to the lesson)", () => {
  assert.deepEqual(parseRangeSeconds("2-4.5"), { startSeconds: 2, endSeconds: 4.5 });
  assert.deepEqual(rangeToFrames(0, 2, 30, 300), { startFrame: 0, endFrame: 59 });
  assert.deepEqual(rangeToFrames(1.5, 2, 30, 300), { startFrame: 45, endFrame: 59 });
  assert.deepEqual(rangeToFrames(9, 20, 30, 300), { startFrame: 270, endFrame: 299 });
  assert.throws(() => rangeToFrames(10, 12, 30, 300), RangeError);
  assert.throws(() => rangeToFrames(1, 1.01, 30, 300), RangeError);
  for (const bad of ["4-2", "3-3", "a-b", "5", "-3-4", "1:00-2:00"]) assert.throws(() => parseRangeSeconds(bad), RangeError, bad);
});

test("progress lines are throttled and the final 100% is reported once", () => {
  const lines: string[] = [];
  let now = 0;
  const report = createProgressLogger("render captions", 100, (line) => lines.push(line), { intervalMs: 1000, now: () => now });
  report(0.01);
  now = 500;
  report(0.2);
  now = 1200;
  report(0.5);
  report(1);
  report(1);
  assert.deepEqual(lines, ["render captions: 1% (1/100 frames)", "render captions: 50% (50/100 frames)", "render captions: 100% (100/100 frames)"]);
});

test("loudnorm: JSON log parsing and the measure/apply filter arguments", () => {
  const measured = parseLoudnormJson(`ffmpeg noise {not json}\n${LOUDNORM_LOG}size=N/A time=00:00:06.00`);
  assert.equal(measured.inputI, -27.61);
  assert.equal(measured.inputLra, 18.06);
  assert.equal(measured.targetOffset, 0.58);
  assert.equal(measured.normalizationType, "dynamic");
  assert.equal(parseLoudnormJson(LOUDNORM_LOG.replace('"-27.61"', '"-inf"')).inputI, Number.NEGATIVE_INFINITY);
  assert.throws(() => parseLoudnormJson("no summary here"), /no JSON/);
  assert.throws(() => parseLoudnormJson(LOUDNORM_LOG.replace('"dynamic"', '"weird"')), /normalization_type/);

  assert.equal(loudnormFilter(TARGETS), "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json");
  assert.equal(
    loudnormFilter(TARGETS, measured),
    "loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=-27.61:measured_TP=-4.47:measured_LRA=18.06:measured_thresh=-39.20:offset=0.58:linear=true:print_format=json",
  );
});

test("loudnorm: linear mode is predicted from the measurement, with the reason when it is not", () => {
  const base = parseLoudnormJson(LOUDNORM_LOG);
  assert.deepEqual(linearFeasibility({ ...base, inputI: -20, inputTp: -8, inputLra: 6 }, TARGETS), { feasible: true, reason: null });
  assert.match(linearFeasibility(base, TARGETS).reason ?? "", /loudness range 18\.1 LU/);
  assert.match(linearFeasibility({ ...base, inputLra: 6 }, TARGETS).reason ?? "", /true peak at 7\.1 dBTP/);
  assert.match(linearFeasibility({ ...base, inputLra: 0 }, TARGETS).reason ?? "", /shorter than 3 s/);
  assert.equal(linearFeasibility({ ...base, inputI: Number.NEGATIVE_INFINITY }, TARGETS).feasible, false);
});

test("ebur128 summary parsing and the tolerance rule", () => {
  assert.deepEqual(parseEbur128Summary(`${EBUR128_LOG.slice(0, 40)}\n${EBUR128_LOG}`), { integratedLufs: -16.1, lra: 5.3, truePeakDbtp: -1.2 });
  assert.deepEqual(parseEbur128Summary(EBUR128_LOG.replace("-16.1 LUFS", "-inf LUFS").replace("-1.2 dBFS", "-inf dBFS")), { integratedLufs: null, lra: 5.3, truePeakDbtp: null });
  assert.throws(() => parseEbur128Summary("size=0kB"), /no summary/);

  const reading = (integratedLufs: number | null, truePeakDbtp: number | null): LoudnessReading => ({ integratedLufs, lra: 4, truePeakDbtp });
  assert.equal(isWithinTolerance(reading(-16 + LOUDNESS_TOLERANCE_LU, -1.2), TARGETS), true);
  assert.equal(isWithinTolerance(reading(-17.2, -1.2), TARGETS), false);
  assert.equal(isWithinTolerance(reading(-16, -0.5), TARGETS), false);
  assert.equal(isWithinTolerance(reading(null, null), TARGETS), false);
});

function sampleReport(overrides: { afterLufs?: number; frames?: number | null; hasAudio?: boolean } = {}): RenderReport {
  const reading = (integratedLufs: number): LoudnessReading => ({ integratedLufs, lra: 4.2, truePeakDbtp: -1.4 });
  const after = reading(overrides.afterLufs ?? -16.05);
  const output = (role: "captions" | "clean", file: string, digit: string) => ({
    role,
    file,
    sha256: digit.repeat(64),
    bytes: 1234,
    frames: overrides.frames === undefined ? 90 : overrides.frames,
    durationSeconds: 6,
    width: 320,
    height: 180,
    hasAudio: overrides.hasAudio ?? true,
    finalize: {
      mode: "linear" as const,
      fallbackReason: null,
      targets: TARGETS,
      before: reading(-9.7),
      after,
      deviationLu: Math.round((after.integratedLufs! + 16) * 100) / 100,
      withinTolerance: isWithinTolerance(after, TARGETS),
      audio: { codec: "aac" as const, bitrate: "192k", sampleRate: 48000 },
    },
  });
  return RenderReportSchema.parse({
    schema: "render-report.v1",
    jobId: "unit-job",
    createdAt: "2026-11-15T01:19:02.973Z",
    inputs: { job: "c".repeat(64), preset: "d".repeat(64), narration: "e".repeat(64), music: null, clip: null },
    tools: { remotion: "4.0.539", ffmpeg: "6.1.1", ffprobe: "4.0.2", node: "v22.0.0" },
    canvas: { width: 320, height: 180, fps: 15, scale: 1 },
    frames: { total: 90, rendered: 90, startFrame: 0, endFrame: 89, range: null },
    encode: { codec: "h264", crf: 17, pixelFormat: "yuv420p", imageFormat: "png", concurrency: 2 },
    timingsSeconds: { stage: 0.1, bundle: 0.2, "render-captions": 3, total: 4 },
    outputs: [output("captions", "lesson.mp4", "a"), output("clean", "lesson.clean.mp4", "b")],
    captionFiles: { srt: "lesson.srt", vtt: "lesson.vtt", coverage: "full-lesson", note: "lesson.srt and lesson.vtt cover the full lesson." },
    origins: { job: "fixture", assets: [{ role: "narration", path: "narration.wav", source: "tone", licence: "original" }] },
  });
}

test("render-result.v1 is built from the report, validates, and flags failed checks", () => {
  const result = RenderResultSchema.parse(buildRenderResult(sampleReport()));
  assert.equal(result.schemaVersion, "render-result.v1");
  assert.equal(result.outputArtifactId, "a".repeat(64));
  assert.equal(result.planArtifactId, "c".repeat(64));
  assert.equal(result.durationSeconds, 6);
  assert.deepEqual(result.sourceOrigins, ["fixture"]);
  assert.deepEqual(result.checks.map((check) => [check.name, check.passed]), [
    ["loudness-within-tolerance", true],
    ["duration-matches-timeline", true],
    ["frame-count-matches-timeline", true],
    ["outputs-have-audio", true],
  ]);

  const failed = (report: RenderReport): string[] => evaluateChecks(report).filter((check) => !check.passed).map((check) => check.name);
  assert.deepEqual(failed(sampleReport({ afterLufs: -20 })), ["loudness-within-tolerance"]);
  assert.deepEqual(failed(sampleReport({ frames: 88 })), ["frame-count-matches-timeline"]);
  assert.deepEqual(failed(sampleReport({ hasAudio: false })), ["outputs-have-audio"]);
  assert.equal(RenderResultSchema.safeParse(buildRenderResult(sampleReport({ afterLufs: -20 }))).success, true);
  assert.equal(RenderReportSchema.safeParse({ ...sampleReport(), extra: true }).success, false);
});
