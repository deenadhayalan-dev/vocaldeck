// Holding: a steady pitch. Pure: no DOM, no audio APIs.
//
// Works on pitch points (voiced, not held), in semitones.
//   Forming (not yet holding):
//     - the points of the last holdMs are kept; the centre is their median,
//     - a point within toleranceSemitones of the centre is accepted,
//     - once the kept points span holdMs (first to last, gaps included), a straight
//       line is fitted through them. If it slopes by less than maxDriftSemitonesPerSecond,
//       holding starts; otherwise the oldest points drop out and it tries again on the
//       next point, so a steady slide never becomes a hold.
//   Holding:
//     - the centre is frozen at the median of the points that started it (the anchor),
//       so a hold can never drift more than toleranceSemitones from where it started.
//   Both:
//     - Off-pitch points are set aside. Up to breakMs of them in a row are ignored;
//       one more ends the hold and the set-aside points begin a new one.
//     - Frames with no pitch point (unvoiced or held) are a gap. A gap longer than
//       gapMs (rounded to whole frames) ends the hold. Gaps are counted in readings: a gap in
//       the audio shows up about 30 ms longer, because frame windows overlap its edges.
//   Sends "start" (time of the first point of the starting window), then "end" with
//   the last accepted point's time. A hold that ends in a gap is reported gapMs after
//   its last point.
import { isPitchPoint, msToFrames, requirePositive, semitones } from "./gesture.js";

/** @param {number[]} values */
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Least-squares slope of st against index.
 * @param {{ index: number, st: number }[]} points At least two, with different indexes.
 */
function slopePerFrame(points) {
  const n = points.length;
  let mx = 0;
  let my = 0;
  for (const p of points) {
    mx += p.index;
    my += p.st;
  }
  mx /= n;
  my /= n;
  let sxy = 0;
  let sxx = 0;
  for (const p of points) {
    sxy += (p.index - mx) * (p.st - my);
    sxx += (p.index - mx) ** 2;
  }
  return sxy / sxx;
}

/** @type {import("./gesture.js").GestureDefinition} */
export const holding = {
  name: "holding",
  create(settings, hopMs) {
    const s = settings.holding;
    requirePositive("holding", s, ["holdMs", "toleranceSemitones", "maxDriftSemitonesPerSecond", "gapMs", "breakMs"]);
    const holdFrames = msToFrames(s.holdMs, hopMs);
    const gapFrames = msToFrames(s.gapMs, hopMs);
    const breakFrames = msToFrames(s.breakMs, hopMs);
    const maxDriftPerFrame = (s.maxDriftSemitonesPerSecond * hopMs) / 1000;
    /** @typedef {{ index: number, time: number, st: number }} Point */
    /** Points of the current hold or candidate; while forming, only the last holdMs. @type {Point[]} */
    let points = [];
    /** @type {Point[]} */
    let offPitch = [];
    /** Frozen centre while holding. @type {number | null} */
    let anchor = null;
    /** @type {{ since: number } | null} */
    let active = null;

    /** @param {import("./gesture.js").Detection[]} out */
    const end = (out) => {
      if (active) out.push({ type: "end", start: active.since, end: points[points.length - 1].time });
      points = [];
      offPitch = [];
      anchor = null;
      active = null;
    };
    /** @param {Point} p */
    const accept = (p) => {
      points.push(p);
      if (!active) while (points[0].index <= p.index - holdFrames) points.shift();
    };
    const centre = () => anchor ?? median(points.map((q) => q.st));

    return {
      get active() {
        return active;
      },
      finish() {
        /** @type {import("./gesture.js").Detection[]} */
        const out = [];
        end(out);
        return out;
      },
      step(r) {
        /** @type {import("./gesture.js").Detection[]} */
        const out = [];
        if (points.length > 0 && r.index - points[points.length - 1].index - 1 > gapFrames) end(out);
        if (!isPitchPoint(r)) return out;
        const p = { index: r.index, time: r.time, st: semitones(/** @type {number} */ (r.pitch)) };
        if (points.length === 0 || Math.abs(p.st - centre()) <= s.toleranceSemitones) {
          accept(p);
          offPitch = [];
        } else {
          offPitch.push(p);
          if (offPitch.length <= breakFrames) return out;
          const restart = offPitch;
          end(out);
          for (const q of restart) accept(q);
        }
        if (!active && points.length >= 2 && points[points.length - 1].index - points[0].index + 1 >= holdFrames &&
            Math.abs(slopePerFrame(points)) < maxDriftPerFrame) {
          anchor = median(points.map((q) => q.st));
          active = { since: points[0].time };
          out.push({ type: "start", start: points[0].time });
        }
        return out;
      },
    };
  },
};
