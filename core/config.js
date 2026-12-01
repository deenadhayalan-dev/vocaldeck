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
 * @property {SignalSettings} signal Layer 1: framing, pitch and voicing.
 */
/**
 * Layer 1 settings. Times are in milliseconds and turned into samples per
 * sample rate, so 44.1 kHz and 48 kHz give the same frame times.
 *
 * A frame is "voiced" when all three checks pass:
 *   1. clarity >= minClarity,
 *   2. pitch inside minPitchHz..maxPitchHz,
 *   3. level >= noise floor + voiceMarginDb (skipped while the floor is unknown).
 * The voiced flag then needs voiceOnFrames passing frames in a row to switch on
 * and voiceOffFrames failing frames in a row to switch off.
 *
 * @typedef {object} SignalSettings
 * @property {number} frameMs Analysis window length.
 * @property {number} hopMs Time between the starts of two frames.
 * @property {number} minPitchHz Lowest pitch accepted (check 2).
 * @property {number} maxPitchHz Highest pitch accepted (check 2).
 * @property {number} minClarity Lowest clarity accepted, 0-1 (check 1).
 * @property {number} pitchyPeakThreshold Pitchy's own peak-picking setting
 *   (`clarityThreshold` in Pitchy, the "k" of the McLeod method). Not a voicing check.
 * @property {number} voiceMarginDb How far above the noise floor a frame must be (check 3).
 * @property {number} noiseFloorPercentile Percentile of non-voice frame levels used as the floor.
 * @property {number} noiseFloorFrames How many recent non-voice frames the floor is taken from.
 *   Counted in frames, not time, so a long held note never empties it.
 * @property {number} noiseFloorMinFrames Non-voice frames needed before the floor is used.
 * @property {number} voiceOnFrames Passing frames in a row before the voiced flag turns on.
 * @property {number} voiceOffFrames Failing frames in a row before the voiced flag turns off.
 * @property {number} octaveConfirmFrames Frames in a row an octave jump must last before
 *   it is accepted. Until then it is folded back to the previous octave. 1 turns this off.
 * @property {number} octaveToleranceSemitones How close to 12 semitones a jump must be
 *   to count as an octave jump.
 * @property {number} medianFrames Odd; the pitch is the median of this many recent
 *   voiced frames. 1 turns smoothing off.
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
  signal: {
    frameMs: 43,
    hopMs: 20,
    minPitchHz: 60,
    maxPitchHz: 500,
    // 0.8 rejected a tone with white noise 5 dB below it (0% voiced); 0.7 kept
    // 97-100% of it, and noise alone was never voiced at either. Synthetic only.
    minClarity: 0.7,
    pitchyPeakThreshold: 0.9,
    voiceMarginDb: 3,
    noiseFloorPercentile: 10,
    noiseFloorFrames: 150,
    noiseFloorMinFrames: 10,
    voiceOnFrames: 2,
    voiceOffFrames: 3,
    octaveConfirmFrames: 3,
    octaveToleranceSemitones: 1,
    medianFrames: 3,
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
