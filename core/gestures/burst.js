// Burst: a sudden, voiced jump in level. Pure: no DOM, no audio APIs.
//
// A frame is a jump when all of these hold:
//   - level >= threshold:
//       baseline ready:    baseline levelHighDb + aboveNormalDb
//       baseline learning: noise floor + learningAboveFloorDb. No burst while the floor is
//                          unknown or below quietestDb (for example -Infinity after digital silence).
//   - level - (quietest of the previous lookbackMs, but never below quietestDb) >= riseDb.
//     NaN and -Infinity levels never jump; -Infinity counts as quietestDb, so the rise stays finite.
//   - at least refractoryMs since the last jump.
// It fires if a voiced frame lies within voiceWindowMs of the jump, before or after it.
// If the voice comes after, it fires on that frame; if none comes in time, the jump is
// dropped (it still starts the refractory time, so one knock can't fire twice).
import { msToFrames, requirePositive } from "./gesture.js";

/** @type {import("./gesture.js").GestureDefinition} */
export const burst = {
  name: "burst",
  create(settings, hopMs) {
    const s = settings.burst;
    requirePositive("burst", s, ["riseDb", "lookbackMs", "voiceWindowMs", "refractoryMs"]);
    for (const key of ["learningAboveFloorDb", "aboveNormalDb", "quietestDb"]) {
      if (!Number.isFinite(s[key])) throw new TypeError(`burst: ${key} must be a number`);
    }
    const lookbackFrames = msToFrames(s.lookbackMs, hopMs);
    const voiceFrames = msToFrames(s.voiceWindowMs, hopMs);
    const refractoryFrames = msToFrames(s.refractoryMs, hopMs);
    /** Levels of the previous lookbackFrames frames, NaN dropped. @type {number[]} */
    const recent = [];
    let lastVoiced = -Infinity;
    let lastJump = -Infinity;
    /** @type {{ index: number, time: number, rise: number } | null} */
    let pending = null;
    return {
      step(r, baseline) {
        /** @type {import("./gesture.js").Detection[]} */
        const out = [];
        if (r.voiced) lastVoiced = r.index;
        if (pending) {
          if (r.voiced) {
            out.push({ type: "instant", start: pending.time, size: pending.rise });
            pending = null;
          } else if (r.index - pending.index >= voiceFrames) pending = null;
        }
        const floor = r.noiseFloorDb;
        const threshold = baseline.ready && baseline.levelHighDb !== null ? baseline.levelHighDb + s.aboveNormalDb
          : floor !== null && Number.isFinite(floor) && floor >= s.quietestDb ? floor + s.learningAboveFloorDb : null;
        if (threshold !== null && Number.isFinite(r.levelDb) && recent.length > 0 &&
            r.index - lastJump >= refractoryFrames && r.levelDb >= threshold) {
          const rise = r.levelDb - Math.max(s.quietestDb, Math.min(...recent));
          if (rise >= s.riseDb) {
            lastJump = r.index;
            if (r.index - lastVoiced <= voiceFrames) out.push({ type: "instant", start: r.time, size: rise });
            else pending = { index: r.index, time: r.time, rise };
          }
        }
        if (!Number.isNaN(r.levelDb)) recent.push(r.levelDb);
        while (recent.length > lookbackFrames) recent.shift();
        return out;
      },
    };
  },
};
