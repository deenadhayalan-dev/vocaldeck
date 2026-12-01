// Diagnose voicing on a WAV file: why each frame was or wasn't voiced.
// Node only. Reads the file locally and prints to the terminal; nothing is sent anywhere.
//
//   node test/diagnose-wav.js <file.wav> [--from <s>] [--to <s>] [--no-frames] [--above-floor <dB>]
//
// It runs the real signal layer (core/signal/analyser.js) with the settings in config.js,
// and next to it recomputes the raw values the voicing gate checks (level, clarity, the
// unsmoothed pitch) with the same framer, level function and Pitchy settings. The gate's
// own decisions come from the real analyser; the recomputed values only say which check
// failed. The two are cross-checked and any disagreement is reported.
//
// The "what if" table re-runs the real analyser with one voicing setting changed at a time.
// It is a comparison only: config.js is never changed.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../core/config.js";
import { createSignalAnalyser } from "../core/signal/analyser.js";
import { createFramer } from "../core/signal/framer.js";
import { levelDb } from "../core/signal/level.js";
import { PitchDetector } from "../core/vendor/pitchy/index.js";
import { splitIntoBlocks } from "../core/input/blocks.js";
import { mixToMono } from "../core/input/mono.js";
import { decodeWav } from "./wav.js";

/** @typedef {import("../core/config.js").SignalSettings} SignalSettings */
/** @typedef {import("../core/signal/analyser.js").Reading} Reading */

/**
 * First failing check, in the order voicing.js applies them.
 *   "no-pitch"   Pitchy found no pitch at all (clarity 0)
 *   "clarity"    clarity below minClarity
 *   "range-low"  pitch below minPitchHz
 *   "range-high" pitch above maxPitchHz
 *   "quiet"      level below noise floor + voiceMarginDb
 *   null         passed all three checks
 * @typedef {"no-pitch" | "clarity" | "range-low" | "range-high" | "quiet" | null} Rejection
 */

/**
 * Outcome after the gate's hysteresis, from the real analyser.
 *   "voiced"   voiced and not held: a pitch point, the only frames the baseline learns from
 *   "held"     failed the checks, but the voiced flag was held on (voiceOffFrames)
 *   "waiting"  passed the checks, but not yet voiceOnFrames in a row
 *   "rejected" failed the checks and the flag is off
 * @typedef {"voiced" | "held" | "waiting" | "rejected"} Outcome
 */

/**
 * @typedef {object} FrameReport
 * @property {number} index
 * @property {number} time Frame centre, seconds.
 * @property {number} levelDb
 * @property {number | null} noiseFloorDb The floor this frame was checked against.
 * @property {number} clarity
 * @property {number | null} rawHz Pitchy's unsmoothed estimate, null if none.
 * @property {number | null} pitch The real analyser's reported pitch.
 * @property {Rejection} rejection First failing check.
 * @property {string[]} failed Every failing check.
 * @property {Outcome} outcome
 */

/**
 * Run samples through the real analyser and the check-by-check recomputation.
 * @param {Float32Array} samples Mono.
 * @param {number} sampleRate
 * @param {{ settings?: SignalSettings, blockSize?: number }} [options]
 * @returns {{ frames: FrameReport[], mismatches: number[] }}
 */
export function diagnoseSamples(samples, sampleRate, { settings = config.signal, blockSize = config.fileBlockSize } = {}) {
  const analyser = createSignalAnalyser(sampleRate, settings);
  /** @type {Reading[]} */
  const readings = [];
  for (const block of splitIntoBlocks(samples, blockSize, sampleRate)) readings.push(...analyser.push(block));

  const framer = createFramer(sampleRate, settings);
  const detector = PitchDetector.forFloat32Array(framer.windowSamples);
  detector.clarityThreshold = settings.pitchyPeakThreshold;
  const raw = [];
  for (const block of splitIntoBlocks(samples, blockSize, sampleRate)) {
    for (const f of framer.push(block.samples)) {
      const [hz, c] = detector.findPitch(f.samples, sampleRate);
      raw.push({ level: levelDb(f.samples), hz: Number.isFinite(hz) && hz > 0 ? hz : null, clarity: Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : 0 });
    }
  }

  /** @type {number[]} */
  const mismatches = [];
  const frames = readings.map((r, i) => {
    const { level, hz, clarity } = raw[i];
    const failed = [];
    if (hz === null || clarity === 0) failed.push("no-pitch");
    else if (clarity < settings.minClarity) failed.push("clarity");
    if (hz !== null && hz < settings.minPitchHz) failed.push("range-low");
    if (hz !== null && hz > settings.maxPitchHz) failed.push("range-high");
    if (r.noiseFloorDb !== null && !(level >= r.noiseFloorDb + settings.voiceMarginDb)) failed.push("quiet");
    const rejection = /** @type {Rejection} */ (failed[0] ?? null);
    const passes = rejection === null;
    /** @type {Outcome} */
    const outcome = r.held ? "held" : r.voiced ? "voiced" : passes ? "waiting" : "rejected";
    // The real gate: a voiced, non-held frame passed; a held frame failed.
    if ((outcome === "voiced" && !passes) || (outcome === "held" && passes) || level !== r.levelDb || clarity !== r.clarity) {
      mismatches.push(r.index);
    }
    return { index: r.index, time: r.time, levelDb: level, noiseFloorDb: r.noiseFloorDb, clarity, rawHz: hz, pitch: r.pitch, rejection, failed, outcome };
  });
  return { frames, mismatches };
}

/**
 * Share of frames that are pitch points (voiced, not held) and that are voiced at all.
 * @param {Reading[]} readings
 * @param {(r: Reading) => boolean} [include]
 */
function shares(readings, include = () => true) {
  const chosen = readings.filter(include);
  const points = chosen.filter((r) => r.voiced && !r.held).length;
  const voiced = chosen.filter((r) => r.voiced).length;
  return { total: chosen.length, points, voiced };
}

/**
 * One-setting-at-a-time comparison on the real analyser.
 * `loud` marks the frames (by index) counted in the "loud" columns; it is fixed from the
 * current settings, so every row is measured over the same frames.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @param {Set<number>} loud
 */
export function whatIf(samples, sampleRate, loud) {
  const current = config.signal;
  /** @type {[keyof SignalSettings, number[]][]} */
  const variations = [
    ["minClarity", [0.4, 0.5, 0.6, 0.7, 0.8]],
    ["pitchyPeakThreshold", [0.7, 0.8, 0.9, 0.95]],
    ["voiceMarginDb", [0, 1.5, 3, 6]],
    ["voiceOnFrames", [1, 2, 3]],
    ["voiceOffFrames", [1, 3, 5]],
    ["noiseFloorPercentile", [5, 10, 25]],
    ["minPitchHz", [50, 60, 75]],
  ];
  const rows = [];
  for (const [key, values] of variations) {
    for (const value of values) {
      const settings = { ...current, [key]: value };
      const analyser = createSignalAnalyser(sampleRate, settings);
      const readings = [];
      for (const block of splitIntoBlocks(samples, config.fileBlockSize, sampleRate)) readings.push(...analyser.push(block));
      rows.push({ key, value, isCurrent: current[key] === value, all: shares(readings), loud: shares(readings, (r) => loud.has(r.index)) });
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------------------
// Command line

const REASON_TEXT = {
  "no-pitch": "no pitch found (Pitchy clarity 0)",
  clarity: `clarity below minClarity`,
  "range-low": "pitch below minPitchHz",
  "range-high": "pitch above maxPitchHz",
  quiet: "level below floor + voiceMarginDb",
};

/** @param {number | null} v @param {number} d @param {number} w */
const fmt = (v, d, w) => (v === null ? "–" : v === -Infinity ? "-inf" : v.toFixed(d)).padStart(w);
const pct = (n, total) => (total ? `${((100 * n) / total).toFixed(1)}%` : "–").padStart(6);

/** @param {string[]} argv */
function parseArgs(argv) {
  const opts = { file: null, from: 0, to: Infinity, frames: true, aboveFloor: 6 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const n = Number(argv[++i]);
      if (!Number.isFinite(n)) throw new Error(`${a} needs a number`);
      return n;
    };
    if (a === "--from") opts.from = next();
    else if (a === "--to") opts.to = next();
    else if (a === "--above-floor") opts.aboveFloor = next();
    else if (a === "--no-frames") opts.frames = false;
    else if (a === "--help" || a === "-h") opts.file = null;
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else opts.file = a;
  }
  return opts;
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(String(err.message));
    process.exit(2);
  }
  if (!opts.file) {
    console.log("Usage: node test/diagnose-wav.js <file.wav> [--from <s>] [--to <s>] [--no-frames] [--above-floor <dB>]");
    process.exit(opts.file === null && process.argv.length > 2 ? 0 : 2);
  }
  const wav = decodeWav(readFileSync(opts.file));
  const samples = mixToMono(wav.channels);
  const sr = wav.sampleRate;
  const s = config.signal;
  console.log(`File: ${opts.file}`);
  console.log(`  ${sr} Hz, ${wav.channels.length} channel(s), ${wav.format} ${wav.bitsPerSample}-bit, ${(samples.length / sr).toFixed(2)} s` +
    (wav.truncated ? "  (data chunk truncated: file ends early)" : ""));
  if (wav.comment) console.log(`  Recorded with: ${wav.comment}`);
  if (wav.format !== "float" || wav.bitsPerSample !== 32) {
    console.log("  Note: not 32-bit float, so the samples are close to, not exactly, what the capture path delivered.");
  }
  console.log(`Settings (config.signal): minClarity ${s.minClarity}, range ${s.minPitchHz}-${s.maxPitchHz} Hz, voiceMarginDb ${s.voiceMarginDb}, ` +
    `pitchyPeakThreshold ${s.pitchyPeakThreshold}, on/off ${s.voiceOnFrames}/${s.voiceOffFrames} frames, frame ${s.frameMs} ms, hop ${s.hopMs} ms`);

  const { frames, mismatches } = diagnoseSamples(samples, sr);
  const inRange = frames.filter((f) => f.time >= opts.from && f.time <= opts.to);
  const isLoud = (/** @type {FrameReport} */ f) => f.noiseFloorDb !== null && Number.isFinite(f.levelDb) && f.levelDb >= f.noiseFloorDb + opts.aboveFloor;

  if (opts.frames) {
    console.log("");
    console.log("Frames (time = frame centre; floor = the noise floor this frame was checked against; above = level - floor)");
    console.log("  index   time   level   floor   above  clarity   rawHz   pitch  outcome   first failing check (all failing)");
    for (const f of inRange) {
      const above = f.noiseFloorDb === null ? null : f.levelDb - f.noiseFloorDb;
      const why = f.rejection === null ? "" : `${f.rejection}${f.failed.length > 1 ? ` (${f.failed.join(", ")})` : ""}`;
      console.log(`  ${String(f.index).padStart(5)} ${fmt(f.time, 3, 6)} ${fmt(f.levelDb, 1, 7)} ${fmt(f.noiseFloorDb, 1, 7)} ${fmt(Number.isFinite(above) ? above : null, 1, 7)}` +
        ` ${fmt(f.clarity, 2, 8)} ${fmt(f.rawHz, 1, 7)} ${fmt(f.pitch, 1, 7)}  ${f.outcome.padEnd(8)}  ${why}`);
    }
  }

  const range = opts.from > 0 || opts.to < Infinity ? ` between ${opts.from} s and ${opts.to === Infinity ? "the end" : `${opts.to} s`}` : "";
  for (const [title, list] of [
    [`All frames${range}`, inRange],
    [`Frames at least ${opts.aboveFloor} dB above the noise floor${range} (probably sound, not room noise)`, inRange.filter(isLoud)],
  ]) {
    console.log("");
    console.log(`${title}: ${list.length}`);
    const outcomes = ["voiced", "held", "waiting", "rejected"];
    console.log("  Outcome:");
    for (const o of outcomes) {
      const n = list.filter((f) => f.outcome === o).length;
      console.log(`    ${o.padEnd(9)} ${String(n).padStart(5)} ${pct(n, list.length)}${o === "voiced" ? `   = ${(n * s.hopMs / 1000).toFixed(2)} s of voice for the baseline` : ""}`);
    }
    console.log("  First failing check (each frame counted once):");
    for (const [key, text] of Object.entries(REASON_TEXT)) {
      const n = list.filter((f) => f.rejection === key).length;
      console.log(`    ${text.padEnd(36)} ${String(n).padStart(5)} ${pct(n, list.length)}`);
    }
    const passed = list.filter((f) => f.rejection === null).length;
    console.log(`    ${"passed all checks".padEnd(36)} ${String(passed).padStart(5)} ${pct(passed, list.length)}`);
    console.log("  Fails this check (a frame can fail several):");
    for (const [key, text] of Object.entries(REASON_TEXT)) {
      const n = list.filter((f) => f.failed.includes(key)).length;
      console.log(`    ${text.padEnd(36)} ${String(n).padStart(5)} ${pct(n, list.length)}`);
    }
    const withPitch = list.filter((f) => f.rawHz !== null && f.clarity > 0);
    if (withPitch.length) {
      const c = withPitch.map((f) => f.clarity).sort((a, b) => a - b);
      const q = (p) => c[Math.min(c.length - 1, Math.floor(p * c.length))].toFixed(2);
      console.log(`  Clarity where Pitchy found a pitch: 10th ${q(0.1)}, median ${q(0.5)}, 90th ${q(0.9)} percentile (needs ${s.minClarity})`);
    }
  }

  console.log("");
  console.log(mismatches.length === 0
    ? "Cross-check: the recomputed checks agree with the real voicing gate on every frame."
    : `Cross-check: ${mismatches.length} frame(s) disagree with the real voicing gate (first: ${mismatches.slice(0, 10).join(", ")}). Treat the reasons with care.`);

  const loudIndexes = new Set(frames.filter(isLoud).map((f) => f.index));
  console.log("");
  console.log("What if (comparison only; config.js is unchanged). One setting changed at a time, whole file.");
  console.log(`  "loud" = the ${loudIndexes.size} frames at least ${opts.aboveFloor} dB above the floor with the current settings.`);
  console.log("  setting               value   voiced (pitch points), all   voiced, loud   held+voiced, loud   baseline voice");
  for (const row of whatIf(samples, sr, loudIndexes)) {
    console.log(`  ${row.key.padEnd(21)} ${String(row.value).padStart(5)}${row.isCurrent ? "*" : " "}  ` +
      `${String(row.all.points).padStart(6)} ${pct(row.all.points, row.all.total)}              ` +
      `${String(row.loud.points).padStart(5)} ${pct(row.loud.points, row.loud.total)}   ` +
      `${String(row.loud.voiced).padStart(5)} ${pct(row.loud.voiced, row.loud.total)}        ` +
      `${(row.all.points * s.hopMs / 1000).toFixed(2)} s`);
  }
  console.log("  * = current value. Baseline voice = pitch points x hop, the voice the baseline would learn from.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
