import { useCurrentFrame } from "remotion";
import type { CardsRowProps } from "../../catalog/props.js";
import { AccentRuns, crispText, Icon, rise, useClearArea, useLayerFrames, useReveal } from "./common.js";
import { bestPlan, planCardsRow, plainText, rgba } from "./layout.js";
import { cardLook, cardsTimeline, focusWeights, withExit } from "./pacing.js";

/**
 * Heading (+ pill) over a row of white cards: big accent index, icon chip + title, muted body. The heading settles, the cards enter spread
 * over the layer, then a spotlight moves card by card (the focused card lifts and glows, its neighbours soften, its body text is revealed
 * the first time it is focused) and releases to the neutral state about one preset hold before the layer ends.
 */
export function CardsRow({ heading, pill, avoidCorner, cards }: CardsRowProps) {
  const { tokens, regions, gap } = useClearArea(avoidCorner);
  const reveal = useReveal();
  const frame = useCurrentFrame();
  const duration = useLayerFrames();
  const { color, font, card, motion, headline, canvas } = tokens;
  const specs = cards.map((item) => ({ index: item.index, title: item.title, body: item.body, icon: item.icon !== undefined }));
  const plan = bestPlan(regions.map((region) => planCardsRow({ region, baseFont: headline.fontSize, gap, heading: heading === undefined ? undefined : plainText(heading), pill, cards: specs })));
  const first = motion.entranceFrames;
  const timeline = cardsTimeline(cards.length, duration, withExit(motion, tokens.transitions), heading !== undefined);
  const weights = focusWeights(frame, timeline.focus, timeline.crossfade);
  const spot = Math.min(1, weights.reduce((sum, weight) => sum + weight, 0));
  const headingRect = plan.headingRect;

  return (
    <div style={{ position: "absolute", inset: 0, color: color.ink, fontFamily: font.heading.cssFamily }}>
      {heading === undefined || plan.heading === undefined || headingRect === undefined ? null : (
        <div style={{ ...crispText, position: "absolute", left: headingRect.x, top: headingRect.y, width: headingRect.w, textAlign: "center", fontSize: plan.heading.fontSize, lineHeight: `${plan.heading.lineHeight}px`, fontWeight: 700, letterSpacing: "-0.025em", textWrap: "balance", ...rise(reveal(0), headline.fontSize * 0.2) }}>
          <AccentRuns text={heading} accent={color.accent} />
          {pill === undefined || plan.pill === undefined ? null : (
            <span
              style={{
                display: "inline-block",
                marginLeft: Math.round(plan.pill.font * 0.7),
                padding: `${plan.pill.padY}px ${plan.pill.padX}px`,
                borderRadius: 999,
                background: rgba(color.accent, 0.12),
                color: color.accent,
                fontSize: plan.pill.font,
                lineHeight: `${Math.round(plan.pill.font * 1.2)}px`,
                fontWeight: 600,
                letterSpacing: "0",
                verticalAlign: "middle",
                whiteSpace: "nowrap",
                ...rise(reveal(first), headline.fontSize * 0.12),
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
        const enter = rise(reveal(timeline.cardStarts[index] ?? 0, timeline.enterFrames), headline.fontSize * 0.3, 0.97);
        const lifted = look.scale === 1 ? undefined : `translateY(${(-look.lift).toFixed(2)}px) scale(${look.scale.toFixed(4)})`;
        const transform = [enter.transform, lifted].filter((part): part is string => typeof part === "string").join(" ");
        const opacity = (typeof enter.opacity === "number" ? enter.opacity : 1) * look.opacity;
        const lit = look.glow;
        const shadow =
          lit === 0
            ? card.boxShadow
            : [
                card.boxShadow,
                `0 ${(26 * look.unit * lit).toFixed(1)}px ${(60 * look.unit * lit).toFixed(1)}px ${(-10 * look.unit * lit).toFixed(1)}px ${rgba(color.ink, 0.2 * lit)}`,
                `0 0 ${(70 * look.unit * lit).toFixed(1)}px ${(6 * look.unit * lit).toFixed(1)}px ${rgba(color.accent, 0.36 * lit)}`,
                `0 0 0 ${(3 * look.unit * lit).toFixed(1)}px ${rgba(color.accent, 0.5 * lit)}`,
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
              background: "#ffffff",
              borderRadius: card.radius,
              boxShadow: shadow,
              zIndex: lit > 0.5 ? 2 : 1,
              ...(transform === "" ? {} : { transform }),
              ...(opacity === 1 ? {} : { opacity }),
              ...(look.blur > 0 ? { filter: `blur(${look.blur.toFixed(2)}px)` } : {}),
            }}
          >
            {item.index === undefined ? null : <div style={{ ...crispText, fontSize: layout.indexFont, lineHeight: 1, fontWeight: 700, letterSpacing: "-0.03em", color: color.accent }}>{item.index}</div>}
            <div>
            <div style={{ display: "flex", alignItems: "flex-start", gap: layout.chipGap }}>
              {item.icon === undefined || layout.chip === 0 ? null : (
                <div style={{ flex: "none", width: layout.chip, height: layout.chip, borderRadius: Math.round(layout.chip * 0.3), background: rgba(color.accent, 0.1), display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Icon name={item.icon} size={Math.round(layout.chip * 0.58)} color={color.accent} />
                </div>
              )}
              <div style={{ ...crispText, flex: 1, minWidth: 0, paddingTop: layout.chip > 0 ? Math.max(0, (layout.chip - layout.titleFont * 1.22) / 2) : 0, fontSize: layout.titleFont, lineHeight: 1.22, fontWeight: 600, letterSpacing: "-0.01em", textWrap: "balance" }}>{item.title}</div>
            </div>
            {item.body === undefined ? null : (
              <div style={{ ...crispText, marginTop: layout.bodyGap, fontFamily: font.body.cssFamily, fontSize: layout.bodyFont, lineHeight: 1.42, fontWeight: 500, color: rgba(color.ink, 0.58), textWrap: "pretty", ...rise(reveal(timeline.bodyStarts[index] ?? 0, timeline.crossfade), headline.fontSize * 0.12) }}>{item.body}</div>
            )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
