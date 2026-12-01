// Rising and falling: real glides fire once, in time; steps and small changes don't.
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { config } from "../../core/config.js";
import { lineFit } from "../../core/gestures/glide.js";
import { only, readingsFrom, runAudio, runReadings, shift } from "./gesture-synth.js";
import { noise, mix, concat, sweep, prng, VOICE_HARMONICS } from "./synth.js";

const G = config.gestures.glide;
const bed = (sr, s, seed) => noise(sr, s, -31, seed, "brown");

/** 1 s of room noise, then a tone: 0.5 s at baseHz, a glide of `st` over `ms`, then 0.5 s steady. */
function glideClip(sr, baseHz, st, ms, seed) {
  const g = ms / 1000;
  const x = sweep((t) => (t < 0.5 ? baseHz : t < 0.5 + g ? shift(baseHz, (st * (t - 0.5)) / g) : shift(baseHz, st)),
    sr, 1 + g, -22, VOICE_HARMONICS);
  return { samples: concat(bed(sr, 1, seed), mix(x, bed(sr, x.length / sr, seed + 1))), glideStart: 1.5 };
}

test("20 glides of ±2.5-4 semitones over 150 ms fire once, in the right direction, within 250 ms", () => {
  const rand = prng(7);
  const delays = [];
  for (let k = 0; k < 20; k++) {
    const sr = k % 2 ? 44100 : 48000;
    const base = 90 + rand() * 160;
    const st = (k % 4 < 2 ? 1 : -1) * (2.5 + rand() * 1.5);
    const { samples, glideStart } = glideClip(sr, base, st, 150, 100 + k);
    const { events } = runAudio(samples, sr);
    const want = st > 0 ? "rising" : "falling";
    const hits = only(events, want);
    assert.equal(hits.length, 1, `${base.toFixed(0)} Hz ${st.toFixed(2)} st: ${JSON.stringify(events)}`);
    assert.deepEqual(only(events, st > 0 ? "falling" : "rising"), []);
    const delay = hits[0].at - glideStart;
    assert.ok(delay > 0 && delay <= 0.25, `delay ${delay}`);
    assert.ok(Math.sign(hits[0].size) === Math.sign(st) && Math.abs(hits[0].size) >= G.minSemitones);
    delays.push(delay);
  }
  // Keep for the report: decided this long after the glide began (audio time).
  assert.ok(Math.max(...delays) <= 0.25);
});

test("speaker pitch 110-130 Hz: ±3-semitone glides over 150-200 ms are caught at least 90% of the time", () => {
  // testing.md: a length counts as reliable when it is detected at least 90% of the time.
  let caught = 0;
  let total = 0;
  for (const ms of [150, 200]) {
    for (const st of [3, -3]) {
      for (const base of [110, 120, 130]) {
        for (let seed = 1; seed <= 4; seed++) {
          const { samples } = glideClip(48000, base, st, ms, 20 + seed);
          total += 1;
          if (only(runAudio(samples, 48000).events, st > 0 ? "rising" : "falling").length === 1) caught += 1;
        }
      }
    }
  }
  assert.ok(caught / total >= 0.9, `${caught} of ${total}`);
});
test("changes below minSemitones don't fire", () => {
  for (const st of [1, 1.5, -1.5]) {
    const { samples } = glideClip(48000, 120, st, 150, 3);
    const { events } = runAudio(samples, 48000);
    assert.deepEqual([...only(events, "rising"), ...only(events, "falling")], [], `${st} st`);
  }
});

test("a sudden step between two notes is not a glide", () => {
  for (const st of [2.5, 4, -4, 7]) {
    for (const sr of [44100, 48000]) {
      const { samples } = glideClip(sr, 120, st, 1, 5);
      const { events } = runAudio(samples, sr);
      assert.deepEqual([...only(events, "rising"), ...only(events, "falling")], [], `${st} st step at ${sr} Hz`);
    }
  }
});

test("scripted: a step split over two frames is still a step; the same change over 8 frames is a glide", () => {
  const steps = readingsFrom([...Array(15).fill({ pitch: 120 }), { pitch: shift(120, 1.5) }, ...Array(15).fill({ pitch: shift(120, 3) })]);
  assert.deepEqual(only(runReadings(steps).events, "rising"), []);
  const ramp = readingsFrom(Array.from({ length: 30 }, (_, i) => ({ pitch: shift(120, Math.min(3, Math.max(0, (i - 10) * 3 / 8))) })));
  assert.equal(only(runReadings(ramp).events, "rising").length, 1);
});

test("scripted: an unvoiced frame clears the points, so a glide never spans a gap", () => {
  const r = readingsFrom([
    ...Array(10).fill({ pitch: 120 }),
    ...Array.from({ length: 4 }, (_, i) => ({ pitch: shift(120, i * 0.4) })),
    {},
    ...Array.from({ length: 4 }, (_, i) => ({ pitch: shift(120, 1.6 + i * 0.4) })),
    ...Array(10).fill({ pitch: shift(120, 3) }),
  ]);
  assert.deepEqual(only(runReadings(r).events, "rising"), []);
});

test("a long glide fires once; after it levels off, a new glide fires again", () => {
  const n = 120;
  const pitch = (i) => (i < 10 ? 0 : i < 60 ? (i - 10) * 0.3 : i < 80 ? 15 : 15 + (i - 80) * 0.3);
  const { events } = runReadings(readingsFrom(Array.from({ length: n }, (_, i) => ({ pitch: shift(110, pitch(i)) }))));
  assert.equal(only(events, "rising").length, 2);
});

test("property: rising and falling never fire on the same frame, and every glide is at least minSemitones", () => {
  fc.assert(fc.property(
    fc.array(fc.oneof(fc.constant(null), fc.double({ min: -6, max: 6, noNaN: true })), { minLength: 1, maxLength: 200 }),
    (steps) => {
      let st = 0;
      const r = readingsFrom(steps.map((d) => {
        if (d === null) return {};
        st = Math.max(-20, Math.min(20, st + d / 4));
        return { pitch: shift(150, st) };
      }));
      const { events } = runReadings(r);
      const glides = [...only(events, "rising"), ...only(events, "falling")];
      const frames = new Set(glides.map((e) => e.at));
      assert.equal(frames.size, glides.length);
      for (const e of glides) assert.ok(Math.abs(e.size) >= G.minSemitones && e.start < e.at);
    },
  ), { numRuns: 300 });
});

test("lineFit gives R² 1 on a line and 0 on a flat run", () => {
  assert.ok(Math.abs(lineFit([0, 1, 2, 3], [1, 3, 5, 7]) - 1) < 1e-12);
  assert.equal(lineFit([0, 1, 2], [4, 4, 4]), 0);
});
