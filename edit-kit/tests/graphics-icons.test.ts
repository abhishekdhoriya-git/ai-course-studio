import assert from "node:assert/strict";
import { test } from "node:test";
import { iconFor } from "../src/remotion/graphics/common.js";

test("lucide icons resolve by kebab-case name and unknown names fall back to a safe glyph", () => {
  assert.ok(iconFor("brain"));
  assert.ok(iconFor("file-text"));
  assert.equal(iconFor("not-a-real-icon"), iconFor("sparkles"));
  assert.equal(iconFor(undefined), undefined);
});
