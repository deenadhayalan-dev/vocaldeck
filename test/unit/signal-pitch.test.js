import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { config } from "../../core/config.js";
import { frameSizes } from "../../core/signal/framer.js";
import { createPitchDetector, createPitchTracker } from "../../core/signal/pitch.js";
import { tone, noise, VOICE_HARMONICS, cents } from "./synth.js";

const SETTINGS = config.signal;
const RATES = [44100, 48000];
/** Allowed error for clean tones. Measured worst case was 0.03 cents. */
const TOLERANCE_CENTS = 5;

/** @param {number} sr */
const detectorFor = (sr) => {
  const { windowSamples } = frameSizes(sr, SETTINGS);
  return { detector: createPitchDetector(windowSamples, SETTINGS), windowSamples };
};

test("detector: pure and voice-like tones from 70 to 450 Hz, at several phases", () => {
  for (const sr of RATES) {
    const { detector, windowSamples } = detectorFor(sr);
    for (const hz of [70, 85, 100, 150, 220, 330, 450]) {
      for (const harmonics of [[1], VOICE_HARMONICS]) {
        for (const phase of [0, 1.3, 2.6, 4.2]) {
          const frame = tone(hz, sr, 0.05, -20, harmonics, phase).subarray(0, windowSamples);
          const r = detector.detect(frame, sr);
          const label = `${hz} Hz, ${harmonics.length} harmonics, phase ${phase}, ${sr} Hz`;
          assert.notEqual(r.pitch, null, label);
          assert.ok(Math.abs(cents(r.pitch, hz)) <= TOLERANCE_CENTS, `${label}: got ${r.pitch}`);
        }
      }
    }
  }
});

test("detector: tones outside 60-500 Hz give no pitch", () => {
  for (const sr of RATES) {
    const { detector, windowSamples } = detectorFor(sr);
    for (const hz of [40, 50, 700, 900]) {
      assert.equal(detector.detect(tone(hz, sr, 0.05, -20).subarray(0, windowSamples), sr).pitch, null, `${hz} Hz`);
    }
  }
});

test("detector: silence gives no pitch and clarity 0", () => {
  const { detector, windowSamples } = detectorFor(48000);
  assert.deepEqual(detector.detect(new Float32Array(windowSamples), 48000), { pitch: null, clarity: 0 });
});

// Single frames of low-pass noise can pass checks 1-2 (measured: highest in-range
// clarity 0.74 at 44.1 kHz and 0.77 at 48 kHz). The detector alone is not expected
// to reject every frame; hysteresis does the rest (see signal-analyser.test.js).
test("detector: white noise frames give no pitch; at most 2% of low-pass noise frames do", () => {
  for (const sr of RATES) {
    const { detector, windowSamples } = detectorFor(sr);
    const { hopSamples } = frameSizes(sr, SETTINGS);
    for (const colour of ["white", "brown"]) {
      let frames = 0;
      let pitched = 0;
      for (let seed = 11; seed < 14; seed++) {
        const x = noise(sr, 5, -30, seed, colour);
        for (let s = 0; s + windowSamples <= x.length; s += hopSamples) {
          frames += 1;
          if (detector.detect(x.subarray(s, s + windowSamples), sr).pitch !== null) pitched += 1;
        }
      }
      if (colour === "white") assert.equal(pitched, 0, `white noise at ${sr}`);
      else assert.ok(pitched <= 0.02 * frames, `brown noise at ${sr}: ${pitched} of ${frames}`);
    }
  }
});

test("property: clarity is always between 0 and 1, even for NaN and infinite samples", () => {
  const { detector, windowSamples } = detectorFor(44100);
  fc.assert(
    fc.property(fc.float32Array({ minLength: windowSamples, maxLength: windowSamples }), (frame) => {
      const r = detector.detect(frame, 44100);
      assert.ok(r.clarity >= 0 && r.clarity <= 1, `clarity ${r.clarity}`);
      assert.ok(r.pitch === null || (r.pitch >= 60 && r.pitch <= 500));
    }),
    { numRuns: 50 },
  );
});

test("detector rejects a frame of the wrong length and bad settings", () => {
  const { detector, windowSamples } = detectorFor(48000);
  assert.throws(() => detector.detect(new Float32Array(windowSamples - 1), 48000), TypeError);
  assert.throws(() => createPitchDetector(1024, { ...SETTINGS, minPitchHz: 600 }), TypeError);
  assert.throws(() => createPitchDetector(1024, { ...SETTINGS, minClarity: 1.5 }), TypeError);
});

/** Run a tracker over a list of pitches. */
const track = (pitches, settings = SETTINGS) => {
  const t = createPitchTracker(settings);
  return pitches.map((hz) => t.step(hz));
};
const close = (a, b) => Math.abs(cents(a, b)) < 1e-6;

test("tracker: the first frame is passed through", () => {
  assert.ok(close(track([317])[0], 317));
});

test("tracker: single and double octave errors are folded back", () => {
  const out = track([200, 200, 400, 200, 100, 100, 200, 400, 400, 200]);
  for (const hz of out) assert.ok(close(hz, 200), `got ${hz}`);
});

test("tracker: a real octave leap is accepted on its octaveConfirmFrames-th frame, with no extra median lag", () => {
  const out = track([200, 200, 200, 400, 400, 400, 400]);
  assert.ok(close(out[3], 200) && close(out[4], 200), "folded while unconfirmed");
  assert.ok(close(out[5], 400) && close(out[6], 400), "accepted on the 3rd frame");
});

test("tracker: other jumps go straight in, behind the median by one frame", () => {
  const out = track([200, 200, 200, 300, 300]);
  assert.ok(close(out[3], 200) && close(out[4], 300));
});

test("tracker: the median removes a single outlier", () => {
  const out = track([200, 200, 250, 200, 200]);
  for (const hz of out) assert.ok(close(hz, 200));
});

test("tracker: after reset, a new note isn't compared with the old one", () => {
  const t = createPitchTracker(SETTINGS);
  for (let i = 0; i < 5; i++) t.step(200);
  t.reset();
  assert.ok(close(t.step(400), 400));
  assert.ok(close(t.step(400), 400));
});

test("property: with medianFrames 1 and octaveConfirmFrames 1 the tracker passes pitches through", () => {
  const off = { ...SETTINGS, medianFrames: 1, octaveConfirmFrames: 1 };
  fc.assert(
    fc.property(fc.array(fc.double({ min: 60, max: 500, noNaN: true }), { minLength: 1, maxLength: 50 }), (pitches) => {
      track(pitches, off).forEach((hz, i) => assert.ok(close(hz, pitches[i])));
    }),
  );
});

test("property: a steady pitch with octave errors of at most two frames in a row comes out steady", () => {
  const errorRun = fc.array(fc.constantFrom(0.5, 2), { minLength: 1, maxLength: 2 });
  const piece = fc.oneof(fc.constant([1]), errorRun.map((r) => [...r, 1]));
  fc.assert(
    fc.property(fc.double({ min: 80, max: 400, noNaN: true }), fc.array(piece, { maxLength: 30 }), (base, pieces) => {
      const pitches = [base, ...pieces.flat().map((m) => base * m)];
      for (const hz of track(pitches)) assert.ok(close(hz, base), `got ${hz} for ${base}`);
    }),
  );
});

test("tracker rejects bad settings and bad pitches", () => {
  assert.throws(() => createPitchTracker({ ...SETTINGS, medianFrames: 2 }), TypeError);
  assert.throws(() => createPitchTracker({ ...SETTINGS, octaveConfirmFrames: 0 }), TypeError);
  assert.throws(() => createPitchTracker({ ...SETTINGS, octaveToleranceSemitones: 6 }), TypeError);
  assert.throws(() => createPitchTracker(SETTINGS).step(0), TypeError);
  assert.throws(() => createPitchTracker(SETTINGS).step(NaN), TypeError);
});
