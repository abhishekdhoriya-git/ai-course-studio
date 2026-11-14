import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { runCli, type CliDeps, type CliIo } from "../src/cli/app.js";
import { LiveClaimingCopilotRuntimeForGateTests, OfflineFakeCopilotRuntime, type OfflineFakeCopilotScript, ILLUSTRATIVE_BRIEF_PATH, ownerProvidedTestBrief, sampleBrief, tempDir } from "./helpers.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function harness() {
  const home = tempDir("studio-cli-");
  const work = tempDir("studio-cli-files-");
  const state: {
    script: OfflineFakeCopilotScript;
    created: { ignoreAmbientAuth: boolean }[];
    runtimes: OfflineFakeCopilotRuntime[];
    claimLive: boolean;
    createFailure: Error | undefined;
  } = { script: {}, created: [], runtimes: [], claimLive: false, createFailure: undefined };
  const deps: CliDeps = {
    createRuntime: (options) => {
      if (state.createFailure !== undefined) throw state.createFailure;
      state.created.push(options);
      const runtime = state.claimLive ? new LiveClaimingCopilotRuntimeForGateTests(state.script) : new OfflineFakeCopilotRuntime(state.script);
      state.runtimes.push(runtime);
      return runtime;
    },
  };
  async function runWithEnv(env: NodeJS.ProcessEnv, ...argv: string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const io: CliIo = { out: (line) => out.push(line), err: (line) => err.push(line), cwd: work, env: { STUDIO_HOME: home, ...env } };
    const code = await runCli(argv, io, deps);
    return { code, out: out.join("\n"), err: err.join("\n") };
  }
  const run = (...argv: string[]) => runWithEnv({}, ...argv);
  const writeBrief = (name: string, value: unknown) => {
    const file = path.join(work, name);
    writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
    return file;
  };
  return { run, runWithEnv, state, writeBrief, home, work };
}

const revisionIn = (output: string): string => /Revision: ([a-f0-9]{64})/.exec(output)?.[1] ?? "";

describe("brief check", () => {
  it("accepts the illustrative sample, labels it, and lists the owner inputs still outstanding", async () => {
    const { run } = harness();
    const result = await run("brief", "check", ILLUSTRATIVE_BRIEF_PATH);
    assert.equal(result.code, 0);
    assert.match(result.out, /ILLUSTRATIVE SAMPLE/);
    assert.match(result.out, /owner-brief/);
    assert.match(result.out, /reference-videos/);

    const strict = await run("brief", "check", ILLUSTRATIVE_BRIEF_PATH, "--require-owner-provided");
    assert.equal(strict.code, 3);
  });

  it("rejects malformed input with exit 2 and says exactly what is wrong", async () => {
    const { run, writeBrief } = harness();
    const notJson = await run("brief", "check", writeBrief("broken.json", "{ nope"));
    assert.equal(notJson.code, 2);
    assert.match(notJson.out, /INVALID.*not valid JSON/s);

    const wrong = await run(
      "brief",
      "check",
      writeBrief(
        "wrong.json",
        sampleBrief((brief) => {
          brief.surprise = 1;
          brief.lessonCount = { min: 9, max: 3 };
        }),
      ),
    );
    assert.equal(wrong.code, 2);
    assert.match(wrong.out, /unrecognized key: surprise/);
    assert.match(wrong.out, /lessonCount\.min: min must not exceed max/);
  });

  it("reports absent owner values as needing input (exit 3), not as errors", async () => {
    const { run, writeBrief } = harness();
    const result = await run("brief", "check", writeBrief("partial.json", { schemaVersion: "course-brief.v1", briefId: "x", provenance: "owner-provided" }));
    assert.equal(result.code, 3);
    assert.match(result.out, /NEEDS INPUT.*Nothing has been assumed/s);
    assert.match(result.out, /- niche: required value is missing/);
  });

  it("explains an unreadable file and unknown usage with exit 2", async () => {
    const { run } = harness();
    assert.match((await run("brief", "check", "no-such-file.json")).err, /Cannot read no-such-file\.json/);
    assert.equal((await run("brief", "check", "no-such-file.json")).code, 2);
    assert.equal((await run("nonsense")).code, 2);
    const stray = await run("brief", "check", ILLUSTRATIVE_BRIEF_PATH, "--refresh", "intake");
    assert.equal(stray.code, 2);
    assert.match(stray.err, /--refresh does not apply to "brief check"/);
    assert.equal((await run("brief", "check")).code, 2);
    assert.equal((await run("--bogus")).code, 2);
  });
});

describe("schema commands", () => {
  it("exports every contract and detects drift", async () => {
    const { run, work } = harness();
    assert.equal((await run("schema", "export", "--out", "schemas")).code, 0);
    assert.equal((await run("schema", "check", "--dir", "schemas")).code, 0);

    const file = path.join(work, "schemas", "course-brief.schema.json");
    writeFileSync(file, readFileSync(file, "utf8").replace('"course-brief.v1"', '"course-brief.v9"'));
    const drifted = await run("schema", "check", "--dir", "schemas");
    assert.equal(drifted.code, 1);
    assert.match(drifted.out, /course-brief\.schema\.json: out of date/);
  });

  it("matches the schemas committed in this repository", async () => {
    const { run } = harness();
    const result = await run("schema", "check", "--dir", path.join(REPO_ROOT, "schemas"));
    assert.equal(result.code, 0, result.out);
  });
});

describe("probe command (offline double)", () => {
  it("shows a missing-authentication failure plainly and exits 3", async () => {
    const { run, state } = harness();
    state.script = { auth: { isAuthenticated: false } };
    const result = await run("probe");
    assert.equal(result.code, 3);
    assert.match(result.out, /NEEDS-SETUP/);
    assert.match(result.out, /Problem \[not-authenticated\]/);
    assert.match(result.out, /Fix: Sign in with the Copilot CLI/);
  });

  it("lists what the runtime reports, passes the auth-isolation flag through, and honours --json", async () => {
    const { run, state } = harness();
    const plain = await run("probe");
    assert.equal(plain.code, 0);
    assert.match(plain.out, /offline-model-a\s+policy enabled/);
    assert.match(plain.out, /offline-model-b\s+policy disabled/);
    assert.match(plain.out, /usability is not yet proven/);

    const json = await run("probe", "--json", "--ignore-ambient-auth", "--invoke", "offline-model-a");
    assert.equal(json.code, 0);
    assert.equal((JSON.parse(json.out) as { status: string }).status, "ready");
    assert.deepEqual(state.created, [{ ignoreAmbientAuth: false }, { ignoreAmbientAuth: true }]);
    assert.equal(state.runtimes[1]?.completed.length, 1);
  });

  it("maps entitlement denial to exit 3 and an unavailable runtime to exit 1", async () => {
    const { run, state } = harness();
    state.script = { models: [] };
    assert.equal((await run("probe")).code, 3);
    state.script = { startFailure: { kind: "unavailable", message: "spawn ENOENT", retryable: true } };
    assert.equal((await run("probe")).code, 1);
  });

  it("validates --timeout-ms and the invocation cap", async () => {
    const { run } = harness();
    assert.equal((await run("probe", "--timeout-ms", "5")).code, 2);
    const many = await run("probe", "--invoke", "a", "--invoke", "b", "--invoke", "c", "--invoke", "d");
    assert.equal(many.code, 2);
    assert.match(many.err, /At most 3 models/);
  });
});

describe("job and review commands (offline double)", () => {
  it("refuses to start from malformed, incomplete or merely illustrative briefs", async () => {
    const { run, writeBrief } = harness();
    assert.equal((await run("job", "create", "--brief", writeBrief("bad.json", "{ nope"))).code, 2);
    const incomplete = await run("job", "create", "--brief", writeBrief("partial.json", { schemaVersion: "course-brief.v1", briefId: "x", provenance: "owner-provided" }));
    assert.equal(incomplete.code, 3);
    assert.match(incomplete.err, /missing .* required owner value/);
    const sample = await run("job", "create", "--brief", ILLUSTRATIVE_BRIEF_PATH);
    assert.equal(sample.code, 3);
    assert.match(sample.err, /illustrative sample, not an owner decision/);
    assert.match((await run("job", "status")).out, /No jobs yet/);
  });

  it("walks the whole story: blocked on auth, resumed, reviewed, and invalidated by a refresh", async () => {
    const { run, state } = harness();
    state.claimLive = true; // TEST ONLY: stands in for a live runtime so the approval path can be exercised offline
    assert.equal((await run("job", "create", "--brief", ILLUSTRATIVE_BRIEF_PATH, "--allow-illustrative", "--id", "demo")).code, 0);

    state.script = { auth: { isAuthenticated: false } };
    const blocked = await run("job", "run", "demo");
    assert.equal(blocked.code, 3);
    assert.match(blocked.out, /intake\s+succeeded.*executed/);
    assert.match(blocked.out, /probe-copilot\s+needs-setup.*blocked/);
    assert.match(blocked.out, /\[not-authenticated\]/);
    assert.match(blocked.out, /finished steps are not repeated/);

    state.script = {};
    const resumed = await run("job", "run", "demo");
    assert.equal(resumed.code, 0);
    assert.match(resumed.out, /intake\s+succeeded.*already-complete/);
    assert.match(resumed.out, /probe-copilot\s+succeeded.*executed/);
    assert.match(resumed.out, /awaiting-review/);

    const shown = await run("review", "show", "demo");
    const revision = revisionIn(shown.out);
    assert.match(revision, /^[a-f0-9]{64}$/);
    assert.match(shown.out, /Warning:.*illustrative sample/);
    assert.match(shown.out, /input\s+course-brief/);

    const stale = await run("review", "decide", "demo", "--revision", "0".repeat(64), "--decision", "approve", "--reviewer", "owner");
    assert.equal(stale.code, 4);
    assert.match(stale.err, /pending review is for/);
    assert.equal((await run("review", "decide", "demo", "--revision", revision, "--decision", "reject", "--reviewer", "owner")).code, 2, "a rejection needs a reason");

    const approved = await run("review", "decide", "demo", "--revision", revision.slice(0, 16), "--decision", "approve", "--reviewer", "owner", "--note", "capability proof is fine");
    assert.equal(approved.code, 0);
    assert.match(approved.out, /is approved \(by owner\)/);
    assert.match((await run("job", "status", "demo")).out, /Job demo \(intake-proof\): approved/);

    const refreshed = await run("job", "run", "demo", "--refresh", "probe-copilot");
    assert.equal(refreshed.code, 0);
    assert.match(refreshed.out, /newly opened/);
    assert.match((await run("job", "status", "demo")).out, /: awaiting-review/);
    const old = await run("review", "decide", "demo", "--revision", revision, "--decision", "approve", "--reviewer", "owner");
    assert.equal(old.code, 4, "an approval does not carry over to a changed revision");
    assert.match(old.err, /not the current one|pending review is for/);

    const history = await run("job", "status", "demo", "--events");
    assert.match(history.out, /review\.approved/);
    assert.match(history.out, /review\.requested/);
  });

  it("reports unknown jobs and keeps output machine-readable with --json", async () => {
    const { run } = harness();
    await run("job", "create", "--brief", ILLUSTRATIVE_BRIEF_PATH, "--allow-illustrative", "--id", "demo");
    const json = await run("job", "run", "demo", "--json");
    assert.equal(json.code, 0);
    const summary = JSON.parse(json.out) as { state: string; steps: { name: string }[] };
    assert.equal(summary.state, "awaiting-review");
    assert.deepEqual(summary.steps.map((step) => step.name), ["intake", "probe-copilot"]);

    const missing = await run("job", "status", "ghost");
    assert.equal(missing.code, 2);
    assert.match(missing.err, /Job not found: ghost/);
    const jsonError = await run("job", "status", "ghost", "--json");
    assert.equal((JSON.parse(jsonError.err) as { error: { code: string } }).error.code, "not-found");
  });

  it("requires every flag a decision depends on", async () => {
    const { run } = harness();
    await run("job", "create", "--brief", ILLUSTRATIVE_BRIEF_PATH, "--allow-illustrative", "--id", "demo");
    await run("job", "run", "demo");
    assert.equal((await run("review", "decide", "demo", "--decision", "approve", "--reviewer", "owner")).code, 2);
    assert.equal((await run("review", "decide", "demo", "--revision", "abc", "--decision", "maybe", "--reviewer", "owner")).code, 2);
    assert.equal((await run("review", "decide", "demo", "--revision", "abc", "--decision", "approve")).code, 2);
  });

  it("an owner-provided brief needs no demonstration flag", async () => {
    const { run, writeBrief } = harness();
    const file = writeBrief("owner.json", ownerProvidedTestBrief());
    const created = await run("job", "create", "--brief", file, "--id", "owner-run");
    assert.equal(created.code, 0, created.err);
    const result = await run("job", "run", "owner-run");
    assert.equal(result.code, 0);
    const shown = await run("review", "show", "owner-run");
    assert.doesNotMatch(shown.out, /Warning:.*illustrative sample/);
  });

  it("labels an offline double's capability result as such and refuses to approve it", async () => {
    const { run } = harness();
    assert.match((await run("probe")).out, /\*\*\* OFFLINE TEST DOUBLE: this is not a real capability result\. \*\*\*/);
    await run("job", "create", "--brief", ILLUSTRATIVE_BRIEF_PATH, "--allow-illustrative", "--id", "demo");
    await run("job", "run", "demo");
    const shown = await run("review", "show", "demo");
    assert.match(shown.out, /BLOCKED: deliverable "capability-report".*offline test fixture/);
    const revision = revisionIn(shown.out);
    const refused = await run("review", "decide", "demo", "--revision", revision, "--decision", "approve", "--reviewer", "owner");
    assert.equal(refused.code, 4);
    assert.match(refused.err, /This revision cannot be approved/);
    assert.match(refused.err, /offline test fixture/);
  });

  it("accepts --allow-repeat only for known steps", async () => {
    const { run } = harness();
    await run("job", "create", "--brief", ILLUSTRATIVE_BRIEF_PATH, "--allow-illustrative", "--id", "demo");
    assert.equal((await run("job", "run", "demo", "--allow-repeat", "probe-copilot")).code, 0);
    const unknown = await run("job", "run", "demo", "--allow-repeat", "nope");
    assert.equal(unknown.code, 2);
    assert.match(unknown.err, /Unknown step "nope"/);
    assert.equal((await run("job", "run", "demo", "--retry-interrupted", "probe-copilot")).code, 2, "the old flag name is gone");
  });

  it("scrubs secrets from unexpected errors, including the stack shown in debug mode", async () => {
    const { runWithEnv, state } = harness();
    const secret = `ghp_${"Zy9x".repeat(9)}`;
    state.createFailure = new Error(`boom with ${secret}`);
    const result = await runWithEnv({ STUDIO_DEBUG: "1" }, "probe");
    assert.equal(result.code, 1);
    assert.match(result.err, /Unexpected error: boom with \[redacted\]/);
    assert.ok(!result.err.includes(secret), "neither the message nor the stack may carry the token");
  });
});

describe("the real entry point", () => {
  it("exits with the documented codes when run as a process", () => {
    const run = (...args: string[]) =>
      spawnSync(process.execPath, ["--import", "tsx", path.join(REPO_ROOT, "src", "cli", "main.ts"), ...args], { cwd: REPO_ROOT, encoding: "utf8", env: { ...process.env, STUDIO_HOME: tempDir() } });

    const ok = run("brief", "check", ILLUSTRATIVE_BRIEF_PATH);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /ILLUSTRATIVE SAMPLE/);

    const bad = path.join(tempDir(), "bad.json");
    writeFileSync(bad, "{ nope");
    assert.equal(run("brief", "check", bad).status, 2);
    assert.equal(run("--help").status, 0);
    assert.equal(run().status, 2);
  });
});
