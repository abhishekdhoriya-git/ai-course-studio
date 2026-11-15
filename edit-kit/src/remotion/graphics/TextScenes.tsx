import { Fragment, type ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import type { LowerThirdProps, StatementLinesProps, TitleKineticProps } from "../../catalog/props.js";
import { useTokens } from "../tokens-context.js";
import { Kicker, useScene } from "./Chrome.js";
import { AccentRuns, crispText, rise, useLayerFrames, useReveal } from "./common.js";
import { accentWords, bestPlan, fitText, mixHex, plainText, planStatement, planTitle, revealProgress, rgba, wordStarts, type Rect } from "./layout.js";
import { pushInScale, revealStarts, withExit } from "./pacing.js";

/** Slow continuous push-in about the middle of the content block, so a scene between reveals never reads as a frozen slide. */
function PushIn({ rects, children }: { rects: Array<Rect | undefined>; children: ReactNode }) {
  const frame = useCurrentFrame();
  const duration = useLayerFrames();
  const boxes = rects.filter((rect): rect is Rect => rect !== undefined);
  const centre = (low: (box: Rect) => number, high: (box: Rect) => number): number => (Math.min(...boxes.map(low)) + Math.max(...boxes.map(high))) / 2;
  const origin = boxes.length === 0 ? "50% 50%" : `${centre((box) => box.x, (box) => box.x + box.w)}px ${centre((box) => box.y, (box) => box.y + box.h)}px`;
  return <div style={{ position: "absolute", inset: 0, transformOrigin: origin, transform: `scale(${pushInScale(frame, duration).toFixed(6)})` }}>{children}</div>;
}

/** Hero headline: words enter one after another (fast, eased), accent words in the accent colour, then the subtitle (the last reveal, about one hold before the layer ends); fitted clear of the bubble and of the kicker band. */
export function TitleKinetic({ text, subtitle, align, avoidCorner, tone, kicker }: TitleKineticProps) {
  const { tokens, regions, palette, kicker: label } = useScene({ tone, kicker, avoidCorner });
  const reveal = useReveal();
  const duration = useLayerFrames();
  const { headline, font, motion } = tokens;
  const mode: "center" | "left" = align ?? (headline.align === "left" ? "left" : "center");
  const plan = bestPlan(regions.map((region) => planTitle({ region, align: mode, anchorX: headline.x, maxWidth: headline.maxWidth, baseFont: headline.fontSize, text: plainText(text), subtitle })));
  const words = accentWords(text);
  const starts = wordStarts(words.length, duration, motion);
  const lastStart = starts[starts.length - 1] ?? 0;
  const subtitleStart = Math.max(lastStart + motion.entranceFrames, revealStarts(2, duration, withExit(motion, tokens.transitions))[1] ?? 0);

  return (
    <div style={{ position: "absolute", inset: 0, color: palette.ink, fontFamily: font.heading.cssFamily }}>
      {label === undefined ? null : <Kicker metrics={label} palette={palette} avoidCorner={avoidCorner} />}
      <PushIn rects={[plan.headRect, plan.subRect]}>
        <div style={{ ...crispText, position: "absolute", left: plan.headRect.x, top: plan.headRect.y, width: plan.headRect.w, textAlign: mode, fontSize: plan.head.fontSize, lineHeight: `${plan.head.lineHeight}px`, fontWeight: 700, letterSpacing: "-0.025em", textWrap: "balance" }}>
          {words.map((word, index) => (
            <Fragment key={index}>
              {word.spaceBefore ? " " : null}
              <span style={{ display: "inline-block", color: word.accent ? palette.accent : undefined, ...rise(reveal(starts[index] ?? 0), plan.head.fontSize * 0.3) }}>{word.word}</span>
            </Fragment>
          ))}
        </div>
        {plan.sub === undefined || plan.subRect === undefined || subtitle === undefined ? null : (
          <div style={{ ...crispText, position: "absolute", left: plan.subRect.x, top: plan.subRect.y, width: plan.subRect.w, textAlign: mode, fontFamily: font.body.cssFamily, fontSize: plan.sub.fontSize, lineHeight: `${plan.sub.lineHeight}px`, fontWeight: 500, color: palette.muted, textWrap: "balance", ...rise(reveal(subtitleStart), plan.head.fontSize * 0.2) }}>
            {subtitle}
          </div>
        )}
      </PushIn>
    </div>
  );
}

/** Opacity of a line that is on the page but not spoken yet. */
const GHOST = 0.22;

/**
 * Heading (a smaller lead-in, muted) and the lines, all in place from the first frame so no still looks empty: upcoming lines are faint,
 * the line being spoken is ink, earlier lines settle to the muted tone (focus "all" keeps every line ink). The type is the largest that fits.
 */
export function StatementLines({ heading, lines, focus, avoidCorner, tone, kicker }: StatementLinesProps) {
  const { tokens, regions, palette, kicker: label } = useScene({ tone, kicker, avoidCorner });
  const frame = useCurrentFrame();
  const reveal = useReveal();
  const duration = useLayerFrames();
  const { headline, font, motion } = tokens;
  const plan = bestPlan(regions.map((region) => planStatement({ region, anchorX: headline.x, maxWidth: headline.maxWidth, baseFont: headline.fontSize, heading: heading === undefined ? undefined : plainText(heading), lines: lines.map(plainText) })));
  const enterFrames = motion.entranceFrames * 2;
  const settleFrames = motion.staggerFrames;
  const starts = revealStarts(lines.length, duration, withExit(motion, tokens.transitions), { first: motion.entranceFrames, tail: enterFrames + settleFrames });
  const headingRect = plan.headingRect;

  return (
    <div style={{ position: "absolute", inset: 0, color: palette.ink, fontFamily: font.heading.cssFamily }}>
      {label === undefined ? null : <Kicker metrics={label} palette={palette} avoidCorner={avoidCorner} />}
      <PushIn rects={[headingRect, ...plan.lines.map((line) => line.rect)]}>
        {/* One block centred on the planned rectangle: the heading and the lines flow inside it, so a line that wraps less in the browser than in the width estimate leaves no gap. */}
        <div style={{ position: "absolute", left: plan.block.x, top: plan.block.y, width: plan.lines[0]?.rect.w ?? plan.block.w, height: plan.block.h, display: "flex", flexDirection: "column", justifyContent: "center" }}>
          {heading === undefined || headingRect === undefined ? null : (
            <div style={{ ...crispText, marginBottom: Math.round(plan.headingFont * 0.7), fontSize: plan.headingFont, lineHeight: 1.2, fontWeight: 700, letterSpacing: "-0.02em", textWrap: "balance", color: palette.muted, ...rise(reveal(0), headline.fontSize * 0.15) }}>
              <AccentRuns text={heading} accent={palette.accent} />
            </div>
          )}
          {plan.lines.map((_, index) => {
            const lit = reveal(starts[index] ?? 0, enterFrames);
            const settle = focus === "all" ? 0 : revealProgress(frame, (starts[index + 1] ?? Number.POSITIVE_INFINITY) + enterFrames, settleFrames);
            return (
              <div
                key={index}
                style={{
                  ...crispText,
                  marginTop: index === 0 ? 0 : Math.round(plan.lineFont * 0.3),
                  fontSize: plan.lineFont,
                  lineHeight: `${plan.lineHeight}px`,
                  fontWeight: 700,
                  letterSpacing: "-0.025em",
                  textWrap: "balance",
                  color: mixHex(palette.ink, palette.muted, settle),
                  ...(lit >= 1 ? {} : { opacity: GHOST + (1 - GHOST) * lit, transform: `translateY(${((1 - lit) * headline.fontSize * 0.14).toFixed(2)}px)` }),
                }}
              >
                <AccentRuns text={lines[index] ?? ""} accent={palette.accent} />
              </div>
            );
          })}
        </div>
      </PushIn>
    </div>
  );
}

/** Name plate for the presenter: white card, accent bar, title + subtitle; sits above the caption band at the left safe margin. */
export function LowerThird({ title, subtitle }: LowerThirdProps) {
  const tokens = useTokens();
  const reveal = useReveal();
  const { canvas, safe, headline, captions, color, font, card } = tokens;
  const base = headline.fontSize;
  const pad = Math.round(base * 0.3);
  const bar = Math.max(3, Math.round(base * 0.06));
  const barGap = Math.round(base * 0.22);
  const maxWidth = Math.round(canvas.width * 0.4);
  const inner = maxWidth - 2 * pad - bar - barGap;
  const titleFit = fitText({ text: title, maxWidth: inner, maxHeight: base * 0.9, maxFont: base * 0.5, minFont: base * 0.28, weight: 700, lineHeightEm: 1.2, maxLines: 2 });
  const subFit = subtitle === undefined ? undefined : fitText({ text: subtitle, maxWidth: inner, maxHeight: base * 0.7, maxFont: base * 0.33, minFont: base * 0.22, weight: 500, lineHeightEm: 1.3, maxLines: 2 });
  const gap = subFit === undefined ? 0 : Math.round(base * 0.08);
  const contentW = Math.max(titleFit.width, subFit?.width ?? 0);
  const width = Math.min(maxWidth, Math.ceil(contentW) + 2 * pad + bar + barGap);
  const height = Math.round(titleFit.height + gap + (subFit?.height ?? 0)) + 2 * pad;
  const left = safe.left;
  const top = canvas.height - captions.offset - captions.maxHeight - Math.round(base * 0.35) - height;
  const progress = reveal(0, tokens.motion.entranceFrames * 1.5);

  return (
    <div style={{ position: "absolute", left, top, width, height, boxSizing: "border-box", padding: pad, display: "flex", gap: barGap, background: "#ffffff", borderRadius: card.radius, boxShadow: card.boxShadow, color: color.ink, fontFamily: font.heading.cssFamily, ...(progress >= 1 ? {} : { opacity: progress, transform: `translateX(${Math.round((1 - progress) * -base * 0.5)}px)` }) }}>
      <div style={{ flex: "none", width: bar, borderRadius: bar, background: color.accent }} />
      <div style={{ minWidth: 0 }}>
        <div style={{ ...crispText, fontSize: titleFit.fontSize, lineHeight: `${titleFit.lineHeight}px`, fontWeight: 700, letterSpacing: "-0.02em" }}>{title}</div>
        {subFit === undefined || subtitle === undefined ? null : (
          <div style={{ ...crispText, marginTop: gap, fontFamily: font.body.cssFamily, fontSize: subFit.fontSize, lineHeight: `${subFit.lineHeight}px`, fontWeight: 500, color: rgba(color.ink, 0.6) }}>{subtitle}</div>
        )}
      </div>
    </div>
  );
}
