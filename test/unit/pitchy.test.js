import { test } from "node:test";
import assert from "node:assert/strict";
import { SAMPLE_RATES, TONE_HZ, TOLERANCE_HZ, checkTone } from "../pitch-check.js";

for (const sampleRate of SAMPLE_RATES) {
  test(`vendored Pitchy finds ${TONE_HZ} Hz within ±${TOLERANCE_HZ} Hz at ${sampleRate} Hz`, () => {
    const r = checkTone(sampleRate);
    assert.ok(
      r.pass,
      `got ${r.pitch.toFixed(3)} Hz (error ${r.error.toFixed(3)} Hz, clarity ${r.clarity.toFixed(3)})`,
    );
  });
}
