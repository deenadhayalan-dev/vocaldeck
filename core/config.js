// Every VocalDeck setting lives here. Other files read these values and never
// hard-code their own copies.

/**
 * @typedef {object} MicConstraints
 * @property {{ echoCancellation: boolean, noiseSuppression: boolean, autoGainControl: boolean }} audio
 *   Processing we ask the browser to turn off. Plain `false`, not `{ exact: false }`,
 *   so devices that can't turn processing off still give us a mic.
 * @property {false} video
 */

/**
 * @typedef {object} Config
 * @property {number} maxClipSeconds Longest clip analysed, in seconds. Recording stops here;
 *   longer uploads get a start-time slider.
 * @property {number} maxFileBytes Largest file accepted, checked before the file is read.
 * @property {number} maxFileSeconds Longest file accepted, checked from metadata before
 *   decoding (when known) and again after decoding.
 * @property {number} fileBlockSize Samples per block when a file runs at full speed.
 *   128 matches today's AudioWorklet block size, so real-time and full-speed runs line up.
 * @property {number} metadataTimeoutMs How long to wait for a file's duration metadata
 *   before treating it as unknown.
 * @property {number} playbackLeadMs How far ahead real-time playback is scheduled, so the
 *   first block is never missed.
 * @property {number} workletStopTimeoutMs How long to wait for the capture worklet to
 *   confirm it has stopped before cleanup carries on without it.
 * @property {MicConstraints} micConstraints Passed to `getUserMedia`.
 */

/** @type {Readonly<Config>} */
export const config = deepFreeze({
  maxClipSeconds: 15,
  maxFileBytes: 50 * 1024 * 1024,
  maxFileSeconds: 300,
  fileBlockSize: 128,
  metadataTimeoutMs: 3000,
  playbackLeadMs: 100,
  workletStopTimeoutMs: 500,
  micConstraints: {
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    video: false,
  },
});

/**
 * Freeze an object and every object inside it.
 * @template T
 * @param {T} obj
 * @returns {T}
 */
function deepFreeze(obj) {
  for (const value of Object.values(obj)) {
    if (value && typeof value === "object") deepFreeze(value);
  }
  return Object.freeze(obj);
}
