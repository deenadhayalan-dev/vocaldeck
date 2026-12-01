// Voicing gate with scripted frames, so each rule is checked exactly.
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { config } from "../../core/config.js";
import { createVoicingGate } from "../../core/signal/voicing.js";

const SETTINGS = config.signal;
const VOICE = { pitch: 200, levelDb: -20 };
const QUIET = { pitch: null, levelDb: -40 }; // fails checks 1-2: feeds the floor

/** Feed frames, return outputs. */
const run = (gate, frames) => frames.map((f) => gate.step(f));
const times = (n, frame) => Array.from({ length: n }, () => frame);

/** A gate whose floor is already known (-40 dBFS). */
function gateWithFloor(settings = SETTINGS) {
  const gate = createVoicingGate(settings);
  run(gate, times(settings.noiseFloorMinFrames, QUIET));
  assert.equal(gate.step(QUIET).noiseFloorDb, -40);
  return gate;
}

test("the flag turns on at the voiceOnFrames-th passing frame; earlier frames report no pitch", () => {
  const out = run(createVoicingGate(SETTINGS), times(4, VOICE));
  assert.deepEqual(out.map((o) => o.voiced), [false, true, true, true]);
  assert.equal(out[0].pitch, null);
  assert.equal(out[1].pitch, 200);
});

test("held frames report the last good pitch, then the flag turns off at the voiceOffFrames-th failing frame", () => {
  const gate = createVoicingGate(SETTINGS);
  run(gate, times(5, VOICE));
  const out = run(gate, times(3, { pitch: null, levelDb: -20 }));
  assert.deepEqual(out.map((o) => [o.voiced, o.held, o.pitch]), [[true, true, 200], [true, true, 200], [false, false, null]]);
});

test("a held frame's own pitch is never reported or passed to the tracker", () => {
  const gate = gateWithFloor();
  run(gate, times(5, VOICE));
  // Periodic (passes checks 1-2) but too quiet: fails check 3 with its own pitch.
  const held = run(gate, times(2, { pitch: 333, levelDb: -39 }));
  for (const o of held) assert.deepEqual([o.held, o.pitch], [true, 200]);
  // If 333 had reached the median, these would not be exactly 200.
  for (const o of run(gate, times(3, VOICE))) assert.equal(o.pitch, 200);
});

test("a dropout shorter than voiceOffFrames does not reset octave correction", () => {
  const gate = createVoicingGate(SETTINGS);
  run(gate, times(5, VOICE));
  gate.step(QUIET);
  const out = gate.step({ pitch: 400, levelDb: -20 });
  assert.ok(Math.abs(out.pitch - 200) < 1e-9, `folded back to 200, got ${out.pitch}`);
});

test("after the flag turns off, a new note starts fresh (no octave folding, no median from the old note)", () => {
  const gate = createVoicingGate(SETTINGS);
  run(gate, times(5, VOICE));
  run(gate, times(3, QUIET));
  const out = run(gate, times(3, { pitch: 400, levelDb: -20 }));
  assert.deepEqual(out.map((o) => o.pitch), [null, 400, 400]);
});

test("level check is skipped while the floor is unknown, and used once it is known", () => {
  const soft = { pitch: 200, levelDb: -38 };
  assert.ok(run(createVoicingGate(SETTINGS), times(3, soft)).at(-1).voiced);
  assert.ok(!run(gateWithFloor(), times(3, soft)).at(-1).voiced); // -38 < -40 + 3
  assert.ok(run(gateWithFloor(), times(3, { pitch: 200, levelDb: -37 })).at(-1).voiced);
});

test("the floor is not fed while voiced, nor by periodic frames that are too quiet", () => {
  const gate = gateWithFloor();
  run(gate, times(500, { pitch: 200, levelDb: -10 }));
  run(gate, times(3, QUIET));
  run(gate, times(200, { pitch: 200, levelDb: -39 })); // periodic but quiet
  assert.equal(gate.step(QUIET).noiseFloorDb, -40);
});

test("property: reported pitches only ever come from passing frames", () => {
  const frame = fc.oneof(
    fc.record({ pitch: fc.double({ min: 100, max: 150, noNaN: true }), levelDb: fc.constant(-20) }), // passes
    fc.record({ pitch: fc.constant(1000), levelDb: fc.double({ min: -80, max: -38, noNaN: true }) }), // too quiet
    // Not periodic. No quieter than -40, so the floor stays at or above -40 and
    // the "too quiet" frames above always fail check 3.
    fc.record({ pitch: fc.constant(null), levelDb: fc.double({ min: -40, max: 0, noNaN: true }) }),
  );
  const settings = { ...SETTINGS, octaveConfirmFrames: 1 };
  fc.assert(
    fc.property(fc.array(frame, { maxLength: 300 }), (frames) => {
      const gate = createVoicingGate(settings);
      run(gate, times(settings.noiseFloorMinFrames, QUIET));
      for (const o of run(gate, frames)) {
        assert.equal(o.pitch !== null, o.voiced);
        if (o.held) assert.ok(o.voiced);
        if (o.pitch !== null) assert.ok(o.pitch >= 100 - 1e-9 && o.pitch <= 150 + 1e-9, `got ${o.pitch}`);
      }
    }),
  );
});

test("rejects bad settings", () => {
  assert.throws(() => createVoicingGate({ ...SETTINGS, voiceOnFrames: 0 }), TypeError);
  assert.throws(() => createVoicingGate({ ...SETTINGS, voiceOffFrames: 1.5 }), TypeError);
  assert.throws(() => createVoicingGate({ ...SETTINGS, voiceMarginDb: NaN }), TypeError);
});
