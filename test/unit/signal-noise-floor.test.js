import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { createNoiseFloor } from "../../core/signal/noise-floor.js";

const SETTINGS = { noiseFloorPercentile: 10, noiseFloorFrames: 150, noiseFloorMinFrames: 10 };

test("unknown until enough levels have been added", () => {
  const floor = createNoiseFloor(SETTINGS);
  for (let i = 0; i < 9; i++) {
    floor.add(-30);
    assert.equal(floor.value, null);
  }
  floor.add(-30);
  assert.equal(floor.value, -30);
});

test("takes the nearest-rank percentile", () => {
  const floor = createNoiseFloor(SETTINGS);
  for (let i = 1; i <= 100; i++) floor.add(-i); // -1 .. -100
  assert.equal(floor.value, -91); // 10th of 100, counted from the quietest
});

test("keeps only the last noiseFloorFrames levels, however long ago they were added", () => {
  const floor = createNoiseFloor(SETTINGS);
  for (let i = 0; i < 150; i++) floor.add(-40);
  for (let i = 0; i < 150; i++) floor.add(-25);
  assert.equal(floor.value, -25);
  assert.equal(floor.count, 150);
});

test("ignores NaN and +Infinity, keeps -Infinity (digital silence)", () => {
  const floor = createNoiseFloor({ ...SETTINGS, noiseFloorMinFrames: 1 });
  floor.add(NaN);
  floor.add(Infinity);
  assert.equal(floor.count, 0);
  floor.add(-Infinity);
  assert.equal(floor.value, -Infinity);
});

test("property: the floor is one of the kept levels and no louder than their median", () => {
  fc.assert(
    fc.property(fc.array(fc.double({ min: -120, max: 0, noNaN: true }), { minLength: 10, maxLength: 400 }), (levels) => {
      const floor = createNoiseFloor(SETTINGS);
      for (const db of levels) floor.add(db);
      const kept = levels.slice(-150).sort((a, b) => a - b);
      assert.ok(kept.includes(floor.value));
      assert.ok(floor.value <= kept[(kept.length - 1) >> 1]);
    }),
  );
});

test("rejects bad settings", () => {
  assert.throws(() => createNoiseFloor({ ...SETTINGS, noiseFloorPercentile: 101 }), TypeError);
  assert.throws(() => createNoiseFloor({ ...SETTINGS, noiseFloorFrames: 0 }), TypeError);
  assert.throws(() => createNoiseFloor({ ...SETTINGS, noiseFloorMinFrames: 151 }), TypeError);
});
