// Test page: Recorder panel. Records up to maxClipSeconds from the mic through the same
// capture path the apps use (createMicSource: getUserMedia -> capture worklet -> mono blocks)
// and saves it as a WAV on this computer. Debug-only; the apps never import this.
// The recording stays in this tab's memory until you save it; nothing is uploaded.
import { config } from "../core/config.js";
import { createMicSource } from "../core/input/mic-source.js";
import { createClipBuffer } from "../core/input/clip-buffer.js";
import { PRIVACY_NOTE, describeMicError, describeAppliedSettings } from "../core/input/messages.js";
import { encodeWav } from "./wav.js";

const REFRESH_MS = 100;

/** "2024-05-01_14-03-22" in local time. */
function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

/**
 * The applied settings as one line of plain ASCII, stored in the WAV and shown on the page.
 * @param {MediaTrackSettings | null} settings
 * @param {number | null} contextRate
 */
function settingsSummary(settings, contextRate) {
  const parts = describeAppliedSettings(settings).map((r) => `${r.name} ${r.value}`);
  const n = (v) => (typeof v === "number" ? String(v) : "unknown");
  parts.push(`track sampleRate ${n(settings?.sampleRate)}`, `channelCount ${n(settings?.channelCount)}`, `context sampleRate ${n(contextRate)}`);
  return parts.join(", ");
}

/**
 * Build the panel inside `root`.
 * @param {HTMLElement} root
 */
export function mountRecorderPanel(root) {
  const mic = createMicSource();
  root.innerHTML = `
    <p>
      <button type="button" data-id="record">Record (up to ${config.maxClipSeconds} s)</button>
      <button type="button" data-id="stop" disabled>Stop</button>
      <button type="button" data-id="save" disabled>Save WAV…</button>
      <span class="note" data-id="privacy"></span>
    </p>
    <p class="note">Uses its own mic run, so stop the other panels' mics first. Saving opens a dialog:
      choose <code>samples/local/</code> in this project, which git ignores. The file is 32-bit float mono,
      the exact samples the capture path delivered.</p>
    <p class="fail" data-id="error" hidden></p>
    <dl class="stats">
      <dt>State</dt><dd data-id="state">idle</dd>
      <dt>Recorded</dt><dd data-id="length">–</dd>
      <dt>Peak level</dt><dd data-id="peak">–</dd>
    </dl>
    <h3>Mic track: what the browser really applied</h3>
    <table>
      <thead><tr><th>Setting</th><th>Requested</th><th>Applied (getSettings)</th></tr></thead>
      <tbody data-id="settings"></tbody>
    </table>
    <p class="note">"unknown" means the browser didn't report it, which is not the same as off.</p>
  `;
  /** @param {string} id */
  const el = (id) => /** @type {HTMLElement} */ (root.querySelector(`[data-id="${id}"]`));
  const button = (id) => /** @type {HTMLButtonElement} */ (el(id));
  el("privacy").textContent = PRIVACY_NOTE;

  /** @type {ReturnType<typeof createClipBuffer> | null} */
  let clip = null;
  /** @type {number | null} */
  let rate = null;
  let peak = 0;
  /** @type {{ samples: Float32Array, sampleRate: number, settings: string, when: Date } | null} */
  let recording = null;
  let timer = 0;

  mic.onBlock((block) => {
    if (!clip) {
      rate = block.sampleRate;
      clip = createClipBuffer(Math.round(config.maxClipSeconds * block.sampleRate));
    }
    for (const x of block.samples) peak = Math.max(peak, Math.abs(x));
    if (clip.push(block.samples).full) mic.stop("limit");
  });

  const renderSettings = () => {
    const s = mic.settings;
    const requested = config.micConstraints.audio;
    const rows = describeAppliedSettings(s).map((r) => [r.name, String(requested[r.name]), s ? r.value : "–"]);
    const n = (v) => (typeof v === "number" ? String(v) : s ? "unknown" : "–");
    rows.push(["sampleRate (track)", "–", n(s?.sampleRate)], ["sampleRate (audio context)", "–", rate ?? mic.sampleRate ?? "–"],
      ["channelCount", "–", n(s?.channelCount)]);
    el("settings").replaceChildren(...rows.map((cells) => {
      const tr = document.createElement("tr");
      for (const c of cells) {
        const td = document.createElement("td");
        td.textContent = String(c);
        tr.append(td);
      }
      return tr;
    }));
  };

  const render = () => {
    el("state").textContent = mic.state;
    const samples = clip?.length ?? recording?.samples.length ?? 0;
    const sr = rate ?? recording?.sampleRate;
    el("length").textContent = sr ? `${(samples / sr).toFixed(2)} s of ${config.maxClipSeconds} s (${samples} samples at ${sr} Hz)` : "–";
    el("peak").textContent = peak > 0 ? `${(20 * Math.log10(peak)).toFixed(1)} dBFS${peak >= 0.999 ? " (clipping)" : ""}` : "–";
    button("record").disabled = mic.state !== "idle";
    button("stop").disabled = mic.state !== "running" && mic.state !== "starting";
    button("save").disabled = recording === null || mic.state !== "idle";
    renderSettings();
  };

  mic.onEnd((reason) => {
    clearInterval(timer);
    if (clip && clip.length > 0 && rate) {
      recording = { samples: clip.toSamples(), sampleRate: rate, settings: settingsSummary(mic.settings, rate), when: new Date() };
    }
    clip = null;
    if (reason === "device-lost" || reason === "error") {
      el("error").hidden = false;
      el("error").textContent = reason === "device-lost" ? "The microphone was disconnected. What was recorded so far is kept." : "The capture failed. What was recorded so far is kept.";
    }
    render();
  });

  button("record").addEventListener("click", async () => {
    el("error").hidden = true;
    clip = null;
    rate = null;
    peak = 0;
    recording = null;
    const result = await mic.start(); // inside the click: creates the AudioContext
    if (result.status === "failed") {
      el("error").hidden = false;
      el("error").textContent = describeMicError(result.error).message;
    } else if (result.status === "started") {
      clearInterval(timer);
      timer = setInterval(render, REFRESH_MS);
    }
    render();
  });

  button("stop").addEventListener("click", () => {
    mic.stop();
    render();
  });

  button("save").addEventListener("click", async () => {
    if (!recording) return;
    const name = `vocaldeck-${stamp(recording.when)}.wav`;
    const blob = new Blob([encodeWav(recording.samples, recording.sampleRate, { comment: recording.settings })], { type: "audio/wav" });
    try {
      if ("showSaveFilePicker" in window) {
        // Chrome: lets you pick samples/local/ directly.
        const handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: "WAV audio", accept: { "audio/wav": [".wav"] } }] });
        const out = await handle.createWritable();
        await out.write(blob);
        await out.close();
        return;
      }
    } catch (err) {
      if (err && err.name === "AbortError") return; // dialog cancelled
      el("error").hidden = false;
      el("error").textContent = `Couldn't save with the file dialog (${err?.name ?? err}); downloading instead.`;
    }
    // Fallback: a normal download to the Downloads folder (a local blob: URL, nothing is uploaded).
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });

  render();
}
