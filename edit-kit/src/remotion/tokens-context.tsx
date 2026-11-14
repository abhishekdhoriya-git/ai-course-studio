import { createContext, useContext, useMemo, type ReactNode } from "react";
import { staticFile, useCurrentFrame } from "remotion";
import type { ResolvedTokens } from "../preset/resolve.js";
import { envelopeAt } from "./audio-gain.js";
import { hydrateTokens, type LessonAssets, type SerializedTokens } from "./props.js";

/** Where a scene or layer sits on the whole timeline: Sequences reset useCurrentFrame(), globalOffset undoes that. */
export interface LayerInfo {
  layerId: string;
  sceneId: string;
  /** Length of the layer (or scene) in frames, for exit animations. */
  durationInFrames: number;
  /** Absolute timeline frame of this Sequence's first frame. */
  globalOffset: number;
}

const NO_ENVELOPE: readonly number[] = [];
const TokensContext = createContext<ResolvedTokens | null>(null);
const EnvelopeContext = createContext<readonly number[]>(NO_ENVELOPE);
const AssetsContext = createContext<LessonAssets | null>(null);
const LayerContext = createContext<LayerInfo | null>(null);

export const LayerProvider = LayerContext.Provider;

export function TokensProvider({ tokens, speechEnvelope, assets, children }: { tokens: SerializedTokens | ResolvedTokens; speechEnvelope: readonly number[]; assets: LessonAssets; children: ReactNode }) {
  const hydrated = useMemo(() => hydrateTokens(tokens), [tokens]);
  return (
    <TokensContext.Provider value={hydrated}>
      <EnvelopeContext.Provider value={speechEnvelope}>
        <AssetsContext.Provider value={assets}>{children}</AssetsContext.Provider>
      </EnvelopeContext.Provider>
    </TokensContext.Provider>
  );
}

export function useTokens(): ResolvedTokens {
  const tokens = useContext(TokensContext);
  if (tokens === null) throw new Error("useTokens() needs a <TokensProvider> above it");
  return tokens;
}

export function useAssets(): LessonAssets {
  const assets = useContext(AssetsContext);
  if (assets === null) throw new Error("useAssets() needs a <TokensProvider> above it");
  return assets;
}

export function useSpeechEnvelope(): readonly number[] {
  return useContext(EnvelopeContext);
}

export function useLayerInfo(): LayerInfo | null {
  return useContext(LayerContext);
}

/** The absolute timeline frame, whatever Sequence this component sits in. */
export function useGlobalFrame(): number {
  const frame = useCurrentFrame();
  return frame + (useContext(LayerContext)?.globalOffset ?? 0);
}

/** Narration level 0..1 at the current absolute frame. */
export function useSpeechLevel(): number {
  return envelopeAt(useSpeechEnvelope(), useGlobalFrame());
}

/** A bare public-folder name goes through staticFile(); URLs, data URIs and rooted paths pass through. */
export function resolveAssetSrc(src: string): string {
  return /^([a-z][a-z0-9+.-]*:|\/)/i.test(src) ? src : staticFile(src);
}
