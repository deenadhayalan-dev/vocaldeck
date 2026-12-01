// User-facing messages for the baseline. Pure: no DOM, no audio.
import { config } from "../config.js";

/**
 * Same shape as the input layer's messages.
 * @typedef {object} Message
 * @property {string} code Stable code for tests and the debug panel.
 * @property {string} message Plain-English text for the user.
 */
/** @typedef {import("./baseline.js").Readiness} Readiness */

/**
 * Seconds for a message, rounded down to 0.1 s, so 1.48 s never reads as the 1.5 s needed.
 * @param {number} s
 */
const down = (s) => (Math.floor(s * 10 + 1e-9) / 10).toFixed(1);

/**
 * Why a calibration failed, and what to do. Never throws.
 * Short, quick words often give no pitch (see docs/known-limits.md), hence the advice.
 * @param {Readiness} readiness Of the failed calibration.
 * @param {import("../config.js").BaselineSettings} [settings=config.baseline]
 * @returns {Message}
 */
export function describeCalibrationFailure(readiness, settings = config.baseline) {
  return {
    code: "calibration-too-little-voice",
    message: `Heard ${down(readiness.voicedSeconds)} s of your voice in ${down(readiness.audioSeconds)} s; ` +
      `it needs ${settings.minVoicedSeconds} s. Read the sentence slowly, holding the vowels, ` +
      "or skip and it will learn your voice as you go.",
  };
}

/**
 * Why a clip couldn't be measured against itself. Never throws.
 * @param {Readiness} readiness Of the clip's failed baseline.
 * @param {import("../config.js").BaselineSettings} [settings=config.baseline]
 * @returns {Message}
 */
export function describeClipBaselineFailure(readiness, settings = config.baseline) {
  return {
    code: "clip-too-little-voice",
    message: `Unsure: not enough voice to compare with (${down(readiness.voicedSeconds)} s heard, ` +
      `needs ${settings.minVoicedSeconds} s).`,
  };
}
