import type { CSSProperties } from "react";
import { OffthreadVideo } from "remotion";
import type { PresenterProps } from "../../catalog/props.js";
import type { PipCorner } from "../../preset/resolve.js";
import { resolveAssetSrc, useAssets, useGlobalFrame, useSpeechLevel, useTokens } from "../tokens-context.js";

export const DEFAULT_PLACEHOLDER_LABEL = "PLACEHOLDER PRESENTER - not a real person";
/** The planner's label for a clip that carries no disclosure of its own; only a different label (an AI disclosure) is drawn over a clip. */
export const DEFAULT_CLIP_LABEL = "Presenter clip";

const CORNERS: Record<NonNullable<PresenterProps["bubbleCorner"]>, PipCorner> = {
  "top-right": "topRight",
  "bottom-right": "bottomRight",
  "bottom-left": "bottomLeft",
  "top-left": "topLeft",
};

const BACKDROP = "linear-gradient(165deg, #ebe8f0 0%, #d8d4e0 100%)";
const VIGNETTE = "radial-gradient(ellipse at 50% 40%, rgba(22, 21, 22, 0) 55%, rgba(22, 21, 22, 0.26) 100%)";

interface Size {
  w: number;
  h: number;
}

/** "full" fills the canvas; "bubble" is the preset's picture-in-picture rectangle with its border and shadow. */
function usePresenterFrame(props: PresenterProps): { size: Size; style: CSSProperties } {
  const tokens = useTokens();
  if (props.framing === "full") {
    return { size: { w: tokens.canvas.width, h: tokens.canvas.height }, style: { position: "absolute", inset: 0, overflow: "hidden" } };
  }
  const corner = props.bubbleCorner === undefined ? tokens.pip.defaultCorner : CORNERS[props.bubbleCorner];
  const rect = tokens.pipRect(corner);
  return {
    size: { w: rect.w - 2 * rect.border, h: rect.h - 2 * rect.border },
    style: {
      position: "absolute",
      left: rect.x,
      top: rect.y,
      width: rect.w,
      height: rect.h,
      boxSizing: "border-box",
      borderRadius: rect.radius,
      border: rect.border > 0 ? `${rect.border}px solid ${tokens.pip.borderColor}` : "none",
      boxShadow: tokens.card.boxShadow,
      overflow: "hidden",
    },
  };
}

/** The small dark label on a presenter: the placeholder notice, or the AI disclosure on a real clip. "Title - subtitle" makes two lines. */
function LabelPill({ size, label, full }: { size: Size; label: string; full: boolean }) {
  const { color, font, safe } = useTokens();
  const [title = label, ...rest] = label.split(" - ");
  const subtitle = rest.join(" - ");
  const fontPx = full ? size.h * 0.024 : size.w * 0.048;
  const pillPosition: CSSProperties = full ? { left: safe.left, top: safe.top } : { left: 0, right: 0, bottom: size.w * 0.05, display: "flex", justifyContent: "center" };
  return (
    <div style={{ position: "absolute", ...pillPosition }}>
      <div
        style={{
          maxWidth: full ? "none" : "92%",
          whiteSpace: full ? "nowrap" : "normal",
          boxSizing: "border-box",
          background: "rgba(22, 21, 22, 0.86)",
          color: color.inkOnDark,
          borderRadius: fontPx * 1.1,
          padding: `${fontPx * 0.5}px ${fontPx * 0.95}px`,
          fontFamily: font.body.cssFamily,
          fontSize: fontPx,
          lineHeight: 1.25,
          textAlign: full ? "left" : "center",
        }}
      >
        <div style={{ fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase" }}>{title}</div>
        {subtitle === "" ? null : <div style={{ fontWeight: 500, fontSize: "0.84em", letterSpacing: "0.02em" }}>{subtitle}</div>}
      </div>
    </div>
  );
}

/** A faceless generic bust: warm greys, mouth and head motion follow the narration level. Never a likeness. */
function PlaceholderBust({ size, label, full }: { size: Size; label: string; full: boolean }) {
  const { canvas } = useTokens();
  const level = useSpeechLevel();
  const seconds = useGlobalFrame() / canvas.fps;
  const bust = size.h * (full ? 0.94 : 0.86);
  const bob = -level * bust * 0.004 + Math.sin(seconds * 1.3) * bust * 0.002;
  const tilt = Math.sin(seconds * 0.9) * 0.45 + level * 0.35;
  const eyeHeight = seconds % 3.9 < 0.13 ? 0.9 : 4.6;
  const mouthWidth = 26 + level * 10;
  const mouthHeight = 3 + level * 17;

  return (
    <div style={{ position: "absolute", inset: 0, background: BACKDROP }}>
      <svg viewBox="0 0 400 500" width={bust * 0.8} height={bust} style={{ position: "absolute", left: "50%", bottom: 0, transform: `translateX(-50%) translateY(${bob}px)` }}>
        <defs>
          <linearGradient id="kit-bust-skin" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#d9d2ca" />
            <stop offset="1" stopColor="#c2bab1" />
          </linearGradient>
          <linearGradient id="kit-bust-jacket" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#938e89" />
            <stop offset="1" stopColor="#6f6a65" />
          </linearGradient>
        </defs>
        <path d="M0 500 L0 448 C0 402 44 376 108 358 C142 349 162 342 174 332 L226 332 C238 342 258 349 292 358 C356 376 400 402 400 448 L400 500 Z" fill="url(#kit-bust-jacket)" />
        <path d="M170 330 L230 330 L200 410 Z" fill="#eceae7" />
        <path d="M166 328 L198 414 M234 328 L202 414" stroke="#605b57" strokeWidth="3" strokeLinecap="round" fill="none" opacity="0.55" />
        <g transform={`rotate(${tilt} 200 340)`}>
          <path d="M172 276 L228 276 L230 338 C218 354 182 354 170 338 Z" fill="#bcb4ab" />
          <ellipse cx="124" cy="222" rx="11" ry="19" fill="#c8c0b7" />
          <ellipse cx="276" cy="222" rx="11" ry="19" fill="#c8c0b7" />
          <ellipse cx="200" cy="212" rx="77" ry="94" fill="url(#kit-bust-skin)" />
          <path d="M122 206 C116 134 156 104 200 104 C244 104 284 134 278 206 C266 170 244 152 200 150 C156 152 134 170 122 206 Z" fill="#7a746e" />
          <ellipse cx="172" cy="216" rx="4.6" ry={eyeHeight} fill="#5f5953" />
          <ellipse cx="228" cy="216" rx="4.6" ry={eyeHeight} fill="#5f5953" />
          <rect x={200 - mouthWidth / 2} y={266 - mouthHeight / 2} width={mouthWidth} height={mouthHeight} rx={Math.min(mouthWidth, mouthHeight) / 2} fill="#7d746d" />
        </g>
      </svg>
      <LabelPill size={size} label={label} full={full} />
    </div>
  );
}

/** The clip is aligned to narration time: local frame 0 of this layer shows the clip at narrationOffsetMs. */
function ClipVideo({ offsetMs }: { offsetMs: number }) {
  const assets = useAssets();
  const { fps } = useTokens().canvas;
  if (assets.presenterClipSrc === undefined) throw new Error('presenter mode "clip" needs assets.presenterClipSrc');
  return <OffthreadVideo src={resolveAssetSrc(assets.presenterClipSrc)} trimBefore={Math.round((offsetMs / 1000) * fps)} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />;
}

export function Presenter(props: PresenterProps) {
  const frame = usePresenterFrame(props);
  return (
    <div style={frame.style}>
      {props.mode === "clip" ? <ClipVideo offsetMs={props.narrationOffsetMs} /> : <PlaceholderBust size={frame.size} label={props.label ?? DEFAULT_PLACEHOLDER_LABEL} full={props.framing === "full"} />}
      <div style={{ position: "absolute", inset: 0, pointerEvents: "none", background: VIGNETTE }} />
      {props.mode === "clip" && props.label !== undefined && props.label !== DEFAULT_CLIP_LABEL ? <LabelPill size={frame.size} label={props.label} full={props.framing === "full"} /> : null}
    </div>
  );
}
