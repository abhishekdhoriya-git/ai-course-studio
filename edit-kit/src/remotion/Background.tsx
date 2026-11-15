import { AbsoluteFill, random } from "remotion";
import { isToneName } from "../catalog/props.js";
import { tonePalette } from "./graphics/tones.js";
import { useGlobalFrame, useTokens } from "./tokens-context.js";

function rgba(hex: string, alpha: number): string {
  const channel = (start: number): number => Number.parseInt(hex.slice(start, start + 2), 16);
  return `rgba(${channel(1)}, ${channel(3)}, ${channel(5)}, ${alpha})`;
}

interface Blob {
  x: number;
  y: number;
  size: number;
  periodSeconds: number;
  drift: number;
}

/** Position and drift of the three glows; their colours and strengths come from the scene's tone (graphics/tones.ts). */
const BLOBS: readonly Blob[] = [
  { x: 0.16, y: 0.8, size: 0.62, periodSeconds: 23, drift: 0.04 },
  { x: 0.86, y: 0.46, size: 0.49, periodSeconds: 29, drift: 0.05 },
  { x: 0.7, y: 0.1, size: 0.5, periodSeconds: 31, drift: 0.05 },
];

/**
 * The scene's own background: the tone's base colour with a few distinct, slowly drifting glows (the light tone is the preset's soft
 * lavender/white: about 86% base and 11% glow pixels in the reference). Each glow has a plateau, so it reads as a region, not as a
 * faint wash of the whole frame. Drift follows the absolute timeline frame, so two scenes crossfading (or a layer starting late)
 * always show the same picture, and nothing of the composition's global background shows through.
 */
export function Background({ tone }: { tone?: string | undefined }) {
  const { canvas, color } = useTokens();
  const palette = tonePalette(isToneName(tone) ? tone : undefined, color);
  const seconds = useGlobalFrame() / canvas.fps;
  const reach = Math.max(canvas.width, canvas.height);
  return (
    <AbsoluteFill style={{ backgroundColor: palette.base, overflow: "hidden" }}>
      {BLOBS.map((blob, index) => {
        const glow = palette.blobs[index];
        if (glow === undefined) return null;
        const angle = (seconds / blob.periodSeconds) * Math.PI * 2 + random(`kit-background-${index}`) * Math.PI * 2;
        const size = blob.size * reach;
        const centerX = (blob.x + Math.sin(angle) * blob.drift) * canvas.width;
        const centerY = (blob.y + Math.cos(angle * 0.8) * blob.drift) * canvas.height;
        return (
          <div
            key={index}
            style={{
              position: "absolute",
              left: centerX - size / 2,
              top: centerY - size / 2,
              width: size,
              height: size,
              borderRadius: "50%",
              background: `radial-gradient(circle, ${rgba(glow.color, glow.alpha)} 0%, ${rgba(glow.color, glow.alpha)} 18%, ${rgba(glow.color, glow.alpha * 0.75)} 32%, ${rgba(glow.color, glow.alpha * 0.32)} 52%, ${rgba(glow.color, 0)} 80%)`,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
}
