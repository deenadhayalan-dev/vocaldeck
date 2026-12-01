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
 * @property {BaselineSettings} baseline Layer 1b: the speaker's normal voice.
 * @property {GestureSettings} gestures Layer 2: one block per gesture.
 * @property {SteeringSettings} steering Pitch compared with the speaker's normal pitch.
 * @property {number} clipAnalysisChunkSeconds analyseClip hands control back to the page
 *   after each this much audio, so the page stays responsive. Doesn't change any result.
 */
/**
 * Pitch compared with the baseline (core/baseline/relative-pitch.js).
 *
 * @typedef {object} SteeringSettings
 * @property {number} rangeSemitones Once the baseline is ready, position reaches -1 / +1 this
 *   many semitones below / above the speaker's centre. While learning, the edges are the
 *   broad defaults (baseline.defaults.pitchLowHz and pitchHighHz).
 * @property {number} holdGapMs Through frames with no pitch point, the last value is kept
 *   (marked held) while the gap is at most this long; after that there is no value.
 */
/**
 * Layer 1b settings. The baseline learns only from frames that are voiced and
 * not held. Times count voiced frames (one per hopMs), not wall-clock time.
 *
 * @typedef {object} BaselineSettings
 * @property {number} calibrationVoicedSeconds Calibration is ready after this much voice.
 * @property {number} calibrationMaxSeconds Calibration ends after this much audio, voiced or not.
 * @property {number} minVoicedSeconds Least voice a calibration or a clip needs. With less it fails.
 * @property {number} warmUpVoicedSeconds Live with no calibration: freeze after this much voice.
 * @property {number} pitchLowPercentile Percentile of voiced pitches reported as the low end, 0-100.
 * @property {number} pitchHighPercentile Percentile of voiced pitches reported as the high end, 0-100.
 * @property {number} levelHighPercentile Percentile of voiced levels taken as "normal speech at its
 *   loudest". Bursts are measured against it.
 * @property {{ pitchLowHz: number, pitchCentreHz: number, pitchHighHz: number }} defaults
 *   Broad pitch settings used until the baseline is ready.
 */
/**
 * Layer 2 settings. Every time is in milliseconds and rounded to whole frames
 * (signal.hopMs each). A frame with a "pitch point" is voiced and not held.
 *
 * @typedef {object} GestureSettings
 * @property {GlideSettings} glide Shared by rising and falling.
 * @property {BurstSettings} burst
 * @property {HoldingSettings} holding
 * @property {SilentSettings} silent
 */
/**
 * Rising / falling: the pitch points in the last windowMs, with no unvoiced frame between them.
 * @typedef {object} GlideSettings
 * @property {number} windowMs How far back the glide is measured.
 * @property {number} minVoicedMs Pitch points needed in the window, as time.
 * @property {number} minSemitones Change from the first to the last point in the window.
 * @property {number} minFit Lowest R² of a straight line through the points, 0-1.
 * @property {number} stepMs Span used by the step check.
 * @property {number} maxStepShare Largest share of the change allowed within any stepMs.
 *   Rejects a sudden step between two notes.
 */
/**
 * Burst: a sudden voiced jump in level.
 * @typedef {object} BurstSettings
 * @property {number} riseDb Least rise over the quietest frame in the last lookbackMs.
 * @property {number} lookbackMs
 * @property {number} learningAboveFloorDb While the baseline is learning: the level must be
 *   at least noise floor + this. No burst while the floor is unknown too.
 * @property {number} aboveNormalDb Once the baseline is ready: the level must be at least
 *   baseline levelHighDb + this.
 * @property {number} voiceWindowMs A voiced frame must lie within this much of the jump,
 *   before or after it.
 * @property {number} refractoryMs No new burst this soon after the last jump.
 * @property {number} quietestDb Levels below this (digital silence included) count as this level when
 *   measuring the rise. While learning, a noise floor below it is treated as unknown, so no burst.
 */
/**
 * Holding: a steady pitch.
 * @typedef {object} HoldingSettings
 * @property {number} holdMs Time from the first to the last point before holding starts.
 * @property {number} toleranceSemitones How far a point may be from the centre: the median of the recent
 *   points while forming, then the frozen median of the points that started the hold.
 * @property {number} maxDriftSemitonesPerSecond Holding starts only if a line through the last holdMs
 *   of points slopes by less than this. Keeps steady slides out.
 * @property {number} gapMs Longest run of frames without a pitch point that is bridged.
 * @property {number} breakMs Off-pitch points lasting this long or less are ignored.
 */
/**
 * Silent: no voice.
 * @typedef {object} SilentSettings
 * @property {number} silentMs Time with no voiced frame before silent starts.
 * @property {number} breakMs Voiced frames in a row needed to end silent. Shorter blips are ignored.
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
  baseline: {
    calibrationVoicedSeconds: 3,
    calibrationMaxSeconds: 15,
    minVoicedSeconds: 1.5,
    warmUpVoicedSeconds: 5,
    pitchLowPercentile: 10,
    pitchHighPercentile: 90,
    levelHighPercentile: 90,
    defaults: { pitchLowHz: 80, pitchCentreHz: 150, pitchHighHz: 300 },
  },
  gestures: {
    glide: { windowMs: 200, minVoicedMs: 120, minSemitones: 2, minFit: 0.75, stepMs: 40, maxStepShare: 0.5 },
    // Levels from one laptop mic: floor about -31 dBFS, normal speech -24 to -20, loud about -15.
    burst: { riseDb: 6, lookbackMs: 100, learningAboveFloorDb: 14, aboveNormalDb: 3, voiceWindowMs: 60, refractoryMs: 250, quietestDb: -70 },
    // gapMs 250: gaps of up to about 250 ms were seen on one held note (laptop mic, noisy room).
    // maxDrift 1.5: slides of 2 st/s or faster must never hold. In a simulation, the slope fitted to
    // 500 ms of random +/-0.7 st wobble stayed below 1.5 st/s 99% of the time (20 000 tries).
    holding: { holdMs: 500, toleranceSemitones: 1, maxDriftSemitonesPerSecond: 1.5, gapMs: 250, breakMs: 60 },
    silent: { silentMs: 400, breakMs: 100 },
  },
  steering: { rangeSemitones: 6, holdGapMs: 250 },
  clipAnalysisChunkSeconds: 1,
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
