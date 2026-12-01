// The public doorway: apps import only this file (and pieces from core/ui/).
// See docs/engine.md for how to use it.
//
// Built so far: analyseClip (a clip measured against itself) and the notes apps must show.
// Still to come: createLiveSession, recordClip and playClip.
//
// Live and clip use one pipeline: signal (Layer 1) -> baseline (1b) -> pitch compared with
// the baseline -> gestures (2). States (3) will be the next step after gestures.
import { config } from "./config.js";
import { splitIntoBlocks } from "./input/blocks.js";
import { createSignalAnalyser } from "./signal/analyser.js";
import { learnFromClip } from "./baseline/baseline.js";
import { createRelativePitch, semitonesFrom } from "./baseline/relative-pitch.js";
import { describeClipBaselineFailure } from "./baseline/messages.js";
import { createGestureRunner } from "./gestures/runner.js";
import { buildTimeline } from "./clip/timeline.js";

export { PRIVACY_NOTE } from "./input/messages.js";
export { RELATIVE_TO_CLIP_NOTE } from "./clip/timeline.js";

/** @typedef {import("./signal/analyser.js").Reading} Reading */
/** @typedef {import("./baseline/baseline.js").BaselineValues} BaselineValues */
/** @typedef {import("./baseline/relative-pitch.js").Steer} Steer */
/** @typedef {import("./gestures/runner.js").GestureEvent} GestureEvent */
/** @typedef {import("./clip/timeline.js").Timeline} Timeline */

/**
 * A recorded clip: mono samples, at most config.maxClipSeconds long.
 * @typedef {object} Clip
 * @property {Float32Array} samples
 * @property {number} sampleRate Hz.
 */

/**
 * One frame out of the pipeline (every config.signal.hopMs).
 * @typedef {object} Frame
 * @property {number} index
 * @property {number} time Seconds of audio since the run started (frame centre).
 * @property {boolean} voiced
 * @property {boolean} held
 * @property {number | null} pitchHz
 * @property {number} levelDb
 * @property {Steer | null} steer Pitch compared with the baseline; null when there is no voice
 *   (or a gap longer than config.steering.holdGapMs).
 * @property {boolean} provisional The baseline isn't ready: values use the broad defaults.
 * @property {boolean} baselineChanged True on the first frame measured against a different
 *   baseline than the frame before, for example when the broad defaults give way to the
 *   speaker's real centre. Steering moves at once on this frame.
 */

/** Which baseline a value is measured against: changes when any of these do. @param {BaselineValues} v */
const baselineKey = (v) => `${v.ready}|${v.pitchLowHz}|${v.pitchCentreHz}|${v.pitchHighHz}`;

/**
 * The shared pipeline after Layer 1, for one run. Not exported: apps use the functions below.
 * @param {{ readonly current: BaselineValues }} baseline Read afresh on every frame.
 */
function createPipeline(baseline) {
  const runner = createGestureRunner({ baseline });
  const relative = createRelativePitch();
  /** @type {string | null} */
  let lastKey = null;
  return {
    /**
     * @param {Reading} r
     * @returns {{ frame: Frame, events: GestureEvent[] }}
     */
    step(r) {
      const values = baseline.current;
      const key = baselineKey(values);
      const baselineChanged = lastKey !== null && key !== lastKey;
      lastKey = key;
      const events = runner.push(r);
      const frame = {
        index: r.index, time: r.time, voiced: r.voiced, held: r.held, pitchHz: r.pitch, levelDb: r.levelDb,
        steer: relative.step(r, values), provisional: !values.ready, baselineChanged,
      };
      return { frame, events };
    },
    /** The audio has ended: close open spans. @returns {GestureEvent[]} */
    finish: () => runner.finish(),
  };
}

/** Let the page breathe between chunks of work. */
const yieldToPage = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Analyse a clip measured against itself: two passes over the same audio.
 *   1. Layer 1 readings for the whole clip, and the clip's own baseline from them.
 *   2. Gestures, against that frozen baseline. Holding or silent still open at the end are
 *      closed (closedAtEnd true).
 * Runs as fast as possible, handing control back to the page after each
 * config.clipAnalysisChunkSeconds of audio. The result never depends on that.
 * With too little voice the baseline fails: semitones are null, gestures are provisional,
 * and timeline.baseline.problem says why ("unsure").
 * @param {Clip} clip
 * @returns {Promise<Timeline>}
 * @throws {TypeError} If the clip isn't mono Float32 samples with a positive sample rate.
 * @throws {RangeError} If it is longer than config.maxClipSeconds.
 */
export async function analyseClip(clip) {
  const { samples, sampleRate } = clip ?? {};
  if (!(samples instanceof Float32Array)) throw new TypeError("analyseClip: clip.samples must be a Float32Array");
  if (!(Number.isFinite(sampleRate) && sampleRate > 0)) throw new TypeError("analyseClip: clip.sampleRate must be a positive number");
  const duration = samples.length / sampleRate;
  const maxSamples = Math.round(config.maxClipSeconds * sampleRate);
  if (samples.length > maxSamples) throw new RangeError(`analyseClip: clip is longer than ${config.maxClipSeconds} s`);

  // Pass 1: readings and the clip's own baseline.
  const analyser = createSignalAnalyser(sampleRate);
  /** @type {Reading[]} */
  const readings = [];
  const chunkSamples = Math.max(1, Math.round(config.clipAnalysisChunkSeconds * sampleRate));
  let sinceYield = 0;
  for (const block of splitIntoBlocks(samples, config.fileBlockSize, sampleRate)) {
    readings.push(...analyser.push(block));
    sinceYield += block.samples.length;
    if (sinceYield >= chunkSamples) {
      sinceYield = 0;
      await yieldToPage();
    }
  }
  const baseline = learnFromClip(readings);
  const values = baseline.current;

  // Pass 2: the pipeline against the frozen baseline.
  const pipeline = createPipeline(baseline);
  /** @type {GestureEvent[]} */
  const events = [];
  const frames = [];
  const chunkFrames = Math.max(1, Math.round((config.clipAnalysisChunkSeconds * 1000) / config.signal.hopMs));
  for (let i = 0; i < readings.length; i++) {
    const r = readings[i];
    const out = pipeline.step(r);
    events.push(...out.events);
    frames.push({
      time: r.time, voiced: r.voiced, held: r.held, pitchHz: r.pitch, levelDb: r.levelDb,
      semitones: values.ready && r.pitch !== null ? semitonesFrom(r.pitch, values.pitchCentreHz) : null,
    });
    if ((i + 1) % chunkFrames === 0) await yieldToPage();
  }
  events.push(...pipeline.finish());

  const readiness = baseline.readiness;
  return buildTimeline({
    duration,
    frames,
    events,
    baseline: {
      status: values.ready ? "ready" : "failed",
      problem: values.ready ? null : describeClipBaselineFailure(readiness),
      pitchCentreHz: values.ready ? values.pitchCentreHz : null,
      pitchLowHz: values.ready ? values.pitchLowHz : null,
      pitchHighHz: values.ready ? values.pitchHighHz : null,
      voicedSeconds: readiness.voicedSeconds,
    },
  });
}
