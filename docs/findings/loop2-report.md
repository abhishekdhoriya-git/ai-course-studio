# Loop 2 report: course design (applied AI for business professionals)

Branch `abhishekdhoriya-git-course-design-loop`, three local commits (not pushed): `67793b7` (contract, checks, course design), `88613cf` (finishing pass) and `3e19e4e` (final targeted round: Lesson 1 and guidelines). `npm run check`: 183 tests pass; `npm run schemas:check` green. Progress page: `files/loop2-progress.html`.

## What was built (all under `courses/applied-ai-for-business/` unless noted)
- `course-guidelines.md` (12 sections), `course-details.md`, `curriculum.json` (27 one-topic lessons, 5 modules, 8 outcomes, **177 video minutes**, each lesson 6 to 7 minutes), `trend-plan.md`, `evidence/` (4 evidence-bundle.v1 files, 35 records, real fetch dates) and a generated `evidence-index.md`.
- `curriculum.v1` contract (`src/contracts/curriculum.ts`, one registry line, `schemas/curriculum.schema.json`). It enforces: every lesson maps to an outcome and every outcome is taught; one topic and one owner per concept; acyclic, ordered prerequisites; runtime policy and totals; trend revisions need evidence ids and a coverage label; owner locks and fundamental lessons. `src/curriculum/analyze.ts` measures coverage, gaps, duplicates, prerequisite order and runtime, and compares a revised curriculum to an approved baseline. Run `npx tsx scripts/check-curriculum.ts [--baseline <file>] [--outline]`.
- Lesson 1 is a loop-3-ready entry (concepts, boundaries, scenario, misconceptions, practice, 10 evidence needs).

## Bar capture (real pages, real browser)
DeepLearning.AI course page and Coursera page opened and expanded in a browser on 2026-11-14 (about 23:48 IST); every captured title was found in the raw captures by script. Bar used for pairs: 3 weeks, 32 video lessons, 183 video minutes (page states 5 h 01 min including readings and quizzes; Coursera shows 31 videos, 196 min).

| Measure | Ours | Bar |
| --- | --- | --- |
| Video lessons / minutes | 27 / 177 | 32 / 183 |
| Mean lesson minutes | 6.56 | 5.7 |
| Minutes before first hands-on lesson | 14 | 25 (my count of the opening lessons) |
| Stated outcomes | 8 | 3 |
| Checker errors / possible duplicate lessons | 0 / 0 | not measured |

## Round history
| Piece | Method | Result |
| --- | --- | --- |
| Course details with outcomes | blind pair, fresh critic; repeated with positions swapped | picked ours both times |
| Outline (modules and lessons) | blind pair, fresh critic; repeated with positions swapped; the Project re-ran it with a third critic, reversed | picked ours all three times |
| Guidelines, Lesson 1, contract | no bar counterpart: independent reviewers | round 1 not ready / not ready / has loopholes; defects measured, then fixed |
| Re-review after fixes (two rounds) | fresh reviewers | Lesson 1 and guidelines still "not ready"; stopped per the Project's rule, exact residuals below |

Named gaps (on the bar side): no repeatable verify-and-protect routine; an hour of software-project lessons before day-to-day use. Gaps named on ours: no assessment items; 7 to 9 week suggested pace; simulated exercises do not test real policies; section 4 skills lacked risk controls (fixed: permissions, test run, approval step and prompt injection now sit in lessons 4.3 to 4.5 without changing titles or minutes).

## Honest caveats
- **The pairs are blind by label only.** Ours carries the owner's distinctive Lesson 1 title and the bar is recognisable from its titles; both sides were put in one format, with names and "Week" labels stripped, but a critic could infer which is which.
- Critics saw titles, minutes and outcome statements, not lesson content.
- **Lesson 1 (history; resolved in the final targeted round, see below).** The review after the second commit said not ready. Blocking: (1) the practice key lists only the narrowest label although learners must apply nested labels with "all that fit" (cases 2 and 3 are AI plus machine learning; case 4 is AI plus machine learning plus generative AI; case 5 is AI with no machine learning); (2) the train-then-predict definition of machine learning overgeneralises supervised learning and the cited OECD summary also allows hand-built models, so it needs qualifying and should include generation; (3) "some tools also search documents" in the scenario has no cited support (cite or defer it). Non-blocking: make the expert-system example's inference concrete. The trend example need is marked optional and pending and is not blocking.
- **Guidelines (history; resolved in the final targeted round, see below).** I stated the two procedures you asked for (claim-granular segments with bracketed claim ids in handouts; change control for fundamental lessons by diffing against the approved lesson package, or the curriculum baseline until one exists). The last review still said not ready. Blocking: (1) sections 2 and 7.9 both forbid and allow owner-approved hook or example refreshes on fundamental lessons; this is D7, which stays with the owner; (2) a curriculum baseline cannot prove script claims or evidence links unchanged, so fundamental lessons should be locked until an approved package exists; (3) several claim ids per segment leave sentence attribution ambiguous; the reviewer asks for one claim id per factual segment. Non-blocking: define D7 in the guidelines (it is defined in the trend plan), say where outcome mappings are recorded (G2).
- The contract allows `refresh-example` and `refresh-hook` on fundamental lessons by design; the trend plan asks the owner to decide (D7). The runtime policy is self-declared; the repository test pins 6 to 8 minutes.
- I made the last Lesson 1 wording edit myself to save spend; every other build was done by subagents.
- Single owner for the coupled layers (outcomes, modules, lessons, Lesson 1, details were built in one pass; modules were judged inside the outline pair), rather than three sequential pieces.

## Final targeted round (third commit)
Authorised by the Project with the resolutions decided up front. Applied: the Lesson 1 practice key lists all nested labels; the machine-learning definition is general, with supervised learning named as one common kind; the unsupported "some tools also search documents" aside is removed; guidelines sections 2 and 7.9 now agree that no trend-driven change of any kind, including example or hook refreshes, touches a fundamental lesson until the owner decides 12.12 (D7), and none before a lesson's first approved lesson package exists (the trend plan and course details are aligned); the baseline comparison is stated as curriculum-level only; a factual segment carries exactly one claim id, which may cite several evidence ids.
One fresh reviewer (Lesson 1 and guidelines together) then said not ready on five blocking points. All five were fixed afterwards without a further review round, as instructed: training and use as separate phases narrowed to supervised learning (two evidence needs); "model" defined generally (concept label); artifact ids and the outcome-mapping line specified, with a schema-valid abridged example validated against `lesson-package.v1` (guidelines 6.1, 6.1a, G2); the runtime limit's authority clarified (section 2); the "may change" and "never changes" lines in 7.9 aligned. **These last fixes were not re-reviewed.**
Residual, non-blocking, for loop 3 or the owner: Lesson 1's expert-system example could make its inference more concrete; guidelines 5.5 should say whether practice cases count toward the example limit.

## Usage
About **4,700 of 5,000 credits** by the event-log meter (lead plus subagents; 4,706 at the reading before the third commit). The first wave of five parallel max-effort subagents cost about 2,000; `assistant_usage_events` under-reports badly and was not used. Critics were cheap (about 20 credits each); builders and the adversarial reviewer were not.

## Trend research (blocked, as expected)
Needs `YOUTUBE_API_KEY` as an environment variable (never in chat) and, optionally, owner Instagram/Facebook links or exports (limited samples). `trend-plan.md` has 79 `search.list` queries (74 lesson, 5 module); I re-fetched the official quota page myself: the default is 100 `search.list` calls a day plus 10,000 units for other methods, so one pass fits in a day. The curriculum's `trend.status` is `pending-inputs`.

## Residuals as owner decisions
1. Lesson count and total runtime (27 lessons, 177 minutes are proposals; the course-details file lists ways to shorten).
2. Assessment items or certificates (none yet).
3. The 7 to 9 week suggested pace (3 to 4 lessons a week); the 177 minutes can be finished far faster.
4. AI-presenter disclosure wording and placement, and consent for any cloned likeness or voice.
5. Trend revision: supply the key and optional samples; decide D7 (refresh of examples and hooks in fundamental lessons).
6. A course-brief.v1 file confirmed by the owner (the curriculum uses the placeholder briefId `applied-ai-business-pilot`).
Root `README.md` and `src/contracts/index.ts` were left untouched to avoid merge conflicts with loop 1; they need one line each for `curriculum.v1`.

## Cleanup
Bar-derived scratch (captures, views, blind pairs, keys) is deleted after the Project's confirmation; only URLs, hashes, counts and our own notes remain.
