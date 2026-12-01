// Lining up real-time playback with the blocks the capture worklet sees.
//
// Playback is scheduled to start on a block boundary. The worklet tags each
// block with the context frame of its first sample, and `trimToRange` keeps only
// the frames the file actually covers, so the run has no extra silence at
// either end.

/**
 * The first block boundary at or after `currentFrame + leadFrames`.
 * @param {number} currentFrame Whole number, at least 0.
 * @param {number} leadFrames Whole number, at least 0.
 * @param {number} [quantum=128] Block size, a whole number of at least 1.
 * @returns {number}
 * @throws {TypeError} On invalid arguments.
 */
export function alignedStartFrame(currentFrame, leadFrames, quantum = 128) {
  requireWhole(currentFrame, "currentFrame", 0);
  requireWhole(leadFrames, "leadFrames", 0);
  requireWhole(quantum, "quantum", 1);
  return Math.ceil((currentFrame + leadFrames) / quantum) * quantum;
}

/**
 * Keep the part of a block that falls inside [startFrame, endFrame).
 * @param {Float32Array} samples The block.
 * @param {number} blockFrame Context frame of the block's first sample.
 * @param {number} startFrame First frame of the file, inclusive.
 * @param {number} endFrame End of the file, exclusive.
 * @returns {{ samples: Float32Array, startSample: number } | null} A `subarray` view
 *   and its position counted from `startFrame`, or null if nothing overlaps.
 * @throws {TypeError} On invalid arguments.
 */
export function trimToRange(samples, blockFrame, startFrame, endFrame) {
  if (!(samples instanceof Float32Array)) throw new TypeError("trimToRange: samples must be a Float32Array");
  requireWhole(blockFrame, "blockFrame", 0);
  requireWhole(startFrame, "startFrame", 0);
  requireWhole(endFrame, "endFrame", startFrame);

  const from = Math.max(blockFrame, startFrame);
  const to = Math.min(blockFrame + samples.length, endFrame);
  if (from >= to) return null;
  return { samples: samples.subarray(from - blockFrame, to - blockFrame), startSample: from - startFrame };
}

/** @param {unknown} n @param {string} name @param {number} min */
function requireWhole(n, name, min) {
  if (!Number.isSafeInteger(n) || n < min) {
    throw new TypeError(`${name} must be a whole number of at least ${min}`);
  }
}
