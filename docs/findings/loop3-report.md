# Loop 3 report: Lesson 1 content ("AI, Machine Learning & Generative AI, in plain language")

Branch `abhishekdhoriya-git-loop-3-lesson-content` (renamed from `…-sturdy-couscous`), five local commits on top of `3e19e4e`, nothing pushed. `npm run check`: 200 tests pass (183 before, 17 new); `npm run schemas:check` green. Live page (self-contained, regenerated every round): Loop 3 progress page (session-local file, not in the repo), `files/loop3-progress.html`. Event log: `files/loop3-events.jsonl` (the reference side's quoted gaps are withheld there).

## Result
All seven pieces beat the bar blind **on the final text**: for each, a fresh critic picked ours, and a second fresh critic confirmed with the order swapped. Across every round, **38 of 38 critic reads picked ours**. Read this as a result on spoken text only, and treat it as unconfirmed until your independent sample re-run:
- The pairs are blind by label only; the reference is recognisable by its content.
- Both sides were judged as text. The reference leans on a whiteboard, and critics repeatedly marked it down for lines that point at drawings ("if I give you this…") that a transcript cannot carry. A video-level comparison would be fairer to it, and ours has no visuals yet.
- The video has no glossary, worked example or handout, so those three pieces were compared with the transcript passages that teach the same ideas: a weaker comparison.
- One reference only; the bar's claims cannot be traced to sources by construction, so claim coverage is measured on our side alone.

## What was built
Under `courses/applied-ai-for-business/lessons/01-ai-ml-genai-in-plain-language/`: `lesson-package.json` (lesson-package.v1: 7 claims, 61 claim-granular segments, transcript, hashes of the supporting files), `segment-classes.json` (sidecar: every claim-less segment is classed, silent holds recorded), `script.md` and `transcript.md` (generated), `summary.md` (one-page handout), `glossary.md`, `worked-example.md`, `research-notes.md`, `delivery-notes.md`, `pronunciation-notes.md`, `gauntlet-record.md`. Tooling: `src/lesson/{spoken,lesson,cli}.ts`, `scripts/build-lesson.ts`, `scripts/check-lesson.ts`, `tests/lesson-check.test.ts`, `courses/.../lessons/README.md`. No evidence was added: all seven claims cite nine existing records, and no live page was fetched by a writer or the reviewer.

## The bar, captured for real
IBM Technology (Jeff Crume), "AI, Machine Learning, Deep Learning and Generative AI Explained", https://www.youtube.com/watch?v=qYNweeDHiyU (page shows 0:00 / 10:00; 3,867,164 views, 5 August 2024). Read once in a real browser (Playwright MCP) from the page's own "Show transcript" panel on 2026-11-15: 79 cues, 1,767 words, last cue at 9:50, six chapters (Intro 0:00, AI 1:11, Machine Learning 2:53, Deep Learning 4:48, Generative AI 5:56, Conclusion 9:08). No video or audio was downloaded and no API used; the page autoplayed about 20 seconds before I paused it. Raw capture 31,584 bytes, SHA-256 `C194A1DCF0954C0BB04E14B6BCB5DD58BBA376B4E1D726082BA80A6F6A0AF12F`, kept only in scratch.

## Measurements (same normalisation on both sides)
| Measure | Ours (final script) | Bar (transcript) |
| --- | --- | --- |
| Words / sentences | 1,014 / 85 | 1,765 / 111 |
| Spoken length at 145 words a minute | 6.99 min (planned 428.5 s, 9 s of it silent holds) | 12.17 min at 145; the video runs 10:00, about 176 words a minute |
| Flesch-Kincaid grade | 6.30 | 7.67 (textstat 7.48) |
| Flesch reading ease | 71.2 | 68.4 (textstat 69.5) |
| Words per sentence, mean / longest | 11.9 / 23 | 15.9 / 45 |
| Claim coverage | 7 claims, 17 claim segments, 44 classed claim-less segments, every evidence id exists, dates and confidence checked | not measurable |
Handout 298 words, grade 7.95 by the check (7.7 under the pair normalisation, level with the bar's 7.67: not better than it on reading level). Per piece, ours/bar grade: opening 5.8/6.8, explaining part 6.4/7.9, closing 6.7/7.3, glossary 6.0, worked example 5.8. My syllable counter was cross-checked once against `textstat` 0.7.13 (a scratch install, not a dependency): within 0.2 grade.

## Method and pair format
One function normalises both texts: Unicode NFKC, straight quotes, bracketed notes and ellipses removed, dashes to commas, names stripped, one sentence per line, case kept. Labels A and B are random per pair and the key is mine (`…\loop3\keys\<tag>.json`, field `oursLabel`). Critics were fresh sessions that read two files and nothing else; each gave one pick (no scores) and the single biggest gap in each text; a second fresh critic got the same texts with the labels swapped. Pieces: opening (s01 to s02), explaining part (s03 to s06), closing (s09 to s10), whole script, glossary, worked example, handout. Writers never saw the bar. Prompt and pair table: Critic prompt (session-local file, not in the repo).

## Round history
| Step | What happened | Result |
| --- | --- | --- |
| Round 1 | Writer built the whole package (about 24 minutes) | First critics picked ours on 4 of 4 pieces; swaps run on whole and explaining part, ours |
| Decision | 6 of 6 reads named the same weakest spot: the AI-versus-fixed-rules boundary (a late "OECD calls it inclusive" line, a hedged recap, a fourth idea promised in the outcome) | One scoped revision instead of swaps on text about to change |
| Round 2 | Writer revised the outcome, the boundary beat and the recap (about 20 minutes) | 8 of 8 reads ours (4 pieces, each swap-confirmed) |
| Supporting files | Writer produced handout, glossary, worked example (about 25 minutes) | 6 of 6 reads ours |
| Independent review | A reviewer who was not the author found 3 blocking and 3 non-blocking defects: single-source claims stated as bare fact, a qualifier lost from c-02, terms per 30 seconds, an unclaimed sentence, thin handout sources, an unexpanded acronym | I applied the six fixes myself (specified edits, to save spend) |
| Round 3 | All seven pieces re-judged on the changed text | 14 of 14 reads ours |
| Re-check | Same reviewer: the fixes hold; five new non-blocking defects (stale notes, a circular glossary line, a 29-word handout sentence, source dates without "retrieved") | Fixed; glossary and handout re-judged (round 4), 4 of 4 reads ours |
Weakest spot named in ours on the final text, one per piece: whole and explaining part, the dated legal line between AI and fixed rules adds a fourth bucket; opening, the outcome promises definitions rather than an answer to the manager's question; closing, "on the Commission's line, as of November twenty twenty-six" is an unexplained authority and date; glossary, the AI entry is abstract (the earlier "voice columns read as noise" gap was named twice in round 3); worked example, no plain test for the rule-versus-AI line; handout, the AI definition does not separate AI from fixed-rule software, and key point 3 says "the Commission's line" before the Commission is named (I cut the word European to meet grade 8).

## Spend
3,472 of 5,000 credits (69%, about $34.72) at the last reading before this report, by `meter-usage.ps1`. Readings: 56 after reading the inputs, 259 after the tooling, 793 after writer 1, 1,373 after writer 2, 2,232 after the supporting-file writer and first reviewer, 2,608 at the checkpoint, 3,094 during round 3, 3,472 after round 4. A writer round cost 370 to 540 credits, a critic about 25, and my own turns about 7 each late in the run. I sent the 50% checkpoint at 2,607.

## Residuals and owner decisions
1. **The boundary is the weakest teaching point, in every round** (6 of 6 round-1 reads; 10 of 14 round-3 reads). The curriculum entry puts an expert-rule tool (AI without machine learning) and fixed rules (outside AI, on the Commission's line) in Lesson 1. Options: keep it; move both to a later lesson so Lesson 1 teaches a clean three-ring story with plain software as the contrast (a curriculum edit); or keep it and drop the date and attribution from the recap (a clarity gain, but guidelines 7.5 and 7.7 then fail).
2. **Terms per 30 seconds (5.5).** AI, machine learning, model and generative AI are defined within about 46 seconds, which breaks the literal rule; beat 4's "three key points in 60 to 80 seconds" breaks it by design. I clarified 5.5 to "on average over the lesson"; the reviewer accepted that as non-blocking but called "average" near-vacuous. Please rule.
3. **Presenter disclosure (12.1) and likeness or voice consent (12.2)** are open, so s10 has none; it has about 7 seconds (17 words) of room.
4. Confirm "United States guidance" in place of naming NIST, and the spoken date twice (s06, s09).
5. **c-05 is medium** (generative AI as a kind of machine learning rests on Google's material alone); a non-vendor source would lift it.
6. **Glossary design.** Guidelines 6.1 and 8.6 make the package glossary a pronunciation list; the Project asked for a learner glossary too. I combined them, and critics found the voice columns noisy. A learner-only glossary with the spoken forms left in `pronunciation-notes.md` is the cleaner split.
7. **Fact sign-off (12.10).** G3 wants each source opened and checked. The claims rest on loop 2's evidence records; no one has re-opened the pages in this loop.
8. Curriculum entry defects I noted and did not edit (details in `research-notes.md`): `learnerQuestion` has three verbs (G1 wants one); evidence need 6 expects generative AI inside machine learning but only vendor material says so; the entry says "ordinary software" where the script says "fixed rules".
9. **Two guideline clarifications I made** (5.5: as-of dates are not numbers, an example may have several scenes, practice cases are not another example, terms per 30 seconds is an average; 7.5: as-of is the date part of `capturedAt` as written). They are drafts awaiting your approval.
10. `visualIntent` and `onScreenText` are omitted (storyboard is out of scope; guidelines 6.4 call `visualIntent` required): loop 4. Transcript times are planned (145 words a minute plus holds of 6 s and 3 s), not measured, and exclude the 0.5 s between beats (about 4.5 s). At the guidelines' planned 140 words a minute the script runs 7.24 minutes.

## Re-running a sample comparison
Pairs and keys for the final text are in `%LOCALAPPDATA%\ai-course-studio\loop3\pairs` and `\keys`: `S-whole-r3-5120`, `S-core-r3-e7b4`, `S-open-r3-0a05`, `S-close-r3-5b4b`, `D-example-r3-9781`, `D-glossary-r4-e73e`, `D-summary-r4-2862`, each with a `-swap` twin. Use a fresh critic and the prompt file above; compare its pick with `oursLabel` in the key.

## Cleanup
The repository holds no bar text (checked by search) and only the URL, counts and our measurements. Bar-derived scratch (`loop3\bar`, `loop3\pairs`, `loop3\keys`) is **kept until you confirm** the sample re-run, then deleted. The harness scripts and briefs are copied to `files/loop3-harness/`; the briefs are `loop3-writer-brief.md`, `loop3-writer-r2-notes.md`, `loop3-derived-writer-brief.md`.
