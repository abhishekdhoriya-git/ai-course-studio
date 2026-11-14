import { Fragment, type ReactNode } from "react";
import { useCurrentFrame } from "remotion";
import type { LowerThirdProps, StatementLinesProps, TitleKineticProps } from "../../catalog/props.js";
import { AccentRuns, crispText, rise, useClearArea, useLayerFrames, useReveal } from "./common.js";
import { accentWords, bestPlan, estimateWidth, fitText, mixHex, plainText, planStatement, planTitle, revealProgress, rgba, wordStarts, type Rect } from "./layout.js";
import { pushInScale, revealStarts, withExit } from "./pacing.js";
import { useTokens } from "../tokens-context.js";

/** Slow continuous push-in about the middle of the content block, so a scene between reveals never reads as a frozen slide. */
function PushIn({ rects, children }: { rects: Array<Rect | undefined>; children: ReactNode }) {
  const frame = useCurrentFrame();
  const duration = useLayerFrames();
  const boxes = rects.filter((rect): rect is Rect => rect !== undefined);
  const centre = (low: (box: Rect) => number, high: (box: Rect) => number): number => (Math.min(...boxes.map(low)) + Math.max(...boxes.map(high))) / 2;
  const origin = boxes.length === 0 ? "50% 50%" : `${centre((box) => box.x, (box) => box.x + box.w)}px ${centre((box) => box.y, (box) => box.y + box.h)}px`;
  return <div style={{ position: "absolute", inset: 0, transformOrigin: origin, transform: `scale(${pushInScale(frame, duration).toFixed(6)})` }}>{children}</div>;
}

/** Hero headline: words enter one after another (fast, eased), accent words in the accent colour, then the subtitle (the last reveal, about one hold before the layer ends); fitted clear of the bubble. */
export function TitleKinetic({ text, subtitle, align, avoidCorner }: TitleKineticProps) {
  const { tokens, regions } = useClearArea(avoidCorner);
  const reveal = useReveal();
  const duration = useLayerFrames();
  const { headline, color, font, motion } = tokens;
  const mode: "center" | "left" = align ?? (headline.align === "left" ? "left" : "center");
  const plan = bestPlan(regions.map((region) => planTitle({ region, align: mode, anchorX: headline.x, maxWidth: headline.maxWidth, baseFont: headline.fontSize, text: plainText(text), subtitle })));
  const words = accentWords(text);
  const starts = wordStarts(words.length, duration, motion);
  const lastStart = starts[starts.length - 1] ?? 0;
  const subtitleStart = Math.max(lastStart + motion.entranceFrames, revealStarts(2, duration, withExit(motion, tokens.transitions))[1] ?? 0);

  return (
    <div style={{ position: "absolute", inset: 0, color: color.ink, fontFamily: font.heading.cssFamily }}>
      <PushIn rects={[plan.headRect, plan.subRect]}>
        <div style={{ ...crispText, position: "absolute", left: plan.headRect.x, top: plan.headRect.y, width: plan.headRect.w, textAlign: mode, fontSize: plan.head.fontSize, lineHeight: `${plan.head.lineHeight}px`, fontWeight: 700, letterSpacing: "-0.025em", textWrap: "balance" }}>
          {words.map((word, index) => (
            <Fragment key={index}>
              {word.spaceBefore ? " " : null}
              <span style={{ display: "inline-block", color: word.accent ? color.accent : undefined, ...rise(reveal(starts[index] ?? 0), plan.head.fontSize * 0.3) }}>{word.word}</span>
            </Fragment>
          ))}
        </div>
        {plan.sub === undefined || plan.subRect === undefined || subtitle === undefined ? null : (
          <div style={{ ...crispText, position: "absolute", left: plan.subRect.x, top: plan.subRect.y, width: plan.subRect.w, textAlign: mode, fontFamily: font.body.cssFamily, fontSize: plan.sub.fontSize, lineHeight: `${plan.sub.lineHeight}px`, fontWeight: 500, color: rgba(color.ink, 0.62), textWrap: "balance", ...rise(reveal(subtitleStart), plan.head.fontSize * 0.2) }}>
            {subtitle}
          </div>
        )}
      </PushIn>
    </div>
  );
}

/** Heading, then lines spread evenly over the layer (the last one done about one hold before it ends); the current line is ink, earlier ones settle to a muted tone (focus "all" keeps every line ink). */
export function StatementLines({ heading, lines, focus, avoidCorner }: StatementLinesProps) {
  const { tokens, regions } = useClearArea(avoidCorner);
  const frame = useCurrentFrame();
  const reveal = useReveal();
  const duration = useLayerFrames();
  const { headline, color, font, motion } = tokens;
  const plan = bestPlan(regions.map((region) => planStatement({ region, anchorX: headline.x, maxWidth: headline.maxWidth, baseFont: headline.fontSize, heading: heading === undefined ? undefined : plainText(heading), lines: lines.map(plainText) })));
  const offset = heading === undefined ? 0 : 1;
  const enterFrames = motion.entranceFrames * 2;
  const settleFrames = motion.staggerFrames;
  const starts = revealStarts(lines.length + offset, duration, withExit(motion, tokens.transitions), { tail: enterFrames + settleFrames });
  const muted = mixHex(color.ink, color.background, 0.72);
  const headingRect = plan.headingRect;
  // The reference's heading opens large and dark, alone in the middle of the block, then shrinks, greys and moves up; it finishes just as the first line starts so the two never overlap.
  const shrinkFrames = motion.staggerFrames;
  const shrink = headingRect === undefined ? 1 : revealProgress(frame, (starts[1] ?? Number.POSITIVE_INFINITY) - shrinkFrames, shrinkFrames);
  const blockBottom = Math.max(headingRect?.y ?? 0, ...plan.lines.map((line) => line.rect.y + line.rect.h));
  const headingCentre = headingRect === undefined ? 0 : headingRect.y + headingRect.h / 2;
  const headingTextWidth = heading === undefined ? 0 : estimateWidth(plainText(heading), plan.headingFont, 700);
  const grow = headingRect === undefined ? 1 : Math.max(1, Math.min(1.55, headingRect.w / Math.max(1, headingTextWidth)));
  const headingScale = 1 + (grow - 1) * (1 - shrink);
  const headingShift = headingRect === undefined ? 0 : ((headingRect.y + blockBottom) / 2 - headingCentre) * (1 - shrink);

  return (
    <div style={{ position: "absolute", inset: 0, color: color.ink, fontFamily: font.heading.cssFamily }}>
      <PushIn rects={[headingRect, ...plan.lines.map((line) => line.rect)]}>
        {heading === undefined || headingRect === undefined ? null : (
          <div style={{ position: "absolute", left: headingRect.x, top: headingRect.y, width: headingRect.w, transformOrigin: "0% 50%", transform: `translateY(${headingShift.toFixed(2)}px) scale(${headingScale.toFixed(4)})`, color: mixHex(color.ink, muted, shrink * 0.9) }}>
            <div style={{ ...crispText, fontSize: plan.headingFont, lineHeight: 1.2, fontWeight: 700, letterSpacing: "-0.02em", textWrap: "balance", ...rise(reveal(starts[0] ?? 0), headline.fontSize * 0.15) }}>
              <AccentRuns text={heading} accent={color.accent} />
            </div>
          </div>
        )}
        {plan.lines.map((line, index) => {
          const text = lines[index] ?? "";
          const settle = focus === "all" ? 0 : revealProgress(frame, (starts[index + offset + 1] ?? Number.POSITIVE_INFINITY) + enterFrames, settleFrames);
          return (
            <div key={index} style={{ ...crispText, position: "absolute", left: line.rect.x, top: line.rect.y, width: line.rect.w, fontSize: plan.lineFont, lineHeight: `${plan.lineHeight}px`, fontWeight: 700, letterSpacing: "-0.025em", textWrap: "pretty", color: mixHex(color.ink, muted, settle), ...rise(reveal(starts[index + offset] ?? 0, enterFrames), headline.fontSize * 0.28) }}>
              <AccentRuns text={text} accent={color.accent} />
            </div>
          );
        })}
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
