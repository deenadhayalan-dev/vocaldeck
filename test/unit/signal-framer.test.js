import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { config } from "../../core/config.js";
import { createFramer, frameSizes } from "../../core/signal/framer.js";

const SETTINGS = config.signal;
const rate = fc.constantFrom(44100, 48000);

/** Samples whose value is their own index (exact in float32 below 2^24). */
const ramp = (n) => Float32Array.from({ length: n }, (_, i) => i);

/** Push `samples` in blocks of the given sizes (cycled), collecting frames. */
function frameAll(samples, sampleRate, sizes) {
  const framer = createFramer(sampleRate, SETTINGS);
  const frames = [];
  let at = 0;
  let k = 0;
  while (at < samples.length) {
    const size = sizes[k++ % sizes.length];
    frames.push(...framer.push(samples.subarray(at, at + size)));
    at += size;
  }
  return { framer, frames };
}

test("window and hop in samples at 44.1 kHz and 48 kHz", () => {
  assert.deepEqual(frameSizes(44100, SETTINGS), { windowSamples: 1896, hopSamples: 882 });
  assert.deepEqual(frameSizes(48000, SETTINGS), { windowSamples: 2064, hopSamples: 960 });
});

test("property: frames sit on the grid, hold the right samples and have exact centre times", () => {
  fc.assert(
    fc.property(rate, fc.integer({ min: 0, max: 7000 }), fc.array(fc.integer({ min: 1, max: 3000 }), { minLength: 1, maxLength: 5 }),
      (sr, n, sizes) => {
        const { framer, frames } = frameAll(ramp(n), sr, sizes);
        const { windowSamples: W, hopSamples: H } = framer;
        const expected = n >= W ? Math.floor((n - W) / H) + 1 : 0;
        assert.equal(frames.length, expected);
        frames.forEach((f, k) => {
          assert.equal(f.index, k);
          assert.equal(f.startSample, k * H);
          assert.equal(f.time, (k * H + W / 2) / sr);
          assert.equal(f.samples.length, W);
          assert.equal(f.samples[0], k * H);
          assert.equal(f.samples[W - 1], k * H + W - 1);
        });
      }),
    { numRuns: 60 },
  );
});

test("property: block sizes don't change the frames", () => {
  fc.assert(
    fc.property(rate, fc.float32Array({ minLength: 2000, maxLength: 6000, noDefaultInfinity: true, noNaN: true }),
      fc.array(fc.integer({ min: 1, max: 2500 }), { minLength: 1, maxLength: 6 }),
      (sr, samples, sizes) => {
        const whole = frameAll(samples, sr, [samples.length]).frames;
        const split = frameAll(samples, sr, sizes).frames;
        assert.deepEqual(split, whole);
      }),
    { numRuns: 40 },
  );
});

test("returned frames are copies: later pushes don't change them", () => {
  const framer = createFramer(48000, SETTINGS);
  const [first] = framer.push(new Float32Array(2064).fill(0.5));
  framer.push(new Float32Array(2000).fill(-0.5));
  assert.ok(first.samples.every((v) => v === 0.5));
});

test("frame times match at 44.1 kHz and 48 kHz to within one sample", () => {
  const a = frameAll(new Float32Array(44100 * 15), 44100, [128]).frames;
  const b = frameAll(new Float32Array(48000 * 15), 48000, [128]).frames;
  assert.equal(a.length, b.length);
  for (let k = 0; k < a.length; k++) assert.ok(Math.abs(a[k].time - b[k].time) <= 1 / 44100, `frame ${k}`);
});

test("rejects bad arguments", () => {
  assert.throws(() => frameSizes(0, SETTINGS), TypeError);
  assert.throws(() => frameSizes(NaN, SETTINGS), TypeError);
  assert.throws(() => frameSizes(48000, { frameMs: 20, hopMs: 43 }), TypeError);
  assert.throws(() => frameSizes(48000, { frameMs: 43, hopMs: 0 }), TypeError);
  assert.throws(() => createFramer(48000, SETTINGS).push([0, 1]), TypeError);
});
