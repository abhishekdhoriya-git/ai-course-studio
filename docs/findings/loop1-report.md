# Loop 1 report: studio edit kit

Branch `abhishekdhoriya-git-loop1-studio-edit-kit` (worktree `abhishekdhoriya-git-special-eureka`), 4 local commits on top of the plumbing foundation (1a564c5, a2b8e07, 88dfa7f, 6fc0753), nothing pushed. Progress page: `files/loop1-progress.html` (this folder, self-contained, regenerated every round).

## Result
A reusable Remotion editing kit and a reference-derived preset now exist. One preset applies unchanged to two different lessons (1920x1080@30 and 1280x720@24, different voices, beat counts and music), producing a captioned MP4, a clean master without burned-in captions, and SRT/VTT, and both pass the same 12 measured checks. The first scene family (explainer statement lines and numbered cards) beat the reference blind in round 4 (two fresh critics, positions swapped, both picked ours) after losing rounds 1 and 2 and splitting round 3. Family 2 (screen demo, charts, node diagram) is not built. Spend 4,293 of 5,000 credits at the last meter read (after the final commit; this report adds a little).

## What was built (repo paths)
| Deliverable | Where |
| --- | --- |
| Kit (own package.json + lockfile; imports `../src/contracts`) | `edit-kit/`, start at `edit-kit/README.md`; `npm run kit -- --help` |
| Commands | `plan` (beats + word timings + preset -> job), `render` (MP4, clean master, SRT/VTT, two-pass loudnorm, render-result.v1), `check` (measured bands), `analyze`, `still`, `preset`, `tts`, `music`, `pair`, `demo` |
| Preset + new contract | `src/contracts/style-v2.ts` (`style-spec.v2`, registered as `style-spec-v2`, schema exported), `edit-kit/presets/ref-agents-course/style-spec.json` (104 parameters: 61 measured, 8 owner-requirement, 35 kit-default, each traced), SHA-256 `e7674e1109b32c3e11b4c381595256fac220ea8571e7648435321de9737a66f9` |
| Measurements report | `edit-kit/docs/reference-measurements.md`, `edit-kit/presets/ref-agents-course/measurements.json` (parameters only) |
| Editing skill | `.github/skills/studio-edit/SKILL.md` |
| Tests | kit: 97 pass (analyzer, pairs, tts, music, preset, planner, captions, ducking, check, graphics, one real render smoke test about 30-75 s); root `npm run check` 132 pass; `schemas:check` clean |
| Licences | `edit-kit/ASSETS.md` (Inter, Caveat, JetBrains Mono: OFL 1.1; lucide-react: ISC; SAPI placeholder voice; procedural music; Remotion 4.0.539; ffmpeg-static) |

## Evidence
**The bar, captured locally.** the owner's local reference video (file name and path omitted), SHA-256 `db1e6f3a...18ecd`, 640x360 25 fps H.264 ~72 kbps, HE-AAC 44.1 kHz, 2971.92 s. Analysed in place; used as `contentArtifactId`; never copied into the repo. Frames, caches and pairs are in scratch `%LOCALAPPDATA%\ai-course-studio\loop1\`.

**Measured on both sides** (full table on the progress page):
| Measurement | Reference | Ours (A hash tables / B neural net) |
| --- | --- | --- |
| Integrated loudness | -15.2 LUFS | -15.5 / -15.0 (target -15 +-1) |
| Loudness range | 3.1 LU | 2.7 / 2.3 |
| True peak | +1.0 dBFS (hot, not copied) | -1.10 / -1.40 dBTP (ceiling -1) |
| Scene boundaries / min | 5.8 (8.4 with unverified jump cuts) | 7.56 / 8.59 (band 4.06-10.08) |
| Transitions cut / slide / crossfade | 64 / 27 / 3% (+6% flashes) | 75/25/0 and 60/10/30 (planned = rendered) |
| Time share | screen+bubble 76%, light graphics 18%, presenter 5% | scene mix follows the preset (graphics + presenter; screen demo not built) |
| Captions | none burned in | 20-24 pages, <= 20 cps, <= 2 lines, plate contrast 18.2:1 |
| Music | none detected | procedural bed ducked under narration |
| Light-scene palette base / glow | 85.8% / 11.3% | 86.0% / 11.45% |
| Active-frame share statement / cards | 0.38 / 0.21 | 0.30 / 0.24 |
| Bubble height / bottom margin | 43.33% / 2.78% | 43.33% / 2.78% |
Independent audit of the reference numbers (plain ffmpeg, different method): loudness -15.2 / 3.1 / +1.0, identical; hard cuts in a 5-minute window 33 (scene>0.3) vs 38 analyzer shot starts (the analyzer also counts dissolves, slides and jump cuts).

**Blind rounds, family 1** (key: which side was ours is in `files/keys/*.key.json`; picks logged in `files/keys/rounds.jsonl`):
| Round | Pair (A / B) | Pick | Named biggest gap | Measured before acting | Action |
| --- | --- | --- | --- | --- | --- |
| 1 | ref / ours | reference | ours stalls: cards all up by frame 2, scene frozen | active share 0.13 / 0.06 vs 0.38 / 0.21; preset `holdBeforeChangeMs` was misread as "hold after entrance" | builder B3b: reveals spread to the hold, card spotlight, push-in |
| 2 | ours / ref | reference | scene one flat, under-scaled, no glow, headline never changes scale (also: reference window spans more beats) | text geometry matched; palette did not (reference 85.8% base + 11.3% glow, ours 97.1% one wash) | lead: glows sized to the measured shares; windows re-cut to the matching beat |
| 3 | ref / ours, and swapped twin | ours (one critic), reference (twin) | reference heading opens large then shrinks and greys; ours small and black | both critics picked B: position bias or parity, no claim | lead: heading choreography |
| 4 | ref / ours, and swapped twin | ours, ours | against the reference: card row collapses to one oversized card; first half of each scene is a lone headline | active share 0.30 / 0.24, palette 86.0 / 11.45% | win recorded |
What critics could not judge: true motion and easing, lip-sync, how audio sounds, fine type at 360p. They saw stills (8 frames per scene) and numbers. The win covers two scene types, with reference windows chosen by me from measured beat boundaries. A single pick is not evidence: critics showed a position bias.

**Second unseen input.** Different topic, 1280x720@24, Zira voice, 10 beats, music seed 21; planned and rendered with the unchanged preset (same SHA-256). First run: 8/11 (true peak -0.7 on input A, the cut detector under-detecting our renders, one caption page at 24 cps). Fixes: loudnorm now aimed 0.5 dB under the ceiling (AAC overshoot), cadence/transition checks judged on the timeline (renderer is deterministic) whenever detector recall of planned boundaries is under 80% (recall was 50%), sample narration slowed to the default rate. Both inputs then pass 12/12. These are changes to the kit and the input, not to the preset.

## Decisions and things you should know
1. **Music and captions** are not in the reference (analyzer: no bed under pauses; no burned-in captions in 300+ sampled frames) but are in the owner's requirements. They are labelled owner-requirement (8 parameters) or kit-default (35, including fonts, card shadow, easing, bubble border colour) in the preset's traceability, never "measured".
2. **Placeholder presenter**: no real footage exists. The labelled vector placeholder cannot be hidden from a critic, so presenter treatment is verified by measurement (bubble geometry above), not blind. The clip path (OffthreadVideo aligned to narration) is built but only exercised with synthetic input.
3. **Lead edits**: following the Project's cost rule I made the small component edits myself (background glow, statement-heading choreography, check gating, true-peak headroom, tests); builders did the rest.
4. **Cut detector**: the analyzer's boundary detector is tuned to the reference's visuals and finds only about half of our boundaries; do not use its measured cadence on our renders without the recall guard.
5. **Cost**: subagents ran at the harness default (max reasoning), about 6.5 credits per builder tool call; builders were 400-700 credits each, a blind critic about 70-100.
6. **Remotion licence**: 4.0.539, Free License covers individuals and companies up to 3 people; eligibility is the owner's call.
7. **OneDrive**: `edit-kit/node_modules` (about 650 MB) is kept outside the synced tree through a local directory junction; npm replaces the junction with a real folder on a plain `npm install` (documented in the README).

## What remains (not started, by decision)
Family 2: (a) screen-demo scenes with the presenter bubble (the reference spends 76% of its time there; dark mock UI, highlight/zoom), (b) charts and stat cards, (c) node-diagram (currently a fallback card), (d) rhythm/transition strips as a blind piece, (e) real presenter footage ingest test, then (f) short-form in a separate loop. Estimated cost from this loop's actuals: (a) 1,000-1,400, (b) 900-1,200, (c) 600-800, (d) 300-400, (e) 200-300 credits; roughly 3,000-4,000 credits for (a)-(d) at the harness default, less if builders run at lower reasoning effort (the owner's setting).

## Scratch and re-run
Retained in scratch for your independent re-run: five blind pair folders `pairs\f1-explainer-r2|r3|r3b-try103|r4|r4s` (+ r1) with keys in `files/keys/`, the reference contact sheets and measurements under `ref\`, and our two lessons under `renders\hash-tables` and `renders\neural-net` (lesson.mp4, lesson.clean.mp4, SRT/VTT, render-report.json, render-result.json, checks.json). Deleted: reference frame dumps, analysis caches, builder samples and the 1.1 GB bundle cache. To delete the rest when you are done: remove `pairs`, `thumbs`, `ref` under the scratch folder (and `loop1-progress.html` embeds reference thumbnails until you do; regenerate it after deleting).

## Addendum (2026-11-15): the Project's independent re-run and the final bounded round
- **Project's re-run of the round-4 twin pair (03:16 IST):** six fresh critics, three per pair. r4 (ours was B): ours 3 of 3. r4s (ours was A): ours 1 of 3. Overall ours 4 of 6, and 5 of 6 picked position B whichever side it was, the same bias as round 3. **The round-4 win was real but weak, not robust.** Agreed observations: for ours, the reference opens each scene with 3-4 identical frames while ours changes nearly every frame (four critics); against ours, the active-card spotlight was weak (a few percent larger, empty white inside the cards, no focal point; three critics).
- **Final round (authorised, capped, stopped after one round):** spotlight lift 4% to 10%, neighbours dim to 0.42 and blur 2.6 px (at 1920 wide), accent glow plus ring on the focused card, card bodies arrive with their cards, numeral-top / text-bottom layout to fill the card; all cards stay on screen. Two new pairs with new seeds (102: ours B; 105: ours A), three fresh critics each, capped at two image views. **Result: ours 6 of 6, picks split 3 B / 3 A, so no position bias this round.** Every named gap is against the reference (lone headline for 3-4 identical frames; its card scene ends lopsided with a cropped neighbour and cards 03-04 never shown). Caveats: stills only, two scene types, reference windows chosen by me; the reference's own slow start is a property of that moment, so this is a like-for-like preference on stills, not proof of overall superiority.
- **Spend:** the meter read 4,907.9 credits when the round-5 critics returned, about 8 over the Project's 4,900 cap, because the six critics and my own large-context calls cost more than estimated; everything afterwards was kept minimal. The final figure is in the last handoff.
- **Demos:** `files/demo/` holds both lessons (`hash-tables-lesson.mp4`, `neural-net-lesson.mp4`, ours only) and four stills of our own renders; no reference frames. Both lessons were re-rendered with the final components and pass 12/12 checks.

## Usage by phase (meter, credits, approximate)
Reference analyzer + pair/TTS/music tools 1,570 · preset + contract 440 · composition, planner, render, graphics 1,200 · round 1 + pacing fix 550 · rounds 2-4, lead fixes, five critics, second-input renders and checks 470 · total 4,230 at the last read, plus this report.
