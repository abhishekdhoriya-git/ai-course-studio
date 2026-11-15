import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseRenderJob, type RenderJob } from "../../core/job.js";
import { framesToMs } from "../../core/timeline-map.js";
import { ffmpeg } from "../../media/binaries.js";
import { scratchPath } from "../../media/paths.js";
import { UsageError } from "../../pairs/usage.js";
import type { Canvas } from "../../preset/resolve.js";
import { DEMO_CAPTIONS, DEMO_SCENES } from "../../remotion/graphics/demo-scenes.js";
import { kitRoot } from "../../render/bundle.js";
import { renderKitStill } from "../../render/still.js";

export const summary = "Write a demo job that exercises the explainer graphics (scratch/demo); --sheet also renders a contact sheet";

const USAGE = `Usage: npm run kit -- demo [--sheet] [--scale 0.5] [--canvas 1920x1080@30] [--only <id-prefix>[,<id-prefix>...]] [--columns 3] [--tile-width 640] [--out <sheet.png>]

Writes scratch/demo/job.json (+ narration.wav, a lavfi tone) with one scene per graphics prop set and bubble corner.
With --sheet it renders stills (default scale 0.5) and tiles them into scratch/demo/contact-sheet.png (or --out): one held frame per scene,
or the fractions of the scene length a scene lists in its "stills" (some during a reveal). --only keeps the scenes whose id starts with one of the prefixes.
`;

function parseCanvas(value: string): Canvas {
  const match = /^(\d+)x(\d+)@(\d+)$/.exec(value);
  if (match === null) throw new UsageError('--canvas must look like "1920x1080@30"');
  return { width: Number(match[1]), height: Number(match[2]), fps: Number(match[3]) };
}

export interface DemoJob {
  job: RenderJob;
  jobDir: string;
  jobFile: string;
  /** First frame of each scene (cuts only, so no overlaps) and its length. */
  starts: number[];
  durations: number[];
}

const DEFAULT_STILLS: readonly number[] = [0.85];

export async function buildDemoJob(canvas: Canvas): Promise<DemoJob> {
  const { fps } = canvas;
  const jobDir = scratchPath("demo");
  mkdirSync(jobDir, { recursive: true });
  const durations = DEMO_SCENES.map((scene) => Math.round(scene.seconds * fps));
  const starts = durations.map((_, index) => durations.slice(0, index).reduce((sum, value) => sum + value, 0));
  const totalFrames = durations.reduce((sum, value) => sum + value, 0);

  const layer = (layerId: string, kind: "presenter" | "graphic", componentId: string, props: Record<string, unknown>, durationInFrames: number, zIndex: number) => ({
    layerId,
    kind,
    source: { type: "component", componentId, props },
    startFrame: 0,
    durationInFrames,
    zIndex,
  });
  const scenes = DEMO_SCENES.map((scene, index) => {
    const d = durations[index] ?? 0;
    const start = starts[index] ?? 0;
    const full = scene.presenter === "full";
    const layers = [layer(`layer-${scene.sceneId}`, "graphic", scene.graphic.componentId, scene.graphic.props, d, full ? 2 : 1)];
    if (scene.presenter !== undefined) {
      const props = { mode: "placeholder", framing: full ? "full" : "bubble", ...(full ? {} : { bubbleCorner: scene.presenter }), narrationOffsetMs: framesToMs(start, fps) };
      layers.push(layer(`layer-${scene.sceneId}-presenter`, "presenter", "presenter", props, d, full ? 1 : 2));
    }
    return { sceneId: `scene-${scene.sceneId}`, durationInFrames: d, layers };
  });

  const seconds = totalFrames / fps + 0.3;
  const narration = join(jobDir, "narration.wav");
  await ffmpeg(["-y", "-f", "lavfi", "-i", `sine=frequency=150:sample_rate=24000:duration=${seconds.toFixed(2)}`, "-af", "tremolo=f=3.4:d=0.9,volume=0.5", "-ac", "1", "-c:a", "pcm_s16le", narration]);
  if (!existsSync(narration)) throw new Error("ffmpeg did not write the demo narration");

  const sceneCaptions = DEMO_SCENES.flatMap((scene, index) => {
    if (scene.caption === undefined) return [];
    const start = starts[index] ?? 0;
    const d = durations[index] ?? 0;
    return [{ startFrame: start + Math.round(d * 0.06), endFrame: start + Math.round(d * 0.97), lines: [...scene.caption] }];
  });
  const pages = [...DEMO_CAPTIONS.map((page) => ({ startFrame: Math.round(page.start * fps), endFrame: Math.round(page.end * fps), lines: page.lines })), ...sceneCaptions];
  const jobFile = join(jobDir, "job.json");
  const job = parseRenderJob({
    schema: "render-job.v1",
    jobId: "demo-graphics",
    presetPath: join(kitRoot, "presets", "ref-agents-course", "style-spec.json"),
    timeline: { schemaVersion: "scene-timeline.v1", timelineId: "demo-timeline", lessonId: "demo-lesson", format: "long-form", fps, width: canvas.width, height: canvas.height, scenes },
    captionPages: pages,
    audio: { narrationPath: "narration.wav", narrationDurationMs: Math.round(seconds * 1000), targetLufs: -16, truePeakDbtp: -1.5, lraMax: 11 },
    presenter: { mode: "placeholder", label: "PLACEHOLDER PRESENTER - not a real person" },
    provenance: { origin: "fixture", assets: [{ role: "narration", path: "narration.wav", source: "ffmpeg lavfi sine + tremolo (kit demo)", licence: "original, no third-party content" }] },
  });
  writeFileSync(jobFile, `${JSON.stringify(job, null, 2)}\n`);
  return { job, jobDir, jobFile, starts, durations };
}

function positive(value: string | undefined, fallback: number, name: string): number {
  const number = Number(value ?? fallback);
  if (!Number.isInteger(number) || number < 1 || number > 12) throw new UsageError(`${name} must be a whole number from 1 to 12`);
  return number;
}

export async function run(args: string[]): Promise<number> {
  try {
    const { values } = parseArgs({
      args,
      strict: true,
      options: { sheet: { type: "boolean" }, scale: { type: "string" }, canvas: { type: "string" }, only: { type: "string" }, columns: { type: "string" }, "tile-width": { type: "string" }, out: { type: "string" }, help: { type: "boolean", short: "h" } },
    });
    if (values.help === true) {
      process.stdout.write(USAGE);
      return 0;
    }
    const scale = Number(values.scale ?? "0.5");
    if (!Number.isFinite(scale) || scale <= 0 || scale > 4) throw new UsageError("--scale must be a number above 0 and at most 4");
    const columns = positive(values.columns, 3, "--columns");
    const tileWidth = Number(values["tile-width"] ?? "640");
    if (!Number.isInteger(tileWidth) || tileWidth < 160 || tileWidth > 1920) throw new UsageError("--tile-width must be a whole number from 160 to 1920");
    const prefixes = (values.only ?? "").split(",").map((part) => part.trim()).filter((part) => part !== "");
    const demo = await buildDemoJob(values.canvas === undefined ? { width: 1920, height: 1080, fps: 30 } : parseCanvas(values.canvas));
    process.stdout.write(`${demo.jobFile}\n  ${DEMO_SCENES.length} scenes, ${demo.durations.reduce((sum, value) => sum + value, 0)} frames\n`);
    if (values.sheet !== true) return 0;

    const picked = DEMO_SCENES.flatMap((scene, index) => (prefixes.length === 0 || prefixes.some((prefix) => scene.sceneId.startsWith(prefix)) ? [{ scene, index }] : []));
    if (picked.length === 0) throw new UsageError(`--only "${values.only ?? ""}" matches no demo scene`);
    const stills = join(demo.jobDir, "stills");
    mkdirSync(stills, { recursive: true });
    for (const file of readdirSync(stills)) if (file.endsWith(".png")) rmSync(join(stills, file));
    let count = 0;
    for (const { scene, index } of picked) {
      for (const fraction of scene.stills ?? DEFAULT_STILLS) {
        const frame = (demo.starts[index] ?? 0) + Math.round((demo.durations[index] ?? 1) * fraction);
        count += 1;
        await renderKitStill({ job: demo.job, jobDir: demo.jobDir, frame, out: join(stills, `still-${String(count).padStart(3, "0")}.png`), scale, captions: true });
        process.stdout.write(`  ${String(count).padStart(2, "0")} ${scene.sceneId} @${fraction}: frame ${frame}\n`);
      }
    }
    const sheet = values.out === undefined ? join(demo.jobDir, "contact-sheet.png") : resolve(values.out);
    await ffmpeg(["-y", "-framerate", "1", "-i", join(stills, "still-%03d.png"), "-vf", `scale=${tileWidth}:-1,tile=${columns}x${Math.ceil(count / columns)}`, "-frames:v", "1", sheet]);
    process.stdout.write(`${sheet}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    const code = (error as { code?: unknown } | null)?.code;
    const invalid = error instanceof UsageError || (error instanceof Error && error.name === "ZodError") || (typeof code === "string" && code.startsWith("ERR_PARSE_ARGS"));
    return invalid ? 2 : 1;
  }
}
