import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { MediaConsentSchema } from "../src/contracts/media-consent.js";
import { parseContract, safeParseContract } from "../src/contracts/registry.js";
import { LESSON_RENDER_MEDIA_KIND, PLACEHOLDER_LABEL, createLessonRenderMediaJob, dryRunMedia, lessonRenderMediaJob, type MediaDependencies } from "../src/jobs/lesson-render-media.js";
import { buildTtsBeats } from "../src/lesson/storyboard.js";
import { describeReview } from "../src/ledger/review.js";
import { runJob } from "../src/ledger/runner.js";
import { ELEVENLABS_VOICE_ID, alignWords, estimateNarration, synthesizeNarration, type HttpFetch } from "../src/media/elevenlabs.js";
import { checkPaidCall, readSpend, reserveSpend } from "../src/media/gate.js";
import { estimatePresenter, heygenProvider } from "../src/media/presenter.js";
import { fakeKit, fakeMachine, LESSON_DIR, plan, readJson } from "./lesson-render-fakes.js";
import { fakeClock, openTestStudio, tempDir } from "./helpers.js";
import { pkg } from "./lesson-render-fakes.js";

const ELEVEN_KEY = "el-test-key-1234567890";
const HEYGEN_KEY = "hg-test-key-1234567890";
const beats = buildTtsBeats(pkg, plan);
const totalCharacters = beats.reduce((sum, beat) => sum + beat.text.length, 0);

const consent = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: "media-consent.v1",
  consentId: "owner-consent-1",
  owner: { name: "The Owner" },
  confirmedAt: "2026-11-15T00:00:00.000Z",
  voice: { provider: "elevenlabs", voiceId: ELEVENLABS_VOICE_ID, relationship: "own" },
  confirmations: { voiceIsOwnOrLicensed: true, consentToCloneLikeness: true, consentToPublishAiGeneratedContent: true },
  aiDisclosure: { label: "AI-generated presenter" },
  budget: { currency: "USD", ceilingCents: 2500 },
  ...overrides,
});

const profile = (ready: boolean) => ({
  schemaVersion: "presenter-profile.v1",
  presenterId: "owner",
  displayName: "The Owner",
  identityVerification: ready ? { state: "verified", verifiedAt: "2026-11-15T00:00:00.000Z", providerReference: "heygen-consent-accepted-grp1" } : { state: "not-started" },
  appearance: ready ? { provider: "heygen", state: "ready", providerAvatarId: "look-123" } : { provider: "heygen", state: "not-enrolled" },
  voice: { provider: "elevenlabs", state: "not-enrolled" },
});

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

/** ElevenLabs and HeyGen as they answer, entirely in memory: 10 ms of audio per character, timed per character. */
function fakeProviders(msPerChar = 10) {
  const calls: Call[] = [];
  const fetch: HttpFetch = async (url, init) => {
    const headers = { ...((init?.headers ?? {}) as Record<string, string>) };
    const body = typeof init?.body === "string" ? init.body : init?.body === undefined || init.body === null ? "" : "[binary]";
    calls.push({ url, method: init?.method ?? "GET", headers, body });
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
    if (url.includes("/v1/text-to-speech/")) {
      const { text } = JSON.parse(body) as { text: string };
      return json({
        audio_base64: Buffer.alloc(text.length * msPerChar * 48).toString("base64"),
        alignment: { characters: [...text], character_start_times_seconds: [...text].map((_, i) => i * (msPerChar / 1000)), character_end_times_seconds: [...text].map((_, i) => (i + 1) * (msPerChar / 1000)) },
      });
    }
    if (url.endsWith("/v3/assets")) return json({ data: { asset_id: "asset-1" } });
    if (url.endsWith("/v3/videos") && init?.method === "POST") return json({ data: { video_id: "vid-1" } });
    if (url.endsWith("/v3/videos/vid-1")) {
      const polls = calls.filter((call) => call.url.endsWith("/v3/videos/vid-1")).length;
      return json({ data: polls < 2 ? { status: "processing" } : { status: "completed", video_url: "https://cdn.example/vid-1.mp4", duration: 400 } });
    }
    if (url === "https://cdn.example/vid-1.mp4") return new Response(Buffer.from("MP4 presenter clip"));
    return json({ error: "unexpected" }, 404);
  };
  return { fetch, calls, paid: () => calls.filter((call) => !call.url.startsWith("https://cdn.example")) };
}

describe("media consent contract", () => {
  it("does not parse the shipped template until the owner confirms", () => {
    const template = readJson(path.resolve(import.meta.dirname, "..", "examples", "media-consent.template.json"));
    assert.equal(safeParseContract("media-consent", template).ok, false);
    const confirmed = { ...(template as object), confirmations: { voiceIsOwnOrLicensed: true, consentToCloneLikeness: true, consentToPublishAiGeneratedContent: true } };
    assert.equal(safeParseContract("media-consent", confirmed).ok, true);
    assert.equal(safeParseContract("presenter-profile", readJson(path.resolve(import.meta.dirname, "..", "examples", "presenter-profile.template.json"))).ok, true);
  });

  it("accepts a filled record and defaults the budget to 2,500 cents", () => {
    const parsed = parseContract("media-consent", consent({ budget: { currency: "USD" } }));
    assert.equal(parsed.budget.ceilingCents, 2500);
  });

  it("rejects a template whose confirmations are not true", () => {
    const result = safeParseContract("media-consent", consent({ confirmations: { voiceIsOwnOrLicensed: false, consentToCloneLikeness: true, consentToPublishAiGeneratedContent: false } }));
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.issues.length, 2);
    assert.equal(MediaConsentSchema.safeParse(consent({ aiDisclosure: { label: "AI" } })).success, false);
  });
});

describe("the paid-call gate", () => {
  const setup = (record: unknown) => {
    const dir = tempDir("gate-");
    const consentFile = path.join(dir, "consent.json");
    if (record !== undefined) writeFileSync(consentFile, JSON.stringify(record));
    return { consentFile, spendFile: path.join(dir, "spend.json") };
  };

  it("fails closed without consent, without the key, and when the estimate exceeds what is left", () => {
    const base = { provider: "elevenlabs" as const, env: { ELEVENLABS_API_KEY: ELEVEN_KEY }, estimateCents: 100 };
    const none = setup(undefined);
    assert.equal(checkPaidCall({ ...base, ...none }).ok, false);

    const filled = setup(consent());
    const noKey = checkPaidCall({ ...base, ...filled, env: {} });
    assert.equal(!noKey.ok && noKey.code, "key-missing");
    assert.equal(checkPaidCall({ ...base, ...filled }).ok, true);

    reserveSpend(filled.spendFile, { provider: "heygen", cents: 2450, note: "earlier", at: new Date() });
    const over = checkPaidCall({ ...base, ...filled });
    assert.equal(!over.ok && over.code, "budget-exceeded");
    assert.equal(readSpend(filled.spendFile).totalCents, 2450);
  });

  it("never puts the key in a message", () => {
    const filled = setup(consent({ budget: { currency: "USD", ceilingCents: 1 } }));
    const result = checkPaidCall({ provider: "elevenlabs", ...filled, env: { ELEVENLABS_API_KEY: ELEVEN_KEY }, estimateCents: 50 });
    assert.equal(JSON.stringify(result).includes(ELEVEN_KEY), false);
  });
});

describe("the ElevenLabs narration adapter", () => {
  it("estimates cost from the character count", () => {
    const estimate = estimateNarration([{ beatId: "a", text: "x".repeat(2000) }], 30);
    assert.deepEqual([estimate.characters, estimate.estimatedCents], [2000, 60]);
  });

  it("aligns the frozen words to the provider's per-character timing, and refuses timing that does not fit", () => {
    const text = "Hello brave world";
    const alignment = { characters: [...text], character_start_times_seconds: [...text].map((_, i) => i * 0.1), character_end_times_seconds: [...text].map((_, i) => (i + 1) * 0.1) };
    assert.deepEqual(alignWords(text, alignment, 1000).map((word) => [word.text, word.startMs, word.endMs]), [["Hello", 1000, 1500], ["brave", 1600, 2100], ["world", 2200, 2700]]);
    assert.throws(() => alignWords("shorter", alignment, 0), /cannot be aligned/);
  });

  it("uses the owner's voice, sends the key only as a header, lays holds and pauses on the timeline, and caches each beat", async () => {
    const providers = fakeProviders();
    const cache = new Map<string, { pcm: Buffer; alignment: never }>();
    const options = {
      apiKey: ELEVEN_KEY,
      fetch: providers.fetch,
      beats: [{ beatId: "b1", text: "One two.", holdMs: 500 }, { beatId: "b2", text: "Three." }],
      language: "en",
      pauseMs: 300,
      cache: { read: (key: string) => cache.get(key), write: (key: string, value: { pcm: Buffer; alignment: never }) => void cache.set(key, value) },
    };
    const first = await synthesizeNarration(options);
    assert.ok(providers.calls.every((call) => call.url.includes(`/v1/text-to-speech/${ELEVENLABS_VOICE_ID}/with-timestamps`) && call.headers["xi-api-key"] === ELEVEN_KEY && !call.url.includes(ELEVEN_KEY) && !call.body.includes(ELEVEN_KEY)));
    assert.deepEqual(first.words.beats.map((beat) => [beat.beatId, beat.startMs]), [["b1", 0], ["b2", 80 + 500 + 300]]);
    assert.equal(first.words.durationMs, 880 + 60);
    assert.equal(first.characters, 14);
    assert.equal(first.wav.subarray(0, 4).toString("ascii"), "RIFF");

    await synthesizeNarration(options);
    assert.equal(providers.calls.length, 2);
  });
});

describe("the HeyGen presenter adapter", () => {
  it("uploads the audio, creates the avatar video from the enrolled look, polls and downloads", async () => {
    const providers = fakeProviders();
    const provider = heygenProvider({ apiKey: HEYGEN_KEY, avatarId: "look-123", fetch: providers.fetch, sleep: async () => {} });
    const clip = await provider.generate({ audio: Buffer.from("wav"), mediaType: "audio/wav", durationSeconds: 400 });
    assert.equal(Buffer.from(clip.video).toString(), "MP4 presenter clip");
    assert.equal(clip.providerRef, "vid-1");
    assert.deepEqual(providers.paid().map((call) => `${call.method} ${new URL(call.url).pathname}`), ["POST /v3/assets", "POST /v3/videos", "GET /v3/videos/vid-1", "GET /v3/videos/vid-1"]);
    assert.ok(providers.paid().every((call) => call.headers["x-api-key"] === HEYGEN_KEY));
    assert.deepEqual(JSON.parse(providers.calls[1]?.body ?? "{}"), { type: "avatar", avatar_id: "look-123", audio_asset_id: "asset-1", aspect_ratio: "16:9", resolution: "1080p", title: "AI Course Studio presenter clip" });
    assert.equal(estimatePresenter(400, 7).estimatedCents, 2800);
  });
});

function harness(options: { consent?: unknown; profile?: unknown; env?: NodeJS.ProcessEnv; requireReal?: boolean } = {}) {
  const studio = openTestStudio(fakeClock());
  const machine = fakeMachine();
  const providers = fakeProviders(70);
  const dir = tempDir("media-");
  const consentFile = path.join(dir, "consent.json");
  const profileFile = path.join(dir, "presenter-profile.json");
  if (options.consent !== null) writeFileSync(consentFile, JSON.stringify(options.consent ?? consent()));
  writeFileSync(profileFile, JSON.stringify(options.profile ?? profile(true)));
  const workDir = path.join(dir, "work");
  const spendFile = path.join(dir, "spend.json");
  const env = options.env ?? { ELEVENLABS_API_KEY: ELEVEN_KEY, HEYGEN_API_KEY: HEYGEN_KEY };
  const job = createLessonRenderMediaJob(studio, {
    lessonDir: LESSON_DIR,
    jobId: "lesson-real",
    kitDir: fakeKit(),
    workDir,
    consentFile,
    presenterProfileFile: profileFile,
    spendFile,
    homeDir: dir,
    requireReal: options.requireReal ?? false,
  });
  const deps: MediaDependencies = { run: machine.run, fetch: providers.fetch, env, sleep: async () => {} };
  return { studio, machine, providers, job, workDir, spendFile, env, definition: lessonRenderMediaJob(deps) };
}

const sourceFile = (workDir: string, name: string): string => path.join(workDir, "source", name);

describe("the dry run", () => {
  it("costs nothing: counts the characters, estimates the bill, reports what is missing and calls no provider", () => {
    const { studio, job, providers, workDir } = harness({ env: {} });
    const report = dryRunMedia(studio, job, {}, new Date("2026-11-15T00:00:00Z"));
    assert.equal(report.characters, totalCharacters);
    assert.equal(report.narrationCents, Math.ceil((totalCharacters * 30) / 1000));
    assert.equal(report.consent, "valid");
    assert.deepEqual(report.keys, { ELEVENLABS_API_KEY: false, HEYGEN_API_KEY: false });
    assert.equal(report.ceilingCents, 2500);
    assert.equal(providers.calls.length, 0);
    assert.equal(existsSync(path.join(workDir, "media", "dry-run.json")), true);
  });
});

describe("the lesson-render-media job", () => {
  it("falls back to the labelled placeholders, with no provider call, until a dry run has been done", async () => {
    const { studio, definition, providers, machine, workDir } = harness();
    const summary = await runJob(studio, definition, "lesson-real");
    assert.equal(summary.state, "awaiting-review");
    assert.equal(providers.calls.length, 0);
    assert.deepEqual(machine.kitCommands(), ["tts", "music", "plan", "render", "check"]);
    const editInput = readJson(sourceFile(workDir, "edit-input.json")) as { origin: string; presenter: { mode: string; label: string } };
    assert.deepEqual([editInput.origin, editInput.presenter.mode, editInput.presenter.label], ["illustrative-sample", "placeholder", PLACEHOLDER_LABEL]);
    const view = describeReview(studio, definition, "lesson-real");
    const manifestItem = view.review?.manifest.items.find((item) => item.name === "artifact-manifest");
    const manifest = studio.artifacts.readJson(manifestItem?.artifactId ?? "") as { origin: string; note: string };
    assert.equal(manifest.origin, "illustrative-sample");
    assert.match(manifest.note, /voice: No dry run/);
    assert.match(manifest.note, /presenter: The narration is the placeholder voice/);
  });

  it("stops before anything happens when the real voice and presenter are required but the key is missing", async () => {
    const { studio, definition, providers, job, env } = harness({ requireReal: true, env: {} });
    dryRunMedia(studio, job, env, new Date());
    const summary = await runJob(studio, definition, "lesson-real");
    assert.equal(summary.state, "needs-setup");
    assert.equal(providers.calls.length, 0);
    assert.equal(readSpend(path.join(path.dirname(String(job.input && (job.input as { spendFile: string }).spendFile)), "spend.json")).totalCents, 0);
  });

  it("falls back when the consent file is missing, or the budget is too small, without calling a provider", async () => {
    for (const options of [{ consent: null }, { consent: consent({ budget: { currency: "USD", ceilingCents: 1 } }) }]) {
      const { studio, definition, providers, job, env } = harness(options);
      dryRunMedia(studio, job, env, new Date());
      const summary = await runJob(studio, definition, "lesson-real");
      assert.equal(summary.state, "awaiting-review");
      assert.equal(providers.calls.length, 0);
    }
  });

  it("makes the whole lesson with the real voice and presenter and holds it as a new revision for the review gate", async () => {
    const { studio, definition, providers, machine, job, env, workDir, spendFile } = harness({ consent: consent({ budget: { currency: "USD", ceilingCents: 10_000 } }) });
    dryRunMedia(studio, job, env, new Date());
    assert.equal(providers.calls.length, 0);

    const summary = await runJob(studio, definition, "lesson-real");
    assert.equal(summary.state, "awaiting-review", JSON.stringify(summary.steps));
    assert.deepEqual(summary.steps.map((step) => [step.name, step.disposition]), [["plan", "executed"], ["narrate", "executed"], ["presenter", "executed"], ["render", "executed"], ["check", "executed"]]);
    assert.deepEqual(machine.kitCommands(), ["music", "plan", "render", "check"]);
    assert.equal(providers.calls.filter((call) => call.url.includes("/v1/text-to-speech/")).length, beats.length);

    const editInput = readJson(sourceFile(workDir, "edit-input.json")) as { origin: string; presenter: { mode: string; clipPath: string; label: string } };
    assert.deepEqual(editInput.presenter, { mode: "clip", clipPath: "presenter.mp4", label: "AI-generated presenter" });
    assert.equal(editInput.origin, "derived");
    assert.equal(readFileSync(sourceFile(workDir, "presenter.mp4"), "utf8"), "MP4 presenter clip");

    const spent = readSpend(spendFile).totalCents;
    assert.ok(spent > 0 && spent <= 10_000, `spent ${spent}`);

    const view = describeReview(studio, definition, "lesson-real");
    assert.deepEqual(view.blockers, []);
    assert.equal(view.review?.state, "pending");
    const manifestItem = view.review?.manifest.items.find((item) => item.name === "artifact-manifest");
    const manifest = studio.artifacts.readJson(manifestItem?.artifactId ?? "") as { origin: string; aiDisclosure: string; voice: string; artifacts: { name: string; origin: string; artifactId: string }[] };
    assert.deepEqual([manifest.origin, manifest.aiDisclosure, manifest.voice], ["derived", "AI-generated presenter", "elevenlabs"]);
    assert.ok(manifest.artifacts.some((entry) => entry.name === "presenter-clip" && entry.origin === "provider-generated"));
    assert.equal(studio.artifacts.require(manifest.artifacts.find((entry) => entry.name === "narration")?.artifactId ?? "").provider?.name, "elevenlabs");

    // No key is stored in the ledger, the artifacts or the work folder.
    const everything = JSON.stringify(studio.db.prepare("SELECT * FROM events").all()) + readFileSync(spendFile, "utf8") + readFileSync(sourceFile(workDir, "edit-input.json"), "utf8");
    assert.equal(everything.includes(ELEVEN_KEY) || everything.includes(HEYGEN_KEY), false);
    assert.equal(job.kind, LESSON_RENDER_MEDIA_KIND);
  });

  it("uses the real voice but a labelled placeholder presenter when the presenter's identity is not verified, and never calls HeyGen", async () => {
    const { studio, definition, providers, job, env, workDir } = harness({ profile: profile(false) });
    dryRunMedia(studio, job, env, new Date());
    const summary = await runJob(studio, definition, "lesson-real");
    assert.equal(summary.state, "awaiting-review");
    assert.equal(providers.calls.some((call) => call.url.includes("heygen")), false);
    assert.equal(providers.paid().every((call) => call.url.includes("/v1/text-to-speech/")), true);
    const editInput = readJson(sourceFile(workDir, "edit-input.json")) as { presenter: { mode: string } };
    assert.equal(editInput.presenter.mode, "placeholder");
  });
  it("keeps the real voice but uses the labelled placeholder presenter when the clip would not fit what is left of the budget", async () => {
    const { studio, definition, providers, job, env, workDir } = harness();
    dryRunMedia(studio, job, env, new Date());
    const summary = await runJob(studio, definition, "lesson-real");
    assert.equal(summary.state, "awaiting-review");
    assert.equal(providers.calls.some((call) => call.url.endsWith("/v3/videos")), false);
    assert.equal((readJson(sourceFile(workDir, "edit-input.json")) as { presenter: { mode: string } }).presenter.mode, "placeholder");
    const presenter = studio.ledger.findStep("lesson-real", "presenter");
    assert.match(JSON.stringify(studio.artifacts.readJson(presenter?.outputArtifactId ?? "")), /media budget/);
  });
});