# Findings and status

Text-only reports from the build loops so the work can be continued on another computer. They hold URLs, counts and measurements only: no bar frames, bar transcripts, reference-video footage or media. A few lines in the reports point at session-local files or scratch folders; those are not in the repository.

## Index

| File | What it is |
| --- | --- |
| [course-production-plan.md](course-production-plan.md) | The overall architecture, constraints and the inputs needed before implementation |
| [gauntlet-loop-revision.md](gauntlet-loop-revision.md) | How the gauntlet-loop skill was revised for this project |
| [bar-candidates.md](bar-candidates.md) | The quality bars considered for Loops 2 to 4 (view-only; URLs and notes) |
| [loop1-report.md](loop1-report.md) | Loop 1: the edit kit (Remotion) against the owner's local reference video |
| [loop2-report.md](loop2-report.md) | Loop 2: course design (outline, outcomes, lesson count) |
| [loop3-report.md](loop3-report.md) | Loop 3: Lesson 1 content (research, script, transcript, supporting material) |
| [integration-report.md](integration-report.md) | Merging the edit kit into the pipeline repository |
| [loop4-report.md](loop4-report.md) | Loop 4: the finished Lesson 1 video |

## Overall status

- **Loop 1 (edit kit):** won weakly at first, then 6 of 6 blind reads in a bounded final round.
- **Loop 2 (course design):** outline 3 of 3 and details 2 of 2.
- **Loop 3 (lesson content):** 38 of 38 reads. The bar was probably too easy, so treat this as a weak win.
- **Loop 4 (finished lesson):** not won overall. Ours 4 against the bar's 7 over 11 stills-only reads. Captions and opening won, swap-confirmed; the scenario flows and the rings lost. One more round (about 800 to 1,000 credits) was costed but not authorised.
- **Integration:** the edit kit and pipeline are merged on one branch; the owner's cloned voice can be made locally with Voicebox (free, consent-gated, tested only against a fake local server, not a real Voicebox); the paid voice and presenter adapters (ElevenLabs, HeyGen) are built, budget-gated and consent-gated, and have not been run against the live providers.

## Open owner decisions

- Lesson count and runtime (27 lessons, 177 minutes are proposals), assessments or certificates, and the suggested pace.
- AI-presenter disclosure wording and placement, and consent for a cloned likeness or voice.
- The AI-versus-fixed-rules boundary and the dated legal line in Lesson 1 (see loop3-report.md, residuals 1 to 9).
- Two draft guideline clarifications awaiting approval (5.5 and 7.5), and fact sign-off for Lesson 1.
- Whether to authorise another Loop 4 round (scenario flows on a fixed grid, re-read rings, pacing, practice, recap).
- Remotion licence eligibility (Free License covers individuals and companies up to 3 people).
- Trend revision (D7): refresh of examples and hooks in fundamental lessons.
- A confirmed `course-brief.v1` file (the curriculum uses the placeholder `applied-ai-business-pilot`).

## Inputs still needed

- Voice: Voicebox running locally with the owner's cloned voice profile; set `VOICEBOX_PROFILE_ID` (and `VOICEBOX_URL` if not `http://localhost:17493`) as user environment variables. **`ELEVENLABS_API_KEY` is no longer needed.** A filled `media-consent.json` for the local voice, from `examples/media-consent-v2.local-voice.template.json` (see "Local voice with Voicebox" in the main README).
- Presenter, only if a HeyGen presenter is wanted: `HEYGEN_API_KEY` as a **user environment variable outside the repository** (never in chat or in files), about 2 minutes of owner video for a HeyGen digital twin with the owner's consent, a `presenter-profile.json` (from `examples/presenter-profile.template.json`) and a consent record with a budget. Without these the presenter is the labelled placeholder.
- `YOUTUBE_API_KEY` (YouTube Data API v3) for the trend research, also as a user environment variable.
- Optional: Instagram or Facebook sample links for the trend research.

The ElevenLabs voice id `S4lLEDjdjDjW4y1oeJKy` appears in code, the README and the consent template. It is an identifier, not a secret. The Voicebox profile id is also not a secret but is never committed; it lives in the user environment and the studio's job store.

## Clone and continue on another computer

```powershell
git clone https://github.com/abhishekdhoriya-git/ai-course-studio.git
cd ai-course-studio
git checkout abhishekdhoriya-git-publish-findings-to-github
npm ci
cd edit-kit
npm ci
```

- Needs Node 24 (`engines` in `package.json`). `ffmpeg-static` is bundled, so no separate ffmpeg install is needed.
- Set `STUDIO_HOME` to a folder **outside the repository** (and outside any OneDrive or Google Drive folder). Renders and the ledger are written there, never into git.
- On a OneDrive-synced checkout, keep `edit-kit/node_modules` outside OneDrive: `npm ci` and `npm install` delete a `node_modules` junction, so install first, then move `node_modules` to a local folder whose own name is `node_modules` and junction it back. A junction target with any other name breaks type resolution. Details: `edit-kit/README.md`.
- Checks: `npm run check` in the root, `npm run check` inside `edit-kit` (the root check does not cover it; about a minute, includes a real Remotion render).
- The other loop branches are also on origin (`abhishekdhoriya-git-course-pipeline-pilot`, `-course-design-loop`, `-loop1-studio-edit-kit`, `-loop-3-lesson-content`, `-integration-merge-edit-kit`, `-loop-4-finished-lesson`, `-real-voice-and-presenter-path`). The branch above contains all of their work.

### What is not in git

Media is git-ignored. The finished Lesson 1 MP4s (about 55 MB each) and other render outputs live in the Project's session files on the original computer, not in this repository. Copy them manually if you want them; they can also be regenerated from the lesson package with the render job.
