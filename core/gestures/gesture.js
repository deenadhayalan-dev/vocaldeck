// What every gesture file exports, and small helpers they share.
// Pure: no DOM, no audio APIs.
//
// To add a gesture:
//   1. Add core/gestures/<name>.js exporting a GestureDefinition (see below).
//   2. Add its settings block to config.gestures.
//   3. Add it to the list in core/gestures/registry.js.
// A detector sees one reading at a time, in order, plus the current baseline.
// It must use only reading.index / reading.time (audio time), never the clock,
// so live and file input give the same events for the same audio.

/** @typedef {import("../signal/analyser.js").Reading} Reading */
/** @typedef {import("../baseline/baseline.js").BaselineValues} BaselineValues */

/**
 * What a detector reports. The runner adds the gesture name, `at` and `provisional`.
 * @typedef {object} Detection
 * @property {"instant" | "start" | "end"} type
 * @property {number} start Audio seconds (frame centre) where the gesture began.
 * @property {number | null} [end] Audio seconds of its last frame (end events only).
 * @property {number | null} [size] Gesture-specific: semitones for glides, dB rise for bursts.
 */

/**
 * @typedef {object} Detector
 * @property {(reading: Reading, baseline: BaselineValues) => Detection[]} step
 * @property {{ since: number } | null} [active] Span gestures only: set while the gesture
 *   is on, with the audio time it began.
 * @property {() => Detection[]} [finish] Span gestures only: the audio has ended. Return an
 *   "end" for a span still open (ending at the last frame it covered) and forget it.
 */

/**
 * @typedef {object} GestureDefinition
 * @property {string} name
 * @property {(settings: import("../config.js").GestureSettings, hopMs: number) => Detector} create
 */

/**
 * Milliseconds to whole frames, at least 1.
 * @param {number} ms
 * @param {number} hopMs
 */
export function msToFrames(ms, hopMs) {
  if (!(ms > 0) || !(hopMs > 0)) throw new TypeError("msToFrames: times must be greater than 0");
  return Math.max(1, Math.round(ms / hopMs));
}

/** A frame the pitch-based gestures use: voiced, not held, with a pitch. @param {Reading} r */
export const isPitchPoint = (r) => r.voiced && !r.held && r.pitch !== null;

/** Hz to semitones (on an absolute scale; only differences matter). @param {number} hz */
export const semitones = (hz) => 12 * Math.log2(hz);

/**
 * Check that the named settings are numbers greater than 0.
 * @param {string} gesture
 * @param {Record<string, unknown>} block
 * @param {string[]} keys
 */
export function requirePositive(gesture, block, keys) {
  if (!block) throw new TypeError(`${gesture}: settings missing from config.gestures`);
  for (const key of keys) {
    if (!(typeof block[key] === "number" && block[key] > 0)) throw new TypeError(`${gesture}: ${key} must be greater than 0`);
  }
}
