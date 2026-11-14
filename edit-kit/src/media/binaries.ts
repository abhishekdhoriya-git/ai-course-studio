import { spawn, type ChildProcessByStdio, type SpawnOptionsWithoutStdio } from "node:child_process";
import { createRequire } from "node:module";
import type { Readable } from "node:stream";

const require = createRequire(import.meta.url);
const ffmpegStatic = require("ffmpeg-static") as string | null;
const ffprobeStatic = require("ffprobe-static") as { path: string };

/**
 * Project-local media binaries (ffmpeg-static 6.1.1 essentials build: ebur128, loudnorm, silencedetect, scdet,
 * select, astats, sidechaincompress, libx264, aac; ffprobe-static is the older ffprobe 4.0.2). Nothing is installed
 * system-wide and nothing here depends on Remotion's own trimmed ffmpeg.
 */
if (ffmpegStatic === null) throw new Error("ffmpeg-static has no binary for this platform");
export const ffmpegPath: string = ffmpegStatic;
export const ffprobePath: string = ffprobeStatic.path;

export interface RunOptions {
  input?: Buffer | string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Abort when stdout grows past this many bytes (default 256 MiB) so a mistake cannot exhaust memory. */
  maxStdoutBytes?: number;
}

export interface RunResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

/** Runs a binary to completion and captures stdout as bytes and stderr as text. Never throws on a non-zero exit. */
export function run(command: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const spawnOptions: SpawnOptionsWithoutStdio = { windowsHide: true };
    if (options.cwd !== undefined) spawnOptions.cwd = options.cwd;
    if (options.env !== undefined) spawnOptions.env = options.env;
    const child = spawn(command, [...args], spawnOptions);
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const limit = options.maxStdoutBytes ?? 256 * 1024 * 1024;
    let size = 0;
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        child.kill();
        reject(new Error(`${command} produced more than ${limit} bytes on stdout`));
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr).toString("utf8") }));
    if (options.input !== undefined) child.stdin.end(options.input);
    else child.stdin.end();
  });
}

/** Runs ffmpeg with `-hide_banner -nostdin`; throws with the stderr tail when it exits non-zero. */
export async function ffmpeg(args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
  const result = await run(ffmpegPath, ["-hide_banner", "-nostdin", ...args], options);
  if (result.code !== 0) throw new Error(`ffmpeg exited ${result.code}: ${result.stderr.split(/\r?\n/).slice(-12).join("\n")}`);
  return result;
}

/** Streams ffmpeg stdout (e.g. `-f rawvideo -pix_fmt rgb24 -`) without buffering it all. The caller consumes `stdout`. */
export function spawnFfmpeg(args: readonly string[]): ChildProcessByStdio<null, Readable, Readable> {
  return spawn(ffmpegPath, ["-hide_banner", "-nostdin", ...args], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
}

export async function ffprobeJson(file: string): Promise<Record<string, unknown>> {
  const result = await run(ffprobePath, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file]);
  if (result.code !== 0) throw new Error(`ffprobe exited ${result.code}: ${result.stderr.trim()}`);
  return JSON.parse(result.stdout.toString("utf8")) as Record<string, unknown>;
}
