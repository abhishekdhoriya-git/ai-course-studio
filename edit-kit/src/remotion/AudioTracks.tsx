import { Audio } from "remotion";
import type { RenderJob } from "../core/job.js";
import { gainAtFrame } from "./audio-gain.js";
import type { LessonAssets } from "./props.js";
import { resolveAssetSrc } from "./tokens-context.js";

/** Global audio: the narration, plus the music bed looped under the job's piecewise-linear dB envelope (absolute frames). */
export function AudioTracks({ job, assets }: { job: RenderJob; assets: LessonAssets }) {
  const envelope = job.audio.music?.gainEnvelope;
  return (
    <>
      <Audio src={resolveAssetSrc(assets.narrationSrc)} />
      {assets.musicSrc !== undefined && envelope !== undefined ? (
        <Audio src={resolveAssetSrc(assets.musicSrc)} loop loopVolumeCurveBehavior="extend" volume={(frame) => gainAtFrame(envelope, frame)} />
      ) : null}
    </>
  );
}
