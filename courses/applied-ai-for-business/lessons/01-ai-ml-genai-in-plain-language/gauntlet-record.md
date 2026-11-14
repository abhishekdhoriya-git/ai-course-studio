# Verification record: Lesson 1

How this package was checked against a reference, with numbers only. No third-party text is stored here.

- **Reference (view-only):** IBM Technology, "AI, Machine Learning, Deep Learning and Generative AI Explained", https://www.youtube.com/watch?v=qYNweeDHiyU, 10:00. Its transcript was read once, in a browser, from the page's transcript panel on 2026-11-15 (79 cues, 1,767 words). It is not stored in this repository.
- **Measurements, same normalisation on both sides:**

| | This script | Reference transcript |
| --- | --- | --- |
| Words | 1,014 | 1,765 |
| Spoken length at 145 words a minute | 6.99 min | 12.17 min (the video runs 10:00) |
| Flesch-Kincaid grade | 6.30 | 7.67 |
| Flesch reading ease | 71.2 | 68.4 |
| Words per sentence, mean / longest | 11.9 / 23 | 15.9 / 45 |

- **Blind comparison:** seven pieces (opening, explaining part, closing, whole script, glossary, worked example, handout). For each, one fresh critic picked this text over the reference with labels randomised, and a second fresh critic confirmed with the order swapped; 38 of 38 critic reads across all rounds picked this text. The pairs were blind by label only, judged as spoken text (the reference relies on drawings), and the glossary, worked example and handout were compared with the transcript passages that teach the same ideas.
- **Weakest teaching point named in every round:** the boundary between AI and software that only follows fixed rules. See `research-notes.md` and the owner decisions in the loop 3 report.
- **Independent review:** a reviewer who was not the author checked claims against the evidence records and the guidelines; its six findings were fixed and re-checked.
- **Checks:** `npx tsx scripts/check-lesson.ts` (claim coverage, spoken length, reading level, spoken-text hygiene) and `npm run check`.
