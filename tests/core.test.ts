import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canonicalJson, hashJson, sha256Hex } from "../src/core/canonical.js";
import { classifyCopilotError } from "../src/providers/copilot/classify.js";
import { redactSecrets } from "../src/core/redact.js";

describe("canonical JSON and hashing", () => {
  it("is independent of key order and preserves array order", () => {
    assert.equal(canonicalJson({ b: 1, a: { d: 1, c: 2 } }), '{"a":{"c":2,"d":1},"b":1}');
    assert.equal(hashJson({ a: 1, b: [2, 3] }), hashJson({ b: [2, 3], a: 1 }));
    assert.notEqual(hashJson({ a: [1, 2] }), hashJson({ a: [2, 1] }));
  });

  it("drops undefined properties like JSON does but refuses values it cannot represent faithfully", () => {
    assert.equal(canonicalJson({ a: 1, b: undefined }), '{"a":1}');
    assert.throws(() => canonicalJson({ a: Number.NaN }), /non-finite/);
    assert.throws(() => canonicalJson([1, undefined]), /sparse or undefined array item at \$\[1\]/);
    assert.throws(() => canonicalJson(new Array(3)), /sparse or undefined array item at \$\[0\]/);
    assert.throws(() => canonicalJson({ when: new Date() }), /non-plain object/);
    assert.throws(() => canonicalJson({ run: () => 1 }), /function/);
  });

  it("treats an own __proto__ key as data, so it can never be dropped from a hash", () => {
    const hostile = JSON.parse('{"a":1,"__proto__":{"admin":true}}') as unknown;
    assert.equal(canonicalJson(hostile), '{"__proto__":{"admin":true},"a":1}');
    assert.notEqual(hashJson(hostile), hashJson({ a: 1 }));
  });

  it("matches the published SHA-256 test vector", () => {
    assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("secret redaction", () => {
  it("removes well-known token shapes and key=value secrets", () => {
    const token = `ghp_${"A1b2".repeat(9)}`;
    const text = redactSecrets(`failed with ${token}; Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345; password=hunter2hunter2`, {});
    assert.ok(!text.includes(token));
    assert.ok(!text.includes("abcdefghijklmnopqrstuvwxyz012345"));
    assert.ok(!text.includes("hunter2hunter2"));
    assert.match(text, /password=\[redacted\]/);
  });

  it("removes the literal value of sensitive environment variables but ignores short or unrelated ones", () => {
    const env = { SERVICE_API_KEY: "value-that-must-not-leak", SHORT_TOKEN: "abc", HOME: "/home/owner" };
    assert.equal(redactSecrets("key value-that-must-not-leak used abc in /home/owner", env), "key [redacted] used abc in /home/owner");
  });
});

describe("Copilot error classification", () => {
  it("trusts structured error types over message text", () => {
    const error = Object.assign(new Error("something odd"), { data: { errorType: "authorization", statusCode: 403 } });
    assert.deepEqual(classifyCopilotError(error, {}), { kind: "entitlement", message: "something odd", retryable: false, errorType: "authorization", statusCode: 403 });
  });

  it("recognises the real unauthenticated JSON-RPC failure the runtime returns", () => {
    const error = Object.assign(new Error("Request models.list failed with message: Not authenticated. Please authenticate first."), { code: -32603 });
    assert.equal(classifyCopilotError(error, {}).kind, "auth");
  });

  it("maps HTTP statuses and transient failures, and marks only transient ones retryable", () => {
    const status = (code: number) => classifyCopilotError(Object.assign(new Error("x"), { data: { statusCode: code } }), {});
    assert.equal(status(401).kind, "auth");
    assert.equal(status(402).kind, "quota");
    assert.equal(status(429).kind, "rate-limit");
    assert.equal(status(429).retryable, true);
    assert.equal(status(503).kind, "unavailable");
    assert.equal(classifyCopilotError(new Error("Timeout after 60000ms waiting for session.idle"), {}).kind, "timeout");
    assert.equal(classifyCopilotError(new Error("spawn ENOENT"), {}).kind, "unavailable");
  });

  it("keeps unrecognised errors as unexpected instead of guessing, and redacts their text", () => {
    const failure = classifyCopilotError(new Error(`odd failure for ghp_${"Zz9y".repeat(9)}`), {});
    assert.equal(failure.kind, "unexpected");
    assert.ok(!failure.message.includes("ghp_"));
  });
});
