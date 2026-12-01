// Test page: Input panel. Debug-only; the apps never import this.
// Reads core/input/ directly, which only the test page may do.
import { config } from "../core/config.js";
import { createMicSource } from "../core/input/mic-source.js";
import { PRIVACY_NOTE, describeMicError, describeAppliedSettings } from "../core/input/messages.js";
import { createLevelWindows, toDbfs } from "./level-stats.js";

/** If no block arrives this long after a start, say so. */
const NO_BLOCKS_WARNING_MS = 1000;

/** Level bar: this many dBFS or quieter shows as empty; 0 dBFS shows as full. */
const METER_FLOOR_DB = -60;

/**
 * Build the microphone part of the Input panel inside `root`.
 * @param {HTMLElement} root
 */
export function mountMicPanel(root) {
  const mic = createMicSource();

  root.innerHTML = `
    <p>
      <button type="button" data-id="start">Start mic</button>
      <span class="note" data-id="privacy"></span>
    </p>
    <p><button type="button" data-id="stop">Stop</button></p>
    <p>State: <strong data-id="state">idle</strong></p>
    <p class="fail" data-id="error" hidden></p>
    <p class="warn" data-id="warning" hidden></p>
    <dl class="stats">
      <dt>Sample rate</dt><dd data-id="rate">–</dd>
      <dt>getUserMedia requests</dt><dd data-id="acquires">0</dd>
      <dt>Blocks</dt><dd data-id="blocks">0</dd>
      <dt>Samples</dt><dd data-id="samples">0</dd>
      <dt>Audio received / time running</dt><dd data-id="timing">–</dd>
      <dt>Last block size</dt><dd data-id="block-size">–</dd>
      <dt>Level (RMS)</dt><dd><meter data-id="meter" min="${METER_FLOOR_DB}" max="0" value="${METER_FLOOR_DB}"></meter> <span data-id="db">–</span></dd>
      <dt>Level, last 0.5 s</dt><dd data-id="win-level">–</dd>
      <dt>DC offset (mean), last 0.5 s</dt><dd data-id="win-dc">–</dd>
      <dt>Level with mean removed, last 0.5 s</dt><dd data-id="win-ac">–</dd>
      <dt>Quietest / loudest 0.5 s, last 5 s</dt><dd data-id="win-range">–</dd>
    </dl>
    <table>
      <thead><tr><th>Processing</th><th>Requested</th><th>Applied (getSettings)</th></tr></thead>
      <tbody data-id="settings"></tbody>
    </table>
    <h3>Events</h3>
    <ol data-id="log"></ol>
  `;
  /** @param {string} id */
  const el = (id) => /** @type {HTMLElement} */ (root.querySelector(`[data-id="${id}"]`));
  el("privacy").textContent = PRIVACY_NOTE;

  let blocks = 0;
  let samples = 0;
  let lastBlockSize = 0;
  let sumSquares = 0;
  let squareCount = 0;
  let runStartedAt = 0;
  let frameRequest = 0;
  let warningTimer = 0;
  /** Half-second level windows for the current run; created on its first block. */
  let levels = null;

  const dbText = (rms) => (rms > 0 ? `${toDbfs(rms).toFixed(1)} dBFS` : "silent");
  const renderLevels = () => {
    const w = levels?.latest;
    if (!w) {
      for (const id of ["win-level", "win-dc", "win-ac", "win-range"]) el(id).textContent = "–";
      return;
    }
    el("win-level").textContent = dbText(w.rms);
    const dcShare = w.rms > 0 ? ` (${Math.round((100 * w.mean * w.mean) / (w.rms * w.rms))}% of the power)` : "";
    el("win-dc").textContent = `${w.mean.toFixed(5)}, ${dbText(Math.abs(w.mean))}${dcShare}`;
    el("win-ac").textContent = dbText(w.acRms);
    const r = levels.range();
    el("win-range").textContent =
      `${dbText(r.quietest.rms)} / ${dbText(r.loudest.rms)} (from ${r.count} × 0.5 s)`;
  };

  const log = (text) => {
    const li = document.createElement("li");
    li.textContent = `${new Date().toLocaleTimeString()}  ${text}`;
    el("log").append(li);
  };

  const showError = (text) => {
    el("error").hidden = !text;
    el("error").textContent = text ?? "";
  };

  const releaseSummary = () => {
    const r = mic.debug.lastRelease;
    if (!r) return "nothing to release";
    const tracks = r.trackStates.length ? `tracks ${r.trackStates.join(", ")}` : "no tracks";
    return `context ${r.contextState}, ${tracks}`;
  };

  const renderSettings = () => {
    const rows = describeAppliedSettings(mic.settings);
    el("settings").replaceChildren(
      ...rows.map(({ name, value }) => {
        const tr = document.createElement("tr");
        const requested = config.micConstraints.audio[name] ? "on" : "off";
        for (const text of [name, requested, mic.settings ? value : "–"]) {
          const td = document.createElement("td");
          td.textContent = text;
          tr.append(td);
        }
        return tr;
      }),
    );
  };

  const render = () => {
    el("state").textContent = mic.state;
    el("acquires").textContent = String(mic.debug.acquires);
    el("rate").textContent = mic.sampleRate ? `${mic.sampleRate} Hz` : "–";
    el("blocks").textContent = String(blocks);
    el("samples").textContent = String(samples);
    el("block-size").textContent = lastBlockSize ? String(lastBlockSize) : "–";
    if (mic.sampleRate && runStartedAt) {
      const audio = samples / mic.sampleRate;
      const running = (performance.now() - runStartedAt) / 1000;
      el("timing").textContent = `${audio.toFixed(2)} s / ${running.toFixed(2)} s`;
    }
    if (squareCount > 0) {
      const rms = Math.sqrt(sumSquares / squareCount);
      const db = rms > 0 ? 20 * Math.log10(rms) : -Infinity;
      // Display only: the bar is drawn in decibels, from METER_FLOOR_DB (empty) to 0 dBFS (full).
      /** @type {HTMLMeterElement} */ (el("meter")).value = Math.min(0, Math.max(METER_FLOOR_DB, db));
      el("db").textContent = rms > 0 ? `${db.toFixed(1)} dBFS` : "silent";
      sumSquares = 0;
      squareCount = 0;
    }
  };

  const loop = () => {
    render();
    if (mic.state === "running") frameRequest = requestAnimationFrame(loop);
  };

  mic.onBlock((block) => {
    blocks += 1;
    samples += block.samples.length;
    lastBlockSize = block.samples.length;
    for (const v of block.samples) sumSquares += v * v;
    squareCount += block.samples.length;
    if (blocks === 1) el("warning").hidden = true;
    levels ??= createLevelWindows(block.sampleRate);
    if (levels.push(block.samples).length > 0) renderLevels();
  });

  mic.onEnd((reason, releaseError) => {
    cancelAnimationFrame(frameRequest);
    clearTimeout(warningTimer);
    render();
    const extra = releaseError ? `; cleanup problems: ${releaseError.message}` : "";
    log(`ended: ${reason} (${releaseSummary()}${extra})`);
    renderSettings();
  });

  el("start").addEventListener("click", async () => {
    showError(null);
    const fresh = mic.state === "idle";
    if (fresh) {
      // Reset before starting: the first blocks can arrive before start() resolves.
      blocks = 0;
      samples = 0;
      lastBlockSize = 0;
      runStartedAt = 0;
      levels = null;
      renderLevels();
    }
    const result = await mic.start(); // must run inside the click: creates the AudioContext
    render();
    if (result.status === "started") {
      if (!fresh) return; // a second click on a run that already started
      runStartedAt = performance.now();
      renderSettings();
      log(`start: started at ${mic.sampleRate} Hz`);
      clearTimeout(warningTimer);
      warningTimer = setTimeout(() => {
        if (mic.state === "running" && blocks === 0) {
          el("warning").hidden = false;
          el("warning").textContent =
            `No blocks arrived within ${NO_BLOCKS_WARNING_MS} ms. The capture worklet (no outputs) may not be ` +
            "running in this browser. Report this before changing anything.";
          log("warning: no blocks yet");
        }
      }, NO_BLOCKS_WARNING_MS);
      loop();
    } else if (result.status === "cancelled") {
      log(`start: cancelled (${releaseSummary()})`);
    } else {
      const { code, message } = describeMicError(result.error);
      showError(message);
      log(`start: failed, ${code} (${result.error?.name ?? "error"}; ${releaseSummary()})`);
    }
  });

  el("stop").addEventListener("click", () => {
    const before = mic.state;
    mic.stop();
    render();
    if (before === "starting") log("stop pressed while starting: run cancelled");
    if (before === "idle") log("stop pressed: nothing running");
  });

  renderSettings();
  render();
}
