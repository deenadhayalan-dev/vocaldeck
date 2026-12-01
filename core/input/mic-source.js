// Live microphone source: mono AudioBlocks from getUserMedia via the capture worklet.
//
// The audio path is mic -> MediaStreamSource -> capture worklet (no outputs).
// Nothing is ever routed to the speakers.
import { config } from "../config.js";
import { mixToMono } from "./mono.js";
import { createLifecycle } from "./source-lifecycle.js";
import { INSECURE_CONTEXT_ERROR } from "./messages.js";
import { createCaptureNode } from "./capture-node.js";
import { runCleanup } from "./cleanup.js";

/** @typedef {import("./blocks.js").AudioBlock} AudioBlock */
/** @typedef {import("./source-lifecycle.js").StartResult} StartResult */

/**
 * @typedef {object} MicResource
 * @property {AudioContext} ctx
 * @property {MediaStream | null} stream
 * @property {MediaStreamAudioSourceNode | null} source
 * @property {import("./capture-node.js").CaptureNode | null} capture
 * @property {() => void} onTrackEnded
 * @property {() => Promise<void>} closeContext Closes the context once; later calls
 *   return the same promise.
 */

/**
 * @typedef {object} MicSource
 * @property {() => Promise<StartResult>} start Call from a click: the AudioContext
 *   is created and resumed before the permission prompt opens.
 * @property {(reason?: string) => Promise<void>} stop Safe to call more than once.
 * @property {(cb: (block: AudioBlock) => void) => () => void} onBlock
 * @property {(cb: (reason: string, releaseError?: unknown) => void) => () => void} onEnd
 *   Reasons: "stopped" (or the reason passed to stop), "device-lost", "error".
 * @property {import("./source-lifecycle.js").LifecycleState} state
 * @property {number | null} sampleRate Of the current or last run.
 * @property {MediaTrackSettings | null} settings What the browser really applied,
 *   from `track.getSettings()`, for the debug panel.
 * @property {{ acquires: number, lastRelease: null | { contextState: string, trackStates: string[] } }} debug
 *   For the test page: how many times getUserMedia was asked for, and what the
 *   context and tracks looked like after the last release.
 */

/** @returns {MicSource} */
export function createMicSource() {
  /** @type {Set<(block: AudioBlock) => void>} */
  const blockListeners = new Set();
  let sampleRate = null;
  let settings = null;
  const debug = { acquires: 0, lastRelease: null };

  /** @param {import("./source-lifecycle.js").AcquireContext} run */
  async function acquire({ signal, end }) {
    // Inside the click: create and resume the context before anything awaits.
    const ctx = new AudioContext();
    const resumed = ctx.resume();
    resumed.catch(() => {}); // awaited below; this only avoids an early "unhandled rejection"

    /** @type {MicResource} */
    const res = {
      ctx,
      stream: null,
      source: null,
      capture: null,
      onTrackEnded: () => end("device-lost"),
      closeContext: closeOnce(ctx),
    };
    const cancelled = () => new DOMException("Start was cancelled", "AbortError");

    // Cancelled while starting (for example Stop while the permission prompt is
    // open): close the context now rather than when the prompt is answered.
    // Once acquire has returned, the lifecycle's release does the closing, in order.
    let returned = false;
    signal.addEventListener("abort", () => {
      if (!returned) res.closeContext().catch(() => {}); // a failure is reported by release's own close step
    }, { once: true });

    try {
      const devices = globalThis.navigator?.mediaDevices;
      if (!devices?.getUserMedia) {
        throw new DOMException("navigator.mediaDevices is missing (page is not secure)", INSECURE_CONTEXT_ERROR);
      }
      debug.acquires += 1;
      res.stream = await devices.getUserMedia(config.micConstraints);
      if (signal.aborted) throw cancelled();
      await resumed;
      if (signal.aborted) throw cancelled();

      let startSample = 0;
      res.capture = await createCaptureNode(ctx, {
        onBlock: ({ channels }) => {
          if (signal.aborted || channels.length === 0) return;
          const samples = mixToMono(channels);
          const block = { samples, sampleRate: ctx.sampleRate, startSample };
          startSample += samples.length;
          for (const cb of [...blockListeners]) cb(block);
        },
        onError: () => end("error"),
      });
      if (signal.aborted) throw cancelled();

      const tracks = res.stream.getAudioTracks();
      for (const track of tracks) track.addEventListener("ended", res.onTrackEnded);
      // An "ended" event during the awaits above had no listener yet. The run
      // hasn't started, so that is a failed start, not a device-lost end.
      // Nothing below awaits, so any later "ended" event (a separate task) only
      // arrives once the lifecycle is running, and becomes "device-lost".
      if (tracks.length === 0 || tracks.some((track) => track.readyState === "ended")) {
        throw new DOMException("The microphone track ended before the start finished", "AbortError");
      }
      res.source = ctx.createMediaStreamSource(res.stream);
      res.source.connect(res.capture.node);

      sampleRate = ctx.sampleRate;
      settings = tracks[0].getSettings() ?? null;
      returned = true;
      return res;
    } catch (err) {
      // acquire cleans up what it created; release is only called for returned resources.
      await release(res).catch(() => {});
      throw err;
    }
  }

  /**
   * Stop the mic tracks first, then run every other step even if one fails.
   * @param {MicResource} res
   */
  async function release(res) {
    const tracks = res.stream?.getTracks() ?? [];
    const steps = [
      ...tracks.map((track, i) => [`stop track ${i}`, () => track.stop()]),
      ...tracks.map((track, i) => [`remove track ${i} listener`, () => track.removeEventListener("ended", res.onTrackEnded)]),
      ["disconnect mic", () => res.source?.disconnect()],
      ...(res.capture?.cleanupSteps(config.workletStopTimeoutMs) ?? []),
      ["close audio context", () => res.closeContext()],
    ];
    try {
      await runCleanup(steps);
    } finally {
      debug.lastRelease = { contextState: res.ctx.state, trackStates: tracks.map((t) => t.readyState) };
    }
  }

  /**
   * A close function that calls ctx.close() at most once and returns the same
   * promise every time, so closing twice is harmless (a second ctx.close()
   * rejects with InvalidStateError in Chrome).
   * @param {AudioContext} ctx
   * @returns {() => Promise<void>}
   */
  function closeOnce(ctx) {
    let closing = null;
    return () => {
      if (!closing) {
        try {
          closing = ctx.state === "closed" ? Promise.resolve() : Promise.resolve(ctx.close());
        } catch (err) {
          closing = Promise.reject(err);
        }
      }
      return closing;
    };
  }

  const lifecycle = createLifecycle({ acquire, release });

  return {
    start: lifecycle.start,
    stop: lifecycle.stop,
    onBlock(cb) {
      blockListeners.add(cb);
      return () => blockListeners.delete(cb);
    },
    onEnd: lifecycle.onEnd,
    get state() {
      return lifecycle.state;
    },
    get sampleRate() {
      return sampleRate;
    },
    get settings() {
      return settings;
    },
    debug,
  };
}
