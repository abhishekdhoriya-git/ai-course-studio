import { useCurrentFrame } from "remotion";
import type { CardsRowProps } from "../../catalog/props.js";
import { Kicker, useScene } from "./Chrome.js";
import { AccentRuns, crispText, Icon, rise, useLayerFrames, useReveal } from "./common.js";
import { bestPlan, planCardsRow, plainText, rgba } from "./layout.js";
import { cardLook, focusSchedule, focusWeights, SPOTLIGHT, withExit } from "./pacing.js";
import { cardShadow } from "./tones.js";

/** The preset spotlight is softened for full-width cards: a card pushed back keeps this much of its opacity (and is never blurred), and it lifts by this share of the preset lift so it never crosses the safe margin. */
const DIMMED = 0.66;
const LIFT = 0.4;

/**
 * Heading (+ pill) over a full-width row of cards: big accent index, icon chip + title, body. Every card is on the page within the first
 * fraction of a second (quick, closely staggered entrances, so a still taken during the reveal is already composed); then a spotlight moves
 * card by card (the focused card lifts and glows, the others soften) and releases to the neutral state about one preset hold before the layer ends.
 */
export function CardsRow({ heading, pill, avoidCorner, cards, tone, kicker }: CardsRowProps) {
  const { tokens, regions, gap, palette, kicker: label } = useScene({ tone, kicker, avoidCorner });
  const reveal = useReveal();
  const frame = useCurrentFrame();
  const duration = useLayerFrames();
  const { color, font, card, motion, headline, canvas } = tokens;
  const specs = cards.map((item) => ({ index: item.index, title: item.title, body: item.body, icon: item.icon !== undefined }));
  const plan = bestPlan(regions.map((region) => planCardsRow({ region, baseFont: headline.fontSize, gap, heading: heading === undefined ? undefined : plainText(heading), pill, cards: specs })));
  const enterStagger = Math.max(1, Math.round(motion.staggerFrames * 0.3));
  const landed = (cards.length - 1) * enterStagger + motion.entranceFrames;
  const crossfade = Math.max(1, Math.round(motion.staggerFrames * 0.8));
  const settled = duration === undefined ? undefined : Math.max(0, duration - withExit(motion, tokens.transitions).holdFrames);
  const focus = settled === undefined ? [] : focusSchedule(cards.length, landed + motion.staggerFrames, settled, crossfade);
  const weights = focusWeights(frame, focus, crossfade);
  const spot = Math.min(1, weights.reduce((sum, weight) => sum + weight, 0));
  const headingRect = plan.headingRect;
  const shadowInk = palette.dark ? "#000000" : color.ink;

  return (
    <div style={{ position: "absolute", inset: 0, color: palette.ink, fontFamily: font.heading.cssFamily }}>
      {label === undefined ? null : <Kicker metrics={label} palette={palette} avoidCorner={avoidCorner} />}
      {heading === undefined || plan.heading === undefined || headingRect === undefined ? null : (
        <div style={{ ...crispText, position: "absolute", left: headingRect.x, top: headingRect.y, width: headingRect.w, textAlign: "left", fontSize: plan.heading.fontSize, lineHeight: `${plan.heading.lineHeight}px`, fontWeight: 700, letterSpacing: "-0.025em", textWrap: "balance", ...rise(reveal(0), headline.fontSize * 0.2) }}>
          <AccentRuns text={heading} accent={palette.accent} />
          {pill === undefined || plan.pill === undefined ? null : (
            <span
              style={{
                display: "inline-block",
                marginLeft: Math.round(plan.pill.font * 0.7),
                padding: `${plan.pill.padY}px ${plan.pill.padX}px`,
                borderRadius: 999,
                background: rgba(palette.accent, 0.14),
                color: palette.accent,
                fontSize: plan.pill.font,
                lineHeight: `${Math.round(plan.pill.font * 1.2)}px`,
                fontWeight: 600,
                letterSpacing: "0",
                verticalAlign: "middle",
                whiteSpace: "nowrap",
              }}
            >
              {pill}
            </span>
          )}
        </div>
      )}
      {plan.cards.map((layout, index) => {
        const item = cards[index];
        if (item === undefined) return null;
        const { rect } = layout;
        const look = cardLook(weights[index] ?? 0, spot, canvas.width);
        const enter = rise(reveal(index * enterStagger, motion.entranceFrames), headline.fontSize * 0.2, 0.98);
        const lifted = look.scale === 1 ? undefined : `translateY(${(-look.lift * LIFT).toFixed(2)}px) scale(${(1 + (look.scale - 1) * LIFT).toFixed(4)})`;
        const transform = [enter.transform, lifted].filter((part): part is string => typeof part === "string").join(" ");
        const pushedBack = (look.opacity - SPOTLIGHT.dimOpacity) / (1 - SPOTLIGHT.dimOpacity);
        const opacity = (typeof enter.opacity === "number" ? enter.opacity : 1) * (DIMMED + (1 - DIMMED) * pushedBack);
        const lit = look.glow;
        const base = cardShadow(palette, card);
        const shadow =
          lit === 0
            ? base
            : [
                base,
                `0 ${(26 * look.unit * lit).toFixed(1)}px ${(60 * look.unit * lit).toFixed(1)}px ${(-10 * look.unit * lit).toFixed(1)}px ${rgba(shadowInk, 0.2 * lit)}`,
                `0 0 ${(70 * look.unit * lit).toFixed(1)}px ${(6 * look.unit * lit).toFixed(1)}px ${rgba(palette.cardAccent, 0.36 * lit)}`,
                `0 0 0 ${(3 * look.unit * lit).toFixed(1)}px ${rgba(palette.cardAccent, 0.5 * lit)}`,
              ].join(", ");
        return (
          <div
            key={index}
            style={{
              position: "absolute",
              left: rect.x,
              top: rect.y,
              width: rect.w,
              height: rect.h,
              boxSizing: "border-box",
              padding: layout.pad,
              display: "flex",
              flexDirection: "column",
              justifyContent: item.index === undefined ? "center" : "space-between",
              background: palette.card,
              color: palette.cardInk,
              borderRadius: card.radius,
              boxShadow: shadow,
              zIndex: lit > 0.5 ? 2 : 1,
              ...(transform === "" ? {} : { transform }),
              ...(opacity === 1 ? {} : { opacity }),
            }}
          >
            {layout.stacked ? (
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: layout.indexGap }}>
                {item.icon === undefined || layout.chip === 0 ? null : (
                  <div style={{ flex: "none", width: layout.chip, height: layout.chip, borderRadius: Math.round(layout.chip * 0.3), background: rgba(palette.cardAccent, 0.12), display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <Icon name={item.icon} size={layout.glyph} color={palette.cardAccent} />
                  </div>
                )}
                {item.index === undefined ? null : <div style={{ ...crispText, fontSize: layout.indexFont, lineHeight: 1, fontWeight: 700, letterSpacing: "-0.03em", color: palette.cardAccent }}>{item.index}</div>}
              </div>
            ) : item.index === undefined ? null : (
              <div style={{ ...crispText, fontSize: layout.indexFont, lineHeight: 1, fontWeight: 700, letterSpacing: "-0.03em", color: palette.cardAccent }}>{item.index}</div>
            )}
            <div>
              <div style={{ display: "flex", alignItems: "flex-start", gap: layout.chipGap }}>
                {layout.stacked || item.icon === undefined || layout.chip === 0 ? null : (
                  <div style={{ flex: "none", width: layout.chip, height: layout.chip, borderRadius: Math.round(layout.chip * 0.3), background: rgba(palette.cardAccent, 0.12), display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <Icon name={item.icon} size={layout.glyph} color={palette.cardAccent} />
                  </div>
                )}
                <div style={{ ...crispText, flex: 1, minWidth: 0, paddingTop: layout.chip > 0 && !layout.stacked ? Math.max(0, (layout.chip - layout.titleFont * 1.2) / 2) : 0, fontSize: layout.titleFont, lineHeight: 1.2, fontWeight: 600, letterSpacing: "-0.01em", textWrap: "balance" }}>{item.title}</div>
              </div>
              {item.body === undefined ? null : (
                <div style={{ ...crispText, marginTop: layout.bodyGap, fontFamily: font.body.cssFamily, fontSize: layout.bodyFont, lineHeight: 1.4, fontWeight: 500, color: palette.cardMuted, textWrap: "pretty" }}>{item.body}</div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
