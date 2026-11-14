# Lead interface notes (read before building)

The kit applies one reference-derived preset (`style-spec.v2`) to any lesson automatically in three commands:

```
kit plan   --input <edit-input.json> --preset <style-spec.json> --out <dir>     -> <dir>/job.json (+ captions.srt/.vtt)
kit render --job <dir>/job.json [--range a-b] [--scale 0.5] [--no-clean]         -> lesson.mp4, lesson.clean.mp4, lesson.srt, lesson.vtt, render-report.json
kit check  --render <dir> --preset <style-spec.json>                             -> checks.json (measured bands pass/fail)
```

## Files that already exist (do not redefine)
- `src/media/binaries.ts`, `src/media/paths.ts` - ffmpeg/ffprobe, scratch folder (media never goes in the repo; the repo is in OneDrive).
- `src/analyze/**` - `kit analyze <video> [--start s --end s]`: shots, classes, loudness, silence, palette, layout, motion, caption detector.
- `src/pairs/**`, `src/tools/**` (`kit tts`, `kit music`, `kit pair`), `src/inputs/words-schema.ts` (`caption-words.v1`).
- `src/catalog/props.ts` - props schema per componentId (presenter, title-kinetic, statement-lines, cards-row, node-diagram, lower-third) and `CaptionPageSchema`, `splitAccentText`.
- `src/core/timeline-map.ts` - `mapTimeline()` (TransitionSeries semantics: a scene's transitionIn overlaps the previous scene's tail; total = sum(D) - sum(T)).
- `src/core/job.ts` - `RenderJobSchema` / `parseRenderJob` (the single file the renderer consumes).
- Builder A (preset): `src/preset/load.ts` (`loadPreset`), `src/preset/resolve.ts` (`resolveTokens(preset, {width,height,fps})` -> px/frames/dB tokens, `pipRect(corner)`), preset at `presets/ref-agents-course/style-spec.json`; see `docs/notes/A.md`.

## Decisions
- Captions are ONE global overlay (frames on the whole timeline); transitions never move them. Scenes carry visuals only.
- Audio is global: one narration track and an optional music bed with a piecewise-linear gain envelope (dB by frame). Remotion mixes it (`<Audio volume={fn}>`); ffmpeg then does a two-pass loudnorm to `audio.targetLufs` / `truePeakDbtp` and copies the video stream.
- `kit render` produces two renders from the same job: captions on (`lesson.mp4`) and off (`lesson.clean.mp4`, the clean master). `--no-clean` skips the second.
- Presenter: `placeholder` (clearly labelled vector stand-in, audio-reactive, never a likeness) or `clip` (an OffthreadVideo aligned to narration time). `framing: "bubble"` uses the preset PiP rectangle; `"full"` fills the canvas.
- Everything is aspect-ratio aware: sizes come from tokens derived from width/height. Never hard-code 1920x1080. Portrait short-form is NOT built now, and the root contracts still reject portrait timelines; do not change that.
- Determinism: planner uses a seeded PRNG (seed = hash of inputId + styleId); no Date.now()/Math.random() in planner or components; Remotion `random(seed)` only.
- Fonts come from @fontsource packages (Inter, Caveat, JetBrains Mono; SIL OFL 1.1), icons from `lucide-react` (ISC). Add each to ASSETS.md. No network at render time.
- No paid service, no copyrighted media. Sample narration = Windows SAPI voice via `kit tts` (placeholder), music = `kit music` (procedural). Frames/renders/caches live under `scratchPath(...)` (C:\Users\abdhoriy\AppData\Local\ai-course-studio\loop1\), never in the repo.
- Remotion 4.0.539, React 19.2.0, Chrome Headless Shell already downloaded. For Remotion's webpack bundle you may need `webpackOverride` with `resolve.extensionAlias {".js": [".ts", ".tsx", ".js"]}` because sources import with `.js` extensions.
- Each builder writes `docs/notes/<id>.md` (<= 40 lines): what exists, signatures, gotchas. Next builders read it instead of re-exploring.
