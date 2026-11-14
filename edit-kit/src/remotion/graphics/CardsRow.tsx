import type { CardsRowProps } from "../../catalog/props.js";
import { AccentRuns, crispText, Icon, rise, useClearArea, useLayerFrames, useReveal } from "./common.js";
import { bestPlan, fitStagger, planCardsRow, plainText, rgba } from "./layout.js";

/** Heading (+ pill) over a row of white cards: big accent index, icon chip + title, muted body; entrances staggered, then still. */
export function CardsRow({ heading, pill, avoidCorner, cards }: CardsRowProps) {
  const { tokens, regions, gap } = useClearArea(avoidCorner);
  const reveal = useReveal();
  const duration = useLayerFrames();
  const { color, font, card, motion, headline } = tokens;
  const specs = cards.map((item) => ({ index: item.index, title: item.title, body: item.body, icon: item.icon !== undefined }));
  const plan = bestPlan(regions.map((region) => planCardsRow({ region, baseFont: headline.fontSize, gap, heading: heading === undefined ? undefined : plainText(heading), pill, cards: specs })));
  const first = motion.entranceFrames;
  const stagger = fitStagger(cards.length, duration, motion, first);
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
              background: "#ffffff",
              borderRadius: card.radius,
              boxShadow: card.boxShadow,
              ...rise(reveal(first + index * stagger), headline.fontSize * 0.3, 0.97),
            }}
          >
            {item.index === undefined ? null : <div style={{ ...crispText, fontSize: layout.indexFont, lineHeight: 1, fontWeight: 700, letterSpacing: "-0.03em", color: color.accent, marginBottom: layout.indexGap }}>{item.index}</div>}
            <div style={{ display: "flex", alignItems: "flex-start", gap: layout.chipGap }}>
              {item.icon === undefined || layout.chip === 0 ? null : (
                <div style={{ flex: "none", width: layout.chip, height: layout.chip, borderRadius: Math.round(layout.chip * 0.3), background: rgba(color.accent, 0.1), display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Icon name={item.icon} size={Math.round(layout.chip * 0.58)} color={color.accent} />
                </div>
              )}
              <div style={{ ...crispText, flex: 1, minWidth: 0, paddingTop: layout.chip > 0 ? Math.max(0, (layout.chip - layout.titleFont * 1.22) / 2) : 0, fontSize: layout.titleFont, lineHeight: 1.22, fontWeight: 600, letterSpacing: "-0.01em", textWrap: "balance" }}>{item.title}</div>
            </div>
            {item.body === undefined ? null : (
              <div style={{ ...crispText, marginTop: layout.bodyGap, fontFamily: font.body.cssFamily, fontSize: layout.bodyFont, lineHeight: 1.42, fontWeight: 500, color: rgba(color.ink, 0.58), textWrap: "pretty" }}>{item.body}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}
