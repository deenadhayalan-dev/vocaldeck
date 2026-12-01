// Voicing gate: decides per frame whether there is a voice, and which pitch to report.
// Pure: no DOM, no audio APIs.
//
// Per frame, in this order:
//   1-2. clarity and range: already applied by the pitch detector (pitch is null if they fail)
//   3.   level >= noise floor + voiceMarginDb (skipped while the floor is unknown)
//   -    voiced-flag hysteresis (voiceOnFrames / voiceOffFrames)
//   -    octave correction and median (createPitchTracker), only for passing frames
//
// While the flag is held on by the off hysteresis, a failing frame is "held":
// it reports the last good pitch, and its own pitch is never passed to the
// tracker or reported. When the flag turns off, the tracker is reset.
//
// The noise floor is fed only by frames that fail check 1 or 2 and leave the
// flag off. Frames that pass 1-2 but are too quiet (check 3) are not fed, and
// neither is anything while the flag is on, so a held note never becomes the floor.
import { createNoiseFloor } from "./noise-floor.js";
import { createPitchTracker } from "./pitch.js";

/**
 * @typedef {object} GateInput
 * @property {number | null} pitch Hz from the detector, null if check 1 or 2 failed.
 * @property {number} levelDb Frame level in dBFS.
 */

/**
 * @typedef {object} GateOutput
 * @property {boolean} voiced The voiced flag after hysteresis.
 * @property {boolean} held True when this frame failed the checks but the flag is
 *   held on; `pitch` is then the last good pitch.
 * @property {number | null} pitch Hz to report, null when not voiced.
 * @property {number | null} noiseFloorDb The floor this frame was checked against, null if unknown.
 */

/**
 * @param {import("./noise-floor.js").NoiseFloorSettings & import("./pitch.js").TrackerSettings & {
 *   voiceMarginDb: number, voiceOnFrames: number, voiceOffFrames: number }} settings
 */
export function createVoicingGate(settings) {
  const { voiceMarginDb, voiceOnFrames, voiceOffFrames } = settings;
  if (!Number.isFinite(voiceMarginDb)) throw new TypeError("voiceMarginDb must be a number");
  for (const [name, value] of [["voiceOnFrames", voiceOnFrames], ["voiceOffFrames", voiceOffFrames]]) {
    if (!Number.isInteger(value) || value < 1) throw new TypeError(`${name} must be a whole number of at least 1`);
  }
  const floor = createNoiseFloor(settings);
  const tracker = createPitchTracker(settings);
  let voiced = false;
  let passRun = 0;
  let failRun = 0;
  /** @type {number | null} */
  let lastGood = null;

  return {
    /**
     * @param {GateInput} frame
     * @returns {GateOutput}
     */
    step({ pitch, levelDb }) {
      const noiseFloorDb = floor.value;
      const periodic = pitch !== null;
      const loudEnough = noiseFloorDb === null || levelDb >= noiseFloorDb + voiceMarginDb;
      const passes = periodic && loudEnough;

      if (passes) {
        failRun = 0;
        passRun += 1;
        if (!voiced && passRun >= voiceOnFrames) voiced = true;
        if (voiced) {
          lastGood = tracker.step(/** @type {number} */ (pitch));
          return { voiced, held: false, pitch: lastGood, noiseFloorDb };
        }
        return { voiced, held: false, pitch: null, noiseFloorDb };
      }

      passRun = 0;
      if (voiced) {
        failRun += 1;
        if (failRun < voiceOffFrames) return { voiced, held: true, pitch: lastGood, noiseFloorDb };
        voiced = false;
        failRun = 0;
        lastGood = null;
        tracker.reset();
      }
      if (!periodic) floor.add(levelDb);
      return { voiced, held: false, pitch: null, noiseFloorDb };
    },
  };
}
