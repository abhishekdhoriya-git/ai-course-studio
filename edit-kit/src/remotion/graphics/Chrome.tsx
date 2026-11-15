import { useMemo } from "react";
import { isToneName } from "../../catalog/props.js";
import { useTokens } from "../tokens-context.js";
import { crispText, rise, useClearArea, useReveal } from "./common.js";
import { pipCorner, type CatalogCorner } from "./layout.js";
import { kickerMetrics, kickerRect, tonePalette, trimTop, type KickerMetrics, type TonePalette } from "./tones.js";

/** What the four graphic components share: the scene tone, the kicker label and the bubble corner to keep clear. */
export interface SceneLook {
  tone?: string | undefined;
  kicker?: string | undefined;
  avoidCorner?: CatalogCorner | undefined;
}

export function useTonePalette(tone: string | undefined): TonePalette {
  const { color } = useTokens();
  return useMemo(() => tonePalette(isToneName(tone) ? tone : undefined, color), [tone, color]);
}

/**
 * Clear regions (bubble avoided, kicker band reserved), the tone palette and the kicker sizes of one scene. The kicker band is reserved
 * whether or not the scene has a kicker (`reserve`, the same for every scene), so a heading pinned at the top of the clear area starts
 * at the same y in every scene.
 */
export function useScene({ tone, kicker, avoidCorner }: SceneLook) {
  const area = useClearArea(avoidCorner);
  const palette = useTonePalette(tone);
  const base = area.tokens.headline.fontSize;
  const metrics = useMemo(() => (kicker === undefined ? undefined : kickerMetrics(base, kicker)), [kicker, base]);
  const reserve = kickerMetrics(base, "X").reserve;
  const trimmed = trimTop(area.regions, area.tokens.safe.rect.y + reserve);
  // The caption plate hangs from the bottom (or top) of the safe area: content keeps clear of it, as the rings diagram does.
  const { canvas, captions } = area.tokens;
  const band = captions.maxHeight + Math.round(base * 0.3);
  const plateTop = captions.present && captions.anchor === "top" ? captions.offset + band : 0;
  const plateBottom = captions.present && captions.anchor === "bottom" ? canvas.height - captions.offset - band : Number.POSITIVE_INFINITY;
  const clipped = trimmed.map((region) => ({ ...region, y: Math.max(region.y, plateTop), h: Math.min(region.y + region.h, plateBottom) - Math.max(region.y, plateTop) })).filter((region) => region.h >= 1);
  const regions = clipped.length > 0 ? clipped : trimmed;
  return { ...area, regions, palette, kicker: metrics, reserve };
}

/** The one kicker element: an accent bar and a small capitals label at the top-left safe margin (right of a top-left bubble). */
export function Kicker({ metrics, palette, avoidCorner }: { metrics: KickerMetrics; palette: TonePalette; avoidCorner: CatalogCorner | undefined }) {
  const tokens = useTokens();
  const reveal = useReveal();
  const gap = Math.round(tokens.canvas.width * 0.02);
  const bubble = avoidCorner === undefined ? undefined : tokens.pipRect(pipCorner(avoidCorner));
  const rect = kickerRect(metrics, tokens.safe.rect, bubble, gap);
  return (
    <div style={{ position: "absolute", left: rect.x, top: rect.y, height: rect.h, display: "flex", alignItems: "center", gap: metrics.gap, color: palette.ink, fontFamily: tokens.font.heading.cssFamily, ...rise(reveal(0), tokens.headline.fontSize * 0.15) }}>
      <div style={{ flex: "none", width: metrics.barW, height: metrics.barH, borderRadius: metrics.barH, background: palette.accent }} />
      <div style={{ ...crispText, whiteSpace: "nowrap", fontSize: metrics.font, lineHeight: 1, fontWeight: 700, letterSpacing: `${metrics.letterSpacing}px` }}>{metrics.text}</div>
    </div>
  );
}
