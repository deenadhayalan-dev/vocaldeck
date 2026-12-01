// The gesture runner: event shape and order, same results however the audio is split,
// provisional flags, and adding a gesture.
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { config } from "../../core/config.js";
import { createBaseline, learnFromClip } from "../../core/baseline/baseline.js";
import { createGestureRunner } from "../../core/gestures/runner.js";
import { gestures } from "../../core/gestures/registry.js";
import { msToFrames } from "../../core/gestures/gesture.js";
import { createSignalAnalyser } from "../../core/signal/analyser.js";
import { LEARNING, only, readingsFrom, runAudio, runReadings, shift } from "./gesture-synth.js";
import { tone, noise, mix, concat, sweep, VOICE_HARMONICS } from "./synth.js";

const bed = (sr, s, seed) => noise(sr, s, -31, seed, "brown");

/** Speech-like test audio with every gesture in it. */
function everything(sr) {
  const v = (x, seed) => mix(x, bed(sr, x.length / sr, seed));
  return concat(
    bed(sr, 1, 1),
    v(tone(120, sr, 1, -22, VOICE_HARMONICS), 2),
    v(sweep((t) => (t < 0.3 ? 120 : t < 0.5 ? shift(120, ((t - 0.3) / 0.2) * 4) : shift(120, 4)), sr, 0.8, -22, VOICE_HARMONICS), 3),
    bed(sr, 0.6, 4),
    v(tone(125, sr, 0.5, -15, VOICE_HARMONICS), 5),
    v(sweep((t) => (t < 0.2 ? 140 : shift(140, -Math.min(3, ((t - 0.2) / 0.15) * 3))), sr, 0.7, -22, VOICE_HARMONICS), 6),
    bed(sr, 0.8, 7),
  );
}

/** Run audio through Layer 1 and the runner with the given block sizes (cycled). */
function runInBlocks(samples, sr, sizes, baseline = LEARNING) {
  const analyser = createSignalAnalyser(sr);
  const runner = createGestureRunner({ baseline });
  const events = [];
  for (let at = 0, k = 0; at < samples.length; k++) {
    const n = sizes[k % sizes.length];
    const block = { samples: samples.subarray(at, Math.min(samples.length, at + n)), sampleRate: sr, startSample: at };
    for (const r of analyser.push(block)) events.push(...runner.push(r));
    at += n;
  }
  return events;
}

test("the test audio has every gesture in it", () => {
  const { events } = runAudio(everything(48000), 48000);
  for (const name of ["rising", "falling", "burst", "holding", "silent"]) assert.ok(only(events, name).length > 0, name);
});

test("same audio, different block sizes: identical events (so real-time and full-speed runs match)", () => {
  for (const sr of [44100, 48000]) {
    const x = everything(sr);
    const reference = runInBlocks(x, sr, [128]);
    for (const sizes of [[1], [441], [4096], [7, 300, 128, 1, 2000]]) {
      assert.deepEqual(runInBlocks(x, sr, sizes), reference, `${sr} Hz, blocks ${sizes}`);
    }
  }
});

test("property: random block sizes give identical events", () => {
  const sr = 48000;
  const x = everything(sr);
  const reference = runInBlocks(x, sr, [128]);
  fc.assert(fc.property(fc.array(fc.integer({ min: 1, max: 3000 }), { minLength: 1, maxLength: 20 }), (sizes) => {
    assert.deepEqual(runInBlocks(x, sr, sizes), reference);
  }), { numRuns: 15 });
});

test("44.1 kHz and 48 kHz give the same gestures, with times within three hops", () => {
  // Window lengths differ by rounding (2064 vs 1896 samples), so pitch estimates differ
  // slightly and a threshold can be crossed a frame or two apart.
  const a = runAudio(everything(44100), 44100).events;
  const b = runAudio(everything(48000), 48000).events;
  assert.deepEqual(a.map((e) => [e.gesture, e.type]), b.map((e) => [e.gesture, e.type]));
  a.forEach((e, i) => {
    for (const key of ["start", "at"]) assert.ok(Math.abs(e[key] - b[i][key]) <= (3 * config.signal.hopMs) / 1000 + 1e-9, `${e.gesture} ${key}`);
  });
});

test("provisional: true while learning, false with a ready baseline; warm-up switches at the freeze", () => {
  const sr = 48000;
  const x = everything(sr);
  assert.ok(runAudio(x, sr).events.every((e) => e.provisional));
  assert.ok(runAudio(x, sr, { mode: "clip" }).events.every((e) => !e.provisional));
  const long = concat(x, x, x);
  const { events, baseline } = runAudio(long, sr, { mode: "warm-up" });
  assert.equal(baseline.readiness.status, "ready");
  const firstFinal = events.findIndex((e) => !e.provisional);
  assert.ok(firstFinal > 0, "some events before the freeze, some after");
  assert.ok(events.slice(firstFinal).every((e) => !e.provisional));
});

test("property: event times and span order are consistent on any scripted readings", () => {
  const frame = fc.oneof(
    fc.record({ kind: fc.constant("pitch"), st: fc.double({ min: -12, max: 12, noNaN: true }), levelDb: fc.double({ min: -40, max: -5, noNaN: true }) }),
    fc.record({ kind: fc.constant("held") }),
    fc.record({ kind: fc.constant("quiet"), levelDb: fc.double({ min: -60, max: -25, noNaN: true }) }),
  );
  fc.assert(fc.property(fc.array(fc.tuple(frame, fc.integer({ min: 1, max: 30 })), { maxLength: 40 }), (runs) => {
    const specs = [];
    let last = 150;
    for (const [f, n] of runs) {
      for (let k = 0; k < n; k++) {
        if (f.kind === "pitch") specs.push({ pitch: (last = shift(150, f.st)), levelDb: f.levelDb });
        else if (f.kind === "held") specs.push({ pitch: last, held: true, voiced: true });
        else specs.push({ levelDb: f.levelDb });
      }
    }
    const { events } = runReadings(readingsFrom(specs));
    let prevAt = -Infinity;
    /** @type {Record<string, number | null>} */
    const open = { holding: null, silent: null };
    /** @type {Record<string, number>} */
    const lastEnd = { holding: -Infinity, silent: -Infinity };
    for (const e of events) {
      assert.ok(e.at >= prevAt, "events in order");
      prevAt = e.at;
      assert.ok(e.start <= e.at, `${e.gesture} decided before it began`);
      if (e.type === "instant") continue;
      if (e.type === "start") {
        assert.equal(open[e.gesture], null, `${e.gesture} started twice`);
        assert.ok(e.start > lastEnd[e.gesture], `${e.gesture} spans overlap`);
        open[e.gesture] = e.start;
      } else {
        assert.equal(e.start, open[e.gesture], `${e.gesture} end matches its start`);
        assert.ok(e.end >= e.start && e.end <= e.at);
        lastEnd[e.gesture] = e.end;
        open[e.gesture] = null;
      }
    }
  }), { numRuns: 300 });
});

/** A test-only span gesture: on while the level is above `db`. Exposes `active` like holding and silent. */
const loudSpan = (db) => ({
  name: "loud",
  /** @returns {import("../../core/gestures/gesture.js").Detector} */
  create: () => {
    /** @type {{ since: number } | null} */
    let active = null;
    let last = 0;
    return {
      get active() {
        return active;
      },
      step(r) {
        const out = [];
        if (!active && r.levelDb > db) {
          active = { since: r.time };
          out.push({ type: "start", start: r.time, size: r.levelDb });
        } else if (active && !(r.levelDb > db)) {
          out.push({ type: "end", start: active.since, end: last });
          active = null;
        }
        last = r.time;
        return out;
      },
    };
  },
});

test("adding a gesture: its events appear exactly as expected, and the existing gestures' events are unchanged", () => {
  const sr = 48000;
  const { readings } = runAudio(everything(sr), sr);
  const DB = -25; // speech in the test audio is about -22 dBFS, the room noise below -26
  /** Existing gestures seen in either run, so the comparison covers all of them. */
  const seen = new Set();
  for (const baseline of [LEARNING, learnFromClip(readings)]) {
    const plain = createGestureRunner({ baseline });
    const extended = createGestureRunner({ baseline, gestures: [...gestures, loudSpan(DB)] });
    assert.deepEqual(extended.names, [...plain.names, "loud"]);
    const before = [];
    const after = [];
    /** @type {({ since: number } | null)[]} */
    const activeNow = [];
    for (const r of readings) {
      before.push(...plain.push(r));
      after.push(...extended.push(r));
      activeNow.push(extended.active("loud"));
    }
    // Existing gestures: identical events, in the same order, with or without the new one.
    assert.deepEqual(after.filter((e) => e.gesture !== "loud"), before);
    for (const e of before) seen.add(e.gesture);

    // The new gesture: work out its events independently from the readings.
    const expected = [];
    let since = null;
    readings.forEach((r, i) => {
      const loud = r.levelDb > DB;
      if (since === null && loud) {
        since = r.time;
        expected.push({ gesture: "loud", type: "start", start: r.time, end: null, at: r.time, size: r.levelDb, provisional: !baseline.current.ready, closedAtEnd: false });
      } else if (since !== null && !loud) {
        expected.push({ gesture: "loud", type: "end", start: since, end: readings[i - 1].time, at: r.time, size: null, provisional: !baseline.current.ready, closedAtEnd: false });
        since = null;
      }
      assert.deepEqual(activeNow[i], since === null ? null : { since }, `active("loud") at frame ${i}`);
    });
    assert.ok(expected.length >= 4, "the test audio has several loud spans");
    assert.deepEqual(only(after, "loud"), expected);

    // Events of all gestures stay in frame order, the new one after the registry ones within a frame.
    for (let i = 1; i < after.length; i++) {
      assert.ok(after[i].at >= after[i - 1].at);
      if (after[i].at === after[i - 1].at && after[i - 1].gesture === "loud") assert.equal(after[i].gesture, "loud");
    }
  }
  // With a baseline learned from this clip the loud word is "normal", so burst only occurs while learning.
  assert.deepEqual([...seen].sort(), ["burst", "falling", "holding", "rising", "silent"]);
});

test("runner checks: readings in order with none missing, known span names, no duplicate gestures", () => {
  const runner = createGestureRunner({ baseline: LEARNING });
  const [a, , c] = readingsFrom([{}, {}, {}]);
  runner.push(a);
  assert.throws(() => runner.push(c), RangeError);
  assert.throws(() => runner.active("nope"), RangeError);
  assert.throws(() => runner.active("burst"), RangeError);
  assert.equal(runner.active("silent"), null);
  assert.throws(() => createGestureRunner({ baseline: LEARNING, gestures: [...gestures, gestures[0]] }), TypeError);
});

test("bad gesture settings are rejected", () => {
  const G = config.gestures;
  const bad = [
    { glide: { ...G.glide, minSemitones: 0 } },
    { glide: { ...G.glide, minFit: 2 } },
    { burst: { ...G.burst, quietestDb: NaN } },
    { burst: { ...G.burst, riseDb: -1 } },
    { holding: { ...G.holding, maxDriftSemitonesPerSecond: 0 } },
    { silent: { ...G.silent, silentMs: 0 } },
  ];
  for (const change of bad) {
    assert.throws(() => createGestureRunner({ baseline: LEARNING, settings: { ...G, ...change } }), TypeError, JSON.stringify(Object.keys(change)));
  }
  assert.equal(msToFrames(250, 20), 13);
  assert.equal(msToFrames(1, 20), 1);
});

test("a clip measured against itself and a live warm-up use the same frozen values for the same voice", () => {
  const sr = 48000;
  const x = concat(bed(sr, 0.5, 1), mix(tone(120, sr, 6, -22, VOICE_HARMONICS), bed(sr, 6, 2)));
  const { readings } = runAudio(x, sr);
  const clip = learnFromClip(readings);
  const live = createBaseline({ mode: "warm-up" });
  readings.forEach((r) => live.add(r));
  assert.ok(Math.abs(clip.current.pitchCentreHz - live.current.pitchCentreHz) < 0.5);
});
