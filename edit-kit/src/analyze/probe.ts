import { statSync } from "node:fs";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { ffprobeJson } from "../media/binaries.js";

export interface VideoFacts {
  codec: string;
  profile: string | null;
  width: number;
  height: number;
  pixFmt: string | null;
  fps: number;
  fpsRational: string;
  frameCount: number | null;
  durationS: number | null;
  bitrateKbps: number | null;
  colorSpace: string | null;
  colorRange: string | null;
  colorTransfer: string | null;
}

export interface AudioFacts {
  codec: string;
  profile: string | null;
  sampleRate: number;
  channels: number;
  channelLayout: string | null;
  bitrateKbps: number | null;
  durationS: number | null;
}

export interface ProbeFacts {
  fileName: string;
  sizeBytes: number;
  container: string;
  durationS: number;
  bitrateKbps: number | null;
  video: VideoFacts;
  audio: AudioFacts | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function parseRational(text: string | null): number | null {
  if (text === null) return null;
  const [numerator, denominator] = text.split("/");
  const n = Number(numerator);
  const d = denominator === undefined ? 1 : Number(denominator);
  return Number.isFinite(n) && Number.isFinite(d) && d !== 0 ? n / d : null;
}

function kbps(bitsPerSecond: unknown): number | null {
  const value = asNumber(bitsPerSecond);
  return value === null ? null : Math.round((value / 1000) * 10) / 10;
}

export async function probeFile(file: string): Promise<ProbeFacts> {
  const json = await ffprobeJson(file);
  const streams = Array.isArray(json["streams"]) ? (json["streams"] as unknown[]).map(asRecord) : [];
  const format = asRecord(json["format"]);
  const videoStream = streams.find((s) => s["codec_type"] === "video" && asRecord(s["disposition"])["attached_pic"] !== 1);
  if (videoStream === undefined) throw new Error(`no video stream in ${file}`);
  const audioStream = streams.find((s) => s["codec_type"] === "audio");

  const rFrame = asString(videoStream["r_frame_rate"]);
  const avgFrame = asString(videoStream["avg_frame_rate"]);
  const avg = parseRational(avgFrame);
  const useAvg = avg !== null && avg > 0;
  const fps = (useAvg ? avg : parseRational(rFrame)) ?? 25;
  const fpsRational = (useAvg ? avgFrame : rFrame) ?? "25/1";

  const formatDuration = asNumber(format["duration"]);
  const videoDuration = asNumber(videoStream["duration"]);
  const durationS = formatDuration ?? videoDuration;
  if (durationS === null || durationS <= 0) throw new Error(`cannot determine duration of ${file}`);

  const video: VideoFacts = {
    codec: asString(videoStream["codec_name"]) ?? "unknown",
    profile: asString(videoStream["profile"]),
    width: asNumber(videoStream["width"]) ?? 0,
    height: asNumber(videoStream["height"]) ?? 0,
    pixFmt: asString(videoStream["pix_fmt"]),
    fps,
    fpsRational,
    frameCount: asNumber(videoStream["nb_frames"]),
    durationS: videoDuration,
    bitrateKbps: kbps(videoStream["bit_rate"]),
    colorSpace: asString(videoStream["color_space"]),
    colorRange: asString(videoStream["color_range"]),
    colorTransfer: asString(videoStream["color_transfer"]),
  };

  const audio: AudioFacts | null =
    audioStream === undefined
      ? null
      : {
          codec: asString(audioStream["codec_name"]) ?? "unknown",
          profile: asString(audioStream["profile"]),
          sampleRate: asNumber(audioStream["sample_rate"]) ?? 0,
          channels: asNumber(audioStream["channels"]) ?? 0,
          channelLayout: asString(audioStream["channel_layout"]),
          bitrateKbps: kbps(audioStream["bit_rate"]),
          durationS: asNumber(audioStream["duration"]),
        };

  return {
    fileName: file.split(/[\\/]/).pop() ?? file,
    sizeBytes: statSync(file).size,
    container: asString(format["format_name"]) ?? "unknown",
    durationS,
    bitrateKbps: kbps(format["bit_rate"]),
    video,
    audio,
  };
}

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(file);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

/** YUV->RGB matrix to request from swscale: trust the stream tag, otherwise guess from the height. */
export function colorMatrixFor(video: VideoFacts): "bt709" | "bt601" {
  const tag = video.colorSpace?.toLowerCase() ?? "";
  if (tag === "bt709") return "bt709";
  if (tag === "smpte170m" || tag === "bt470bg") return "bt601";
  return video.height >= 720 ? "bt709" : "bt601";
}
