import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { windowStats, toDbfs, createLevelWindows } from "../level-stats.js";

const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test("a constant offset has that mean, that RMS, and no level once the mean is removed", () => {
  const s = windowStats(new Float32Array(1000).fill(0.03));
  close(s.mean, Math.fround(0.03));
  close(s.rms, Math.fround(0.03));
  close(s.acRms, 0);
});

test("a full-scale sine has RMS 1/sqrt(2) (about -3 dBFS) and no DC", () => {
  const n = 48000;
  const sine = Float64Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 100 * i) / n));
  const s = windowStats(sine);
  close(s.mean, 0, 1e-12);
  close(s.rms, Math.SQRT1_2, 1e-12);
  close(s.acRms, Math.SQRT1_2, 1e-12);
  close(toDbfs(s.rms), -3.0103, 1e-4);
});

test("removing the mean separates a sine from a DC offset", () => {
  const n = 48000;
  const x = Float64Array.from({ length: n }, (_, i) => 0.02 + 0.01 * Math.sin((2 * Math.PI * 50 * i) / n));
  const s = windowStats(x);
  close(s.mean, 0.02, 1e-12);
  close(s.acRms, 0.01 * Math.SQRT1_2, 1e-12);
  close(s.rms, Math.sqrt(0.02 ** 2 + (0.01 * Math.SQRT1_2) ** 2), 1e-12);
});

test("toDbfs: 1 is 0 dBFS, 0.1 is -20, silence is -Infinity", () => {
  assert.equal(toDbfs(1), 0);
  close(toDbfs(0.1), -20);
  assert.equal(toDbfs(0), -Infinity);
});

test("property: rms^2 = mean^2 + acRms^2, and acRms <= rms", () => {
  fc.assert(
    fc.property(fc.float32Array({ minLength: 1, maxLength: 500, min: -1, max: 1, noNaN: true }), (x) => {
      const { mean, rms, acRms } = windowStats(x);
      close(rms * rms, mean * mean + acRms * acRms, 1e-9);
      assert.ok(acRms <= rms + 1e-12);
    }),
  );
});

test("property: windows are the same whatever the block sizes", () => {
  fc.assert(
    fc.property(
      fc.float32Array({ maxLength: 3000, min: -1, max: 1, noNaN: true }),
      fc.array(fc.integer({ min: 1, max: 700 }), { minLength: 1, maxLength: 6 }),
      (x, sizes) => {
        const whole = createLevelWindows(1000, { windowSeconds: 0.25 });
        const split = createLevelWindows(1000, { windowSeconds: 0.25 });
        const a = whole.push(x);
        const b = [];
        let at = 0;
        for (let i = 0; at < x.length; i++) {
          const size = sizes[i % sizes.length];
          b.push(...split.push(x.subarray(at, at + size)));
          at += size;
        }
        assert.deepEqual(b, a);
        assert.equal(a.length, Math.floor(x.length / 250));
        a.forEach((w, i) => assert.equal(w.startSample, i * 250));
      },
    ),
  );
});

test("history keeps the last 5 s and finds the quietest and loudest half-second", () => {
  const rate = 1000;
  const w = createLevelWindows(rate); // 500-sample windows, 10 kept
  assert.equal(w.range(), null);
  // 12 windows with levels 0.01 .. 0.12; the first two drop out of the history.
  for (let k = 1; k <= 12; k++) w.push(new Float32Array(500).fill(k / 100));
  const { quietest, loudest, count } = w.range();
  assert.equal(count, 10);
  close(quietest.rms, Math.fround(0.03));
  close(loudest.rms, Math.fround(0.12));
  assert.equal(w.latest, loudest);
});

test("rejects bad input", () => {
  assert.throws(() => windowStats([]), TypeError);
  assert.throws(() => createLevelWindows(0), TypeError);
});
