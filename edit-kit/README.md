# edit-kit

Reusable Remotion editing kit for the AI Course Studio. It turns a presenter clip (or a clearly labelled placeholder), word-timed narration, a list of beats, optional music and a **style preset** into a polished long-form lesson: a captioned MP4, a clean master without burned-in captions, and SRT/VTT. The same preset (`presets/ref-agents-course/style-spec.json`, contract `style-spec.v2`) applies unchanged to any new lesson. Nothing here publishes or uploads anything; every render waits for the owner's approval.

Self-contained: its own `package.json` and lockfile keep the heavy media dependencies (Remotion 4.0.539, React 19.2, ffmpeg-static, a headless Chrome that Remotion downloads on first render) out of the root manifest. It imports the plumbing contracts from `../src/contracts`.

```powershell
cd edit-kit
npm install                  # the root also needs `npm ci` (contracts, zod)
npm run check                # typecheck + all tests, including one real render smoke test (about 1 minute)
npm run kit -- --help        # list commands
```
Disk note: `node_modules` is about 650 MB. On a machine where the repository lives in OneDrive, keep it outside the synced tree (for example a directory junction to a local folder) and keep all media under a local folder such as `%LOCALAPPDATA%\ai-course-studio\` (`STUDIO_LOOP1_SCRATCH` overrides it).

## Commands
| Command | What it does |
| --- | --- |
| `plan --input <edit-input.json> --preset <style-spec.json> --out <dir>` | Beats + word timings + preset -> deterministic `job.json` (scene timeline, caption pages, music gain envelope), `captions.srt/.vtt`, `plan-report.json`. |
| `render --job <job.json> --out <dir> [--range a-b] [--scale n] [--no-clean]` | Remotion render (captions on and clean master), two-pass loudnorm, `render-report.json` and a valid `render-result.v1`. |
| `check --render <dir> --preset <style-spec.json>` | Measured bands from the preset: loudness, true peak, loudness range, cadence, transitions, caption rules, duration. |
| `still --job <job.json> --frame n --out png` / `still --sample` | One frame for quick visual checks. |
| `analyze <video> --out <dir> [--start s --end e]` | Reference/render measurements (shots, transitions, classes, loudness, speech, music, palette, layout, motion, captions). |
| `preset check <file>` / `preset tokens <file> --canvas WxH@fps` | Validate a preset and its traceability; show resolved pixel/frame tokens. |
| `tts`, `music` | Placeholder narration (local Windows SAPI voice, with word timings) and a procedural music bed. |
| `pair make|reveal` | Blind A/B contact sheets of a reference moment against our render, key kept apart (gauntlet tooling). `pair make --ref-stills <png>...` (instead of `--ref`/`--ref-window`) pairs N reference stills with N frames of ours (spread over `--ours-window`s or taken at `--ours-at` instants) through the same 640x360 low-bitrate pipeline; audio.md reads "not measurable from stills" for the stills side, and the key (`blind-pair-key.v2`, in `--key-dir` only) records the stills and their hashes. |
| `demo` | Demo job exercising every graphic component. |

The editing skill that tells an agent how to use all of this is `../.github/skills/studio-edit/SKILL.md`. Build notes per component are in `docs/notes/`, the reference measurements in `docs/reference-measurements.md`, licences in `ASSETS.md`.

## Layout
`src/analyze` (measurement), `src/preset` (load/resolve tokens), `src/catalog` (component props), `src/core` (timeline mapping, captions, ducking, job schema), `src/plan` (planner), `src/remotion` (composition, components, registry), `src/render` (bundle, render, loudnorm finalize), `src/check`, `src/pairs`, `src/tools`, `tests`.

## Beat roles (edit-input.v1 / v2)
| role | scene | needs |
| --- | --- | --- |
| `hook`, `explain` | presenter full frame | nothing |
| `section-title`, `outro` | `title-kinetic` | `headline` |
| `statement` | `statement-lines` | `lines` |
| `list`, `recap` | `cards-row` | `cards` |
| `diagram` | `node-diagram` (illustrated flow) | `diagram` (nodes, edges, optional `center`; the beat's `headline` is its heading) |
| `rings` (v2) | `nested-rings` | `rings` (heading, rings, chips, cue-timed steps); see `docs/notes/nested-rings.md` |

`edit-input.v2` is v1 plus the role `rings`, two look fields for graphic beats (`tone`: `light` default, `dark`, `blue`, `green` or `sand`, the scene's own background and colours; `kicker`: a short section label of up to 32 characters, drawn in capitals; see `docs/notes/tones-and-scale.md`) and two more beat fields: `holdMs` (silence after the beat, requested from `kit tts`) and `bubble: "none"` (no presenter bubble on a graphic beat). v1 documents parse and plan as before.

## Status and limits
Built: explainer scenes (title, statement lines, numbered cards, nested rings, illustrated node diagram, lower third), placeholder presenter and picture-in-picture bubble, captions, music ducking, planner, checks. The node diagram (tiles with a big icon, thick arrows, label chips, a hub layout; `docs/notes/tones-and-scale.md`) and the fill and pinned-heading rules (short titles and statements fill the clear area; the heading of cards, diagram and rings starts at the same top-left corner in every scene) were checked on stills only. Nested rings were checked on stills only (three rings with four chips, with and without a bubble, long note); text-heavy cases (long labels, several chips in one band) can still look cramped, see the notes. Not built: screen-demo and chart/stat scenes, real presenter footage (the clip path exists but has only been exercised with synthetic input; a clip whose `presenter.label` is not the default "Presenter clip" gets that label drawn on it as the AI disclosure), short-form (the contracts still reject portrait canvases on purpose).
