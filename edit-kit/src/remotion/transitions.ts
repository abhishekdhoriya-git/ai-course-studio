import type { MappedScene, MappedTimeline } from "../core/timeline-map.js";

export type PresentationKind = "none" | "fade" | "slide" | "wipe";

export interface PresentationChoice {
  kind: PresentationKind;
  direction: "from-left" | "from-right";
  /** True when the timeline type has no stock presentation and a close one stands in. */
  fallback: boolean;
}

/**
 * Timeline transition type -> @remotion/transitions presentation.
 * cut -> none (the overlap is kept so the frame maths stays identical), crossfade -> fade, slide -> slide, wipe -> wipe.
 * Fallbacks: zoom -> fade (no stock zoom; the preset measured none), whip-pan -> slide, anything unknown -> fade.
 */
export function mapTransitionType(type: string): PresentationChoice {
  switch (type) {
    case "cut":
      return { kind: "none", direction: "from-right", fallback: false };
    case "crossfade":
      return { kind: "fade", direction: "from-right", fallback: false };
    case "slide":
      return { kind: "slide", direction: "from-right", fallback: false };
    case "wipe":
      return { kind: "wipe", direction: "from-left", fallback: false };
    case "whip-pan":
      return { kind: "slide", direction: "from-right", fallback: true };
    default:
      return { kind: "fade", direction: "from-right", fallback: true };
  }
}

export type SeriesItem =
  | { kind: "scene"; scene: MappedScene; durationInFrames: number }
  | { kind: "transition"; type: string; choice: PresentationChoice; durationInFrames: number };

/** The exact sequence of TransitionSeries children the Lesson renders. */
export function buildSeriesPlan(mapped: MappedTimeline): SeriesItem[] {
  const items: SeriesItem[] = [];
  for (const scene of mapped.scenes) {
    if (scene.transitionIn !== null) {
      items.push({ kind: "transition", type: scene.transitionIn.type, choice: mapTransitionType(scene.transitionIn.type), durationInFrames: scene.transitionIn.durationInFrames });
    }
    items.push({ kind: "scene", scene, durationInFrames: scene.durationInFrames });
  }
  return items;
}

/** TransitionSeries length: the sum of scene lengths minus the sum of transition lengths. */
export function planTotalFrames(plan: readonly SeriesItem[]): number {
  return plan.reduce((total, item) => total + (item.kind === "scene" ? item.durationInFrames : -item.durationInFrames), 0);
}
