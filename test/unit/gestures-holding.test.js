// Holding: steady pitch with wobble and gaps holds; slides never hold; a hold never drifts.
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { config } from "../../core/config.js";
import { only, readingsFrom, runAudio, runReadings, shift } from "./gesture-synth.js";
import { tone, noise, mix, concat, sweep, prng, VOICE_HARMONICS } from "./synth.js";

const G = config.gestures.holding;
const hopMs = config.signal.hopMs;
const bed = (sr, s, seed) => noise(sr, s, -31, seed, "brown");
const voice = (sr, x, seed) => mix(x, bed(sr, x.length / sr, seed));

/** Scripted pitch frames: `pitchAt(i)` Hz, or null for a gap frame. */
const scripted = (n, pitchAt) => readingsFrom(Array.from({ length: n }, (_, i) => {
  const p = pitchAt(i);
  return p === null ? { levelDb: -31 } : { pitch: p };
}));

/** Holds as [start, end] pairs (end Infinity if still on). */
function holds(events) {
  const out = [];
  for (const e of only(events, "holding")) {
    if (e.type === "start") out.push([e.start, Infinity]);
    else out[out.length - 1][1] = e.end;
  }
  return out;
}

test("a steady 120 Hz note in room noise starts holding after holdMs and ends when the voice stops", () => {
  for (const sr of [44100, 48000]) {
    const { events } = runAudio(concat(bed(sr, 1, 1), voice(sr, tone(120, sr, 2, -22, VOICE_HARMONICS), 2), bed(sr, 1, 3)), sr);
    const h = only(events, "holding");
    assert.deepEqual(h.map((e) => e.type), ["start", "end"]);
    const [start, end] = h;
    assert.ok(Math.abs(start.start - 1.02) < 0.05, `starts at ${start.start}`);
    const delay = start.at - start.start;
    assert.ok(delay >= G.holdMs / 1000 - 0.03 && delay <= G.holdMs / 1000 + 0.03, `decided ${delay} s after it began`);
    assert.ok(end.end > 2.9 && end.end < 3.03, `last point ${end.end}`);
  }
});

test("gaps in the audio up to about 190 ms are bridged (they show up as up to ~220 ms of readings)", () => {
  for (const gapMs of [20, 60, 100, 150, 190]) {
    const sr = 48000;
    const x = concat(bed(sr, 1, 1), voice(sr, tone(120, sr, 0.8, -22, VOICE_HARMONICS), 2), bed(sr, gapMs / 1000, 3),
      voice(sr, tone(120, sr, 0.8, -22, VOICE_HARMONICS), 4), bed(sr, 1, 5));
    assert.equal(holds(runAudio(x, sr).events).length, 1, `${gapMs} ms gap`);
  }
});

test("reading gaps up to gapMs are bridged; one frame more ends the hold", () => {
  const limit = Math.round(G.gapMs / hopMs); // 13 frames = 260 ms (rounded to whole frames)
  for (const gap of [1, 3, 6, 9, limit]) {
    const r = scripted(40 + gap + 40, (i) => (i >= 40 && i < 40 + gap ? null : 120));
    assert.equal(holds(runReadings(r).events).length, 1, `${gap} frames`);
  }
  const r = scripted(40 + limit + 1 + 40, (i) => (i >= 40 && i < 41 + limit ? null : 120));
  const h = holds(runReadings(r).events);
  assert.equal(h.length, 2);
  assert.ok(Math.abs(h[0][1] - r[39].time) < 1e-9, "ends at its last point");
});

test("held frames count as a gap: they never add points", () => {
  const r = readingsFrom(Array.from({ length: 60 }, (_, i) => (i >= 20 && i < 30 ? { pitch: 300, held: true } : { pitch: 120 })));
  const h = holds(runReadings(r).events);
  assert.equal(h.length, 1);
});

test("wobble of ±0.7 semitones with gaps up to gapMs still holds, as one hold", () => {
  const limit = Math.round(G.gapMs / hopMs);
  for (let seed = 1; seed <= 20; seed++) {
    const rand = prng(seed);
    const base = 100 + rand() * 60;
    /** @type {(number | null)[]} */
    const pitches = [];
    while (pitches.length < 150) {
      const voicedRun = 5 + Math.floor(rand() * 20);
      for (let k = 0; k < voicedRun; k++) pitches.push(shift(base, (rand() * 2 - 1) * 0.7));
      const gap = Math.floor(rand() * (limit + 1));
      for (let k = 0; k < gap; k++) pitches.push(null);
    }
    while (pitches.at(-1) === null) pitches.pop();
    const { events } = runReadings(scripted(pitches.length, (i) => pitches[i]));
    const h = holds(events);
    assert.equal(h.length, 1, `seed ${seed}: ${JSON.stringify(h)}`);
    // The drift check can push the start back a little when the first 500 ms happen to slope.
    assert.ok(h[0][0] - 0.0215 < 0.5, `seed ${seed}: started late, at ${h[0][0]}`);
  }
});

test("vibrato of ±0.7 semitones at 3-7 Hz holds, on generated audio", () => {
  for (const hz of [3, 4, 5, 6, 7]) {
    const sr = 48000;
    const x = concat(bed(sr, 1, 1), voice(sr, sweep((t) => shift(120, 0.7 * Math.sin(2 * Math.PI * hz * t)), sr, 2, -22, VOICE_HARMONICS), 2));
    const h = holds(runAudio(x, sr).events);
    assert.equal(h.length, 1, `${hz} Hz vibrato: ${JSON.stringify(h)}`);
  }
});

test("slides of 2 and 3 semitones per second never hold, on generated audio", () => {
  for (const rate of [2, 3, -2, -3]) {
    const sr = 48000;
    const x = concat(bed(sr, 1, 1), voice(sr, sweep((t) => shift(rate > 0 ? 100 : 200, rate * t), sr, 3, -22, VOICE_HARMONICS), 2));
    assert.deepEqual(only(runAudio(x, sr).events, "holding"), [], `${rate} st/s`);
  }
});

test("property: a slide of 2 semitones per second or faster never holds, with jitter and gaps", () => {
  const limit = Math.round(G.gapMs / hopMs);
  fc.assert(fc.property(
    fc.double({ min: 2, max: 12, noNaN: true }), fc.boolean(), fc.double({ min: 80, max: 250, noNaN: true }),
    fc.integer({ min: 50, max: 200 }), fc.integer({ min: 0, max: limit }), fc.integer({ min: 1, max: 1000 }),
    (rate, up, startHz, n, gapEvery, seed) => {
      const rand = prng(seed);
      const r = scripted(n, (i) => (gapEvery > 0 && i % (gapEvery * 3) === gapEvery ? null
        : shift(startHz, (up ? 1 : -1) * rate * i * hopMs / 1000 + (rand() * 2 - 1) * 0.05)));
      assert.deepEqual(only(runReadings(r).events, "holding"), []);
    },
  ), { numRuns: 300 });
});

test("a hold never drifts: a slow slide after a steady note ends the hold within tolerance of where it started", () => {
  for (const rate of [0.5, 1, 1.4]) {
    // 1 s steady at 120 Hz, then a slow slide upward.
    const r = scripted(250, (i) => shift(120, i < 50 ? 0 : (rate * (i - 50) * hopMs) / 1000));
    const h = holds(runReadings(r).events);
    assert.ok(h.length >= 1);
    const lastFrame = Math.round((h[0][1] - 0.0215) / 0.02);
    const offset = lastFrame < 50 ? 0 : (rate * (lastFrame - 50) * hopMs) / 1000;
    assert.ok(offset <= G.toleranceSemitones + 1e-9, `${rate} st/s: hold reached ${offset} st from its start`);
  }
});

test("off-pitch points lasting breakMs or less are ignored; one more ends the hold", () => {
  const breakFrames = Math.round(G.breakMs / hopMs);
  const ok = scripted(80, (i) => (i >= 40 && i < 40 + breakFrames ? 200 : 120));
  assert.equal(holds(runReadings(ok).events).length, 1);
  const broken = scripted(80, (i) => (i >= 40 && i < 41 + breakFrames ? 200 : 120));
  const { events } = runReadings(broken);
  const h = holds(events);
  assert.equal(h.length, 2);
  assert.ok(Math.abs(h[0][1] - broken[39].time) < 1e-9);
});

test("active('holding') is set exactly between the start and end events, with since = start", () => {
  const r = scripted(120, (i) => (i < 60 ? 120 : null));
  const { events, active } = runReadings(r);
  const [start, end] = only(events, "holding");
  r.forEach((x, i) => {
    const on = x.time >= start.at && x.time < end.at;
    assert.deepEqual(active.holding[i], on ? { since: start.start } : null, `frame ${i}`);
  });
});
