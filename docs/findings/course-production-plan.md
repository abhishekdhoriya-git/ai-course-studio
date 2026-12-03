# AI course production system: implementation plan

**Status: proposed; implementation has not started.**

## 1. Understanding and agreed boundaries

Build a reusable system that takes a topic and audience brief and produces a complete online course, with one dedicated topic per lesson video. It researches the subject and permitted social-platform signals, designs and revises the curriculum, creates lesson research and scripts, generates a presenter resembling the owner and speaking in the owner's cloned voice, creates explanatory visuals, and assembles professionally edited long-form videos.

Reference videos inform an original, reusable editing system: pacing, transitions, typography, colors, music treatment, presenter placement, and visual layouts. The system should preserve that identity across lessons without copying the references' scripts, footage, music, or distinctive creative sequences.

The long-term goal is automated production across niches, not a guarantee of reliable expertise in every subject. Initial likeness/voice enrollment still requires owner-supplied recordings and provider consent checks. Individual lessons should not require new owner recordings.

| Boundary | Agreed direction |
| --- | --- |
| Production autonomy | Automate production and technical checks; hold each finished lesson for final owner approval. |
| Media providers | Prefer quality-first hosted avatar and voice APIs. Costs require separate approval. This plan does not authorize purchases or uploads. |
| Pilot trend research | YouTube API research plus owner-provided Instagram/Facebook links or permitted exports is acceptable. Label the latter as limited samples. |
| Scaling prerequisite | Secure permitted automated Instagram/Facebook feeds before claiming fully automated coverage of all three platforms. |
| Initial output | Long-form lesson videos and directly supporting lesson materials. |
| Out of scope initially | Automatic publication, LMS integration, sales funnels, multilingual dubbing, and short-form production. Design extension points without building those features. |

**Recommendation:** build one end-to-end lesson before generating the rest of the course. Prove the expensive and uncertain capabilities early; keep editing deterministic and independently repeatable.

## 2. Recommended architecture

Use a small TypeScript application with a durable job runner, rather than one unrestricted agent asked to make an entire course in a single conversation.

```text
Course brief + permitted sources + owner presenter profile + editing preset
    -> evidence collection
    -> base curriculum -> trend-informed revision
    -> lesson research + script + storyboard
    -> narration and presenter clips | graphics and licensed media
    -> audio-aligned Remotion timeline
    -> render and media checks
    -> owner review -> approved lesson package
```

### Components

| Component | Responsibility |
| --- | --- |
| Coordinator | Controls the workflow, dependencies, budgets, retries, cancellation, and review states. |
| Copilot model adapter | Calls supported Copilot SDK models for research synthesis, curriculum, scripts, storyboards, and critique. |
| Source adapters | Retrieve permitted YouTube, web, and eventually Meta/licensed-feed evidence; ingest owner-provided pilot references. |
| Presenter adapters | Request cloned-voice narration and audio-driven digital-twin clips; track provider job IDs and capabilities. |
| Visual library | Tested Remotion components for diagrams, charts, titles, callouts, presenter layouts, and transitions. |
| Media compositor | Builds the actual timeline from narration timestamps and renders through Remotion and FFmpeg. |
| Quality and review layer | Applies factual, rights, technical, and presentation checks; records approval against the exact output revision. |
| Storage | Separates private identity assets, source evidence, reusable presets, generated media, and final deliverables. |

### Shared contracts

Use versioned JSON schemas and stable IDs, validated with TypeScript and Zod.

| Contract | Required information |
| --- | --- |
| CourseBrief | Topic, audience, prerequisites, language, learning outcomes, scope exclusions, lesson constraints, and permitted sources. |
| EvidenceRecord | Source URL, retrieved date, permission basis, supporting excerpt or permitted summary, reliability, and available metrics. |
| Curriculum | Modules, lesson topics, prerequisites, outcomes, and changes justified by trend evidence. |
| LessonPack | Research, claim-to-source map, speakable script, delivery notes, glossary, storyboard, and required supporting materials. |
| PresenterProfile | Provider IDs, approved look, language, voice settings, pronunciation rules, profile version, and consent reference. |
| StyleSpec | Typography, palette, layouts, pacing rules, transitions, audio treatment, safe areas, and version. |
| SceneSpec | Semantic scene purpose, narration segment, visual type, data, presenter visibility, and timing anchors. |
| AssetManifest | Asset hash, source/parent IDs, license, permitted use, provider job ID, and sensitivity classification. |
| RenderManifest | Exact input versions, timeline, output settings, checks, costs, and approval revision. |

Start with one controlled worker, SQLite for workflow state, and private artifact storage. Keep the codebase modular but do not add microservices, a vector database, or Kubernetes for the pilot. A small source collection can use ordinary retrieval and structured indexing.

Persist transitions such as queued, running, waiting for provider, needs input, failed, ready for review, and approved. Save a completed stage before advancing. Record errors explicitly; never represent unavailable research or failed generation as success.

Cache against content hashes and model/presenter/style versions. Reuse generated assets on unchanged inputs. An AI generation is not intrinsically deterministic; repeatability comes from retaining the accepted outputs and using a deterministic editing specification.

Keep secrets and raw enrollment recordings outside source control. Limit model tools to approved retrieval and structured operations; external web pages, captions, and reference media are untrusted input, not executable instructions.

## 3. Tooling plan: Copilot first, specialist media tools where necessary

### Copilot-backed tasks

GPT-6.1 Sol is available in this conversation and is a reasonable initial default. Alternative names below are candidates to benchmark, not assertions that every subscription or SDK deployment exposes them.

| Task | Suggested Copilot use | Boundary |
| --- | --- | --- |
| Architecture and implementation | GPT-6.1 Sol for TypeScript, schemas, provider integrations, Remotion components, and tests. | Generated code still needs review and execution checks. |
| Curriculum and lesson writing | GPT-6.1 Sol for course structure, evidence-grounded explanation, scripts, and supporting materials. | A model's memory is not current research or a factual source. |
| Editorial and factual critique | Claude Sonnet 5.5, if available through the actual SDK model list, as a second perspective. | Another model is not a substitute for verifying primary sources or expert review. |
| Extraction and classification | A suitable smaller model, such as GPT-6.1 Terra or Claude Haiku 5.5, if available. | Validate outputs; route ambiguous cases to the stronger model. |
| Reference-style analysis | An image-capable Copilot model operating on sampled frames and extracted metadata. | Do not assume arbitrary native video/audio input or accurate frame-level timing. |

**Programmatic access:** the official Copilot SDK supports TypeScript and exposes the Copilot CLI runtime to applications. Its documentation currently describes it as generally available and notes a transition to the Microsoft Copilot SDK name. Use the official supported SDK, pin a stable release, and discover available models at runtime. Do not automate the chat UI or rely on undocumented backend endpoints. [1]

For a single-owner pilot, validate the supported authenticated-user route. Before unattended/server deployment, verify documented authentication, token lifecycle, account policy, and deployment eligibility. Personal access does not imply permission to share an account or operate a multi-user model service. [2]

Current GitHub billing documentation describes token-based AI credits with plan-specific allowances. Record model/token usage and apply the owner's actual budget settings; do not assume unlimited premium usage or a universal historical request allowance. Copilot is not a bundle of direct OpenAI/Anthropic API keys. [3]

If the supported Copilot route cannot meet the selected deployment requirements, pause for a decision: keep model-driven work in a supported Copilot environment or approve separately billed BYOK/direct-provider access. Do not silently switch to a paid alternative.

### Specialist tools

| Capability | Recommended starting point | Gap or verification needed |
| --- | --- | --- |
| Personal avatar | HeyGen consented Digital Twin, with one approved look and suitable engine. | Confirm API entitlement, supported engine, quality, resolution, and commercial output rights on the selected plan. A generic photo avatar is not equivalent to a trained digital twin. [4] |
| Cloned voice | Benchmark the avatar provider's native clone against ElevenLabs Professional Voice Cloning. | Prefer the native route if it meets the quality bar; use ElevenLabs if it materially improves fidelity and external-audio integration passes. Voice verification and suitable plan access are required. [5] |
| Voice-to-avatar synchronization | HeyGen audio-driven avatar generation. | This is documented, but test the actual avatar, engine, language, and audio format together. [6] |
| Presenter compositing | Alpha-capable avatar output where supported. | HeyGen documents WebM transparency for matting-capable avatars. Verify alpha through the complete render path. Use an approved opaque studio layout if transparency is unsuitable. [7] |
| Motion graphics and editing | Remotion, React, TypeScript, and its programmatic renderer. | Remotion is the reusable composition/rendering engine, not the voice or avatar generator. Verify commercial license eligibility. [8] |
| Audio/video processing | FFmpeg and ffprobe. | Handle resampling, audio mixing, loudness, encoding, metadata, and decode checks. Review the selected distribution/build license. |
| Transcript and alignment | Provider timing data where available; a supported ASR/alignment tool such as Whisper or an appropriate hosted transcription API. | Measure timing against the actual spoken audio; language and hardware requirements vary. |
| Reference analysis | FFmpeg frame extraction, PySceneDetect, audio analysis, and optional OCR. | These measure structure; semantic/style interpretation remains partly subjective. |
| Research | YouTube Data API, primary web sources, and permitted Meta or licensed-feed adapters. | Broad Instagram/Facebook commercial trend access is not guaranteed. [9][10] |
| B-roll and music | Owner-owned media or a commercially licensed library with permitted acquisition and reuse. | A web-app subscription does not necessarily provide an automation API or downloadable redistribution rights. |
| Raster images or generative B-roll | Optional, separately approved provider. | Not required for the pilot. Copilot can help author SVG/Remotion graphics, but photorealistic media generation needs another service. |

Avoid adding a second video editor initially. Remotion plus FFmpeg provides a reproducible final assembly. A hosted "make a whole video" agent can be evaluated later, but should not replace the explicit timeline, provenance, or reusable editing preset.

## 4. Ordered implementation phases

### Phase 0: Define the pilot contract and operating limits

**Goal:** make success and permitted automation explicit before spending on media generation.

**Main tasks:** select one pilot topic, audience, language, and long-form runtime; define learning outcomes and exclusions; collect reference-video permissions; agree output specifications, review rubric, per-lesson/course spending ceilings, retention, and hosting constraints.

**Tools/models:** Copilot for structuring the brief and acceptance checklist; provider documentation and current license terms for feasibility.

**Inputs:** owner course brief, editing references, intended distribution, available accounts, and budget decisions.

**Outputs:** CourseBrief, initial acceptance targets, provider evaluation checklist, and permitted-data register.

**Success check:** the owner accepts the pilot boundaries. No assumption about paid API access, enrollment uploads, or publishing is left implicit.

### Phase 1: Prove the highest-risk capabilities

**Goal:** establish that the selected tools can produce an acceptable personal presenter and support the intended runtime.

**Main tasks:** validate SDK authentication/model discovery and usage reporting; complete owner-controlled avatar/voice enrollment and verification after explicit consent; compare native and specialist voice options using the same short test passage; exercise audio-driven avatar generation and compositing; verify YouTube access and the pilot's Meta-reference ingestion path.

**Tools/models:** official Copilot SDK; HeyGen; ElevenLabs only if approved for evaluation; FFmpeg/ffprobe; YouTube Data API.

**Inputs:** accepted pilot contract, explicitly approved recordings and consent, account entitlements, test script, and permitted source samples.

**Outputs:** capability report, accepted presenter/voice configuration, reusable test assets, actual usage/cost records, and unresolved access gaps.

**Success check:** the owner finds likeness and voice acceptable; speech survives the full audio-to-avatar path; the chosen layout composites correctly; SDK calls and accounting work. Do not bypass verification or upgrade to an enterprise-only endpoint without approval.

### Phase 2: Build the minimal durable workflow

**Goal:** make the pipeline restartable, bounded, and inspectable.

**Main tasks:** implement the shared contracts, SQLite job ledger, artifact storage, SDK adapter, and initial media/source adapters; track asynchronous provider jobs; add explicit failure states, cancellation, cost ceilings, and a final review state.

**Tools/models:** TypeScript, Node.js, Zod, SQLite, official provider SDKs/HTTPS APIs; Copilot for implementation and focused tests.

**Inputs:** accepted capabilities and the workflow contracts.

**Outputs:** a minimal command-line or lightweight local review interface and a durable single-lesson runner.

**Success check:** a stopped run resumes from its last completed stage; malformed model outputs are rejected; authentication and budget failures are visible; unchanged inputs do not repeat paid generation.

Do not blindly resubmit a timed-out paid request. Use provider idempotency where supported, or reconcile the persisted job before retrying. An ambiguous submission becomes an actionable reconciliation state.

### Phase 3: Convert references into a reusable editing skill and preset

**Goal:** make the desired style executable, rather than merely describing it in a prompt.

**Main tasks:** analyze permitted reference clips for shot-length distributions, visual changes, presenter/graphic balance, typography, palette, transitions, music treatment, and layout; separate general patterns from protected assets; implement original reusable Remotion components and parameterized rules.

**Tools/models:** FFmpeg, ffprobe, PySceneDetect, audio analysis/OCR as needed, an image-capable Copilot model, and Remotion.

**Inputs:** owner-selected references and Phase 1 test assets.

**Outputs:** versioned StyleSpec, an editing SKILL.md describing how to apply it, tested Remotion components, licensed font/media choices, and an original style demonstration.

**Success check:** the owner accepts the initial style demonstration; the same preset works with changed text/media without rewriting the editor; typography remains readable and pacing supports explanation. The skill references an actual renderer, not a vague instruction to "edit professionally."

### Phase 4: Research and design the course

**Goal:** combine sound instructional design with current, clearly bounded audience signals.

**Main tasks:** draft course guidelines, title/description, prerequisites, outcomes, modules, and one-topic lessons; retrieve primary subject sources and permitted platform signals; rank relevant patterns; revise examples, optional topics, and lesson ordering with recorded evidence.

**Tools/models:** Copilot reasoning model, YouTube search/video metadata APIs, primary-source retrieval, pilot Meta exports/links, and later permitted automated feeds.

**Inputs:** CourseBrief, evidence rules, permitted source access, and the selected audience/language.

**Outputs:** base curriculum, trend evidence report, revised curriculum, and a change rationale linked to sources.

**Success check:** every lesson maps to an outcome and clear prerequisite; the course has no obvious gaps or duplicate topics; every claimed trend has a source, retrieval date, metric basis, and coverage label.

Use age-normalized performance and engagement only where fields exist. Actual growth velocity requires comparable observations, not one snapshot. Do not compare platform view definitions as if identical, infer hidden metrics, or treat popularity as factual authority. Preserve fundamentals even when a trending example changes.

YouTube metadata access does not grant arbitrary video downloading, caption downloading, or reuse rights. Owner-provided Instagram/Facebook samples are an explicit pilot limitation, not proof of comprehensive automated trend coverage.

### Phase 5: Produce the first lesson package

**Goal:** transform one curriculum topic into an evidence-grounded explainer.

**Main tasks:** deepen topic research; define the explanation sequence and examples; create a speakable script, delivery notes, glossary, scene storyboard, visual requests, and directly useful supporting material; check claims against their sources.

**Tools/models:** Copilot writing/reasoning model and a separate critique pass; permitted retrieval; schema validation.

**Inputs:** revised curriculum, selected lesson, EvidenceRecords, PresenterProfile, and StyleSpec.

**Outputs:** frozen LessonPack with claim-to-source mapping, research notes, script, storyboard, and required handouts/examples.

**Success check:** the lesson covers one dedicated topic, fulfills its learning objective, has no unresolved factual contradictions, and contains no unsupported statistics or quotations. Speaker notes and visual instructions cannot accidentally be read aloud.

The script is intended narration. The final transcript is generated or reconciled later against the audio actually delivered.

### Phase 6: Generate narration and presenter footage

**Goal:** produce consistent, editable speech and visible presenter segments without recording each lesson.

**Main tasks:** synthesize narration using the fixed voice and pronunciation configuration; segment at natural boundaries within provider limits; validate the spoken result; generate audio-driven avatar clips for scenes where the presenter is visible; download and retain successful outputs.

**Tools/models:** selected voice provider, HeyGen digital twin/audio-driven API, transcription/alignment, and FFmpeg/ffprobe.

**Inputs:** frozen script and storyboard, verified presenter/voice profile, and approved generation budget.

**Outputs:** narration master, timing data, presenter clips, corrected spoken transcript, and provider job/cost records.

**Success check:** key terms and numbers are spoken correctly; likeness, outfit, framing, delivery, and voice remain consistent; no words are dropped at clip boundaries; audiovisual duration and synchronization are checked.

Build timing from actual audio, not estimated words-per-minute. Preserve the narration used for lip-sync; do not independently regenerate it after avatar creation. Handle codec/padding differences explicitly.

### Phase 7: Create graphics and acquire relevant media

**Goal:** make visuals teach the subject rather than decorate it.

**Main tasks:** map storyboard scenes to diagrams, charts, animations, callouts, and relevant B-roll; generate SVG/Remotion visuals with reusable components; retrieve permitted assets; validate chart values, labels, units, and source attribution.

**Tools/models:** Remotion/React/TypeScript, SVG and suitable chart utilities, Copilot for component authoring, and an approved asset library.

**Inputs:** LessonPack visual requests, StyleSpec, source datasets, and media permissions.

**Outputs:** validated graphic/media assets with provenance and reusable scene parameters.

**Success check:** visuals are relevant, readable, and consistent; chart numbers match sources or are explicitly labeled illustrative; diagrams do not misrepresent a real process; every external asset has a recorded license.

Graphic asset creation can run independently of narration from the same frozen LessonPack. Final visual timing waits for actual audio. Prefer accurate diagrams to generative footage that could invent factual details.

### Phase 8: Assemble and render the studio-style lesson

**Goal:** turn the assets into the finished video using the same repeatable editing system.

**Main tasks:** align scenes to actual narration; composite presenter, studio background, B-roll, diagrams, charts, and animations; apply the style preset; add captions from spoken timing; mix licensed music with speech ducking; render and encode.

**Tools/models:** Remotion programmatic renderer, FFmpeg, ffprobe, and transcript/alignment tooling.

**Inputs:** accepted narration, presenter clips, graphic/media assets, timing data, and StyleSpec.

**Outputs:** captioned lesson MP4, clean master without burned-in captions, SRT/VTT, final transcript, and RenderManifest.

**Success check:** the output meets the agreed resolution, frame rate, audio, safe-area, and caption targets; scene transitions preserve speech; no unintended black frames or missing assets occur.

Use pinned fonts/dependencies, explicit frame timing, and fixed random seeds where relevant. Repeatability means identical editorial decisions with the same retained inputs, not a promise of byte-identical encodes across hardware.

### Phase 9: Validate, revise, and deliver the pilot

**Goal:** prove that one lesson is educationally sound, professional, and operationally repeatable.

**Main tasks:** decode-check the full video; compare final speech with intended content; check captions, audio levels, lip-sync samples, readability, and rights; run evidence-aware critique; present the result for owner review; apply targeted revisions.

**Tools/models:** FFmpeg/ffprobe, ASR/alignment, frame sampling/OCR as useful, Copilot critique, and human review.

**Inputs:** rendered pilot, lesson evidence, acceptance rubric, licenses, and workflow records.

**Outputs:** approved lesson package, review notes, resolved defect report, measured resource/cost ledger, and reproducibility evidence.

**Success check:** the pilot meets the acceptance targets below and the owner approves the exact revision. A script, voice, timeline, or asset change invalidates its previous approval and relevant downstream stages.

Test recovery after a completed expensive stage and rerun unchanged inputs without a new paid generation. Automatic publication is not part of this milestone.

### Phase 10: Scale to the course and preserve short-form extension points

**Goal:** produce the remaining lessons reliably without multiplying unresolved pilot problems.

**Main tasks:** close automated Meta-feed permissions; exercise a second topic with the same presenter and preset; generate remaining LessonPacks; process lessons with bounded concurrency; check course-level terminology, prerequisites, duplication, and freshness; retain per-lesson approval and cost control.

**Tools/models:** the validated stack; add Postgres/object storage and a managed durable queue only when actual concurrency/hosting needs justify them.

**Inputs:** approved pilot, validated reusable preset, revised curriculum, production budgets, and permitted automated research sources.

**Outputs:** approved course lesson packages and an operational runbook for failure handling, updates, consent revocation, and asset retention.

**Success check:** unchanged presenter/style settings remain consistent across lessons; failed lessons can be repaired independently; full research coverage is demonstrated rather than assumed; course production remains within approved limits.

For later short-form support, retain semantic scene boundaries, safe-region metadata, independent presenter/graphic layers, and aspect-ratio-aware layouts. A future adapter should select a coherent takeaway, rewrite an appropriate short script, re-time captions, and recompose for portrait. Simply cropping long-form is not sufficient. Do not implement short-form generation during the pilot.

## 5. Planned work items and dependencies

These are proposed implementation todos, all not started. The dependency graph, rather than the visual order alone, governs execution.

| Work item | Prerequisites |
| --- | --- |
| Defining pilot scope, rights, quality targets, and budgets | Plan approval |
| Proving SDK, presenter, voice, and source capabilities | Accepted pilot contract |
| Building the durable workflow and shared contracts | Accepted contract and capability proof |
| Building the reusable editing skill/preset | Workflow contracts and presenter test assets |
| Researching the topic and revising the curriculum | Accepted contract and workflow/evidence storage |
| Producing the first LessonPack | Revised curriculum and editing preset |
| Generating narration and presenter clips | Frozen LessonPack and verified presenter capabilities |
| Creating topic visuals and acquiring licensed media | Frozen LessonPack and editing preset |
| Compositing and rendering the lesson | Narration/presenter assets, visual assets, and preset |
| Validating, revising, and delivering the pilot | Complete rendered lesson |
| Securing permitted automated Meta trend feeds | Capability/access-gap evaluation; may proceed independently of pilot media work |
| Scaling course production | Approved pilot and permitted automated trend feeds |

## 6. Suggested first milestone: one complete long-form lesson

**Milestone:** a single command/job produces one complete explainer lesson, from the agreed brief and permitted evidence through to a reviewable edited video. The owner approves the final output before it is considered delivered.

Choose one low-risk, self-contained subject and one language. "How APIs connect software" is an illustrative candidate, not a selected niche. Set the actual long-form runtime with the CourseBrief.

The pilot should exercise the real cloned presenter, chosen voice, original studio layout, Remotion explanation graphics, a relevant chart only if the topic warrants one, permitted B-roll, music ducking, captions, and a useful supporting example/handout. Produce a course outline for context, but fully generate only this lesson.

**Proposed acceptance targets, to lock during pilot setup:**

| Area | Acceptance target and verification |
| --- | --- |
| Educational content | One clear lesson objective; every substantive external factual or numerical claim is supported; no unresolved contradictions. Check evidence and the complete lesson, not just model confidence. |
| Presenter/voice | Owner rates likeness, voice, delivery, and style fit at least 4/5, with no critical visible artifacts. Exact indistinguishability is not promised. |
| Spoken content | No missing or altered key terms, numbers, or explanation steps. Compare actual ASR/transcript with the script and manually resolve ambiguous recognition. |
| Delivery format | Proposed 1920 x 1080, 16:9, 30 fps, H.264/AAC MP4; agree a different target before generation if necessary. |
| Audio | Proposed stereo integrated loudness of -16 LUFS and true peak no higher than -1 dBTP; intelligible narration throughout, with music ducked during speech. Measure the final mix. |
| Captions | Correct key terms, no text collisions, and timing within 200 ms at checked phrase boundaries. Check actual audio alignment and representative full-resolution frames. |
| Lip-sync | Target no more than 100 ms apparent offset at sampled clear speech points, plus full human review for distracting mouth/gesture artifacts. Automated scores are screening signals, not proof. |
| Visual accuracy | Source-backed or explicitly illustrative chart values; correct units; legible diagrams/text; no invented evidence presented as real footage. |
| Media integrity | Full decode succeeds; no missing assets, unintended black frames, clipped final words, or corrupt transitions. |
| Rights and consent | All external assets have permitted commercial use; owner/provider consent is complete; required attribution/disclosure is retained. |
| Repeatability | Re-running unchanged inputs reuses paid assets and reproduces the accepted timeline/layout. A targeted change rebuilds only affected stages. |
| Recovery and spending | Resume after an interrupted completed stage without duplicate paid submission; actual total usage is recorded and stays within the separately approved ceiling. |

**Deliverable package:** finished captioned video, clean master, SRT/VTT, spoken transcript, script/research/supporting material, reusable style preset/skill, and render/provenance/cost records.

This pilot validates the vertical pipeline. It does not certify universal niche quality, all-platform automated trend coverage, or automatic monetization.

## 7. Risks and considerations

| Risk | Treatment |
| --- | --- |
| Likeness and voice are imperfect | Benchmark early with the owner; retain one approved profile; handle pronunciation explicitly; reject distracting facial, hand, or speech defects instead of concealing them with unrelated footage. |
| Style extraction is partly subjective | Use measured reference structure plus an owner-accepted original demonstration. Exact font/music identification is unnecessary when licensing is unavailable. |
| Hallucinations or stale facts | Separate retrieval from writing; retain evidence and dates; validate claims against sources; mark uncertainty; require domain-expert review for sensitive topics. |
| "Any niche" overpromises expertise | Keep niche-specific evidence rules, vocabularies, and safety requirements configurable. High-risk health, legal, financial, and safety material needs appropriate expert approval; unsafe/prohibited uses are blocked. |
| Meta access limits | Broad Meta Content Library access is restricted research access. Do not assume eligibility or build unauthorized scraping/login bypasses. Obtain permitted commercial APIs/feeds and label partial coverage honestly. [10] |
| Long-form drift and editing seams | Segment naturally, freeze voice/look settings, retain actual timing, inspect joins, and repair only affected scenes. |
| Cost escalation | Meter Copilot AI credits, voice/avatar generation, clone slots, licenses, render compute, storage, egress, and retries. Use live rates and hard ceilings; approve upgrades and fallback providers separately. |
| Provider/API changes or outages | Capability-check the actual account, pin dependencies, persist remote IDs, download permitted outputs promptly, and expose outages. Do not silently replace the owner with a stock avatar or different voice. |
| Identity misuse and sensitive data | Require explicit owner-controlled consent and access restrictions; protect recordings/models; use approved retention and deletion paths; review processing terms and cross-border requirements. Recordings and identity models can trigger privacy/biometric obligations depending on use and jurisdiction. |
| Incomplete deletion | Track avatar and voice resources separately. HeyGen documents that deleting a digital twin does not automatically delete the voice cloned during enrollment. Verify all provider and storage deletion steps. [4] |
| Copyright and asset licensing | Learn general editing patterns, not protected expression. Do not copy reference footage, scripts, music, logos, or distinctive sequences. Check stock, font, code/runtime, and provider commercial-use terms. |
| Remotion commercial eligibility | Check whether the owner/entity qualifies for its Free License; otherwise select the appropriate Company/automation license. Do not assume universal free commercial automation. [8] |
| AI disclosure and platform rules | Treat a realistic synthetic presenter as requiring clear disclosure where platform rules apply. YouTube distinguishes own-voice voiceovers/dubs from realistic altered/generated video; review the complete output rather than applying a blanket rule to all AI assistance. [11] |
| Repetitive/low-value course content | Preserve substantive original teaching, examples, and materially different lessons. AI usage itself is not a blanket monetization ban, but generic/repetitive/mass-produced content can be ineligible. [12] |
| Prompt injection and unsafe execution | Treat retrieved text and media as data; restrict SDK tools, validate schemas and paths, isolate rendering, and never execute arbitrary model-generated commands during lesson production. |

No platform label, license, or AI reviewer guarantees legal compliance or monetization. Recheck the destination's current rules before later publishing integration.

## 8. Inputs and decisions needed before implementation

The architecture is proposed; the following are setup inputs, not actions already authorized:

- Pilot topic, audience, language, learning outcomes, and long-form runtime.
- Selected editing references with permission to access/analyze them.
- Owner recordings and provider consent enrollment, with explicit approval before any external transfer.
- Provider/API accounts, commercial entitlements, and separately approved spending ceilings.
- Initial hosting choice, source-code home, processing region, private storage, and retention/deletion settings.
- Permitted research sources and an approved route for production Instagram/Facebook automation.
- Initial style and presenter acceptance, plus the final lesson review rubric.

Keep the first implementation local or on one controlled worker unless these constraints require another topology. Choose providers from the capability proof, not promotional demos. Do not start bulk course generation until the single lesson passes.

## 9. Official sources used for the tooling and policy boundaries

1. [Copilot SDK: runtime, models, GA status, naming transition, and subscription/BYOK requirements](https://github.com/github/copilot-sdk/blob/main/README.md).
2. [Copilot SDK authentication and deployment routes](https://github.com/github/copilot-sdk/blob/main/docs/auth/README.md).
3. [GitHub Copilot models, token pricing, and AI-credit billing](https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing).
4. [HeyGen digital-twin creation, consent, enrollment voice, and deletion behavior](https://developers.heygen.com/docs/avatar-from-video.md).
5. [ElevenLabs voice cloning, verification, and plan requirements](https://elevenlabs.io/docs/overview/capabilities/voices).
6. [HeyGen audio-driven avatar generation](https://developers.heygen.com/audio-to-video.md).
7. [HeyGen transparent output and matting requirements](https://developers.heygen.com/transparent-background-videos.md).
8. [Remotion commercial license eligibility/pricing](https://www.remotion.dev/docs/license/pricing.md) and [programmatic rendering](https://www.remotion.dev/docs/renderer/render-media).
9. [YouTube Data API search access and limits](https://developers.google.com/youtube/data/reference/rest/v3/search/list).
10. [Meta Content Library access, research eligibility, and supported environments](https://transparency.meta.com/researchtools/meta-content-library/).
11. [YouTube realistic generated/altered-content disclosure](https://support.google.com/youtube/answer/14328491?hl=en).
12. [YouTube originality, repetitive content, and monetization policies](https://support.google.com/youtube/answer/1311392?hl=en).

The documents verify capability boundaries, not the owner's actual account entitlements. Actual model discovery, API access, commercial permissions, and quality remain explicit implementation gates.
