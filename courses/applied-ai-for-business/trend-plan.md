# Trend-evidence plan: Applied AI for Business Professionals

Course `applied-ai-business-v1`, brief `applied-ai-business-pilot`. Written 2026-11-15 (+05:30). **This is a plan only: no API call has been made and no key has been used.**

**Overall status: `needs-setup` (YouTube) and `needs-input` (Instagram and Facebook, optional).** `curriculum.json` correctly says `trend.status: "pending-inputs"`; it stays that way until section 5 runs.

Legend. **VERIFIED**: read on an official page fetched for this plan on 2026-11-15 (listed in section 8, recorded in `evidence/trend-plan-sources.json`) or read in this repository. **to verify**: not read; check before relying on it. **Proposed default**: my suggestion, not an owner decision.

---

## 1. Status: what is missing and how to supply it

| Input | State | Needed for |
|---|---|---|
| `YOUTUBE_API_KEY` environment variable | **needs-setup.** Checked on this machine on 2026-11-15: not set. | Every YouTube query (section 3) |
| Owner-provided Instagram or Facebook links or exports | **needs-input (optional).** None supplied. | Pilot Instagram and Facebook evidence (section 4). The YouTube pass does not depend on it. |
| Owner confirmation of the defaults in 1.3 | **needs-input** | Fixing the parameters before the first call |

### 1.1 The YouTube key (the owner does this; the key is never pasted into chat, the repo or any file)

1. In a Google Cloud project the owner controls, enable **YouTube Data API v3** and create an **API key**. Restrict the key to **YouTube Data API v3 only** (API restrictions), so a leaked key cannot call other Google APIs. The console steps come from general knowledge; Google's key documentation was not fetched: **to verify**.
2. Type this in the owner's own terminal, then open a new terminal: `[Environment]::SetEnvironmentVariable('YOUTUBE_API_KEY', '<paste key here>', 'User')`
3. Confirm without showing the key: `[bool]$env:YOUTUBE_API_KEY` must print `True`.
4. Handling rules for the follow-up run: read the key only from the environment; send it only to `googleapis.com`; never print, log or store it; never write an API request URL anywhere (it would carry the key). The repo already rejects any URL with a `key` query parameter (**VERIFIED**, `HttpUrl` in `src/contracts/common.ts`) and git-ignores `.env` files (**VERIFIED**, `.gitignore`). If a key is ever pasted somewhere shared, delete it in the console and create a new one.
5. The default quota is enough (3.6); no quota extension or compliance audit is needed.
6. Enabling the API means accepting YouTube's API Services Terms of Service, which this run did not fetch: **to verify**. The Developer Policies page (**VERIFIED**, 3.7) is part of that agreement.

### 1.2 Optional owner samples (Instagram, Facebook)

Without them the pilot runs on YouTube only and every revision lists `platforms: ["youtube"]`. To add them: fill the template in 4.2 (proposed: 10 to 30 posts, at least 5 per platform), save it as `courses/applied-ai-for-business/trend-inputs/owner-samples.json` (folder created by the follow-up run), and list each link in the brief's `trendResearch.ownerSamples`. The brief file for `applied-ai-business-pilot` was not found in the repository (only `examples/course-brief.illustrative.json` exists): **to verify** where it lives.

### 1.3 Owner decisions to confirm (each has a proposed default)

| # | Decision | Proposed default | Why |
|---|---|---|---|
| D1 | Region for search | Leave `regionCode` unset. The search reference says the region defaults to US, so this is a US-leaning English sample. Extra regions only on request (+79 search calls each). | No market named; guidelines 12.7 says English only |
| D2 | Language | `relevanceLanguage=en` | Guidelines section 2 |
| D3 | Duration filter | `videoDuration=medium` (4 to 20 minutes) | Lessons are 6 to 8 minutes; videos under 4 minutes are left out |
| D4 | Freshness windows | 90-day base pass; 30-day view by filtering on `publishedAt`; 365-day check for candidates (3.5) | Perishable hooks versus durable titles |
| D5 | Evidence thresholds | The table in 2.3 | None exist yet |
| D6 | Where YouTube-derived data lives | Git-ignored `.studio/work/trend/<yyyymmdd>/`, deleted within 30 days; the committed bundle holds only own-words per-query summaries (3.4, 3.7) | YouTube's 30-day storage rule |
| D7 | Fundamental lessons | No trend revision of any kind, including example and hook refreshes, until the owner decides D7 (guidelines 12.12); even then none before the lesson's first approved lesson package exists (2.2) | Guidelines 2, 7.9 and 12.12; `course-details.md` item 9 expects a dated hook example for Lesson 1, which stays unmet until D7 is decided |
| D8 | Approver | The owner, per revision, in writing (section 5, step 7) | Guidelines section 2 |
| D9 | Permitted feeds for Instagram and Facebook | Investigate the options in 4.5 before scaling; no `full` label for either platform until one is verified | Guidelines 12.9 |

---

## 2. Rules: what a trend may change and may not

### 2.1 Change kinds

The contract's change kinds are `refresh-example`, `refresh-hook`, `retitle-for-search`, `reorder-lessons`, `add-lesson`, `retire-lesson` (**VERIFIED**, `src/contracts/curriculum.ts`). There is deliberately no kind for outcomes or claims.

| Change kind | What it may do | Enforced by the contract (`curriculum.ts`) | Extra rule in this plan |
|---|---|---|---|
| `refresh-example` | Swap the made-up example scenario (`spec.exampleScenario`, script beat s03) for one that teaches the same point. | Nothing per lesson. | Adaptive lessons only. The scenario stays synthetic and labelled; no real people, logos or screenshots (guidelines 6.4). Same learner question, outcome and misconceptions. |
| `refresh-hook` | Reword the hook (beat s01: one work problem in one sentence, 15 to 25 s, no definition, no hype). The hook lives in the script, so the revision records the approved framing in its `summary`. | Nothing per lesson. | Adaptive lessons only. No "trending", "popular" or "most" in the hook. |
| `retitle-for-search` | Add a search keyword to the title, same topic. | Blocked when `ownerLocked` contains `title` (Lesson 1). Titles stay unique ignoring case. | Adaptive lessons only; one topic; the checker's `possible-duplicate-lessons` warning stays clear. |
| `reorder-lessons` | Move adaptive lessons. | Blocked for fundamental or position-locked lessons. Prerequisites must still come earlier; module runs stay contiguous. | The owner approves the whole new sequence. |
| `add-lesson` | Add one new adaptive lesson. | The lesson must be adaptive; every curriculum check applies (concept taught once, runtime total, outcomes covered). | One topic; existing outcomes only; within the owner-approved lesson count (guidelines 12.3, the brief's `lessonCount`). |
| `retire-lesson` | Remove an adaptive lesson. | Blocked for fundamental or position-locked lessons; every outcome stays covered and every concept taught. | A trend alone never retires a lesson (2.3). |

### 2.2 What a trend never changes

- **Outcomes** (`outcomes[]`, each lesson's `outcomeIds`). A new lesson maps to existing outcomes; a trend adds none.
- **Accuracy and capability claims**, their sources, confidence and "as of" dates. A trend is "a reason to look at a topic, never a source for a fact" (guidelines 7.9). If a refreshed example or hook needs a new fact, it enters as a new claim with its own A to C source (7.1 to 7.5) and goes back through the review gates.
- **The 7 fundamental lessons** (1, 2, 5, 6, 7, 8, 9) and **Lesson 1's owner-locked title and position**. The other 20 lessons (3, 4, 10 to 27) are adaptive.
- Review gates, the policy in guidelines section 7, and lesson scripts: no script quotes a YouTube metric or says "trending".

**Gap to settle (D7).** The contract blocks retitling only for locked titles, reorder and retire only for fundamental or position-locked lessons, and `add-lesson` only for non-adaptive ones. It does **not** block `refresh-example` or `refresh-hook` on a fundamental lesson, or retitling a fundamental lesson whose title is unlocked. Guidelines 7.9 lists "fundamental lessons (content, claims, outcomes, order versus prerequisites)" as never changing, yet `course-details.md` item 9 expects a trend-derived dated example for Lesson 1's hook. Stricter default (decided by the Project; the owner can relax it later): all six kinds, including example and hook refreshes, are forbidden on the 7 fundamental lessons until the owner decides D7, and even then not before the lesson's first approved lesson package exists; their 2 queries each are monitor-only and can only become suggestions. This protection is by procedure, not by the validator, so the follow-up run must filter.

### 2.3 Evidence thresholds (proposed defaults, not owner decisions)

Terms. **Item**: one distinct video, or one distinct owner sample. **Channel**: one `channelId` or one account. **Support**: items (and channels) whose own-words coding shows the same observation (same example scenario type, hook framing or title keyword) within a lesson's results; a video counts once even if several queries return it. **Queries**: how many of the lesson's own queries show it. **Pass**: one complete run of the query set; "2 passes" means two passes 14 to 28 days apart, so the earlier data is still inside YouTube's 30-day storage limit.

| Change kind | May touch | Support (items / channels / queries) | Passes | Items published | Revision coverage | Extra conditions |
|---|---|---|---|---|---|---|
| `refresh-example` | Adaptive | 5 / 3 / 2 | 1 | Within 90 days of capture | `limited-sample` is enough | New scenario teaches the same point with made-up data only |
| `refresh-hook` | Adaptive | 5 / 3 / 2 | 1 | Within 30 days | `limited-sample` is enough | Hook stays within beat s01 limits; no popularity words |
| `retitle-for-search` | Adaptive, title not locked | 8 / 4 / 2 (keyword appears in returned titles) | 2 | Within 90 days, plus the 365-day check shows the keyword is not a one-month spike | `limited-sample` is enough if the title makes no popularity claim | Same topic; unique title; owner approves the wording |
| `reorder-lessons` | Adaptive, not position-locked | 15 / 6 / 3 | 2 | Within 90 days | `full` | Prerequisites stay earlier; the checker passes with no new error |
| `add-lesson` | New adaptive lesson | 15 / 6 / 3, including at least one module discovery query | 2 | Within 90 days, plus the 365-day check | `full` | Topic not already a lesson topic, concept or boundary; at least 2 A to C subject sources exist for the facts it would teach; existing outcomes only; lesson count and runtime within what the owner approved |
| `retire-lesson` | Adaptive, not position-locked | A trend alone never suffices | n/a | n/a | `full` for any demand statement | A non-trend A to C source shows the topic is obsolete or merged elsewhere; every outcome stays covered, every concept still taught |

Owner samples (Instagram, Facebook) can count toward `refresh-example`, `refresh-hook` and `retitle-for-search` (alone only with at least 5 samples from at least 3 accounts), never toward `reorder-lessons`, `add-lesson` or `retire-lesson`. A revision that cites them is `limited-sample` and uses "N items we reviewed" wording.

The revision label follows the **lowest** coverage among the cited items. The checker enforces this when run with `--evidence`: it raises `trend-coverage-overstated` (a `full` revision citing a limited sample), `trend-platform-not-in-evidence` and `unknown-evidence` as errors (**VERIFIED**, `src/curriculum/analyze.ts`).

### 2.4 What coverage `full` does and does not mean

- **Means (contract):** the evidence was acquired through an official API or a permitted feed. The evidence contract rejects `full` for owner links, owner exports and public-web observations (**VERIFIED**, `src/contracts/evidence.ts`).
- **Means (proposed stricter rule in this plan):** every call for that lesson's queries completed in one pass without errors or truncation, with parameters and times logged, so another person can repeat the pass. A partial pass is labelled `limited-sample`.
- **Does not mean:** every video on the platform was seen; the sample represents the audience or the platform; the topic is "trending", "most popular" or growing; the content is accurate; the creators' claims are true; or the content may be copied or shown (rights are separate).
- **Wording.** `limited-sample`: "N items we reviewed", never "trending", "most" or "popular" (guidelines 7.9). `full`: only scoped statements such as "9 of the 14 videos YouTube returned for this lesson's queries in the 30 days before capture used meeting notes", never platform-wide statements. Such wording stays in revision summaries and the owner proposal sheet; scripts do not carry it.

---

## 3. YouTube plan

### 3.1 Query templates and rules

- **Adaptive lessons (3 queries):** Q1 *core wording* (what a learner would type to learn the topic); Q2 *scenario* (the work task plus AI); Q3 *angle* (mistake, risk, checklist or limit). Q1 feeds `retitle-for-search`, Q2 `refresh-example`, Q3 `refresh-hook`.
- **Fundamental lessons (2 queries, monitor-only):** Q1 core wording; Q2 angle.
- **Module discovery queries (5):** one broad query per module, the only source of new-lesson candidates.
- **Wording rules:** derived from the lesson title and topic; neutral; no product, vendor or model names; no years (the date window handles time); no hype words; 9 words or fewer; plain words only (the OR and NOT operators exist but are not used); spelling as viewers type it, so US spellings such as "summarize".
- **Query ids:** `l<lesson order, 2 digits>-q<n>` and `dm<module number>`.

### 3.2 Queries for each of the 27 lessons

F = fundamental (monitor-only), A = adaptive. 7 x 2 + 20 x 3 = 74 lesson queries.

| # | Lesson (`lessonId`) | Policy | Q1 core wording | Q2 scenario (F: angle) | Q3 angle |
|---|---|---|---|---|---|
| 1 | `ai-ml-genai-in-plain-language` | F, owner-locked | ai vs machine learning vs generative ai explained | what is generative ai in simple terms | n/a |
| 2 | `how-chat-assistants-work` | F | how do ai chatbots work explained simply | how large language models predict text for beginners | n/a |
| 3 | `write-a-clear-request` | A | how to write a good ai prompt | ai prompts for work tasks beginners | prompt mistakes and how to fix them |
| 4 | `improve-with-follow-ups` | A | how to improve ai answers with follow up prompts | get better results from an ai assistant | when to start a new ai chat |
| 5 | `why-fluent-answers-go-wrong` | F | why ai makes things up hallucinations explained | how to spot ai mistakes and fake sources | n/a |
| 6 | `repeatable-output-check` | F | how to fact check ai output | checklist to verify ai generated content | n/a |
| 7 | `keep-sensitive-data-out` | F | what not to share with ai tools at work | ai data privacy at work confidential information | n/a |
| 8 | `rights-and-disclosure` | F | who owns ai generated content for business | should you tell people you used ai at work | n/a |
| 9 | `spot-unfair-patterns` | F | ai bias in hiring and decisions explained | how to test ai output for unfair bias | n/a |
| 10 | `draft-and-edit-writing` | A | use ai to write professional emails | ai writing assistant for business documents | make ai writing sound like you |
| 11 | `summarise-long-text` | A | summarize long documents with ai | ai meeting notes and action items | summarize an email thread with ai |
| 12 | `analyse-spreadsheet-data` | A | analyze spreadsheet data with ai | ai spreadsheet formulas without coding | check ai data analysis for errors |
| 13 | `plan-and-compare-options` | A | use ai to compare options and decide | ai for business planning and brainstorming | use ai to list risks before a decision |
| 14 | `find-tasks-that-suit-ai` | A | which work tasks to automate with ai | how to find ai use cases in your job | tasks ai is not good at |
| 15 | `rank-your-use-cases` | A | how to prioritize ai use cases | ai use case value effort risk | how to pick your first ai project at work |
| 16 | `reusable-prompt-templates` | A | reusable prompt templates for work | build a team prompt library | save and reuse ai prompts |
| 17 | `custom-assistants` | A | create a custom ai assistant without coding | ai assistant standing instructions for a recurring task | test a custom ai assistant before sharing |
| 18 | `answer-from-your-documents` | A | chat with your own documents using ai | retrieval augmented generation explained for business | ai answers with sources from company documents |
| 19 | `no-code-automation` | A | automate tasks with ai no code | no code ai workflow for beginners | ai automation with human approval |
| 20 | `ai-agents` | A | what are ai agents explained | ai agents vs chatbots vs workflows | ai agents for business human in the loop |
| 21 | `when-a-developer-is-needed` | A | when do you need a developer for ai automation | no code vs custom code for ai projects | how to brief a developer on an ai project |
| 22 | `plan-a-team-pilot` | A | how to run an ai pilot in your team | ai pilot success criteria | small ai trial plan for managers |
| 23 | `team-ground-rules` | A | ai ground rules for your team | how to introduce ai to your team | ai acceptable use policy for workplace |
| 24 | `measure-pilot-results` | A | how to measure ai pilot results | ai before and after baseline measurement | decide whether to scale an ai pilot |
| 25 | `compare-tools-and-vendors` | A | how to choose ai tools for your business | ai vendor evaluation checklist | ai tool security and data handling questions |
| 26 | `keep-up-without-hype` | A | how to keep up with ai news without overwhelm | ai hype vs reality for professionals | weekly routine to learn new ai tools |
| 27 | `thirty-day-action-plan` | A | ai action plan for professionals | how to start using ai at work first steps | 30 day plan to adopt ai |

Discovery queries (5): `dm1` (m1-foundations) "ai basics for beginners at work"; `dm2` (m2-trust-and-protect) "using ai safely at work"; `dm3` (m3-apply-to-work) "ai productivity for business professionals"; `dm4` (m4-beyond-prompts) "build ai workflows without code"; `dm5` (m5-lead-and-plan) "leading ai adoption in a team". **Full pass = 74 + 5 = 79 queries.**

### 3.3 Request parameters

Checked against the `search.list` and `videos.list` references fetched on 2026-11-15.

| Call | Parameter | Value | Check |
|---|---|---|---|
| `GET https://www.googleapis.com/youtube/v3/search` | `part` | `snippet` | **VERIFIED**: required, "set to snippet" |
| | `q` | the query string | **VERIFIED** (OR and NOT operators exist; not used) |
| | `type` | `video` | **VERIFIED**; also required for `videoDuration` |
| | `order` | `relevance` (the default) | **VERIFIED**. Other orders "might result in a smaller or incomplete result set" with date filters, so they are not used |
| | `publishedAfter` | RFC 3339 UTC, capture time minus 90 days, e.g. `2026-08-17T00:00:00Z` (example only) | **VERIFIED** format |
| | `relevanceLanguage` | `en` | **VERIFIED**; a soft preference, other languages can still appear |
| | `regionCode` | unset (D1) | **VERIFIED**: ISO 3166-1 alpha-2; response region "default value is US" |
| | `videoDuration` | `medium` (D3) | **VERIFIED**: `medium` is 4 to 20 minutes inclusive |
| | `maxResults` | `50` | **VERIFIED**: 0 to 50, default 5; a page may hold fewer items |
| | `safeSearch` | default (`moderate`) | **VERIFIED** |
| | `pageToken` | not used in the base pass (each extra page costs again) | **VERIFIED** |
| | API key | per Google's key guidance | **to verify** (header versus query parameter is not on the pages read) |
| `GET https://www.googleapis.com/youtube/v3/videos` | `part` | `snippet,contentDetails,statistics,paidProductPlacementDetails` | **VERIFIED**: each name is in the page's `part` list |
| | `id` | up to 50 video IDs, comma-separated | **VERIFIED** as the filter; "50 per call" is an assumption, **to verify** on the first call |
| | `maxResults`, `pageToken` | not sent | **VERIFIED**: unsupported with `id` |

Not used: OAuth and the authorised-only filters (`forMine`, `forContentOwner`, `forDeveloper`, `myRating`), so no user consent or private data is involved.

### 3.4 Fields captured and how they map onto evidence items

Three kinds of record keep the 30-day storage rule (3.7) and the checker's `unknown-evidence` error from colliding:

1. **Working set (ephemeral).** One record per video in `.studio/work/trend/<yyyymmdd>/` (git-ignored). Deleted within 30 days of capture; target 7 days after the owner decision.
2. **Pass-summary evidence item (durable, committed).** One `evidence-bundle.v1` item per query, in `courses/applied-ai-for-business/evidence/trend-yt-<yyyymmdd>.json`. Own-words and aggregate only: no video IDs, titles, channel names or YouTube statistics. Revisions cite these items.
3. **Per-video evidence item (optional, not the default).** Same contract, kept only in the ignored folder, refreshed or deleted within 30 days, never cited by the curriculum.

| API source | Working set | Pass-summary item | Per-video item (optional) |
|---|---|---|---|
| Request parameters, response time | pass log | `summary` states the exact query and parameters; `capturedAt` = response time | `capturedAt` |
| Search result video id (`items[].id.videoId`, path **to verify**: the search resource page was not fetched) | `videoId`, `rank` | none | none |
| `videos.id` | `videoId` | none | `url` = `https://www.youtube.com/watch?v=<id>`; `evidenceId` = `ev-yt-` + first 20 hex characters of SHA-256 of the id (ids are case-sensitive, so lowercasing could collide) |
| `snippet.title` | `title` | none | `title` (300 characters or fewer) |
| `snippet.channelId`, `channelTitle` | `channelId`, `channel` | "N distinct channels" | `author` (200 or fewer) |
| `snippet.publishedAt` | `publishedAt` | counts by age band (30 / 90 days) | `publishedAt` |
| `statistics.viewCount`, `likeCount`, `commentCount` (strings) | integers; absent when withheld (**to verify**) | none | `metrics.views`, `likes`, `comments` |
| Shares | no such field (**VERIFIED**) | none | `metrics.shares` omitted |
| `contentDetails.duration` | `duration` (format **to verify**) | counts by length band | none |
| `paidProductPlacementDetails.hasPaidProductPlacement` | flag | count of sponsored items, stated in `Limits:` | noted in `Limits:` |
| `snippet.tags`, `categoryId`, `defaultAudioLanguage` | analysis only | none | none |
| `snippet.description` | read in memory, not stored | none | none |
| Own coding (example type, hook framing, title keyword), in own words | `codes[]` | counts per code in `summary` | `summary` |

Constants for every YouTube item: `platform: "youtube"`, `acquisition: "official-api"`, `coverage` per 2.4, no `contentArtifactId` (no raw copies are kept).

Pass-summary item shape: `evidenceId` = `ev-yt-<yyyymmdd>-<queryId>` (for example `ev-yt-20261201-l11-q2`, within the 64-character `Id` rule); `title` = `YouTube Data API search for "<query>" (lesson <lessonId>, <window> days, <yyyy-mm-dd>)`; `capturedAt`; `summary` (2,000 characters or fewer) with the parameters, results returned and read, distinct channels, the coded observations with counts and a `Limits:` sentence; no `url`, `author`, `publishedAt` or `metrics`. A critic re-codes up to 10 items per candidate lesson; more than 2 disagreements drop the candidate (proposed default).

Whether such own-coding counts are "API Data" is not settled by the pages read: **to verify** (3.7, R5). The default treats them as our own analysis, kept aggregate-only and free of YouTube statistics.

### 3.5 Freshness windows

| Window | How it is obtained | Used for |
|---|---|---|
| recent-30 | Filter the base pass on `snippet.publishedAt` within 30 days of capture; no extra call | `refresh-hook`; recency check for `refresh-example` |
| base-90 | `publishedAfter` = capture minus 90 days; the base pass | All change kinds |
| durable-365 | Extra search with `publishedAfter` = capture minus 365 days, only for lessons with a candidate retitle, reorder or add | Does the theme persist rather than spike |
| evidence age | YouTube's rule: stored data lives at most 30 calendar days from `capturedAt` | Delete or refresh; sweep on day 28 |

A revision may cite only pass-summary items captured within 30 days before the owner approves it (proposed default).

### 3.6 Quota arithmetic

Costs (**VERIFIED**, quota page): `search.list` has its own bucket of 100 calls per day and each call costs 1 of those; `videos.list` costs 1 unit from the shared 10,000-unit daily bucket; every request, even an invalid one, costs at least 1; each extra page costs again; daily quotas reset at midnight Pacific Time. Midnight Pacific is 13:30 IST while the US is on standard time (offset -08:00 on 2026-11-15) and 12:30 IST in daylight time (my conversion). The defaults are those printed on the page; the project's real quota must be read in the Cloud console before the first pass (**to verify**).

Units per full pass (79 queries, 1 page, 90-day window): **79 search calls** (79 of 100) plus **at most 79 `videos.list` units** (79 x 50 = 3,950 ids at 50 ids per call, fewer after de-duplication). Even at 10 ids per call it is at most 395 units, about 4% of 10,000. The search bucket is the only binding limit: quota days = ceil(search calls / 100).

| Scenario | `search.list` calls | `videos.list` units | Quota days |
|---|---|---|---|
| A. Base pass | 79 | at most 79 | 1 (21 calls spare for retries) |
| B. Plan default for one revision cycle: base pass plus durable-365 for candidate lessons (10 lessons x 3 queries = 30; worst case all 20 adaptive lessons = 60) | 109 (worst 139) | at most 139 | 2 |
| C. Second pass 14 to 28 days later, candidate lessons only (worst case 60) | at most 60 | at most 60 | 1 |
| D. Whole 4-week cycle, worst case (B + C) | at most 199 | at most 199 | 3 quota days, need not be consecutive |
| E. Base pass with 2 pages per query | 158 | at most 158 | 2 |
| F. Base pass plus 365-day window for every query | 158 | at most 158 | 2 |
| G. Each extra region (D1) | +79 | +79 | +1 |
| H. 30-day refresh sweep of at most 200 stored videos (only if per-video items are kept) | 0 | at most 4 | same day |

Worst case D gives at most 199 pass-summary items, inside the contract's cap of 200 `reviewedEvidenceIds`. Stop at the first quota error and resume after the reset; never retry in a loop. Quota-error names are not on the pages read: **to verify**.

**Refresh cadence (proposed default).** Run a cycle when a revision decision is needed: before scripting starts, again before a later module is scripted if the last cycle is more than 60 days old, and before publication approval; never more often than every 30 days. Between cycles the committed record is the pass-summary items plus the curriculum's revisions; the working set is purged. Before each cycle, re-read the quota page, the two references and the policy section III.E.4 (the policies state that they can change).

### 3.7 Storage, refresh and attribution rules (**VERIFIED**, Developer Policies, read in full text on 2026-11-15)

- **R1, Non-Authorized Data (III.E.4.d).** Data fetched without user credentials, which is what an API key alone gives, may be stored only temporarily and in limited amounts, for as long as needed but **no longer than 30 calendar days**; after that it must be **deleted or refreshed**.
- **R2, statistics (III.E.4.b).** Statistics retrieved as Non-Authorized Data must not be stored for more than 30 days. Longer storage is possible only for user-authorised data, which this plan does not use.
- **R3, freshness (III.E.4.e and f).** Keep stored data consistent with what the API currently returns; show the most up-to-date data, and older data only if presented accurately in time.
- **R4, no scraping (III.E.6).** Do not scrape YouTube or Google applications or use scraped YouTube data. This also rules out third-party scraped YouTube datasets.
- **R5, derived metrics (III.L).** The extra allowances for derived metrics and longer statistics storage apply only to audited developers who applied (from 1 June 2026); their terms are on a separate page not read: **to verify**. Until then: sorting by an API-provided count is allowed, but no new numbers are computed from statistics (no views per day, growth, engagement rate or averages of views).
- **R6, attribution (III.F, branding).** Wherever YouTube content is shown, YouTube brand features and attribution must be displayed, kept separate from other sources and not obscured in embedded players. Lessons show no YouTube content (guidelines 6.4), and research notes cite the public URL plus an own-words summary. The exact brand-feature rules: **to verify** if YouTube content is ever shown.
- **R7, quotas (III.D.3).** More quota needs an API compliance audit; not needed here.
- **R8, git.** `.studio/` is git-ignored (**VERIFIED**, `.gitignore`), so working data there never enters git history. Committed files hold only parameters, counts and own-words summaries. If YouTube-derived video-level data were committed, git history would keep copies beyond 30 days (my reasoning), so that is not recommended. Not read: III.G (commercial use) and III.I (additional prohibitions): **to verify**.
- **R9, records.** The pass log keeps parameters, counts and times, never the key.

---

## 4. Instagram and Facebook

### 4.1 Position

No scraping, no logins, no unofficial APIs. Until an official API or permitted feed is verified (4.5), Instagram and Facebook evidence is **owner-provided and `limited-sample`**. The follow-up run never opens or fetches an owner link: a person opens it in a normal browser, then records an own-words summary and the numbers as seen.

### 4.2 Pilot intake template (proposed file: `courses/applied-ai-for-business/trend-inputs/owner-samples.json`)

This is a draft intake format, not a repo contract. The follow-up run converts each sample into an `evidence-bundle.v1` item and lists `platform`, `url` and `note` in the brief's `trendResearch.ownerSamples`. Values below are placeholders.

```json
{
  "intakeVersion": "owner-trend-samples.draft-1",
  "briefId": "applied-ai-business-pilot",
  "providedBy": "owner",
  "providedAt": "2026-12-01T10:00:00+05:30",
  "samples": [
    {
      "sampleId": "ig-001",
      "platform": "instagram",
      "acquisition": "owner-provided-link",
      "url": "https://www.instagram.com/p/EXAMPLE_POST_CODE/",
      "relatedLessonIds": ["summarise-long-text"],
      "note": "Why I picked it, in my words (500 characters or fewer).",
      "title": "Short own-words title of the post",
      "author": "Public account name",
      "publishedAt": "2026-11-20T08:30:00+05:30",
      "viewedAt": "2026-12-01T09:55:00+05:30",
      "metricsAsSeen": { "views": 12000, "likes": 800, "comments": 45, "shares": 30 },
      "summary": "What the post shows, in my own words. Limits: one hand-picked post; numbers were rounded on screen.",
      "export": null
    },
    {
      "sampleId": "fb-001",
      "platform": "facebook",
      "acquisition": "owner-provided-export",
      "url": "https://www.facebook.com/example-page/posts/EXAMPLE_POST_ID",
      "relatedLessonIds": [],
      "note": "Why I picked it.",
      "title": "Short own-words title of the post",
      "viewedAt": "2026-12-01T09:58:00+05:30",
      "summary": "What the post shows, in my own words. Limits: from an export; one page only.",
      "export": { "fileName": "facebook-export-2026-12-01.csv", "sha256": "replace-with-the-64-character-lowercase-hex-digest-of-the-file" }
    }
  ]
}
```

### 4.3 Validation rules

| Field | Rule | Source |
|---|---|---|
| `platform` | `instagram` or `facebook`, and listed in the brief's `trendResearch.platforms` (otherwise the brief cross-check flags the sample). `youtube` is not accepted here: YouTube evidence comes from the API. | **VERIFIED**, `course-brief.ts` |
| `acquisition` | `owner-provided-link` or `owner-provided-export`. Coverage is always `limited-sample`; the contract rejects `full` for both. | **VERIFIED**, `evidence.ts` |
| `url` | Absolute `http` or `https` link (use `https`); no `user:password@`; no query parameter named (case-insensitive) `access_token`, `auth`, `authorization`, `api_key`, `key`, `token`, `secret`, `password`, `passwd`, `sig`, `signature`, `session`, `sessionid`, `x-amz-signature`, `x-amz-credential` or `x-amz-security-token` (`access_token` and `api_key` also match with `-` or no separator). Plan rule: also strip share-tracking parameters (`igsh`, `utm_*`, `fbclid`) because they can identify who shared it; the post must be public. | **VERIFIED**, `HttpUrl` in `common.ts`; the last two are proposed |
| `note` | Optional, 1 to 500 characters after trimming. | **VERIFIED**, `OwnerSample` |
| number of samples | At most 100 in the brief; proposed 10 to 30. | **VERIFIED** (cap); proposed (range) |
| `sampleId` | Becomes the `evidenceId`: `^[a-z0-9][a-z0-9._-]{0,63}$`, unique, e.g. `ev-ig-20261201-001`. | **VERIFIED**, `Id` |
| `title`, `author`, `summary` | 1 to 300, 1 to 200 and 1 to 2,000 characters after trimming. The summary is in the owner's own words (quotes of 20 words or fewer, guidelines 7.2) and ends with a `Limits:` sentence. No copied captions, comments, private names or media. | **VERIFIED** (lengths); proposed (style) |
| `publishedAt`, `viewedAt` | ISO 8601 with an offset or `Z`; `viewedAt` becomes `capturedAt`, not in the future and not before `publishedAt`. | **VERIFIED** (`IsoTimestamp`); the order rule is proposed |
| `metricsAsSeen` | Optional; each of `views`, `likes`, `comments`, `shares` a whole number of 0 or more. Write rounding in `Limits:`. | **VERIFIED** (`Metric`) |
| `export.sha256` | Required for `owner-provided-export`: 64 lowercase hex characters, becomes `contentArtifactId`. The file stays outside git and is deleted after 90 days or on request (guidelines 12.11). | **VERIFIED** (`Sha256`); the requirement is proposed |

### 4.4 Mapping to evidence items

`platform` to `platform`; `acquisition` to `acquisition`; fixed `limited-sample` to `coverage`; `url` to `url`; `sampleId` to `evidenceId`; `title`, `author`, `publishedAt`, `summary` to the same-named fields; `viewedAt` to `capturedAt`; `metricsAsSeen` to `metrics`; `export.sha256` to `contentArtifactId`. `note` goes to the brief's `ownerSamples[].note`; `relatedLessonIds` only routes the analysis. Unlike YouTube data, these items are committed: link, own-words summary and metrics (guidelines 12.11 default).

### 4.5 Permitted-feed options to investigate before scaling

| # | Option | Status | What the page says (VERIFIED) | Still to verify | Could it be `full`? |
|---|---|---|---|---|---|
| 1 | Instagram Hashtag Search (Instagram Platform) | **VERIFIED** overview page | An official API for public Instagram media by hashtag. An Instagram Business or Creator account may query at most 30 unique hashtags in a rolling 7 days; reading `recent_media` or `top_media` counts as querying. Needs App Review for Instagram Public Content Access and `instagram_basic`. No emoji hashtags, no Stories. | Fields returned (like or comment counts?), retention terms, whether a course publisher passes App Review | It is an official API, so the contract would allow `full`. Plan rule: `full` only when a lesson's whole hashtag set completes in one window. Arithmetic: 27 hashtags (one per lesson) fit one 7-day window (27 of 30); 79 would need ceil(79/30) = 3 weeks. |
| 2 | Meta Content Library and API | **VERIFIED** overview page | Controlled-access research environment covering public Facebook (Pages, posts, groups, comments and more) and Instagram content; API in a Secure Research Environment or approved cleanroom; the data subset can be downloaded only in the interface and only after ICPSR or CASD approval; research outputs can be exported under agreed terms. | Whether a commercial course owner is eligible, the application steps, cost, and whether exported outputs may support course decisions | An official API, but it covers Facebook too; label only after eligibility is confirmed |
| 3 | Facebook Graph API access to public Page content | **to verify** (no official page fetched) | n/a | Existence, permissions, review process, terms | Unknown |
| 4 | A licensed social-listening feed from a vendor | **to verify** (no vendor or page evaluated) | n/a | A licence that permits this use and storage | `permitted-feed` if the licence allows |
| 5 | The owner's own account or Page exports | **to verify** (no official page fetched) | n/a | Which exports exist; they show the owner's audience, not the market | No: `owner-provided-export`, `limited-sample` |

Until one option is verified, Instagram and Facebook stay `limited-sample` (D9).

---

## 5. From evidence to course changes

### 5.1 Procedure

0. **Gate.** Key present (`[bool]$env:YOUTUBE_API_KEY`), D1 to D9 confirmed, official pages re-read (3.6). Stop if any cost, parameter or storage rule has changed.
1. **Freeze the lesson list** from `curriculum.json`; tag each lesson adaptive, fundamental or locked (2.2).
2. **Run the base pass** (79 queries) into the working set and a pass log. The first query doubles as the preflight (an invalid call costs at least 1 anyway). Stop on the first quota error and resume after the reset.
3. **Code and count** in own words: example scenario type, hook framing, title keywords; support (items / channels / queries) per observation. Discovery queries yield a new-lesson candidate only if it recurs and no lesson topic, concept or boundary covers it.
4. **Write the pass-summary items** (3.4) to `evidence/trend-yt-<yyyymmdd>.json`; validate with `validate-contract evidence-bundle`.
5. **Candidates.** Check each adaptive lesson against 2.3; run the durable-365 check or the second pass where required (scenarios B and C in 3.6).
6. **Automatic gates.** Protection filter (2.2); thresholds; coverage label rule; wording (no popularity words for `limited-sample`, none in scripts, no brand names in new text); critic re-coding (3.4); then apply the change to a **copy** of `curriculum.json` and run the contract validator and `check-curriculum.ts --evidence`. Any new error drops the candidate.
7. **OWNER APPROVAL POINT.** Write `courses/applied-ai-for-business/trend-proposals-<yyyymmdd>.md`: per candidate the lesson, change kind, before-and-after text, evidence ids, thresholds met, coverage and limits, plus the list of "no change" lessons. The owner approves or rejects **each candidate individually, in writing**; silence means rejected. An exception for a fundamental lesson needs its own written approval and covers only `refresh-hook` or `refresh-example`. **Nothing is written to `curriculum.json` before this point.**
8. **Apply approved changes** and record them (5.3). Set `trend.status` to `applied`.
9. **Validate:** the three commands in 7.
10. **Purge and log.** Delete the working set within 7 days of the decision and in any case within 30 days of capture. Put the next-cycle date in the proposal sheet. When lesson packages exist, add "Trend inputs: evidence ids, coverage, change made" to each affected package's `research.summary` (guidelines 7.9).

### 5.2 ILLUSTRATIVE example (every number and id is invented to show the format; it is not a finding)

Candidate: lesson 11 `summarise-long-text` (adaptive), `refresh-example`.

| Check | Needed (2.3) | Observed (invented) | Result |
|---|---|---|---|
| Items / channels / queries | 5 / 3 / 2 | 9 / 5 / 2 | pass |
| Published within | 90 days | all within 30 days | pass |
| Lesson adaptive, not locked | yes | yes | pass |
| Coverage of cited items | `limited-sample` or better | `full` (whole lesson query set completed) | pass |

Resulting `trend` block after owner approval (the Instagram and Facebook input is still pending, so it stays listed):

```json
"trend": {
  "status": "applied",
  "pendingInputs": ["Optional: owner-provided Instagram or Facebook post links or exports (limited samples)"],
  "reviewedEvidenceIds": ["ev-yt-illustrative-l11-q2", "ev-yt-illustrative-l11-q3"],
  "revisions": [
    {
      "revisionId": "illustrative-r01",
      "change": "refresh-example",
      "lessonIds": ["summarise-long-text"],
      "summary": "ILLUSTRATIVE ONLY. Example scenario changed from a long email thread to a set of meeting notes: 9 of the 14 videos YouTube returned for this lesson's queries in the 30 days before capture used meeting notes. Outcome, claims and sources are unchanged.",
      "platforms": ["youtube"],
      "evidenceIds": ["ev-yt-illustrative-l11-q2", "ev-yt-illustrative-l11-q3"],
      "coverage": "full"
    }
  ]
}
```

### 5.3 How results are written into `curriculum.json`

| Field | Rule |
|---|---|
| `trend.status` | `applied` once pass-summary items have been reviewed, even with zero revisions. `pending-inputs` must list at least one pending input and cannot carry revisions or reviewed evidence (**VERIFIED**, `checkTrend`). |
| `trend.pendingInputs` | Drop the YouTube line once the key is in use; keep the Instagram and Facebook line while it is still missing. Allowed in either status; the checker's `trend-pending` warning fires only while `pending-inputs`. |
| `trend.reviewedEvidenceIds` | Ids actually read for decisions (the contract caps this at 200, unique). Every id must exist in a bundle passed to the checker. |
| `trend.revisions[]` (100 at most) | One per approved change: `revisionId` (unique id, e.g. `trend-202612-r01`); `change` (one of the six); `lessonIds` (existing, allowed by 2.1); `summary` (500 characters or fewer, own words, wording per coverage); `platforms` (each represented in the cited evidence); `evidenceIds` (1 to 50, all in `reviewedEvidenceIds`); `coverage` (lowest among cited items). |
| Lesson edits | `refresh-example`: `spec.exampleScenario` (1,200 characters or fewer). `refresh-hook`: no field; the revision `summary` records the framing for the script stage. `retitle-for-search`: `title` (200 or fewer, unique, not locked). `reorder-lessons`: renumber `order` 1 to n, keep modules contiguous and prerequisites earlier. `add-lesson`: all required lesson fields, new `concepts`, `outcomeIds` from existing outcomes, and `runtime.totalMinutes` = sum of `targetMinutes`. `retire-lesson`: remove the lesson, fix prerequisites, `assumes` and `handledIn` pointing at it, keep outcomes covered and concepts taught, update `totalMinutes`. |

---

## 6. Limits and biases of trend data

- **A search sample, not a census.** Results are YouTube's ranking for a query: at most 50 per query here, a page can hold fewer, `totalResults` is only an approximation, and non-default orders with date filters can be incomplete (**VERIFIED**). Repeating a call can return a different list; only the parameters are reproducible, not the list.
- **Brand-neutral queries** (required) under-sample videos titled around product names, probably a large share of AI tutorials (my expectation, unmeasured). The sample describes generic content, not the market.
- **Language and region.** `relevanceLanguage=en` is a soft filter and the region defaults to US: a US-leaning English sample. Other markets are not covered.
- **Duration filter.** `medium` leaves out videos under 4 minutes and over 20 minutes, so short-form trends are invisible by design.
- **Popularity is not quality, accuracy or learning value.** Views accumulate with age, so older videos in a window have a head start; titles chase search and clicks; sponsored videos exist (the plan flags them); likes may be hidden and comments disabled (**to verify**).
- **No audience data.** The public Data API gives no watch time, retention or viewer demographics; it cannot say what business professionals finish or need.
- **Coding is interpretation.** Own-words coding by an agent can drift; hence the critic re-code, the "N items we reviewed" wording and owner approval.
- **No time series.** The 30-day storage rule and the derived-metrics rule (R5) stop us from keeping statistics to chart growth. A trend here means "what was in the sample on the capture date".
- **Instagram and Facebook samples are owner-picked**, so they carry the owner's selection bias and are too few to generalise.
- **Sources drift.** The quota page, the references and the policies can change; the checks in step 0 exist for that reason.

---

## 7. Readiness checklist for the follow-up run

**Inputs (owner)**
- [ ] `[bool]$env:YOUTUBE_API_KEY` prints `True` in a fresh terminal (key restricted to YouTube Data API v3).
- [ ] D1 to D9 confirmed or changed in writing.
- [ ] Optional: `trend-inputs/owner-samples.json` filled per 4.2 to 4.3, and the brief's `trendResearch.platforms` lists `instagram` and `facebook` if samples are supplied.
- [ ] Project quota read in the Cloud console and matches 3.6.
- [ ] A named approver for step 7.

**Commands**
1. Pass script, written in the follow-up run (proposed `scripts/youtube-trend-pass.ts`; `.studio/` is git-ignored, so tools there are not versioned): reads the key from the environment, runs the 79 queries, writes the pass log and working set under `.studio/work/trend/<yyyymmdd>/`, and writes the pass-summary bundle.
2. `npx tsx .studio/tools/validate-contract.ts evidence-bundle courses/applied-ai-for-business/evidence/trend-yt-<yyyymmdd>.json`
3. `npx tsx .studio/tools/validate-contract.ts curriculum courses/applied-ai-for-business/curriculum.json`
4. `npx tsx scripts/check-curriculum.ts courses/applied-ai-for-business/curriculum.json --evidence courses/applied-ai-for-business/evidence` (exit 0 with no error finding; the `trend-pending` warning disappears once `applied`)
5. `npm run check` (typecheck and tests)

**Expected outputs**
- Pass log (parameters, counts, quota used; no key); working set (ignored, purged within 30 days).
- `evidence/trend-yt-<yyyymmdd>.json`: 79 pass-summary items (more with confirmation runs, at most 199 in total), valid under `evidence-bundle.v1`.
- `trend-proposals-<yyyymmdd>.md` for the owner; after approval, an updated `curriculum.json` with `trend.status: "applied"`, `reviewedEvidenceIds` and `revisions`.
- A next-cycle date, and the purge confirmed.

**Rough budget**
- API: 79 search calls and at most 79 `videos.list` units on day 1; scenario D worst case is 199 of each over 3 quota days. No fee is stated on the pages read, but billing terms were not read: **to verify**.
- Calendar: 2 quota days for the first decision; plus 1 quota day 14 to 28 days later if a retitle, reorder or add candidate needs confirmation.
- Effort (my estimate): about 15 minutes of owner time for the key and decisions, plus review of the proposal sheet; one builder run (script, pass, bundle, sheet) and one separate critic run.

**Stop conditions:** a quota error; 3 consecutive unexpected HTTP errors; any sign the key was exposed (stop and rotate); a changed cost, parameter or storage rule; any step that would need scraping, a login or model memory as evidence.

---

## 8. Sources checked (all fetched 2026-11-15; recorded in `evidence/trend-plan-sources.json`)

| Evidence id | Page | Used for |
|---|---|---|
| `ev-youtube-quota-cost-page-2026` | YouTube Data API quota cost table | 3.6 |
| `ev-youtube-search-list-reference-2026` | `search.list` reference (read in three parts) | 3.3 |
| `ev-youtube-videos-list-reference-2026` | `videos.list` reference (first part only) | 3.3 |
| `ev-youtube-video-resource-fields-2026` | `videos` resource fields (via the page's plain-text rendering) | 3.4 |
| `ev-youtube-api-developer-policies-2026` | YouTube API Services Developer Policies (full text, selected sections) | 3.7 |
| `ev-meta-instagram-hashtag-search-2026` | Instagram Hashtag Search overview | 4.5 |
| `ev-meta-content-library-api-2026` | Meta Content Library and API overview | 4.5 |

Repository files read or searched: `curriculum.json`, `course-guidelines.md` (sections 2, 6, 7, 12), `course-details.md` (trend lines), `src/contracts/{common,course-brief,curriculum,evidence,registry}.ts`, `src/curriculum/{analyze,check-cli}.ts`, `.gitignore`, `examples/course-brief.illustrative.json`.

**Still to verify before relying on it:** Google Cloud key creation and restriction steps; how the key is sent; the maximum ids per `videos.list` call; the search-result field path for the video id; `duration` format and when `likeCount` or `commentCount` is absent; quota error names; the project's actual quota; whether own-coding counts are "API Data" and what III.L allows; the API Services Terms of Service, III.G, III.I and brand-feature rules; Instagram Hashtag Search fields, retention and App Review eligibility; Meta Content Library eligibility and cost; Facebook public Page access; licensed feeds; Meta export options; where the real brief file lives; billing terms.
