import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { parseContract } from "../contracts/registry.js";
import { sha256Hex } from "../core/canonical.js";
import { EXIT } from "../core/errors.js";
import { errorMessage } from "../core/redact.js";
import { SegmentClassesSchema, readText } from "./lesson.js";
import { CAPTION_WORDS_VERSION, buildEditInput, checkScenePlan, parseScenePlan, plannedCaptionWords, renderStoryboard, type CaptionWordsDocument } from "./storyboard.js";

const DEFAULT_LESSON_DIR = "courses/applied-ai-for-business/lessons/01-ai-ml-genai-in-plain-language";
const PRESET = "presets/ref-agents-course/style-spec.json";

export interface KitRun {
  status: number;
  stdout: string;
  stderr: string;
}

/** Runs one kit CLI command (cwd = the kit). Injectable so tests need neither Remotion nor the kit's node_modules. */
export type KitRunner = (kitDir: string, args: readonly string[], env: NodeJS.ProcessEnv) => KitRun;

export const defaultKitRunner: KitRunner = (kitDir, args, env) => {
  const result = spawnSync(process.execPath, [path.join(kitDir, "node_modules", "tsx", "dist", "cli.mjs"), path.join(kitDir, "src", "cli", "main.ts"), ...args], {
    cwd: kitDir,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? (result.error === undefined ? "" : String(result.error)) };
};

export interface TimelineCliIo {
  out(text: string): void;
  err(text: string): void;
  cwd: string;
  env: NodeJS.ProcessEnv;
  runKit?: KitRunner;
}

const USAGE = [
  "Usage: npx tsx scripts/build-timeline.ts [lessonDir] [--words <words.json>] [--kit <edit-kit dir>] [--out <dir>]",
  "",
  `Regenerates storyboard.md and scene-timeline.json (scene-timeline.v1, 1920x1080 at 30 fps) from the lesson's scene-plan.json (default ${DEFAULT_LESSON_DIR}).`,
  "The scene plan is checked first. The timeline comes from the edit-kit planner: with --words (a caption-words.v1 file from the kit's tts) it",
  "uses the measured narration timings (timelineId lesson-01-measured-<8 hex of the words file hash>); without it, timings planned from the script",
  "(timelineId lesson-01-planned). Intermediate files go under STUDIO_LOOP1_SCRATCH (default %LOCALAPPDATA%\\ai-course-studio), never into the repository.",
  "  --kit <dir>   the edit-kit folder (default ./edit-kit)",
  "  --out <dir>   where storyboard.md and scene-timeline.json are written (default: the lesson directory)",
  "Exit codes: 0 ok | 1 the plan has errors or the kit planner failed | 2 bad usage or input | 3 the edit-kit is not installed (storyboard.md is still written)",
].join("\n");

function summarise(result: { plan: number; frames: number; fps: number; mode: string }): string {
  return `Wrote scene-timeline.json (${result.mode}): ${result.plan} scenes, ${result.frames} frames (${(result.frames / result.fps).toFixed(1)} s at ${result.fps} fps).`;
}

export function runLessonTimeline(argv: readonly string[], io: TimelineCliIo): number {
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      options: { words: { type: "string" }, kit: { type: "string" }, out: { type: "string" }, help: { type: "boolean", short: "h" } },
      allowPositionals: true,
      strict: true,
    });
    if (values.help === true) {
      io.out(USAGE);
      return EXIT.ok;
    }
    if (positionals.length > 1) throw new Error("Expected at most one lesson directory");
    const lessonDir = path.resolve(io.cwd, positionals[0] ?? DEFAULT_LESSON_DIR);
    const kitDir = path.resolve(io.cwd, values.kit ?? "edit-kit");
    const outDir = path.resolve(io.cwd, values.out ?? lessonDir);

    const pkg = parseContract("lesson-package", JSON.parse(readText(path.join(lessonDir, "lesson-package.json"))));
    const classes = SegmentClassesSchema.parse(JSON.parse(readText(path.join(lessonDir, "segment-classes.json"))));
    const plan = parseScenePlan(JSON.parse(readText(path.join(lessonDir, "scene-plan.json"))));
    const issues = checkScenePlan(pkg, plan, classes);
    for (const issue of issues) (issue.severity === "error" ? io.err : io.out)(`${issue.severity === "error" ? "ERROR  " : "WARNING"} ${issue.code}: ${issue.message}`);
    if (issues.some((issue) => issue.severity === "error")) {
      io.err("The scene plan has errors; nothing was written.");
      return EXIT.failure;
    }

    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, "storyboard.md"), renderStoryboard(pkg, plan), "utf8");
    io.out(`Wrote storyboard.md: ${plan.beats.length} scenes, ${pkg.targetRuntimeSeconds} s of planned narration.`);

    const tsx = path.join(kitDir, "node_modules", "tsx", "dist", "cli.mjs");
    const main = path.join(kitDir, "src", "cli", "main.ts");
    const preset = path.join(kitDir, PRESET);
    const missing = [tsx, main, preset].filter((file) => !existsSync(file));
    if (missing.length > 0 && io.runKit === undefined) {
      io.err(`The scene timeline is pending: the edit-kit is not installed at ${kitDir} (missing ${missing.map((file) => path.relative(kitDir, file)).join(", ")}). Install it (see the README), then run this again.`);
      return EXIT.needsSetupOrInput;
    }

    let words: CaptionWordsDocument;
    let measured: string | undefined;
    if (values.words === undefined) {
      words = plannedCaptionWords(pkg, plan, classes);
    } else {
      const text = readText(path.resolve(io.cwd, values.words));
      const parsed = JSON.parse(text) as Partial<CaptionWordsDocument>;
      if (parsed.schema !== CAPTION_WORDS_VERSION || !Array.isArray(parsed.words) || !Array.isArray(parsed.beats)) throw new Error(`--words must be a ${CAPTION_WORDS_VERSION} file`);
      const found = parsed.beats.map((beat) => beat.beatId);
      const expected = plan.beats.map((beat) => beat.beatId);
      if (found.length !== expected.length || found.some((id, index) => id !== expected[index])) {
        throw new Error(`the beats in ${values.words} [${found.join(", ")}] must match the scene plan's beats [${expected.join(", ")}] in order`);
      }
      words = parsed as CaptionWordsDocument;
      measured = sha256Hex(text).slice(0, 8);
    }

    const scratch = io.env["STUDIO_LOOP1_SCRATCH"] ?? path.join(io.env["LOCALAPPDATA"] ?? path.join(os.homedir(), ".local", "share"), "ai-course-studio");
    const mode = measured === undefined ? "planned" : `measured-${measured}`;
    const work = path.join(scratch, "lesson-timeline", mode);
    const planDir = path.join(work, "plan");
    mkdirSync(planDir, { recursive: true });
    const inputId = `lesson-${String(pkg.order).padStart(2, "0")}`;
    writeFileSync(path.join(work, "words.json"), `${JSON.stringify(words, null, 2)}\n`, "utf8");
    writeFileSync(path.join(work, "edit-input.json"), `${JSON.stringify(buildEditInput(pkg, plan, { inputId, narrationPath: "narration.wav", wordsPath: "words.json", origin: "illustrative-sample" }), null, 2)}\n`, "utf8");

    const run = (io.runKit ?? defaultKitRunner)(kitDir, ["plan", "--input", path.join(work, "edit-input.json"), "--preset", preset, "--out", planDir], { ...io.env, STUDIO_LOOP1_SCRATCH: scratch });
    if (run.status !== 0) {
      io.err(`The kit planner failed (exit ${run.status}):\n${(run.stderr.trim() || run.stdout.trim()).trim()}`);
      return EXIT.failure;
    }
    for (const line of run.stdout.split(/\r?\n/)) if (/^(planned|warning:|caption exception)/.test(line)) io.out(`kit: ${line}`);

    const job = JSON.parse(readText(path.join(planDir, "job.json"))) as { timeline?: Record<string, unknown> };
    if (job.timeline === undefined) throw new Error("the kit's job.json has no timeline");
    const timeline = parseContract("scene-timeline", { ...job.timeline, timelineId: `${inputId}-${mode}`, lessonId: pkg.lessonId });
    writeFileSync(path.join(outDir, "scene-timeline.json"), `${JSON.stringify(timeline, null, 2)}\n`, "utf8");
    // A transition overlaps the end of the previous scene, so the runtime is the scene lengths minus the overlaps.
    const frames = timeline.scenes.reduce((sum, scene, index) => sum + scene.durationInFrames - (index === 0 ? 0 : (scene.transitionIn?.durationInFrames ?? 0)), 0);
    io.out(summarise({ plan: timeline.scenes.length, frames, fps: timeline.fps, mode: measured === undefined ? "planned timings" : "measured timings" }));
    return EXIT.ok;
  } catch (error) {
    io.err(`${errorMessage(error)}\nRun with --help for usage.`);
    return EXIT.invalidInput;
  }
}
