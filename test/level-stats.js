// Level readouts for the test page's Input panel. Pure: no DOM, no audio APIs.
// Display only: nothing here changes or filters the samples it is given.

/**
 * @typedef {object} WindowStats
 * @property {number} startSample First sample of the window, counted from the start of the run.
 * @property {number} length Samples in the window.
 * @property {number} mean Mean sample value (the DC offset).
 * @property {number} rms RMS of the samples as they are.
 * @property {number} acRms RMS with the window's own mean subtracted.
 */

/**
 * Mean, RMS and RMS-without-mean of one run of samples. Two passes in double
 * precision, so a large DC offset doesn't swamp the small remainder.
 * @param {ArrayLike<number>} samples At least one sample.
 * @returns {{ mean: number, rms: number, acRms: number }}
 */
export function windowStats(samples) {
  const n = samples.length;
  if (!(n > 0)) throw new TypeError("windowStats needs at least one sample");
  let sum = 0;
  let sumSquares = 0;
  for (let i = 0; i < n; i++) {
    sum += samples[i];
    sumSquares += samples[i] * samples[i];
  }
  const mean = sum / n;
  let acSquares = 0;
  for (let i = 0; i < n; i++) {
    const d = samples[i] - mean;
    acSquares += d * d;
  }
  return { mean, rms: Math.sqrt(sumSquares / n), acRms: Math.sqrt(acSquares / n) };
}

/**
 * Level in dBFS, where an RMS of 1 is 0 dBFS. Zero gives -Infinity.
 * @param {number} rms At least 0.
 */
export function toDbfs(rms) {
  return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
}

/**
 * Cut a stream of blocks into back-to-back windows of a fixed number of samples
 * and keep the stats of the most recent ones. Windows don't depend on block
 * size: a block may finish one window and start the next.
 *
 * @param {number} sampleRate Hz.
 * @param {{ windowSeconds?: number, historySeconds?: number }} [opts]
 *   Defaults: 0.5 s windows, 5 s of history.
 */
export function createLevelWindows(sampleRate, { windowSeconds = 0.5, historySeconds = 5 } = {}) {
  if (!(sampleRate > 0)) throw new TypeError("sampleRate must be positive");
  const windowLength = Math.max(1, Math.round(windowSeconds * sampleRate));
  const keep = Math.max(1, Math.round(historySeconds / windowSeconds));
  const buffer = new Float64Array(windowLength);
  let filled = 0;
  let nextStart = 0;
  /** @type {WindowStats[]} */
  const history = [];

  return {
    windowLength,
    /**
     * Add a block. Returns the stats of every window it completed (often none).
     * @param {ArrayLike<number>} samples
     * @returns {WindowStats[]}
     */
    push(samples) {
      const done = [];
      for (let i = 0; i < samples.length; i++) {
        buffer[filled++] = samples[i];
        if (filled === windowLength) {
          const stats = { startSample: nextStart, length: windowLength, ...windowStats(buffer) };
          history.push(stats);
          if (history.length > keep) history.shift();
          done.push(stats);
          nextStart += windowLength;
          filled = 0;
        }
      }
      return done;
    },
    /** The most recent complete window, or null. */
    get latest() {
      return history.at(-1) ?? null;
    },
    /**
     * Quietest and loudest complete window in the history, by RMS, or null if
     * none is complete yet.
     * @returns {{ quietest: WindowStats, loudest: WindowStats, count: number } | null}
     */
    range() {
      if (history.length === 0) return null;
      let quietest = history[0];
      let loudest = history[0];
      for (const w of history) {
        if (w.rms < quietest.rms) quietest = w;
        if (w.rms > loudest.rms) loudest = w;
      }
      return { quietest, loudest, count: history.length };
    },
  };
}
