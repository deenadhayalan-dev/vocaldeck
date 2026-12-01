// Shared rule for rising and falling (each has its own file and its own detector).
// Pure: no DOM, no audio APIs.
//
// Points: pitch points (voiced, not held) in semitones. Held frames are skipped;
// an unvoiced frame clears the points, so a glide never spans a gap.
// On each point, over the points in the last windowMs:
//   - at least minVoicedMs worth of points,
//   - change = last - first, in this direction, of at least minSemitones,
//   - a straight line fits them with R² >= minFit (a steady glide, not jitter),
//   - no stepMs span holds more than maxStepShare of the change (not a sudden step
//     between two notes).
// It fires once, then re-arms when the change in its direction drops below
// half of minSemitones, or after an unvoiced frame.
import { isPitchPoint, msToFrames, requirePositive, semitones } from "./gesture.js";

/**
 * R² of a least-squares line through (x, y).
 * @param {number[]} x
 * @param {number[]} y
 */
export function lineFit(x, y) {
  const n = x.length;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += x[i];
    my += y[i];
  }
  mx /= n;
  my /= n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? (sxy * sxy) / (sxx * syy) : 0;
}

/**
 * @param {string} name
 * @param {1 | -1} direction 1 for rising, -1 for falling.
 * @returns {import("./gesture.js").GestureDefinition}
 */
export function glideGesture(name, direction) {
  return {
    name,
    create(settings, hopMs) {
      const s = settings.glide;
      requirePositive(name, s, ["windowMs", "minVoicedMs", "minSemitones", "minFit", "stepMs", "maxStepShare"]);
      if (s.minFit > 1 || s.maxStepShare > 1) throw new TypeError(`${name}: minFit and maxStepShare must be at most 1`);
      const windowFrames = msToFrames(s.windowMs, hopMs);
      const minPoints = msToFrames(s.minVoicedMs, hopMs);
      const stepFrames = msToFrames(s.stepMs, hopMs);
      /** @type {{ index: number, time: number, st: number }[]} */
      let points = [];
      let armed = true;
      return {
        step(r) {
          if (!r.voiced) {
            points = [];
            armed = true;
            return [];
          }
          if (!isPitchPoint(r)) return [];
          points.push({ index: r.index, time: r.time, st: semitones(/** @type {number} */ (r.pitch)) });
          while (points[0].index <= r.index - windowFrames) points.shift();
          if (points.length < minPoints) return [];
          const change = direction * (points[points.length - 1].st - points[0].st);
          if (change < s.minSemitones / 2) armed = true;
          if (!armed || change < s.minSemitones) return [];
          if (lineFit(points.map((p) => p.index), points.map((p) => p.st)) < s.minFit) return [];
          for (let i = 0, j = 0; i < points.length; i++) {
            while (points[j].index < points[i].index - stepFrames) j++;
            if (Math.abs(points[i].st - points[j].st) > s.maxStepShare * change) return [];
          }
          armed = false;
          return [{ type: "instant", start: points[0].time, size: direction * change }];
        },
      };
    },
  };
}
