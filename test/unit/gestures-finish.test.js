// Closing spans when the audio ends: runner.finish(), holding.finish(), silent.finish().
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { createGestureRunner } from "../../core/gestures/runner.js";
import { LEARNING, only, readingsFrom, runReadings, shift } from "./gesture-synth.js";

/** Push readings, then finish. */
function runAndFinish(readings) {
  const { events, runner } = runReadings(readings);
  const closing = runner.finish();
  return { events, closing, runner };
}

test("a hold still open at the end is closed at its last pitch point, with closedAtEnd", () => {
  const r = readingsFrom([...Array(40).fill({ pitch: 120 }), {}, {}]); // ends in a short gap, still holding
  const { events, closing, runner } = runAndFinish(r);
  assert.deepEqual(only(events, "holding").map((e) => e.type), ["start"]);
  const start = only(events, "holding")[0];
  assert.deepEqual(closing, [{
    gesture: "holding", type: "end", start: start.start, end: r[39].time, at: r[41].time,
    size: null, provisional: true, closedAtEnd: true,
  }]);
  assert.equal(runner.active("holding"), null);
});

test("silence still open at the end is closed at the last frame, with closedAtEnd", () => {
  const r = readingsFrom([...Array(10).fill({ pitch: 120 }), ...Array(30).fill({})]);
  const { events, closing, runner } = runAndFinish(r);
  const [start] = only(events, "silent", "start");
  assert.equal(start.start, r[10].time);
  assert.deepEqual(closing.map((e) => [e.gesture, e.type, e.start, e.end, e.closedAtEnd]), [["silent", "end", r[10].time, r[39].time, true]]);
  assert.equal(runner.active("silent"), null);
});

test("only spans still open are closed; spans that already ended are not closed again", () => {
  // A 10-frame gap is within holding's gap allowance, so the hold is still open at the end.
  const r = readingsFrom([...Array(40).fill({ pitch: 120 }), ...Array(10).fill({})]);
  const { closing } = runAndFinish(r);
  assert.deepEqual(closing.map((e) => e.gesture), ["holding"]);
  // Here the hold ends in a 15-frame gap and the last 3 frames are too short to hold or be silent.
  const quiet = readingsFrom([...Array(30).fill({ pitch: 120 }), ...Array(15).fill({}), ...Array(3).fill({ pitch: 200 })]);
  const { events, closing: none } = runAndFinish(quiet);
  assert.ok(only(events, "holding", "end").length === 1);
  assert.deepEqual(none, []);
});

test("events from push() always have closedAtEnd false", () => {
  const r = readingsFrom([...Array(40).fill({ pitch: 120 }), ...Array(30).fill({}), ...Array(40).fill({ pitch: 150 })]);
  const { events } = runAndFinish(r);
  assert.ok(events.length > 0);
  assert.ok(events.every((e) => e.closedAtEnd === false));
});

test("finish twice returns nothing the second time; push after finish throws; finish with no readings is empty", () => {
  const { runner } = runAndFinish(readingsFrom(Array(40).fill({ pitch: 120 })));
  assert.deepEqual(runner.finish(), []);
  assert.throws(() => runner.push(readingsFrom([{}], 40)[0]), RangeError);
  assert.deepEqual(createGestureRunner({ baseline: LEARNING }).finish(), []);
});

test("property: after finish every start has exactly one end, inside the run, and spans never overlap", () => {
  const frame = fc.oneof(
    fc.record({ kind: fc.constant("pitch"), st: fc.double({ min: -6, max: 6, noNaN: true }) }),
    fc.record({ kind: fc.constant("held") }),
    fc.record({ kind: fc.constant("quiet") }),
  );
  fc.assert(fc.property(fc.array(fc.tuple(frame, fc.integer({ min: 1, max: 40 })), { minLength: 1, maxLength: 30 }), (runs) => {
    const specs = [];
    let last = 150;
    for (const [f, n] of runs) {
      for (let k = 0; k < n; k++) {
        if (f.kind === "pitch") specs.push({ pitch: (last = shift(150, f.st)) });
        else if (f.kind === "held") specs.push({ pitch: last, held: true, voiced: true });
        else specs.push({});
      }
    }
    const r = readingsFrom(specs);
    const { events, closing } = runAndFinish(r);
    const all = [...events, ...closing];
    const first = r[0].time;
    const lastTime = r.at(-1).time;
    for (const name of ["holding", "silent"]) {
      const starts = only(all, name, "start");
      const ends = only(all, name, "end");
      assert.equal(starts.length, ends.length, name);
      starts.forEach((s, i) => {
        const e = ends[i];
        assert.equal(e.start, s.start);
        assert.ok(e.end >= s.start && e.end <= lastTime && s.start >= first);
        if (i > 0) assert.ok(s.start > ends[i - 1].end, `${name} spans overlap`);
      });
    }
    assert.ok(closing.every((e) => e.closedAtEnd && e.type === "end" && e.at === lastTime));
  }), { numRuns: 300 });
});
