import { AbsoluteFill, random } from "remotion";
import { useGlobalFrame, useTokens } from "./tokens-context.js";

function rgba(hex: string, alpha: number): string {
  const channel = (start: number): number => Number.parseInt(hex.slice(start, start + 2), 16);
  return `rgba(${channel(1)}, ${channel(3)}, ${channel(5)}, ${alpha})`;
}

interface Blob {
  tone: "soft" | "accent" | "white";
  x: number;
  y: number;
  size: number;
  alpha: number;
  periodSeconds: number;
  drift: number;
}

const BLOBS: readonly Blob[] = [
  { tone: "soft", x: 0.16, y: 0.2, size: 0.7, alpha: 0.95, periodSeconds: 23, drift: 0.05 },
  { tone: "soft", x: 0.86, y: 0.82, size: 0.78, alpha: 0.8, periodSeconds: 29, drift: 0.06 },
  { tone: "accent", x: 0.7, y: 0.1, size: 0.5, alpha: 0.07, periodSeconds: 31, drift: 0.05 },
  { tone: "white", x: 0.42, y: 0.58, size: 0.55, alpha: 0.9, periodSeconds: 19, drift: 0.04 },
];

/**
 * The preset's soft lavender/white background: slow gradient blobs on the background colour. Drift follows the absolute
 * timeline frame, so two scenes crossfading (or a layer starting late) always show the same picture.
 */
export function Background() {
  const { canvas, color } = useTokens();
  const seconds = useGlobalFrame() / canvas.fps;
  const tones = { soft: color.softShadow, accent: color.accent, white: "#ffffff" };
  const reach = Math.max(canvas.width, canvas.height);
  return (
    <AbsoluteFill style={{ backgroundColor: color.background, overflow: "hidden" }}>
      {BLOBS.map((blob, index) => {
        const angle = (seconds / blob.periodSeconds) * Math.PI * 2 + random(`kit-background-${index}`) * Math.PI * 2;
        const size = blob.size * reach;
        const centerX = (blob.x + Math.sin(angle) * blob.drift) * canvas.width;
        const centerY = (blob.y + Math.cos(angle * 0.8) * blob.drift) * canvas.height;
        const tone = tones[blob.tone];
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
              background: `radial-gradient(circle, ${rgba(tone, blob.alpha)} 0%, ${rgba(tone, 0)} 68%)`,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
}
