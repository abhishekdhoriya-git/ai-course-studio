import { useMemo, type CSSProperties } from "react";
import { Easing, useCurrentFrame } from "remotion";
import { icons, type LucideIcon } from "lucide-react";
import { splitAccentText } from "../../catalog/props.js";
import type { ResolvedTokens } from "../../preset/resolve.js";
import { useLayerInfo, useTokens } from "../tokens-context.js";
import { clearRegions, pipCorner, revealProgress, type CatalogCorner, type Rect } from "./layout.js";

/** Eased 0..1 entrance progress for a child that starts at `start` (layer-local frames); the easing is the preset's bezier. */
export function useReveal(): (start: number, duration?: number) => number {
  const frame = useCurrentFrame();
  const { motion } = useTokens();
  const ease = useMemo(() => Easing.bezier(...motion.easing.bezier), [motion.easing.bezier]);
  return (start, duration = motion.entranceFrames) => ease(revealProgress(frame, start, duration));
}

export const useLayerFrames = (): number | undefined => useLayerInfo()?.durationInFrames;

export interface ClearArea {
  tokens: ResolvedTokens;
  gap: number;
  /** Candidate areas inside the safe rectangle that keep clear of the presenter bubble (just the safe rectangle without `avoidCorner`). */
  regions: Rect[];
}
export function useClearArea(avoidCorner: CatalogCorner | undefined): ClearArea {
  const tokens = useTokens();
  const gap = Math.round(tokens.canvas.width * 0.02);
  const bubble = avoidCorner === undefined ? undefined : tokens.pipRect(pipCorner(avoidCorner));
  return { tokens, gap, regions: clearRegions(tokens.safe.rect, bubble, gap) };
}

/** Entrance style: fade + short rise (+ optional scale). Returns nothing once finished so the held frame is untransformed and crisp. */
export function rise(progress: number, distance: number, scaleFrom = 1): CSSProperties {
  if (progress >= 1) return {};
  const scale = scaleFrom === 1 ? "" : ` scale(${(scaleFrom + (1 - scaleFrom) * progress).toFixed(4)})`;
  return { opacity: progress, transform: `translateY(${((1 - progress) * distance).toFixed(2)}px)${scale}` };
}

export const crispText: CSSProperties = {
  margin: 0,
  WebkitFontSmoothing: "antialiased",
  textRendering: "geometricPrecision",
  fontKerning: "normal",
  overflowWrap: "anywhere",
  hyphens: "none",
};

/** `**word**` runs in the accent colour, the rest inherits. */
export function AccentRuns({ text, accent }: { text: string; accent: string }) {
  return (
    <>
      {splitAccentText(text).map((run, index) => (
        <span key={index} style={run.accent ? { color: accent } : undefined}>
          {run.text}
        </span>
      ))}
    </>
  );
}

const FALLBACK_ICON = "Sparkles";

/** A lucide icon by its kebab-case name ("file-text"); unknown names get a safe fallback glyph instead of failing the render. */
export function iconFor(name: string | undefined): LucideIcon | undefined {
  if (name === undefined) return undefined;
  const table = icons as unknown as Record<string, LucideIcon | undefined>;
  const key = name
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
  return table[key] ?? table[FALLBACK_ICON];
}

export function Icon({ name, size, color }: { name: string; size: number; color: string }) {
  const Glyph = iconFor(name);
  return Glyph === undefined ? null : <Glyph size={size} color={color} strokeWidth={2.1} />;
}
