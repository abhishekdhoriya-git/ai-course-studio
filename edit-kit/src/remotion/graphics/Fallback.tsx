import { Easing, interpolate, useCurrentFrame } from "remotion";
import { splitAccentText } from "../../catalog/props.js";
import type { PipCorner } from "../../preset/resolve.js";
import { useTokens } from "../tokens-context.js";

export interface FallbackProps {
  componentId: string;
  props: Record<string, unknown>;
}

const CORNERS: Record<string, PipCorner> = { "top-right": "topRight", "bottom-right": "bottomRight", "bottom-left": "bottomLeft", "top-left": "topLeft" };

const text = (value: unknown): string | undefined => (typeof value === "string" && value.length > 0 ? value : undefined);
const record = (value: unknown): Record<string, unknown> | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined);

/** The first on-screen string among the known text props of the catalogue components. */
export function firstTextProp(props: Record<string, unknown>): string {
  for (const key of ["text", "title", "heading"]) {
    const found = text(props[key]);
    if (found !== undefined) return found;
  }
  const fromList = (key: string, field?: string): string | undefined => {
    const list = props[key];
    if (!Array.isArray(list)) return undefined;
    return field === undefined ? text(list[0]) : text(record(list[0])?.[field]);
  };
  return fromList("lines") ?? fromList("cards", "title") ?? fromList("nodes", "label") ?? "(no text)";
}

/** Short strings for the chip row: lines, card titles or node labels (at most six). */
export function listItems(props: Record<string, unknown>): string[] {
  const items: string[] = [];
  const lines = props["lines"];
  if (Array.isArray(lines)) for (const line of lines) items.push(text(line) ?? "");
  const cards = props["cards"];
  if (Array.isArray(cards)) for (const card of cards) items.push(text(record(card)?.["title"]) ?? "");
  const nodes = props["nodes"];
  if (Array.isArray(nodes)) for (const node of nodes) items.push(text(record(node)?.["label"]) ?? "");
  return items.filter((item) => item !== "").slice(0, 6);
}

/** Stand-in for every componentId without a real component yet: headline, chips and a "placeholder" tag, on the preset's grid. */
export function Fallback({ componentId, props }: FallbackProps) {
  const frame = useCurrentFrame();
  const tokens = useTokens();
  const { headline, safe, canvas, color, font, card, motion } = tokens;
  const easing = Easing.bezier(...motion.easing.bezier);
  const reveal = (delay: number): number => interpolate(frame - delay, [0, Math.max(1, motion.entranceFrames)], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });

  const avoidName = text(props["avoidCorner"]);
  const avoid = avoidName === undefined ? undefined : CORNERS[avoidName];
  const gap = Math.round(canvas.width * 0.02);
  let left = safe.left;
  let right = canvas.width - safe.right;
  if (avoid !== undefined) {
    const rect = tokens.pipRect(avoid);
    if (avoid === "topRight" || avoid === "bottomRight") right = Math.min(right, rect.x - gap);
    else left = Math.max(left, rect.x + rect.w + gap);
  }
  const centerX = canvas.width / 2;
  // A centred headline stays centred on the canvas and only narrows (symmetrically) to clear the bubble.
  const width = headline.align === "center" ? Math.min(headline.maxWidth, Math.max(canvas.width * 0.25, 2 * Math.min(centerX - left, right - centerX))) : Math.min(headline.maxWidth, right - left);
  const boxLeft = headline.align === "left" ? left : headline.align === "right" ? right - width : centerX - width / 2;
  const justify = headline.align === "left" ? "flex-start" : headline.align === "right" ? "flex-end" : "center";
  const subtitle = text(props["subtitle"]);
  const items = listItems(props);
  const headlineReveal = reveal(0);
  const chipFont = Math.round(headline.fontSize * 0.42);
  const hairline = Math.max(1, Math.round(canvas.width / 960));

  return (
    <div style={{ position: "absolute", left: boxLeft, top: headline.y - Math.round((headline.lineHeight - headline.bandHeight) / 2), width, textAlign: headline.align, color: color.ink, fontFamily: font.heading.cssFamily }}>
      <div style={{ fontSize: headline.fontSize, lineHeight: `${headline.lineHeight}px`, fontWeight: 700, letterSpacing: "-0.02em", opacity: headlineReveal, transform: `translateY(${Math.round((1 - headlineReveal) * headline.fontSize * 0.3)}px)` }}>
        {splitAccentText(firstTextProp(props)).map((run, index) => (
          <span key={index} style={run.accent ? { color: color.accent } : undefined}>
            {run.text}
          </span>
        ))}
      </div>
      {subtitle === undefined ? null : (
        <div style={{ marginTop: Math.round(headline.fontSize * 0.25), fontFamily: font.body.cssFamily, fontSize: Math.round(headline.fontSize * 0.45), lineHeight: 1.35, fontWeight: 500, opacity: reveal(motion.staggerFrames) * 0.7 }}>{subtitle}</div>
      )}
      {items.length === 0 ? null : (
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: justify, gap: Math.round(headline.fontSize * 0.3), marginTop: Math.round(headline.fontSize * 0.8) }}>
          {items.map((item, index) => {
            const shown = reveal(motion.entranceFrames + index * motion.staggerFrames);
            return (
              <div
                key={index}
                style={{
                  padding: `${Math.round(chipFont * 0.55)}px ${Math.round(chipFont * 1.1)}px`,
                  background: "#ffffff",
                  border: `${hairline}px solid ${color.softShadow}`,
                  borderRadius: card.radius,
                  boxShadow: card.boxShadow,
                  fontFamily: font.body.cssFamily,
                  fontSize: chipFont,
                  fontWeight: 600,
                  lineHeight: 1.2,
                  opacity: shown,
                  transform: `translateY(${Math.round((1 - shown) * chipFont * 0.6)}px)`,
                }}
              >
                {item}
              </div>
            );
          })}
        </div>
      )}
      <div style={{ display: "flex", justifyContent: justify, marginTop: Math.round(headline.fontSize * 0.9) }}>
        <div style={{ padding: `${Math.round(chipFont * 0.25)}px ${Math.round(chipFont * 0.7)}px`, borderRadius: 999, background: color.softShadow, color: "rgba(8, 6, 7, 0.6)", fontFamily: font.mono.cssFamily, fontSize: Math.round(chipFont * 0.72), fontWeight: 500 }}>
          {`placeholder / ${componentId}`}
        </div>
      </div>
    </div>
  );
}
