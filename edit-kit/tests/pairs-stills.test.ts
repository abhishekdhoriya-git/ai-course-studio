import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { run as runPair } from "../src/cli/commands/pair.js";
import { ffmpeg } from "../src/media/binaries.js";
import { keyFileName, revealPair } from "../src/pairs/key.js";
import { decodePng, encodePng, type RgbImage } from "../src/pairs/png.js";
import { BACKGROUND, extractTile, sheetGeometry } from "../src/pairs/sheet.js";
import { makeStillsPair, readStillsKey, sampleAcrossWindows, type StillsMakeOptions } from "../src/pairs/stills.js";
import { UsageError } from "../src/pairs/usage.js";
import { oursSideFor } from "../src/pairs/windows.js";
import { makeTempDir, pixel, removeDir } from "./helpers/tools-media.js";

const COLORS: [number, number, number][] = [[200, 120, 40], [40, 170, 60], [50, 80, 200], [210, 200, 50]];

/** Zero-mean grey noise around a base colour: detailed enough that a 72 kbps encode visibly softens it. */
function noisyImage(width: number, height: number, [r, g, b]: [number, number, number], seed: number): RgbImage {
  const data = Buffer.alloc(width * height * 3);
  const clamp = (v: number) => Math.max(0, Math.min(255, v));
  let state = seed >>> 0;
  for (let i = 0; i < width * height; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const noise = ((state >>> 24) & 63) - 32;
    data[i * 3] = clamp(r + noise);
    data[i * 3 + 1] = clamp(g + noise);
    data[i * 3 + 2] = clamp(b + noise);
  }
  return { width, height, data };
}

function sheetTile(sheet: RgbImage, x: number, y: number, width: number, height: number): Buffer {
  const out = Buffer.alloc(width * height * 3);
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * sheet.width + x) * 3;
    sheet.data.copy(out, row * width * 3, from, from + width * 3);
  }
  return out;
}

function meanColor(rgb: Buffer): [number, number, number] {
  const sum: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < rgb.length; i += 3) {
    sum[0] += rgb[i] ?? 0;
    sum[1] += rgb[i + 1] ?? 0;
    sum[2] += rgb[i + 2] ?? 0;
  }
  const pixels = rgb.length / 3;
  return [sum[0] / pixels, sum[1] / pixels, sum[2] / pixels];
}

function meanAbsDiff(a: Buffer, b: Buffer): number {
  assert.equal(a.length, b.length);
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return total / a.length;
}

async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = (() => true) as typeof process.stderr.write;
  try {
    return await fn();
  } finally {
    process.stderr.write = original;
  }
}

describe("blind pairs from reference stills", () => {
  let root = "";
  const stills: string[] = [];
  let oursPath = "";
  let outDir = "";
  let keyDir = "";
  let base: StillsMakeOptions;

  before(async () => {
    root = await makeTempDir("pairs-stills-zzroot-");
    process.env["STUDIO_LOOP1_SCRATCH"] = join(root, "scratch");
    outDir = join(root, "out");
    keyDir = join(root, "keys");
    for (const [i, color] of COLORS.entries()) {
      const path = join(root, `zz-still-${i + 1}.png`);
      await writeFile(path, encodePng(noisyImage(1280, 720, color, 7 + i)));
      stills.push(path);
    }
    // Ours shows the first still's picture for the whole clip (lossless, so only the pair pipeline softens it) and carries a tone.
    oursPath = join(root, "zz-ours-source.mp4");
    await ffmpeg([
      "-y", "-loop", "1", "-framerate", "30", "-t", "8", "-i", stills[0] as string,
      "-f", "lavfi", "-t", "8", "-i", "sine=frequency=330:sample_rate=44100",
      "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
      "-c:v", "libx264", "-crf", "0", "-c:a", "aac", "-b:a", "96k", "-shortest", oursPath,
    ]);
    base = {
      refStills: stills, ours: oursPath, oursWindows: [{ start: 1, end: 3 }, { start: 4, end: 7 }], oursAt: [],
      piece: "unit-stills", round: 1, out: outDir, keyDir, cols: 2, tileWidth: 480, seed: 11, note: "synthetic stills pair",
    };
    await makeStillsPair(base);
  });

  after(() => removeDir(root));

  it("rejects bad options before any media work", async () => {
    const small = join(root, "zz-small.png");
    await writeFile(small, encodePng(noisyImage(320, 180, [90, 90, 90], 3)));
    const cases: [string, Partial<StillsMakeOptions>, RegExp][] = [
      ["no stills", { refStills: [] }, /--ref-stills needs 1-64/],
      ["windows and instants together", { oursAt: [1, 2, 3, 4] }, /not both/],
      ["neither windows nor instants", { oursWindows: [] }, /--ours-window/],
      ["instants that do not match the stills", { oursWindows: [], oursAt: [1, 2] }, /once per still/],
      ["the same still twice", { refStills: [stills[0] as string, stills[0] as string] }, /twice/],
      ["a still smaller than the profile", { refStills: [small] }, /at least 640x360/],
      ["a note naming a still", { note: `see ${basename(stills[0] as string)}` }, /pair stays blind/],
      ["a key folder inside the out folder", { keyDir: join(root, "out-bad", "keys") }, /separate folders/],
    ];
    for (const [label, change, message] of cases) {
      await assert.rejects(makeStillsPair({ ...base, out: join(root, "out-bad"), ...change }), (error: unknown) => error instanceof UsageError && message.test(error.message), label);
    }
  });

  it("the CLI refuses --ref-stills together with --ref or the video-only options", async () => {
    const common = ["make", "--ref-stills", stills[0] as string, "--ours", oursPath, "--ours-window", "1-3", "--piece", "cli", "--round", "1", "--out", join(root, "out-cli"), "--key-dir", join(root, "keys-cli")];
    for (const extra of [["--ref", oursPath], ["--ref-window", "1-2"], ["--ref-at", "2"], ["--mode", "sheet"], ["--frames", "4"], ["--step", "2"], ["--waves"]]) {
      assert.equal(await quiet(() => runPair([...common, ...extra])), 2, extra.join(" "));
    }
  });

  it("spreads the frames evenly across the windows", () => {
    const groups = sampleAcrossWindows([{ start: 1, end: 3 }, { start: 4, end: 7 }], 5, 25);
    assert.deepEqual(groups.map((g) => g.length), [2, 3]);
    const times = groups.flat();
    [1.5, 2.5, 4.5, 5.5, 6.5].forEach((expected, i) => assert.ok(Math.abs((times[i] ?? 0) - expected) < 0.05, `frame ${i}`));
    assert.throws(() => sampleAcrossWindows([{ start: 0, end: 0.2 }], 8, 25), UsageError);
  });

  it("writes equal sheets with one tile per still and per frame, and only the documented files", async () => {
    assert.deepEqual((await readdir(outDir)).sort(), ["A.png", "B.png", "audio.md", "critic-brief.md"]);
    const key = await readStillsKey(join(keyDir, keyFileName("unit-stills", 1)));
    const geometry = sheetGeometry({ tile: key.layout.tile, cols: 2, framesPerBlock: 4, blocks: 1 });
    for (const side of ["A", "B"] as const) {
      const sheet = decodePng(await readFile(join(outDir, `${side}.png`)));
      assert.deepEqual([sheet.width, sheet.height], [geometry.width, geometry.height]);
      let filled = 0;
      for (let f = 0; f < 4; f++) {
        const { x, y } = geometry.position(0, f);
        const [r, g, b] = pixel(sheet, x + key.layout.tile.width / 2, y + key.layout.tile.height / 2);
        if (r !== BACKGROUND[0] || g !== BACKGROUND[1] || b !== BACKGROUND[2]) filled++;
      }
      assert.equal(filled, 4, `side ${side}`);
    }
    const needles = [...stills.map((p) => basename(p)), basename(oursPath), "zz-still", "zz-ours-source", basename(root), "blind-pair-key", "oursSide"];
    for (const name of await readdir(outDir)) {
      const text = (await readFile(join(outDir, name))).toString("latin1").toLowerCase();
      for (const needle of needles) assert.ok(!text.includes(needle.toLowerCase()), `${name} contains "${needle}"`);
    }
  });

  it("keeps the sources, hashes and A/B mapping in the key only, and the tiles follow the order of the stills", async () => {
    const key = await readStillsKey(join(keyDir, keyFileName("unit-stills", 1)));
    assert.equal(key.oursSide, oursSideFor(11, "unit-stills", 1));
    assert.deepEqual(key.sources.referenceStills.map((s) => s.path), stills.map((p) => resolve(p)));
    for (const [i, source] of key.sources.referenceStills.entries()) {
      assert.equal(source.sha256, createHash("sha256").update(await readFile(stills[i] as string)).digest("hex"));
    }
    assert.equal(key.sources.ours.path, resolve(oursPath));
    assert.equal(key.rows.ours.flatMap((row) => row.frameTimes).length, 4);
    for (const [name, meta] of Object.entries(key.outputs)) assert.equal(createHash("sha256").update(await readFile(join(outDir, name))).digest("hex"), meta.sha256, name);

    const { width, height } = key.layout.tile;
    const geometry = sheetGeometry({ tile: key.layout.tile, cols: 2, framesPerBlock: 4, blocks: 1 });
    const stillsSheet = decodePng(await readFile(join(outDir, `${key.referenceSide}.png`)));
    const oursSheet = decodePng(await readFile(join(outDir, `${key.oursSide}.png`)));
    COLORS.forEach((color, f) => {
      const { x, y } = geometry.position(0, f);
      const fromStill = meanColor(sheetTile(stillsSheet, x, y, width, height));
      const fromOurs = meanColor(sheetTile(oursSheet, x, y, width, height));
      color.forEach((c, k) => {
        assert.ok(Math.abs((fromStill[k] ?? 0) - c) < 30, `still ${f} channel ${k}: ${fromStill[k]} vs ${c}`);
        assert.ok(Math.abs((fromOurs[k] ?? 0) - (COLORS[0]?.[k] ?? 0)) < 30, `ours tile ${f} channel ${k}`);
      });
    });
  });

  it("puts the stills through the same lossy pipeline as ours", async (t) => {
    const key = await readStillsKey(join(keyDir, keyFileName("unit-stills", 1)));
    const { width, height } = key.layout.tile;
    const geometry = sheetGeometry({ tile: key.layout.tile, cols: 2, framesPerBlock: 4, blocks: 1 });
    const first = geometry.position(0, 0);
    // Ours' third tile sits in the second window, more than 3 s into its encode: as settled as the still, which is sampled after 3 s.
    const settled = geometry.position(0, 2);
    const stillTile = sheetTile(decodePng(await readFile(join(outDir, `${key.referenceSide}.png`))), first.x, first.y, width, height);
    const oursTile = sheetTile(decodePng(await readFile(join(outDir, `${key.oursSide}.png`))), settled.x, settled.y, width, height);
    const plain = await extractTile(stills[0] as string, 0, 25, key.layout.tile);
    // Mean absolute step between neighbouring pixels: what blur and compression change, and what noise (our stand-in for fine detail) feeds.
    const edgeEnergy = (rgb: Buffer): number => {
      let total = 0;
      for (let y = 0; y < height - 1; y++) {
        for (let x = 0; x < width - 1; x++) {
          const i = (y * width + x) * 3 + 1;
          total += Math.abs((rgb[i] ?? 0) - (rgb[i + 3] ?? 0)) + Math.abs((rgb[i] ?? 0) - (rgb[i + width * 3] ?? 0));
        }
      }
      return total / (2 * (width - 1) * (height - 1));
    };
    const [stillEdges, oursEdges, plainEdges] = [edgeEnergy(stillTile), edgeEnergy(oursTile), edgeEnergy(plain)] as [number, number, number];
    const stillMean = meanColor(stillTile);
    const oursMean = meanColor(oursTile);
    const shift = stillMean.map((v, k) => v - (oursMean[k] ?? 0));
    t.diagnostic(
      `edge energy still ${stillEdges.toFixed(2)}, ours ${oursEdges.toFixed(2)}, plain downscale ${plainEdges.toFixed(2)}; ` +
        `mean colour shift still-ours ${shift.map((v) => v.toFixed(1)).join("/")}; mean abs pixel difference still-ours ${meanAbsDiff(stillTile, oursTile).toFixed(2)}`,
    );
    // The same picture on both sides: equally soft after the profile (so no side is told apart by artefacts), clearly softer than a plain
    // downscale (so the still did go through the lossy pipeline), and no tonal shift between the still path and the video path.
    assert.ok(stillEdges / oursEdges > 0.5 && stillEdges / oursEdges < 2, `edge energy still ${stillEdges} vs ours ${oursEdges}`);
    assert.ok(stillEdges < plainEdges * 0.8, `edge energy still ${stillEdges} vs plain downscale ${plainEdges}`);
    assert.ok(shift.every((v) => Math.abs(v) < 8), `mean colour shift still-ours ${shift.join("/")}`);
  });

  it("writes the brief for stills and an audio.md that keeps ours' numbers", async () => {
    const key = await readStillsKey(join(keyDir, keyFileName("unit-stills", 1)));
    const brief = await readFile(join(outDir, "critic-brief.md"), "utf8");
    assert.match(brief, /one block of 4 stills/);
    assert.match(brief, /one block of 4 frames/);
    assert.match(brief, /not equal moments of the same video/);
    assert.match(brief, /graphics, typography, layout, pacing cues and captions/);
    assert.match(brief, /Ignore the presenter/);
    assert.match(brief, /synthetic stills pair/);
    const audio = await readFile(join(outDir, "audio.md"), "utf8");
    for (const label of ["Length \\(s\\)", "Integrated loudness \\(LUFS\\)"]) {
      const cells = new RegExp(`^\\| ${label} \\| (.*) \\| (.*) \\|$`, "m").exec(audio);
      assert.ok(cells, label);
      const [mine, theirs] = key.oursSide === "A" ? [cells[1], cells[2]] : [cells[2], cells[1]];
      assert.equal(theirs, "not measurable from stills", label);
      assert.notEqual(mine, "not measurable from stills", label);
    }
    assert.match(audio, /^\| Length \(s\) \| (\d+\.\d|not measurable from stills) \| (\d+\.\d|not measurable from stills) \|$/m);
  });

  it("takes one frame per --ours-at instant through the CLI, and reveal reads the stills key", async () => {
    const out = join(root, "out-at");
    const code = await runPair([
      "make", ...stills.flatMap((s) => ["--ref-stills", s]), "--ours", oursPath, ...["1.5", "3", "4.5", "6"].flatMap((s) => ["--ours-at", s]),
      "--piece", "unit-at", "--round", "2", "--out", out, "--key-dir", keyDir, "--cols", "2", "--seed", "5",
    ]);
    assert.equal(code, 0);
    const keyPath = join(keyDir, keyFileName("unit-at", 2));
    const key = await readStillsKey(keyPath);
    assert.deepEqual(key.rows.ours.map((row) => row.at), [1.5, 3, 4.5, 6]);
    assert.ok(key.rows.ours.every((row) => row.window === null && row.frameTimes.length === 1));
    assert.equal(key.oursSide, oursSideFor(5, "unit-at", 2));
    assert.deepEqual((await readdir(out)).sort(), ["A.png", "B.png", "audio.md", "critic-brief.md"]);
    const result = await revealPair({ keyPath, pick: key.oursSide, gap: "synthetic gap" });
    assert.equal(result.pick, "ours");
    assert.equal(result[key.oursSide], "ours");
  });
});
