import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { levelDb } from "../../core/signal/level.js";
import { tone } from "./synth.js";

test("a full-scale sine is about -3.01 dBFS; a constant 1 is 0 dBFS", () => {
  const sine = Float32Array.from({ length: 4800 }, (_, i) => Math.sin((2 * Math.PI * 100 * i) / 48000));
  assert.ok(Math.abs(levelDb(sine) + 3.0103) < 0.01);
  assert.equal(levelDb(new Float32Array(10).fill(1)), 0);
});

test("generated tones come out at the level asked for", () => {
  for (const db of [-40, -20, -6]) assert.ok(Math.abs(levelDb(tone(220, 44100, 0.5, db)) - db) < 0.05);
});

test("digital silence is -Infinity", () => {
  assert.equal(levelDb(new Float32Array(100)), -Infinity);
});

test("property: doubling the samples adds about 6.02 dB", () => {
  fc.assert(
    fc.property(fc.float32Array({ minLength: 1, maxLength: 500, min: Math.fround(-0.4), max: Math.fround(0.4), noNaN: true }), (s) => {
      fc.pre(s.some((v) => Math.abs(v) > 1e-6));
      const doubled = s.map((v) => v * 2);
      assert.ok(Math.abs(levelDb(doubled) - levelDb(s) - 6.0206) < 1e-3);
    }),
  );
});

test("rejects an empty frame", () => {
  assert.throws(() => levelDb(new Float32Array(0)), TypeError);
});
