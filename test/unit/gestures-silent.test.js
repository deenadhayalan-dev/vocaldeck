// Silent: pauses of silentMs or more, ignoring short voice blips once silent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { config } from "../../core/config.js";
import { only, readingsFrom, runAudio, runReadings } from "./gesture-synth.js";
import { tone, noise, mix, concat, VOICE_HARMONICS } from "./synth.js";

const S = config.gestures.silent;
const hop = config.signal.hopMs;
const silentFrames = Math.round(S.silentMs / hop);
const breakFrames = Math.round(S.breakMs / hop);
const bed = (sr, s, seed) => noise(sr, s, -31, seed, "brown");
const word = (sr, s, seed) => mix(tone(120, sr, s, -22, VOICE_HARMONICS), bed(sr, s, seed));

test("audio: a 300 ms pause in a noisy room is not silent; a 600 ms pause is, decided 400-470 ms after the voice", () => {
  for (const sr of [44100, 48000]) {
    const short = concat(word(sr, 1, 1), bed(sr, 0.3, 2), word(sr, 1, 3));
    assert.deepEqual(only(runAudio(short, sr).events, "silent"), []);
    const long = concat(word(sr, 1, 1), bed(sr, 0.6, 2), word(sr, 1, 3));
    const s = only(runAudio(long, sr).events, "silent");
    assert.deepEqual(s.map((e) => e.type), ["start", "end"]);
    const delay = s[0].at - 1;
    assert.ok(delay >= S.silentMs / 1000 && delay <= 0.47, `start decided ${delay} s after the voice stopped`);
    assert.ok(s[1].end > 1.5 && s[1].end < 1.65, `end ${s[1].end}`);
  }
});

test("a run that opens with no voice is silent from its first frame", () => {
  const r = readingsFrom(Array(silentFrames + 5).fill({}));
  const s = only(runReadings(r).events, "silent");
  assert.equal(s.length, 1);
  assert.equal(s[0].start, r[0].time);
  assert.equal(s[0].at, r[silentFrames - 1].time);
});

test("scripted: exactly silentMs of frames after the last voiced one starts silent", () => {
  const r = readingsFrom([...Array(10).fill({ pitch: 120 }), ...Array(silentFrames).fill({})]);
  const s = only(runReadings(r).events, "silent");
  assert.equal(s.length, 1);
  assert.equal(s[0].start, r[10].time);
  assert.equal(s[0].at, r[10 + silentFrames - 1].time);
  const shorter = readingsFrom([...Array(10).fill({ pitch: 120 }), ...Array(silentFrames - 1).fill({}), { pitch: 120 }]);
  assert.deepEqual(only(runReadings(shorter).events, "silent"), []);
});

test("blips shorter than breakMs don't end silent; breakMs of voice does, with end = the frame before it", () => {
  const before = [...Array(10).fill({ pitch: 120 }), ...Array(30).fill({})];
  for (let blip = 1; blip < breakFrames; blip++) {
    const r = readingsFrom([...before, ...Array(blip).fill({ pitch: 120 }), ...Array(10).fill({})]);
    assert.deepEqual(only(runReadings(r).events, "silent").map((e) => e.type), ["start"], `${blip}-frame blip`);
  }
  const r = readingsFrom([...before, ...Array(breakFrames).fill({ pitch: 120 })]);
  const s = only(runReadings(r).events, "silent");
  assert.deepEqual(s.map((e) => e.type), ["start", "end"]);
  assert.equal(s[1].end, r[before.length - 1].time);
  assert.equal(s[1].at, r[before.length + breakFrames - 1].time);
});

test("held frames count as voice", () => {
  const r = readingsFrom([...Array(10).fill({ pitch: 120 }), ...Array(silentFrames - 1).fill({}), { pitch: 120, held: true }, ...Array(silentFrames - 1).fill({})]);
  assert.deepEqual(only(runReadings(r).events, "silent"), []);
});

test("active('silent') is set exactly between the start and end events, with since = start", () => {
  const r = readingsFrom([...Array(10).fill({ pitch: 120 }), ...Array(40).fill({}), ...Array(20).fill({ pitch: 120 })]);
  const { events, active } = runReadings(r);
  const [start, end] = only(events, "silent");
  r.forEach((x, i) => {
    const on = x.time >= start.at && x.time < end.at;
    assert.deepEqual(active.silent[i], on ? { since: start.start } : null, `frame ${i}`);
  });
});
