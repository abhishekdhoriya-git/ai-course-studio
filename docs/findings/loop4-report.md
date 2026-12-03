# Loop 4 report: the finished lesson (held for the owner)

Branch `abhishekdhoriya-git-loop-4-finished-lesson` (worktree `...\abhishekdhoriya-git-curly-guacamole`), 8 local commits on top of `90c0865`, nothing pushed, tree clean. Progress page: `files/loop4-progress.html` (self-contained, no bar images). Spend at the last meter read about 4,800 of 5,000 credits (1 credit = $0.01), stopped at the cap as decided.

## Result, plainly
The finished Lesson 1 exists and is held for the owner: job `lesson-01-final` ran all four steps (plan, narrate, render, check) at full 1080p and is **awaiting review, revision `2c75e92459e2...`**. Nobody decided; `review decide` was never run. **The loop did not beat the bar on every piece.** Blind result by piece (stills + numbers; "won" means ours picked in both orders):

| Piece | Reads (ours was in position) | Status |
| --- | --- | --- |
| Captions | R1: ours (B), swapped twin: ours (A) | **won, swap-confirmed** |
| Opening (title and hook) | R1 bar (A), R2 bar (B), R3 on the final render: ours (B), swapped twin: ours (A) | **won in round 3, swap-confirmed** |
| Priya scenario | R2 bar (B), R3 bar (A) | lost |
| Nested-rings explanation | R1 bar (B), R2 bar (A); the pinned-layout fix landed after the last read | lost (not re-read) |
| Overall pacing and runtime | R1 bar (A); the tones/kickers/fewer-rings upgrade landed after it | lost (not re-read) |
| Practice exercise, recap and close | never read (budget went to the pieces with named gaps) | undecided |

Position tally over all 11 reads: ours 4, bar 7; picked A 5, picked B 6 (no strong position bias this time; every win was confirmed in the swapped order).

## What was built (commits, all local)
`0db47b4` kit: nested-rings scene, `edit-input.v2` (rings role, `holdMs`, `bubble`), TTS silent holds. `aed27ed` Lesson 1 storyboard: `visualIntent` and `onScreenText` on all 61 segments (no spoken word changed), `scene-plan.json`, `storyboard.md`, `scene-timeline.json` (planned timings), `scripts/build-timeline.ts` (`npm run lesson:timeline`). `384b21b` kit: hold beats stay in one scene, loudnorm aimed 1 dB lower (the first full render's true peak was -0.8 dBTP). `9aace1b` `lesson-render` job (`src/jobs/lesson-render.ts`), lesson-level checks (`src/lesson/render-checks.ts`), CLI `job create-lesson-render`. `13d4144` kit: scene tones, section kickers, scale-up, and `pair make --ref-stills`. `850191c` lesson content for tones/kickers. `474523f` kit: illustrated `node-diagram` flows, filled title/cards scenes, pinned rings layout. `ba4f734` the `diagram` role in the scene plan; the Priya scenario as flows. The first two commits carry the author name `loop4-lead` (the others the repository owner's name); not rewritten to save spend.
Tests: root `npm run check` 235 pass; kit `npm run check` 127 pass, 0 skipped; `npm run schemas:check` 13 of 13. Kit status: node diagram is now built; `style: sketch` and 5 to 7 node diagrams are unseen/limited.

## The finished render (outside OneDrive, registered in the ledger)
Studio home `%LOCALAPPDATA%\ai-course-studio\loop4\studio-home`, job `lesson-01-final`, work folder `...\work\lesson-01-final\render`. Ledger artifacts: plan `e7158eb86f6e`, captioned video `050ccdaa0328`, manifest of every other artifact (clean master, SRT, VTT, timeline, render-result, checks, narration, words, music) `3496d768001a`; all origin `illustrative-sample` (placeholder presenter and local placeholder voice, unapproved draft script), so the gate shows a warning, not a blocker. Copies for review in `files/final/`: `lesson-captioned.mp4` (55.6 MB), `lesson-clean-master.mp4` (51.3 MB), `lesson.srt`, `lesson.vtt`, four stills of our own render (`still-*.png`). No bar frames anywhere in the repository, the progress page or `files/final/`.
Measured on the final render: 422.7 s (7:03), 1920x1080 at 30 fps; loudness -15.50 LUFS (target -15 +-1), true peak -1.40 dBTP (ceiling -1), loudness range 2.50 LU (max 6); 12 of 12 kit checks pass; captions 117 pages, at most 20 characters per second, 2 lines of 38 characters, plate contrast 18.2:1; word starts audio-verified (99 to 100 of 104 within 60 ms, max 100 ms); 50 scene boundaries (7.10 per minute, band 4.06 to 10.08), cuts 64%, slides 18%, crossfades 18%; the job's lesson-level checks (runtime, caption timing against the narration words, on-screen text against the script, no claim or evidence ids on screen) passed.

## What could not be measured on the bar
Only the runtime (6:21 on the page; 381 s) and whether captions exist (the CC button is enabled) were measured. Loudness, true peak, loudness range and caption timing need a local copy of the audio, which the owner has not supplied; nothing was downloaded. The cut rate is not measurable from stills.

## What critics could and could not judge
They saw sheets of stills (our frames against the bar's 24 view-only stills, same 640x360 pipeline) and numbers. They could not judge true motion, easing, lip-sync or how the audio sounds, and the presenter was not judged. Pairs are blind by label only: the bar is recognisable by its content. Gaps were named in terms of our output; no one building saw the bar.

## Round history (what each round changed)
R1 (first render): ours under-scaled and flat; captions already won. R2 upgrade: five background tones by part, section kickers, larger type, rings only where needed; reads moved from "under-scaled" to "under-built, no illustration, no fixed anchor". R3 upgrade: node-diagram flows with icon tiles for the scenario, centred and filled title/cards scenes, pinned title/callout anchors; the opening won on the final render.
Named residual gaps against ours: (1) scenario: no headline and no fixed grid, the flow's size and position change between scenes, large empty areas, dashed placeholder slots visible mid-reveal; (2) rings and pacing were last read before the anchor and tone fixes (not re-read); (3) practice and recap were never read.

## Spend by phase (meter, credits)
Inputs and wave 1 builders 1,111 · job and bar-capture builders, first render 2,129 · round 1 pairs and critics 2,560 · round 2 builders 3,399 · round 2 critics and round 3 builder 4,051 · full job run, round 3 critics, final files about 4,800. Builders cost 350 to 500 each (45 to 110 tool calls, well over the guides); critics about 35 to 50 each. The two late wake-ups of this session cost more than estimated.

## Open items and owner decisions
Script defects (words frozen; reported, not fixed): `s03-example-b` (14.5 s), `s05-recall-a` (12.6 s with its hold) and `s06-limits-e` (12.8 s) are single segments over the 12 s graphic limit, so the planner cuts to the presenter during them; `segment-classes` has no `s06-limits-h` (ids run g, i). Still open from Loop 3: the AI-versus-fixed-rules boundary and the dated legal line, terms per 30 seconds, presenter disclosure, glossary design. The narration is a local placeholder voice (David, rate -1, about 151 words a minute) that was not listened to by anyone; some terms ("AI", "OECD", "US") may be mispronounced. Music is the kit's procedural bed; fonts Inter, Caveat, JetBrains Mono (OFL 1.1), icons lucide (ISC), Remotion 4.0.539 under its licence (eligibility is the owner's call), all in `edit-kit/ASSETS.md`. `scene-timeline.json` in the lesson folder holds planned timings (454 s); the final measured timeline is in the ledger manifest.
What one more round would buy (about 800 to 1,000 credits, not authorised): put the scenario flows on one fixed grid with a headline and hide unrevealed slots, re-read rings, pacing, practice and recap, and swap-confirm each.

## Cleanup
The 24 bar stills were deleted from scratch (only `bar-manifest.json`, the capture script and a verifier remain; none shows content). Blind pair folders (they hold downscaled bar tiles) and keys stay in `...\loop4\pairs` and `...\loop4\keys` (pick log `rounds.jsonl`) for the Project's sample re-run; delete them afterwards. Other scratch under `...\loop4\` (node_modules copies about 1.2 GB, renders) can go when the worktree is retired.
