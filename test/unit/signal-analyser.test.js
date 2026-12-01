// End-to-end Layer 1 tests on generated audio.
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { config } from "../../core/config.js";
import { createSignalAnalyser } from "../../core/signal/analyser.js";
import { tone, noise, mix, concat, silence, analyse, VOICE_HARMONICS, cents } from "./synth.js";

const S = config.signal;
const RATES = [44100, 48000];
/** Voiced readings of a clean or lightly noisy tone must be this close. */
const TOLERANCE_CENTS = 5;

/** Index of the first frame whose whole window lies at or after `sample`. */
const firstFrameFrom = (analyser, sample) => Math.ceil(sample / analyser.hopSamples);
/** Index of the last frame whose whole window ends before `sample`. */
const lastFrameBefore = (analyser, sample) => Math.floor((sample - analyser.windowSamples) / analyser.hopSamples);

test("one reading per hop, unvoiced readings have pitch null, all fields in range", () => {
  for (const sr of RATES) {
    const x = concat(noise(sr, 1, -34, 1), mix(tone(180, sr, 1, -20, VOICE_HARMONICS), noise(sr, 1, -34, 2)));
    const { analyser, readings } = analyse(x, sr);
    assert.equal(readings.length, Math.floor((x.length - analyser.windowSamples) / analyser.hopSamples) + 1);
    readings.forEach((r, k) => {
      assert.equal(r.index, k);
      assert.ok(r.clarity >= 0 && r.clarity <= 1);
      assert.equal(r.pitch !== null, r.voiced);
      if (k > 0) assert.ok(Math.abs(r.time - readings[k - 1].time - S.hopMs / 1000) < 1 / sr);
    });
  }
});

test("held note: stays voiced for 10 s after 2 s of room noise, and the floor doesn't move", () => {
  for (const sr of RATES) {
    const lead = noise(sr, 2, -34, 3);
    const note = mix(tone(220, sr, 10, -20, VOICE_HARMONICS), noise(sr, 10, -34, 4));
    const { analyser, readings } = analyse(concat(lead, note), sr);
    const first = firstFrameFrom(analyser, lead.length);
    const floorBefore = readings[lastFrameBefore(analyser, lead.length)].noiseFloorDb;
    assert.notEqual(floorBefore, null, "floor learned from the lead-in");
    const during = readings.slice(first + S.voiceOnFrames - 1);
    assert.ok(during.length >= 490);
    for (const r of during) {
      assert.ok(r.voiced, `${sr} Hz: unvoiced at ${r.time.toFixed(2)} s`);
      assert.ok(Math.abs(cents(r.pitch, 220)) <= TOLERANCE_CENTS, `${r.pitch} at ${r.time.toFixed(2)} s`);
      assert.equal(r.noiseFloorDb, floorBefore, "floor frozen during the note");
    }
  }
});

test("held note from the very first sample: voiced for 10 s, with the floor still unknown", () => {
  for (const sr of RATES) {
    const x = mix(tone(150, sr, 10, -20, VOICE_HARMONICS), noise(sr, 10, -30, 5));
    const { readings } = analyse(x, sr);
    assert.deepEqual(readings.slice(0, S.voiceOnFrames - 1).map((r) => r.voiced), Array(S.voiceOnFrames - 1).fill(false));
    for (const r of readings.slice(S.voiceOnFrames - 1)) {
      assert.ok(r.voiced, `${sr} Hz: unvoiced at ${r.time.toFixed(2)} s`);
      assert.equal(r.noiseFloorDb, null);
    }
  }
});

test("your room: a tone at -20 dBFS over noise at -25 dBFS is voiced", () => {
  for (const sr of RATES) {
    for (const hz of [110, 180, 260]) {
      const lead = noise(sr, 2, -25, hz);
      const x = concat(lead, mix(tone(hz, sr, 2, -20, VOICE_HARMONICS), noise(sr, 2, -25, hz + 1)));
      const { analyser, readings } = analyse(x, sr);
      const during = readings.slice(firstFrameFrom(analyser, lead.length) + S.voiceOnFrames - 1);
      const voiced = during.filter((r) => r.voiced);
      assert.ok(voiced.length / during.length >= 0.9, `${hz} Hz at ${sr}: ${voiced.length} of ${during.length} voiced`);
      for (const r of voiced) assert.ok(Math.abs(cents(r.pitch, hz)) <= 50, `${hz} Hz: got ${r.pitch}`);
    }
  }
});

test("the floor follows a room getting louder", () => {
  const sr = 48000;
  const { readings } = analyse(concat(noise(sr, 3, -34, 6), noise(sr, 4, -25, 7)), sr);
  assert.ok(Math.abs(readings[140].noiseFloorDb - -34) < 2, `quiet room floor ${readings[140].noiseFloorDb}`);
  assert.ok(Math.abs(readings.at(-1).noiseFloorDb - -25) < 2, `loud room floor ${readings.at(-1).noiseFloorDb}`);
});

test("silence and noise alone are never voiced", () => {
  for (const sr of RATES) {
    assert.ok(analyse(silence(sr, 2), sr).readings.every((r) => !r.voiced && r.pitch === null));
    for (const colour of ["white", "brown"]) {
      for (const db of [-40, -25, -10]) {
        const { readings } = analyse(noise(sr, 4, db, 8, colour), sr);
        assert.ok(readings.every((r) => !r.voiced), `${colour} noise at ${db} dBFS`);
      }
    }
  }
});

test("noise after a note: no reading shows a pitch that came from the noise", () => {
  for (const sr of RATES) {
    for (const colour of ["white", "brown"]) {
      const hz = 196;
      const x = concat(tone(hz, sr, 1, -20, VOICE_HARMONICS), noise(sr, 2, -20, 9, colour));
      const { readings } = analyse(x, sr);
      const pitched = readings.filter((r) => r.pitch !== null);
      assert.ok(pitched.length > 40);
      for (const r of pitched) {
        assert.ok(Math.abs(cents(r.pitch, hz)) <= TOLERANCE_CENTS, `${colour} ${sr}: ${r.pitch} at ${r.time.toFixed(2)} s`);
      }
      const last = readings.findLastIndex((r) => r.voiced);
      assert.ok(readings[last].time < 1.1, "voiced flag off soon after the note ends");
    }
  }
});

test("a new note after a pause is reported at its own pitch, not folded to the old one", () => {
  for (const sr of RATES) {
    const x = concat(tone(200, sr, 1, -20), silence(sr, 0.2), tone(400, sr, 1, -20));
    const { readings } = analyse(x, sr);
    const second = readings.filter((r) => r.voiced && r.time > 1.2);
    assert.ok(second.length > 40);
    for (const r of second) assert.ok(Math.abs(cents(r.pitch, 400)) <= TOLERANCE_CENTS, `${sr}: got ${r.pitch}`);
  }
});

test("hum: a voice is tracked over 50 Hz and 60 Hz mains hum 20 dB below it", () => {
  for (const sr of RATES) {
    for (const mains of [50, 60]) {
      for (const hz of [110, 180, 260]) {
        const x = mix(tone(hz, sr, 3, -20, VOICE_HARMONICS), tone(mains, sr, 3, -40, [0.3, 1, 0.5, 0.3]));
        const after = analyse(x, sr).readings.slice(S.voiceOnFrames - 1);
        for (const r of after) {
          assert.ok(r.voiced && Math.abs(cents(r.pitch, hz)) <= TOLERANCE_CENTS, `${hz} over ${mains} Hz hum: ${r.pitch}`);
        }
      }
    }
  }
});

// Hum alone pins today's behaviour, measured on the synthetic hum below
// (harmonic amplitudes 0.3, 1, 0.5, 0.3 at -30 dBFS, white noise at -45 dBFS).
// It is a record, not a goal: if it changes, look at why before updating it.
// - 50 Hz hum: never voiced. Its pitch (50 Hz) is below minPitchHz.
// - 60 Hz hum: voiced in a few frames at 60 Hz, right on minPitchHz.
// A hum whose fundamental is inside 60-500 Hz would be voiced throughout.
test("hum alone (known limitation): 50 Hz is rejected, 60 Hz is sometimes voiced at 60 Hz", () => {
  for (const sr of RATES) {
    const hum = (mains) => analyse(mix(tone(mains, sr, 4, -30, [0.3, 1, 0.5, 0.3]), noise(sr, 4, -45, 5)), sr).readings;
    assert.equal(hum(50).filter((r) => r.voiced).length, 0, `50 Hz at ${sr}`);
    const v60 = hum(60).filter((r) => r.voiced);
    assert.ok(v60.length > 0 && v60.length < 0.25 * hum(60).length, `60 Hz at ${sr}: ${v60.length} voiced`);
    for (const r of v60) assert.ok(Math.abs(r.pitch - 60) < 1, `60 Hz hum read as ${r.pitch}`);
  }
});

test("property: splitting the same audio into different block sizes gives the same readings", () => {
  const sr = 44100;
  const x = concat(noise(sr, 0.5, -34, 10), tone(170, sr, 0.8, -20, VOICE_HARMONICS), noise(sr, 0.3, -34, 11), tone(340, sr, 0.5, -18));
  const reference = analyse(x, sr, { blockSize: x.length }).readings;
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 4096 }), (blockSize) => {
      assert.deepEqual(analyse(x, sr, { blockSize }).readings, reference);
    }),
    { numRuns: 15 },
  );
});

test("rejects a block at a different sample rate", () => {
  const analyser = createSignalAnalyser(48000);
  assert.throws(() => analyser.push({ samples: new Float32Array(128), sampleRate: 44100, startSample: 0 }), TypeError);
});
