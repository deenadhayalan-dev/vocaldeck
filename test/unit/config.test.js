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
