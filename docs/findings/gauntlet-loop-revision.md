# Plan revision: build the course system with the gauntlet-loop skill

**Status: awaiting your approval. Nothing is implemented. The implementation session is on hold, and the repository trust decision is still with you.**

This revises the earlier plan. Where the two differ, this document governs the build order and the quality gates. Everything not mentioned here stays in force: consent rules for your likeness and voice, your final approval of every lesson, hosted presenter providers with separately approved costs, labeled limited Instagram/Facebook samples for the pilot (permitted automated feeds before scaling), and long-form first with short-form extension points.

## 1. My understanding of the skill

Please confirm or correct this before anything runs.

- **It writes a prompt; it does not do the work.** For one goal it returns one short, paste-ready prompt (about 120 to 180 words) and then says "I can run this here." If you say run it, the current agent becomes the lead and follows that prompt; otherwise the prompt goes into a fresh session. The technique is Matt Shumer's; the skill packages it. [1][2][3]
- **The bar is the whole trick.** It uses your reference as the bar, or offers two or three candidate bars and waits for your pick before writing anything. A bar must be *named* (a specific thing), *fetchable* (the critic can actually open, screenshot, read or run it) and *comparable* (a judge can pick between ours and theirs). It prefers the hardest bar the agent can genuinely reach, and adds a measurable half (a number) when one exists. [1]
- **What the prompt makes the agent do.** Get the real bar first. Split the work into the smallest pieces that can be judged alone. For each piece, run a builder and a separate, harsh critic with fresh context. The critic inspects the real output, compares it with the bar blind (labels stripped), picks A or B with no scores, and names the single biggest remaining gap. The builder fixes it. Repeat per piece until the critic picks ours. Keep a live progress page. [1][2]
- **Exit.** Ours wins the blind comparison, or you stop the run. Never a round count. [2]
- **What stays out of the prompt.** Architecture, file layout, decomposition, stack choices and round counts are left to the agent. A cost ceiling appears only if you name one ("no default cap"). Tool names appear only if the goal needs them. [1]
- **Known failure modes.** A vague bar (the most common), a builder judging its own work, a soft or scored critic, a fixed round count, over-specifying. [1][2]
- **Portability.** `/loop` and `ultracode` are Claude Code features. Here the last two lines become: "Keep looping until the critic picks ours. Run the builders and critics as parallel subagents." Copilot loads skills from `.github/skills`, `.claude/skills` or `.agents/skills` in a repository (or `~/.copilot/skills` personally). The skill is CC BY 4.0, so it must be credited to Jay E at RoboNuggets, with the technique credited to Matt Shumer. [1][2][5]

## 2. What the technique's own showcase teaches

The original author's repository (a game built with this exact prompt) reports its result candidly, and it changes how I will use the loop. [4]

| Finding in that repository | What I will do differently |
| --- | --- |
| The target was not reached. In blind A/B, every critic in every round picked the real reference; scores rose from 3.59 to 5.05 out of 10. | Choose bars our pipeline can plausibly reach (a strong solo educator's lesson, not a large studio production). Treat "critic picks ours" as a goal that may never be met, and add check-in triggers (section 3.4). |
| Parallel fan-out over coupled subsystems made frame-ruining defects worse (60 to 47 to 66). One sequential owner per coupled concern cut them (66 to 26). | Fan out only independent pieces. Timeline, audio mix, captions and presenter layout are one coupled system, so they get one owner, worked in sequence. |
| Captures were not reproducible until each shot was isolated and rendered with a fixed frame budget. | Build the comparison harness first: deterministic Remotion renders, identical frame and time sampling for ours and the bar, and anonymised, order-randomised pairs prepared by the lead so critics never see the key. |
| The most valuable result came from an agent contradicting its own brief: critics kept saying "untextured" while the real cause was elsewhere. | Treat critic complaints as symptoms. Require a measurement before acting on one. |

## 3. How I will use it for this system

### 3.1 Interpretation

The skill is the **build-time quality engine**: it is how the pieces of the system get built and tuned. The finished pipeline stays deterministic. The reusable preset is applied automatically to each new lesson, with no open-ended model loop per lesson. A light blind-check gate before your review could be added later; it is not part of this revision.

### 3.2 One bar per loop

No single reference exists for "a whole autonomous course system", so one giant prompt cannot pass the skill's bar test. I will run four separate loops, each in a fresh session with its own bar, and test (rather than loop) the plumbing, which has nothing comparable to judge against.

| Track | Bar | Measurable half | Paid media | Waiting on |
| --- | --- | --- | --- | --- |
| Plumbing: contracts, job ledger, Copilot SDK probe, CLI | None. Tests, type-check and one adversarial code review. | Test pass rate; resume and reuse behaviour | None | Approval and repository trust |
| **Loop 1: studio edit kit** (Remotion layouts, typography, transitions, captions, music and mix, reusable graphics components, an editing skill and preset) | **Your reference videos**, supplied as local files. This satisfies the skill's bar step. | Shot-length distribution, caption timing, loudness, palette and type metrics. The preset must also win, unchanged, on a second unseen clip. | None (a stand-in presenter clip you supply or a licensed one) | Plumbing, and your references |
| **Loop 2: course design** (guidelines, details, curriculum, trend-informed revision) | A named, published course outline in your niche. I offer two or three candidates once you pick the niche. | Every lesson maps to an outcome; no gaps or duplicates; every trend claim has a dated source and a coverage label | None (YouTube API free quota) | Plumbing, your niche, and your bar pick |
| **Loop 3: lesson content** (research, script, transcript, supporting material, storyboard) | A named, published explainer on a comparable topic (candidates offered) | Claim-to-source coverage; reading level; runtime | None | Loops 1 and 2 (the storyboard uses the kit's scene types) |
| **Loop 4: finished lesson** (graphics, presenter integration, edit, captions, audio) | A named professional lesson of similar length and format (candidates offered). Judged by piece, with presenter realism excluded from the A/B, because clone versus human would decide it every time. | Loudness and true peak, caption timing, lip-sync offset, full decode | Avatar and voice generation, only within a ceiling you name | Loops 1 and 3, and the presenter proof |
| Presenter likeness and voice | Not a gauntlet loop. You are the judge; the bar is your own real footage. | Provider checks, lip-sync offset, transcription error rate | Yes, gated | Your explicit enrollment consent |

Loops 1 and 2 are independent and can run in parallel in separate worktrees.

### 3.3 Updated order of work

1. **Approval and trust (you).** Approve this revision and decide the repository trust card.
2. **Skill install and plumbing (one session).** Copy the skill verbatim into the repository's `.github/skills/gauntlet-loop/` with an attribution notice (source, authors, CC BY 4.0), confirm a fresh session can discover it, and build the contracts, job ledger, Copilot SDK probe and CLI with tests. Installing is for repeatability; a loop can also run from an issued prompt without it.
3. **Your inputs, one at a time:** pilot niche and topic, reference videos, spending ceilings (section 4).
4. **Bar step.** I run the skill's bar step. Loop 1 uses your references. For Loops 2 to 4 I offer two or three named, fetchable, comparable candidates each, you pick, then I write each prompt as the skill specifies and offer to run it.
5. **Loops 1 and 2 in parallel, then Loop 3.**
6. **Capability proof (gated).** Unchanged from the earlier plan: Copilot SDK model discovery, then provider enrollment and voice only with your explicit consent and approved cost. It can run alongside Loops 1 to 3; Loop 4 waits for it.
7. **Loop 4**, then **your approval of the exact lesson revision.** Scaling follows the approved pilot, which then becomes the in-house bar for later lessons' consistency checks.

### 3.4 Controls around the loops

**Kept outside the prompts**, so they stay short as the skill requires, and passed in each session's kickoff: no uploads of your recordings, enrollment or paid generation without separate approval; no secrets in chat; compare against bars but never copy them; use bars only as local files you supply or by live viewing, never by downloading or scraping platform videos; nothing is published.

**Spend.** Loops fan out several agents across many rounds and are token-heavy. The skill adds a ceiling only if you name one, so I need yours: one for Copilot AI credits per loop and one for paid avatar and voice media. I also recommend a GitHub AI-credits budget with "stop usage when budget limit is reached" as a hard backstop. [6] Local session usage records include tokens and AI units, so I can report each loop's usage; I will confirm they populate for child sessions before relying on them.

**Check-in triggers (my addition, not exits).** I pause the run and ask you to continue, change the bar, or accept the best version when the same "biggest remaining gap" repeats across rounds, when usage reaches an agreed share of the ceiling, or when critics keep picking the bar after the measurable half is met. The exit stays as the skill defines it: the critic picks ours, or you call it.

**Evidence I require before reporting a win.** The skill's most common failure is an invented comparison, so a loop counts only if its progress page and logs show the real bar artifacts captured locally, anonymised side-by-side pairs, a pick and one named gap per piece, the measurements, round history and usage. I re-run a sample comparison with an independent critic before telling you it won.

**Limits to expect.** Critics see sampled frames, contact sheets and audio measurements, not motion or true lip-sync, so pacing and sync lean on the measurable half and your review. The progress page is a local page you can watch in the Browser canvas.

## 4. What I need from you, in order

1. Approval of this revision, and the repository trust decision, which only you can make from the trust card.
2. Your pilot niche, topic, audience, language and target runtime.
3. Where your reference videos are (local files).
4. Spending ceilings: Copilot AI credits per loop, and paid avatar and voice media.
5. Your pick among the bars I offer for Loops 2 to 4.

## 5. Draft Loop 1 prompt (superseded)

Superseded by `gauntlet-loop-prompts.md`, which holds the issued Loop 1 prompt and the other three. The one-owner rule shown below moved into the kickoff controls, because the skill leaves decomposition to the agent. The original draft is kept for reference.

Written to the skill's template with the portable last line and one addition, the sentence about dependent pieces, which the showcase evidence supports. The reference folder is a placeholder until you supply it. There is no budget line because none is named and Loop 1 uses no paid media.

```text
Build a reusable Remotion editing kit that turns a presenter clip, script and graphics into a polished long-form lesson: pacing, transitions, typography, colour, layouts, captions, music and mix.

The bar is my reference videos in [reference folder]. Open the real files and compare directly, not against a description. Measure what can be measured, such as shot length, caption timing and loudness, on both.

Break this into the smallest pieces that can be improved and judged on their own. Pieces that depend on each other get one owner, worked in sequence. For each piece, fan out a builder and a separate critic with fresh context. The critic inspects the real render, puts it next to the matching reference clip blind with the labels stripped, says which is better, and names the single biggest remaining gap. Then it goes back to the builder.

The critic should be a harsh critic. Praise is not useful. If ours does not win, it keeps going.

Loop on each piece until the critic picks ours blind. Do not stop before that.

Keep a live progress page updating so I can watch.

Keep looping until the critic picks ours. Run the builders and critics as parallel subagents.
```

## 6. Sources

1. [gauntlet-loop SKILL.md](https://github.com/robonuggets/gauntlet-loop/blob/main/.claude/skills/gauntlet-loop/SKILL.md): the flow, bar tests, prompt template and rules.
2. [gauntlet-loop README](https://github.com/robonuggets/gauntlet-loop/blob/main/README.md): how it works, failure modes, exit condition, credits and CC BY 4.0 licence.
3. [Original gauntlet loop prompt](https://github.com/mshumer/Claude-of-Duty/blob/main/prompt.md) by Matt Shumer.
4. [Claude of Duty README](https://github.com/mshumer/Claude-of-Duty/blob/main/README.md): the honest assessment and process note.
5. [GitHub Docs: adding agent skills for Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills): skill locations and format.
6. [GitHub Copilot models and pricing](https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing): AI-credit billing and budgets.
