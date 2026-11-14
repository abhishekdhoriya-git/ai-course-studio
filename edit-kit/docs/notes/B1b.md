# Builder B1b: render + finalize

**Command.** `npm run kit -- render --job <job.json> --out <dir> [--range a-b] [--scale n] [--no-clean] [--concurrency n]`. Exit 0 ok, 1 failure or a failed result check (files are still written), 2 usage.
**Files.** `src/render/render.ts` (`renderLesson`, `parseRangeSeconds`, `rangeToFrames`, `createProgressLogger`), `finalize.ts` (`finalizeAudio`, `measureLoudness`, `loudnormFilter`, `parseLoudnormJson`, `parseEbur128Summary`, `linearFeasibility`), `report.ts` (`RenderReportSchema`, `evaluateChecks`, `buildRenderResult`, `probeOutput`, `sha256File`), `src/cli/commands/render.ts`.

**Pipeline.** parseRenderJob -> loadPreset/resolveTokens -> stageAssets -> bundleKit -> selectComposition -> renderMedia (h264, crf 17, yuv420p, aac, PNG frames, concurrency min(8, cpus-1)) twice: captions on, then clean (`captionsEnabled:false`; skipped by `--no-clean`, which also deletes a stale `lesson.clean.mp4`). Raw passes go to `scratch/jobs/<jobId>/render/` and are deleted after finalize.
**Finalize** (per output): ebur128 "before" + loudnorm measure pass in parallel; apply pass with `linear=true` (video `-c:v copy`, AAC 192k/48k, faststart) written to `<out>.partial`, verified with ebur128, then renamed. The mode actually used is read from the second pass's `normalization_type`; `fallbackReason` explains a dynamic fallback.
**Outputs.** `lesson.mp4`, `lesson.clean.mp4`, `lesson.srt`, `lesson.vtt` (copied from `job.captionFiles`; with `--range` they stay FULL-lesson files and the report says so), `render-report.json` (`render-report.v1`: SHA-256 of job/preset/narration/music/clip, tool versions, canvas, frames, per-phase seconds, loudness before/after, mode, origins), `render-result.json` (`render-result.v1`, parsed by `RenderResultSchema` before writing; renderId = `render-` + 16 hex of the output hash; plan = SHA-256 of job.json).
**Checks** (every output must pass): `loudness-within-tolerance` (|I - target| <= 1 LU and true peak <= ceiling + 0.5 dB for AAC overshoot), `duration-matches-timeline`, `frame-count-matches-timeline`, `outputs-have-audio`.

**Range.** `a-b` seconds = frames round(a*fps) .. round(b*fps)-1 (end exclusive, Remotion frameRange is inclusive), end clamped to the lesson; `2-5` at 30 fps = 90 frames. Absolute-timeline audio and captions come along automatically.

**Gotchas.**
- loudnorm refuses linear mode when measured LRA is exactly 0 (audio < 3 s or a constant tone), LRA > `lraMax`, or gain would push the true peak over the ceiling; it then runs dynamic and the file can land >1 LU off. Test audio is therefore two 3 s tones (6 s, 90 frames @ 15 fps), not 2 s.
- Clean and captions masters are separate lossy encodes: outside the caption box they match to codec noise (mean abs diff < ~2.5/255), not bit-exact. The smoke test measures the diff box and tolerates that.
- `--scale` must give even output sizes (h264). `.partial` files only exist mid-finalize.
- Bundle cache key includes src/{remotion,catalog,core,preset}: any edit there costs one bundle build (~45 s at 1080p, ~35 s tiny).
- `job.json` from `kit still --sample` has no `captionFiles`, so no .srt/.vtt is copied (the report says so).

**Measured** (this machine, concurrency 8, warm bundle): sample job 1920x1080@30, 456 frames (15.2 s): 34 s per pass (about 2.2 s wall per second of video, ~2.2 min per minute of video per pass, ~4.5 min with both passes); finalize ~1.5 s per 15 s output (~6 s per minute); `--range 2-5 --scale 0.5` both passes 16 s total.
**Tests.** `tests/render.test.ts` (unit, ~4 s). `tests/render-smoke.test.ts`: 320x180@15, 90 frames, real render twice (second with `clean:false`); ~30 s with a warm bundle, ~75 s cold. Asserts frame count, aac/48k, loudness +-1.5 LU, caption-box diff vs identical-elsewhere, valid render-result, frame hashes of two renders equal.
