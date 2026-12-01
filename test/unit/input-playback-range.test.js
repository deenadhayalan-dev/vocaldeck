import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { alignedStartFrame, trimToRange } from "../../core/input/playback-range.js";

/** Bit-for-bit equality of two Float32Arrays. */
function sameBits(a, b) {
  if (a.length !== b.length) return false;
  const x = new Uint32Array(a.buffer, a.byteOffset, a.length);
  const y = new Uint32Array(b.buffer, b.byteOffset, b.length);
  return x.every((v, i) => v === y[i]);
}

// Values a worklet sees outside the file. 7 is outside [-1, 1] and can't come
// from the clip, so any leaked frame shows up in the comparison.
const FILLER = 7;

/**
 * Simulate what the capture worklet sees: filler, then the clip from
 * `startFrame`, then filler, cut into blocks that start at `firstBlockFrame`.
 */
function simulateFeed(clip, startFrame, firstBlockFrame, blockSizes) {
  const feed = [];
  let frame = firstBlockFrame;
  let i = 0;
  while (frame < startFrame + clip.length + 300) {
    const size = blockSizes[i++ % blockSizes.length];
    const samples = new Float32Array(size);
    for (let k = 0; k < size; k++) {
      const f = frame + k;
      samples[k] = f >= startFrame && f < startFrame + clip.length ? clip[f - startFrame] : FILLER;
    }
    feed.push({ frame, samples });
    frame += size;
  }
  return feed;
}

function runTrim(feed, startFrame, endFrame) {
  const kept = feed.map((b) => trimToRange(b.samples, b.frame, startFrame, endFrame)).filter(Boolean);
  const joined = new Float32Array(kept.reduce((n, k) => n + k.samples.length, 0));
  let at = 0;
  for (const k of kept) {
    joined.set(k.samples, at);
    at += k.samples.length;
  }
  return { kept, joined };
}

const clip = fc.float32Array({ maxLength: 1500, min: -1, max: 1, noNaN: true });
const currentFrame = fc.integer({ min: 0, max: 10_000_000 });
const leadFrames = fc.integer({ min: 0, max: 48000 });

test("aligned start: an example", () => {
  assert.equal(alignedStartFrame(1000, 4800), 5888); // ceil(5800 / 128) * 128
  assert.equal(alignedStartFrame(256, 0), 256);
});

test("property: the aligned start is a block boundary no earlier than requested and less than a block later", () => {
  fc.assert(
    fc.property(currentFrame, leadFrames, fc.integer({ min: 1, max: 4096 }), (now, lead, q) => {
      const start = alignedStartFrame(now, lead, q);
      assert.equal(start % q, 0);
      assert.ok(start >= now + lead && start < now + lead + q);
    }),
  );
});

test("property: with 128-frame blocks, trimming gives exactly the clip, starting at sample 0 with no gaps", () => {
  fc.assert(
    fc.property(clip, currentFrame, leadFrames, (c, now, lead) => {
      const firstBlockFrame = Math.floor(now / 128) * 128;
      const startFrame = alignedStartFrame(now, lead);
      const feed = simulateFeed(c, startFrame, firstBlockFrame, [128]);
      const { kept, joined } = runTrim(feed, startFrame, startFrame + c.length);

      assert.ok(sameBits(joined, c), "joined output differs from the clip");
      let expected = 0;
      for (const k of kept) {
        assert.equal(k.startSample, expected);
        expected += k.samples.length;
      }
      if (c.length > 0) assert.equal(kept[0].startSample, 0);
      else assert.equal(kept.length, 0);
    }),
  );
});

test("property: trimming still gives exactly the clip when block sizes vary and the start isn't aligned", () => {
  fc.assert(
    fc.property(
      clip,
      fc.integer({ min: 0, max: 100_000 }),
      fc.integer({ min: 0, max: 2000 }),
      fc.array(fc.integer({ min: 1, max: 512 }), { minLength: 1, maxLength: 8 }),
      (c, firstBlockFrame, offset, sizes) => {
        const startFrame = firstBlockFrame + offset;
        const feed = simulateFeed(c, startFrame, firstBlockFrame, sizes);
        const { kept, joined } = runTrim(feed, startFrame, startFrame + c.length);
        assert.ok(sameBits(joined, c));
        let expected = 0;
        for (const k of kept) {
          assert.equal(k.startSample, expected);
          expected += k.samples.length;
        }
      },
    ),
  );
});

test("a block wholly before or after the range gives null", () => {
  const block = new Float32Array(128);
  assert.equal(trimToRange(block, 0, 128, 256), null);
  assert.equal(trimToRange(block, 256, 128, 256), null);
  assert.equal(trimToRange(block, 0, 50, 50), null);
});

test("rejects bad arguments", () => {
  assert.throws(() => alignedStartFrame(-1, 0), TypeError);
  assert.throws(() => alignedStartFrame(0, 1.5), TypeError);
  assert.throws(() => alignedStartFrame(0, 0, 0), TypeError);
  const block = new Float32Array(4);
  assert.throws(() => trimToRange([0, 0], 0, 0, 1), TypeError);
  assert.throws(() => trimToRange(block, -1, 0, 1), TypeError);
  assert.throws(() => trimToRange(block, 0, 10, 5), TypeError);
  assert.throws(() => trimToRange(block, 0, NaN, 5), TypeError);
});
