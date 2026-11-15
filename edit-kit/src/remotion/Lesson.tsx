import { createElement, useMemo, type ComponentType, type ReactNode } from "react";
import { AbsoluteFill, Easing, Sequence, getRemotionEnvironment } from "remotion";
import { TransitionSeries, linearTiming, type TransitionPresentation } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { none } from "@remotion/transitions/none";
import { slide } from "@remotion/transitions/slide";
import { wipe } from "@remotion/transitions/wipe";
import { isComponentId, parseComponentProps } from "../catalog/props.js";
import { mapTimeline, type MappedLayer, type MappedScene } from "../core/timeline-map.js";
import { AudioTracks } from "./AudioTracks.js";
import { Background } from "./Background.js";
import { CaptionsOverlay } from "./CaptionsOverlay.js";
import type { LessonProps } from "./props.js";
import { registry } from "./registry.js";
import { LayerProvider, TokensProvider, type LayerInfo } from "./tokens-context.js";
import { buildSeriesPlan, type PresentationChoice } from "./transitions.js";

type AnyPresentation = TransitionPresentation<Record<string, unknown>>;

function presentationFor(choice: PresentationChoice): AnyPresentation {
  switch (choice.kind) {
    case "none":
      return none() as unknown as AnyPresentation;
    case "fade":
      return fade() as unknown as AnyPresentation;
    case "slide":
      return slide({ direction: choice.direction }) as unknown as AnyPresentation;
    case "wipe":
      return wipe({ direction: choice.direction }) as unknown as AnyPresentation;
  }
}

function ErrorFrame({ message }: { message: string }) {
  return (
    <AbsoluteFill style={{ background: "#fff1f2", border: "8px solid #e11d48", boxSizing: "border-box", padding: 48, justifyContent: "center", fontFamily: "ui-monospace, Consolas, monospace", color: "#9f1239" }}>
      <div style={{ fontSize: 40, fontWeight: 700, marginBottom: 16 }}>Layer error</div>
      <div style={{ fontSize: 28, whiteSpace: "pre-wrap" }}>{message}</div>
    </AbsoluteFill>
  );
}

/** A broken layer must never reach a finished render: it throws while rendering and shows a loud frame in the studio/preview. */
function reportProblem(message: string): ReactNode {
  if (getRemotionEnvironment().isRendering) throw new Error(message);
  return <ErrorFrame message={message} />;
}

function LayerBody({ layer }: { layer: MappedLayer }): ReactNode {
  const source = layer.source;
  if (source.type !== "component") return reportProblem(`layer "${layer.layerId}" has an artifact source; this renderer only draws registered components`);
  const { componentId } = source;
  if (!isComponentId(componentId)) return reportProblem(`layer "${layer.layerId}": unknown componentId "${componentId}"`);
  const checked = parseComponentProps(componentId, source.props);
  if (!checked.ok) return reportProblem(`layer "${layer.layerId}" (${componentId}): ${checked.message}`);
  const Component = registry[componentId] as unknown as ComponentType<Record<string, unknown>>;
  return createElement(Component, source.props);
}

function LayerView({ layer, sceneId }: { layer: MappedLayer; sceneId: string }) {
  const info = useMemo<LayerInfo>(() => ({ layerId: layer.layerId, sceneId, durationInFrames: layer.durationInFrames, globalOffset: layer.startFrame }), [layer, sceneId]);
  return (
    <Sequence from={layer.sceneStartFrame} durationInFrames={layer.durationInFrames} name={layer.layerId}>
      <LayerProvider value={info}>
        <LayerBody layer={layer} />
      </LayerProvider>
    </Sequence>
  );
}

/** One scene: the shared background, then its visual layers by zIndex. Captions and audio are global, not scene layers. */
function SceneView({ scene }: { scene: MappedScene }) {
  const info = useMemo<LayerInfo>(() => ({ layerId: "(scene)", sceneId: scene.sceneId, durationInFrames: scene.durationInFrames, globalOffset: scene.startFrame }), [scene]);
  const layers = useMemo(() => scene.layers.filter((layer) => layer.kind !== "caption" && layer.kind !== "audio").sort((a, b) => a.zIndex - b.zIndex), [scene]);
  return (
    <AbsoluteFill>
      <LayerProvider value={info}>
        <Background tone={scene.layers.map((layer) => (layer.source.type === "component" ? (layer.source.props as { tone?: unknown }).tone : undefined)).find((tone): tone is string => typeof tone === "string")} />
      </LayerProvider>
      {layers.map((layer) => (
        <LayerView key={layer.layerId} layer={layer} sceneId={scene.sceneId} />
      ))}
    </AbsoluteFill>
  );
}

export function Lesson({ job, tokens, assets, speechEnvelope, captionsEnabled }: LessonProps) {
  const mapped = useMemo(() => mapTimeline(job.timeline), [job.timeline]);
  const plan = useMemo(() => buildSeriesPlan(mapped), [mapped]);
  const bezier = tokens.motion.easing.bezier;
  // The preset's easing token drives the transitions; the overshoot of ease-out-back is clamped so a slide never overshoots.
  const easing = useMemo(() => {
    const curve = Easing.bezier(...bezier);
    return (t: number): number => Math.min(1, Math.max(0, curve(t)));
  }, [bezier]);

  return (
    <TokensProvider tokens={tokens} speechEnvelope={speechEnvelope} assets={assets}>
      <AbsoluteFill style={{ backgroundColor: tokens.color.background }}>
        <TransitionSeries>
          {plan.map((item, index) =>
            item.kind === "scene" ? (
              <TransitionSeries.Sequence key={`scene-${item.scene.sceneId}`} durationInFrames={item.durationInFrames} name={item.scene.sceneId}>
                <SceneView scene={item.scene} />
              </TransitionSeries.Sequence>
            ) : (
              <TransitionSeries.Transition key={`transition-${index}`} presentation={presentationFor(item.choice)} timing={linearTiming({ durationInFrames: item.durationInFrames, easing })} />
            ),
          )}
        </TransitionSeries>
        {captionsEnabled ? <CaptionsOverlay pages={job.captionPages} /> : null}
        <AudioTracks job={job} assets={assets} />
      </AbsoluteFill>
    </TokensProvider>
  );
}
