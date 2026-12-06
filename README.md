# AI Course Studio

Plumbing for an owner-gated AI course production pipeline, with a course design, Lesson 1 and a Remotion edit-kit built on
it (see [Integrated layout](#integrated-layout)). The foundation in `src/` is validated contracts, an intake step, a live
proof of what the supported Copilot SDK route can do, and a durable, resumable job ledger whose every result is held for
the owner's approval.

**There is no media pipeline in `src/`.** The foundation generates no video, audio, images, avatars or voices; nothing is
uploaded or published; no paid media provider is called. Local rendering lives in the separate `edit-kit/` package, which
so far uses a labelled placeholder presenter and a local placeholder voice. The owner's cloned voice can run locally in Voicebox with no paid service (see "Local voice with Voicebox"); the cloned HeyGen presenter and the ElevenLabs voice are built but need the owner's inputs (see "Real voice and presenter").

## Integrated layout

The foundation, the course content and the edit-kit share one set of contracts. Nothing in the repository publishes or
uploads anything; every output is for the owner to review.

| Part | Where | What it is |
| --- | --- | --- |
| Plumbing and CLI | `src/` (except `src/curriculum` and `src/lesson`), `tests/`, `examples/` | The foundation described under [What exists](#what-exists): intake, Copilot probe, job ledger, owner review gate and the `course-studio` CLI. |
| Contracts | `src/contracts`, `schemas/` | The 13 versioned Zod contracts in `registry.ts`, with generated JSON Schemas. Two came after the foundation: `curriculum.v1` (modules, lessons, outcomes, concepts, prerequisites, evidence needs) and `style-spec.v2` (an editing preset where every parameter records where its value came from). `style-spec.v1` is unchanged. |
| Course design | `courses/applied-ai-for-business/`, `src/curriculum`, `scripts/check-curriculum.ts`, `scripts/evidence-index.ts` | A draft course, "Applied AI for Business Professionals", awaiting owner approval: `curriculum.json`, details, guidelines, evidence bundles with a generated `evidence-index.md`, and a trend-research plan (a plan only; no trend data has been collected). |
| Lesson 1 | `courses/applied-ai-for-business/lessons/01-ai-ml-genai-in-plain-language/`, `src/lesson`, `scripts/build-lesson.ts`, `scripts/check-lesson.ts` | The first lesson package (`lesson-package.v1`): claims tied to evidence ids, script, transcript, handout, glossary and worked example. See `courses/applied-ai-for-business/lessons/README.md`. |
| Edit-kit | `edit-kit/` | A self-contained Remotion package (own manifest, lockfile and checks) that imports `../src/contracts`. It plans, renders and checks a lesson video (captioned MP4, clean master, SRT/VTT) from beats, word-timed narration and a style preset: `edit-kit/presets/ref-agents-course/style-spec.json` (`style-spec.v2`). See `edit-kit/README.md`. |
| Skills | `.github/skills/` | `gauntlet-loop`: an unmodified copy of the RoboNuggets skill, installed only. `studio-edit`: how an agent drives the edit-kit with the preset. |

### Running the checks

```powershell
# repository root
npm ci
npm run check                          # type-check + tests (offline); does not cover edit-kit
npm run schemas:check                  # generated schemas match the contracts (npm run schemas:export after changing one)
npx tsx scripts/check-curriculum.ts    # course design: structure, coverage, prerequisites, evidence
npx tsx scripts/check-lesson.ts        # Lesson 1: claims, spoken length, reading level (--stage script: script and research only)
npx tsx scripts/build-lesson.ts        # after editing a lesson: re-derive timings, script.md, transcript.md and hashes
npm run lesson:timeline                # Lesson 1 storyboard: checks scene-plan.json, rewrites storyboard.md and scene-timeline.json (planned timings; --words <words.json> for measured ones; needs the edit-kit installed)

# edit-kit (the root npm ci is also needed, for the contracts)
cd edit-kit
npm install
npm run check                          # type-check + tests, including one real render (about a minute)
```

The kit's `node_modules` is about 1 GB once Remotion has downloaded its headless Chrome. In a OneDrive checkout, install
first, then move it to a local folder whose own name is `node_modules` (for example
`%LOCALAPPDATA%\ai-course-studio\<name>\node_modules`) and junction it back with `New-Item -ItemType Junction`. `npm install`
and `npm ci` replace an existing junction with a real directory, and a target not named `node_modules` breaks type
resolution. Keep renders and other media in a local folder (`STUDIO_LOOP1_SCRATCH`), not in the checkout.

## What exists

| Area | Where | What it does |
| --- | --- | --- |
| Contracts | `src/contracts`, `schemas/` | Versioned Zod contracts (`course-brief.v1`, `curriculum.v1`, `evidence-bundle.v1`, `lesson-package.v1`, `media-consent.v1`, `media-consent.v2`, `presenter-profile.v1`, `style-spec.v1`, `style-spec.v2`, `scene-timeline.v1`, `artifact-record.v1`, `render-plan.v1`, `render-result.v1`, plus the tool's own `intake-assessment.v1` and `capability-report.v1`) and generated JSON Schemas. |
| Intake | `src/intake` | Classifies a brief as `invalid`, `incomplete` (owner values missing), `illustrative` or `ready`, and lists inputs the owner still has to supply. |
| Copilot probe | `src/providers/copilot` | Asks the supported `@github/copilot-sdk` what this account can really do: auth, models and their policy, quota. Optionally makes one tiny tool-free call per named model. |
| Ledger | `src/ledger` | SQLite job ledger plus content-addressed private artifact store, with leases, resume, reuse and an audit trail. |
| Review gate | `src/ledger/review.ts` | Holds a finished job for the owner; an approval is bound to one exact revision. |
| Jobs | `src/jobs/intake-proof.ts`, `src/jobs/lesson-render.ts` | `intake-proof`: `intake` then `probe-copilot`. `lesson-render`: `plan`, `narrate`, `render`, `check` drive the edit-kit on this machine for one lesson, then the review gate holds the result (see [Lesson render job](#lesson-render-job)). |
| CLI | `src/cli` | `course-studio` commands (below). |

## Quick start

Requires Node 24 (`engines`). Dependencies are pinned.

```powershell
npm ci
npm run check            # type-check + all tests (offline; no credentials needed)

npm run studio -- brief check examples/course-brief.illustrative.json
npm run studio -- probe                                   # live: auth, models, quota. No model is invoked.
npm run studio -- job create --brief examples/course-brief.illustrative.json --allow-illustrative --id demo
npm run studio -- job run demo
npm run studio -- review show demo
```

`examples/course-brief.illustrative.json` is **illustrative**: every value is a placeholder, labelled as such inside the
file, and none of it is an owner decision. Pilot niche, audience, language and runtime have not been chosen.

## CLI

| Command | Purpose |
| --- | --- |
| `brief check <file> [--require-owner-provided]` | Validate a brief. Malformed → exit 2; values missing → exit 3; illustrative sample → exit 0 (3 with the flag). |
| `brief sample` | Print the illustrative sample. |
| `schema export --out <dir>` / `schema check --dir <dir>` | Write / verify the JSON Schemas (`npm run schemas:export`). |
| `probe [--invoke <model>]... [--ignore-ambient-auth] [--timeout-ms n]` | Live Copilot capability probe. |
| `job create --brief <file> [--id] [--invoke <model>]... [--allow-illustrative]` | Validate the brief, then create a job. Malformed or incomplete briefs create nothing. |
| `job create-lesson-render --lesson <dir> [--id] [--kit <dir>] [--work <dir>] [--voice <name>] [--rate <n>]` | Validate a lesson folder and its scene plan, then create a local `lesson-render` job. Defaults: kit `edit-kit/`, work folder `<studio home>/work/<id>`, voice "Microsoft David Desktop", rate -1 (-5..5). A scene plan with errors creates nothing. `job run`, `job status` and `review show` work for it as for any job. |
| `job run <id> [--refresh <step>]... [--allow-repeat <step>]...` | Run or resume. Finished steps are skipped; the first step needing setup or input stops the run. `--allow-repeat` confirms an external step may be repeated after you checked its earlier attempt. |
| `job status [<id>] [--events]` | One job (steps, review, audit trail) or all jobs. |
| `review show <id>` / `review decide <id> --revision … --decision approve\|reject\|request-changes --reviewer … [--note …]` | See exactly what would be approved; record the decision. |

Global: `--home <dir>` (or `STUDIO_HOME`; default `./.studio`), `--json`, `--help`.
Exit codes: `0` ok · `1` failure · `2` invalid input or usage · `3` needs setup or owner input · `4` refused (stale revision,
blocked review, busy job).

## Lesson render job

`job create-lesson-render` and `job run` turn a finished lesson folder into a captioned video. Every step runs on this machine and calls
no paid or external service (`effects: none`); this job drives the edit-kit's CLI (the paid variant is under "Real voice and presenter"). The job registers the
lesson package, scene plan, `segment-classes.json` and the kit's style preset byte for byte, then runs `plan` (the kit's `edit-input.v2`,
the narration beats and the storyboard; pure, so jobs with identical inputs share the result), `narrate` (Windows SAPI narration and a
procedural music bed; it depends on this machine's installed voices, so it is never borrowed from another job), `render` (the kit's planner
and renderer: captioned MP4, clean master, SRT, VTT, timeline, `render-result.v1`) and `check` (the kit's measured checks plus the lesson-level
checks in `src/lesson/render-checks.ts`: runtime, caption timing against the narration words, on-screen text against the script, no claim or
evidence ids, scene durations, silent holds). A failing check ends the job `failed` and opens no review; a missing kit or voice stops it as
`needs-setup` before anything is synthesised. The review lists the plan, the captioned video and a manifest of every other artifact with its
origin. **Every output is an `illustrative-sample`** (placeholder presenter, local placeholder voice, draft script), so the gate shows a
warning, not a blocker, and nothing is released until the owner decides; automation never calls `review decide`.

```powershell
npm run studio -- job create-lesson-render --lesson courses\applied-ai-for-business\lessons\01-ai-ml-genai-in-plain-language --id lesson-01
npm run studio -- job run lesson-01        # narrates and renders: takes minutes
npm run studio -- review show lesson-01
```

The kit's working files live in the job's work folder (`source/`, `render/`). `check` only trusts rendered files that match what `render`
recorded, and a kit preset that changed since the job was created fails the step instead of slipping in unreviewed. After changing the kit
itself, re-run with `--refresh render`.

## Local voice with Voicebox (owner runbook)

The narration can be your own cloned voice, made on this machine by [Voicebox](https://github.com/jamiepine/voicebox) (open-source local voice-cloning studio). It costs
nothing and **`ELEVENLABS_API_KEY` is no longer required for the voice**. No media budget and no provider key are involved; only `localhost` is ever contacted.
It still needs your written consent, because it clones a voice. The result is a **new job and a new revision for the review gate**; automation never runs `review decide`.

1. **Install and run Voicebox** (see its README). Its local server listens on `http://localhost:17493` (start the app, or `python -m backend.main --host 127.0.0.1 --port 17493`).
2. **Create the cloned voice profile** in Voicebox from your own voice samples, then copy its id (`curl http://localhost:17493/profiles` lists them; the id is the `id` field).
3. **Set the two settings** in your user environment (not in the repository; they are not secrets, but never commit your real id):
   `[Environment]::SetEnvironmentVariable("VOICEBOX_PROFILE_ID", "<profile id>", "User")` and, only if Voicebox is not on the default port, `[Environment]::SetEnvironmentVariable("VOICEBOX_URL", "http://localhost:17493", "User")`; open a new terminal. Flags `--voicebox-profile` and `--voicebox-url` override them. A non-local URL is refused.
4. **Consent record.** Copy `examples/media-consent-v2.local-voice.template.json` to a folder outside the repository and fill it: your name, `confirmedAt`, `voice.voiceId` = your Voicebox profile id, and set the three confirmations to `true` only if the voice is your own or licensed to you, you consent to your likeness being cloned, and you consent to publishing AI-generated content. `aiDisclosure.label` is the AI label. This is `media-consent.v2`; it has no budget because the local voice is free (a paid provider still needs `media-consent.v1`, or a v2 record with a `budget`, and fails closed without it).
5. **Dry-run, run, review.**

```powershell
npm run studio -- job create-lesson-render-media --lesson courses\applied-ai-for-business\lessons\01-ai-ml-genai-in-plain-language --id lesson-01-voicebox --consent C:\media\media-consent-v2.json
npm run studio -- media dry-run lesson-01-voicebox   # free: characters, $0.00, consent status; contacts nothing
npm run studio -- job run lesson-01-voicebox         # voices each beat in Voicebox, then renders and checks
npm run studio -- review show lesson-01-voicebox     # then the owner decides; never automated
```

`--narration voicebox` is the default of `job create-lesson-render-media`; `--narration elevenlabs` or `placeholder` choose the others. The presenter is unchanged: with no `--profile` (or no HeyGen key and
budget) it is the labelled placeholder, so the lesson is still marked an illustrative sample; pass `--profile` plus a budgeted `media-consent.v1`/`v2` to use HeyGen as before.

How it behaves. Each beat's frozen spoken text is sent unchanged (`POST /generate {text, profile_id, language: "en"}`, then `GET /generate/{id}/status` until `completed`, then `GET /audio/{id}`), and each beat's audio is cached in
the job's work folder by profile, language and text, so a repeat run makes no request. If Voicebox is not running, the profile does not exist or the consent record is missing or does not name this profile, the job stops
**`needs-setup`** with the reason and the fix; it never silently turns into the placeholder voice. Voicebox returns audio but no word alignment, so the caption word times are **estimated**: by default each beat's exact audio
length, minus the silence at its start and end, is split across its words by character weight (longer words and the pause after a comma or full stop take longer). Expect word boundaries within a few hundred milliseconds
of the speech, with errors growing on long sentences with uneven pacing; the caption checks (the cues are the next spoken words, in order, and cover every word; holds; runtime) still pass because they test order, coverage and
total length, not exact word onsets. For tighter timing add `--voicebox-align`: it asks Voicebox's own local Whisper (`POST /transcribe`, `timestamps=words`) for word times and uses them when it hears the same number of words, otherwise
the span it heard; it needs Whisper to be downloaded in Voicebox and falls back to the default if not. The artifact label says the times are estimated. The adapter is tested only against an in-memory fake of the endpoints above, never against a real Voicebox;
the audio is expected as WAV (16/24-bit PCM or 32-bit float), and an interrupted `narrate` step waits for `--allow-repeat` like the other external steps (a repeat is free, from the cache).

## Real voice and presenter (owner runbook)

This section is the paid path (ElevenLabs voice, HeyGen presenter), chosen with `--narration elevenlabs`. For the voice, the free local route above replaces it and `ELEVENLABS_API_KEY` is not needed.


`job create-lesson-render-media` makes a **new job, and so a new revision for the review gate**, that narrates with the owner's ElevenLabs
voice (`S4lLEDjdjDjW4y1oeJKy`) and shows a HeyGen presenter, and falls back to the labelled placeholder for whichever part is not ready.
Nothing is paid until you have run `media dry-run` and then `job run`; every paid call fails closed unless a valid consent record, the
provider's key and enough of the budget are present. The result is held for the owner like any other: automation never runs `review decide`.

1. **Keys (outside the repository).** Set them in your user environment, then open a new terminal. They are read from the environment only and are never stored, logged or committed:
   `[Environment]::SetEnvironmentVariable("ELEVENLABS_API_KEY", "<key>", "User")` and `[Environment]::SetEnvironmentVariable("HEYGEN_API_KEY", "<key>", "User")`.
2. **Presenter (HeyGen digital twin).** Record about 2 minutes of natural talking, one person facing the camera the whole time, face always in frame, clear speech in a quiet room,
   mp4 or webm, 1080p recommended (HeyGen accepts 15 to 600 s, long edge 640 to 4096 px; files over 32 MB go through HeyGen's direct upload, up to 200 MB). Create the twin
   (`POST /v3/avatars`, type `digital_twin`, or in HeyGen's web app), keep `avatar_item.id` (the look id) and the group id, then complete HeyGen's own consent step on camera
   (`POST /v3/avatars/{group_id}/consent`) and wait until the group's `consent_status` is `accepted`. A photo alone is not accepted: HeyGen runs no identity check for a photo
   avatar, and this tool will not mark a presenter ready without a provider-verified identity. Docs: <https://developers.heygen.com/docs/avatar-from-video.md>, <https://developers.heygen.com/docs/avatar-consent.md>.
3. **Presenter profile.** Copy `examples/presenter-profile.template.json` to a folder outside the repository and fill it: `identityVerification` `verified` with `verifiedAt` and
   `providerReference` (for example `heygen-consent-accepted-<group id>`), and `appearance` `ready` with `providerAvatarId` set to the look id. The `presenter-profile.v1` contract
   rejects a ready presenter without that verification.
4. **Consent record.** Copy `examples/media-consent.template.json` to the same folder and fill it: your name, `confirmedAt`, and set the three confirmations to `true` only if the voice id
   is your own or licensed to you, you consent to your likeness being cloned, and you consent to publishing AI-generated content. `aiDisclosure.label` is drawn on the presenter.
   `budget.ceilingCents` is the most all paid calls together may cost (default 2500 = $25); raise it if the dry run says the estimate is over budget. The record does not parse
   while any confirmation is `false`, so a blank template cannot start a paid call.
5. **Create, dry-run, run.**

```powershell
npm run studio -- job create-lesson-render-media --lesson courses\applied-ai-for-business\lessons\01-ai-ml-genai-in-plain-language --id lesson-01-real --narration elevenlabs --consent C:\media\media-consent.json --profile C:\media\presenter-profile.json
npm run studio -- media dry-run lesson-01-real     # free: characters, estimated cost vs the budget, what is missing; writes the receipt
npm run studio -- job run lesson-01-real           # paid: needs the receipt, consent, both keys and budget
npm run studio -- review show lesson-01-real       # then the owner decides; never automated
```

Add `--require-real` when creating the job to stop (`needs-setup`) instead of falling back to the placeholder. A fallback is never silent: the placeholder is labelled on screen
and the manifest says which part fell back and why. Spend is recorded before each call in `media-spend.json` in the studio home, so an interrupted run still counts, each narration
beat's answer is cached in the job's work folder (repeating a run does not pay twice for text already voiced), and an interrupted paid step waits for `--allow-repeat`.

Providers and what is uncertain: narration uses ElevenLabs `POST /v1/text-to-speech/{voice_id}/with-timestamps` (header `xi-api-key`, model `eleven_multilingual_v2`, `pcm_24000`),
whose per-character alignment becomes the word timings for the captions; the presenter uses HeyGen `POST /v3/assets`, `POST /v3/videos` (`type: "avatar"`, `avatar_id`,
`audio_asset_id`) and `GET /v3/videos/{id}`. The adapters are tested only against in-memory fakes of those documented shapes, never against the live services. The cost figures
(30 cents per 1,000 characters, 7 cents per second of video) are conservative planning estimates from public price lists, not quotes; override them with
`--eleven-cents-per-1k` and `--heygen-cents-per-second` to match your plans. Narration over 50 MB (about 13 minutes at 24 kHz) would need HeyGen's direct upload, which is not built.
The clip covers the whole narration, so the estimate bills presenter time even for graphic-only scenes.

## How it behaves

- **Honest stops.** A step that cannot proceed ends `needs-setup` (something outside the tool, such as Copilot sign-in or
  entitlement) or `needs-input` (the owner must supply or decide something), with the reason, the fix and the evidence
  artifact. It is never reported as success and never invents a value.
- **Resume and reuse.** Each step records a hash of everything its result depends on: its name and version, its own inputs,
  every earlier output it declares it reads, and the job inputs it uses. Re-running skips steps that already hold a valid
  result, reuses another job's result for identical inputs where the step allows it (`intake` does), and re-runs only what
  changed or was blocked. A live observation such as the capability probe is a snapshot of its own job and is never borrowed
  by another job, account or moment. `--refresh <step>` forces a re-run; steps that read its output re-run too.
- **Steps see only what they declare.** A step names the earlier steps it `reads` and whether it `usesJobInputs`. It cannot
  see anything else, and the runner, not the step, decides what taints and keys its result.
- **Crash safety.** One worker per job via a lease; every state write is fenced by it, so a worker that lost its lease cannot
  change its successor's job. After a crash the next run takes over at once if the previous worker's process is provably
  gone, otherwise when the lease expires.
- **External effects are never repeated implicitly.** A step with external effects (for example a probe that invokes a
  model) waits in `needs-input` (`needs-reconciliation`) after an interruption, after a failure that may have had an effect,
  or when its recorded result is missing or corrupt. You check the provider side, then re-run with `--allow-repeat <step>`.
  A step must raise `needs-setup`/`needs-input` only before it causes an effect, or report the failure as uncertain.
- **Provenance cannot be laundered.** Every artifact records its origin. The first registration of a content hash fixes its
  origin; an output inherits the least trustworthy origin of everything the step could read (`fixture` > `illustrative-sample`
  > declared). A capability report produced by an offline test double is itself a `fixture`.
- **The owner gate.** When every step has succeeded, the job waits. The review revision is a hash of the job's inputs, its
  deliverables and every step's input hash. A decision must name the revision that was read, and is refused unless the job is
  awaiting review (not running, not blocked behind any step), every step is current (its recorded inputs equal what the job
  definition computes now, so a changed step implementation or stored job input is caught), every artifact still verifies, and
  nothing in it is a `fixture`. Changing any deliverable opens a new revision and an earlier approval does not carry over.
  Downstream code must call `assertApproved` before treating output as released. The CLI cannot authenticate who is typing, so
  this is a process control, not identity verification: automation must never call `review decide`.

## Copilot capability probe

`probe` uses `@github/copilot-sdk` (the supported route; the chat UI is not an API). It reports authentication, the models the
runtime lists (a missing policy is reported as `unreported`, not as disabled), published token prices and quota exactly as
returned. Statuses: `ready`, `needs-setup` (not authenticated, including when only quota reading reveals it),
`entitlement-denied`, `unavailable` (runtime cannot start), `error`. Without `--invoke` it makes no model call, so it proves
listing, not usability; when no listed model reports policy `enabled` it says so in a warning until one has been invoked.
`--invoke <model>` (at most three) makes one minimal request with no tools, a deny-all permission handler, an empty throwaway
working directory, and deletes its session afterwards (including one that finishes creating only after a timeout); usage is
recorded as the runtime reports it. Every report records its `runtime.source`: a report from an offline test double is
labelled as such and can never be approved. `--ignore-ambient-auth` ignores stored logins and the `COPILOT_GITHUB_TOKEN`,
`GH_TOKEN` and `GITHUB_TOKEN` environment variables, to see the unauthenticated failure for real. Token values are never
printed or stored; error text and stack traces are scrubbed of token shapes.

## Data and privacy

State lives under the studio home (`./.studio` by default): `ledger.sqlite` and `artifacts/<aa>/<sha256>`. The directory
holds its own `.gitignore` (`*`) and the repository ignores it, along with databases, media and `.env` files. It is not meant
for a cloud-synced folder (SQLite WAL, future private recordings); the CLI warns when it is inside OneDrive, Dropbox, iCloud
or Google Drive. Set `STUDIO_HOME` to a local path to avoid that.

## Contracts

Every document carries a literal `schemaVersion`; a breaking change adds a new version rather than editing one. Objects
reject unknown keys, and links must be http(s) without embedded credentials or token-like query parameters. Notable rules: only long-form is accepted (portrait canvases are rejected, so short-form must be added
deliberately); owner-provided Instagram/Facebook evidence is a `limited-sample`, never `full` coverage; a presenter cannot
be `ready` without a provider-issued id and provider-verified identity; a render plan cannot opt out of owner review. Cross-
field rules live in the Zod schemas only. After changing a contract, run `npm run schemas:export`; a test fails if
`schemas/` drifts.

## Testing and offline doubles

`npm run check` = `tsc --noEmit` + `tsx --test "tests/**/*.test.ts"`. Tests that need a Copilot runtime use
`OfflineFakeCopilotRuntime` in `tests/helpers.ts`, an explicitly named offline double that never leaves the machine and
whose reports are `fixture`-sourced, so they can never be approved. One extra test-only double,
`LiveClaimingCopilotRuntimeForGateTests`, claims to be live solely so the approval path for non-fixture content can be
exercised without a network; it is evidence of nothing. The SDK adapter's timeout and cleanup behaviour is tested through its
injectable client seam. Live behaviour (SDK start, auth failure, model discovery, one tiny invocation, crash recovery) is
exercised by running the CLI, not by `npm test`.

## Skills

`.github/skills/gauntlet-loop/` holds an unmodified copy of the RoboNuggets `gauntlet-loop` skill with its attribution notice
(CC BY 4.0). It is installed only; nothing here runs it. `.github/skills/studio-edit/` is this project's own skill for
driving the edit-kit with its preset.

## Extending

A pipeline is a `JobDefinition`: ordered `StepDefinition`s (`inputs`, `run`, `effects`, `reuse`, `reads`, `usesJobInputs`,
optional `deliverableAs`) registered in `src/cli/app.ts`. Provider adapters expose narrow typed interfaces (`CopilotRuntime`)
that throw typed failures; the SDK is loaded lazily so commands that do not need it never import it.
