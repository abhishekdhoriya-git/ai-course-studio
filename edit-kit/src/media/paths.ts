import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Where renders, extracted frames, caches and blind pairs live. The repository sits in OneDrive, so media must never
 * be written next to the code. Override with STUDIO_LOOP1_SCRATCH.
 */
export function scratchRoot(): string {
  const override = process.env["STUDIO_LOOP1_SCRATCH"];
  if (override !== undefined && override !== "") return override;
  const localAppData = process.env["LOCALAPPDATA"];
  if (localAppData === undefined || localAppData === "") throw new Error("LOCALAPPDATA is not set; set STUDIO_LOOP1_SCRATCH to a local, non-synced folder");
  return join(localAppData, "ai-course-studio", "loop1");
}

/** Absolute path under the scratch root; the parent directory is created. */
export function scratchPath(...parts: string[]): string {
  const target = join(scratchRoot(), ...parts);
  mkdirSync(dirname(target), { recursive: true });
  return target;
}

/** The owner's reference video: analysed in place, never copied into the repository or the ledger. */
export const REFERENCE_VIDEO_PATH = "C:\\Users\\abdhoriy\\Downloads\\vidssave.com AI Agents Full Course_ Build, Deploy & Sell in 1 Hour! 360P.mp4";
export const REFERENCE_VIDEO_SHA256 = "db1e6f3a2cfe36d10e74f3b38a8ec4f943c57915013ad7c651411ffb72d18ecd";
