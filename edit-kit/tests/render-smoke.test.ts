import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { RenderResultSchema } from "../../src/contracts/render.js";
import type { CaptionPage } from "../src/catalog/props.js";
import { framesToMs } from "../src/core/timeline-map.js";
import { ffmpeg, ffprobeJson } from "../src/media/binaries.js";
import { loadPreset } from "../src/preset/load.js";
import { resolveTokens } from "../src/preset/resolve.js";
import { kitRoot } from "../src/render/bundle.js";
import { measureLoudness } from "../src/render/finalize.js";
import { renderLesson } from "../src/render/render.js";

const W = 320;
const H = 180;
const FPS = 15;
const SCENE = 48;
const FADE = 6;
const TOTAL = SCENE + SCENE - FADE;
const SECOND_SCENE_START = SCENE - FADE;
const PRESET = join(kitRoot, "presets", "ref-agents-course", "style-spec.json");
const CORNERS = { topRight: "top-right", bottomRight: "bottom-right", bottomLeft: "bottom-left", topLeft: "top-left" } as const;
const CAPTION_FRAME = 24;
const QUIET_FRAME = 2;

function captionPage(startFrame: number, endFrame: number, lines: string[]): CaptionPage {
  const words = lines.flatMap((line) => line.split(/\s+/));
  const step = (endFrame - startFrame) / words.length;
  return {
    startFrame,
    endFrame,
    lines,
    words: words.map((text, index) => ({ text, startFrame: Math.round(startFrame + index * step), endFrame: Math.max(Math.round(startFrame + index * step) + 1, Math.round(startFrame + (index + 1) * step)) })),
  };
}

const layer = (layerId: string, kind: "presenter" | "graphic", componentId: string, props: Record<string, unknown>, zIndex: number) => ({
  layerId,
  kind,
  source: { type: "component", componentId, props },
  startFrame: 0,
  durationInFrames: SCENE,
  zIndex,
});

/** Raw rgb24 pixels of frame `index` as decoded from the mp4. */
async function rawFrame(file: string, index: number): Promise<Buffer> {
  const { stdout } = await ffmpeg(["-i", file, "-vf", `select='eq(n,${index})'`, "-frames:v", "1", "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  assert.equal(stdout.length, W * H * 3, `frame ${index} of ${file} decoded to an unexpected size`);
  return stdout;
}

const sha = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

/**
 * Both files are separate lossy encodes, so "identical" means equal up to codec noise: strong differences (> threshold) are boxed, and
 * the mean absolute difference is reported inside that box (plus a margin) and everywhere else.
 */
function compareFrames(a: Buffer, b: Buffer, threshold = 40, margin = 10) {
  const diff = (i: number): number => Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  let x0 = W;
  let y0 = H;
  let x1 = -1;
  let y1 = -1;
  let strong = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      if (Math.max(diff(i), diff(i + 1), diff(i + 2)) > threshold) {
        strong++;
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
  }
  const box = strong === 0 ? null : { x0: Math.max(0, x0 - margin), y0: Math.max(0, y0 - margin), x1: Math.min(W - 1, x1 + margin), y1: Math.min(H - 1, y1 + margin) };
  let insideSum = 0;
  let insideCount = 0;
  let outsideSum = 0;
  let outsideCount = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      const mean = (diff(i) + diff(i + 1) + diff(i + 2)) / 3;
      if (box !== null && x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1) {
        insideSum += mean;
        insideCount++;
      } else {
        outsideSum += mean;
        outsideCount++;
      }
    }
  }
  return { box, strong, insideMean: insideCount === 0 ? 0 : insideSum / insideCount, outsideMean: outsideSum / Math.max(1, outsideCount) };
}

test(
  "render smoke: 320x180@15 job renders, finalizes, reports and repeats frame for frame",
  { timeout: 900_000 },
  async () => {
    const root = mkdtempSync(join(tmpdir(), "kit-render-smoke-"));
    try {
      const jobDir = join(root, "job");
      mkdirSync(jobDir);
      const tokens = resolveTokens(await loadPreset(PRESET), { width: W, height: H, fps: FPS });
      const corner = CORNERS[tokens.pip.defaultCorner];

      // Two 3 s tones, the second 6 dB quieter, so the loudness range is non-zero and linear loudnorm is possible.
      await ffmpeg([
        "-y",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=220:duration=3:sample_rate=24000",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=330:duration=3:sample_rate=24000",
        "-filter_complex",
        "[0:a]volume=0.5[a];[1:a]volume=0.25[b];[a][b]concat=n=2:v=0:a=1,aformat=sample_fmts=s16:channel_layouts=mono",
        join(jobDir, "narration.wav"),
      ]);
      writeFileSync(join(jobDir, "captions.srt"), "1\n00:00:00,400 --> 00:00:02,800\nSmoke test caption page one\n\n2\n00:00:03,300 --> 00:00:05,700\nSecond caption page two\n");
      writeFileSync(join(jobDir, "captions.vtt"), "WEBVTT\n\n00:00:00.400 --> 00:00:02.800\nSmoke test caption page one\n\n00:00:03.300 --> 00:00:05.700\nSecond caption page two\n");

      const bubble = (offsetFrames: number) => ({ mode: "placeholder", framing: "bubble", narrationOffsetMs: framesToMs(offsetFrames, FPS) });
      const job = {
        schema: "render-job.v1",
        jobId: "render-smoke",
        presetPath: PRESET,
        timeline: {
          schemaVersion: "scene-timeline.v1",
          timelineId: "smoke-timeline",
          lessonId: "smoke-lesson",
          format: "long-form",
          fps: FPS,
          width: W,
          height: H,
          scenes: [
            {
              sceneId: "scene-title",
              durationInFrames: SCENE,
              layers: [
                layer("layer-title", "graphic", "title-kinetic", { text: "Smoke **test** card", subtitle: "Render pipeline check", avoidCorner: corner }, 1),
                layer("layer-title-presenter", "presenter", "presenter", bubble(0), 2),
              ],
            },
            {
              sceneId: "scene-cards",
              durationInFrames: SCENE,
              transitionIn: { type: "crossfade", durationInFrames: FADE },
              layers: [
                layer(
                  "layer-cards",
                  "graphic",
                  "cards-row",
                  { heading: "Two **checks**", avoidCorner: corner, cards: [{ index: "01", title: "Frames", body: "Count matches" }, { index: "02", title: "Audio", body: "Level on target" }] },
                  1,
                ),
                layer("layer-cards-presenter", "presenter", "presenter", bubble(SECOND_SCENE_START), 2),
              ],
            },
          ],
        },
        captionPages: [captionPage(6, 42, ["Smoke test caption", "page one"]), captionPage(50, 86, ["Second caption", "page two"])],
        captionFiles: { srtPath: "captions.srt", vttPath: "captions.vtt" },
        audio: { narrationPath: "narration.wav", narrationDurationMs: 6000, targetLufs: -16, truePeakDbtp: -1.5, lraMax: 15 },
        presenter: { mode: "placeholder", label: "PLACEHOLDER PRESENTER - not a real person" },
        provenance: { origin: "fixture", assets: [{ role: "narration", path: "narration.wav", source: "ffmpeg lavfi sine tones", licence: "original, no third-party content" }] },
      };
      const jobFile = join(jobDir, "job.json");
      writeFileSync(jobFile, `${JSON.stringify(job, null, 2)}\n`);

      const first = await renderLesson({ jobFile, outDir: join(root, "out1"), concurrency: 2 });
      const second = await renderLesson({ jobFile, outDir: join(root, "out2"), concurrency: 2, clean: false });

      // outputs exist
      const out = first.outDir;
      for (const name of ["lesson.mp4", "lesson.clean.mp4", "lesson.srt", "lesson.vtt", "render-report.json", "render-result.json"]) assert.ok(existsSync(join(out, name)), `${name} missing`);
      assert.equal(existsSync(join(second.outDir, "lesson.clean.mp4")), false, "--no-clean must not leave a clean master");
      assert.equal(readFileSync(join(out, "lesson.srt"), "utf8"), readFileSync(join(jobDir, "captions.srt"), "utf8"));

      // frame count, audio, size
      for (const name of ["lesson.mp4", "lesson.clean.mp4"]) {
        const probe = (await ffprobeJson(join(out, name))) as { streams: Array<Record<string, unknown>> };
        const video = probe.streams.find((stream) => stream["codec_type"] === "video");
        assert.equal(Number(video?.["nb_frames"]), TOTAL, `${name} frame count`);
        assert.equal(video?.["width"], W);
        assert.equal(video?.["height"], H);
        const audio = probe.streams.find((stream) => stream["codec_type"] === "audio");
        assert.ok(audio !== undefined, `${name} has no audio stream`);
        assert.equal(audio["codec_name"], "aac");
        assert.equal(Number(audio["sample_rate"]), 48000);

        const loudness = await measureLoudness(join(out, name));
        assert.ok(loudness.integratedLufs !== null && Math.abs(loudness.integratedLufs + 16) <= 1.5, `${name} loudness ${loudness.integratedLufs} LUFS is not within 1.5 LU of -16`);
      }

      // render-result.json is a valid render-result.v1 and every check passed
      const result = RenderResultSchema.parse(JSON.parse(readFileSync(join(out, "render-result.json"), "utf8")));
      assert.equal(result.outputArtifactId, sha(readFileSync(join(out, "lesson.mp4"))));
      assert.equal(result.planArtifactId, sha(readFileSync(jobFile)));
      assert.deepEqual(result.sourceOrigins, ["fixture"]);
      assert.deepEqual(result.checks.filter((check) => !check.passed), []);
      const report = JSON.parse(readFileSync(join(out, "render-report.json"), "utf8")) as typeof first.report;
      assert.equal(report.inputs.narration, sha(readFileSync(join(jobDir, "narration.wav"))));
      assert.equal(report.frames.total, TOTAL);
      assert.equal(report.outputs.length, 2);

      // captions differ only where the caption is drawn
      const withCaptions = await rawFrame(join(out, "lesson.mp4"), CAPTION_FRAME);
      const clean = await rawFrame(join(out, "lesson.clean.mp4"), CAPTION_FRAME);
      const atCaption = compareFrames(withCaptions, clean);
      const label = JSON.stringify(atCaption);
      assert.ok(atCaption.box !== null && atCaption.strong >= 20, `captions left no visible difference at frame ${CAPTION_FRAME}: ${label}`);
      assert.ok(atCaption.box.y1 - atCaption.box.y0 + 1 <= H * 0.6, `difference is not a caption-sized band: ${label}`);
      assert.ok(atCaption.outsideMean < 2.5, `frames differ outside the caption region beyond codec noise: ${label}`);
      assert.ok(atCaption.insideMean > 2 * atCaption.outsideMean + 1, `caption region is not clearly different: ${label}`);
      const noCaption = compareFrames(await rawFrame(join(out, "lesson.mp4"), QUIET_FRAME), await rawFrame(join(out, "lesson.clean.mp4"), QUIET_FRAME));
      assert.ok(noCaption.strong === 0 && noCaption.outsideMean < 1.5, `frame ${QUIET_FRAME} has no caption but the files differ: ${JSON.stringify(noCaption)}`);

      // determinism: the same job renders to the same pixels
      for (const frame of [5, 60]) {
        assert.equal(sha(await rawFrame(join(out, "lesson.mp4"), frame)), sha(await rawFrame(join(second.outDir, "lesson.mp4"), frame)), `frame ${frame} differs between two renders of the same job`);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
