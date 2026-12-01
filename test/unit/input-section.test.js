import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { config } from "../../core/config.js";
import { selectSection, sliderRange } from "../../core/input/section.js";

const sampleRate = fc.constantFrom(44100, 48000);
// Whole-file lengths from empty up to the 300 s file cap at 48 kHz.
const totalSamples = fc.integer({ min: 0, max: 300 * 48000 });
// Any start a slider or caller might pass, including NaN, ±Infinity and negatives.
const startSeconds = fc.oneof(
  fc.double({ min: -10, max: 400 }),
  fc.constantFrom(NaN, Infinity, -Infinity, -0, 0),
);
// The configured limit, plus other limits so the function doesn't depend on 15.
const maxClipSeconds = fc.oneof(fc.constant(config.maxClipSeconds), fc.double({ min: 0.05, max: 60, noNaN: true }));

const caseArb = fc.record({ total: totalSamples, rate: sampleRate, start: startSeconds, clip: maxClipSeconds });

test("examples at 48 kHz with the configured 15 s limit", () => {
  const rate = 48000;
  const clip = config.maxClipSeconds;
  assert.deepEqual(selectSection(10 * rate, rate, 3, clip), { startSample: 0, endSample: 10 * rate });
  assert.deepEqual(selectSection(40 * rate, rate, 5, clip), { startSample: 5 * rate, endSample: 20 * rate });
  assert.deepEqual(selectSection(40 * rate, rate, 30, clip), { startSample: 25 * rate, endSample: 40 * rate });
  assert.deepEqual(selectSection(40 * rate, rate, NaN, clip), { startSample: 0, endSample: 15 * rate });
  assert.deepEqual(sliderRange(40 * rate, rate, clip), { min: 0, max: 25, step: "any" });
});

test("property: the section is never longer than maxClipSeconds, and is that long when the file allows", () => {
  fc.assert(
    fc.property(caseArb, ({ total, rate, start, clip }) => {
      const { startSample, endSample } = selectSection(total, rate, start, clip);
      const maxSamples = Math.round(clip * rate);
      assert.ok(endSample - startSample <= maxSamples);
      assert.equal(endSample - startSample, Math.min(total, maxSamples));
    }),
  );
});

test("property: the section always lies inside the file, on whole samples", () => {
  fc.assert(
    fc.property(caseArb, ({ total, rate, start, clip }) => {
      const { startSample, endSample } = selectSection(total, rate, start, clip);
      assert.ok(Number.isInteger(startSample) && Number.isInteger(endSample));
      assert.ok(startSample >= 0 && startSample <= endSample && endSample <= total);
    }),
  );
});

test("property: a file no longer than the limit gives the whole file", () => {
  fc.assert(
    fc.property(sampleRate, startSeconds, maxClipSeconds, fc.double({ min: 0, max: 1, noNaN: true }), (rate, start, clip, f) => {
      const total = Math.floor(f * Math.round(clip * rate));
      assert.deepEqual(selectSection(total, rate, start, clip), { startSample: 0, endSample: total });
    }),
  );
});

test("property: a NaN or negative start counts as 0", () => {
  const badStart = fc.oneof(fc.constant(NaN), fc.constant(-Infinity), fc.double({ max: -Number.MIN_VALUE, noNaN: true }));
  fc.assert(
    fc.property(totalSamples, sampleRate, badStart, maxClipSeconds, (total, rate, start, clip) => {
      assert.equal(selectSection(total, rate, start, clip).startSample, 0);
    }),
  );
});

test("property: a later start never gives an earlier section", () => {
  fc.assert(
    fc.property(totalSamples, sampleRate, startSeconds, startSeconds, maxClipSeconds, (total, rate, a, b, clip) => {
      const [early, late] = [a, b].map((s) => (Number.isNaN(s) ? 0 : s)).sort((x, y) => x - y);
      assert.ok(selectSection(total, rate, early, clip).startSample <= selectSection(total, rate, late, clip).startSample);
    }),
  );
});

test("property: the slider's ends give the first and the last possible section", () => {
  fc.assert(
    fc.property(totalSamples, sampleRate, maxClipSeconds, (total, rate, clip) => {
      const range = sliderRange(total, rate, clip);
      assert.equal(range.min, 0);
      assert.ok(range.max >= 0);
      assert.equal(range.step, "any");
      assert.equal(selectSection(total, rate, range.min, clip).startSample, 0);
      assert.equal(selectSection(total, rate, range.max, clip).endSample, total);
    }),
  );
});

test("rejects bad arguments", () => {
  assert.throws(() => selectSection(-1, 48000, 0, 15), TypeError);
  assert.throws(() => selectSection(1.5, 48000, 0, 15), TypeError);
  assert.throws(() => selectSection(100, 0, 0, 15), TypeError);
  assert.throws(() => selectSection(100, 48000, 0, 0), TypeError);
  assert.throws(() => selectSection(100, 48000, 0, NaN), TypeError);
  assert.throws(() => sliderRange(100, NaN, 15), TypeError);
});
