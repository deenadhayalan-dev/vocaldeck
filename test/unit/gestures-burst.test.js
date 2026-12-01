// Burst at the levels measured on one laptop mic: floor about -31 dBFS, normal speech
// -24 to -20, loud about -15. Normal words after pauses must not fire; a clearly louder one must.
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { config } from "../../core/config.js";
import { learnFromClip } from "../../core/baseline/baseline.js";
import { LEARNING, only, readingsFrom, runAudio, runReadings } from "./gesture-synth.js";
import { tone, noise, mix, concat, silence, prng, analyse, VOICE_HARMONICS } from "./synth.js";

const S = config.gestures.burst;
// Brown noise at -29 dBFS RMS reads as a noise floor of about -31 dBFS (the floor is the 10th percentile).
const NOISE_DB = -29;
const bed = (sr, s, seed) => noise(sr, s, NOISE_DB, seed, "brown");
/** A word: a 0.4 s voiced tone at `db` in room noise. */
const word = (sr, hz, db, seed) => mix(tone(hz, sr, 0.4, db, VOICE_HARMONICS), bed(sr, 0.4, seed));

/** Words at the given levels, each after a 0.6 s pause. Returns samples and word start times. */
function words(sr, levels, seed = 1) {
  const parts = [bed(sr, 1, seed)];
  const starts = [];
  let t = 1;
  const rand = prng(seed);
  for (const db of levels) {
    starts.push(t);
    parts.push(word(sr, 110 + rand() * 20, db, seed + parts.length), bed(sr, 0.6, seed + parts.length + 50));
    t += 1;
  }
  return { samples: concat(...parts), starts };
}

/** A baseline learned from 10 words (10 s) of normal speech between -24 and -20 dBFS. */
function normalSpeechBaseline(sr) {
  const levels = Array.from({ length: 10 }, (_, i) => -24 + (i % 5));
  const { readings } = analyse(words(sr, levels, 40).samples, sr);
  const b = learnFromClip(readings);
  assert.equal(b.readiness.status, "ready");
  return b;
}

test("learning: normal words (-24 to -20 dBFS) after pauses never fire", () => {
  for (const sr of [44100, 48000]) {
    const { samples } = words(sr, [-24, -22, -20, -21, -23, -20]);
    assert.deepEqual(only(runAudio(samples, sr).events, "burst"), []);
  }
});

test("learning: a loud word (-15 dBFS) after a pause fires once, within 80 ms of its start", () => {
  for (const sr of [44100, 48000]) {
    const { samples, starts } = words(sr, [-22, -20, -15, -22]);
    const b = only(runAudio(samples, sr).events, "burst");
    assert.equal(b.length, 1, JSON.stringify(b));
    assert.ok(b[0].provisional);
    const delay = b[0].at - starts[2];
    assert.ok(delay >= 0 && delay <= 0.08, `delay ${delay}`);
  }
});

test("ready: with a baseline from normal speech, normal words after pauses never fire", () => {
  for (const sr of [44100, 48000]) {
    const baseline = normalSpeechBaseline(sr);
    assert.ok(baseline.current.levelHighDb < -18, `levelHighDb ${baseline.current.levelHighDb}`);
    const { samples } = words(sr, [-24, -20, -22, -20, -21], 9);
    assert.deepEqual(only(runAudio(samples, sr, { baseline }).events, "burst"), []);
  }
});

test("ready: a loud word after a pause fires, and is not provisional", () => {
  for (const sr of [44100, 48000]) {
    const baseline = normalSpeechBaseline(sr);
    const { samples, starts } = words(sr, [-22, -15, -21], 9);
    const b = only(runAudio(samples, sr, { baseline }).events, "burst");
    assert.equal(b.length, 1);
    assert.equal(b[0].provisional, false);
    assert.ok(b[0].at - starts[1] <= 0.08);
  }
});

test("ready: a loud jump in the middle of speech (-22 to -15 dBFS, no pause) fires", () => {
  const sr = 48000;
  const baseline = normalSpeechBaseline(sr);
  const x = concat(bed(sr, 1, 1), word(sr, 120, -22, 2), word(sr, 120, -15, 3), bed(sr, 0.5, 4));
  assert.equal(only(runAudio(x, sr, { baseline }).events, "burst").length, 1);
});

test("a loud sound with no voice near it (noise at -12 dBFS) never fires", () => {
  const sr = 48000;
  const x = concat(bed(sr, 1, 1), noise(sr, 0.3, -12, 2), bed(sr, 1, 3));
  assert.deepEqual(only(runAudio(x, sr).events, "burst"), []);
  assert.deepEqual(only(runAudio(x, sr, { baseline: normalSpeechBaseline(sr) }).events, "burst"), []);
});

test("refractory: one long loud word fires once", () => {
  const sr = 48000;
  const x = concat(bed(sr, 1, 1), mix(tone(120, sr, 1.5, -15, VOICE_HARMONICS), bed(sr, 1.5, 2)));
  assert.equal(only(runAudio(x, sr).events, "burst").length, 1);
});

test("digital silence (level and floor -Infinity) while learning: no burst, and nothing infinite", () => {
  const sr = 48000;
  const x = concat(silence(sr, 1), tone(120, sr, 0.4, -22, VOICE_HARMONICS), silence(sr, 0.6), tone(120, sr, 0.4, -15, VOICE_HARMONICS));
  const { readings, events } = runAudio(x, sr);
  assert.ok(readings.some((r) => r.noiseFloorDb === -Infinity), "the floor really is -Infinity");
  assert.deepEqual(only(events, "burst"), []);
  // Scripted, floor -Infinity or unknown:
  for (const noiseFloorDb of [-Infinity, null, -90]) {
    const r = readingsFrom([...Array(10).fill({ levelDb: -Infinity, noiseFloorDb }), ...Array(10).fill({ pitch: 120, levelDb: -10, noiseFloorDb })]);
    assert.deepEqual(only(runReadings(r).events, "burst"), [], `floor ${noiseFloorDb}`);
  }
});

test("digital silence with a ready baseline: the rise is measured from quietestDb, so it is finite", () => {
  const sr = 48000;
  const baseline = normalSpeechBaseline(sr);
  const mk = (db) => readingsFrom([...Array(10).fill({ levelDb: -Infinity, noiseFloorDb: -Infinity }), ...Array(10).fill({ pitch: 120, levelDb: db, noiseFloorDb: -Infinity })]);
  const b = only(runReadings(mk(-15), { baseline }).events, "burst");
  assert.equal(b.length, 1);
  assert.ok(Number.isFinite(b[0].size));
  assert.equal(b[0].size, -15 - S.quietestDb);
  assert.deepEqual(only(runReadings(mk(-22), { baseline }).events, "burst"), []);
  const audio = concat(silence(sr, 1), tone(120, sr, 0.4, -15, VOICE_HARMONICS));
  const fromAudio = only(runAudio(audio, sr, { baseline }).events, "burst");
  assert.equal(fromAudio.length, 1);
  assert.ok(Number.isFinite(fromAudio[0].size));
});

test("voice after the jump: fires on the first voiced frame within voiceWindowMs, otherwise not at all", () => {
  const frames = Math.round(S.voiceWindowMs / config.signal.hopMs);
  for (const wait of [0, 1, frames, frames + 1]) {
    const r = readingsFrom([
      ...Array(10).fill({ levelDb: -31 }),
      { levelDb: -12 },
      ...Array(Math.max(0, wait - 1)).fill({ levelDb: -12 }),
      ...Array(5).fill({ pitch: 120, levelDb: -12 }),
    ]);
    if (wait === 0) r[10] = { ...r[10], pitch: 120, voiced: true };
    const b = only(runReadings(r).events, "burst");
    assert.equal(b.length, wait <= frames ? 1 : 0, `voice ${wait} frames later`);
    if (b.length) {
      assert.equal(b[0].start, r[10].time);
      assert.equal(b[0].at, r[10 + wait].time);
    }
  }
});

test("property: every burst has a finite size of at least riseDb and is decided at or after its start", () => {
  fc.assert(fc.property(
    fc.array(fc.record({
      levelDb: fc.oneof(fc.double({ min: -100, max: 0, noNaN: true }), fc.constant(-Infinity), fc.constant(NaN)),
      voiced: fc.boolean(),
      noiseFloorDb: fc.oneof(fc.constant(null), fc.constant(-Infinity), fc.double({ min: -90, max: -20, noNaN: true })),
    }), { maxLength: 200 }),
    (specs) => {
      const r = readingsFrom(specs.map((s) => ({ ...s, pitch: s.voiced ? 120 : null })));
      for (const e of only(runReadings(r, { baseline: LEARNING }).events, "burst")) {
        assert.ok(Number.isFinite(e.size) && e.size >= S.riseDb && e.at >= e.start);
      }
    },
  ), { numRuns: 300 });
});
