// Frame level. Pure: no DOM, no audio APIs.

/**
 * RMS level of a run of samples in dBFS, where an RMS of 1 is 0 dBFS.
 * Digital silence gives -Infinity. Summed in double precision.
 * @param {ArrayLike<number>} samples At least one sample.
 * @returns {number}
 */
export function levelDb(samples) {
  const n = samples.length;
  if (!(n > 0)) throw new TypeError("levelDb needs at least one sample");
  let sumSquares = 0;
  for (let i = 0; i < n; i++) sumSquares += samples[i] * samples[i];
  const rms = Math.sqrt(sumSquares / n);
  return rms > 0 ? 20 * Math.log10(rms) : rms === 0 ? -Infinity : NaN;
}
