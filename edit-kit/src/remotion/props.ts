import type { RenderJob } from "../core/job.js";
import { PIP_CORNERS, type PipCorner, type PipRect, type ResolvedTokens } from "../preset/resolve.js";

export const COMPOSITION_ID = "Lesson";

/** Public-folder names (resolved with staticFile) or ready-made URLs. */
export interface LessonAssets {
  narrationSrc: string;
  musicSrc?: string;
  presenterClipSrc?: string;
}

/** ResolvedTokens with its pipRect() function replaced by the four rectangles, so the tokens survive JSON inputProps. */
export type SerializedTokens = Omit<ResolvedTokens, "pipRect"> & { pipRects: Record<PipCorner, PipRect> };

export type LessonProps = {
  job: RenderJob;
  tokens: SerializedTokens;
  assets: LessonAssets;
  /** 0..1 per frame of the whole timeline, computed in Node from the narration. */
  speechEnvelope: number[];
  captionsEnabled: boolean;
};

export function serializeTokens(tokens: ResolvedTokens): SerializedTokens {
  const { pipRect, ...rest } = tokens;
  const pipRects = Object.fromEntries(PIP_CORNERS.map((corner) => [corner, pipRect(corner)])) as Record<PipCorner, PipRect>;
  return { ...rest, pipRects };
}

export function hydrateTokens(tokens: SerializedTokens | ResolvedTokens): ResolvedTokens {
  if ("pipRect" in tokens) return tokens;
  const { pipRects, ...rest } = tokens;
  return { ...rest, pipRect: (corner: PipCorner) => pipRects[corner] };
}
