import { ffmpegPath, run } from "../media/binaries.js";

export interface PcmAudio {
  sampleRate: number;
  channels: number;
  /** Interleaved 16-bit samples. */
  samples: Int16Array;
}

export function readWavPcm16(buffer: Buffer): PcmAudio {
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") throw new Error("not a RIFF/WAVE file");
  let offset = 12;
  let sampleRate = 0;
  let channels = 0;
  let bits = 0;
  let tag = 0;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt ") {
      tag = buffer.readUInt16LE(body);
      channels = buffer.readUInt16LE(body + 2);
      sampleRate = buffer.readUInt32LE(body + 4);
      bits = buffer.readUInt16LE(body + 14);
    } else if (id === "data") {
      if (tag !== 1 || bits !== 16) throw new Error(`unsupported WAV (format ${tag}, ${bits} bits); expected 16-bit PCM`);
      const count = Math.floor(Math.min(size, buffer.length - body) / 2);
      const samples = new Int16Array(count);
      for (let i = 0; i < count; i++) samples[i] = buffer.readInt16LE(body + i * 2);
      return { sampleRate, channels, samples };
    }
    offset = body + size + (size & 1);
  }
  throw new Error("WAV has no data chunk");
}

/** A bare 44-byte-header PCM WAV (no LIST/INFO chunk), so equal samples always give equal bytes. */
export function writeWavPcm16(samples: Int16Array, sampleRate: number, channels = 1): Buffer {
  const dataBytes = samples.length * 2;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataBytes, 40);
  const body = Buffer.alloc(dataBytes);
  for (let i = 0; i < samples.length; i++) body.writeInt16LE(samples[i] ?? 0, i * 2);
  return Buffer.concat([header, body]);
}

/** Resamples mono 16-bit audio with ffmpeg's swr and returns exactly round(n * toRate / fromRate) samples. */
export async function resampleMono16(samples: Int16Array, fromRate: number, toRate: number): Promise<Int16Array> {
  const input = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) input.writeInt16LE(samples[i] ?? 0, i * 2);
  const result = await run(ffmpegPath, ["-hide_banner", "-f", "s16le", "-ar", String(fromRate), "-ac", "1", "-i", "pipe:0", "-f", "s16le", "-ar", String(toRate), "-ac", "1", "pipe:1"], { input });
  if (result.code !== 0) throw new Error(`ffmpeg resample failed: ${result.stderr.split(/\r?\n/).slice(-6).join("\n")}`);
  const wanted = Math.round((samples.length * toRate) / fromRate);
  const out = new Int16Array(wanted);
  const have = Math.min(wanted, result.stdout.length >> 1);
  for (let i = 0; i < have; i++) out[i] = result.stdout.readInt16LE(i * 2);
  return out;
}

/** RMS level in dBFS of consecutive `hopMs` frames (floor -120). */
export function frameLevelsDb16(samples: Int16Array, sampleRate: number, hopMs: number): number[] {
  const size = Math.round((sampleRate * hopMs) / 1000);
  const levels: number[] = [];
  for (let offset = 0; offset + size <= samples.length; offset += size) {
    let sum = 0;
    for (let i = 0; i < size; i++) {
      const v = (samples[offset + i] ?? 0) / 32768;
      sum += v * v;
    }
    levels.push(10 * Math.log10(Math.max(sum / size, 1e-12)));
  }
  return levels;
}

/** Times (ms) where the level rises to `thresholdDb` after at least `quietMs` below it (the start counts as quiet). */
export function energyOnsets(levels: readonly number[], hopMs: number, thresholdDb: number, quietMs: number): number[] {
  const onsets: number[] = [];
  let quiet = Number.POSITIVE_INFINITY;
  levels.forEach((level, i) => {
    if (level >= thresholdDb) {
      if (quiet >= quietMs) onsets.push(i * hopMs);
      quiet = 0;
    } else quiet += hopMs;
  });
  return onsets;
}
