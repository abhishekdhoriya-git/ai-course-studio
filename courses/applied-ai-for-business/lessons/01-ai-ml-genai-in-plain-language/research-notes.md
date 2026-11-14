# Research notes: Lesson 1, round 3

## Round 3 changes (independent review)
A reviewer who was not the author read the package against the guidelines and the evidence records. The lead applied the six fixes it specified, in the script and in the three supporting files (rounds 1 and 2 were written by writers; this round is the lead's, to save spend). The script was re-judged blind afterwards.
- Attribution (7.5, 7.7). c-02 (the Commission's non-binding line) and c-05 (generative AI as a kind of machine learning rests on Google alone) no longer appear as bare facts. `s09-recap-f` now reads "on the Commission's line, as of November twenty twenty-six, ...". `s09-recap-d` says "typically a kind of machine learning". The handout, glossary and worked example carry the same wording, and the worked example opens with one line saying its labels follow the Commission's line and that sources differ (c-06).
- Qualifiers (c-02). `s06-limits-e` now names the Commission's guidelines on the European Union's AI Act and says "fixed rules written by people", so it cannot be read as excluding the tax tool, whose rules experts wrote but which works out an answer for a new case (c-03).
- `s06-limits-h` ("Generative AI has a limit of its own.") is cut: it asserted a limit with no claim. `s06-limits-i` carries c-07 alone.
- `s01-hook-a` expands AI on first use ("artificial intelligence, or AI"); `s04-idea-a` no longer repeats the expansion.
- Handout sources (6.5): five records now (OECD Recommendation, OECD memorandum, Commission guidelines, NIST AI 600-1, Google "What is machine learning?"), which together support all seven claims, each with its retrieval date.
- Terms per 30 seconds (5.5). The reviewer rated this blocking: AI, machine learning, model and generative AI are defined between about 149 and 195 seconds. The guidelines conflict with themselves here (beat 4 may hold three key points in 60 to 80 seconds, which is about one term per 25 seconds). The lead clarified 5.5 to "on average over the lesson" and left the script's order alone (guidelines 5.3 wants the idea after the example). This needs the owner's ruling.
- Glossary: the machine learning entry now says it is a technique within AI, and the fixed-rules entry says "outside AI" instead of pointing at rings that the glossary does not show.

# Research notes: Lesson 1, round 2 (history)

Lesson `ai-ml-genai-in-plain-language`. Seven claims (limit 12), nine evidence records, every record read in `evidence-index.md`. No live page was fetched and no evidence was added: each claim stays inside the record's own "What it supports" text. Capture dates are those in the evidence bundles (OECD definition, EU Article 3, NIST AI RMF, NIST AI 600-1, both Google pages and the Ji survey: 2026-11-14; Commission guidelines and OECD memorandum: 2026-11-15). As-of is the earliest capture date among a claim's records; the check recomputes it.

## Round 2 changes
Scope: the boundary between fixed-rule software and AI, and the opening. No evidence was fetched or added; the claim count is still seven.
- `s01-hook-c` now ends the hook on the lesson's question ("what does the word AI really cover, and what does it leave out?"). `s02-outcome-a`, also the `objective`, now promises the three terms and how they fit together: one verb (explain), 20 words, said by 27 seconds. It no longer promises "where fixed rules sit", and the hook's question and the outcome no longer share wording.
- `s06-limits-b` to `s06-limits-g` are rewritten around one test. The approval rule only runs the same fixed check on every invoice; the tax tool works out an answer for a new case by combining facts and rules that experts wrote. Then, as a short question and answer, the one caveat and the lesson's choice (c-06), then the Commission's dated line (c-02), then the ruling on the approval rule. The vendor tip now asks what the tool learns from, or whether it only follows fixed rules.
- `s09-recap-e` to `s09-recap-g` restate that rule with no hedge: tools that work out answers from expert rules and facts are AI without being machine learning, and software that only follows fixed rules sits outside every ring. The recap question mirrors the outcome.
- Claims: c-06 is reworded, not removed (see its entry). c-02 moves from `s06-limits-d` to `s06-limits-e`. c-07 stays on `s06-limits-i`. The OECD "inclusive" sentence is no longer spoken. `research.evidenceIds` is unchanged: both records c-06 cites are also cited by other claims.
- `s03`, `s04`, `s05`, `s07` and `s08` are untouched. `s04` still ends on the question that `s06` now answers.

## Claims

### c-01: AI system definition (high; as of 2026-11-14; check by 2028-11-13, stable definition)
- Evidence: `ev-oecd-ai-system-definition-2024`, `ev-nist-ai-rmf-1-0-2023`.
- Basis: the OECD Recommendation defines an AI system as a machine-based system that infers from its input how to generate outputs (predictions, content, recommendations, decisions). NIST's framework words the same idea as outputs such as predictions, recommendations or decisions, so the claim says "similar terms", not "the same".
- Carried by: `s04-idea-b`, `s04-idea-c`, `s09-recap-a`. Narrated as "defines", naming the OECD once with its full name, then the acronym.
- Verified: read both records in full; the narration drops autonomy, objectives and environments, which keeps it inside the record.

### c-02: rules-only systems sit outside AI (high; as of 2026-11-14; check by 2027-05-13, rests on EU material)
- Evidence: `ev-ec-ai-system-definition-guidelines-2025`, `ev-ec-ai-act-art3-ai-system-2026`.
- Basis: the Commission's non-binding guidelines on Article 3(1) call the capability to infer the key condition and say that systems based only on rules defined by people to execute operations automatically fall outside the definition. Article 3 supplies the definition being interpreted.
- Carried by: `s06-limits-e`, `s09-recap-f`. `s06-limits-e` says "As of November twenty twenty-six" because the claim rests on EU guidance (7.5) and names the Commission's guidelines; the sentence before it has already said that the lesson uses the Commission's line. `s09-recap-f` restates the line with its attribution and date (round 3: the independent review required both, 7.5 and 7.7).
- Verified: the record states the line and adds that the Commission wants no mechanical application and a case-by-case assessment. Narrated as the Commission's line, never as a universal fact.

### c-03: machine learning is one technique within AI; expert-rule tools count (high; as of 2026-11-15; check by 2027-05-14, rests on the Commission's guidelines)
- Evidence: `ev-oecd-ai-system-explanatory-memorandum-2024`, `ev-ec-ai-system-definition-guidelines-2025`.
- Basis: the memorandum says AI typically covers techniques such as machine learning and knowledge-based approaches; the guidelines list machine learning approaches and logic- and knowledge-based approaches (early expert systems) as the techniques that enable inference. "Rules and facts" is my plain gloss for knowledge that experts encode.
- Carried by: `s04-idea-e`, `s04-idea-k`, `s05-recall-b`, `s09-recap-b`, `s09-recap-e`.
- Verified: both records; the narration says "lists" for the OECD and never says AI "must" contain either technique. The 180-day window is there because the claim cites the guidelines; it is narrated without "as of" because it describes a taxonomy the OECD memorandum shares, not a legal rule (the legal line is c-02).

### c-04: machine learning and "model" (medium; as of 2026-11-14; check by 2028-11-13, stable definition)
- Evidence: `ev-google-what-is-machine-learning-2026`, `ev-google-supervised-learning-training-inference-2025`, `ev-oecd-ai-system-explanatory-memorandum-2024`.
- Basis: Google's course defines machine learning as training software, called a model, on data; the memorandum says machine learning usually builds models from training data rather than explicit human instructions.
- Carried by: `s04-idea-f`, `s04-idea-g`, `s09-recap-c`. Kept `medium` on purpose: the plain definition leans on vendor teaching material and the memorandum itself says "usually". Narrated with "typically".
- Verified: both Google records and the memorandum summary. The script avoids the words "training" and "trained" to stay within four new terms.

### c-05: generative AI (medium; as of 2026-11-14; check by 2028-11-13)
- Evidence: `ev-nist-ai-600-1-genai-profile-2024`, `ev-google-what-is-machine-learning-2026`.
- Basis: NIST describes generative AI as models that imitate the structure and characteristics of their input data to produce new synthetic content. Google groups generative AI among machine learning system types. Only Google says it is a kind of machine learning, so the claim is medium and narrated with "typically".
- Carried by: `s04-idea-i`, `s09-recap-d`.
- Verified: both records. The script names only text and drafts; image, audio and video generators are out of scope.

### c-06: official texts do not draw the edge of AI in exactly the same place (high; as of 2026-11-15; check by 2027-05-14, rests on the Commission's guidelines)
- Evidence: `ev-ec-ai-system-definition-guidelines-2025`, `ev-oecd-ai-system-explanatory-memorandum-2024`.
- Basis: the Commission's guidelines call the capability to infer the key condition, exclude systems based only on rules defined by people, and say each system needs its own assessment. The OECD memorandum calls its definition inclusive, covering simple to complex systems, and says extra criteria may be needed to narrow it for a given use. The claim states these two descriptions and the plain conclusion that the two texts do not draw the edge of AI in exactly the same place. It does not say which is right.
- Carried by: `s06-limits-d`, narrated as "Where exactly does AI end? Official sources differ, so this lesson uses the European Commission's line." The first sentence is a question; the second carries the claim and the lesson's choice. Round 2 reworded the claim: it used to say only that the OECD calls its definition inclusive, and the round 1 `s06-limits-f` voiced that as an OECD sentence after the ruling. The OECD wording is no longer spoken; the claim now grounds the one spoken statement that the line is not settled everywhere.
- Verified: both records (the memorandum's description of the definition as inclusive and the guidelines' limits note). The index's remark that rule-driven systems "can fall inside" the OECD definition is the index author's reading and is not used.

### c-07: confident but false output exists (high; as of 2026-11-14; check by 2027-11-14, research finding)
- Evidence: `ev-nist-ai-600-1-genai-profile-2024`, `ev-arxiv-ji-hallucination-nlg-survey-2022`.
- Basis: NIST defines confabulation as confident but false output; the Ji survey reports fluent text that is nonsensical or unfaithful to its source. Foreshadow only: no cause is given (lesson 5).
- Carried by: `s06-limits-i`, narrated as "United States guidance describes how generative AI can give output that is confident but false", which avoids naming NIST and expanding it.
- Verified: both records; the survey record covers the abstract page and the opening of v7, not the whole survey.

## Source conflict
The OECD explanatory memorandum is inclusive: it covers simple to complex systems, and says extra criteria may be needed to narrow it. The Commission's guidelines are narrower: systems that only follow rules defined by people to execute operations automatically fall outside AI, while logic- and knowledge-based systems that infer are inside. The two serve different purposes (an explanatory policy paper and guidance on a legal definition), so neither is wrong.

What the spoken script does, and why (round 2): it gives the learner one plain test and one line. The test comes from the lesson's own example: the approval rule only runs the same fixed check on every invoice, while the tax tool works out an answer for a new case by combining facts and rules that experts wrote. The line is the Commission's. `s06-limits-d` asks where exactly AI ends, says once that official sources differ, and says the lesson uses the Commission's line (c-06). `s06-limits-e` states that line with its date (c-02), and `s06-limits-f` applies it to the approval rule. The caveat sits before the ruling and is tied to the lesson's choice, so it cannot reopen the ruling. The OECD's inclusive wording is no longer spoken: in round 1 it came after the ruling and set a second definition beside the first, and blind readers ended up holding both plus an exception. The OECD is still named once, in `s04`, as the source of the definition of AI, where it conflicts with nothing. The recap restates the one rule without any hedge. The made-up tax tool is placed inside AI by the knowledge-based route (c-03). The Commission itself says each system needs its own assessment, so the script never calls the line mechanical; the c-06 sentence is where that is said.

## Segments without a claim
Every segment below asserts nothing about the real world: it is a hypothetical, a question, an instruction, a signpost, a course stance, or a property of an invented tool. Classification sentences about invented tools only apply a claim already carried in an earlier segment.

| Segment | Class | Why it asserts nothing about the real world |
| --- | --- | --- |
| s01-hook-a | invented-example | A hypothetical for the listener, not a report. |
| s01-hook-b | question | Asks; asserts nothing. |
| s01-hook-c | question | Asks what the word AI covers and leaves out; asserts nothing. |
| s02-outcome-a | navigation | The outcome promise (5.1), also the `objective`. |
| s02-outcome-b | navigation | Course scope and order. |
| s02-outcome-c | navigation | Try-it preview. |
| s03-example-a | invented-example | Says the example is invented and introduces an invented person and company. |
| s03-example-b | invented-example | Invented rule and threshold in an invented system. |
| s03-example-c | invented-example | Invented email app and event. |
| s03-example-d | invented-example | How the invented filter was built; Priya's check. |
| s03-example-e | invented-example | Invented tool and its invented rule library. |
| s03-example-f | invented-example | Invented supplier and invented rule; not tax advice. |
| s03-example-g | invented-example | Two more invented rules. |
| s03-example-h | invented-example | The invented chain's result. |
| s03-example-i | invented-example | A property of the invented tool and Priya's check. |
| s03-example-j | invented-example | Invented assistant request and output. |
| s03-example-k | invented-example | Priya's check and the manager's question. |
| s04-idea-a | navigation | Introduces the rings; no world fact. |
| s04-idea-d | invented-example | What each invented tool outputs. |
| s04-idea-h | invented-example | Places the invented filter, applying c-04. |
| s04-idea-j | invented-example | Places the invented assistant, applying c-05. |
| s04-idea-l | invented-example | Places the invented tax tool, applying c-03. |
| s04-idea-m | question | Opens the contrast in s06. |
| s05-recall-a | question | Recall prompt of eleven words after a pause cue. |
| s06-limits-a | question | Poses the contrast. |
| s06-limits-b | invented-example | A property of the invented rule. |
| s06-limits-c | invented-example | A property of the invented tool. |
| s06-limits-f | invented-example | Places the invented rule, applying c-02 (carried by `s06-limits-e`). |
| s06-limits-g | instruction | Tells the learner what to ask; makes no claim about vendors. |
| ~~s06-limits-h~~ | removed | Cut in round 3: it asserted a limit with no claim. |
| s07-responsible-a | stance | Accountability (10.1). |
| s07-responsible-b | instruction | Verification action: what to check and against what (10.2). |
| s07-responsible-c | instruction | The data sentence (10.3). |
| s08-tryit-a | navigation | Introduces the handout exercise. |
| s08-tryit-b | instruction | The labelling step. |
| s08-tryit-c | instruction | The three questions to ask of each case. |
| s08-tryit-d | instruction | The handout cases are invented; time limit. |
| s08-tryit-e | instruction | Done-when check. |
| s08-tryit-f | instruction | Answer key. |
| s08-tryit-g | instruction | No-AI fallback. |
| s09-recap-g | question | Second retrieval prompt (5.4). |
| s10-close-a | navigation | Parting reminder. |
| s10-close-b | navigation | Points back to the exercise. |
| s10-close-c | navigation | Next lesson. |
| s10-close-d | navigation | Sign-off. |

## Design decisions
- One main example (the Monday, four short scenes: First, Next, Then, Finally) plus one contrast (the approval rule against the tax-check tool, s06). No ordinals: they would read as numbers.
- The expert-rule tool's inference is shown as a chain of three invented rules reaching code B for a new supplier, with no code or syntax. Rules are flagged as invented in the first segment so nobody takes them for tax advice.
- The terms are AI, machine learning, generative AI and model. "Trained" and "training" are avoided and "fixed rules" replaces "ordinary software" to hold four terms. The four terms still fall inside s04, about 19 seconds apart, so a strict reading of 5.5 ("one new term per 30 s") is only met on average.
- The recall question asks why the tax-check tool is AI but not machine learning, the idea most likely to be misread. The five-case practice stays in s08 and the handout.
- Source names are spoken sparingly: the OECD (full name once, then the acronym), the European Commission, and "United States guidance" in place of NIST (an acronym would need an expansion). Medium claims use "typically"; high claims use a plain verb plus the source.
- Spoken numbers: four, ten thousand US dollars, five, ten minutes, plus one spoken date ("November twenty twenty-six"), now said once, in `s06-limits-e`, because the Commission claim is time-sensitive. Round 2 avoids "three" ("how they fit together", "every ring"), so no number was added.
- No analogy: the rings are a diagram, and a learning analogy risks "AI learns like a person". No humour line.
- Beat 7 carries accountability, one verification action (names, amounts and dates against the invoice), and the data sentence. 10.4 and 10.5 are left out because the learner's only task is a labelling exercise: no decision about people and no content for outside use. The invented email is an illustration only.
- Holds: 6 seconds after the s05 question and 3 seconds after the recap question.
- The `objective` is the spoken outcome sentence in `s02-outcome-a`, said by 27 seconds, well inside the 50 second limit.
- Round 2, one rule: the lesson uses the same two verbs throughout. AI "works out" its outputs (definition, tax tool, recap); fixed rules "only follow" or "only run" a check (approval rule, Commission sentence, vendor tip, recap). "Fixed rules" stays the label because `s08` and the handout use it; the recap adds "software", so the label also covers the brief's "ordinary software".
- Round 2, order in `s06`: question, the two-sentence contrast, the caveat with the lesson's choice, the dated line, the ruling, the vendor tip, the foreshadow. The contrast reuses what `s03` already showed ("the same way", "nobody entered this supplier in advance"), so nothing new has to be held in mind.

## Defects found
Entries or guidelines I did not edit, with the smallest fix.
1. Guidelines 7.5 and 5.5: speaking "as of November 2026" needs a spoken year, which reads as a number, and the lesson already has four numbers. Fix: say in 5.5 that as-of dates do not count towards the cap of five.
2. Guidelines 7.5 define as-of as the date part of `capturedAt` without a time zone. The two records captured at `2026-11-15T01:05+05:30` fall on 14 November in UTC. Fix: add "as written, in its own offset".
3. Resolved since round 1: the check now only warns on thinks, knows, understands and wants, for a person to review, which matches 4.3 ("for AI"). No change is needed; the script uses none of them.
4. `spec.learnerQuestion` carries three verbs (say, nest, sort), against 5.2 and G1 (one verb). Fix: "Can you explain what AI, machine learning and generative AI each mean and how they fit together?", keeping sorting in `practice`.
5. 5.5 allows one main example plus one contrast, while the entry describes four tools in one Monday. Fix: state that the Monday is one example with four short scenes and the contrast is rule against tax tool.
6. `evidenceNeeds` item 6 expects generative AI inside machine learning, but the only support is vendor material, so that claim cannot be high. Fix: add a non-vendor source, or accept medium.
7. Beat 5.5 limit of one new term per 30 seconds conflicts with 5.3 (example before the idea) when all four terms are named in one 60 to 80 second beat. Fix: apply the limit lesson-wide.
8. The entry's example scenario and practice call the rule-following case "ordinary software", while the script and the s08 labels say "fixed rules" so as not to add a term. Fix: use one label in the entry and in the handout key (either "fixed rules" or "ordinary software").

## Needs the owner or lead
- Presenter disclosure (12.1) and likeness or voice consent (12.2) are undecided, so none is in s10. s10 has about 7 seconds of headroom (about 17 words) for a spoken line.
- A non-vendor source placing generative AI inside machine learning would lift c-05 to high. Optional; nothing is blocked.
- The handout, glossary and worked example are out of scope for this round. The handout carries the five-case practice and key (s08 refers to both).
- Confirm that "United States guidance" is acceptable in place of naming NIST.
- Confirm that the spoken as-of date is wanted twice, in `s06-limits-e` and again in `s09-recap-f`. Round 3 added it to the recap because the independent review read 7.5 as requiring it each time the claim is spoken. A blind critic then named the recap's "on the Commission's line, as of November twenty twenty-six" as the weakest spot of the closing, so this is a clarity cost the owner may prefer to trade back.
- c-06 was reworded rather than removed, because the new spoken statement that official sources differ on where AI ends is about the real world and needs a claim. If the lead prefers no such statement, remove c-06 and cut `s06-limits-d` to "This lesson uses the European Commission's line."
