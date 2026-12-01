// Layer 4 timeline assembly: spans paired from events, order and bounds checked.
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { buildTimeline, RELATIVE_TO_CLIP_NOTE } from "../../core/clip/timeline.js";

const BASE = { status: "ready", problem: null, pitchCentreHz: 120, pitchLowHz: 105, pitchHighHz: 140, voicedSeconds: 3 };
const frame = (time) => ({ time, voiced: true, held: false, pitchHz: 120, semitones: 0, levelDb: -22 });
const ev = (gesture, type, start, at, end = null, closedAtEnd = false) =>
  ({ gesture, type, start, end, at, size: null, provisional: false, closedAtEnd });

test("pairs starts and ends into spans sorted by start, and keeps every event", () => {
  const events = [
    ev("silent", "start", 0.02, 0.4),
    ev("silent", "end", 0.02, 1.1, 1.0),
    ev("rising", "instant", 1.2, 1.35),
    ev("holding", "start", 1.5, 2.0),
    ev("silent", "start", 3.0, 3.4),
    ev("holding", "end", 1.5, 3.4, 2.9),
    ev("silent", "end", 3.0, 4.0, 4.0, true),
  ];
  const t = buildTimeline({ duration: 4.01, frames: [frame(0.02), frame(4.0)], events, baseline: BASE });
  assert.equal(t.relativeTo, "clip");
  assert.equal(t.note, RELATIVE_TO_CLIP_NOTE);
  assert.equal(t.note, "relative to this clip only");
  assert.deepEqual(t.spans.map((s) => [s.gesture, s.start, s.end, s.closedAtEnd]), [
    ["silent", 0.02, 1.0, false], ["holding", 1.5, 2.9, false], ["silent", 3.0, 4.0, true],
  ]);
  assert.equal(t.events.length, events.length);
  assert.ok(Object.isFrozen(t) && Object.isFrozen(t.frames) && Object.isFrozen(t.spans) && Object.isFrozen(t.frames[0]));
});

test("rejects broken input: open spans, unmatched ends, events or frames out of order or outside the clip", () => {
  const ok = { duration: 2, frames: [frame(0.1)], baseline: BASE };
  const bad = [
    [ev("holding", "start", 0.5, 1)],
    [ev("holding", "end", 0.5, 1, 0.9)],
    [ev("holding", "start", 0.5, 1), ev("holding", "start", 0.6, 1.1)],
    [ev("holding", "start", 0.5, 1), ev("holding", "end", 0.7, 1.2, 1.1)],
    [ev("rising", "instant", 1, 1.2), ev("burst", "instant", 0.5, 0.6)],
  ];
  for (const events of bad) assert.throws(() => buildTimeline({ ...ok, events }), TypeError, JSON.stringify(events));
  assert.throws(() => buildTimeline({ ...ok, events: [], frames: [frame(0.2), frame(0.1)] }), TypeError);
  assert.throws(() => buildTimeline({ ...ok, events: [], frames: [frame(2.5)] }), TypeError);
  assert.throws(() => buildTimeline({ ...ok, events: [], duration: NaN }), TypeError);
});

test("an empty clip gives an empty timeline", () => {
  const t = buildTimeline({ duration: 0, frames: [], events: [], baseline: { ...BASE, status: "failed" } });
  assert.deepEqual([t.frames.length, t.events.length, t.spans.length], [0, 0, 0]);
});

test("property: spans stay inside the clip, in start order, and each gesture's spans never overlap", () => {
  fc.assert(fc.property(fc.array(fc.tuple(fc.constantFrom("holding", "silent"), fc.integer({ min: 1, max: 50 }), fc.integer({ min: 0, max: 50 })), { maxLength: 20 }), (raw) => {
    // Build valid non-overlapping spans per gesture on a 20 ms grid.
    const cursor = { holding: 0, silent: 0 };
    const spans = raw.map(([g, len, gap]) => {
      const start = cursor[g] + gap;
      cursor[g] = start + len + 1;
      return { g, start: start * 0.02, end: (start + len) * 0.02 };
    });
    const events = spans.flatMap((s) => [ev(s.g, "start", s.start, s.start), ev(s.g, "end", s.start, s.end, s.end)])
      .sort((a, b) => a.at - b.at || (a.type === "end" ? -1 : 1));
    const duration = Math.max(0.02, ...spans.map((s) => s.end));
    const t = buildTimeline({ duration, frames: [], events, baseline: BASE });
    for (let i = 0; i < t.spans.length; i++) {
      const s = t.spans[i];
      assert.ok(s.start >= 0 && s.end <= duration && s.end >= s.start);
      if (i > 0) assert.ok(s.start >= t.spans[i - 1].start);
    }
    for (const g of ["holding", "silent"]) {
      const mine = t.spans.filter((s) => s.gesture === g);
      for (let i = 1; i < mine.length; i++) assert.ok(mine[i].start > mine[i - 1].end);
    }
  }), { numRuns: 200 });
});
