// Pitch compared with the baseline, for steering: values, the gap hold, defaults while learning.
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { config } from "../../core/config.js";
import { createRelativePitch, semitonesFrom } from "../../core/baseline/relative-pitch.js";
import { reading, shift } from "./gesture-synth.js";

const S = config.steering;
const D = config.baseline.defaults;
const hop = config.signal.hopMs;
/** A ready baseline centred on 120 Hz. */
const READY = Object.freeze({ ready: true, source: "calibration", pitchLowHz: 105, pitchCentreHz: 120, pitchHighHz: 140, levelMedianDb: -22, levelHighDb: -20 });
const LEARNING = Object.freeze({ ready: false, source: "default", pitchLowHz: D.pitchLowHz, pitchCentreHz: D.pitchCentreHz, pitchHighHz: D.pitchHighHz, levelMedianDb: null, levelHighDb: null });
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test("ready: semitones from the speaker's centre; ±rangeSemitones reaches ±1, and beyond is clamped", () => {
  const rp = createRelativePitch();
  const cases = [[0, 0], [3, 0.5], [-3, -0.5], [S.rangeSemitones, 1], [-S.rangeSemitones, -1], [9, 1], [-12, -1]];
  cases.forEach(([st, pos], i) => {
    const s = rp.step(reading(i, { pitch: shift(120, st) }), READY);
    assert.ok(near(s.semitones, st, 1e-9), `${st} st`);
    assert.ok(near(s.position, pos), `${st} st -> ${s.position}`);
    assert.equal(s.held, false);
    assert.equal(s.ready, true);
  });
});

test("learning: measured from the default centre, with the broad default low/high as the edges", () => {
  const rp = createRelativePitch();
  assert.ok(near(rp.step(reading(0, { pitch: D.pitchHighHz }), LEARNING).position, 1));
  assert.ok(near(rp.step(reading(1, { pitch: D.pitchLowHz }), LEARNING).position, -1));
  const s = rp.step(reading(2, { pitch: 120 }), LEARNING);
  assert.ok(near(s.semitones, semitonesFrom(120, D.pitchCentreHz)));
  assert.ok(near(s.position, semitonesFrom(120, D.pitchCentreHz) / semitonesFrom(D.pitchCentreHz, D.pitchLowHz)));
  assert.equal(s.ready, false);
});

test("the same 120 Hz voice jumps when the baseline changes from the defaults to a 120 Hz centre", () => {
  const rp = createRelativePitch();
  const before = rp.step(reading(0, { pitch: 120 }), LEARNING);
  const after = rp.step(reading(1, { pitch: 120 }), READY);
  assert.ok(before.position < -0.3, `before ${before.position}`);
  assert.ok(near(after.position, 0));
  assert.deepEqual([before.ready, after.ready], [false, true]);
});

test("gaps: the last pitch is held for up to holdGapMs, then there is no value until the next pitch point", () => {
  const holdFrames = Math.floor(S.holdGapMs / hop); // 12 frames = 240 ms; the 13th (260 ms) is too long
  const rp = createRelativePitch();
  rp.step(reading(0, { pitch: shift(120, 2) }), READY);
  for (let k = 1; k <= holdFrames; k++) {
    const s = rp.step(reading(k, {}), READY);
    assert.ok(s && s.held && near(s.semitones, 2), `frame ${k} of the gap`);
  }
  assert.equal(rp.step(reading(holdFrames + 1, {}), READY), null);
  assert.equal(rp.step(reading(holdFrames + 2, {}), READY), null);
  const back = rp.step(reading(holdFrames + 3, { pitch: 120 }), READY);
  assert.equal(back.held, false);
});

test("held frames from Layer 1 count as a gap, never as a new pitch", () => {
  const rp = createRelativePitch();
  rp.step(reading(0, { pitch: 120 }), READY);
  const s = rp.step(reading(1, { pitch: 300, held: true, voiced: true }), READY);
  assert.equal(s.held, true);
  assert.ok(near(s.semitones, 0), "keeps the last pitch point, not the held frame's pitch");
});

test("a held value is measured against the current baseline, so it moves with a baseline change", () => {
  const rp = createRelativePitch();
  rp.step(reading(0, { pitch: 120 }), LEARNING);
  const s = rp.step(reading(1, {}), READY);
  assert.ok(s.held && near(s.position, 0) && s.ready);
});

test("no value before the first pitch point; holdGapMs 0 means no hold", () => {
  assert.equal(createRelativePitch().step(reading(0, {}), READY), null);
  const rp = createRelativePitch({ settings: { ...S, holdGapMs: 0 } });
  rp.step(reading(0, { pitch: 120 }), READY);
  assert.equal(rp.step(reading(1, {}), READY), null);
});

test("property: position is always within -1..1 and has the sign of semitones", () => {
  fc.assert(fc.property(
    fc.array(fc.option(fc.double({ min: 60, max: 500, noNaN: true }), { nil: null }), { maxLength: 100 }),
    fc.boolean(),
    (pitches, ready) => {
      const rp = createRelativePitch();
      pitches.forEach((p, i) => {
        const s = rp.step(reading(i, p === null ? {} : { pitch: p }), ready ? READY : LEARNING);
        if (s) {
          assert.ok(s.position >= -1 && s.position <= 1);
          assert.ok(s.position === 0 || Math.sign(s.position) === Math.sign(s.semitones));
        }
      });
    },
  ), { numRuns: 200 });
});

test("rejects bad settings", () => {
  assert.throws(() => createRelativePitch({ settings: { ...S, rangeSemitones: 0 } }), TypeError);
  assert.throws(() => createRelativePitch({ settings: { ...S, holdGapMs: -1 } }), TypeError);
  assert.throws(() => createRelativePitch({ hopMs: 0 }), TypeError);
});
