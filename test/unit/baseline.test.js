// Layer 1b: the baseline, on scripted readings and on generated audio.
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { config } from "../../core/config.js";
import { createBaseline, learnFromClip, percentile } from "../../core/baseline/baseline.js";
import { reading } from "./gesture-synth.js";
import { tone, noise, mix, concat, analyse, VOICE_HARMONICS, cents } from "./synth.js";

const B = config.baseline;
const D = B.defaults;
const hop = config.signal.hopMs / 1000;
const frames = (seconds) => Math.round(seconds / hop);

/** n voiced readings at a pitch and level, numbered from `from`. */
const voiced = (n, pitch = 120, levelDb = -22, from = 0) => Array.from({ length: n }, (_, i) => reading(from + i, { pitch, levelDb }));
const unvoiced = (n, from = 0) => Array.from({ length: n }, (_, i) => reading(from + i, { levelDb: -31 }));
const feed = (b, readings) => readings.forEach((r) => b.add(r));

test("defaults until ready, with ready false and source default", () => {
  for (const mode of ["warm-up", "calibration", "clip"]) {
    const b = createBaseline({ mode });
    assert.deepEqual({ ...b.current }, {
      ready: false, source: "default", pitchLowHz: D.pitchLowHz, pitchCentreHz: D.pitchCentreHz,
      pitchHighHz: D.pitchHighHz, levelMedianDb: null, levelHighDb: null,
    });
    assert.deepEqual(b.readiness, { status: "learning", progress: 0, voicedSeconds: 0, audioSeconds: 0, reason: null });
  }
});

test("warm-up freezes after warmUpVoicedSeconds of voice, not before, and then ignores new readings", () => {
  const b = createBaseline({ mode: "warm-up" });
  const n = frames(B.warmUpVoicedSeconds);
  feed(b, voiced(n - 1, 120));
  assert.equal(b.readiness.status, "learning");
  assert.equal(b.current.ready, false);
  b.add(reading(n - 1, { pitch: 120 }));
  assert.equal(b.readiness.status, "ready");
  assert.equal(b.readiness.progress, 1);
  const frozen = b.current;
  assert.equal(frozen.source, "warm-up");
  assert.equal(frozen.pitchCentreHz, 120);
  feed(b, voiced(100, 300, -5, n));
  assert.equal(b.current, frozen);
  assert.equal(b.readiness.audioSeconds, n * hop);
});

test("values are percentiles of voiced, non-held frames only", () => {
  const b = createBaseline({ mode: "clip" });
  const pitches = Array.from({ length: 100 }, (_, i) => 100 + i); // 100..199 Hz
  feed(b, pitches.map((p, i) => reading(i, { pitch: p, levelDb: -30 + i / 10 })));
  feed(b, Array.from({ length: 50 }, (_, i) => reading(100 + i, { pitch: 400, levelDb: 0, held: true, voiced: true })));
  feed(b, unvoiced(50, 150));
  b.finish();
  const v = b.current;
  assert.equal(v.ready, true);
  assert.equal(v.source, "clip");
  assert.equal(v.pitchLowHz, 109);
  assert.equal(v.pitchCentreHz, 149);
  assert.equal(v.pitchHighHz, 189);
  assert.ok(Math.abs(v.levelMedianDb - -25.1) < 1e-9);
  assert.ok(Math.abs(v.levelHighDb - -21.1) < 1e-9);
  assert.equal(b.readiness.voicedSeconds, 100 * hop);
  assert.equal(b.readiness.audioSeconds, 200 * hop);
});

test("calibration: ready after calibrationVoicedSeconds of voice", () => {
  const b = createBaseline({ mode: "calibration" });
  feed(b, unvoiced(30));
  feed(b, voiced(frames(B.calibrationVoicedSeconds), 115, -22, 30));
  assert.equal(b.readiness.status, "ready");
  assert.equal(b.current.source, "calibration");
});

test("calibration: fails after calibrationMaxSeconds of audio with less than minVoicedSeconds of voice", () => {
  const b = createBaseline({ mode: "calibration" });
  const few = frames(B.minVoicedSeconds) - 1;
  feed(b, voiced(few));
  feed(b, unvoiced(frames(B.calibrationMaxSeconds) - few - 1, few));
  assert.equal(b.readiness.status, "learning");
  b.add(reading(frames(B.calibrationMaxSeconds) - 1));
  const r = b.readiness;
  assert.equal(r.status, "failed");
  assert.equal(r.reason, "not enough voice: 1.48 s in 10.00 s of audio (needs 1.5 s)");
  assert.equal(b.current.ready, false);
  assert.equal(b.current.source, "default");
});

test("calibration: at calibrationMaxSeconds with at least minVoicedSeconds, it is ready with what it has", () => {
  const b = createBaseline({ mode: "calibration" });
  const some = frames(B.minVoicedSeconds);
  feed(b, voiced(some, 130));
  feed(b, unvoiced(frames(B.calibrationMaxSeconds) - some, some));
  assert.equal(b.readiness.status, "ready");
  assert.equal(b.current.pitchCentreHz, 130);
});

test("calibration stopped early: finish() decides on minVoicedSeconds", () => {
  const ok = createBaseline({ mode: "calibration" });
  feed(ok, voiced(frames(B.minVoicedSeconds)));
  ok.finish();
  assert.equal(ok.readiness.status, "ready");
  const short = createBaseline({ mode: "calibration" });
  feed(short, voiced(frames(B.minVoicedSeconds) - 1));
  short.finish();
  assert.equal(short.readiness.status, "failed");
});

test("clip: needs finish(), and fails with too little voice", () => {
  const b = createBaseline({ mode: "clip" });
  feed(b, voiced(frames(10)));
  assert.equal(b.readiness.status, "learning");
  b.finish();
  assert.equal(b.readiness.status, "ready");
  const thin = learnFromClip([...voiced(frames(B.minVoicedSeconds) - 1), ...unvoiced(500, 100)]);
  assert.equal(thin.readiness.status, "failed");
  assert.equal(thin.current.ready, false);
});

test("property: clip values don't depend on the order of the frames", () => {
  fc.assert(fc.property(
    fc.array(fc.record({ pitch: fc.double({ min: 60, max: 500, noNaN: true }), levelDb: fc.double({ min: -60, max: 0, noNaN: true }) }),
      { minLength: frames(B.minVoicedSeconds), maxLength: 300 }),
    fc.integer(),
    (frames_, seed) => {
      const a = learnFromClip(frames_.map((f, i) => reading(i, f)));
      const shuffled = fc.sample(fc.shuffledSubarray(frames_, { minLength: frames_.length }), { seed, numRuns: 1 })[0];
      const b = learnFromClip(shuffled.map((f, i) => reading(i, f)));
      assert.deepEqual({ ...a.current }, { ...b.current });
    },
  ), { numRuns: 100 });
});

test("property: progress stays in 0-1 and never goes down; once ready the values never change", () => {
  fc.assert(fc.property(
    fc.constantFrom("warm-up", "calibration", "clip"),
    fc.array(fc.record({ kind: fc.constantFrom("voice", "held", "quiet"), pitch: fc.double({ min: 60, max: 500, noNaN: true }) }), { maxLength: 700 }),
    (mode, specs) => {
      const b = createBaseline({ mode });
      let last = 0;
      /** @type {any} */
      let frozen = null;
      specs.forEach((s, i) => {
        b.add(reading(i, s.kind === "quiet" ? {} : { pitch: s.pitch, held: s.kind === "held", voiced: true }));
        const r = b.readiness;
        assert.ok(r.progress >= last && r.progress >= 0 && r.progress <= 1);
        last = r.progress;
        if (frozen) assert.equal(b.current, frozen);
        if (r.status === "ready") frozen ??= b.current;
        assert.equal(b.current.ready, r.status === "ready");
      });
    },
  ), { numRuns: 200 });
});

test("rejects bad settings, including warmUpVoicedSeconds below minVoicedSeconds", () => {
  const bad = [
    { warmUpVoicedSeconds: 1 },
    { calibrationVoicedSeconds: 1 },
    { minVoicedSeconds: 0 },
    { calibrationMaxSeconds: -1 },
    { pitchLowPercentile: 101 },
    { defaults: { pitchLowHz: 200, pitchCentreHz: 150, pitchHighHz: 300 } },
  ];
  for (const change of bad) {
    assert.throws(() => createBaseline({ mode: "warm-up", settings: { ...B, ...change } }), TypeError, JSON.stringify(change));
  }
  assert.throws(() => createBaseline({ mode: "live" }), TypeError);
  assert.doesNotThrow(() => createBaseline({ mode: "warm-up", settings: { ...B, warmUpVoicedSeconds: B.minVoicedSeconds } }));
});

test("percentile is nearest-rank", () => {
  assert.equal(percentile([1, 2, 3, 4], 50), 2);
  assert.equal(percentile([1, 2, 3, 4], 0), 1);
  assert.equal(percentile([1, 2, 3, 4], 100), 4);
  assert.equal(percentile([7], 90), 7);
});

test("generated audio: a 120 Hz voice in room noise gives a centre within 5 cents and its level", () => {
  for (const sr of [44100, 48000]) {
    const x = concat(noise(sr, 1, -31, 1, "brown"), mix(tone(120, sr, 4, -22, VOICE_HARMONICS), noise(sr, 4, -31, 2, "brown")));
    const { readings } = analyse(x, sr);
    const b = learnFromClip(readings);
    assert.equal(b.readiness.status, "ready");
    assert.ok(Math.abs(cents(b.current.pitchCentreHz, 120)) < 5, String(b.current.pitchCentreHz));
    assert.ok(Math.abs(b.current.levelMedianDb - -21.5) < 1, String(b.current.levelMedianDb));
  }
});
