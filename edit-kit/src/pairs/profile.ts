import { ffmpeg, ffprobeJson } from "../media/binaries.js";

export interface VideoInfo {
  width: number;
  height: number;
  /** ffprobe fraction such as "25/1" or "30000/1001". */
  fps: string;
  bitrateKbps: number | null;
  colorSpace: string | null;
  colorPrimaries: string | null;
  colorTransfer: string | null;
  colorRange: string | null;
}

export interface AudioInfo {
  sampleRate: number;
  channels: number;
  bitrateKbps: number | null;
}

export interface SourceInfo {
  durationSec: number;
  video: VideoInfo | null;
  audio: AudioInfo | null;
}

function asNumber(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  return Number.isFinite(n) ? n : null;
}

function asTag(value: unknown): string | null {
  return typeof value === "string" && value !== "" && value !== "unknown" && value !== "unspecified" ? value : null;
}

function fractionValue(fraction: string): number {
  const [n, d] = fraction.split("/");
  const value = Number(n) / Number(d ?? "1");
  return Number.isFinite(value) ? value : 0;
}

export async function probeSource(path: string): Promise<SourceInfo> {
  const json = await ffprobeJson(path);
  const streams = Array.isArray(json["streams"]) ? (json["streams"] as Record<string, unknown>[]) : [];
  const format = (json["format"] ?? {}) as Record<string, unknown>;
  const videoStream = streams.find((s) => s["codec_type"] === "video" && (s["disposition"] as Record<string, unknown> | undefined)?.["attached_pic"] !== 1);
  const audioStream = streams.find((s) => s["codec_type"] === "audio");
  const durationSec = asNumber(format["duration"]) ?? asNumber(videoStream?.["duration"]) ?? 0;
  let video: VideoInfo | null = null;
  if (videoStream !== undefined) {
    const average = typeof videoStream["avg_frame_rate"] === "string" ? videoStream["avg_frame_rate"] : "0/0";
    const real = typeof videoStream["r_frame_rate"] === "string" ? videoStream["r_frame_rate"] : "0/0";
    const fps = fractionValue(average) > 0 ? average : fractionValue(real) > 0 ? real : "25/1";
    const bitrate = asNumber(videoStream["bit_rate"]);
    video = {
      width: asNumber(videoStream["width"]) ?? 0,
      height: asNumber(videoStream["height"]) ?? 0,
      fps,
      bitrateKbps: bitrate === null ? null : bitrate / 1000,
      colorSpace: asTag(videoStream["color_space"]),
      colorPrimaries: asTag(videoStream["color_primaries"]),
      colorTransfer: asTag(videoStream["color_transfer"]),
      colorRange: asTag(videoStream["color_range"]),
    };
  }
  let audio: AudioInfo | null = null;
  if (audioStream !== undefined) {
    const bitrate = asNumber(audioStream["bit_rate"]);
    audio = { sampleRate: asNumber(audioStream["sample_rate"]) ?? 44100, channels: asNumber(audioStream["channels"]) ?? 2, bitrateKbps: bitrate === null ? null : bitrate / 1000 };
  }
  return { durationSec, video, audio };
}

/** The one delivery profile both sides of a pair pass through; derived from the reference so it is the reference's own. */
export interface PairProfile {
  width: number;
  height: number;
  fps: string;
  fpsValue: number;
  videoKbps: number;
  maxrateKbps: number;
  bufsizeKbps: number;
  audioRate: number;
  audioChannels: number;
  audioKbps: number;
  colorMatrix: "bt709" | "bt601";
  /** Stream colour tags to write; null when the reference carries none, so ours stays untagged too. */
  tags: { space: string; primaries: string; trc: string; range: string } | null;
}

function evenAtLeast(value: number, floor: number): number {
  return Math.max(floor, Math.round(value / 2) * 2);
}

export function matrixOf(colorSpace: string | null, height: number): "bt709" | "bt601" | "bt2020" {
  if (colorSpace === "bt709") return "bt709";
  if (colorSpace === "smpte170m" || colorSpace === "bt470bg") return "bt601";
  if (colorSpace !== null && colorSpace.startsWith("bt2020")) return "bt2020";
  return height >= 720 ? "bt709" : "bt601";
}

export function deriveProfile(reference: SourceInfo): PairProfile {
  const video = reference.video;
  const audio = reference.audio;
  const width = video !== null && video.width > 0 ? evenAtLeast(video.width, 16) : 640;
  const height = video !== null && video.height > 0 ? evenAtLeast(video.height, 16) : 360;
  const fps = video?.fps ?? "25/1";
  const fpsValue = fractionValue(fps) || 25;
  const videoKbps = Math.max(16, Math.round(video?.bitrateKbps ?? 72));
  const maxrateKbps = Math.max(150, videoKbps * 4);
  const matrix = matrixOf(video?.colorSpace ?? null, height);
  const space = video?.colorSpace ?? null;
  return {
    width,
    height,
    fps,
    fpsValue,
    videoKbps,
    maxrateKbps,
    bufsizeKbps: maxrateKbps,
    audioRate: audio?.sampleRate ?? 44100,
    audioChannels: Math.min(2, audio?.channels ?? 2),
    audioKbps: Math.max(16, Math.round(audio?.bitrateKbps ?? 48)),
    colorMatrix: matrix === "bt709" ? "bt709" : "bt601",
    tags: space === null ? null : { space, primaries: video?.colorPrimaries ?? space, trc: video?.colorTransfer ?? space, range: video?.colorRange ?? "tv" },
  };
}

/**
 * Transcodes `[startSec, startSec + durationSec)` of a source once into the pair profile (scale with lanczos, setsar=1,
 * the reference frame rate, yuv420p, x264 Main at the reference bitrate with a small VBV buffer, low-bitrate AAC).
 * The output starts at 0, so source time t maps to `t - startSec`.
 */
export async function transcodeToProfile(input: string, source: SourceInfo, startSec: number, durationSec: number, profile: PairProfile, output: string): Promise<void> {
  const sourceMatrix = matrixOf(source.video?.colorSpace ?? null, source.video?.height ?? profile.height);
  const sourceRange = source.video?.colorRange === "pc" || source.video?.colorRange === "jpeg" ? "full" : "limited";
  const filters = [
    `fps=${profile.fps}`,
    `scale=${profile.width}:${profile.height}:flags=lanczos+accurate_rnd+full_chroma_int:in_color_matrix=${sourceMatrix}:in_range=${sourceRange}:out_color_matrix=${profile.colorMatrix}:out_range=limited`,
    "setsar=1",
    "format=yuv420p",
  ].join(",");
  // A still image is looped for `durationSec` at the profile frame rate, then encoded exactly like video.
  const looped = /\.(png|jpe?g)$/i.test(input);
  const args = looped
    ? ["-y", "-loop", "1", "-framerate", profile.fps, "-t", durationSec.toFixed(3), "-i", input, "-map", "0:v:0"]
    : ["-y", "-ss", startSec.toFixed(3), "-t", durationSec.toFixed(3), "-i", input, "-map", "0:v:0"];
  if (source.audio !== null) args.push("-map", "0:a:0");
  args.push(
    "-vf", filters,
    "-c:v", "libx264", "-profile:v", "main", "-level:v", "3.0", "-preset", "slow",
    "-b:v", `${profile.videoKbps}k`, "-maxrate", `${profile.maxrateKbps}k`, "-bufsize", `${profile.bufsizeKbps}k`,
    "-g", "250", "-keyint_min", "25", "-bf", "2",
  );
  if (profile.tags !== null) args.push("-colorspace", profile.tags.space, "-color_primaries", profile.tags.primaries, "-color_trc", profile.tags.trc, "-color_range", profile.tags.range);
  if (source.audio !== null) args.push("-c:a", "aac", "-b:a", `${profile.audioKbps}k`, "-ar", String(profile.audioRate), "-ac", String(profile.audioChannels));
  args.push("-map_metadata", "-1", "-sn", "-dn", output);
  await ffmpeg(args);
}
