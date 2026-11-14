# Lesson packages

One directory per lesson under `lessons/`. `01-ai-ml-genai-in-plain-language/` is Lesson 1 (a `lesson-package.v1` document plus the files around it). Nothing here is published; the owner approves outputs.

## Files in a lesson directory

| File | What it is | Edited by hand? |
| --- | --- | --- |
| `lesson-package.json` | `lesson-package.v1`: research (claims with evidence ids), script segments (one claim id per factual segment), transcript, supporting-material hashes | narration, claims and ids yes; `targetSeconds`, `targetRuntimeSeconds`, `transcript` and `supportingMaterials` are derived |
| `segment-classes.json` | Sidecar: what each segment is (`claim`, `invented-example`, `instruction`, `question`, `navigation`, `stance`) and the silent holds that add time but no words | yes |
| `script.md` | The spoken words only, one paragraph per beat | no, generated |
| `transcript.md` | The same words with segment ids and planned times, to be reconciled to the real audio later | no, generated |
| `summary.md`, `glossary.md`, `worked-example.md` | The one-page handout, the glossary with spoken forms, and the worked example; their SHA-256 hashes are the `artifactId`s in the package | yes |
| `research-notes.md` | Claim-by-claim basis, the source conflict, segments without a claim, design decisions, defects found | yes |
| `delivery-notes.md`, `pronunciation-notes.md` | For the presenter and the voice; never spoken | yes |

## Commands (from the repository root)

```powershell
npx tsx scripts/build-lesson.ts [lessonDir]                      # derive timings (145 words a minute), transcript, script.md, transcript.md, material hashes
npx tsx scripts/check-lesson.ts [lessonDir] [--stage script|full] [--today YYYY-MM-DD] [--json]
```

`npm run check` runs the same checks through `tests/lesson-check.test.ts`.

## What the check enforces

- **Claim coverage.** Every claim cites at least one evidence id that exists in `evidence/`; no claim is unused; every segment carries at most one claim id and its class agrees; a claim starts with `[as of …; check by …]` computed from the earliest `capturedAt` it cites, and fails after its check-by date; `high` confidence cannot rest only on vendor material; at most 12 claims. Whether a segment without a claim really asserts nothing about the world is a reviewer's judgement (G3), which `segment-classes.json` makes explicit.
- **Spoken length.** Words at 145 a minute must fall in 6 to 8 minutes, each beat inside its seconds range, the total 360 to 480 seconds, and the pace 2.2 to 2.5 words per spoken second.
- **Reading level.** Flesch-Kincaid grade 8 or lower for the script and the supporting files; average sentence 15 words or fewer, none over 25. The formula is the standard one with a vowel-group syllable counter (cross-checked once against `textstat`: within 0.2 grade on a 1,700-word text).
- **Spoken-text hygiene.** No digits, brackets, URLs, evidence or claim ids, symbols, dashes, ellipses, markdown or stage directions in narration; no hype words (4.3). Mental verbs for AI are a warning for a person to review.
- **Sync.** `script.md`, `transcript.md`, the package transcript, `targetSeconds` and the material hashes must match what the narration and files imply.
