import { Composition, type CalculateMetadataFunction } from "remotion";
import { mapTimeline } from "../core/timeline-map.js";
import { loadKitFonts } from "./fonts.js";
import { Lesson } from "./Lesson.js";
import { COMPOSITION_ID, type LessonProps } from "./props.js";
import { buildSeriesPlan, planTotalFrames } from "./transitions.js";

loadKitFonts();

/** Canvas size, fps and length come from the job's timeline; the TransitionSeries total must agree with mapTimeline. */
export const calculateLessonMetadata: CalculateMetadataFunction<LessonProps> = ({ props }) => {
  if (props.job === undefined) throw new Error("The Lesson composition needs inputProps { job, tokens, assets, speechEnvelope, captionsEnabled } (see docs/notes/B1a.md)");
  const mapped = mapTimeline(props.job.timeline);
  const seriesTotal = planTotalFrames(buildSeriesPlan(mapped));
  if (seriesTotal !== mapped.totalFrames) throw new Error(`the timeline maps to ${mapped.totalFrames} frames but the TransitionSeries would play ${seriesTotal}`);
  return { durationInFrames: mapped.totalFrames, fps: mapped.fps, width: mapped.width, height: mapped.height };
};

const EMPTY_PROPS = {} as LessonProps;

export function Root() {
  return <Composition id={COMPOSITION_ID} component={Lesson} width={1920} height={1080} fps={30} durationInFrames={1} defaultProps={EMPTY_PROPS} calculateMetadata={calculateLessonMetadata} />;
}
