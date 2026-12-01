// Layer 2 entry point: Layer 1 readings in, gesture events out.
// Pure: no DOM, no audio APIs. Reads Layer 1 readings and the baseline (1b) only.
//
// The caller feeds the baseline and the runner with the same readings. Live warm-up:
// baseline.add(r) then runner.push(r) for each reading. A clip measured against
// itself: learnFromClip(readings) first, then push the same readings.
import { config } from "../config.js";
import { gestures as registry } from "./registry.js";

/** @typedef {import("../signal/analyser.js").Reading} Reading */
/** @typedef {import("../baseline/baseline.js").BaselineValues} BaselineValues */

/**
 * @typedef {object} GestureEvent
 * @property {string} gesture
 * @property {"instant" | "start" | "end"} type rising, falling and burst are "instant";
 *   holding and silent send "start" and "end".
 * @property {number} start Audio seconds (frame centre) where the gesture began.
 * @property {number | null} end Audio seconds of the last frame, for "end" events; otherwise null.
 * @property {number} at Audio seconds (frame centre) of the reading it was decided on.
 *   That frame's audio ends half a frame (about 21.5 ms) later.
 * @property {number | null} size Semitones (rising positive, falling negative) or dB rise (burst).
 * @property {boolean} provisional The baseline was not ready when it was decided.
 * @property {boolean} closedAtEnd True only for an "end" made by finish(): the audio ended while the
 *   span was still open, so "end" is the last frame, not where the gesture really ended.
 */

/**
 * @param {object} options
 * @param {{ readonly current: BaselineValues }} options.baseline Read on every reading.
 * @param {import("../config.js").GestureSettings} [options.settings=config.gestures]
 * @param {number} [options.hopMs=config.signal.hopMs]
 * @param {readonly import("./gesture.js").GestureDefinition[]} [options.gestures] Defaults to registry.js.
 */
export function createGestureRunner({ baseline, settings = config.gestures, hopMs = config.signal.hopMs, gestures = registry }) {
  const names = new Set();
  const detectors = gestures.map((g) => {
    if (names.has(g.name)) throw new TypeError(`gesture runner: duplicate gesture ${g.name}`);
    names.add(g.name);
    return { name: g.name, detector: g.create(settings, hopMs) };
  });
  /** @type {number | null} */
  let lastIndex = null;
  /** @type {number | null} */
  let lastTime = null;
  let finished = false;
  return {
    /** Gesture names, in registry order. */
    names: detectors.map((d) => d.name),
    /**
     * Add one reading; readings must arrive in order with no frame missing.
     * @param {Reading} r
     * @returns {GestureEvent[]}
     */
    push(r) {
      if (finished) throw new RangeError("gesture runner: push after finish");
      if (lastIndex !== null && r.index !== lastIndex + 1) {
        throw new RangeError(`gesture runner: expected reading ${lastIndex + 1}, got ${r.index}`);
      }
      lastIndex = r.index;
      lastTime = r.time;
      const values = baseline.current;
      /** @type {GestureEvent[]} */
      const events = [];
      for (const { name, detector } of detectors) {
        for (const d of detector.step(r, values)) {
          events.push({
            gesture: name, type: d.type, start: d.start, end: d.end ?? null, at: r.time,
            size: d.size ?? null, provisional: !values.ready, closedAtEnd: false,
          });
        }
      }
      return events;
    },
    /**
     * The audio has ended: close every span still open (holding, silent), in registry order.
     * Their "end" events have closedAtEnd true, and "at" is the last reading's time.
     * After this, push() throws. Calling finish() again returns nothing.
     * @returns {GestureEvent[]}
     */
    finish() {
      if (finished) return [];
      finished = true;
      if (lastTime === null) return [];
      const values = baseline.current;
      /** @type {GestureEvent[]} */
      const events = [];
      for (const { name, detector } of detectors) {
        for (const d of detector.finish?.() ?? []) {
          events.push({
            gesture: name, type: d.type, start: d.start, end: d.end ?? null, at: lastTime,
            size: d.size ?? null, provisional: !values.ready, closedAtEnd: true,
          });
        }
      }
      return events;
    },
    /**
     * Whether a span gesture (holding, silent) is on now, and since when.
     * @param {string} name
     * @returns {{ since: number } | null}
     */
    active(name) {
      const d = detectors.find((x) => x.name === name);
      if (!d) throw new RangeError(`gesture runner: unknown gesture ${name}`);
      if (!("active" in d.detector)) throw new RangeError(`gesture runner: ${name} is not a span gesture`);
      return d.detector.active ?? null;
    },
  };
}
