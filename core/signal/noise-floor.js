// Adaptive noise floor: a low percentile of the levels of recent non-voice frames.
// Pure: no DOM, no audio APIs.
//
// Only frames the caller decides are not voice are added (see voicing.js), so a
// long held note never becomes the floor. The history is counted in frames,
// not time, so it keeps its last value however long the note lasts.

/**
 * @typedef {object} NoiseFloorSettings
 * @property {number} noiseFloorPercentile 0-100.
 * @property {number} noiseFloorFrames How many recent levels are kept, at least 1.
 * @property {number} noiseFloorMinFrames Levels needed before `value` is known, 1..noiseFloorFrames.
 */

/** @param {number} a @param {number} b */
const ascending = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** @param {NoiseFloorSettings} settings */
export function createNoiseFloor({ noiseFloorPercentile, noiseFloorFrames, noiseFloorMinFrames }) {
  if (!(noiseFloorPercentile >= 0 && noiseFloorPercentile <= 100)) {
    throw new TypeError("noiseFloorPercentile must be between 0 and 100");
  }
  if (!Number.isInteger(noiseFloorFrames) || noiseFloorFrames < 1) {
    throw new TypeError("noiseFloorFrames must be a whole number of at least 1");
  }
  if (!Number.isInteger(noiseFloorMinFrames) || noiseFloorMinFrames < 1 || noiseFloorMinFrames > noiseFloorFrames) {
    throw new TypeError("noiseFloorMinFrames must be a whole number from 1 to noiseFloorFrames");
  }
  /** @type {number[]} */
  const levels = [];
  /** @type {number | null} */
  let cached = null;
  let dirty = false;

  return {
    /**
     * Add one non-voice frame's level in dBFS. NaN and +Infinity are ignored;
     * -Infinity (digital silence) is kept.
     * @param {number} db
     */
    add(db) {
      if (Number.isNaN(db) || db === Infinity) return;
      levels.push(db);
      if (levels.length > noiseFloorFrames) levels.shift();
      dirty = true;
    },
    /** Floor in dBFS (nearest-rank percentile), or null while too few levels are known. */
    get value() {
      if (levels.length < noiseFloorMinFrames) return null;
      if (dirty) {
        const sorted = [...levels].sort(ascending);
        const rank = Math.ceil((noiseFloorPercentile / 100) * sorted.length);
        cached = sorted[Math.max(0, rank - 1)];
        dirty = false;
      }
      return cached;
    },
    /** How many levels are held. */
    get count() {
      return levels.length;
    },
  };
}
