// Collects mono blocks up to a fixed number of samples (used by the recorder).

/**
 * @typedef {object} ClipBuffer
 * @property {(samples: Float32Array) => { full: boolean }} push Copy in as much of
 *   `samples` as fits. `full` is true once the buffer holds `maxSamples`.
 * @property {() => Float32Array} toSamples A copy of the samples collected so far.
 * @property {number} length Samples collected so far.
 * @property {number} maxSamples The limit.
 */

/**
 * @param {number} maxSamples Whole number, at least 1.
 * @returns {ClipBuffer}
 * @throws {TypeError} If `maxSamples` isn't a whole number of at least 1.
 */
export function createClipBuffer(maxSamples) {
  if (!Number.isInteger(maxSamples) || maxSamples < 1) {
    throw new TypeError("createClipBuffer: maxSamples must be a whole number of at least 1");
  }
  const store = new Float32Array(maxSamples);
  let length = 0;

  return {
    push(samples) {
      if (!(samples instanceof Float32Array)) {
        throw new TypeError("ClipBuffer.push: samples must be a Float32Array");
      }
      const take = Math.min(samples.length, maxSamples - length);
      store.set(samples.subarray(0, take), length);
      length += take;
      return { full: length === maxSamples };
    },
    toSamples() {
      return store.slice(0, length);
    },
    get length() {
      return length;
    },
    maxSamples,
  };
}
