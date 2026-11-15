# Nested rings (`nested-rings`, beat role `rings`)

Concentric rings (outermost first) that appear from the outside in, with the focused ring lit and the others dimmed, white status chips that move between the bands, one large note beside the diagram and an optional definition (`sub`) pointing at the lit ring. Needs `edit-input.v2`.

**Exists.** `src/catalog/props.ts` (`NestedRingsPropsSchema`, `RingsBeatSchema`), `src/remotion/graphics/rings-logic.ts` (pure: step fold, animation, layout), `src/remotion/graphics/NestedRings.tsx` (drawing; re-exports `ringsStateAt`), planner support in `src/plan/plan.ts`, demo scenes `rings-*` in `graphics/demo-scenes.ts`, `tests/rings.test.ts`.

## In the edit input (`edit-input.v2`)
```json
{ "beatId": "map", "role": "rings", "bubble": "none", "holdMs": 1200,
  "rings": {
    "heading": "Where does **AI** end?",
    "rings": [{ "id": "ai", "label": "AI" }, { "id": "ml", "label": "Machine learning", "sub": "Learns patterns from examples" }, { "id": "genai", "label": "Generative AI" }],
    "chips": [{ "id": "spam", "label": "Spam filter", "at": "ml" }, { "id": "rule", "label": "Approval rule", "at": "outside" }],
    "steps": [{ "focus": "ai", "note": "AI is the umbrella" }, { "cue": "machine learning", "focus": "ml", "show": ["spam"] }, { "cue": "approval", "show": ["rule"], "note": "A fixed rule is not AI" }] } }
```
- `rings`: 2 to 4, outermost first, `label` <= 32 characters, `sub` <= 60. `chips`: 0 to 6 (`at` = a ring id or `outside`). `steps`: 1 to 12, in narration order. Ring and chip ids match `^[a-z0-9][a-z0-9_-]{0,15}$`; `all`, `none`, `outside` are reserved.
- Step fields: `cue` (a word or phrase of this beat's narration; omitted only on the first step = beat start), `focus` (ring id, `all` = every ring neutral, `none` = every ring dim; omitted = unchanged), `show` / `hide` (chip ids), `move` (`[{chip, to}]`, an eased glide into another band or `outside`), `note` (<= 80 characters, <= 12 words; shown only while its step is current).
- `holdMs` (any role, 0..10000): silence after the beat's last word, asked from `kit tts` (`beats.json` item `{beatId, text, holdMs}`); the planner keeps the scene through the hold and cuts 300 ms before the next beat's first word (mid-gap when the gap is under 600 ms). `bubble: "none"` (graphic roles): no presenter bubble and no `avoidCorner` on the beat's scenes.

## Cues become `atMs`
The planner searches each cue (case, punctuation and hyphens ignored, whole words) in the beat's own words, forward from the previous cue's first word; `atMs` = the word's start minus the layer's first frame (clamped at 0). A missing cue, or a later step without one, is a `PlanError` naming the beat. A rings beat is one scene (never split into presenter parts). Between two consecutive rings scenes the transition is always a cut and the second scene reuses the first one's bubble corner (or none), so the diagram keeps its place. When a rings scene gets a bubble (`auto`), its corner is drawn from the right-hand corners only.

Timeline props (`PROP_SCHEMAS["nested-rings"]`) are the same payload with `steps[].atMs` (ms from the layer's first frame, never decreasing) instead of `cue`, plus `avoidCorner`.

## How it behaves
- Pure function of the frame: `ringsStateAt(props, ms)` folds the steps up to `ms`; `ringsLook` turns that into eased values. No CSS transitions. Easing is the preset's, clamped to 0..1 (no overshoot).
- A ring is revealed the first time it or an inner ring is focused (or `all`); with no focus step at all every ring is visible. Rings grow in from the outside, `ringStaggerMs` apart when one step reveals several. Whatever the steps at 0 ms set is simply there on the first frame (no entrance), so a following rings scene can repeat the previous end state across the cut without re-animating.
- A chip that no step `show`s is visible from the start; one that a step shows starts hidden. A chip whose ring is not revealed yet waits for it.
- The note is the current step's note only; it rises in at its step and fades out just before the next step.

## Design rules (checked in `tests/rings.test.ts`)
Every size derives from the preset's headline size (`tokens.headline.fontSize`) and the canvas; nothing assumes 1080p and no full-canvas background is painted. Ring labels >= 0.4 x headline (31 px at 1080p), chips ~0.4, note 0.72 down to 0.59 x headline (55 to 45 px, <= 3 lines; the diagram gives up a little room before the note shrinks), `sub` 0.36. Labels sit at the top of their band; chips are white pills with the preset card shadow and a status dot (filled accent inside a ring; hollow dot and dashed outline outside). The lit ring has the accent outline, a heavier stroke and a bolder, full-ink label; colour is never the only cue. The diagram and its note column are centred as a group; with a bubble the note moves under (or over) it. Everything stays inside the safe area, above the caption plate and clear of `avoidCorner`.

## Authoring limits (what does not fit gets `plan.fits === false`)
Keep labels short (about 16 characters or less when there are three or more rings): a wide label needs a wide band top, and the inner rings shrink with it. Plan for one chip per band at a time (a swap is fine); two simultaneous chips in a thin band may not fit. Use `bubble: "none"` for rings beats when you can: the diagram wants the width.

## Visual check
`npm run kit -- demo` writes `scratch/demo/job.json` (scenes `rings-three`, `rings-sub-bubble`, `rings-heading-long-note` start at frames 1680, 2340, 2760 at 30 fps); `npm run kit -- still --job <job.json> --frame <n> --out <png> --scale 0.5`.
