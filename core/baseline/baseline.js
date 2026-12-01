// Layer 1b: the speaker's normal voice, learned during this session only.
// Pure: no DOM, no audio APIs, nothing saved. Reads Layer 1 readings only.
//
// Learns from frames that are voiced and not held ("pitch points"). The values
// are worked out once, when the baseline freezes, from every point it was given,
// so the order the points arrived in never changes the result.
//
// Modes:
//   "warm-up"     live with no calibration: freezes after warmUpVoicedSeconds of voice.
//   "calibration" freezes after calibrationVoicedSeconds of voice. At calibrationMaxSeconds
//                 of audio, or when finish() is called, it freezes with what it has if that
//                 is at least minVoicedSeconds, and fails otherwise.
//   "clip"        a clip measured against itself: add every reading, then finish().
//                 Fails with less than minVoicedSeconds of voice.
//
// A baseline can start with voice another one already heard (startWith, from learned()):
// after a failed calibration, the warm-up that replaces it keeps that voice.
//
// Until it is ready (and after a failure) `current` holds the broad defaults
// from config, with `ready: false`.
import { config } from "../config.js";

/** @typedef {import("../signal/analyser.js").Reading} Reading */
/** @typedef {"warm-up" | "calibration" | "clip"} BaselineMode */

/**
 * What the layers above use. Pitches in Hz, levels in dBFS.
 * @typedef {object} BaselineValues
 * @property {boolean} ready False while learning or after a failure: the pitch values are the defaults.
 * @property {"default" | BaselineMode} source Where the values came from.
 * @property {number} pitchLowHz
 * @property {number} pitchCentreHz Median voiced pitch.
 * @property {number} pitchHighHz
 * @property {number | null} levelMedianDb Median voiced level, null until ready.
 * @property {number | null} levelHighDb levelHighPercentile of voiced levels, null until ready.
 */

/**
 * @typedef {object} Readiness
 * @property {"learning" | "ready" | "failed"} status
 * @property {number} progress 0-1: voice so far over the voice needed. 1 once ready.
 * @property {number} voicedSeconds Voice learned from so far.
 * @property {number} audioSeconds Audio seen so far, voiced or not.
 * @property {string | null} reason Why it failed, otherwise null.
 */

/**
 * Voiced frames a baseline has learned from (see learned() and the startWith option).
 * @typedef {object} LearnedVoice
 * @property {number[]} pitches Hz.
 * @property {number[]} levels dBFS, one per pitch.
 */

/**
 * Nearest-rank percentile of a sorted list.
 * @param {number[]} sorted At least one value, ascending.
 * @param {number} p 0-100.
 */
export function percentile(sorted, p) {
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
}

/** @param {number} a @param {number} b */
const ascending = (a, b) => a - b;

/** @param {BaselineSettings} s */
function check(s) {
  for (const key of ["calibrationVoicedSeconds", "calibrationMaxSeconds", "minVoicedSeconds", "warmUpVoicedSeconds"]) {
    if (!(s[key] > 0)) throw new TypeError(`baseline: ${key} must be greater than 0`);
  }
  if (!(s.minVoicedSeconds <= s.calibrationVoicedSeconds)) throw new TypeError("baseline: minVoicedSeconds must be <= calibrationVoicedSeconds");
  if (!(s.minVoicedSeconds <= s.warmUpVoicedSeconds)) throw new TypeError("baseline: minVoicedSeconds must be <= warmUpVoicedSeconds");
  for (const key of ["pitchLowPercentile", "pitchHighPercentile", "levelHighPercentile"]) {
    if (!(s[key] >= 0 && s[key] <= 100)) throw new TypeError(`baseline: ${key} must be between 0 and 100`);
  }
  const d = s.defaults;
  if (!(d && d.pitchLowHz > 0 && d.pitchLowHz <= d.pitchCentreHz && d.pitchCentreHz <= d.pitchHighHz)) {
    throw new TypeError("baseline: defaults need 0 < pitchLowHz <= pitchCentreHz <= pitchHighHz");
  }
}
/** @typedef {import("../config.js").BaselineSettings} BaselineSettings */

/**
 * @param {object} options
 * @param {BaselineMode} options.mode
 * @param {BaselineSettings} [options.settings=config.baseline]
 * @param {number} [options.hopMs=config.signal.hopMs] Time per reading.
 * @param {LearnedVoice} [options.startWith] Voice already heard, for example by a failed
 *   calibration (see learned()). It counts towards the voice needed; it adds no audio time.
 */
export function createBaseline({ mode, settings = config.baseline, hopMs = config.signal.hopMs, startWith }) {
  if (mode !== "warm-up" && mode !== "calibration" && mode !== "clip") throw new TypeError(`baseline: unknown mode ${mode}`);
  check(settings);
  if (!(hopMs > 0)) throw new TypeError("baseline: hopMs must be greater than 0");
  const hop = hopMs / 1000;
  const framesFor = (/** @type {number} */ seconds) => Math.max(1, Math.round(seconds / hop));
  const neededFrames = framesFor(mode === "warm-up" ? settings.warmUpVoicedSeconds
    : mode === "calibration" ? settings.calibrationVoicedSeconds : settings.minVoicedSeconds);
  const minFrames = framesFor(settings.minVoicedSeconds);
  const maxAudioFrames = framesFor(settings.calibrationMaxSeconds);

  if (startWith !== undefined) {
    const ok = startWith && Array.isArray(startWith.pitches) && Array.isArray(startWith.levels) &&
      startWith.pitches.length === startWith.levels.length &&
      startWith.pitches.every((p) => Number.isFinite(p) && p > 0) && startWith.levels.every(Number.isFinite);
    if (!ok) throw new TypeError("baseline: startWith needs equal-length lists of positive pitches and finite levels");
  }
  /** @type {number[]} */
  const pitches = startWith ? [...startWith.pitches] : [];
  /** @type {number[]} */
  const levels = startWith ? [...startWith.levels] : [];
  let audioFrames = 0;
  /** @type {Readiness["status"]} */
  let status = "learning";
  /** @type {string | null} */
  let reason = null;
  const d = settings.defaults;
  /** @type {BaselineValues} */
  let values = Object.freeze({
    ready: false, source: "default", pitchLowHz: d.pitchLowHz, pitchCentreHz: d.pitchCentreHz,
    pitchHighHz: d.pitchHighHz, levelMedianDb: null, levelHighDb: null,
  });

  const freeze = () => {
    if (pitches.length < minFrames) {
      status = "failed";
      reason = `not enough voice: ${(pitches.length * hop).toFixed(2)} s in ${(audioFrames * hop).toFixed(2)} s of audio ` +
        `(needs ${settings.minVoicedSeconds} s)`;
      return;
    }
    const p = [...pitches].sort(ascending);
    const l = [...levels].sort(ascending);
    values = Object.freeze({
      ready: true,
      source: mode,
      pitchLowHz: percentile(p, settings.pitchLowPercentile),
      pitchCentreHz: percentile(p, 50),
      pitchHighHz: percentile(p, settings.pitchHighPercentile),
      levelMedianDb: percentile(l, 50),
      levelHighDb: percentile(l, settings.levelHighPercentile),
    });
    status = "ready";
  };
  if (mode !== "clip" && pitches.length >= neededFrames) freeze();

  return {
    mode,
    /**
     * Add one reading. Ignored once the baseline is ready or has failed.
     * @param {Reading} r
     */
    add(r) {
      if (status !== "learning") return;
      audioFrames += 1;
      if (r.voiced && !r.held && r.pitch !== null && Number.isFinite(r.levelDb)) {
        pitches.push(r.pitch);
        levels.push(r.levelDb);
      }
      if (mode !== "clip" && pitches.length >= neededFrames) freeze();
      else if (mode === "calibration" && audioFrames >= maxAudioFrames) freeze();
    },
    /**
     * Copies of the voiced frames learned from so far (any status), so a new baseline can
     * start with them. Pitches in Hz, levels in dBFS, in the order they were heard.
     * @returns {LearnedVoice}
     */
    learned() {
      return { pitches: [...pitches], levels: [...levels] };
    },
    /** End of audio (calibration stopped early, or the end of a clip's first pass). */
    finish() {
      if (status === "learning") freeze();
    },
    /** @returns {BaselineValues} */
    get current() {
      return values;
    },
    /** @returns {Readiness} */
    get readiness() {
      return {
        status,
        progress: status === "ready" ? 1 : Math.min(1, pitches.length / neededFrames),
        voicedSeconds: pitches.length * hop,
        audioSeconds: audioFrames * hop,
        reason,
      };
    },
  };
}

/**
 * First pass of a clip measured against itself.
 * @param {Iterable<Reading>} readings The whole clip.
 * @param {{ settings?: BaselineSettings, hopMs?: number }} [options]
 */
export function learnFromClip(readings, options = {}) {
  const baseline = createBaseline({ ...options, mode: "clip" });
  for (const r of readings) baseline.add(r);
  baseline.finish();
  return baseline;
}
