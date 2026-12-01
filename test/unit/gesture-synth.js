// Helpers for the baseline and gesture tests: run audio or scripted readings through the runner.
import { createBaseline, learnFromClip } from "../../core/baseline/baseline.js";
import { createGestureRunner } from "../../core/gestures/runner.js";
import { analyse } from "./synth.js";

/** @typedef {import("../../core/signal/analyser.js").Reading} Reading */
/** @typedef {import("../../core/gestures/runner.js").GestureEvent} GestureEvent */

/** A baseline that is never ready (the broad defaults). */
export const LEARNING = { current: createBaseline({ mode: "warm-up" }).current };

/**
 * Run readings through a runner.
 * @param {Reading[]} readings
 * @param {{ baseline?: { current: import("../../core/baseline/baseline.js").BaselineValues }, settings?: any }} [opts]
 */
export function runReadings(readings, { baseline = LEARNING, settings } = {}) {
  const runner = createGestureRunner({ baseline, settings });
  /** @type {GestureEvent[]} */
  const events = [];
  /** @type {Record<string, ({ since: number } | null)[]>} */
  const active = { holding: [], silent: [] };
  for (const r of readings) {
    events.push(...runner.push(r));
    active.holding.push(runner.active("holding"));
    active.silent.push(runner.active("silent"));
  }
  return { events, active, runner };
}

/**
 * Audio to readings to events.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @param {{ blockSize?: number, mode?: "learning" | "clip" | "warm-up", baseline?: any }} [opts]
 */
export function runAudio(samples, sampleRate, { blockSize = 128, mode = "learning", baseline } = {}) {
  const { readings } = analyse(samples, sampleRate, { blockSize });
  if (baseline) return { readings, ...runReadings(readings, { baseline }) };
  if (mode === "clip") return { readings, ...runReadings(readings, { baseline: learnFromClip(readings) }) };
  if (mode === "warm-up") {
    const live = createBaseline({ mode: "warm-up" });
    const runner = createGestureRunner({ baseline: live });
    const events = [];
    for (const r of readings) {
      live.add(r);
      events.push(...runner.push(r));
    }
    return { readings, events, runner, baseline: live };
  }
  return { readings, ...runReadings(readings) };
}

/** Events of one gesture. @param {GestureEvent[]} events @param {string} name @param {string} [type] */
export const only = (events, name, type) => events.filter((e) => e.gesture === name && (!type || e.type === type));

/**
 * A scripted reading. Pitch null means unvoiced unless `voiced` says otherwise.
 * @param {number} index
 * @param {Partial<Reading>} [fields]
 * @returns {Reading}
 */
export function reading(index, fields = {}) {
  const pitch = fields.pitch ?? null;
  return {
    index, time: index * 0.02 + 0.0215, pitch, clarity: pitch === null ? 0 : 0.95,
    levelDb: -22, noiseFloorDb: -31, voiced: pitch !== null, held: false, ...fields,
  };
}

/**
 * Scripted readings from a list of per-frame specs, numbered from `from`.
 * @param {Partial<Reading>[]} specs
 * @param {number} [from]
 */
export const readingsFrom = (specs, from = 0) => specs.map((f, i) => reading(from + i, f));

/** Hz a given number of semitones from `hz`. @param {number} hz @param {number} st */
export const shift = (hz, st) => hz * 2 ** (st / 12);
