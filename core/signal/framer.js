// Cutting a stream of blocks into overlapping frames on a fixed grid.
// Pure: no DOM, no audio APIs. Block size never changes the frames.

/**
 * @typedef {object} Frame
 * @property {number} index 0 for the first frame of the run.
 * @property {number} startSample First sample of the window, counted from the start of the run.
 * @property {number} time Centre of the window in seconds of audio: (startSample + windowSamples / 2) / sampleRate.
 * @property {Float32Array} samples A copy of the window's samples.
 */

/**
 * Window and hop in samples for one sample rate.
 * @param {number} sampleRate Hz, greater than 0.
 * @param {{ frameMs: number, hopMs: number }} settings
 * @returns {{ windowSamples: number, hopSamples: number }}
 * @throws {TypeError} If the rate or times are invalid, or the hop is longer than the window.
 */
export function frameSizes(sampleRate, { frameMs, hopMs }) {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new TypeError("frameSizes: sampleRate must be a positive number");
  }
  const windowSamples = Math.round((frameMs * sampleRate) / 1000);
  const hopSamples = Math.round((hopMs * sampleRate) / 1000);
  if (!Number.isFinite(windowSamples) || !Number.isFinite(hopSamples) || hopSamples < 1 || windowSamples < hopSamples) {
    throw new TypeError("frameSizes: need 1 <= hop <= window, in whole samples");
  }
  return { windowSamples, hopSamples };
}

/**
 * Create a framer for one run. Frame k covers samples
 * [k * hopSamples, k * hopSamples + windowSamples). It is returned by the push
 * that delivers its last sample.
 *
 * @param {number} sampleRate Hz.
 * @param {{ frameMs: number, hopMs: number }} settings
 */
export function createFramer(sampleRate, settings) {
  const { windowSamples, hopSamples } = frameSizes(sampleRate, settings);
  const buffer = new Float32Array(windowSamples);
  let filled = 0;
  let index = 0;

  return {
    windowSamples,
    hopSamples,
    sampleRate,
    /**
     * Add samples. Returns every frame they complete (often none).
     * @param {Float32Array} samples
     * @returns {Frame[]}
     */
    push(samples) {
      if (!(samples instanceof Float32Array)) throw new TypeError("framer.push: samples must be a Float32Array");
      /** @type {Frame[]} */
      const frames = [];
      let i = 0;
      while (i < samples.length) {
        const take = Math.min(windowSamples - filled, samples.length - i);
        buffer.set(samples.subarray(i, i + take), filled);
        filled += take;
        i += take;
        if (filled === windowSamples) {
          const startSample = index * hopSamples;
          frames.push({
            index,
            startSample,
            time: (startSample + windowSamples / 2) / sampleRate,
            samples: buffer.slice(),
          });
          index += 1;
          buffer.copyWithin(0, hopSamples);
          filled = windowSamples - hopSamples;
        }
      }
      return frames;
    },
  };
}
