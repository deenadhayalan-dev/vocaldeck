// Shared check for the vendored Pitchy: used by the Node test and test/index.html.
import { PitchDetector } from "../core/vendor/pitchy/index.js";

/** Sample rates the check runs at. */
export const SAMPLE_RATES = [44100, 48000];
/** Test tone frequency in Hz. */
export const TONE_HZ = 220;
/** Allowed error in Hz. */
export const TOLERANCE_HZ = 1;
/** Analysis window in samples (about 43–46 ms at these sample rates). */
export const WINDOW_SIZE = 2048;

/**
 * Generate a sine tone.
 * @param {number} frequency Hz
 * @param {number} sampleRate Hz
 * @param {number} length samples
 * @returns {Float32Array}
 */
export function makeSine(frequency, sampleRate, length) {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = 0.5 * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  }
  return out;
}

/**
 * Run Pitchy on a 220 Hz sine at one sample rate.
 * @param {number} sampleRate Hz
 * @returns {{ sampleRate: number, pitch: number, clarity: number, error: number, pass: boolean }}
 */
export function checkTone(sampleRate) {
  const detector = PitchDetector.forFloat32Array(WINDOW_SIZE);
  const [pitch, clarity] = detector.findPitch(makeSine(TONE_HZ, sampleRate, WINDOW_SIZE), sampleRate);
  const error = Math.abs(pitch - TONE_HZ);
  return { sampleRate, pitch, clarity, error, pass: error <= TOLERANCE_HZ };
}
