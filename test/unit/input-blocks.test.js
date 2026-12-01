import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { splitIntoBlocks } from "../../core/input/blocks.js";

/** Bit-for-bit equality of two Float32Arrays. */
function sameBits(a, b) {
  if (a.length !== b.length) return false;
  const x = new Uint32Array(a.buffer, a.byteOffset, a.length);
  const y = new Uint32Array(b.buffer, b.byteOffset, b.length);
  return x.every((v, i) => v === y[i]);
}

/** Join block samples back into one array. */
function join(blocks) {
  const out = new Float32Array(blocks.reduce((n, b) => n + b.samples.length, 0));
  let at = 0;
  for (const b of blocks) {
    out.set(b.samples, at);
    at += b.samples.length;
  }
  return out;
}

// Any 32-bit float, NaN and infinities included: blocks must copy bits untouched.
const samples = fc.float32Array({ maxLength: 2000 });
const blockSize = fc.integer({ min: 1, max: 512 });
const sampleRate = fc.constantFrom(44100, 48000);
const startSample = fc.integer({ min: 0, max: 1_000_000 });

test("splits into full blocks and a shorter last block", () => {
  const blocks = [...splitIntoBlocks(new Float32Array(300), 128, 48000)];
  assert.deepEqual(blocks.map((b) => b.samples.length), [128, 128, 44]);
  assert.deepEqual(blocks.map((b) => b.startSample), [0, 128, 256]);
  assert.ok(blocks.every((b) => b.sampleRate === 48000));
});

test("property: joining the blocks gives back the input exactly", () => {
  fc.assert(
    fc.property(samples, blockSize, sampleRate, (s, size, rate) => {
      assert.ok(sameBits(join([...splitIntoBlocks(s, size, rate)]), s));
    }),
  );
});

test("property: every block except the last is full size, and none is empty", () => {
  fc.assert(
    fc.property(samples, blockSize, sampleRate, (s, size, rate) => {
      const blocks = [...splitIntoBlocks(s, size, rate)];
      blocks.forEach((b, i) => {
        if (i < blocks.length - 1) assert.equal(b.samples.length, size);
        else assert.ok(b.samples.length >= 1 && b.samples.length <= size);
      });
    }),
  );
});

test("property: startSample follows on with no gaps and sampleRate is passed through", () => {
  fc.assert(
    fc.property(samples, blockSize, sampleRate, startSample, (s, size, rate, first) => {
      let expected = first;
      for (const b of splitIntoBlocks(s, size, rate, first)) {
        assert.equal(b.startSample, expected);
        assert.equal(b.sampleRate, rate);
        expected += b.samples.length;
      }
      assert.equal(expected, first + s.length);
    }),
  );
});

test("property: two block sizes give the same joined samples", () => {
  fc.assert(
    fc.property(samples, blockSize, blockSize, sampleRate, (s, a, b, rate) => {
      assert.ok(sameBits(join([...splitIntoBlocks(s, a, rate)]), join([...splitIntoBlocks(s, b, rate)])));
    }),
  );
});

test("empty input gives no blocks", () => {
  assert.equal([...splitIntoBlocks(new Float32Array(0), 128, 44100)].length, 0);
});

test("rejects bad arguments at call time, before iterating", () => {
  const s = new Float32Array(10);
  assert.throws(() => splitIntoBlocks(s, 0, 48000), TypeError);
  assert.throws(() => splitIntoBlocks(s, 1.5, 48000), TypeError);
  assert.throws(() => splitIntoBlocks(s, NaN, 48000), TypeError);
  assert.throws(() => splitIntoBlocks(s, 128, 0), TypeError);
  assert.throws(() => splitIntoBlocks(s, 128, NaN), TypeError);
  assert.throws(() => splitIntoBlocks(s, 128, 48000, -1), TypeError);
  assert.throws(() => splitIntoBlocks([0, 0], 128, 48000), TypeError);
});
