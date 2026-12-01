import { test } from "node:test";
import assert from "node:assert/strict";
import { config } from "../../core/config.js";

test("config holds the input-layer settings", () => {
  assert.equal(config.maxClipSeconds, 15);
  assert.equal(config.maxFileBytes, 50 * 1024 * 1024);
  assert.equal(config.maxFileSeconds, 300);
  assert.equal(config.fileBlockSize, 128);
  assert.equal(config.metadataTimeoutMs, 3000);
  assert.equal(config.playbackLeadMs, 100);
  assert.equal(config.workletStopTimeoutMs, 500);
});

test("config holds the signal-layer settings", () => {
  const s = config.signal;
  assert.deepEqual({ ...s }, {
    frameMs: 43,
    hopMs: 20,
    minPitchHz: 60,
    maxPitchHz: 500,
    minClarity: 0.7,
    pitchyPeakThreshold: 0.9,
    voiceMarginDb: 3,
    noiseFloorPercentile: 10,
    noiseFloorFrames: 150,
    noiseFloorMinFrames: 10,
    voiceOnFrames: 2,
    voiceOffFrames: 3,
    octaveConfirmFrames: 3,
    octaveToleranceSemitones: 1,
    medianFrames: 3,
  });
  assert.ok(Object.isFrozen(s));
  assert.equal(s.medianFrames % 2, 1, "medianFrames must be odd");
});
test("config holds the baseline and gesture settings, frozen", () => {
  const b = config.baseline;
  assert.equal(b.calibrationVoicedSeconds, 3);
  assert.equal(b.calibrationMaxSeconds, 15);
  assert.equal(b.minVoicedSeconds, 1.5);
  assert.equal(b.warmUpVoicedSeconds, 5);
  assert.ok(b.minVoicedSeconds <= b.warmUpVoicedSeconds);
  const g = config.gestures;
  assert.deepEqual(Object.keys(g).sort(), ["burst", "glide", "holding", "silent"]);
  assert.equal(g.glide.minSemitones, 2);
  assert.equal(g.holding.holdMs, 500);
  assert.equal(g.holding.gapMs, 250);
  assert.equal(g.silent.silentMs, 400);
  assert.deepEqual({ ...config.steering }, { rangeSemitones: 6, holdGapMs: 250 });
  assert.equal(config.clipAnalysisChunkSeconds, 1);
  for (const block of [b, b.defaults, g, g.glide, g.burst, g.holding, g.silent, config.steering]) assert.ok(Object.isFrozen(block));
});

test("mic constraints ask for processing off with plain false, not { exact: false }", () => {
  const { audio, video } = config.micConstraints;
  assert.equal(video, false);
  for (const name of ["echoCancellation", "noiseSuppression", "autoGainControl"]) {
    assert.strictEqual(audio[name], false, `${name} should be plain false`);
  }
});

test("config is frozen all the way down", () => {
  assert.ok(Object.isFrozen(config));
  assert.ok(Object.isFrozen(config.micConstraints));
  assert.ok(Object.isFrozen(config.micConstraints.audio));
  // ES modules are strict, so writing to a frozen property throws.
  assert.throws(() => { config.maxClipSeconds = 30; }, TypeError);
  assert.throws(() => { config.micConstraints.audio.echoCancellation = true; }, TypeError);
});
