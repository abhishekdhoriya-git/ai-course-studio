/** A mono 16-bit little-endian PCM buffer wrapped in a WAV header. */
export function pcm16ToWav(pcm: Uint8Array, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export const pcm16Milliseconds = (pcm: Uint8Array, sampleRate: number): number => (pcm.length / 2 / sampleRate) * 1000;

export const silencePcm16 = (milliseconds: number, sampleRate: number): Buffer => Buffer.alloc(Math.max(0, Math.round((milliseconds / 1000) * sampleRate)) * 2);
