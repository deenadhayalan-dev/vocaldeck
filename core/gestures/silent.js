// Silent: no voice. Pure: no DOM, no audio APIs.
//
//   - Starts once silentMs of frames have passed since the last voiced frame
//     (held frames count as voiced). It also starts at the beginning of a run
//     that opens with silence.
//   - Once on, only breakMs of voiced frames in a row end it. Shorter blips,
//     for example from room noise, are ignored.
// "start" gives the time of the first frame after the voice; "end" gives the
// time of the last frame before the voice that ended it.
import { msToFrames, requirePositive } from "./gesture.js";

/** @type {import("./gesture.js").GestureDefinition} */
export const silent = {
  name: "silent",
  create(settings, hopMs) {
    const s = settings.silent;
    requirePositive("silent", s, ["silentMs", "breakMs"]);
    const silentFrames = msToFrames(s.silentMs, hopMs);
    const breakFrames = msToFrames(s.breakMs, hopMs);
    let lastVoiced = -1;
    /** Time of the first frame after the last voiced one. @type {number | null} */
    let quietFrom = null;
    let run = 0;
    /** Time of the frame before the current voiced run. @type {number | null} */
    let beforeRun = null;
    /** @type {number | null} */
    let prevTime = null;
    /** @type {{ since: number } | null} */
    let active = null;
    return {
      get active() {
        return active;
      },
      finish() {
        if (!active || prevTime === null) return [];
        const out = [{ type: /** @type {const} */ ("end"), start: active.since, end: prevTime }];
        active = null;
        return out;
      },
      step(r) {
        /** @type {import("./gesture.js").Detection[]} */
        const out = [];
        if (r.voiced) {
          if (run === 0) beforeRun = prevTime;
          run += 1;
          lastVoiced = r.index;
          quietFrom = null;
          if (active && run >= breakFrames) {
            out.push({ type: "end", start: active.since, end: /** @type {number} */ (beforeRun) });
            active = null;
          }
        } else {
          run = 0;
          quietFrom ??= r.time;
          if (!active && r.index - lastVoiced >= silentFrames) {
            active = { since: quietFrom };
            out.push({ type: "start", start: quietFrom });
          }
        }
        prevTime = r.time;
        return out;
      },
    };
  },
};
