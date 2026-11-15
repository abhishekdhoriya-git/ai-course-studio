import { useMemo } from "react";
import { Easing, useCurrentFrame } from "remotion";
import type { NestedRingsProps } from "../../catalog/props.js";
import { Kicker, useScene } from "./Chrome.js";
import { AccentRuns, crispText, rise } from "./common.js";
import { mixHex, pipCorner, rgba, type Rect } from "./layout.js";
import { planRings, ringsLook, ringsMotion, ringsTimeline, type RingLook } from "./rings-logic.js";
import { cardShadow } from "./tones.js";

export { ringsStateAt } from "./rings-logic.js";

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;

const circlePath = (cx: number, cy: number, r: number): string => `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 Z`;

/**
 * Concentric rings (outermost first) as tall as the clear area, with the focused ring lit and the others dimmed, status chips that move
 * between the bands, and - in the text column on the right - the large heading and one callout panel with the current note (and the
 * definition of the lit ring). Rings that are not revealed yet are faint dashed outlines, so the picture is composed from the first frame.
 * Everything is a pure function of the frame: the steps are folded up to the current time (see rings-logic.ts), nothing runs on CSS transitions.
 * Colour is never the only cue: the lit ring also has a heavier outline and a bolder label, and an outside chip a dashed outline and a hollow dot.
 */
export function NestedRings(props: NestedRingsProps) {
  const { tokens, gap, palette, kicker, reserve: kickerReserve } = useScene(props);
  const frame = useCurrentFrame();
  const { canvas, font, card, motion, headline, captions, safe } = tokens;
  const base = headline.fontSize;
  const unit = canvas.width / 1920;
  const stroke = (px: number): number => Math.max(1, Math.round(px * unit * 2) / 2);

  const plan = useMemo(() => {
    const bubble = props.avoidCorner === undefined ? undefined : tokens.pipRect(pipCorner(props.avoidCorner));
    const keepOut: Rect | undefined = bubble === undefined ? undefined : { x: bubble.x - gap, y: bubble.y - gap, w: bubble.w + 2 * gap, h: bubble.h + 2 * gap };
    // The caption plate hangs from the top or bottom edge of the safe area, the kicker from its top-left: the diagram stays clear of both.
    let area: Rect = safe.rect;
    if (captions.present) {
      const reserve = captions.maxHeight + Math.round(base * 0.3);
      if (captions.anchor === "bottom") area = { ...area, h: Math.min(area.h, canvas.height - captions.offset - reserve - area.y) };
      else if (captions.anchor === "top") {
        const y = Math.max(area.y, captions.offset + reserve);
        area = { ...area, y, h: area.y + area.h - y };
      }
    }
    // The kicker band is reserved in every scene, with or without a kicker, so the pinned heading starts at the same y everywhere.
    const y = Math.max(area.y, safe.rect.y + kickerReserve);
    area = { ...area, y, h: area.y + area.h - y };
    return planRings({ area, keepOut, baseFont: base, props });
  }, [props, tokens, gap, safe, captions, canvas.height, base, kickerReserve]);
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
  const ink = palette.ink;
  const shadow = cardShadow(palette, card);
  const widths = { dim: stroke(2), neutral: stroke(3.5), lit: stroke(6.5) };
  const outlineFor = (emphasis: number): { width: number; colour: string } => {
    if (emphasis <= 1) return { width: lerp(widths.dim, widths.neutral, emphasis), colour: rgba(ink, 0.2 + 0.36 * emphasis) };
    const t = emphasis - 1;
    return { width: lerp(widths.neutral, widths.lit, t), colour: rgba(mixHex(ink, palette.accent, t), 0.56 + 0.44 * t) };
  };
  // Lit rings are drawn last so their heavier outline is never covered.
  const order = radii.map((_, k) => k).sort((a, b) => (look.rings[a] as RingLook).emphasis - (look.rings[b] as RingLook).emphasis || a - b);
  const notePlan = plan.note;
  const subWeights = props.rings.map((_, k) => {
    const ring = look.rings[k] as RingLook;
    return notePlan?.subLines[k] === undefined ? 0 : lit(ring) * ring.progress;
  });
  const panelOpacity = Math.max(0, ...look.notes.map((entry) => entry.opacity), ...subWeights);

  return (
    <div style={{ position: "absolute", inset: 0, color: ink, fontFamily: font.heading.cssFamily }}>
      {kicker === undefined ? null : <Kicker metrics={kicker} palette={palette} avoidCorner={props.avoidCorner} />}
      <svg width={canvas.width} height={canvas.height} viewBox={`0 0 ${canvas.width} ${canvas.height}`} shapeRendering="geometricPrecision" style={{ position: "absolute", left: 0, top: 0 }}>
        {radii.map((radius, k) => {
          const progress = (look.rings[k] as RingLook).progress;
          if (progress >= 1) return null;
          return <circle key={`ghost-${k}`} cx={center.x} cy={center.y} r={radius} fill="none" stroke={rgba(ink, 0.2 * (1 - progress))} strokeWidth={stroke(2)} strokeDasharray={`${stroke(12)} ${stroke(10)}`} />;
        })}
        {radii.map((_, k) => {
          const outer = drawn[k] as number;
          if (outer < 0.5) return null;
          const path = circlePath(center.x, center.y, outer) + (k + 1 < radii.length && (drawn[k + 1] as number) > 0.5 ? ` ${circlePath(center.x, center.y, drawn[k + 1] as number)}` : "");
          const emphasis = lit(look.rings[k] as RingLook);
          return (
            <g key={`band-${k}`}>
              <path d={path} fillRule="evenodd" fill={k % 2 === 0 ? palette.ringTint : palette.ringPlain} />
              {emphasis > 0.01 ? <path d={path} fillRule="evenodd" fill={rgba(palette.accent, 0.14 * emphasis)} /> : null}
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
              {glow > 0.01 ? <circle cx={center.x} cy={center.y} r={radius} fill="none" stroke={rgba(palette.accent, 0.16 * glow)} strokeWidth={widths.lit + stroke(11) * glow} /> : null}
              <circle cx={center.x} cy={center.y} r={radius} fill="none" stroke={colour} strokeWidth={width} />
            </g>
          );
        })}
      </svg>

      {plan.heading === undefined || props.heading === undefined ? null : (
        <div style={{ ...crispText, position: "absolute", left: plan.heading.rect.x, top: plan.heading.rect.y, width: plan.heading.rect.w, fontSize: plan.heading.fit.fontSize, lineHeight: `${plan.heading.fit.lineHeight}px`, fontWeight: 700, letterSpacing: "-0.025em", textWrap: "balance" }}>
          <AccentRuns text={props.heading} accent={palette.accent} />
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
              color: rgba(ink, 0.62 + 0.38 * clamp01(state.emphasis)),
              opacity: appear,
              transform: appear < 1 ? `translateY(${((1 - appear) * label.font * 0.3).toFixed(2)}px)` : undefined,
            }}
          >
            {ring.label}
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
              background: palette.card,
              boxShadow: shadow,
              ...(rest ? {} : { opacity: state.opacity, transform: `translateY(${((1 - state.opacity) * chipPlan.h * 0.35).toFixed(2)}px) scale(${scale.toFixed(4)})` }),
            }}
          >
            <span style={{ position: "absolute", inset: 0, borderRadius: 999, border: `${stroke(1.5)}px solid ${rgba(palette.cardInk, 0.09)}`, opacity: state.inside }} />
            <span style={{ position: "absolute", inset: 0, borderRadius: 999, border: `${stroke(2)}px dashed ${rgba(palette.cardInk, 0.5)}`, opacity: 1 - state.inside }} />
            <span style={{ position: "relative", flex: "none", width: chipPlan.dot, height: chipPlan.dot }}>
              <span style={{ position: "absolute", inset: 0, borderRadius: "50%", background: palette.cardAccent, opacity: state.inside }} />
              <span style={{ position: "absolute", inset: 0, boxSizing: "border-box", borderRadius: "50%", border: `${stroke(2)}px solid ${rgba(palette.cardInk, 0.5)}`, opacity: 1 - state.inside }} />
            </span>
            <span style={{ ...crispText, position: "relative", whiteSpace: "nowrap", fontSize: plan.chipFont, lineHeight: 1.2, fontWeight: 600, letterSpacing: "-0.01em", color: palette.cardInk }}>{chip.label}</span>
          </div>
        );
      })}

      {notePlan === undefined || panelOpacity < 0.01 ? null : (
        <>
          <div style={{ position: "absolute", left: notePlan.panel.x, top: notePlan.panel.y, width: notePlan.panel.w, height: notePlan.panel.h, borderRadius: card.radius, background: palette.card, boxShadow: shadow, opacity: panelOpacity }} />
          <div style={{ position: "absolute", left: notePlan.panel.x + notePlan.pad, top: notePlan.panel.y + notePlan.pad, width: notePlan.barWidth, height: notePlan.rect.h, borderRadius: notePlan.barWidth, background: palette.cardAccent, opacity: panelOpacity }} />
          {look.notes.map((entry) => {
            const lines = notePlan.lines[entry.key];
            if (lines === undefined) return null;
            return (
              <div key={`note-${entry.key}`} style={{ ...crispText, position: "absolute", left: notePlan.rect.x, top: notePlan.rect.y, width: notePlan.rect.w, fontSize: notePlan.font, lineHeight: `${notePlan.lineHeight}px`, fontWeight: 700, letterSpacing: "-0.02em", color: palette.cardInk, textWrap: "balance", opacity: entry.opacity, ...(entry.enter < 1 ? { transform: rise(entry.enter, base * 0.25).transform as string } : {}) }}>
                {entry.text}
              </div>
            );
          })}
          {props.rings.map((ring, k) => {
            const lines = notePlan.subLines[k];
            const weight = subWeights[k] ?? 0;
            if (lines === undefined || weight < 0.01) return null;
            return (
              <div key={`sub-${ring.id}`} style={{ ...crispText, position: "absolute", left: notePlan.rect.x, top: notePlan.rect.y + notePlan.subOffset, width: notePlan.rect.w, fontFamily: font.body.cssFamily, fontSize: notePlan.subFont, lineHeight: `${notePlan.subLineHeight}px`, fontWeight: notePlan.subOffset === 0 ? 700 : 500, letterSpacing: notePlan.subOffset === 0 ? "-0.02em" : "0", color: notePlan.subOffset === 0 ? palette.cardInk : palette.cardMuted, opacity: weight }}>
                {lines.join(" ")}
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}
