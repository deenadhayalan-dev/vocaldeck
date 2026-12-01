import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { createClipBuffer } from "../../core/input/clip-buffer.js";

/** Bit-for-bit equality of two Float32Arrays. */
function sameBits(a, b) {
  if (a.length !== b.length) return false;
  const x = new Uint32Array(a.buffer, a.byteOffset, a.length);
  const y = new Uint32Array(b.buffer, b.byteOffset, b.length);
  return x.every((v, i) => v === y[i]);
}

function join(blocks) {
  const out = new Float32Array(blocks.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of blocks) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}

const maxSamples = fc.integer({ min: 1, max: 2000 });
const blocks = fc.array(fc.float32Array({ maxLength: 300 }), { maxLength: 30 });

test("property: never holds more than the limit, and holds the joined blocks cut at the limit", () => {
  fc.assert(
    fc.property(maxSamples, blocks, (max, bs) => {
      const buf = createClipBuffer(max);
      for (const b of bs) {
        buf.push(b);
        assert.ok(buf.length <= max);
      }
      assert.ok(sameBits(buf.toSamples(), join(bs).subarray(0, max)));
      assert.equal(buf.length, Math.min(max, join(bs).length));
    }),
  );
});

test("property: full is true exactly when the limit is reached", () => {
  fc.assert(
    fc.property(maxSamples, blocks, (max, bs) => {
      const buf = createClipBuffer(max);
      let pushed = 0;
      for (const b of bs) {
        pushed += b.length;
        assert.equal(buf.push(b).full, pushed >= max);
      }
    }),
  );
});

test("property: later changes to a pushed block don't change the buffer", () => {
  fc.assert(
    fc.property(maxSamples, blocks, (max, bs) => {
      // Push copies so fast-check's own values stay untouched for shrinking.
      const copies = bs.map((b) => b.slice());
      const buf = createClipBuffer(max);
      for (const b of copies) buf.push(b);
      const before = buf.toSamples();
      for (const b of copies) b.fill(0.25);
      assert.ok(sameBits(buf.toSamples(), before));
    }),
  );
});

test("pushing after full keeps nothing more", () => {
  const buf = createClipBuffer(3);
  assert.equal(buf.push(new Float32Array([1, 2, 3, 4])).full, true);
  assert.equal(buf.push(new Float32Array([5])).full, true);
  assert.deepEqual(Array.from(buf.toSamples()), [1, 2, 3]);
});

test("rejects bad arguments", () => {
  for (const bad of [0, -1, 1.5, NaN, Infinity, "10"]) {
    assert.throws(() => createClipBuffer(bad), TypeError, String(bad));
  }
  assert.throws(() => createClipBuffer(4).push([1, 2]), TypeError);
});
