import { useMemo } from "react";
import { useCurrentFrame } from "remotion";
import type { NodeDiagramProps } from "../../catalog/props.js";
import { Kicker, useScene } from "./Chrome.js";
import { AccentRuns, crispText, Icon, rise, useLayerFrames, useReveal } from "./common.js";
import { diagramEmphasis, diagramTiming, planNodeDiagram } from "./diagram-logic.js";
import { bestPlan, plainText, rgba } from "./layout.js";
import { withExit } from "./pacing.js";
import { cardShadow } from "./tones.js";

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/**
 * An illustrated flow: large white tiles (a big icon in an accent-tinted circle, the label, an optional sub) joined by thick arrows with
 * arrowheads and optional label chips, under a large heading pinned at the top-left. Nodes enter in `nodes` order and an arrow draws once
 * both of its nodes are on the page; every node that has not entered yet is already there as a faint dashed outline (and its arrows as faint
 * dashed lines), so a still taken mid-reveal looks composed. The newest node is emphasised (accent ring, glow, a touch larger) and settles when
 * the next one enters. A pure function of the frame; nothing flashes or spins. Geometry and timing live in diagram-logic.ts.
 */
export function NodeDiagram({ heading, style, center, avoidCorner, nodes, edges, tone, kicker }: NodeDiagramProps) {
  const { tokens, regions, palette, kicker: label } = useScene({ tone, kicker, avoidCorner });
  const frame = useCurrentFrame();
  const reveal = useReveal();
  const duration = useLayerFrames();
  const { canvas, font, card, motion, headline } = tokens;
  const unit = canvas.width / 1920;
  const sketch = style === "sketch";
  const plan = useMemo(
    () =>
      bestPlan(
        regions.map((region) =>
          planNodeDiagram({
            region,
            baseFont: headline.fontSize,
            heading: heading === undefined ? undefined : plainText(heading),
            nodes: nodes.map((node) => ({ id: node.id, label: node.label, sub: node.sub, icon: node.icon !== undefined })),
            edges,
            center,
          }),
        ),
      ),
    [regions, headline.fontSize, heading, nodes, edges, center],
  );
  const timing = diagramTiming(
    nodes.length,
    plan.edges.map((edge) => [edge.from, edge.to] as const),
    duration,
    withExit(motion, tokens.transitions),
  );
  const ink = palette.ink;
  const stroke = plan.stroke;
  const ghostLine = Math.max(2, Math.round(stroke * 0.45));
  const flat = "0 0 0 0 rgba(0, 0, 0, 0)";
  const shadow = sketch ? flat : cardShadow(palette, card);
  const sketchLine = `${Math.max(2, Math.round(3 * unit))}px solid ${rgba(palette.cardInk, 0.75)}`;

  return (
    <div style={{ position: "absolute", inset: 0, color: ink, fontFamily: font.heading.cssFamily }}>
      {label === undefined ? null : <Kicker metrics={label} palette={palette} avoidCorner={avoidCorner} />}
      {plan.heading === undefined || heading === undefined ? null : (
        <div style={{ ...crispText, position: "absolute", left: plan.heading.rect.x, top: plan.heading.rect.y, width: plan.heading.rect.w, textAlign: "left", fontSize: plan.heading.fit.fontSize, lineHeight: `${plan.heading.fit.lineHeight}px`, fontWeight: 700, letterSpacing: "-0.025em", textWrap: "balance", ...rise(reveal(0), headline.fontSize * 0.2) }}>
          <AccentRuns text={heading} accent={palette.accent} />
        </div>
      )}

      <svg width={canvas.width} height={canvas.height} viewBox={`0 0 ${canvas.width} ${canvas.height}`} shapeRendering="geometricPrecision" style={{ position: "absolute", left: 0, top: 0 }}>
        {plan.edges.map((edge, e) => {
          const drawn = reveal(timing.edgeStarts[e] ?? 0, timing.edgeFrames);
          const dashes = `${(stroke * 2.2).toFixed(1)} ${(stroke * 1.4).toFixed(1)}`;
          return (
            <g key={`edge-${e}`}>
              {drawn >= 1 ? null : <path d={edge.d} fill="none" stroke={rgba(ink, 0.2 * (1 - drawn))} strokeWidth={ghostLine} strokeDasharray={`${(stroke * 1.4).toFixed(1)} ${(stroke * 1.2).toFixed(1)}`} strokeLinecap="round" />}
              {drawn <= 0.001 ? null : (
                <path
                  d={edge.d}
                  fill="none"
                  stroke={palette.accent}
                  strokeWidth={stroke}
                  strokeLinecap="round"
                  strokeDasharray={sketch ? dashes : edge.length.toFixed(1)}
                  strokeDashoffset={sketch ? 0 : (edge.length * (1 - drawn)).toFixed(1)}
                  opacity={sketch ? drawn : 1}
                />
              )}
              <polygon points={edge.head} fill={palette.accent} stroke={palette.accent} strokeWidth={Math.round(stroke * 0.4)} strokeLinejoin="round" opacity={clamp01((drawn - 0.75) / 0.25)} />
            </g>
          );
        })}
      </svg>

      {plan.tiles.map((tile, index) => {
        const node = nodes[index];
        if (node === undefined) return null;
        const { rect } = tile;
        const shown = reveal(timing.nodeStarts[index] ?? 0);
        const lit = diagramEmphasis(frame, timing, index);
        const enter = rise(shown, headline.fontSize * 0.25, 0.97);
        const lifted = lit < 0.01 ? "" : `scale(${(1 + 0.03 * lit).toFixed(4)})`;
        const transform = [enter.transform, lifted].filter((part): part is string => typeof part === "string" && part !== "").join(" ");
        const glow = lit < 0.01 ? "" : `, 0 0 0 ${(4 * unit * lit).toFixed(2)}px ${rgba(palette.cardAccent, 0.55 * lit)}, 0 0 ${(64 * unit * lit).toFixed(1)}px ${rgba(palette.cardAccent, 0.3 * lit)}`;
        const place = (box: { x: number; y: number }): { left: number; top: number } => ({ left: box.x - rect.x, top: box.y - rect.y });
        return (
          <div key={tile.id} style={{ position: "absolute", left: rect.x, top: rect.y, width: rect.w, height: rect.h }}>
            {shown >= 1 ? null : <div style={{ position: "absolute", inset: 0, boxSizing: "border-box", borderRadius: card.radius, border: `${ghostLine}px dashed ${rgba(ink, 0.22 * (1 - shown))}` }} />}
            {shown <= 0 ? null : (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  boxSizing: "border-box",
                  borderRadius: card.radius,
                  background: palette.card,
                  boxShadow: `${shadow}${glow}`,
                  zIndex: lit > 0.5 ? 2 : 1,
                  ...(sketch ? { border: sketchLine } : {}),
                  ...(typeof enter.opacity === "number" ? { opacity: enter.opacity } : {}),
                  ...(transform === "" ? {} : { transform }),
                }}
              >
                {tile.circle === undefined || node.icon === undefined ? null : (
                  <div style={{ position: "absolute", ...place(tile.circle), width: tile.circle.w, height: tile.circle.h, borderRadius: "50%", background: rgba(palette.cardAccent, 0.14), display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <Icon name={node.icon} size={tile.glyph} color={palette.cardAccent} />
                  </div>
                )}
                <div style={{ ...crispText, position: "absolute", ...place(tile.label.rect), width: tile.label.rect.w, textAlign: tile.inline ? "left" : "center", fontSize: tile.label.font, lineHeight: 1.15, fontWeight: 700, letterSpacing: "-0.015em", color: palette.cardInk, textWrap: "balance" }}>{node.label}</div>
                {tile.sub === undefined || node.sub === undefined ? null : (
                  <div style={{ ...crispText, position: "absolute", ...place(tile.sub.rect), width: tile.sub.rect.w, textAlign: tile.inline ? "left" : "center", fontFamily: font.body.cssFamily, fontSize: tile.sub.font, lineHeight: 1.3, fontWeight: 500, color: palette.cardMuted, textWrap: "pretty" }}>{node.sub}</div>
                )}
              </div>
            )}
          </div>
        );
      })}

      {plan.edges.map((edge, e) => {
        const chip = edge.chip;
        if (chip === undefined) return null;
        const opacity = clamp01((reveal(timing.edgeStarts[e] ?? 0, timing.edgeFrames) - 0.45) / 0.4);
        if (opacity <= 0) return null;
        return (
          <div
            key={`chip-${e}`}
            style={{
              ...crispText,
              position: "absolute",
              left: chip.rect.x,
              top: chip.rect.y,
              width: chip.rect.w,
              height: chip.rect.h,
              boxSizing: "border-box",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: `0 ${chip.padX}px`,
              borderRadius: 999,
              background: palette.card,
              boxShadow: shadow,
              opacity,
              ...(sketch ? { border: sketchLine } : {}),
            }}
          >
            <span style={{ fontSize: chip.font, lineHeight: 1.2, fontWeight: 600, textAlign: "center", color: palette.cardInk }}>{chip.lines.join(" ")}</span>
          </div>
        );
      })}
    </div>
  );
}
