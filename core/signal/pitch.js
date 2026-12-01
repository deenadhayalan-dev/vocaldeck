// Pitch: a wrapper around the vendored Pitchy (McLeod Pitch Method), plus the
// octave correction and median smoothing applied to voiced frames.
// Pure: no DOM, no audio APIs.
import { PitchDetector } from "../vendor/pitchy/index.js";

/**
 * @typedef {object} PitchSettings
 * @property {number} minPitchHz
 * @property {number} maxPitchHz
 * @property {number} minClarity
 * @property {number} pitchyPeakThreshold
 */

/**
 * @typedef {object} RawPitch
 * @property {number | null} pitch Hz when the frame passes the clarity and range
 *   checks, otherwise null. A pitch that fails them is never returned.
 * @property {number} clarity 0-1. 0 when Pitchy finds nothing.
 */

/**
 * Create a detector for windows of exactly `windowSamples` samples.
 * Pitchy's volume threshold stays off: voicing never uses a fixed level.
 * @param {number} windowSamples
 * @param {PitchSettings} settings
 */
export function createPitchDetector(windowSamples, settings) {
  const { minPitchHz, maxPitchHz, minClarity, pitchyPeakThreshold } = settings;
  if (!(minPitchHz > 0 && maxPitchHz > minPitchHz)) throw new TypeError("need 0 < minPitchHz < maxPitchHz");
  if (!(minClarity >= 0 && minClarity <= 1)) throw new TypeError("minClarity must be between 0 and 1");
  const detector = PitchDetector.forFloat32Array(windowSamples);
  detector.clarityThreshold = pitchyPeakThreshold; // Pitchy checks the range (0, 1]
  return {
    /**
     * Checks 1 (clarity) and 2 (range) for one window.
     * @param {Float32Array} samples Exactly windowSamples long.
     * @param {number} sampleRate Hz.
     * @returns {RawPitch}
     */
    detect(samples, sampleRate) {
      if (samples.length !== windowSamples) throw new TypeError(`detect: need ${windowSamples} samples`);
      const [hz, rawClarity] = detector.findPitch(samples, sampleRate);
      const clarity = Number.isFinite(rawClarity) ? Math.min(1, Math.max(0, rawClarity)) : 0;
      const ok = Number.isFinite(hz) && hz >= minPitchHz && hz <= maxPitchHz && clarity >= minClarity;
      return { pitch: ok ? hz : null, clarity };
    },
  };
}

/**
 * @typedef {object} TrackerSettings
 * @property {number} octaveConfirmFrames Whole number, at least 1.
 * @property {number} octaveToleranceSemitones At least 0, below 6.
 * @property {number} medianFrames Odd whole number, at least 1.
 */

/** @param {number} hz */
const toSemitones = (hz) => 12 * Math.log2(hz);

/**
 * Median pitch of a short list of Hz values (the same as the median in
 * semitones, since the order is the same). With an even count (only at the
 * start of a note, before the buffer is full) it is the geometric mean of the
 * middle two, which is their mean in semitones. An odd count returns one of
 * the values unchanged, so a steady pitch comes out exactly as it went in.
 * @param {number[]} values At least one, all positive.
 */
function medianHz(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : Math.sqrt(sorted[mid - 1] * sorted[mid]);
}

/**
 * Octave correction and median smoothing for the voiced frames of one note.
 * Jumps are measured in semitones. Call `reset()` when the voiced flag turns off, so a new
 * note is never compared with the one before the pause.
 *
 * - The first frame after a reset is accepted as it is.
 * - A jump of 12 semitones (within the tolerance), up or down, is folded back
 *   to the previous octave until it has lasted `octaveConfirmFrames` frames in
 *   a row. Then it is accepted and the median buffer is refilled with the
 *   confirmed frames, so the old octave doesn't hold the median back.
 * - Any other change is accepted at once.
 *
 * @param {TrackerSettings} settings
 */
export function createPitchTracker(settings) {
  const { octaveConfirmFrames, octaveToleranceSemitones, medianFrames } = settings;
  if (!Number.isInteger(octaveConfirmFrames) || octaveConfirmFrames < 1) {
    throw new TypeError("octaveConfirmFrames must be a whole number of at least 1");
  }
  if (!(octaveToleranceSemitones >= 0 && octaveToleranceSemitones < 6)) {
    throw new TypeError("octaveToleranceSemitones must be at least 0 and below 6");
  }
  if (!Number.isInteger(medianFrames) || medianFrames < 1 || medianFrames % 2 === 0) {
    throw new TypeError("medianFrames must be an odd whole number of at least 1");
  }

  /** Last accepted pitch (after folding), Hz. @type {number | null} */
  let reference = null;
  /** An octave jump waiting to be confirmed (values in Hz). @type {{ direction: number, values: number[] } | null} */
  let pending = null;
  /** Recent accepted pitches, Hz. @type {number[]} */
  let recent = [];

  /** @param {number} hz */
  const accept = (hz) => {
    reference = hz;
    recent.push(hz);
    if (recent.length > medianFrames) recent.shift();
    return medianHz(recent);
  };

  return {
    /**
     * Add one voiced frame's pitch and get the smoothed pitch.
     * @param {number} hz Positive and finite.
     * @returns {number} Hz.
     */
    step(hz) {
      if (!(Number.isFinite(hz) && hz > 0)) throw new TypeError("step: hz must be a positive number");
      if (reference === null) return accept(hz);
      const jump = toSemitones(hz) - toSemitones(reference);
      const direction = Math.abs(jump - 12) <= octaveToleranceSemitones ? 1
        : Math.abs(jump + 12) <= octaveToleranceSemitones ? -1 : 0;
      if (direction === 0) {
        pending = null;
        return accept(hz);
      }
      if (pending?.direction !== direction) pending = { direction, values: [] };
      pending.values.push(hz);
      if (pending.values.length >= octaveConfirmFrames) {
        recent = pending.values.slice(-medianFrames);
        reference = hz;
        pending = null;
        return medianHz(recent);
      }
      // Folding by an exact factor of 2 is exact in floating point.
      return accept(direction === 1 ? hz / 2 : hz * 2);
    },
    /** Forget the current note. */
    reset() {
      reference = null;
      pending = null;
      recent = [];
    },
  };
}
