import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";
import { safeParseContract } from "../src/contracts/registry.js";
import { createLessonRenderMediaJob, dryRunMedia, lessonRenderMediaJob, type MediaDependencies } from "../src/jobs/lesson-render-media.js";
import { buildTtsBeats } from "../src/lesson/storyboard.js";
import { describeReview } from "../src/ledger/review.js";
import { runJob } from "../src/ledger/runner.js";
import { checkLocalVoice, checkPaidCall, readSpend } from "../src/media/gate.js";
import { VoiceboxSetupError, distributeWords, localVoiceboxUrl, synthesizeVoicebox, voicedRangeMs, wavToPcm16 } from "../src/media/voicebox.js";
import { pcm16ToWav } from "../src/media/wav.js";
import { fakeClock, openTestStudio, tempDir } from "./helpers.js";
import { LESSON_DIR, fakeKit, fakeMachine, plan, pkg, readJson } from "./lesson-render-fakes.js";

const PROFILE = "profile-test-1";
const RATE = 24_000;
const HEAD_MS = 100;
const TAIL_MS = 150;
const beats = buildTtsBeats(pkg, plan);

const consentV2 = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: "media-consent.v2",
  consentId: "owner-local-1",
  owner: { name: "The Owner" },
  confirmedAt: "2026-11-15T00:00:00.000Z",
  voice: { provider: "voicebox", voiceId: PROFILE, relationship: "own" },
  confirmations: { voiceIsOwnOrLicensed: true, consentToCloneLikeness: true, consentToPublishAiGeneratedContent: true },
  aiDisclosure: { label: "AI-generated voice" },
  ...overrides,
});

/** A tone with silence at both ends, so the true start and end of the voice are known exactly. */
function toneWav(voicedMs: number): Buffer {
  const total = Math.round(((HEAD_MS + voicedMs + TAIL_MS) / 1000) * RATE);
  const pcm = Buffer.alloc(total * 2);
  for (let index = Math.round((HEAD_MS / 1000) * RATE); index < total - Math.round((TAIL_MS / 1000) * RATE); index += 1) {
    pcm.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * index) / RATE)), index * 2);
  }
  return pcm16ToWav(pcm, RATE);
}

interface FakeVoicebox {
  url: string;
  requests: string[];
  generated: string[];
  profiles: Array<{ id: string; name: string }>;
  close(): Promise<void>;
}

/** A stand-in for Voicebox's documented local API: /profiles, /generate, /generate/{id}/status (SSE), /audio/{id}, /transcribe. */
async function fakeVoicebox(options: { msPerChar?: number; profiles?: Array<{ id: string; name: string }>; whisper?: boolean } = {}): Promise<FakeVoicebox> {
  const msPerChar = options.msPerChar ?? 40;
  const state: FakeVoicebox = { url: "", requests: [], generated: [], profiles: options.profiles ?? [{ id: PROFILE, name: "Owner voice" }], close: async () => {} };
  const readBody = (request: IncomingMessage): Promise<string> =>
    new Promise((resolve) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => resolve(Buffer.concat(chunks).toString("latin1")));
    });
  const server: Server = createServer(async (request, response) => {
    const url = request.url ?? "";
    state.requests.push(`${request.method} ${url}`);
    const json = (value: unknown, status = 200) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    if (request.method === "GET" && url === "/profiles") return json(state.profiles);
    if (request.method === "POST" && url === "/generate") {
      const body = JSON.parse(await readBody(request)) as { text: string; profile_id: string; language: string };
      if (!state.profiles.some((profile) => profile.id === body.profile_id)) return json({ detail: "Profile not found" }, 404);
      state.generated.push(body.text);
      return json({ id: `gen-${state.generated.length - 1}`, status: "generating" });
    }
    const status = /^\/generate\/gen-(\d+)\/status$/.exec(url);
    if (request.method === "GET" && status !== null) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(`data: ${JSON.stringify({ id: `gen-${status[1]}`, status: "generating", duration: 0, error: null })}\n\n`);
      response.end(`data: ${JSON.stringify({ id: `gen-${status[1]}`, status: "completed", duration: 1, error: null })}\n\n`);
      return;
    }
    const audio = /^\/audio\/gen-(\d+)$/.exec(url);
    if (request.method === "GET" && audio !== null) {
      response.writeHead(200, { "content-type": "audio/wav" });
      response.end(toneWav((state.generated[Number(audio[1])] as string).length * msPerChar));
      return;
    }
    if (request.method === "POST" && url === "/transcribe") {
      await readBody(request);
      if (options.whisper === false) return json({ detail: "model downloading" }, 202);
      const text = state.generated.at(-1) ?? "";
      const words = text.split(/\s+/).filter(Boolean);
      const each = (text.length * msPerChar) / 1000 / words.length;
      return json({ text, duration: 1, segments: [{ id: 0, start: 0, end: 1, text, words: words.map((word, index) => ({ word, start: HEAD_MS / 1000 + index * each, end: HEAD_MS / 1000 + (index + 1) * each })) }] });
    }
    return json({ detail: "Not Found" }, 404);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  state.url = `http://127.0.0.1:${port}`;
  state.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return state;
}

const closedPortUrl = async (): Promise<string> => {
  const server = await fakeVoicebox();
  const url = server.url;
  await server.close();
  return url;
};

const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean);
const frozenWords = beats.flatMap((beat) => wordsOf(beat.text));

describe("local voice consent (media-consent.v2)", () => {
  it("does not parse the shipped template until the owner confirms, and needs no budget for the local voice", () => {
    const template = readJson(path.resolve(import.meta.dirname, "..", "examples", "media-consent-v2.local-voice.template.json"));
    assert.equal(safeParseContract("media-consent-v2", template).ok, false);
    assert.equal(safeParseContract("media-consent-v2", consentV2()).ok, true);
    assert.equal(safeParseContract("media-consent-v2", consentV2({ aiDisclosure: { label: "AI" } })).ok, false);
    assert.equal(safeParseContract("media-consent-v2", consentV2({ confirmations: { voiceIsOwnOrLicensed: true, consentToCloneLikeness: false, consentToPublishAiGeneratedContent: true } })).ok, false);
  });

  it("still requires a budget for a paid voice provider", () => {
    assert.equal(safeParseContract("media-consent-v2", consentV2({ voice: { provider: "elevenlabs", voiceId: "v", relationship: "own" } })).ok, false);
    assert.equal(safeParseContract("media-consent-v2", consentV2({ voice: { provider: "elevenlabs", voiceId: "v", relationship: "own" }, budget: { currency: "USD", ceilingCents: 100 } })).ok, true);
  });

  it("authorises only a v2 record that names this Voicebox profile, and never authorises a paid call without a budget", () => {
    const dir = tempDir("consent-");
    const write = (name: string, value: unknown): string => {
      const file = path.join(dir, name);
      writeFileSync(file, JSON.stringify(value));
      return file;
    };
    assert.equal(checkLocalVoice({ consentFile: write("ok.json", consentV2()), profileId: PROFILE }).ok, true);
    assert.equal(checkLocalVoice({ consentFile: write("other.json", consentV2()), profileId: "someone-else" }).ok, false);
    assert.equal(checkLocalVoice({ consentFile: path.join(dir, "missing.json"), profileId: PROFILE }).ok, false);
    const v1 = { ...consentV2(), schemaVersion: "media-consent.v1", voice: { provider: "elevenlabs", voiceId: "v", relationship: "own" }, budget: { currency: "USD", ceilingCents: 2500 } };
    assert.equal(checkLocalVoice({ consentFile: write("v1.json", v1), profileId: PROFILE }).ok, false);
    const paid = checkPaidCall({ provider: "heygen", consentFile: write("local.json", consentV2()), spendFile: path.join(dir, "spend.json"), env: { HEYGEN_API_KEY: "hg-key-1234567890" }, estimateCents: 1 });
    assert.equal(paid.ok, false);
  });
});

describe("the Voicebox narration adapter", () => {
  it("accepts only local addresses", () => {
    assert.equal(localVoiceboxUrl(undefined), "http://localhost:17493");
    assert.equal(localVoiceboxUrl("http://127.0.0.1:8000/"), "http://127.0.0.1:8000");
    assert.throws(() => localVoiceboxUrl("https://voicebox.example.com"), VoiceboxSetupError);
    assert.throws(() => localVoiceboxUrl("http://192.168.1.5:17493"), VoiceboxSetupError);
  });

  it("finds the voice inside the silence and spreads the frozen words over it by character weight", () => {
    const audio = wavToPcm16(toneWav(1000));
    const voiced = voicedRangeMs(audio);
    assert.ok(Math.abs(voiced.startMs - HEAD_MS) < 2 && Math.abs(voiced.endMs - (HEAD_MS + 1000)) < 2, JSON.stringify(voiced));
    const text = "Plain words, then a long final sentence.";
    const words = distributeWords(text, voiced.startMs, voiced.endMs, 5000);
    assert.deepEqual(words.map((word) => word.text), wordsOf(text));
    assert.equal(words[0]?.startMs, Math.round(5000 + voiced.startMs));
    assert.equal(words.at(-1)?.endMs, Math.round(5000 + voiced.endMs));
    assert.ok(words.every((word, index) => word.endMs >= word.startMs && (index === 0 || word.startMs === (words[index - 1] as { endMs: number }).endMs)));
    const lengths = words.map((word) => word.endMs - word.startMs);
    assert.ok((lengths[6] as number) > (lengths[0] as number), "a longer word gets longer");
  });

  it("voices every beat with the frozen text, caches by content, lays holds and pauses, and times the words inside the true voice", async () => {
    const server = await fakeVoicebox();
    try {
      const cache = new Map<string, { pcm: Buffer; sampleRate: number }>();
      const options = { baseUrl: server.url, profileId: PROFILE, fetch: globalThis.fetch as never, beats, language: "en", pauseMs: 300, cache: { read: (key: string) => cache.get(key), write: (key: string, value: { pcm: Buffer; sampleRate: number }) => void cache.set(key, value) } };
      const result = await synthesizeVoicebox(options);
      assert.deepEqual(server.generated, beats.map((beat) => beat.text), "the narration text is sent unchanged");
      assert.deepEqual(result.words.words.map((word) => word.text), frozenWords);
      assert.equal(result.words.schema, "caption-words.v1");
      assert.ok(result.words.words.every((word, index, all) => word.endMs >= word.startMs && (index === 0 || word.startMs >= (all[index - 1] as { startMs: number }).startMs)));

      // Ground truth: beat k starts after the audio, hold and pause of the beats before it; its voice sits HEAD_MS later and lasts 40 ms a character.
      let clock = 0;
      for (const [index, beat] of beats.entries()) {
        const voicedMs = beat.text.length * 40;
        const beatWords = wordsOf(beat.text).length;
        const at = result.words.words.slice(beats.slice(0, index).reduce((sum, earlier) => sum + wordsOf(earlier.text).length, 0))[0] as { startMs: number };
        assert.ok(Math.abs(at.startMs - (clock + HEAD_MS)) <= 2, `beat ${beat.beatId} starts ${at.startMs - clock} ms in`);
        const last = result.words.words[beats.slice(0, index).reduce((sum, earlier) => sum + wordsOf(earlier.text).length, 0) + beatWords - 1] as { endMs: number };
        assert.ok(Math.abs(last.endMs - (clock + HEAD_MS + voicedMs)) <= 2, `beat ${beat.beatId} ends ${last.endMs - clock} ms in`);
        clock += HEAD_MS + voicedMs + TAIL_MS + (beat.holdMs ?? 0) + (index === beats.length - 1 ? 0 : 300);
      }
      assert.ok(Math.abs(result.words.durationMs - (clock - 0)) <= 2);
      assert.equal(wavToPcm16(result.wav).sampleRate, RATE);

      const before = server.requests.length;
      const again = await synthesizeVoicebox(options);
      assert.equal(server.requests.length, before, "a repeat run makes no request at all");
      assert.deepEqual(again.words, result.words);
    } finally {
      await server.close();
    }
  });

  it("uses Voicebox's local Whisper word times when asked, and falls back to weighting when it cannot", async () => {
    for (const whisper of [true, false]) {
      const server = await fakeVoicebox({ whisper });
      try {
        const result = await synthesizeVoicebox({ baseUrl: server.url, profileId: PROFILE, fetch: globalThis.fetch as never, beats: beats.slice(0, 2), language: "en", pauseMs: 300, align: "transcribe" });
        assert.deepEqual(result.timing.perBeat.map((beat) => beat.method), whisper ? ["whisper-words", "whisper-words"] : ["audio-length-weighted", "audio-length-weighted"]);
        assert.deepEqual(result.words.words.map((word) => word.text), beats.slice(0, 2).flatMap((beat) => wordsOf(beat.text)));
      } finally {
        await server.close();
      }
    }
  });

  it("stops with a clear setup message when the server is not running or the profile is missing", async () => {
    const down = await closedPortUrl();
    await assert.rejects(synthesizeVoicebox({ baseUrl: down, profileId: PROFILE, fetch: globalThis.fetch as never, beats, language: "en", pauseMs: 300 }), (error: unknown) => error instanceof VoiceboxSetupError && /not reachable/.test(error.message));
    const server = await fakeVoicebox({ profiles: [{ id: "another", name: "Someone else" }] });
    try {
      await assert.rejects(synthesizeVoicebox({ baseUrl: server.url, profileId: PROFILE, fetch: globalThis.fetch as never, beats, language: "en", pauseMs: 300 }), (error: unknown) => error instanceof VoiceboxSetupError && /no voice profile/.test(error.message) && /Someone else/.test(error.message));
      assert.deepEqual(server.generated, []);
    } finally {
      await server.close();
    }
  });
});

function harness(options: { consent?: unknown; url?: string; profileId?: string; withProfileFile?: boolean } = {}) {
  const studio = openTestStudio(fakeClock());
  const machine = fakeMachine();
  const dir = tempDir("voicebox-");
  const consentFile = path.join(dir, "consent.json");
  if (options.consent !== null) writeFileSync(consentFile, JSON.stringify(options.consent ?? consentV2()));
  const workDir = path.join(dir, "work");
  const spendFile = path.join(dir, "spend.json");
  const job = createLessonRenderMediaJob(studio, {
    lessonDir: LESSON_DIR,
    jobId: "lesson-local",
    kitDir: fakeKit(),
    workDir,
    consentFile,
    spendFile,
    homeDir: dir,
    narrationProvider: "voicebox",
    voiceboxUrl: options.url ?? "http://localhost:17493",
    voiceboxProfileId: options.profileId ?? PROFILE,
  });
  const calls: string[] = [];
  const deps: MediaDependencies = {
    run: machine.run,
    fetch: async (url, init) => {
      calls.push(url);
      return fetch(url, init);
    },
    env: {},
    sleep: async () => {},
  };
  return { studio, machine, job, workDir, spendFile, calls, definition: lessonRenderMediaJob(deps) };
}

describe("the lesson-render-media job with the local voice", () => {
  const servers: FakeVoicebox[] = [];
  after(async () => {
    await Promise.all(servers.map((server) => server.close()));
  });

  it("dry-runs at zero cost and without a key, and contacts nothing", async () => {
    const server = await fakeVoicebox({ msPerChar: 65 });
    servers.push(server);
    const { studio, job, calls } = harness({ url: server.url });
    const report = dryRunMedia(studio, job, {}, new Date("2026-11-15T00:00:00Z"));
    assert.equal(report.narrationProvider, "voicebox");
    assert.deepEqual([report.narrationCents, report.presenterCents, report.totalCents, report.withinBudget, report.consent], [0, 0, 0, true, "valid"]);
    assert.equal(report.voicebox?.url, server.url);
    assert.deepEqual([calls.length, server.requests.length], [0, 0]);
  });

  it("makes the lesson with the cloned voice, spends nothing, and holds a new revision for the review gate", async () => {
    const server = await fakeVoicebox({ msPerChar: 65 });
    servers.push(server);
    const { studio, definition, machine, workDir, spendFile, calls } = harness({ url: server.url });
    const summary = await runJob(studio, definition, "lesson-local");
    assert.equal(summary.state, "awaiting-review", JSON.stringify(summary.steps));
    assert.deepEqual(machine.kitCommands(), ["music", "plan", "render", "check"]);
    assert.ok(calls.every((url) => url.startsWith(server.url)), "only the local server is contacted");
    assert.deepEqual(server.generated, beats.map((beat) => beat.text));
    assert.equal(readSpend(spendFile).totalCents, 0);

    const view = describeReview(studio, definition, "lesson-local");
    assert.deepEqual(view.blockers, []);
    assert.equal(view.review?.state, "pending");
    const manifestItem = view.review?.manifest.items.find((item) => item.name === "artifact-manifest");
    const manifest = studio.artifacts.readJson(manifestItem?.artifactId ?? "") as { origin: string; voice: string; presenter: string; note: string; artifacts: { name: string; artifactId: string }[] };
    assert.equal(manifest.voice, "voicebox");
    assert.equal(manifest.presenter, "placeholder");
    assert.equal(manifest.origin, "illustrative-sample");
    const narration = studio.artifacts.require(manifest.artifacts.find((entry) => entry.name === "narration")?.artifactId ?? "");
    assert.equal(narration.provider?.name, "voicebox");
    const words = studio.artifacts.require(manifest.artifacts.find((entry) => entry.name === "words")?.artifactId ?? "");
    assert.match(words.label ?? "", /Estimated, not measured/);
    assert.equal(readFileSync(path.join(workDir, "source", "narration.wav")).subarray(0, 4).toString("ascii"), "RIFF");

    // A second run of the same lesson reuses every beat's audio.
    const requests = server.requests.length;
    await runJob(studio, definition, "lesson-local", { refresh: ["narrate"] });
    assert.equal(server.requests.length, requests);
  });

  it("stops needs-setup, and never becomes the placeholder, when Voicebox is down, the profile is missing or the consent record is", async () => {
    const down = await closedPortUrl();
    const missingProfile = await fakeVoicebox({ profiles: [] });
    servers.push(missingProfile);
    for (const options of [{ url: down }, { url: missingProfile.url }, { url: missingProfile.url, consent: null }, { url: missingProfile.url, consent: consentV2({ confirmations: { voiceIsOwnOrLicensed: false, consentToCloneLikeness: true, consentToPublishAiGeneratedContent: true } }) }]) {
      const { studio, definition, machine } = harness(options);
      const summary = await runJob(studio, definition, "lesson-local");
      assert.equal(summary.state, "needs-setup");
      assert.equal(machine.kitCommands().includes("tts"), false);
      assert.equal(machine.kitCommands().includes("render"), false);
    }
  });

  it("refuses a Voicebox address that is not on this machine when the job is created", () => {
    assert.throws(() => harness({ url: "https://voicebox.example.com" }), /not a local address/);
    assert.throws(() => harness({ profileId: " " }), /voice profile id/);
  });
});
