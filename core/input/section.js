// Picking the part of a long file to analyse.

/**
 * @typedef {object} Section
 * @property {number} startSample First sample, inclusive.
 * @property {number} endSample End, exclusive.
 */

/**
 * Choose the part of a file to analyse.
 *
 * - A file no longer than `maxClipSeconds` gives the whole file.
 * - A NaN or negative start counts as 0.
 * - A start too close to the end slides back so the section is a full
 *   `maxClipSeconds` long and ends at the end of the file.
 *
 * @param {number} totalSamples Length of the file in samples (whole number, at least 0).
 * @param {number} sampleRate Hz, greater than 0.
 * @param {number} startSeconds Requested start, in seconds.
 * @param {number} maxClipSeconds Longest section, in seconds (from config).
 * @returns {Section}
 * @throws {TypeError} On invalid arguments other than `startSeconds`.
 */
export function selectSection(totalSamples, sampleRate, startSeconds, maxClipSeconds) {
  const maxSamples = checkArgs(totalSamples, sampleRate, maxClipSeconds);
  if (totalSamples <= maxSamples) return { startSample: 0, endSample: totalSamples };

  const latestStart = totalSamples - maxSamples;
  const requested = startSeconds > 0 ? Math.round(startSeconds * sampleRate) : 0; // NaN > 0 is false
  const startSample = Math.min(requested, latestStart);
  return { startSample, endSample: startSample + maxSamples };
}

/**
 * Range for a start-time slider, in seconds. Its maximum gives a section that
 * ends at the end of the file. `step` is "any" so the maximum is always reachable
 * on an `<input type="range">`.
 *
 * @param {number} totalSamples
 * @param {number} sampleRate
 * @param {number} maxClipSeconds
 * @returns {{ min: number, max: number, step: "any" }}
 */
export function sliderRange(totalSamples, sampleRate, maxClipSeconds) {
  const maxSamples = checkArgs(totalSamples, sampleRate, maxClipSeconds);
  const max = Math.max(0, totalSamples - maxSamples) / sampleRate;
  return { min: 0, max, step: "any" };
}

/**
 * @param {number} totalSamples
 * @param {number} sampleRate
 * @param {number} maxClipSeconds
 * @returns {number} The longest section in samples.
 */
function checkArgs(totalSamples, sampleRate, maxClipSeconds) {
  if (!Number.isInteger(totalSamples) || totalSamples < 0) {
    throw new TypeError("totalSamples must be a whole number of at least 0");
  }
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new TypeError("sampleRate must be a positive number");
  }
  if (!Number.isFinite(maxClipSeconds) || maxClipSeconds <= 0) {
    throw new TypeError("maxClipSeconds must be a positive number");
  }
  return Math.round(maxClipSeconds * sampleRate);
}
