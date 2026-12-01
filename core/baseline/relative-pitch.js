// Pitch compared with the speaker's normal pitch (the baseline), for steering.
// Layer 1b: reads Layer 1 readings and the baseline's values. Pure: no DOM, no audio APIs.
//
// Per reading:
//   - A pitch point (voiced, not held) gives a new value: semitones above (+) or below (-)
//     the baseline centre, and a position from -1 to +1:
//       baseline ready:    -1 / +1 at rangeSemitones below / above the centre,
//       baseline learning: -1 / +1 at the broad defaults' low / high pitch, so the edges are
//                          wide and uneven around the default centre.
//   - Any other frame (unvoiced, or held by Layer 1) is a gap. The last pitch is kept and
//     its value worked out again against the current baseline, marked held, while the gap
//     is at most holdGapMs. After that there is no value (null) until the next pitch point.
// When the baseline goes from the defaults to the speaker's real centre, every value moves
// at once. `ready` says which baseline a value was measured against.
import { config } from "../config.js";

/** @typedef {import("../signal/analyser.js").Reading} Reading */
/** @typedef {import("./baseline.js").BaselineValues} BaselineValues */

/**
 * @typedef {object} Steer
 * @property {number} semitones Above (+) or below (-) the baseline centre.
 * @property {number} position -1 to +1, clamped.
 * @property {boolean} held True when this is the last pitch kept through a gap.
 * @property {boolean} ready The baseline was ready (the speaker's own centre), not the defaults.
 */

/**
 * Semitones from `centreHz` to `hz`.
 * @param {number} hz
 * @param {number} centreHz
 */
export const semitonesFrom = (hz, centreHz) => 12 * Math.log2(hz / centreHz);

/** @param {number} x */
const clamp = (x) => Math.max(-1, Math.min(1, x));

/**
 * @param {object} [options]
 * @param {import("../config.js").SteeringSettings} [options.settings=config.steering]
 * @param {number} [options.hopMs=config.signal.hopMs]
 */
export function createRelativePitch({ settings = config.steering, hopMs = config.signal.hopMs } = {}) {
  const { rangeSemitones, holdGapMs } = settings;
  if (!(rangeSemitones > 0)) throw new TypeError("steering: rangeSemitones must be greater than 0");
  if (!(holdGapMs >= 0)) throw new TypeError("steering: holdGapMs must be 0 or more");
  if (!(hopMs > 0)) throw new TypeError("steering: hopMs must be greater than 0");
  /** @type {{ index: number, hz: number } | null} */
  let last = null;

  /**
   * @param {number} hz
   * @param {BaselineValues} b
   * @param {boolean} held
   * @returns {Steer}
   */
  const measure = (hz, b, held) => {
    const st = semitonesFrom(hz, b.pitchCentreHz);
    let position;
    if (b.ready) position = clamp(st / rangeSemitones);
    else {
      const edge = st >= 0 ? semitonesFrom(b.pitchHighHz, b.pitchCentreHz) : semitonesFrom(b.pitchCentreHz, b.pitchLowHz);
      position = edge > 0 ? clamp(st / edge) : Math.sign(st);
    }
    return { semitones: st, position, held, ready: b.ready };
  };

  return {
    /**
     * @param {Reading} r Readings in order, one run.
     * @param {BaselineValues} baseline The values to measure against, read afresh each frame.
     * @returns {Steer | null}
     */
    step(r, baseline) {
      if (r.voiced && !r.held && r.pitch !== null) {
        last = { index: r.index, hz: r.pitch };
        return measure(r.pitch, baseline, false);
      }
      if (last && (r.index - last.index) * hopMs <= holdGapMs) return measure(last.hz, baseline, true);
      last = null;
      return null;
    },
  };
}
