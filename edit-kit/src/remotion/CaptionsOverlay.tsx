import type { CSSProperties } from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from "remotion";
import type { CaptionPage } from "../catalog/props.js";
import { useTokens } from "./tokens-context.js";

const ENTRANCE_FRAMES = 4;

type PageWord = NonNullable<CaptionPage["words"]>[number];

export function findCaptionPage(pages: readonly CaptionPage[], frame: number): CaptionPage | undefined {
  return pages.find((page) => frame >= page.startFrame && frame < page.endFrame);
}

/** Splits a page's words back into its planned lines; null when the word list does not match the line text. */
export function wordsByLine(page: CaptionPage): PageWord[][] | null {
  const words = page.words;
  if (words === undefined) return null;
  const counts = page.lines.map((line) => line.split(/\s+/).filter((token) => token !== "").length);
  if (counts.reduce((sum, count) => sum + count, 0) !== words.length) return null;
  let cursor = 0;
  return counts.map((count) => {
    const row = words.slice(cursor, cursor + count);
    cursor += count;
    return row;
  });
}

/** The one global caption overlay: drawn above every scene, so transitions never move it. Frames are absolute. */
export function CaptionsOverlay({ pages }: { pages: readonly CaptionPage[] }) {
  const frame = useCurrentFrame();
  const { captions, font, color } = useTokens();
  const page = findCaptionPage(pages, frame);
  if (page === undefined) return null;

  const entrance = interpolate(frame - page.startFrame, [0, ENTRANCE_FRAMES], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
  const rise = Math.round((1 - entrance) * captions.fontSize * 0.35);
  const anchorStyle: CSSProperties = captions.anchor === "bottom" ? { bottom: captions.offset } : captions.anchor === "top" ? { top: captions.offset } : { top: "50%" };
  const shift = captions.anchor === "middle" ? `translateY(calc(-50% + ${rise}px))` : `translateY(${rise}px)`;
  const rows = wordsByLine(page);

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div style={{ position: "absolute", left: 0, right: 0, display: "flex", justifyContent: "center", opacity: entrance, transform: shift, ...anchorStyle }}>
        <div
          style={{
            maxWidth: captions.maxWidth,
            boxSizing: "border-box",
            padding: `${captions.paddingY}px ${captions.paddingX}px`,
            borderRadius: captions.radius,
            background: captions.plateRgba,
            color: captions.textColor,
            fontFamily: font.body.cssFamily,
            fontSize: captions.fontSize,
            fontWeight: captions.fontWeight,
            lineHeight: `${captions.lineHeight}px`,
            textAlign: "center",
          }}
        >
          {rows === null
            ? page.lines.map((line, index) => <div key={index}>{line}</div>)
            : rows.map((row, rowIndex) => (
                <div key={rowIndex} style={{ display: "flex", justifyContent: "center", flexWrap: "wrap", columnGap: "0.28em" }}>
                  {row.map((word, wordIndex) => {
                    const active = frame >= word.startFrame && frame < word.endFrame;
                    const upcoming = frame < word.startFrame;
                    return (
                      <span key={wordIndex} style={{ whiteSpace: "pre", opacity: upcoming ? 0.72 : 1, boxShadow: active ? `inset 0 -0.12em 0 ${color.accent}` : "none" }}>
                        {word.text}
                      </span>
                    );
                  })}
                </div>
              ))}
        </div>
      </div>
    </AbsoluteFill>
  );
}
