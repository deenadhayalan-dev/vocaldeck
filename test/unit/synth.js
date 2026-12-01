// Generated test signals for the signal-layer tests. Deterministic: noise uses a seeded PRNG.
import { createSignalAnalyser } from "../../core/signal/analyser.js";
import { splitIntoBlocks } from "../../core/input/blocks.js";

/** RMS in dBFS to linear RMS. @param {number} db */
export const dbToRms = (db) => 10 ** (db / 20);

/**
 * Harmonic tone with the given RMS level. `harmonics` are relative amplitudes,
 * [1] for a pure sine.
 * @param {number} hz
 * @param {number} sampleRate
 * @param {number} seconds
 * @param {number} db RMS level in dBFS.
 * @param {number[]} [harmonics]
 * @param {number} [phase] Radians.
 */
export function tone(hz, sampleRate, seconds, db, harmonics = [1], phase = 0) {
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  const power = harmonics.reduce((p, a) => p + (a * a) / 2, 0);
  const scale = dbToRms(db) / Math.sqrt(power);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let h = 0; h < harmonics.length; h++) {
      v += harmonics[h] * Math.sin((2 * Math.PI * hz * (h + 1) * i) / sampleRate + phase * (h + 1));
    }
    out[i] = scale * v;
  }
  return out;
}

/**
 * Harmonic tone whose pitch follows `hzAt(t)` (t in seconds from the start), with
 * continuous phase, so glides and wobble have no clicks.
 * @param {(t: number) => number} hzAt
 * @param {number} sampleRate
 * @param {number} seconds
 * @param {number} db RMS level in dBFS.
 * @param {number[]} [harmonics]
 */
export function sweep(hzAt, sampleRate, seconds, db, harmonics = [1]) {
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  const power = harmonics.reduce((p, a) => p + (a * a) / 2, 0);
  const scale = dbToRms(db) / Math.sqrt(power);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let h = 0; h < harmonics.length; h++) v += harmonics[h] * Math.sin(phase * (h + 1));
    out[i] = scale * v;
    phase += (2 * Math.PI * hzAt(i / sampleRate)) / sampleRate;
  }
  return out;
}

/** Voice-like harmonic amplitudes: falling about 6 dB per harmonic number doubling. */
export const VOICE_HARMONICS = [1, 0.6, 0.4, 0.3, 0.2, 0.15];

/** Seeded PRNG (mulberry32), returns floats in [0, 1). @param {number} seed */
export function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Noise with the given RMS level. "white" is flat; "brown" is low-pass
 * (one-pole, about 6 dB per octave above ~50 Hz), closer to room rumble.
 * @param {number} sampleRate
 * @param {number} seconds
 * @param {number} db
 * @param {number} seed
 * @param {"white" | "brown"} [colour]
 */
export function noise(sampleRate, seconds, db, seed, colour = "white") {
  const n = Math.round(seconds * sampleRate);
  const rand = prng(seed);
  const out = new Float32Array(n);
  const a = Math.exp((-2 * Math.PI * 50) / sampleRate);
  let y = 0;
  for (let i = 0; i < n; i++) {
    const w = rand() * 2 - 1;
    y = colour === "brown" ? a * y + (1 - a) * w : w;
    out[i] = y;
  }
  let sum = 0;
  for (const v of out) sum += v * v;
  const scale = dbToRms(db) / Math.sqrt(sum / n || 1);
  for (let i = 0; i < n; i++) out[i] *= scale;
  return out;
}

/** Sum of signals; the result is as long as the longest. @param {...Float32Array} parts */
export function mix(...parts) {
  const out = new Float32Array(Math.max(...parts.map((p) => p.length)));
  for (const p of parts) for (let i = 0; i < p.length; i++) out[i] += p[i];
  return out;
}

/** Signals one after another. @param {...Float32Array} parts */
export function concat(...parts) {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Digital silence. @param {number} sampleRate @param {number} seconds */
export const silence = (sampleRate, seconds) => new Float32Array(Math.round(seconds * sampleRate));

/**
 * Run the analyser over samples in blocks of `blockSize`.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @param {{ blockSize?: number, settings?: import("../../core/config.js").SignalSettings }} [opts]
 */
export function analyse(samples, sampleRate, { blockSize = 128, settings } = {}) {
  const analyser = createSignalAnalyser(sampleRate, settings);
  const readings = [];
  for (const block of splitIntoBlocks(samples, blockSize, sampleRate)) readings.push(...analyser.push(block));
  return { analyser, readings };
}

/** Pitch error in cents. @param {number} hz @param {number} expected */
export const cents = (hz, expected) => 1200 * Math.log2(hz / expected);
