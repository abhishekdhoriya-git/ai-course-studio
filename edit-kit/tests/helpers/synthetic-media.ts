import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ffmpeg } from "../../src/media/binaries.js";

/** Tiny synthetic clips for the analyzer tests, generated with ffmpeg lavfi into os.tmpdir(). */

export function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

const SIZE = "320x180";
const X264 = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-r", "25"];

/** Four unrelated test patterns of 1.2, 1.6, 0.8 and 1.0 s: hard cuts at frames 30, 70 and 90 (25 fps). */
export async function makeCutClip(path: string): Promise<{ cutFrames: number[]; fps: number }> {
  await ffmpeg([
    "-y",
    "-f", "lavfi", "-i", `testsrc2=size=${SIZE}:rate=25:duration=1.2`,
    "-f", "lavfi", "-i", `smptebars=size=${SIZE}:rate=25:duration=1.6`,
    "-f", "lavfi", "-i", `rgbtestsrc=size=${SIZE}:rate=25:duration=0.8`,
    "-f", "lavfi", "-i", `testsrc=size=${SIZE}:rate=25:duration=1.0`,
    "-filter_complex", "[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0[v]",
    "-map", "[v]", ...X264, path,
  ]);
  return { cutFrames: [30, 70, 90], fps: 25 };
}

/** Two patterns joined by a 0.6 s (15 frame) linear cross-fade starting at 1.4 s (frame 35). */
export async function makeCrossfadeClip(path: string): Promise<{ startFrame: number; lengthFrames: number }> {
  await ffmpeg([
    "-y",
    "-f", "lavfi", "-i", `testsrc2=size=${SIZE}:rate=25:duration=2.0`,
    "-f", "lavfi", "-i", `rgbtestsrc=size=${SIZE}:rate=25:duration=2.0`,
    "-filter_complex", "[0:v][1:v]xfade=transition=fade:duration=0.6:offset=1.4[v]",
    "-map", "[v]", ...X264, path,
  ]);
  return { startFrame: 35, lengthFrames: 15 };
}

/** Stereo 1 kHz sine, 0.1 amplitude (-20 dBFS peak in both channels => -20 LUFS), 5 s. */
export async function makeToneClip(path: string): Promise<{ expectedLufs: number; durationS: number }> {
  await ffmpeg(["-y", "-f", "lavfi", "-i", "aevalsrc=0.1*sin(2*PI*1000*t)|0.1*sin(2*PI*1000*t):s=48000:d=5", "-c:a", "pcm_s16le", path]);
  return { expectedLufs: -20, durationS: 5 };
}

/** Tone 1.0 s, silence 0.8 s, tone 1.2 s, silence 0.5 s, tone 1.0 s. */
export async function makeGapClip(path: string): Promise<{ silences: [number, number][]; durationS: number }> {
  const tone = (d: number): string[] => ["-f", "lavfi", "-i", `aevalsrc=0.1*sin(2*PI*1000*t)|0.1*sin(2*PI*1000*t):s=48000:d=${d}`];
  const quiet = (d: number): string[] => ["-f", "lavfi", "-i", `aevalsrc=0|0:s=48000:d=${d}`];
  await ffmpeg(["-y", ...tone(1.0), ...quiet(0.8), ...tone(1.2), ...quiet(0.5), ...tone(1.0), "-filter_complex", "[0:a][1:a][2:a][3:a][4:a]concat=n=5:v=0:a=1[a]", "-map", "[a]", "-c:a", "pcm_s16le", path]);
  return {
    silences: [
      [1.0, 1.8],
      [3.0, 3.5],
    ],
    durationS: 4.5,
  };
}

/** One 640x360 RGB frame: dark background, optionally a 2-line light caption band near the bottom centre. */
export async function makeCaptionFrame(kind: "caption" | "plain" | "text-dense"): Promise<{ rgb: Uint8Array; width: number; height: number }> {
  const width = 640;
  const height = 360;
  const boxes: string[] = [];
  const line = (y: number, x0 = 130, count = 30): void => {
    for (let k = 0; k < count; k++) boxes.push(`drawbox=x=${x0 + k * 12}:y=${y}:w=4:h=14:color=white:t=fill`);
  };
  if (kind === "caption") {
    boxes.push("drawbox=x=120:y=300:w=420:h=46:color=black@0.7:t=fill");
    line(308);
    line(326);
  } else if (kind === "text-dense") {
    for (let y = 150; y <= 340; y += 22) line(y, 60, 45);
  }
  const chain = ["color=c=0x203040:s=640x360:d=0.1", ...boxes].join(",");
  const result = await ffmpeg(["-y", "-f", "lavfi", "-i", chain, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"]);
  return { rgb: new Uint8Array(result.stdout.buffer, result.stdout.byteOffset, result.stdout.byteLength), width, height };
}
