# Course guidelines: applied AI for business professionals

Draft v0.1, 2026-11-14, awaiting owner approval.

## 1. Purpose and scope

These guidelines let an author or reviewer who has never met the owner write and check a lesson package (`lesson-package.v1`: claims citing evidence ids, script segments with `targetSeconds`, a handout).

- **Scope:** English long-form video lessons of about 6–8 minutes, one topic each, for business professionals with minimal coding; nothing is published without the owner's approval (section 2). Excludes the curriculum, schemas, evidence collection and all media.
- **Precedence:** owner decisions (section 2) > this file > a lesson brief. Rules are mandatory unless marked "default"; cite them by number ("fails 7.5"). Examples show style only, not approved claims.

## 2. Decisions already made

Fixed by the owner; changed only by the owner, in writing. The one item labelled "project plan" is not an owner decision.

- **Niche:** applied AI for business professionals with minimal coding.
- **Language:** English (`en`).
- **Format:** long-form video lessons of about 6–8 minutes (owner-fixed), each on one dedicated topic; the working limit of 360–480 s is our translation of "about 6 to 8 minutes", which the owner can relax (6.1). No multi-topic lessons.
- **Lesson 1:** `order` 1, titled exactly `AI, Machine Learning & Generative AI, in plain language`; it explains what each of the three is, in simple terms.
- **Approval:** nothing is published without the owner's approval.
- **Phasing (project plan, not an owner decision):** a presenter (AI avatar or voice clone), Remotion graphics and rendering are planned for later phases; no media is generated now. Whether and how to clone a likeness or voice is open (12.2).
- **Trend research:** YouTube, Instagram and Facebook research will revise the course design later; fundamentals are protected from trend-driven changes, with no exception until the owner decides 12.12 (7.9). Owner-supplied Instagram or Facebook links are limited samples; only official application programming interfaces (APIs) or permitted feeds may be labelled full coverage.

## 3. Audience

**Primary persona, "Sam":** a mid-career manager leading 5–20 people in operations, sales, finance or human resources. Sam has tried an AI chat tool 1–3 times with mixed results, learns in 15–25-minute slots, and fears leaking data, trusting a wrong answer and wasting time on hype.

**Jobs-to-be-done by role:**
- Sam: decide whether a task suits AI; get a usable first result; check it; explain the choice.
- Marketing or communications specialist: first drafts and summaries in minutes; know what to verify.
- Finance or operations analyst: speed up reporting steps; check every number.
- Small-business owner or consultant: judge whether a tool is worth adopting, without a sales pitch.

**"Minimal coding" means** the learner never writes, reads or runs code, commands or API keys, or installs software, in any lesson, handout or try-it step. Allowed: typing sentences, clicking menus, pasting text or ready-made spreadsheet formulas from the handout. If a technique needs code, teach the no-code route or say a colleague handles it.

**We assume:** upper-intermediate business English; daily email and spreadsheet use; viewing on a laptop or phone, often muted.

**We do not assume:** programming; statistics beyond percentages and averages; AI knowledge beyond having heard the term; a paid AI tool, permission to use AI at work or access to company data; earlier lessons, except one declared prerequisite recapped in ≤ 2 sentences.

## 4. Voice and tone

A calm, practical peer: confident where evidence is strong, open where it is not. Spelling: British English (default).

- **4.1 Person.** "You" for the learner, "we" for shared steps, "I" only to navigate. No invented anecdotes, credentials or results (the planned presenter is an AI avatar or voice clone: a project plan, not an owner decision; see 12.1 and 12.2).
- **4.2 Sentences.** Average ≤ 15 words, none over 25; one idea each; everyday words.
- **4.3 No hype, fear or false ease.** Banned: revolutionary, game-changing, magic, effortless, supercharge, unlock, 10x, guaranteed, simply, just, easy, obviously, "left behind", and mental verbs for AI (thinks, knows, understands, wants). Do: "This can speed up a first draft. You still check it." Don't: "AI will revolutionise your workday."
- **4.4 Jargon.** On first use, define a term in one sentence of ≤ 20 words with no other undefined jargon, and expand any acronym ("a large language model, or LLM"). One name per concept course-wide; ≤ 4 new terms per lesson. Do: "A prompt is what you type into an AI tool." Don't: "Prompts are inputs to the model."
- **4.5 Analogies.** ≤ 1 per lesson, ≤ 30 s: say it is an analogy, map its parts, end with where it stops fitting. No other unexplained figurative language. Do: "Think of phone autocomplete, scaled up. It differs here: …" Don't: "It's basically a digital brain."
- **4.6 Humour.** Optional: ≤ 1 light line, ≤ 10 s. Never about people, groups, countries, mistakes or products; no sarcasm, puns or cultural references; none in beat 7. Delete test: removing it loses no information.

## 5. Pedagogy

- **5.1 Outcome first.** State it within 50 s: "By the end you can [verb]…": one sentence of ≤ 25 words with one observable verb (explain, identify, choose, write, check, compare; never "understand"). It is the package `objective`.
- **5.2 One topic.** One outcome, ≤ 3 key points, ≤ 12 claims. An outcome needing "and" between two verbs is two lessons.
- **5.3 Example before abstraction.** A synthetic business example (≥ 90 s) comes before the idea is named; define needed terms in passing (4.4).
- **5.4 Retrieval and recap.** Two prompts: beat 5 (about 50% of runtime) asks a question of ≤ 15 words, holds 5–8 s of silence, then answers; the recap (beat 9) asks "Can you now [verb]…?"
- **5.5 Load limits.** ≤ 1 main example plus ≤ 1 contrast case; ≤ 1 new term per 30 s on average over the lesson (beat 4 may name up to three key points close together); ≤ 5 numbers per lesson, ≤ 1 per sentence (the spoken date in an "as of Month YYYY" phrase does not count). One example may have several short scenes; the practice cases in the try-it handout are practice, not a further example.
- **5.6 Try it at work.** One step: ≤ 10 minutes including setup, ≤ 5 steps, tools the learner already has, invented or non-confidential content, a "done when" check, a no-AI fallback; doable from the handout alone.
- **5.7 Never:** teach a second topic or "bonus tip"; open with a definition; state a factual sentence without a claim (7.1); promise results; use real personal or confidential data; require paid tools or code; end on a new idea or a fear.

## 6. Lesson template

Ten beats, numbered as in their ids; each inside its range keeps a lesson at 360–480 s (columns sum to 360/420/480).

| Beat `segmentId` | Seconds min–target–max | Must contain |
|---|---|---|
| `s01-hook` | 15–20–25 | One work problem in one sentence; no definition or hype; ends on the lesson's question. |
| `s02-outcome` | 15–20–25 | The 5.1 sentence; one thing not covered; try-it preview. |
| `s03-example` | 90–100–110 | Synthetic scenario step by step: input, output, what to check. |
| `s04-idea` | 60–70–80 | Name and define the idea (≤ 3 key points), tied to the example. |
| `s05-recall` | 15–20–25 | First retrieval prompt (5.4). |
| `s06-limits` | 50–55–60 | One contrast case or common mistake, and how to spot it. |
| `s07-responsible` | 20–25–30 | The section 10 minimum. |
| `s08-tryit` | 45–50–55 | The 5.6 task in brief; steps are in the handout. |
| `s09-recap` | 35–40–45 | Outcome plus ≤ 3 key points, nothing new; second retrieval prompt. |
| `s10-close` | 15–20–25 | Next lesson; any presenter disclosure the owner approves (12.1). |

- **6.1 Package mapping.** `title`: one topic. `targetRuntimeSeconds` equals the sum of segment `targetSeconds`, 360–480 (our translation of the owner's "about 6 to 8 minutes", not an owner-fixed limit; checked by gate G4, not the schema). Each beat is split into segments named `s<NN>-<slug>` (`-a`, `-b` if split). A segment is one sentence-sized unit (about 3–15 s, never more than 45 s). A segment that makes a factual claim carries exactly one claim id in `claimIds`, and that claim may cite several evidence ids in `research.claims`; a segment that makes no factual claim carries none; a sentence that makes two claims is split into two segments. So sentence-level traceability fits `lesson-package.v1` as written: the map from sentence to claim is the segment's `narration` plus its single claim id. A handout line that repeats a claim ends with its claim id in brackets (for example `[c-12]`), and G3 checks that every bracketed id exists in `research.claims`. If this proves too limiting, loop 3 may propose `lesson-package.v2` with evidence. `supportingMaterials` holds one `summary` (the handout) and one `glossary` (pronunciations); each `artifactId` is the SHA-256 of the stored file in the studio's content-addressed artifact store and is never invented by the author. The outcome mapping is the first line of `research.summary`: `Outcome: <outcomeId>; topic: <topicId>; trend inputs: none` (7.9 fills in trend inputs), and G2 checks it against `curriculum.json`.
- **6.1a Example (abridged and schema-valid; a real package has about 40 to 60 segments summing to 360–480 s, so this fragment would fail G4; the all-zero `artifactId` is a placeholder).**

```json
{
  "schemaVersion": "lesson-package.v1",
  "lessonId": "ai-ml-genai-in-plain-language",
  "briefId": "applied-ai-business-pilot",
  "order": 1,
  "title": "AI, Machine Learning & Generative AI, in plain language",
  "objective": "Explain in plain language what AI, machine learning and generative AI each mean, and sort everyday cases into the right labels.",
  "targetRuntimeSeconds": 420,
  "research": {
    "summary": "Outcome: o1-explain-ai; topic: ai-ml-genai-differences; trend inputs: none",
    "evidenceIds": ["ev-oecd-ai-system-definition-2024"],
    "claims": [
      {
        "claimId": "c-01",
        "text": "[as of 2026-11-14; check by 2028-11-13] The OECD defines an AI system as a machine-based system that infers from its input how to generate outputs such as predictions, content, recommendations or decisions.",
        "evidenceIds": ["ev-oecd-ai-system-definition-2024"],
        "confidence": "high"
      }
    ]
  },
  "script": {
    "segments": [
      {
        "segmentId": "s03-a",
        "narration": "The OECD describes an AI system as software that works out, from what it is given, how to produce predictions, content, recommendations or decisions.",
        "visualIntent": "Show: three nested rings | Job: show | Spoken: the widest ring is AI",
        "targetSeconds": 9,
        "claimIds": ["c-01"]
      },
      { "segmentId": "s03-b", "narration": "So when your manager asks what counts as AI, start with that widest ring.", "targetSeconds": 6 }
    ]
  },
  "supportingMaterials": [
    { "materialId": "m-summary", "kind": "summary", "title": "Lesson 1 handout", "artifactId": "0000000000000000000000000000000000000000000000000000000000000000" }
  ]
}
```

- **6.2 Pace.** 132–150 words per minute (2.2–2.5 per spoken second), planned at 140 (2.33 per second). A segment of T seconds with H seconds of silence carries 2.2–2.5 × (T − H) words; a 7-minute lesson (420 s) carries about 980 words at the planned pace before silences (924–1,050 across the allowed range), and each second of silence removes about 2.3 words. Narration is spoken words only.
- **6.3 On-screen text** (`onScreenText`): ≤ 12 words and ≤ 3 lines per segment, shown ≥ 4 s; labels, terms, steps or numbers with units, not pasted narration.
- **6.4 Visual intent** (`visualIntent`, required): "Show: … | Job: … | Spoken: …", ≤ 300 characters; Job is show, compare, sequence, highlight or label. One idea per segment; nothing decoration-only; every essential visual fact is also spoken; name no rendering tools or styles; show no real people, logos or screenshots; write silent holds here ("hold 6 s").
- **6.5 Handout.** One page, ≤ 300 words, ≥ 12 pt: outcome; ≤ 3 key points; ≤ 4 terms defined; try-it steps and done-when; one responsible-use line; ≤ 5 sources with retrieval dates. It restates only claims already in the script.

## 7. Claims-and-evidence policy

- **7.1 No evidence, no claim.** A factual statement is anything a learner could rely on as true: capabilities, limits, how things work, numbers, dates, prices, laws, comparisons, "most/many/often", definitions. Each one, spoken, shown or handed out, maps to a `research.claims` entry citing ≥ 1 `evidenceId` from an evidence bundle whose item records `capturedAt` (the retrieval date). Instructions and a clearly labelled invented example ("Sample data", 9.1) need no evidence id, but every sentence that asserts something about the real world, inside or around the example, is a factual statement and needs one. Traceability: each factual segment in a script carries exactly one `claimId` (6.1), and each handout line that repeats a claim cites the same `claimId`.
- **7.2 No model memory.** Memory may choose what to look up, never what is true. Open each source; paraphrase it (quotes ≤ 20 words).
- **7.3 Sources, ranked.** A: standards bodies, regulators, official statistics, peer-reviewed research. B: textbooks, university or institute reports, professional-body research. C: vendor documentation, pricing, release notes, benchmarks, case studies. D: public posts, videos, forums (what people say, never proof). E: owner references (topic steers; capture the underlying A–C source as its own item). Higher rank wins; report conflicts. Never: unnamed "studies", unchecked AI summaries, unopenable sources.
- **7.4 Vendor claims.** Word as "[Vendor] says, in its documentation (retrieved Month YYYY), …". Never state vendor performance, accuracy, security or savings as fact; confidence is at most `medium` unless an independent A or B source agrees.
- **7.5 Time-sensitive claims** (features, prices, limits, laws, statistics, "latest", "now"): narrate "as of Month YYYY"; begin the claim `text` with `[as of <date>; check by <date>]` (the schema has no date fields). Compute both dates for each claim; never copy a fixed date. As-of is the date part of the cited item's `capturedAt`, as written (in its own time-zone offset); check-by = that date + N days (the earliest result if the claim cites several items), where N is 90 days for products, prices, limits; 180 regulations, market data; 365 research findings; 730 stable definitions. Example: `capturedAt` 2026-11-14 and N = 90 give `[as of 2026-11-14; check by 2027-02-12]`. A claim past its date at review fails.
- **7.6 Numbers.** Each carries unit, year, source and base (percent of what; sample size; self-reported or measured).
- **7.7 Confidence and wording.** `high` (an A source, or B plus independent confirmation): plain verb plus source ("X (2025) reports…"). `medium` (one B or C source): "evidence suggests", "typically". `low` (D or E only): "one early report says; treat as uncertain", never in the hook, outcome, recap or handout key points. No evidence: "We found no reliable evidence on…". Banned: "studies show", always, never, proven.
- **7.8 Never claim** return on investment, time saved, productivity or career results for the learner; that a tool is accurate, safe, private or compliant in general; a "best" tool; job or market predictions as fact. Never give legal, compliance, medical or financial advice; name a rule only with its regulator citation and date, plus "check with your legal or compliance team".
- **7.9 Trend changes.** A trend is a reason to look at a topic, never a source for a fact. Log each trend input in `research.summary` ("Trend inputs: evidence ids, coverage, change made"). `full` coverage needs an official API or permitted feed; owner-provided Instagram or Facebook links or exports and public-web observations are `limited-sample`: say "N items we reviewed", never "trending" or "most". Claims of how common or popular something is need `full` evidence. A lesson is adaptive only if its `curriculum.json` entry has `lesson.trendPolicy` set to `adaptive`; every other lesson is fundamental. Attributes the owner fixed are listed in `lesson.ownerLocked`.
  - *May change (adaptive lessons; for fundamental lessons only the exception below):* examples, hooks (first ≤ 25 s), search-friendly titles (keyword added, same topic), order or addition of adaptive lessons (prerequisites kept).
  - *Never changes:* outcomes, accuracy or capability claims, fundamental lessons (content, claims, outcomes, order versus prerequisites; the only exception is the example or hook refresh under *Fundamental lessons* below, which is off until the owner decides 12.12), review gates, this policy, the attributes listed in `lesson.ownerLocked` (for Lesson 1, its title and position).
  - *Baseline comparison:* before any trend revision is applied, save the approved `curriculum.json` as the baseline; afterwards `npx tsx scripts/check-curriculum.ts --baseline <approved-baseline.json>` must report no errors.
  - *Fundamental lessons (stricter default):* no trend-driven change of any kind, including example or hook refreshes, until the owner decides 12.12 (D7 in `trend-plan.md`). Even after D7 allows refreshes, none is allowed for a lesson until its first approved lesson package exists; each refresh is then diffed against that package (its script segments, claims, evidence ids and outcome mapping), must show claims and evidence ids unchanged and only the example or the first 25 seconds changed, and needs the owner's written approval. The baseline comparison above covers curriculum-level fields only (titles, order, outcomes, concepts, prerequisites, `trendPolicy`, `ownerLocked`); it cannot show that scripts, claims or evidence ids are unchanged.

## 8. Accessibility and inclusion

Target for every deliverable: Web Content Accessibility Guidelines (WCAG) 2.2 level AA.

- **8.1 Captions.** 100% of narration, synchronised, ≤ 2 lines of ≤ 42 characters. The `transcript` (`en`) uses script segment ids and is offered as plain text.
- **8.2 Reading level.** Narration and handouts: Flesch–Kincaid grade ≤ 8.
- **8.3 Visual design.** Text contrast ≥ 4.5:1; large text and graphics ≥ 3:1. No flashing, strobing, shaking or spinning; motion is never essential. Colour is never the only cue: add a label, shape or pattern.
- **8.4 Narration describes visuals.** Anything essential that is only visual is also spoken in the same segment; never a bare "as you can see".
- **8.5 Handouts.** WCAG 2.2 AA: tagged headings, reading order, document language, alt text, table headers, meaningful link text; automated checker clean plus a screen-reader spot check.
- **8.6 Pace and pronunciation.** Pace per 6.2; ≥ 0.5 s of silence between beats (consecutive segments inside a beat flow without added silence). The `glossary` lists each acronym or term with its spoken form; write units as words in narration ("percent").
- **8.7 Inclusion.** Culture-neutral examples (invoices, rosters, meeting notes; no sport, holidays, slang or local law); varied names, no stereotyped roles; dates as "14 November 2026"; amounts with currency codes (USD, EUR, INR); metric units; no idioms ("move the needle") or ableist or violent metaphors ("blind spot").

## 9. Examples and data policy

- **9.1 Synthetic data only.** Examples use invented people, companies, customers, documents and numbers, marked "Sample data" while visible. No real personal, customer, employer or confidential data, even anonymised, and no owner work files.
- **9.2 Tool-neutral by default.** Describe capabilities ("an AI chat assistant") and generic controls ("the text box"); no brand names in titles, hooks or outcomes.
- **9.3 Showing a product.** Only if the owner approved the vendor (12.8) and the outcome cannot be taught without it. Label it "Example: [product], as of [Month YYYY]" while visible, and date feature or price claims (7.5). No sponsorship or affiliate links.
- **9.4 No disparagement.** Never criticise a person, company, product, role, group or country. State limits as properties of a type of tool, with evidence. Mistakes shown are invented, never named real incidents.

## 10. Responsible-use stance

- **10.1 Accountable.** The human stays responsible for anything sent, decided or published with AI help.
- **10.2 Verify.** Check facts, numbers, names and quotes against a trusted source before use; check harder as stakes rise.
- **10.3 Privacy.** No personal, customer or confidential data in a tool the organisation has not approved for it; if unsure, ask the policy owner.
- **10.4 Bias.** When outputs affect people, a person decides and checks for unfair patterns.
- **10.5 Intellectual property.** Rights in inputs and outputs depend on tool terms and organisation policy; check them.

**Minimum per lesson (beat 7):** (a) accountability (10.1); (b) one verification action: what to check, against what, for this lesson's output (10.2); (c) one data sentence (10.3); (d) 10.4 if the lesson touches decisions about people, 10.5 if it creates content for outside use. Factual statements inside these are claims (7.1).

## 11. Review gates

A reviewer other than the author runs every gate, records pass or fail per rule number, and re-runs all gates after any edit. Passing only makes a lesson eligible for owner review.

- **G1 Topic purity:** `title` names one topic (Lesson 1: the locked title, whose one topic is the three terms and how they relate); `objective` has one verb; 5.2 and 5.5 hold; every beat 3–6 segment serves the outcome.
- **G2 Outcome mapping:** `objective` uses an allowed verb and is stated by 50 s; `research.summary` begins with the outcome-mapping line (6.1); each beat 3–6 segment names the outcome clause it serves; recall question, try-it step, recap and handout test or restate it.
- **G3 Claim–evidence:** package validates against `lesson-package.v1`; every factual segment carries exactly one `claimId` (6.1); each source was opened and supports the wording; each evidence item has `capturedAt`; 7.4–7.9 hold (after any trend revision, the baseline comparison in 7.9 reports no errors, and a fundamental lesson is unchanged unless 12.12 allows it and its approved package exists); no claim is past check-by.
- **G4 Runtime:** segments sum to `targetRuntimeSeconds`, 360–480; each beat within its range; 2.2–2.5 words per spoken second; once audio exists, measured length 360–480 s.
- **G5 Accessibility:** section 8 and 6.3 pass; handout checker clean; captions and transcript exist once audio does.
- **G6 Style, data, responsible use:** banned-word scan has 0 hits; 4.2–4.6 met; section 9 holds; beat 7 has the section 10 minimum.

## 12. Open decisions only the owner can settle

| Decision | Why it matters | Options | Recommended default |
|---|---|---|---|
| 12.1 Presenter disclosure: wording, placement | Trust; platform, legal rules | Label + spoken; label only; description only | Label in first 10 s and descriptions; spoken once in beat 10 ("AI version of [name], used with consent") |
| 12.2 Cloning likeness or voice: whether, how | Consent, rights, misuse | Owner's own; licensed stock; voice-over | Owner's own, after written consent (scope, term, revocation) and provider-verified identity |
| 12.3 Lesson count, total runtime | Scope, cost, review load | Pilot 3; 12–16; 30+ | Pilot 3 (about 21 min), then 12–16 (84–112 min) |
| 12.4 Course title, branding | Findability; title claims | Descriptive; personal brand | Descriptive working title; branding before rendering |
| 12.5 Distribution, pricing | Platform rules; earnings claims | Free; paid; private | Private review until decided |
| 12.6 Assessments, certificates | Credibility; implied accreditation | None; self-check; certificate | Self-check only |
| 12.7 Localisation | Per-market fact checks; voice consent | English only; captions; dubbing | English only (British spelling); translation-ready scripts (8.7) |
| 12.8 Vendors or tools that may be shown | Neutrality; endorsement risk | None; allow-list; per lesson | None until a written allow-list (≤ 3 per category); no sponsorship |
| 12.9 Trend-research data access | Full coverage needs APIs or feeds | Official APIs; permitted feeds; owner links | Owner links (limited samples); seek official access before any "full" label |
| 12.10 Who signs off facts | G3 needs an accountable human | Owner; expert; external | One named non-author; the owner for the first 3 lessons |
| 12.11 Retention of owner-provided samples | Third-party content; privacy | Link plus summary; copies for N days; delete | Link, own-words summary, metrics; delete copies after 90 days or on request |
| 12.12 Trend-driven refresh of examples and hooks in fundamental lessons (D7 in `trend-plan.md`) | Protects the conceptual spine but may leave hooks stale | Never; per lesson with written approval once its lesson package is approved; always | Never until the owner decides |
