// Layer 4: assemble a clip's timeline from its frames and gesture events.
// Reads Layer 1 and 2 data only; the baseline arrives as plain data from the engine.
// Pure: no DOM, no audio APIs.

/** @typedef {import("../gestures/runner.js").GestureEvent} GestureEvent */

/** Shown with every result measured against the clip itself (honesty.md). */
export const RELATIVE_TO_CLIP_NOTE = "relative to this clip only";

/**
 * @typedef {object} TimelineFrame
 * @property {number} time Frame centre, seconds from the start of the clip.
 * @property {boolean} voiced
 * @property {boolean} held Failed the checks but the voiced flag was held on (pitchHz is the last good one).
 * @property {number | null} pitchHz
 * @property {number | null} semitones From the clip's own centre; null when there is no pitch
 *   or the clip had too little voice to have a centre.
 * @property {number} levelDb
 */

/**
 * @typedef {object} Span
 * @property {string} gesture "holding" or "silent" (or any future span gesture).
 * @property {number} start Seconds.
 * @property {number} end Seconds, the span's last frame.
 * @property {boolean} closedAtEnd The clip ended while the span was still open.
 */

/**
 * @typedef {object} TimelineBaseline
 * @property {"ready" | "failed"} status
 * @property {{ code: string, message: string } | null} problem Why it failed, for the user.
 * @property {number | null} pitchCentreHz The clip's own centre, null if it failed.
 * @property {number | null} pitchLowHz
 * @property {number | null} pitchHighHz
 * @property {number} voicedSeconds
 */

/**
 * @typedef {object} Timeline
 * @property {number} duration Seconds.
 * @property {"clip"} relativeTo Always measured against the clip itself, for now.
 * @property {string} note RELATIVE_TO_CLIP_NOTE: show it with the results.
 * @property {TimelineBaseline} baseline
 * @property {readonly TimelineFrame[]} frames One per frame, in time order.
 * @property {readonly GestureEvent[]} events Every gesture event, in order; spans still open
 *   at the end are closed (closedAtEnd true).
 * @property {readonly Span[]} spans The holding and silent spans, paired from the events, by start time.
 */

/**
 * @param {object} input
 * @param {number} input.duration Seconds, at least 0.
 * @param {TimelineFrame[]} input.frames In time order, inside the clip.
 * @param {GestureEvent[]} input.events In order, every "start" followed by its "end".
 * @param {TimelineBaseline} input.baseline
 * @returns {Readonly<Timeline>}
 * @throws {TypeError} If the inputs break those rules (a bug upstream, not a user error).
 */
export function buildTimeline({ duration, frames, events, baseline }) {
  if (!(Number.isFinite(duration) && duration >= 0)) throw new TypeError("timeline: duration must be 0 or more");
  for (let i = 0; i < frames.length; i++) {
    const t = frames[i].time;
    if (!(t >= 0 && t <= duration) || (i > 0 && !(t > frames[i - 1].time))) {
      throw new TypeError(`timeline: frame ${i} is out of order or outside the clip`);
    }
  }
  /** @type {Map<string, GestureEvent>} */
  const open = new Map();
  /** @type {Span[]} */
  const spans = [];
  let prevAt = -Infinity;
  for (const e of events) {
    if (!(e.at >= prevAt)) throw new TypeError("timeline: events out of order");
    prevAt = e.at;
    if (e.type === "start") {
      if (open.has(e.gesture)) throw new TypeError(`timeline: ${e.gesture} started twice`);
      open.set(e.gesture, e);
    } else if (e.type === "end") {
      const s = open.get(e.gesture);
      if (!s || s.start !== e.start || e.end === null || !(e.end >= e.start)) {
        throw new TypeError(`timeline: ${e.gesture} end doesn't match a start`);
      }
      open.delete(e.gesture);
      spans.push(Object.freeze({ gesture: e.gesture, start: e.start, end: e.end, closedAtEnd: e.closedAtEnd }));
    }
  }
  if (open.size > 0) throw new TypeError(`timeline: still open at the end: ${[...open.keys()].join(", ")}`);
  spans.sort((a, b) => a.start - b.start || a.gesture.localeCompare(b.gesture));
  return Object.freeze({
    duration,
    relativeTo: /** @type {const} */ ("clip"),
    note: RELATIVE_TO_CLIP_NOTE,
    baseline: Object.freeze({ ...baseline }),
    frames: Object.freeze(frames.map((f) => Object.freeze({ ...f }))),
    events: Object.freeze(events.map((e) => Object.freeze({ ...e }))),
    spans: Object.freeze(spans),
  });
}
