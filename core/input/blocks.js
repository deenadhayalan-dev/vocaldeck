// Splitting a mono buffer into blocks: the same shape the mic source emits.

/**
 * A run of mono samples handed from Input to Layer 1.
 * @typedef {object} AudioBlock
 * @property {Float32Array} samples Mono samples.
 * @property {number} sampleRate Hz.
 * @property {number} startSample Index of the first sample, counted from the start of the run.
 */

/**
 * Cut mono samples into blocks of `blockSize` (the last block may be shorter).
 * Blocks are `subarray` views of `samples`, not copies.
 *
 * Arguments are checked right away, before the first block is requested.
 *
 * @param {Float32Array} samples
 * @param {number} blockSize Samples per block, a whole number of at least 1.
 * @param {number} sampleRate Hz, greater than 0.
 * @param {number} [startSample=0] `startSample` of the first block.
 * @returns {Generator<AudioBlock, void, undefined>}
 * @throws {TypeError} On invalid arguments.
 */
export function splitIntoBlocks(samples, blockSize, sampleRate, startSample = 0) {
  if (!(samples instanceof Float32Array)) {
    throw new TypeError("splitIntoBlocks: samples must be a Float32Array");
  }
  if (!Number.isInteger(blockSize) || blockSize < 1) {
    throw new TypeError("splitIntoBlocks: blockSize must be a whole number of at least 1");
  }
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new TypeError("splitIntoBlocks: sampleRate must be a positive number");
  }
  if (!Number.isInteger(startSample) || startSample < 0) {
    throw new TypeError("splitIntoBlocks: startSample must be a whole number of at least 0");
  }
  return generateBlocks(samples, blockSize, sampleRate, startSample);
}

/**
 * @param {Float32Array} samples
 * @param {number} blockSize
 * @param {number} sampleRate
 * @param {number} startSample
 * @returns {Generator<AudioBlock, void, undefined>}
 */
function* generateBlocks(samples, blockSize, sampleRate, startSample) {
  for (let i = 0; i < samples.length; i += blockSize) {
    yield {
      samples: samples.subarray(i, Math.min(i + blockSize, samples.length)),
      sampleRate,
      startSample: startSample + i,
    };
  }
}
