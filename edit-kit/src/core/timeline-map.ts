import type { SceneTimeline } from "../../../src/contracts/scene.js";

/**
 * Timeline -> composition mapping. Semantics are Remotion's TransitionSeries: a scene's `transitionIn` OVERLAPS the end of
 * the previous scene, so with scene durations D_i and transition lengths T_i (T_0 = 0, T_i = 0 for a hard cut):
 *   start_0 = 0,  start_i = start_{i-1} + D_{i-1} - T_i,  total = start_last + D_last = sum(D) - sum(T).
 * Both scenes are on screen during the overlap. All values are integer frames at the timeline fps.
 */

export interface MappedLayer {
  layerId: string;
  kind: SceneTimeline["scenes"][number]["layers"][number]["kind"];
  /** Frame offset inside the scene (as written in the timeline). */
  sceneStartFrame: number;
  /** Absolute frame on the whole timeline. */
  startFrame: number;
  durationInFrames: number;
  zIndex: number;
  source: SceneTimeline["scenes"][number]["layers"][number]["source"];
}

export interface MappedScene {
  index: number;
  sceneId: string;
  /** First absolute frame this scene is on screen (the start of its incoming transition, if any). */
  startFrame: number;
  durationInFrames: number;
  /** Exclusive end: startFrame + durationInFrames. */
  endFrame: number;
  transitionIn: { type: string; durationInFrames: number } | null;
  layers: MappedLayer[];
}

export interface MappedTimeline {
  fps: number;
  width: number;
  height: number;
  totalFrames: number;
  scenes: MappedScene[];
}

export class TimelineMapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TimelineMapError";
  }
}

export function mapTimeline(timeline: SceneTimeline): MappedTimeline {
  const scenes: MappedScene[] = [];
  let cursor = 0;
  timeline.scenes.forEach((scene, index) => {
    const transition = scene.transitionIn ?? null;
    if (index === 0 && transition !== null) throw new TimelineMapError(`scene "${scene.sceneId}" is first and cannot have a transitionIn`);
    const overlap = index === 0 || transition === null ? 0 : transition.durationInFrames;
    const previous = scenes[index - 1];
    if (previous !== undefined && overlap >= previous.durationInFrames) {
      throw new TimelineMapError(`transition into "${scene.sceneId}" (${overlap} frames) is not shorter than the previous scene (${previous.durationInFrames} frames)`);
    }
    if (overlap >= scene.durationInFrames && index > 0) {
      throw new TimelineMapError(`transition into "${scene.sceneId}" (${overlap} frames) is not shorter than the scene itself (${scene.durationInFrames} frames)`);
    }
    const startFrame = previous === undefined ? 0 : previous.endFrame - overlap;
    scenes.push({
      index,
      sceneId: scene.sceneId,
      startFrame,
      durationInFrames: scene.durationInFrames,
      endFrame: startFrame + scene.durationInFrames,
      transitionIn: transition === null || index === 0 ? null : { type: transition.type, durationInFrames: transition.durationInFrames },
      layers: scene.layers.map((layer) => ({
        layerId: layer.layerId,
        kind: layer.kind,
        sceneStartFrame: layer.startFrame,
        startFrame: startFrame + layer.startFrame,
        durationInFrames: layer.durationInFrames,
        zIndex: layer.zIndex ?? 0,
        source: layer.source,
      })),
    });
    cursor = startFrame + scene.durationInFrames;
  });
  // A scene must outlast the transition into it plus the transition out of it, or the two overlaps would collide.
  scenes.forEach((scene, index) => {
    const next = scenes[index + 1];
    const outgoing = next?.transitionIn?.durationInFrames ?? 0;
    const incoming = scene.transitionIn?.durationInFrames ?? 0;
    if (incoming + outgoing > scene.durationInFrames) {
      throw new TimelineMapError(`scene "${scene.sceneId}" (${scene.durationInFrames} frames) is shorter than its transitions in (${incoming}) and out (${outgoing})`);
    }
  });
  return { fps: timeline.fps, width: timeline.width, height: timeline.height, totalFrames: cursor, scenes };
}

/** The scene on screen at an absolute frame (the later scene wins inside an overlap), or undefined past the end. */
export function sceneAtFrame(mapped: MappedTimeline, frame: number): MappedScene | undefined {
  for (let i = mapped.scenes.length - 1; i >= 0; i--) {
    const scene = mapped.scenes[i];
    if (scene !== undefined && frame >= scene.startFrame && frame < scene.endFrame) return scene;
  }
  return undefined;
}

export const msToFrames = (ms: number, fps: number): number => Math.round((ms / 1000) * fps);
export const framesToMs = (frames: number, fps: number): number => Math.round((frames / fps) * 1000);
