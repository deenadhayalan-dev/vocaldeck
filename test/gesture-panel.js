// Test page: Baseline and gestures panel (Layers 1b and 2 on the live mic).
// Debug-only; the apps never import this. Reads core/ directly, which only the test page may do.
// Display only: nothing here changes the baseline or the gestures.
import { config } from "../core/config.js";
import { createMicSource } from "../core/input/mic-source.js";
import { PRIVACY_NOTE, describeMicError } from "../core/input/messages.js";
import { createSignalAnalyser } from "../core/signal/analyser.js";
import { createBaseline } from "../core/baseline/baseline.js";
import { createGestureRunner } from "../core/gestures/runner.js";
import { msToFrames } from "../core/gestures/gesture.js";

const TEXT_REFRESH_MS = 200;
const HISTORY_SECONDS = 5;
const GRAPH_WIDTH = 750;
const GRAPH_HEIGHT = 220;
const LANE_HEIGHT = 14;
const LOG_LENGTH = 30;
const GAP_LIST_LENGTH = 20;
/** Gaps longer than this are pauses, not gaps in a note, and are left out of the list. */
const GAP_LIST_MAX_MS = 1000;
const GRID_HZ = [60, 80, 100, 150, 200, 300, 400, 500];
const LANES = ["rising", "falling", "burst", "holding", "silent"];
const COLOURS = { rising: "#2e7d32", falling: "#c62828", burst: "#6a1b9a", holding: "#1c6dd0", silent: "#757575" };
const SENTENCE = "The quick brown fox jumps over the lazy dog, then naps in the warm afternoon sun.";

/** @typedef {import("../core/signal/analyser.js").Reading} Reading */
/** @typedef {import("../core/gestures/runner.js").GestureEvent} GestureEvent */

const num = (n, decimals, width) => n.toFixed(decimals).padStart(width, " ");
const hz = (v) => `${num(v, 1, 5)} Hz`;
const db = (v) => (v === null ? "–" : v === -Infinity ? "silent" : `${num(v, 1, 5)} dBFS`);
const sec = (v) => `${num(v, 2, 6)} s`;

/**
 * Build the panel inside `root`.
 * @param {HTMLElement} root
 */
export function mountGesturePanel(root) {
  const mic = createMicSource();
  const s = config.signal;
  const hop = s.hopMs / 1000;
  const gapFrames = msToFrames(config.gestures.holding.gapMs, s.hopMs);
  const keep = Math.ceil(HISTORY_SECONDS / hop);

  root.innerHTML = `
    <style>
      .ges-live { display: grid; grid-template-columns: max-content auto; gap: 0.2rem 1rem; margin: 0.5rem 0; }
      .ges-live dd { margin: 0; font-family: ui-monospace, Consolas, monospace; white-space: pre; }
      .ges-graph { border: 1px solid #ccc; display: block; }
      .ges-log td { font-family: ui-monospace, Consolas, monospace; white-space: pre; }
      .ges-sentence { font-size: 1.2rem; padding: 0.4rem 0.6rem; background: #f3f3f3; border-radius: 0.3rem; }
    </style>
    <p>
      <button type="button" data-id="start">Start mic</button>
      <span class="note" data-id="privacy"></span>
    </p>
    <p>
      <button type="button" data-id="stop">Stop</button>
      <button type="button" data-id="calibrate">Calibrate (${config.baseline.calibrationVoicedSeconds} s of voice)</button>
      <button type="button" data-id="reset">Reset baseline (warm-up)</button>
      State: <strong data-id="state">idle</strong>
    </p>
    <p class="note">Uses its own mic run. Stop the other panels' mics first if they are running.</p>
    <p class="fail" data-id="error" hidden></p>
    <p class="ges-sentence" data-id="sentence" hidden>Read this in your normal voice: “${SENTENCE}”</p>

    <h3>Baseline</h3>
    <dl class="ges-live">
      <dt>Mode</dt><dd data-id="mode">–</dd>
      <dt>Status</dt><dd data-id="status">–</dd>
      <dt>Progress</dt><dd><meter data-id="progress" min="0" max="1" value="0"></meter> <span data-id="progress-text"></span></dd>
      <dt>Pitch low / centre / high</dt><dd data-id="pitch">–</dd>
      <dt>Voiced level median / high</dt><dd data-id="level">–</dd>
      <dt>Noise floor now</dt><dd data-id="floor">–</dd>
      <dt>Burst needs a level of</dt><dd data-id="burst-threshold">–</dd>
    </dl>

    <h3>Now</h3>
    <dl class="ges-live">
      <dt>Holding</dt><dd data-id="holding">–</dd>
      <dt>Silent</dt><dd data-id="silent">–</dd>
    </dl>

    <h3>Pitch and gestures, last ${HISTORY_SECONDS} s</h3>
    <canvas class="ges-graph" data-id="graph"></canvas>
    <p class="note">Shaded band: baseline low to high; line: centre (dashed while it is still the defaults).
      Lanes below, top to bottom: ${LANES.join(", ")}. Ticks mark where an instant gesture began; bars show holding and silent.</p>

    <h3>Gesture log <span class="note">(newest first; delay = decided minus began, in audio time)</span></h3>
    <table class="ges-log">
      <thead><tr><th>Decided</th><th>Gesture</th><th>Type</th><th>Began</th><th>Delay</th><th>Size</th><th>Baseline</th></tr></thead>
      <tbody data-id="log"></tbody>
    </table>

    <h3>Recent gaps between pitch points <span class="note">(newest first; up to ${GAP_LIST_MAX_MS} ms)</span></h3>
    <p class="note">A gap is a run of readings with no pitch point (held or unvoiced) between two pitch points.
      Holding bridges gaps up to ${gapFrames} readings (${gapFrames * s.hopMs} ms, from gapMs ${config.gestures.holding.gapMs}).</p>
    <table class="ges-log">
      <thead><tr><th>Length</th><th>Held</th><th>Unvoiced</th><th>Bridged</th><th>During a hold</th><th>Ended at</th></tr></thead>
      <tbody data-id="gaps"></tbody>
    </table>
  `;
  /** @param {string} id */
  const el = (id) => /** @type {HTMLElement} */ (root.querySelector(`[data-id="${id}"]`));
  el("privacy").textContent = PRIVACY_NOTE;

  const canvas = /** @type {HTMLCanvasElement} */ (el("graph"));
  const totalHeight = GRAPH_HEIGHT + LANES.length * LANE_HEIGHT + 4;
  const dpr = window.devicePixelRatio || 1;
  canvas.style.width = `${GRAPH_WIDTH}px`;
  canvas.style.height = `${totalHeight}px`;
  canvas.width = Math.round(GRAPH_WIDTH * dpr);
  canvas.height = Math.round(totalHeight * dpr);
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  g.scale(dpr, dpr);

  /** @type {ReturnType<typeof createSignalAnalyser> | null} */
  let analyser = null;
  /** @type {ReturnType<typeof createBaseline>} */
  let baseline = createBaseline({ mode: "warm-up" });
  /** The runner reads whichever baseline is current. */
  const baselineView = { get current() { return baseline.current; } };
  /** @type {ReturnType<typeof createGestureRunner>} */
  let runner = createGestureRunner({ baseline: baselineView });
  /** @type {Reading[]} */
  let history = [];
  /** @type {GestureEvent[]} */
  let recentEvents = [];
  /** @type {GestureEvent[]} */
  let log = [];
  /** @type {{ ms: number, held: number, unvoiced: number, bridged: boolean, inHold: boolean, at: number }[]} */
  let gaps = [];
  /** @type {{ index: number, inHold: boolean } | null} */
  let lastPoint = null;
  let gapHeld = 0;
  let gapUnvoiced = 0;
  let frameRequest = 0;
  let textTimer = 0;

  const resetRun = () => {
    analyser = null;
    runner = createGestureRunner({ baseline: baselineView });
    history = [];
    recentEvents = [];
    log = [];
    gaps = [];
    lastPoint = null;
    gapHeld = 0;
    gapUnvoiced = 0;
  };
  /** @param {"warm-up" | "calibration"} mode */
  const newBaseline = (mode) => {
    baseline = createBaseline({ mode });
    el("sentence").hidden = mode !== "calibration";
  };

  /** @param {Reading} r */
  const trackGaps = (r) => {
    const point = r.voiced && !r.held && r.pitch !== null;
    if (!point) {
      if (lastPoint) {
        if (r.held) gapHeld += 1;
        else gapUnvoiced += 1;
      }
      return;
    }
    if (lastPoint) {
      const frames = r.index - lastPoint.index - 1;
      if (frames > 0 && frames * s.hopMs <= GAP_LIST_MAX_MS) {
        gaps.unshift({ ms: frames * s.hopMs, held: gapHeld, unvoiced: gapUnvoiced, bridged: frames <= gapFrames, inHold: lastPoint.inHold, at: r.time });
        gaps.length = Math.min(gaps.length, GAP_LIST_LENGTH);
      }
    }
    lastPoint = { index: r.index, inHold: runner.active("holding") !== null };
    gapHeld = 0;
    gapUnvoiced = 0;
  };

  mic.onBlock((block) => {
    analyser ??= createSignalAnalyser(block.sampleRate);
    for (const r of analyser.push(block)) {
      baseline.add(r);
      const events = runner.push(r);
      trackGaps(r);
      history.push(r);
      if (history.length > keep) history.shift();
      for (const e of events) {
        if (e.type !== "start") recentEvents.push(e); // open spans are drawn from runner.active()
        log.unshift(e);
      }
      log.length = Math.min(log.length, LOG_LENGTH);
      const oldest = r.time - HISTORY_SECONDS;
      recentEvents = recentEvents.filter((e) => (e.end ?? e.at) >= oldest);
    }
    if (baseline.mode === "calibration" && baseline.readiness.status !== "learning") el("sentence").hidden = true;
  });

  const renderText = () => {
    el("state").textContent = mic.state;
    const v = baseline.current;
    const rd = baseline.readiness;
    el("mode").textContent = baseline.mode === "warm-up"
      ? `warm-up: learns from the first ${config.baseline.warmUpVoicedSeconds} s of voice, then freezes`
      : `calibration: ${config.baseline.calibrationVoicedSeconds} s of voice, gives up after ${config.baseline.calibrationMaxSeconds} s of audio`;
    el("status").textContent = rd.status === "failed" ? `failed: ${rd.reason}`
      : rd.status === "ready" ? `ready (frozen, from ${v.source})` : "learning: using the broad defaults, gestures are provisional";
    /** @type {HTMLMeterElement} */ (el("progress")).value = rd.progress;
    el("progress-text").textContent = `${num(rd.progress * 100, 0, 3)} %  voice ${sec(rd.voicedSeconds)} of audio ${sec(rd.audioSeconds)}`;
    el("pitch").textContent = `${hz(v.pitchLowHz)} / ${hz(v.pitchCentreHz)} / ${hz(v.pitchHighHz)}${v.ready ? "" : "  (defaults)"}`;
    el("level").textContent = `${db(v.levelMedianDb)} / ${db(v.levelHighDb)}`;
    const r = history.at(-1);
    const floor = r ? r.noiseFloorDb : null;
    el("floor").textContent = floor === null ? "unknown" : db(floor);
    const b = config.gestures.burst;
    el("burst-threshold").textContent = v.ready && v.levelHighDb !== null
      ? `${db(v.levelHighDb + b.aboveNormalDb)}  (baseline high + ${b.aboveNormalDb} dB)`
      : floor !== null && Number.isFinite(floor) && floor >= b.quietestDb
        ? `${db(floor + b.learningAboveFloorDb)}  (floor + ${b.learningAboveFloorDb} dB, while learning)`
        : "no burst yet (noise floor unknown or below quietestDb)";
    for (const name of ["holding", "silent"]) {
      const a = runner.active(name);
      el(name).textContent = a === null ? "no" : `yes, since ${sec(a.since)}${r ? `  (${num(r.time - a.since, 2, 5)} s)` : ""}`;
    }
    el("log").replaceChildren(...log.map((e) => {
      const tr = document.createElement("tr");
      const cells = [
        sec(e.at), e.gesture, e.type, sec(e.start), `${num((e.at - e.start) * 1000, 0, 4)} ms`,
        e.size === null ? "" : e.gesture === "burst" ? `+${e.size.toFixed(1)} dB` : `${e.size >= 0 ? "+" : ""}${e.size.toFixed(2)} st`,
        e.provisional ? "provisional" : "ready",
      ];
      for (const c of cells) {
        const td = document.createElement("td");
        td.textContent = c;
        tr.append(td);
      }
      tr.style.color = COLOURS[e.gesture] ?? "";
      return tr;
    }));
    el("gaps").replaceChildren(...gaps.map((x) => {
      const tr = document.createElement("tr");
      for (const c of [`${num(x.ms, 0, 4)} ms`, String(x.held), String(x.unvoiced), x.bridged ? "yes" : "no", x.inHold ? "yes" : "no", sec(x.at)]) {
        const td = document.createElement("td");
        td.textContent = c;
        tr.append(td);
      }
      return tr;
    }));
  };

  const logMin = Math.log(s.minPitchHz);
  const logMax = Math.log(s.maxPitchHz);
  /** @param {number} v */
  const yFor = (v) => GRAPH_HEIGHT - Math.min(1, Math.max(0, (Math.log(v) - logMin) / (logMax - logMin))) * GRAPH_HEIGHT;

  const drawGraph = () => {
    g.clearRect(0, 0, GRAPH_WIDTH, totalHeight);
    g.font = "11px system-ui, sans-serif";
    const v = baseline.current;
    // Baseline band and centre.
    g.fillStyle = v.ready ? "rgba(28, 109, 208, 0.10)" : "rgba(120, 120, 120, 0.08)";
    g.fillRect(0, yFor(v.pitchHighHz), GRAPH_WIDTH, yFor(v.pitchLowHz) - yFor(v.pitchHighHz));
    g.strokeStyle = v.ready ? "#1c6dd0" : "#999";
    g.setLineDash(v.ready ? [] : [5, 4]);
    g.beginPath();
    g.moveTo(0, yFor(v.pitchCentreHz));
    g.lineTo(GRAPH_WIDTH, yFor(v.pitchCentreHz));
    g.stroke();
    g.setLineDash([]);
    for (const gridHz of GRID_HZ) {
      const y = Math.round(yFor(gridHz)) + 0.5;
      g.strokeStyle = "#e8e8e8";
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(GRAPH_WIDTH, y);
      g.stroke();
      g.fillStyle = "#888";
      g.fillText(`${gridHz} Hz`, 4, Math.min(GRAPH_HEIGHT - 2, Math.max(10, y - 2)));
    }
    const latest = history.at(-1);
    if (!latest) return;
    const pxPerSecond = GRAPH_WIDTH / HISTORY_SECONDS;
    const xFor = (t) => GRAPH_WIDTH - (latest.time - t) * pxPerSecond;
    const w = Math.max(1, pxPerSecond * hop);
    for (const r of history) {
      if (r.pitch === null) continue;
      g.fillStyle = r.held ? "#e08a00" : "#222";
      g.fillRect(xFor(r.time) - w / 2, yFor(r.pitch) - 1.5, w, 3);
    }
    // Lanes.
    LANES.forEach((name, i) => {
      const top = GRAPH_HEIGHT + 4 + i * LANE_HEIGHT;
      g.fillStyle = "#f5f5f5";
      g.fillRect(0, top, GRAPH_WIDTH, LANE_HEIGHT - 2);
      g.fillStyle = COLOURS[name];
      const active = name === "holding" || name === "silent" ? runner.active(name) : null;
      for (const e of recentEvents) {
        if (e.gesture !== name) continue;
        if (e.type === "instant") g.fillRect(xFor(e.start) - 1, top, 3, LANE_HEIGHT - 2);
        else if (e.type === "end") g.fillRect(xFor(e.start), top + 2, Math.max(2, xFor(e.end ?? e.at) - xFor(e.start)), LANE_HEIGHT - 6);
      }
      if (active) g.fillRect(xFor(active.since), top + 2, Math.max(2, GRAPH_WIDTH - xFor(active.since)), LANE_HEIGHT - 6);
    });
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

  /** Start the mic from a click. @returns {Promise<boolean>} true when running. */
  const startMic = async () => {
    el("error").hidden = true;
    const fresh = mic.state === "idle";
    if (fresh) resetRun(); // before start(): the first blocks can arrive before it resolves
    const result = await mic.start(); // must run inside the click: creates the AudioContext
    renderText();
    if (result.status === "started") {
      if (fresh) {
        clearInterval(textTimer);
        textTimer = setInterval(renderText, TEXT_REFRESH_MS);
        loop();
      }
      return true;
    }
    if (result.status === "failed") {
      el("error").hidden = false;
      el("error").textContent = describeMicError(result.error).message;
    }
    return mic.state === "running";
  };

  el("start").addEventListener("click", () => {
    if (mic.state === "idle") newBaseline("warm-up");
    startMic();
  });
  el("stop").addEventListener("click", () => {
    if (baseline.mode === "calibration") baseline.finish();
    el("sentence").hidden = true;
    mic.stop();
    renderText();
  });
  el("calibrate").addEventListener("click", () => {
    newBaseline("calibration");
    startMic();
  });
  el("reset").addEventListener("click", () => {
    newBaseline("warm-up");
    renderText();
    drawGraph();
  });
  renderText();
  drawGraph();
}
