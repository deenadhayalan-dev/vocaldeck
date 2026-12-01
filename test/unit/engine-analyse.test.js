// engine.analyseClip end to end, on generated audio.
import { test } from "node:test";
import assert from "node:assert/strict";
import { config } from "../../core/config.js";
import { analyseClip, PRIVACY_NOTE, RELATIVE_TO_CLIP_NOTE } from "../../core/engine.js";
import { learnFromClip } from "../../core/baseline/baseline.js";
import { createGestureRunner } from "../../core/gestures/runner.js";
import { analyse, tone, noise, mix, concat, sweep, silence, VOICE_HARMONICS, cents } from "./synth.js";
import { only, shift } from "./gesture-synth.js";

const sr = 48000;
const bed = (s, seed) => noise(sr, s, -31, seed, "brown");
const v = (x, seed) => mix(x, bed(x.length / sr, seed));

/** A clip with a steady 120 Hz note, a rising glide, a pause and a held note running to the end. */
function speechClip(rate = sr) {
  const b = (s, seed) => noise(rate, s, -31, seed, "brown");
  const vv = (x, seed) => mix(x, b(x.length / rate, seed));
  return concat(
    b(0.6, 1),
    vv(tone(120, rate, 1.5, -22, VOICE_HARMONICS), 2),
    vv(sweep((t) => (t < 0.3 ? 120 : t < 0.5 ? shift(120, ((t - 0.3) / 0.2) * 4) : shift(120, 4)), rate, 0.9, -22, VOICE_HARMONICS), 3),
    b(0.7, 4),
    vv(tone(125, rate, 1.2, -22, VOICE_HARMONICS), 5), // still holding when the clip ends
  );
}

test("a clip measured against itself: its own centre, frames, events and spans, with the note", async () => {
  const samples = speechClip();
  const t = await analyseClip({ samples, sampleRate: sr });
  assert.equal(t.duration, samples.length / sr);
  assert.equal(t.relativeTo, "clip");
  assert.equal(t.note, "relative to this clip only");
  assert.equal(t.note, RELATIVE_TO_CLIP_NOTE);
  assert.equal(t.baseline.status, "ready");
  assert.equal(t.baseline.problem, null);
  assert.ok(Math.abs(cents(t.baseline.pitchCentreHz, 120)) < 60, `centre ${t.baseline.pitchCentreHz}`);
  for (const name of ["holding", "rising", "silent"]) assert.ok(only(t.events, name).length > 0, name);
  assert.ok(t.events.every((e) => !e.provisional));
  // Frames: one per reading, semitones from the clip's own centre.
  const voiced = t.frames.filter((f) => f.voiced && !f.held && f.pitchHz !== null);
  assert.ok(voiced.length > 100);
  for (const f of voiced) assert.ok(Math.abs(f.semitones - 12 * Math.log2(f.pitchHz / t.baseline.pitchCentreHz)) < 1e-9);
  assert.ok(t.frames.filter((f) => f.pitchHz === null).every((f) => f.semitones === null));
});

test("a hold still open at the end of the clip is closed there, marked closedAtEnd", async () => {
  const t = await analyseClip({ samples: speechClip(), sampleRate: sr });
  const last = t.spans.at(-1);
  assert.equal(last.gesture, "holding");
  assert.equal(last.closedAtEnd, true);
  assert.ok(last.end <= t.duration && last.end > t.duration - 0.1, `ends at ${last.end} of ${t.duration}`);
  assert.ok(t.spans.slice(0, -1).every((s) => !s.closedAtEnd));
  const closing = t.events.filter((e) => e.closedAtEnd);
  assert.deepEqual(closing.map((e) => [e.gesture, e.type]), [["holding", "end"]]);
});

test("same results as running the layers by hand: Layer 1, the clip's own baseline, then gestures", async () => {
  const samples = speechClip();
  const t = await analyseClip({ samples, sampleRate: sr });
  const { readings } = analyse(samples, sr, { blockSize: config.fileBlockSize });
  const baseline = learnFromClip(readings);
  const runner = createGestureRunner({ baseline });
  const events = readings.flatMap((r) => runner.push(r));
  events.push(...runner.finish());
  assert.deepEqual(t.events.map((e) => ({ ...e })), events);
  assert.equal(t.baseline.pitchCentreHz, baseline.current.pitchCentreHz);
  assert.deepEqual(t.frames.map((f) => f.pitchHz), readings.map((r) => r.pitch));
});

test("deterministic, and the same at 44.1 kHz apart from frame rounding", async () => {
  const a = await analyseClip({ samples: speechClip(), sampleRate: sr });
  const b = await analyseClip({ samples: speechClip(), sampleRate: sr });
  assert.deepEqual(a, b);
  const c = await analyseClip({ samples: speechClip(44100), sampleRate: 44100 });
  assert.deepEqual(c.spans.map((s) => s.gesture), a.spans.map((s) => s.gesture));
});

test("too little voice: baseline failed with an 'unsure' message, no semitones, gestures provisional", async () => {
  const samples = concat(bed(1, 1), v(tone(120, sr, 0.8, -22, VOICE_HARMONICS), 2), bed(1, 3));
  const t = await analyseClip({ samples, sampleRate: sr });
  assert.equal(t.baseline.status, "failed");
  assert.equal(t.baseline.problem.code, "clip-too-little-voice");
  assert.match(t.baseline.problem.message, /^Unsure: not enough voice/);
  assert.equal(t.baseline.pitchCentreHz, null);
  assert.ok(t.frames.every((f) => f.semitones === null));
  assert.ok(t.frames.some((f) => f.pitchHz !== null), "the pitch is still there to draw");
  assert.ok(t.events.length > 0 && t.events.every((e) => e.provisional));
});

test("empty and digitally silent clips come back unsure, without throwing", async () => {
  for (const samples of [new Float32Array(0), new Float32Array(100), silence(sr, 2)]) {
    const t = await analyseClip({ samples, sampleRate: sr });
    assert.equal(t.baseline.status, "failed");
    assert.equal(t.relativeTo, "clip");
  }
});

test("hands control back to the page while working, without changing the result", async () => {
  let ticks = 0;
  const timer = setInterval(() => { ticks += 1; }, 0);
  const t = await analyseClip({ samples: speechClip(), sampleRate: sr });
  clearInterval(timer);
  assert.ok(ticks > 0, "other work ran during the analysis");
  assert.ok(t.frames.length > 0);
});

test("rejects clips that aren't valid or are longer than maxClipSeconds", async () => {
  await assert.rejects(analyseClip(null), TypeError);
  await assert.rejects(analyseClip({ samples: [0, 0], sampleRate: sr }), TypeError);
  await assert.rejects(analyseClip({ samples: new Float32Array(10), sampleRate: 0 }), TypeError);
  const tooLong = new Float32Array(Math.round(config.maxClipSeconds * 8000) + 1);
  await assert.rejects(analyseClip({ samples: tooLong, sampleRate: 8000 }), RangeError);
  const exact = new Float32Array(Math.round(config.maxClipSeconds * 8000));
  assert.equal((await analyseClip({ samples: exact, sampleRate: 8000 })).duration, config.maxClipSeconds);
});

test("the engine exports the privacy note for the place the mic is requested", () => {
  assert.equal(PRIVACY_NOTE, "Audio stays on this device and is never sent anywhere.");
});
