import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { config } from "../../core/config.js";
import { checkFileSize, checkDuration } from "../../core/input/limits.js";
import { selectSection } from "../../core/input/section.js";

test("file size: exactly at the cap is allowed, one byte over is rejected, empty is rejected", () => {
  assert.deepEqual(checkFileSize(config.maxFileBytes), { ok: true, code: "ok" });
  assert.deepEqual(checkFileSize(config.maxFileBytes + 1), { ok: false, code: "too-big" });
  assert.deepEqual(checkFileSize(1), { ok: true, code: "ok" });
  assert.deepEqual(checkFileSize(0), { ok: false, code: "empty" });
});

test("file size: rejects a size that isn't a whole number of bytes", () => {
  for (const bad of [-1, 1.5, NaN, Infinity, "10", undefined]) {
    assert.throws(() => checkFileSize(bad), TypeError, String(bad));
  }
});

test("file size: uses the cap it is given", () => {
  assert.equal(checkFileSize(11, { maxFileBytes: 10 }).code, "too-big");
});

test("duration: limits are inclusive", () => {
  const { maxClipSeconds, maxFileSeconds } = config;
  assert.deepEqual(checkDuration(0), { ok: true, code: "ok" });
  assert.deepEqual(checkDuration(maxClipSeconds), { ok: true, code: "ok" });
  assert.deepEqual(checkDuration(nextUp(maxClipSeconds)), { ok: true, code: "needs-section" });
  assert.deepEqual(checkDuration(maxFileSeconds), { ok: true, code: "needs-section" });
  assert.deepEqual(checkDuration(nextUp(maxFileSeconds)), { ok: false, code: "too-long" });
  assert.deepEqual(checkDuration(412), { ok: false, code: "too-long" });
});

test("property: a missing, non-finite or negative duration is unknown", () => {
  const unknownDuration = fc.oneof(
    fc.constantFrom(NaN, Infinity, -Infinity, undefined, null, "12", {}),
    fc.double({ max: -Number.MIN_VALUE, noNaN: true }),
  );
  fc.assert(
    fc.property(unknownDuration, (d) => {
      assert.deepEqual(checkDuration(d), { ok: true, code: "unknown" });
    }),
  );
});

test("property: needs-section exactly when selectSection gives less than the whole file", () => {
  // After decoding, the duration is AudioBuffer.duration = length / sampleRate.
  fc.assert(
    fc.property(
      fc
        .integer({ min: 8000, max: 96000 })
        .chain((rate) => fc.tuple(fc.constant(rate), fc.integer({ min: 1, max: config.maxFileSeconds * rate }))),
      ([rate, total]) => {
        const seconds = total / rate;
        const result = checkDuration(seconds);
        assert.notEqual(result.code, "too-long");
        const { startSample, endSample } = selectSection(total, rate, 0, config.maxClipSeconds);
        assert.equal(result.code === "needs-section", endSample - startSample < total, `${total} samples at ${rate} Hz`);
      },
    ),
  );
});

/** The next double above x (x > 0). */
function nextUp(x) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  view.setBigUint64(0, view.getBigUint64(0) + 1n);
  return view.getFloat64(0);
}
