import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { mixToMono } from "../../core/input/mono.js";

/** Bit-for-bit equality of two Float32Arrays (tells -0 from 0 and compares NaN exactly). */
function sameBits(a, b) {
  if (a.length !== b.length) return false;
  const x = new Uint32Array(a.buffer, a.byteOffset, a.length);
  const y = new Uint32Array(b.buffer, b.byteOffset, b.length);
  return x.every((v, i) => v === y[i]);
}

/** One channel of `length` samples in [-1, 1]. */
const channel = (length) =>
  fc.float32Array({ minLength: length, maxLength: length, min: -1, max: 1, noNaN: true });

/** `count` channels, all the same length. */
const channels = (minCount, maxCount) =>
  fc
    .tuple(fc.integer({ min: minCount, max: maxCount }), fc.integer({ min: 0, max: 64 }))
    .chain(([count, length]) => fc.array(channel(length), { minLength: count, maxLength: count }));

test("averages stereo samples", () => {
  const left = new Float32Array([1, 0.5, -1, 0]);
  const right = new Float32Array([-1, 0.25, -1, 0.5]);
  assert.deepEqual(Array.from(mixToMono([left, right])), [0, 0.375, -1, 0.25]);
});

test("two copies of -0 stay -0", () => {
  const out = mixToMono([new Float32Array([-0]), new Float32Array([-0])]);
  assert.ok(Object.is(out[0], -0), `got ${Object.is(out[0], 0) ? "+0" : out[0]}`);
});

test("property: output length equals input length", () => {
  fc.assert(
    fc.property(channels(1, 8), (chs) => {
      assert.equal(mixToMono(chs).length, chs[0].length);
    }),
  );
});

test("property: mono input is returned unchanged (same array)", () => {
  fc.assert(
    fc.property(channel(32), (ch) => {
      assert.equal(mixToMono([ch]), ch);
    }),
  );
});

test("property: N copies of one channel give that channel exactly", () => {
  fc.assert(
    fc.property(fc.integer({ min: 2, max: 8 }), channel(32), (count, ch) => {
      const out = mixToMono(Array.from({ length: count }, () => ch.slice()));
      assert.ok(sameBits(out, ch));
    }),
  );
});

test("property: swapping two channels gives exactly the same result", () => {
  fc.assert(
    fc.property(channels(2, 2), ([a, b]) => {
      assert.ok(sameBits(mixToMono([a, b]), mixToMono([b, a])));
    }),
  );
});

// With 3 or more channels, floating-point addition is not associative, so a
// different order can round differently, e.g. (1 + 2^-60) - 1 = 0 but
// (1 - 1) + 2^-60 = 2^-60. The difference stays below one 32-bit rounding step.
const SHUFFLE_TOLERANCE = 2 ** -23;

test("property: shuffling 3 to 8 channels changes no sample by more than 2^-23", () => {
  const withShuffle = channels(3, 8).chain((chs) =>
    fc.tuple(fc.constant(chs), fc.shuffledSubarray(chs, { minLength: chs.length, maxLength: chs.length })),
  );
  fc.assert(
    fc.property(withShuffle, ([chs, shuffled]) => {
      const a = mixToMono(chs);
      const b = mixToMono(shuffled);
      for (let i = 0; i < a.length; i++) {
        assert.ok(Math.abs(a[i] - b[i]) <= SHUFFLE_TOLERANCE, `sample ${i}: ${a[i]} vs ${b[i]}`);
      }
    }),
  );
});

test("property: input within [-1, 1] gives output within [-1, 1]", () => {
  fc.assert(
    fc.property(channels(1, 8), (chs) => {
      for (const v of mixToMono(chs)) assert.ok(v >= -1 && v <= 1, `out of range: ${v}`);
    }),
  );
});

test("rejects bad input", () => {
  assert.throws(() => mixToMono([]), TypeError);
  assert.throws(() => mixToMono(undefined), TypeError);
  assert.throws(() => mixToMono([new Float32Array(4), new Float32Array(5)]), TypeError);
  assert.throws(() => mixToMono([[0, 0, 0]]), TypeError);
  assert.throws(() => mixToMono([new Float32Array(2), new Float64Array(2)]), TypeError);
});
