// Test page: Signal panel (Layer 1 on the live mic). Debug-only; the apps never import this.
// Reads core/input/ and core/signal/ directly, which only the test page may do.
// Display only: nothing here changes the readings.
import { config } from "../core/config.js";
import { createMicSource } from "../core/input/mic-source.js";
import { PRIVACY_NOTE, describeMicError } from "../core/input/messages.js";
import { createSignalAnalyser } from "../core/signal/analyser.js";

/** Text values refresh this often, so changing numbers stay readable. The graph is drawn every animation frame. */
const TEXT_REFRESH_MS = 200;
/** Length of the pitch history and of the "last 5 s" figures. */
const HISTORY_SECONDS = 5;
const GRAPH_WIDTH = 750;
const GRAPH_HEIGHT = 260;
/** Height of the voiced strip under the pitch graph. */
const STRIP_HEIGHT = 10;
const GRID_HZ = [60, 80, 100, 150, 200, 300, 400, 500];
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** @typedef {import("../core/signal/analyser.js").Reading} Reading */
/** @typedef {Reading & { arrivedAt: number }} Entry */

/** Nearest note name, e.g. "A3", with the offset in cents. @param {number} hz */
function noteName(hz) {
  const midi = 69 + 12 * Math.log2(hz / 440);
  const nearest = Math.round(midi);
  const off = Math.round((midi - nearest) * 100);
  const name = `${NOTE_NAMES[((nearest % 12) + 12) % 12]}${Math.floor(nearest / 12) - 1}`;
  return `${name} ${off >= 0 ? "+" : "-"}${String(Math.abs(off)).padStart(2, " ")}¢`;
}

/** Fixed-width number: always `decimals` places, padded on the left to `width` characters. */
const num = (n, decimals, width) => n.toFixed(decimals).padStart(width, " ");
const hzText = (hz) => (hz === null ? "–" : `${num(hz, 1, 5)} Hz  ${noteName(hz)}`);
const dbText = (db) => (db === null ? "unknown" : db === -Infinity ? "silent" : `${num(db, 1, 5)} dBFS`);
const msText = (ms) => `${num(ms, 2, 6)} ms`;

/**
 * Build the Signal panel inside `root`.
 * @param {HTMLElement} root
 */
export function mountSignalPanel(root) {
  const mic = createMicSource();
  const s = config.signal;
  const keep = Math.ceil((HISTORY_SECONDS * 1000) / s.hopMs);

  root.innerHTML = `
    <style>
      .sig-live { display: grid; grid-template-columns: max-content auto; gap: 0.2rem 1rem; margin: 0.5rem 0; }
      .sig-live dt { color: #333; }
      .sig-live dd { margin: 0; font-family: ui-monospace, Consolas, monospace; white-space: pre; }
      .sig-big { font-size: 1.6rem; }
      .sig-flag { display: inline-block; min-width: 4.5rem; text-align: center; padding: 0 0.4rem; border-radius: 0.3rem; font-family: system-ui, sans-serif; }
      .sig-on { background: #1c6dd0; color: white; }
      .sig-held { background: #e08a00; color: white; }
      .sig-off { background: #ddd; color: #444; }
      .sig-graph { border: 1px solid #ccc; display: block; }
    </style>
    <p>
      <button type="button" data-id="start">Start mic</button>
      <span class="note" data-id="privacy"></span>
    </p>
    <p>
      <button type="button" data-id="stop">Stop</button>
      <button type="button" data-id="reset-range">Reset range</button>
      State: <strong data-id="state">idle</strong>
    </p>
    <p class="note">Uses its own mic run. Stop the Input panel's mic first if it is running.</p>
    <p class="fail" data-id="error" hidden></p>
    <p class="note" data-id="setup">–</p>

    <h3>Now <span class="note">(text refreshes ${1000 / TEXT_REFRESH_MS} times a second; the graph is live)</span></h3>
    <dl class="sig-live">
      <dt>Voiced</dt><dd><span class="sig-flag sig-off" data-id="voiced">no</span></dd>
      <dt>Held</dt><dd><span class="sig-flag sig-off" data-id="held">no</span> <span class="note">(failed the checks, showing the last good pitch)</span></dd>
      <dt>Pitch</dt><dd class="sig-big" data-id="pitch">–</dd>
      <dt>Clarity</dt><dd data-id="clarity">–</dd>
      <dt>Level</dt><dd data-id="level">–</dd>
      <dt>Noise floor</dt><dd data-id="floor">–</dd>
      <dt>Level above floor</dt><dd data-id="above">–</dd>
    </dl>

    <h3>Pitch, last ${HISTORY_SECONDS} s</h3>
    <canvas class="sig-graph" data-id="graph"></canvas>
    <p class="note">Blue: voiced, more opaque at higher clarity. Orange: held. Strip below: voiced (blue) or held (orange).</p>

    <h3>Last ${HISTORY_SECONDS} s</h3>
    <dl class="sig-live">
      <dt>Voiced readings</dt><dd data-id="voiced-share">–</dd>
      <dt>Processing time per reading</dt><dd data-id="proc">–</dd>
      <dt>Gap between readings arriving</dt><dd data-id="gaps">–</dd>
    </dl>
    <p class="note">In audio time readings are exactly ${s.hopMs} ms apart. The gap above is when they reach the main thread, so it shows delivery jitter.</p>

    <h3>Since Start (or Reset range)</h3>
    <dl class="sig-live">
      <dt>Lowest voiced pitch</dt><dd data-id="low">–</dd>
      <dt>Highest voiced pitch</dt><dd data-id="high">–</dd>
      <dt>Readings</dt><dd data-id="count">–</dd>
    </dl>
    <p class="note">Held readings don't count towards the range. One wrong reading sets it, so use Reset range if a cough or click lands there.</p>
  `;

  /** @param {string} id */
  const el = (id) => /** @type {HTMLElement} */ (root.querySelector(`[data-id="${id}"]`));
  el("privacy").textContent = PRIVACY_NOTE;

  const canvas = /** @type {HTMLCanvasElement} */ (el("graph"));
  const dpr = window.devicePixelRatio || 1;
  canvas.style.width = `${GRAPH_WIDTH}px`;
  canvas.style.height = `${GRAPH_HEIGHT + STRIP_HEIGHT}px`;
  canvas.width = Math.round(GRAPH_WIDTH * dpr);
  canvas.height = Math.round((GRAPH_HEIGHT + STRIP_HEIGHT) * dpr);
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  g.scale(dpr, dpr);

  /** @type {ReturnType<typeof createSignalAnalyser> | null} */
  let analyser = null;
  /** @type {Entry[]} */
  let history = [];
  /** @type {number[]} */
  let procTimes = [];
  /** @type {number[]} */
  let gaps = [];
  let lastArrival = 0;
  let total = 0;
  /** @type {number | null} */
  let low = null;
  /** @type {number | null} */
  let high = null;
  let frameRequest = 0;
  let textTimer = 0;

  const pushKept = (list, value) => {
    list.push(value);
    if (list.length > keep) list.shift();
  };

  const resetRun = () => {
    analyser = null;
    history = [];
    procTimes = [];
    gaps = [];
    lastArrival = 0;
    total = 0;
    low = null;
    high = null;
  };

  mic.onBlock((block) => {
    analyser ??= createSignalAnalyser(block.sampleRate);
    const t0 = performance.now();
    const readings = analyser.push(block);
    const t1 = performance.now();
    if (readings.length === 0) return;
    pushKept(procTimes, (t1 - t0) / readings.length);
    for (const r of readings) {
      if (lastArrival) pushKept(gaps, t1 - lastArrival);
      lastArrival = t1;
      total += 1;
      pushKept(history, { ...r, arrivedAt: t1 });
      if (r.voiced && !r.held && r.pitch !== null) {
        low = low === null ? r.pitch : Math.min(low, r.pitch);
        high = high === null ? r.pitch : Math.max(high, r.pitch);
      }
    }
  });

  const setFlag = (id, on, cls, onText, offText) => {
    const f = el(id);
    f.className = `sig-flag ${on ? cls : "sig-off"}`;
    f.textContent = on ? onText : offText;
  };

  const stats = (list) => {
    if (list.length === 0) return null;
    let sum = 0;
    let min = Infinity;
    let max = -Infinity;
    for (const v of list) {
      sum += v;
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    return { mean: sum / list.length, min, max };
  };

  const renderText = () => {
    el("state").textContent = mic.state;
    if (analyser) {
      el("setup").textContent =
        `${analyser.sampleRate} Hz; window ${analyser.windowSamples} samples (${s.frameMs} ms), hop ${analyser.hopSamples} (${s.hopMs} ms); ` +
        `range ${s.minPitchHz}–${s.maxPitchHz} Hz; min clarity ${s.minClarity}; margin ${s.voiceMarginDb} dB; ` +
        `on/off ${s.voiceOnFrames}/${s.voiceOffFrames} frames; octave confirm ${s.octaveConfirmFrames}; median ${s.medianFrames}`;
    }
    const r = history.at(-1);
    if (r) {
      setFlag("voiced", r.voiced, "sig-on", "yes", "no");
      setFlag("held", r.held, "sig-held", "yes", "no");
      el("pitch").textContent = hzText(r.pitch);
      el("clarity").textContent = `${num(r.clarity, 2, 4)}  (needs ${s.minClarity.toFixed(2)})`;
      el("level").textContent = dbText(r.levelDb);
      el("floor").textContent = r.noiseFloorDb === null ? "unknown (still learning, level check skipped)" : dbText(r.noiseFloorDb);
      el("above").textContent = r.noiseFloorDb === null || !Number.isFinite(r.levelDb - r.noiseFloorDb)
        ? "–"
        : `${num(r.levelDb - r.noiseFloorDb, 1, 5)} dB  (needs ${s.voiceMarginDb} dB)`;
    }
    if (history.length > 0) {
      const voiced = history.filter((h) => h.voiced).length;
      const held = history.filter((h) => h.held).length;
      el("voiced-share").textContent =
        `${num((100 * voiced) / history.length, 1, 5)} %  (${voiced} of ${history.length} readings, ${held} held)`;
    }
    const p = stats(procTimes);
    if (p) el("proc").textContent = `mean ${msText(p.mean)}   max ${msText(p.max)}`;
    const gp = stats(gaps);
    if (gp) el("gaps").textContent = `mean ${msText(gp.mean)}   min ${msText(gp.min)}   max ${msText(gp.max)}`;
    el("low").textContent = hzText(low);
    el("high").textContent = hzText(high);
    el("count").textContent = String(total);
  };

  const logMin = Math.log(s.minPitchHz);
  const logMax = Math.log(s.maxPitchHz);
  /** @param {number} hz */
  const yFor = (hz) => {
    const t = (Math.log(hz) - logMin) / (logMax - logMin);
    return GRAPH_HEIGHT - Math.min(1, Math.max(0, t)) * GRAPH_HEIGHT;
  };

  const drawGraph = () => {
    g.clearRect(0, 0, GRAPH_WIDTH, GRAPH_HEIGHT + STRIP_HEIGHT);
    g.font = "11px system-ui, sans-serif";
    g.lineWidth = 1;
    for (const hz of GRID_HZ) {
      if (hz < s.minPitchHz || hz > s.maxPitchHz) continue;
      const y = Math.round(yFor(hz)) + 0.5;
      g.strokeStyle = "#e4e4e4";
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(GRAPH_WIDTH, y);
      g.stroke();
      g.fillStyle = "#888";
      g.fillText(`${hz} Hz`, 4, Math.min(GRAPH_HEIGHT - 2, Math.max(10, y - 2)));
    }
    for (const hz of [low, high]) {
      if (hz === null) continue;
      const y = Math.round(yFor(hz)) + 0.5;
      g.strokeStyle = "#9c27b0";
      g.setLineDash([4, 4]);
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(GRAPH_WIDTH, y);
      g.stroke();
      g.setLineDash([]);
    }
    const latest = history.at(-1);
    if (!latest) return;
    const pxPerSecond = GRAPH_WIDTH / HISTORY_SECONDS;
    const w = Math.max(1, (pxPerSecond * s.hopMs) / 1000);
    let prev = null;
    for (const r of history) {
      const x = GRAPH_WIDTH - (latest.time - r.time) * pxPerSecond - w;
      if (r.voiced) {
        g.fillStyle = r.held ? "#e08a00" : "#1c6dd0";
        g.fillRect(x, GRAPH_HEIGHT + 2, w, STRIP_HEIGHT - 2);
      }
      if (r.pitch !== null) {
        const y = yFor(r.pitch);
        g.strokeStyle = r.held ? "rgba(224, 138, 0, 0.9)" : `rgba(28, 109, 208, ${Math.max(0.1, r.clarity)})`;
        g.lineWidth = 3;
        g.beginPath();
        // Join to the previous reading only if it was voiced and directly before this one.
        if (prev && prev.pitch !== null && r.index === prev.index + 1) g.moveTo(x - w / 2, yFor(prev.pitch));
        else g.moveTo(x, y);
        g.lineTo(x + w, y);
        g.stroke();
      }
      prev = r;
    }
  };

  const loop = () => {
    drawGraph();
    if (mic.state === "running") frameRequest = requestAnimationFrame(loop);
  };

  const stopLoops = () => {
    cancelAnimationFrame(frameRequest);
    clearInterval(textTimer);
    renderText();
    drawGraph();
  };

  mic.onEnd(() => stopLoops());

  el("start").addEventListener("click", async () => {
    el("error").hidden = true;
    const fresh = mic.state === "idle";
    if (fresh) resetRun(); // before start(): the first blocks can arrive before it resolves
    const result = await mic.start(); // must run inside the click: creates the AudioContext
    renderText();
    if (result.status === "started") {
      if (!fresh) return;
      clearInterval(textTimer);
      textTimer = setInterval(renderText, TEXT_REFRESH_MS);
      loop();
    } else if (result.status === "failed") {
      el("error").hidden = false;
      el("error").textContent = describeMicError(result.error).message;
    }
  });

  el("stop").addEventListener("click", () => {
    mic.stop();
    renderText();
  });

  el("reset-range").addEventListener("click", () => {
    low = null;
    high = null;
    renderText();
    drawGraph();
  });

  renderText();
  drawGraph();
}
