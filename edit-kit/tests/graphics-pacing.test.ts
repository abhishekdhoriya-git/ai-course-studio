import assert from "node:assert/strict";
import { test } from "node:test";
import { cardLook, cardsTimeline, focusSchedule, focusWeights, pushInScale, revealStarts, withExit } from "../src/remotion/graphics/pacing.js";

const motion = { entranceFrames: 4, staggerFrames: 10, holdFrames: 34 };
const gapsOf = (starts: number[]): number[] => starts.slice(1).map((start, index) => start - (starts[index] ?? 0));
const lastOf = (starts: number[]): number => starts[starts.length - 1] ?? -1;
const near = (actual: number, expected: number, tolerance = 1e-9): boolean => Math.abs(actual - expected) <= tolerance;

test("reveal starts spread evenly and the last one finishes about one hold before the layer ends", () => {
  const starts = revealStarts(4, 300, motion);
  assert.deepEqual(starts, [0, 87, 175, 262]);
  assert.ok(Math.max(...gapsOf(starts)) - Math.min(...gapsOf(starts)) <= 1);
  for (const duration of [120, 165, 230, 300, 600]) {
    for (const count of [2, 3, 5]) {
      const last = lastOf(revealStarts(count, duration, motion));
      assert.ok(Math.abs(last - (duration - motion.holdFrames)) <= motion.entranceFrames, `${count} steps in ${duration}: last at ${last}`);
    }
  }
  assert.deepEqual(revealStarts(3, 300, motion, { first: 12, last: 100 }), [12, 56, 100]);
  assert.equal(lastOf(revealStarts(4, 165, motion, { tail: 12 })), 165 - motion.holdFrames - 12);
});

test("reveal starts keep the preset stagger and never start later than one entrance before the end", () => {
  const crowded = revealStarts(10, 120, motion);
  assert.ok(gapsOf(crowded).every((gap) => gap >= motion.staggerFrames));
  assert.ok(lastOf(crowded) <= 120 - motion.entranceFrames);
  assert.ok(lastOf(revealStarts(8, 60, motion)) <= 60 - motion.entranceFrames);
});

test("short or unknown layers degrade gracefully", () => {
  assert.deepEqual(revealStarts(6, 20, motion), [0, 3, 6, 10, 13, 16]);
  for (const duration of [0, 1, 3, 10]) {
    const starts = revealStarts(5, duration, motion);
    assert.equal(starts.length, 5);
    assert.ok(starts.every((start, index) => Number.isInteger(start) && start >= 0 && start >= (starts[index - 1] ?? 0)));
  }
  assert.deepEqual(revealStarts(3, undefined, motion, { first: 4 }), [4, 14, 24]);
  assert.deepEqual(revealStarts(0, 100, motion), []);
  assert.deepEqual(revealStarts(1, 100, motion, { first: 7 }), [7]);
});

test("the exit reserve adds the longest preset transition to the hold", () => {
  assert.equal(withExit(motion, [{ frames: 0 }, { frames: 17 }, { frames: 8 }]).holdFrames, 51);
  assert.equal(withExit(motion, []).holdFrames, motion.holdFrames);
  assert.equal(lastOf(revealStarts(3, 225, withExit(motion, [{ frames: 17 }]), { tail: 24 })), 225 - 34 - 17 - 24);
});

test("focus schedule: every card is focused once, in order, with consecutive cross-fades sharing one window", () => {
  const crossfade = 9;
  const slots = focusSchedule(3, 73, 196, crossfade);
  assert.deepEqual(slots, [
    { card: 0, inStart: 73, outStart: 111 },
    { card: 1, inStart: 111, outStart: 149 },
    { card: 2, inStart: 149, outStart: 187 },
  ]);
  assert.equal(focusSchedule(3, 73, 100, crossfade).length, 0);
  assert.deepEqual(focusSchedule(0, 0, 100, crossfade), []);

  const firstFull: number[] = [];
  for (let frame = 0; frame <= 230; frame += 1) {
    const weights = focusWeights(frame, slots, crossfade);
    const sum = weights.reduce((total, weight) => total + weight, 0);
    assert.ok(weights.every((weight) => weight >= 0 && weight <= 1) && sum <= 1 + 1e-9, `frame ${frame}: weights ${weights.join(",")}`);
    if (frame < 73 || frame >= 196) assert.equal(sum, 0, `frame ${frame} is outside the spotlight`);
    if (frame >= 82 && frame <= 187) assert.ok(near(sum, 1), `frame ${frame}: exactly one card's worth of focus`);
    weights.forEach((weight, card) => {
      if (weight > 0.999 && firstFull[card] === undefined) firstFull[card] = frame;
    });
  }
  assert.deepEqual(firstFull, [82, 120, 158]);
});

test("cards timeline: heading, spread entrances, spotlight after the last card lands, release one hold before the end", () => {
  const timeline = cardsTimeline(3, 230, motion, true);
  assert.deepEqual(timeline.cardStarts, [12, 36, 59]);
  assert.equal(timeline.crossfade, 8);
  assert.equal(timeline.enterFrames, 8);
  assert.deepEqual(timeline.focus, [
    { card: 0, inStart: 77, outStart: 114 },
    { card: 1, inStart: 114, outStart: 151 },
    { card: 2, inStart: 151, outStart: 188 },
  ]);
  assert.ok((timeline.focus[0]?.inStart ?? 0) >= lastOf(timeline.cardStarts) + timeline.enterFrames);
  assert.equal((timeline.focus[2]?.outStart ?? 0) + timeline.crossfade, 230 - motion.holdFrames);
  assert.deepEqual(timeline.bodyStarts, timeline.cardStarts.map((start) => start + Math.round(timeline.enterFrames * 0.8)));
  assert.equal(cardsTimeline(3, 230, motion, false).cardStarts[0], motion.entranceFrames);

  const short = cardsTimeline(3, 60, motion, true);
  assert.equal(short.focus.length, 0);
  assert.deepEqual(short.bodyStarts, short.cardStarts.map((start) => start + Math.round(short.enterFrames * 0.8)));
  assert.equal(cardsTimeline(3, undefined, motion, true).focus.length, 0);
});

test("spotlight look: focused card lifts about 10 %, the others dim and soften within the blur cap, neutral stays untouched", () => {
  const focused = cardLook(1, 1, 1920);
  assert.ok(near(focused.scale, 1.1) && focused.glow === 1 && focused.opacity === 1 && focused.blur === 0);
  const pushed = cardLook(0, 1, 1920);
  assert.ok(near(pushed.opacity, 0.42) && near(pushed.blur, 2.6) && pushed.scale === 1 && pushed.glow === 0);
  assert.ok(near(cardLook(0, 1, 1280).blur, (2.6 * 1280) / 1920));
  assert.deepEqual(cardLook(0, 0, 1280), { scale: 1, lift: 0, opacity: 1, blur: 0, glow: 0, unit: 1280 / 1920 });
});

test("push-in grows linearly from 1 to 1.025 over the layer and holds outside it", () => {
  assert.equal(pushInScale(0, 200), 1);
  assert.ok(near(pushInScale(199, 200), 1.025));
  assert.equal(pushInScale(-4, 200), 1);
  assert.equal(pushInScale(900, 200), pushInScale(199, 200));
  assert.equal(pushInScale(50, undefined), 1);
  let previous = 1;
  for (let frame = 0; frame < 200; frame += 1) {
    const scale = pushInScale(frame, 200);
    assert.ok(scale >= previous);
    previous = scale;
  }
});
