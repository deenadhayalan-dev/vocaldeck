// The diagnose script's per-frame reasons, checked on generated audio.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config } from "../../core/config.js";
import { diagnoseSamples } from "../diagnose-wav.js";
import { encodeWav } from "../wav.js";
import { tone, noise, mix, concat, analyse, VOICE_HARMONICS } from "./synth.js";

const S = config.signal;
const sr = 48000;
const bed = (s, seed) => noise(sr, s, -31, seed, "brown");

test("agrees with the real analyser on every frame, and the outcomes match its flags", () => {
  const x = concat(bed(1, 1), mix(tone(120, sr, 1, -22, VOICE_HARMONICS), bed(1, 2)), bed(0.5, 3), mix(tone(130, sr, 0.5, -26, VOICE_HARMONICS), bed(0.5, 4)));
  const { frames, mismatches } = diagnoseSamples(x, sr);
  const { readings } = analyse(x, sr);
  assert.deepEqual(mismatches, []);
  assert.equal(frames.length, readings.length);
  frames.forEach((f, i) => {
    const r = readings[i];
    assert.equal(f.outcome === "voiced", r.voiced && !r.held);
    assert.equal(f.outcome === "held", r.held);
    if (f.outcome === "voiced") assert.equal(f.rejection, null);
    if (f.outcome === "rejected") assert.notEqual(f.rejection, null);
  });
});

test("names the check: room noise is never voiced, a tone too low fails the range, a faint tone fails the level", () => {
  // 1 s of room noise to learn the floor, then a 40 Hz tone (below minPitchHz), then a faint 150 Hz tone.
  const lead = bed(1, 5);
  const low = mix(tone(40, sr, 0.6, -15, [1]), bed(0.6, 6));
  // White noise at -40 dBFS sets a floor near -40; then a clean 150 Hz tone at -42 dBFS: clear, in range, too quiet.
  const quietLead = noise(sr, 1, -40, 7);
  const faint = tone(150, sr, 0.6, -42, [1]);
  const { frames } = diagnoseSamples(concat(lead, low, quietLead, faint), sr);
  const inside = (a, b) => frames.filter((f) => f.time > a && f.time < b);
  // Brown noise has most of its energy at low frequencies, so Pitchy sometimes finds a pitch below minPitchHz.
  const noiseReasons = new Set(inside(0.3, 0.95).map((f) => f.rejection));
  assert.ok([...noiseReasons].every((r) => r === "clarity" || r === "no-pitch" || r === "range-low"), [...noiseReasons].join());
  const lowFrames = inside(1.1, 1.55);
  assert.ok(lowFrames.filter((f) => f.rejection === "range-low").length >= lowFrames.length * 0.8, "40 Hz tone rejected by range");
  const faintFrames = inside(2.7, 3.15);
  assert.ok(faintFrames.every((f) => f.outcome !== "voiced"));
  assert.ok(faintFrames.filter((f) => f.failed.includes("quiet")).length >= faintFrames.length * 0.8, "faint tone rejected by level");
});

test("the first passing frames of a note are 'waiting' until voiceOnFrames in a row", () => {
  const { frames } = diagnoseSamples(concat(bed(1, 8), mix(tone(150, sr, 0.5, -20, VOICE_HARMONICS), bed(0.5, 9))), sr);
  const first = frames.findIndex((f) => f.rejection === null && f.time > 1);
  for (let k = 0; k < S.voiceOnFrames - 1; k++) assert.equal(frames[first + k].outcome, "waiting");
  assert.equal(frames[first + S.voiceOnFrames - 1].outcome, "voiced");
});

test("the command line reads a WAV and prints totals, the cross-check and the what-if table", () => {
  const dir = mkdtempSync(join(tmpdir(), "vocaldeck-"));
  try {
    const file = join(dir, "clip.wav");
    writeFileSync(file, new Uint8Array(encodeWav(concat(bed(1, 1), mix(tone(120, sr, 1, -22, VOICE_HARMONICS), bed(1, 2))), sr, { comment: "noiseSuppression off" })));
    const out = execFileSync(process.execPath, ["test/diagnose-wav.js", file, "--no-frames"], { encoding: "utf8" });
    assert.match(out, /48000 Hz, 1 channel\(s\), float 32-bit, 2\.00 s/);
    assert.match(out, /Recorded with: noiseSuppression off/);
    assert.match(out, /First failing check/);
    assert.match(out, /Cross-check: the recomputed checks agree/);
    assert.match(out, /minClarity\s+0\.7\*/);
    assert.doesNotMatch(out, /index\s+time\s+level/, "--no-frames hides the frame table");
    const withFrames = execFileSync(process.execPath, ["test/diagnose-wav.js", file, "--from", "1", "--to", "1.1"], { encoding: "utf8" });
    const rows = withFrames.split("\n").filter((l) => /^\s+\d+\s+1\.\d{3}\s/.test(l));
    assert.ok(rows.length >= 4 && rows.length <= 6, `${rows.length} frame rows between 1.0 and 1.1 s`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
