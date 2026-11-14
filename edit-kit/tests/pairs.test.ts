import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { readKey, revealPair, keyFileName } from "../src/pairs/key.js";
import { makePair, type MakeOptions } from "../src/pairs/make.js";
import { decodePng, pngChunkTypes } from "../src/pairs/png.js";
import { BACKGROUND, sheetGeometry } from "../src/pairs/sheet.js";
import { UsageError } from "../src/pairs/usage.js";
import { oursSideFor } from "../src/pairs/windows.js";
import { makeClip, makeTempDir, pixel, removeDir } from "./helpers/tools-media.js";

describe("blind pair builder", () => {
  let root = "";
  let refPath = "";
  let oursPath = "";
  let outDir = "";
  let keyDir = "";
  let base: MakeOptions;

  before(async () => {
    root = await makeTempDir("pairs-zzroot-");
    process.env["STUDIO_LOOP1_SCRATCH"] = join(root, "scratch");
    refPath = join(root, "zz-reference-source.mp4");
    oursPath = join(root, "zz-ours-source.mp4");
    outDir = join(root, "out");
    keyDir = join(root, "keys");
    await makeClip({ path: refPath, color: "blue", width: 640, height: 360, fps: 25, seconds: 6, toneHz: 440, videoKbps: 72 });
    await makeClip({ path: oursPath, color: "red", width: 1280, height: 720, fps: 30, seconds: 6, toneHz: 330 });
    base = {
      ref: refPath, ours: oursPath,
      refWindows: [{ start: 1, end: 3 }, { start: 3, end: 5 }], oursWindows: [{ start: 1, end: 3 }, { start: 3, end: 5 }],
      refAt: [], oursAt: [], piece: "unit", round: 1, out: outDir, keyDir, mode: "sheet",
      frames: 4, cols: 4, step: 1, tileWidth: 480, seed: 11, note: "synthetic test pair", waves: true,
    };
    await makePair(base);
  });

  after(() => removeDir(root));

  it("makes both sheets, and both audio pictures, the same size", async () => {
    const a = decodePng(await readFile(join(outDir, "A.png")));
    const b = decodePng(await readFile(join(outDir, "B.png")));
    assert.deepEqual([a.width, a.height], [b.width, b.height]);
    const aw = decodePng(await readFile(join(outDir, "A-audio.png")));
    const bw = decodePng(await readFile(join(outDir, "B-audio.png")));
    assert.deepEqual([aw.width, aw.height], [bw.width, bw.height]);
  });

  it("writes only the documented files, with no key or source path in them", async () => {
    assert.deepEqual((await readdir(outDir)).sort(), ["A-audio.png", "A.png", "B-audio.png", "B.png", "audio.md", "critic-brief.md"]);
    const needles = [basename(refPath), basename(oursPath), "zz-reference-source", "zz-ours-source", basename(root), root.replaceAll("\\", "/"), "blind-pair-key", "oursSide"];
    for (const name of await readdir(outDir)) {
      const text = (await readFile(join(outDir, name))).toString("latin1").toLowerCase().replaceAll("\\", "/");
      for (const needle of needles) assert.ok(!text.includes(needle.toLowerCase()), `${name} contains "${needle}"`);
    }
  });

  it("writes PNGs with no text, software or time chunk", async () => {
    for (const name of ["A.png", "B.png", "A-audio.png", "B-audio.png"]) {
      const bytes = await readFile(join(outDir, name));
      assert.deepEqual(pngChunkTypes(bytes), ["IHDR", "IDAT", "IEND"]);
      assert.ok(!/Lavc|Software|tEXt/.test(bytes.toString("latin1")));
    }
  });

  it("records the A/B mapping only in the key, and it matches the pictures", async () => {
    const key = await readKey(join(keyDir, keyFileName("unit", 1)));
    assert.equal(key.oursSide, oursSideFor(11, "unit", 1));
    assert.equal(key.sources.ours.path, oursPath);
    assert.equal(key.sources.reference.path, refPath);
    const geometry = sheetGeometry({ tile: key.layout.tile, cols: key.layout.cols, framesPerBlock: key.layout.frames, blocks: 2 });
    for (const side of ["A", "B"] as const) {
      const sheet = decodePng(await readFile(join(outDir, `${side}.png`)));
      const { x, y } = geometry.position(0, 0);
      const [r, , blue] = pixel(sheet, x + key.layout.tile.width / 2, y + key.layout.tile.height / 2);
      if (side === key.oursSide) assert.ok(r > 150 && blue < 100, `ours (red) expected on ${side}, got r=${r} b=${blue}`);
      else assert.ok(blue > 150 && r < 100, `reference (blue) expected on ${side}, got r=${r} b=${blue}`);
    }
    for (const [name, meta] of Object.entries(key.outputs)) assert.equal(createHash("sha256").update(await readFile(join(outDir, name))).digest("hex"), meta.sha256, name);
  });

  it("assigns sides from the seed: reproducible, and both sides occur", () => {
    const sides = Array.from({ length: 64 }, (_, seed) => oursSideFor(seed + 1, "unit", 1));
    assert.deepEqual(sides, Array.from({ length: 64 }, (_, seed) => oursSideFor(seed + 1, "unit", 1)));
    assert.ok(sides.includes("A") && sides.includes("B"));
  });

  it("strip mode returns the requested number of consecutive frames", async () => {
    const stripOut = join(root, "out-strip");
    await makePair({ ...base, mode: "strip", refWindows: [], oursWindows: [], refAt: [3], oursAt: [3], frames: 6, step: 2, out: stripOut, piece: "unit-strip", waves: false });
    const key = await readKey(join(keyDir, keyFileName("unit-strip", 1)));
    const times = key.rows.ours[0]?.frameTimes ?? [];
    assert.equal(times.length, 6);
    assert.ok(times.every((t, i) => i === 0 || Math.abs(t - (times[i - 1] ?? 0) - 2 / 25) < 1e-9));
    const sheet = decodePng(await readFile(join(stripOut, key.oursSide === "A" ? "A.png" : "B.png")));
    const geometry = sheetGeometry({ tile: key.layout.tile, cols: 4, framesPerBlock: 6, blocks: 1 });
    assert.equal(sheet.height, geometry.height);
    let filled = 0;
    for (let f = 0; f < geometry.rowsPerBlock * 4; f++) {
      const { x, y } = geometry.position(0, f);
      const [r, g, b] = pixel(sheet, x + key.layout.tile.width / 2, y + key.layout.tile.height / 2);
      if (r !== BACKGROUND[0] || g !== BACKGROUND[1] || b !== BACKGROUND[2]) filled++;
    }
    assert.equal(filled, 6);
  });

  it("refuses a note that names a source file", async () => {
    await assert.rejects(makePair({ ...base, out: join(root, "out-leak"), note: `compare against ${basename(oursPath)}` }), UsageError);
  });

  it("reveal resolves the pick and appends one ledger line", async () => {
    const keyPath = join(keyDir, keyFileName("unit", 1));
    const key = await readKey(keyPath);
    const first = await revealPair({ keyPath, pick: key.oursSide, gap: "title enters without easing" });
    assert.equal(first.pick, "ours");
    assert.equal(first[key.oursSide], "ours");
    const second = await revealPair({ keyPath, pick: "none", gap: "" });
    assert.equal(second.pick, "none");
    assert.equal(second.alreadyRevealed, true);
    const lines = (await readFile(join(keyDir, "rounds.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    assert.equal(lines.length, 2);
    assert.deepEqual(Object.keys(lines[0] ?? {}), ["piece", "round", "pick", "gap", "time"]);
    assert.equal(lines[0]?.["pick"], "ours");
  });
});
