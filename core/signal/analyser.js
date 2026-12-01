// Layer 1 entry point: AudioBlocks in, one Reading per frame out.
// Pure: no DOM, no audio APIs, so mic and file input share it.
import { config } from "../config.js";
import { createFramer } from "./framer.js";
import { levelDb } from "./level.js";
import { createPitchDetector } from "./pitch.js";
import { createVoicingGate } from "./voicing.js";

/** @typedef {import("../input/blocks.js").AudioBlock} AudioBlock */

/**
 * @typedef {object} Reading
 * @property {number} index Frame number, 0 for the first frame of the run.
 * @property {number} time Centre of the frame in seconds of audio.
 * @property {number | null} pitch Hz, null when not voiced. Held frames show the last good pitch.
 * @property {number} clarity 0-1, this frame's own value.
 * @property {number} levelDb This frame's RMS level in dBFS (-Infinity for digital silence).
 * @property {number | null} noiseFloorDb The floor this frame was checked against, null if unknown.
 * @property {boolean} voiced
 * @property {boolean} held The frame failed the checks but the voiced flag is held on.
 */

/**
 * Create an analyser for one run at one sample rate.
 * @param {number} sampleRate Hz.
 * @param {import("../config.js").SignalSettings} [settings=config.signal]
 */
export function createSignalAnalyser(sampleRate, settings = config.signal) {
  const framer = createFramer(sampleRate, settings);
  const detector = createPitchDetector(framer.windowSamples, settings);
  const gate = createVoicingGate(settings);

  return {
    sampleRate,
    windowSamples: framer.windowSamples,
    hopSamples: framer.hopSamples,
    /**
     * Add one block. Returns a reading for every frame it completes (often none).
     * @param {AudioBlock} block Must have this analyser's sample rate.
     * @returns {Reading[]}
     */
    push(block) {
      if (block.sampleRate !== sampleRate) {
        throw new TypeError(`analyser.push: block is ${block.sampleRate} Hz, analyser is ${sampleRate} Hz`);
      }
      return framer.push(block.samples).map((frame) => {
        const level = levelDb(frame.samples);
        const { pitch: detected, clarity } = detector.detect(frame.samples, sampleRate);
        const out = gate.step({ pitch: detected, levelDb: level });
        return {
          index: frame.index,
          time: frame.time,
          pitch: out.pitch,
          clarity,
          levelDb: level,
          noiseFloorDb: out.noiseFloorDb,
          voiced: out.voiced,
          held: out.held,
        };
      });
    },
  };
}
