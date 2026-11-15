import { useMemo } from "react";
import { Easing, useCurrentFrame } from "remotion";
import type { NestedRingsProps } from "../../catalog/props.js";
import { AccentRuns, crispText, rise, useClearArea } from "./common.js";
import { mixHex, pipCorner, rgba, type Rect } from "./layout.js";
import { planRings, ringsLook, ringsMotion, ringsTimeline, type RingLook } from "./rings-logic.js";

export { ringsStateAt } from "./rings-logic.js";

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;

const circlePath = (cx: number, cy: number, r: number): string => `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 Z`;

/**
 * Concentric rings (outermost first) that appear from the outside in, with the focused ring lit and the others dimmed, white status chips
 * that move between the bands, a large note beside the diagram and an optional definition (`sub`) pointing at the lit ring. Everything is
 * a pure function of the frame: the steps are folded up to the current time (see rings-logic.ts), nothing runs on CSS transitions.
 * Colour is never the only cue: the lit ring also has a heavier outline and a bolder label, and an outside chip a dashed outline and a hollow dot.
 */
export function NestedRings(props: NestedRingsProps) {
  const { tokens, gap } = useClearArea(props.avoidCorner);
  const frame = useCurrentFrame();
  const { canvas, color, font, card, motion, headline, captions, safe } = tokens;
  const base = headline.fontSize;
  const unit = canvas.width / 1920;
  const stroke = (px: number): number => Math.max(1, Math.round(px * unit * 2) / 2);

  const plan = useMemo(() => {
    const bubble = props.avoidCorner === undefined ? undefined : tokens.pipRect(pipCorner(props.avoidCorner));
    const keepOut: Rect | undefined = bubble === undefined ? undefined : { x: bubble.x - gap, y: bubble.y - gap, w: bubble.w + 2 * gap, h: bubble.h + 2 * gap };
    // The caption plate hangs from the top or bottom edge of the safe area: the diagram stays clear of it.
    let area: Rect = safe.rect;
    if (captions.present) {
      const reserve = captions.maxHeight + Math.round(base * 0.3);
      if (captions.anchor === "bottom") area = { ...area, h: Math.min(area.h, canvas.height - captions.offset - reserve - area.y) };
      else if (captions.anchor === "top") {
        const y = Math.max(area.y, captions.offset + reserve);
        area = { ...area, y, h: area.y + area.h - y };
      }
    }
    return planRings({ area, keepOut, baseFont: base, props });
  }, [props, tokens, gap, safe, captions, canvas.height, base]);
  const rm = useMemo(() => ringsMotion(motion, canvas.fps), [motion, canvas.fps]);
  const timeline = useMemo(() => ringsTimeline(props, rm), [props, rm]);
  const ease = useMemo(() => {
    const curve = Easing.bezier(...motion.easing.bezier);
    return (t: number): number => clamp01(curve(t));
  }, [motion.easing.bezier]);
  const look = ringsLook(props, timeline, rm, (frame * 1000) / canvas.fps, ease);

  const { center, radii } = plan;
  const lit = (ring: RingLook): number => clamp01(ring.emphasis - 1);
  const drawn = radii.map((radius, k) => radius * (look.rings[k] as RingLook).progress);
  const ink = color.ink;
  const widths = { dim: stroke(2), neutral: stroke(3.5), lit: stroke(6.5) };
  const outlineFor = (emphasis: number): { width: number; colour: string } => {
    if (emphasis <= 1) return { width: lerp(widths.dim, widths.neutral, emphasis), colour: rgba(ink, 0.2 + 0.36 * emphasis) };
    const t = emphasis - 1;
    return { width: lerp(widths.neutral, widths.lit, t), colour: rgba(mixHex(ink, color.accent, t), 0.56 + 0.44 * t) };
  };
  // Lit rings are drawn last so their heavier outline is never covered.
  const order = radii.map((_, k) => k).sort((a, b) => (look.rings[a] as RingLook).emphasis - (look.rings[b] as RingLook).emphasis || a - b);

  return (
    <div style={{ position: "absolute", inset: 0, color: ink, fontFamily: font.heading.cssFamily }}>
      <svg width={canvas.width} height={canvas.height} viewBox={`0 0 ${canvas.width} ${canvas.height}`} shapeRendering="geometricPrecision" style={{ position: "absolute", left: 0, top: 0 }}>
        {radii.map((_, k) => {
          const outer = drawn[k] as number;
          if (outer < 0.5) return null;
          const path = circlePath(center.x, center.y, outer) + (k + 1 < radii.length && (drawn[k + 1] as number) > 0.5 ? ` ${circlePath(center.x, center.y, drawn[k + 1] as number)}` : "");
          const emphasis = lit(look.rings[k] as RingLook);
          return (
            <g key={`band-${k}`}>
              <path d={path} fillRule="evenodd" fill={k % 2 === 0 ? rgba(color.accent, 0.075) : "rgba(255, 255, 255, 0.82)"} />
              {emphasis > 0.01 ? <path d={path} fillRule="evenodd" fill={rgba(color.accent, 0.14 * emphasis)} /> : null}
            </g>
          );
        })}
        {order.map((k) => {
          const ring = look.rings[k] as RingLook;
          const radius = drawn[k] as number;
          if (radius < 0.5) return null;
          const { width, colour } = outlineFor(ring.emphasis);
          const glow = lit(ring);
          return (
            <g key={`outline-${k}`} opacity={ring.progress}>
              {glow > 0.01 ? <circle cx={center.x} cy={center.y} r={radius} fill="none" stroke={rgba(color.accent, 0.16 * glow)} strokeWidth={widths.lit + stroke(11) * glow} /> : null}
              <circle cx={center.x} cy={center.y} r={radius} fill="none" stroke={colour} strokeWidth={width} />
            </g>
          );
        })}
        {plan.callouts.map((callout, k) => {
          const ring = look.rings[k] as RingLook;
          const weight = lit(ring) * ring.progress;
          if (callout === undefined || weight < 0.01) return null;
          const endX = lerp(callout.anchor.x, callout.lineEndX, weight);
          return (
            <g key={`callout-${k}`} opacity={weight}>
              <line x1={callout.anchor.x} y1={callout.anchor.y} x2={endX} y2={callout.anchor.y} stroke={rgba(color.accent, 0.85)} strokeWidth={stroke(2)} strokeLinecap="round" />
              <circle cx={callout.anchor.x} cy={callout.anchor.y} r={stroke(6)} fill={color.accent} stroke="#ffffff" strokeWidth={stroke(2)} />
            </g>
          );
        })}
      </svg>

      {plan.heading === undefined || props.heading === undefined ? null : (
        <div style={{ ...crispText, position: "absolute", left: plan.heading.rect.x, top: plan.heading.rect.y, width: plan.heading.rect.w, fontSize: plan.heading.fit.fontSize, lineHeight: `${plan.heading.fit.lineHeight}px`, fontWeight: 700, letterSpacing: "-0.025em", textWrap: "balance" }}>
          <AccentRuns text={props.heading} accent={color.accent} />
        </div>
      )}

      {props.rings.map((ring, k) => {
        const label = plan.labels[k];
        const state = look.rings[k] as RingLook;
        const appear = clamp01((state.progress - 0.3) / 0.7);
        if (label === undefined || appear <= 0) return null;
        return (
          <div
            key={`label-${ring.id}`}
            style={{
              ...crispText,
              position: "absolute",
              left: label.rect.x,
              top: label.rect.y,
              width: label.rect.w,
              height: label.rect.h,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              whiteSpace: "nowrap",
              fontSize: label.font,
              lineHeight: 1.2,
              fontWeight: state.emphasis >= 0.5 ? 700 : 600,
              letterSpacing: "-0.015em",
              color: rgba(ink, 0.58 + 0.42 * clamp01(state.emphasis)),
              opacity: appear,
              transform: appear < 1 ? `translateY(${((1 - appear) * label.font * 0.3).toFixed(2)}px)` : undefined,
            }}
          >
            {ring.label}
          </div>
        );
      })}

      {plan.callouts.map((callout, k) => {
        const ring = look.rings[k] as RingLook;
        const weight = lit(ring) * ring.progress;
        if (callout === undefined || weight < 0.01) return null;
        return (
          <div key={`sub-${k}`} style={{ ...crispText, position: "absolute", left: callout.rect.x, top: callout.rect.y, width: callout.rect.w + 8, fontFamily: font.body.cssFamily, fontSize: callout.font, lineHeight: `${callout.lineHeight}px`, fontWeight: 500, color: rgba(ink, 0.78), opacity: weight }}>
            {callout.lines.join(" ")}
          </div>
        );
      })}

      {(props.chips ?? []).map((chip) => {
        const chipPlan = plan.chips[chip.id];
        const state = look.chips[chip.id];
        if (chipPlan === undefined || state === undefined || state.opacity <= 0.001) return null;
        const from = chipPlan.slots[state.fromBand] ?? chipPlan.slots[state.toBand];
        const to = chipPlan.slots[state.toBand] ?? from;
        if (from === undefined || to === undefined) return null;
        const x = lerp(from.x, to.x, state.moved);
        const y = lerp(from.y, to.y, state.moved);
        const scale = lerp(0.94, 1, state.opacity);
        const rest = state.opacity >= 1;
        return (
          <div
            key={`chip-${chip.id}`}
            style={{
              position: "absolute",
              left: Math.round(x - chipPlan.w / 2),
              top: Math.round(y - chipPlan.h / 2),
              width: chipPlan.w,
              height: chipPlan.h,
              boxSizing: "border-box",
              display: "flex",
              alignItems: "center",
              gap: chipPlan.dotGap,
              padding: `0 ${chipPlan.padX}px`,
              borderRadius: 999,
              background: "#ffffff",
              boxShadow: card.boxShadow,
              ...(rest ? {} : { opacity: state.opacity, transform: `translateY(${((1 - state.opacity) * chipPlan.h * 0.35).toFixed(2)}px) scale(${scale.toFixed(4)})` }),
            }}
          >
            <span style={{ position: "absolute", inset: 0, borderRadius: 999, border: `${stroke(1.5)}px solid ${rgba(ink, 0.09)}`, opacity: state.inside }} />
            <span style={{ position: "absolute", inset: 0, borderRadius: 999, border: `${stroke(2)}px dashed ${rgba(ink, 0.5)}`, opacity: 1 - state.inside }} />
            <span style={{ position: "relative", flex: "none", width: chipPlan.dot, height: chipPlan.dot }}>
              <span style={{ position: "absolute", inset: 0, borderRadius: "50%", background: color.accent, opacity: state.inside }} />
              <span style={{ position: "absolute", inset: 0, boxSizing: "border-box", borderRadius: "50%", border: `${stroke(2)}px solid ${rgba(ink, 0.5)}`, opacity: 1 - state.inside }} />
            </span>
            <span style={{ ...crispText, position: "relative", whiteSpace: "nowrap", fontSize: plan.chipFont, lineHeight: 1.2, fontWeight: 600, letterSpacing: "-0.01em", color: ink }}>{chip.label}</span>
          </div>
        );
      })}

      {plan.note === undefined
        ? null
        : look.notes.map((entry) => {
            const lines = plan.note?.lines[entry.key];
            if (plan.note === undefined || lines === undefined) return null;
            const { rect, font: size, lineHeight, barWidth, barGap } = plan.note;
            const height = lines.length * lineHeight;
            return (
              <div key={`note-${entry.key}`} style={{ position: "absolute", left: rect.x - barWidth - barGap, top: Math.round(rect.y + (rect.h - height) / 2), width: rect.w + barWidth + barGap, display: "flex", gap: barGap, opacity: entry.opacity, ...(entry.enter < 1 ? { transform: rise(entry.enter, base * 0.25).transform as string } : {}) }}>
                <div style={{ flex: "none", width: barWidth, borderRadius: barWidth, background: color.accent }} />
                <div style={{ ...crispText, flex: 1, minWidth: 0, fontSize: size, lineHeight: `${lineHeight}px`, fontWeight: 700, letterSpacing: "-0.02em", textWrap: "balance" }}>{entry.text}</div>
              </div>
            );
          })}
    </div>
  );
}
