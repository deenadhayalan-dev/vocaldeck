// A warm-up that starts with the voice a failed calibration already heard, and the baseline messages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { config } from "../../core/config.js";
import { createBaseline } from "../../core/baseline/baseline.js";
import { describeCalibrationFailure, describeClipBaselineFailure } from "../../core/baseline/messages.js";
import { reading } from "./gesture-synth.js";

const B = config.baseline;
const hop = config.signal.hopMs / 1000;
const frames = (s) => Math.round(s / hop);
const feed = (b, list) => list.forEach((r) => b.add(r));

/** A calibration that failed after calibrationMaxSeconds with `voiced` frames of voice at 120 Hz. */
function failedCalibration(voiced) {
  const cal = createBaseline({ mode: "calibration" });
  const total = frames(B.calibrationMaxSeconds);
  for (let i = 0; i < total; i++) cal.add(reading(i, i < voiced ? { pitch: 120, levelDb: -22 } : { levelDb: -31 }));
  assert.equal(cal.readiness.status, "failed");
  return cal;
}

test("calibration gives up after calibrationMaxSeconds (15 s) of audio", () => {
  assert.equal(B.calibrationMaxSeconds, 15);
  const cal = createBaseline({ mode: "calibration" });
  for (let i = 0; i < frames(15) - 1; i++) cal.add(reading(i, { levelDb: -31 }));
  assert.equal(cal.readiness.status, "learning", "still listening just before 15 s");
  cal.add(reading(frames(15) - 1, { levelDb: -31 }));
  assert.equal(cal.readiness.status, "failed");
});

test("learned() returns copies of the voiced frames, in order, whatever the status", () => {
  const cal = failedCalibration(40);
  const learned = cal.learned();
  assert.equal(learned.pitches.length, 40);
  assert.deepEqual(new Set(learned.pitches), new Set([120]));
  learned.pitches.push(999);
  assert.equal(cal.learned().pitches.length, 40, "a copy, not the baseline's own list");
});

test("a warm-up started with a failed calibration's voice needs only the rest", () => {
  const heard = frames(1.2); // 1.2 s of voice, below the 1.5 s calibration needs
  const warm = createBaseline({ mode: "warm-up", startWith: failedCalibration(heard).learned() });
  assert.equal(warm.readiness.status, "learning");
  assert.ok(Math.abs(warm.readiness.voicedSeconds - 1.2) < 1e-9);
  assert.equal(warm.readiness.audioSeconds, 0, "earlier voice adds no audio time");
  const rest = frames(B.warmUpVoicedSeconds) - heard;
  for (let i = 0; i < rest - 1; i++) warm.add(reading(i, { pitch: 130, levelDb: -21 }));
  assert.equal(warm.readiness.status, "learning");
  warm.add(reading(rest - 1, { pitch: 130, levelDb: -21 }));
  assert.equal(warm.readiness.status, "ready");
  assert.equal(warm.current.source, "warm-up");
});

test("the carried-over voice really counts in the values", () => {
  const heard = frames(1.4);
  const warm = createBaseline({ mode: "warm-up", startWith: failedCalibration(heard).learned() });
  const rest = frames(B.warmUpVoicedSeconds) - heard;
  for (let i = 0; i < rest; i++) warm.add(reading(i, { pitch: 200, levelDb: -21 }));
  // 70 frames at 120 Hz and 180 at 200 Hz: the 10th percentile is 120 Hz.
  assert.equal(warm.current.pitchLowHz, 120);
  assert.equal(warm.current.pitchCentreHz, 200);
});

test("startWith that is already enough freezes at once; a bad startWith is rejected", () => {
  const n = frames(B.warmUpVoicedSeconds);
  const warm = createBaseline({ mode: "warm-up", startWith: { pitches: Array(n).fill(110), levels: Array(n).fill(-22) } });
  assert.equal(warm.readiness.status, "ready");
  assert.equal(warm.current.pitchCentreHz, 110);
  for (const bad of [null, { pitches: [120], levels: [] }, { pitches: [0], levels: [-20] }, { pitches: [120], levels: [NaN] }, { pitches: "x", levels: [] }]) {
    assert.throws(() => createBaseline({ mode: "warm-up", startWith: bad }), TypeError, JSON.stringify(bad));
  }
});

test("calibration failure message: rounded down, the requirement, and what to do", () => {
  const m = describeCalibrationFailure({ status: "failed", progress: 0.49, voicedSeconds: 1.48, audioSeconds: 15, reason: "x" });
  assert.equal(m.code, "calibration-too-little-voice");
  assert.equal(m.message, "Heard 1.4 s of your voice in 15.0 s; it needs 1.5 s. Read the sentence slowly, holding the vowels, or skip and it will learn your voice as you go.");
  assert.match(describeCalibrationFailure({ voicedSeconds: 0.8, audioSeconds: 4.26 }).message, /^Heard 0\.8 s of your voice in 4\.2 s;/);
});

test("clip baseline failure message says unsure and why", () => {
  const m = describeClipBaselineFailure({ voicedSeconds: 0.62, audioSeconds: 15 });
  assert.deepEqual(m, { code: "clip-too-little-voice", message: "Unsure: not enough voice to compare with (0.6 s heard, needs 1.5 s)." });
});
