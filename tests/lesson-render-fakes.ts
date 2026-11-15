import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseContract } from "../src/contracts/registry.js";
import { type CommandRunner } from "../src/jobs/lesson-render.js";
import { SegmentClassesSchema } from "../src/lesson/lesson.js";
import { parseScenePlan, plannedCaptionWords } from "../src/lesson/storyboard.js";
import { tempDir } from "./helpers.js";

export const LESSON_DIR = path.resolve(import.meta.dirname, "..", "courses", "applied-ai-for-business", "lessons", "01-ai-ml-genai-in-plain-language");
export const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));
export const pkg = parseContract("lesson-package", readJson(path.join(LESSON_DIR, "lesson-package.json")));
export const plan = parseScenePlan(readJson(path.join(LESSON_DIR, "scene-plan.json")));
export const classes = SegmentClassesSchema.parse(readJson(path.join(LESSON_DIR, "segment-classes.json")));
export const words = plannedCaptionWords(pkg, plan, classes);
const wordsOfLesson = words;

const stamp = (value: number, separator: string): string => {
  const ms = Math.round(value);
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)}${separator}${String(ms % 1000).padStart(3, "0")}`;
};

/** Captions the way a correct renderer would write them: seven words a cue, each cue on its words. `delayMs` makes them late. */
function captions(delayMs: number, kind: "srt" | "vtt", words: typeof wordsOfLesson = wordsOfLesson): string {
  const cues: string[] = [];
  for (let at = 0; at < words.words.length; at += 7) {
    const group = words.words.slice(at, at + 7);
    const first = group[0];
    const last = group.at(-1);
    if (first === undefined || last === undefined) continue;
    const separator = kind === "srt" ? "," : ".";
    const timing = `${stamp(first.startMs + delayMs, separator)} --> ${stamp(last.endMs + delayMs + 200, separator)}`;
    cues.push(`${kind === "srt" ? `${cues.length + 1}\n` : ""}${timing}\n${group.map((word) => word.text).join(" ")}`);
  }
  return `${kind === "vtt" ? "WEBVTT\n\n" : ""}${cues.join("\n\n")}\n`;
}

export function timelineOf(words: typeof wordsOfLesson = wordsOfLesson) {
  const scenes = plan.beats.map((beat, index) => {
    const start = words.beats[index]?.startMs ?? 0;
    const end = words.beats[index + 1]?.startMs ?? words.durationMs + 1500;
    const frames = Math.max(Math.round(((end - start) * 30) / 1000), 150);
    const props = JSON.parse(
      JSON.stringify({
        heading: beat.headline ?? beat.rings?.heading,
        subtitle: beat.subtitle,
        lines: beat.lines,
        cards: beat.cards,
        lowerThird: beat.lowerThird,
        rings: beat.rings?.rings,
        chips: beat.rings?.chips,
        steps: beat.rings?.steps.map((step) => ({ note: step.note })),
      }),
    ) as Record<string, unknown>;
    return {
      sceneId: `scene-${index}`,
      durationInFrames: frames,
      layers: [
        { layerId: "graphic", kind: "graphic", source: { type: "component", componentId: "statement-lines", props }, startFrame: 0, durationInFrames: frames },
        { layerId: "presenter", kind: "presenter", source: { type: "component", componentId: "presenter", props: { label: "Placeholder presenter - not a real person" } }, startFrame: 0, durationInFrames: frames },
      ],
    };
  });
  return { schemaVersion: "scene-timeline.v1", timelineId: "placeholder", lessonId: "placeholder", format: "long-form", fps: 30, width: 1920, height: 1080, scenes };
}

interface Call {
  command: string;
  args: string[];
  cwd: string;
  scratch: string | undefined;
}

/** A stand-in for the edit-kit and the Windows voices: it writes the files the real commands would, and records every call. */
export function fakeMachine(options: { voices?: string[]; captionDelayMs?: () => number } = {}) {
  const calls: Call[] = [];
  let current = wordsOfLesson;
  const voices = options.voices ?? ["Microsoft David Desktop", "Microsoft Zira Desktop"];
  const run: CommandRunner = async (command, args, { cwd, env }) => {
    calls.push({ command, args: [...args], cwd, scratch: env["STUDIO_LOOP1_SCRATCH"] });
    if (command.includes("powershell") || command.includes("pwsh")) return command === "powershell.exe" ? { status: 0, stdout: voices.join("\r\n"), stderr: "" } : { status: 1, stdout: "", stderr: "not found" };
    const [, , kitCommand, ...rest] = args;
    const flag = new Map<string, string>();
    for (let at = 0; at < rest.length; at += 2) flag.set((rest[at] ?? "").replace(/^--/, ""), rest[at + 1] ?? "");
    const out = flag.get("out") ?? flag.get("render") ?? "";
    switch (kitCommand) {
      case "tts":
        mkdirSync(out, { recursive: true });
        writeFileSync(path.join(out, "narration.wav"), "RIFF placeholder narration");
        writeFileSync(path.join(out, "words.json"), JSON.stringify(words));
        break;
      case "music":
        mkdirSync(path.dirname(out), { recursive: true });
        writeFileSync(out, "RIFF placeholder music bed");
        break;
      case "plan": {
        const spoken = path.join(path.dirname(flag.get("input") ?? ""), "words.json");
        if (existsSync(spoken)) current = JSON.parse(readFileSync(spoken, "utf8")) as typeof wordsOfLesson;
        mkdirSync(out, { recursive: true });
        writeFileSync(path.join(out, "job.json"), JSON.stringify({ schema: "render-job.v1", jobId: "lesson-01", timeline: timelineOf(current), audio: { narrationDurationMs: current.durationMs } }));
        break;
      }
      case "render": {
        const delay = options.captionDelayMs?.() ?? 0;
        writeFileSync(path.join(out, "lesson.mp4"), "placeholder captioned mp4");
        writeFileSync(path.join(out, "lesson.clean.mp4"), "placeholder clean master");
        writeFileSync(path.join(out, "lesson.srt"), captions(delay, "srt", current));
        writeFileSync(path.join(out, "lesson.vtt"), captions(delay, "vtt", current));
        writeFileSync(
          path.join(out, "render-result.json"),
          JSON.stringify({
            schemaVersion: "render-result.v1",
            renderId: "render-0123456789abcdef",
            planArtifactId: "a".repeat(64),
            outputArtifactId: "b".repeat(64),
            durationSeconds: (current.durationMs + 1500) / 1000,
            sourceOrigins: ["illustrative-sample"],
            checks: [{ name: "duration", passed: true }],
            createdAt: "2026-01-01T00:00:00.000Z",
          }),
        );
        break;
      }
      case "check":
        writeFileSync(path.join(out, "checks.json"), JSON.stringify([{ name: "loudness", passed: true, detail: "-16.0 LUFS" }, { name: "duration", passed: true, detail: "within 1.5 s" }]));
        break;
    }
    return { status: 0, stdout: "", stderr: "" };
  };
  const kitCommands = (): string[] => calls.filter((call) => !call.command.includes("powershell") && !call.command.includes("pwsh")).map((call) => call.args[2] ?? "");
  return { run, calls, kitCommands };
}

export function fakeKit(): string {
  const dir = tempDir("fake-kit-");
  for (const [file, text] of [["node_modules/tsx/dist/cli.mjs", ""], ["src/cli/main.ts", ""], ["presets/ref-agents-course/style-spec.json", '{"presetId":"test-preset"}']] as const) {
    const target = path.join(dir, ...file.split("/"));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  return dir;
}

