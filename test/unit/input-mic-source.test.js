// The mic source, run in Node against stand-ins for getUserMedia, AudioContext
// and AudioWorkletNode. Real-browser behaviour is checked on test/index.html.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { config } from "../../core/config.js";
import { createMicSource } from "../../core/input/mic-source.js";
import { CAPTURE_PROCESSOR_NAME } from "../../core/input/capture-node.js";
import { describeMicError } from "../../core/input/messages.js";

const flush = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Install fake browser globals.
 * @param {{
 *   gum?: "grant" | "deny" | "manual" | "missing",
 *   fail?: string[],
 *   answerStop?: boolean,
 *   trackEnded?: "at-grant" | "during-setup",
 * }} [opts] `trackEnded` applies to the first stream only.
 */
function setup({ gum = "grant", fail = [], answerStop = true, trackEnded } = {}) {
  const env = { log: [], contexts: [], nodes: [], tracks: [], gumCalls: [], pendingGum: null };
  const step = (name) => {
    env.log.push(name);
    if (fail.includes(name)) throw new Error(`${name} failed`);
  };

  class FakeTrack {
    constructor() {
      this.readyState = "live";
      this.handlers = new Set();
      env.tracks.push(this);
    }
    stop() { step("track.stop"); this.readyState = "ended"; }
    addEventListener(type, fn) { if (type === "ended") this.handlers.add(fn); }
    removeEventListener(type, fn) { step("track.removeEventListener"); this.handlers.delete(fn); }
    getSettings() { return { echoCancellation: false, noiseSuppression: false }; }
    unplug() { this.readyState = "ended"; for (const fn of this.handlers) fn(); }
  }
  const makeStream = () => {
    const tracks = [new FakeTrack()];
    if (trackEnded === "at-grant" && env.tracks.length === 1) tracks[0].unplug();
    return { getTracks: () => tracks, getAudioTracks: () => tracks };
  };

  class FakeAudioContext {
    constructor() {
      env.log.push("new AudioContext");
      this.state = "suspended";
      this.sampleRate = 48000;
      this.destination = { speakers: true };
      this.connections = [];
      this.audioWorklet = {
        addModule: async () => {
          env.log.push("addModule");
          // The mic goes away after the grant but before the ended listener is attached.
          if (trackEnded === "during-setup" && env.contexts.length === 1) env.tracks[0].unplug();
        },
      };
      env.contexts.push(this);
    }
    resume() { env.log.push("ctx.resume"); this.state = "running"; return Promise.resolve(); }
    close() {
      step("ctx.close");
      // Like Chrome: closing a closed context rejects.
      if (this.state === "closed") return Promise.reject(new DOMException("already closed", "InvalidStateError"));
      this.state = "closed";
      return Promise.resolve();
    }
    createMediaStreamSource() {
      const ctx = this;
      return {
        connect(target) { ctx.connections.push(target); },
        disconnect() { step("source.disconnect"); },
      };
    }
  }

  class FakeAudioWorkletNode {
    constructor(ctx, name, options) {
      env.log.push("new AudioWorkletNode");
      this.name = name;
      this.options = options;
      this.onprocessorerror = null;
      const node = this;
      this.port = {
        onmessage: null,
        postMessage(message) {
          env.log.push(`port.postMessage ${message.type}`);
          if (message.type === "stop" && answerStop) {
            queueMicrotask(() => node.port.onmessage?.({ data: { type: "done" } }));
          }
        },
        close() { step("port.close"); },
      };
      env.nodes.push(this);
    }
    connect() { env.log.push("node.connect"); }
    disconnect() { step("node.disconnect"); }
    send(channels, frame = 0) { this.port.onmessage?.({ data: { type: "block", frame, channels } }); }
  }

  const mediaDevices = {
    getUserMedia(constraints) {
      env.log.push("getUserMedia");
      env.gumCalls.push(constraints);
      if (gum === "deny") return Promise.reject(new DOMException("denied", "NotAllowedError"));
      if (gum === "manual") {
        return new Promise((resolve, reject) => {
          env.pendingGum = { grant: () => resolve(makeStream()), deny: () => reject(new DOMException("x", "NotAllowedError")) };
        });
      }
      return Promise.resolve(makeStream());
    },
  };

  globalThis.AudioContext = FakeAudioContext;
  globalThis.AudioWorkletNode = FakeAudioWorkletNode;
  Object.defineProperty(globalThis, "navigator", {
    value: gum === "missing" ? {} : { mediaDevices },
    configurable: true,
    writable: true,
  });
  return env;
}

/** Start a mic source and record its blocks and end events. */
function makeMic() {
  const mic = createMicSource();
  const blocks = [];
  const ends = [];
  mic.onBlock((b) => blocks.push(b));
  mic.onEnd((reason, releaseError) => ends.push({ reason, releaseError }));
  return { mic, blocks, ends };
}

test("creates and resumes the AudioContext before asking for the mic, with plain-false constraints", async () => {
  const env = setup();
  const { mic } = makeMic();
  const started = mic.start();
  assert.deepEqual(env.log.slice(0, 2), ["new AudioContext", "ctx.resume"], "synchronously, inside the click");
  assert.equal((await started).status, "started");
  assert.equal(env.log[2], "getUserMedia");
  assert.equal(env.gumCalls[0], config.micConstraints);
  assert.equal(mic.sampleRate, 48000);
  assert.equal(mic.settings.echoCancellation, false);
});

test("the mic only feeds a worklet with no outputs, never the speakers", async () => {
  const env = setup();
  const { mic } = makeMic();
  await mic.start();
  const [node] = env.nodes;
  assert.equal(node.name, CAPTURE_PROCESSOR_NAME);
  assert.equal(node.options.numberOfOutputs, 0);
  const ctx = env.contexts[0];
  assert.deepEqual(ctx.connections, [node]);
  assert.ok(!ctx.connections.includes(ctx.destination));
  assert.ok(!env.log.includes("node.connect"));
});

test("source files never mention the speakers' node", async () => {
  for (const file of ["mic-source.js", "capture-node.js", "capture-worklet.js"]) {
    const text = await readFile(new URL(`../../core/input/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(text, /destination/, file);
  }
});

test("blocks are mixed to mono and numbered without gaps", async () => {
  const env = setup();
  const { mic, blocks } = makeMic();
  await mic.start();
  env.nodes[0].send([new Float32Array([1, 0.5, 0]), new Float32Array([0, 0.5, 1])], 0);
  env.nodes[0].send([new Float32Array([0.2, 0.2])], 128);
  assert.deepEqual(blocks.map((b) => Array.from(b.samples)), [[0.5, 0.5, 0.5], [Math.fround(0.2), Math.fround(0.2)]]);
  assert.deepEqual(blocks.map((b) => b.startSample), [0, 3]);
  assert.ok(blocks.every((b) => b.sampleRate === 48000));
});

test("stop: mic tracks are stopped first, then everything else is released, once", async () => {
  const env = setup();
  const { mic, ends } = makeMic();
  await mic.start();
  const from = env.log.length;
  await mic.stop();
  await mic.stop();
  const cleanup = env.log.slice(from);
  assert.equal(cleanup[0], "track.stop");
  for (const name of ["track.removeEventListener", "source.disconnect", "port.postMessage stop", "port.close", "node.disconnect", "ctx.close"]) {
    assert.equal(cleanup.filter((x) => x === name).length, 1, name);
  }
  assert.ok(cleanup.indexOf("port.postMessage stop") < cleanup.indexOf("ctx.close"));
  assert.deepEqual(ends, [{ reason: "stopped", releaseError: undefined }]);
  assert.deepEqual(mic.debug.lastRelease, { contextState: "closed", trackStates: ["ended"] });
  assert.equal(mic.state, "idle");
});

test("an error in any cleanup step doesn't skip the others", async () => {
  const failing = ["track.stop", "source.disconnect", "port.close", "node.disconnect", "ctx.close"];
  for (const fail of failing) {
    const env = setup({ fail: [fail] });
    const { mic, ends } = makeMic();
    await mic.start();
    await mic.stop();
    for (const name of failing) assert.ok(env.log.includes(name), `${name} skipped when ${fail} failed`);
    assert.equal(ends.length, 1);
    assert.ok(ends[0].releaseError instanceof AggregateError, fail);
    assert.match(ends[0].releaseError.message, new RegExp(fail.replace(".", "\\.")));
  }
  // All of them failing at once.
  const env = setup({ fail: failing });
  const { mic, ends } = makeMic();
  await mic.start();
  await mic.stop();
  for (const name of failing) assert.ok(env.log.includes(name), name);
  assert.equal(ends[0].releaseError.errors.length, failing.length);
});

test("permission refused: start fails with the blocked message, and the context is closed", async () => {
  const env = setup({ gum: "deny" });
  const { mic, ends } = makeMic();
  const result = await mic.start();
  assert.equal(result.status, "failed");
  assert.equal(describeMicError(result.error).code, "blocked");
  assert.equal(env.contexts[0].state, "closed");
  assert.equal(mic.state, "idle");
  assert.equal(ends.length, 0);
  assert.equal((await mic.start()).status, "failed", "Start can be pressed again");
});

test("no mediaDevices (insecure page): start fails with the insecure message, and the context is closed", async () => {
  const env = setup({ gum: "missing" });
  const { mic } = makeMic();
  const result = await mic.start();
  assert.equal(result.status, "failed");
  assert.equal(describeMicError(result.error).code, "insecure");
  assert.equal(env.contexts[0].state, "closed");
});

test("Stop while the permission prompt is open, then Allow: no track is left running", async () => {
  const env = setup({ gum: "manual" });
  const { mic, blocks, ends } = makeMic();
  const started = mic.start();
  await flush();
  await mic.stop();
  env.pendingGum.grant();
  assert.equal((await started).status, "cancelled");
  assert.deepEqual(env.tracks.map((t) => t.readyState), ["ended"]);
  assert.equal(env.contexts[0].state, "closed");
  assert.equal(env.nodes.length, 0, "no worklet is set up for a cancelled start");
  assert.equal(blocks.length, 0);
  assert.equal(ends.length, 0);
});

test("Stop while the permission prompt is open, then Block: the context is closed", async () => {
  const env = setup({ gum: "manual" });
  const { mic } = makeMic();
  const started = mic.start();
  await flush();
  await mic.stop();
  env.pendingGum.deny();
  assert.equal((await started).status, "cancelled");
  assert.equal(env.contexts[0].state, "closed");
});

test("Start pressed twice asks for the mic once", async () => {
  const env = setup({ gum: "manual" });
  const { mic } = makeMic();
  const a = mic.start();
  const b = mic.start();
  assert.equal(a, b);
  await flush();
  env.pendingGum.grant();
  await a;
  assert.equal(env.gumCalls.length, 1);
  assert.equal(env.contexts.length, 1);
  assert.equal(mic.debug.acquires, 1);
});

test("an unplugged mic ends the run with device-lost and releases everything", async () => {
  const env = setup();
  const { mic, ends } = makeMic();
  await mic.start();
  env.tracks[0].unplug();
  await flush();
  assert.deepEqual(ends.map((e) => e.reason), ["device-lost"]);
  assert.equal(env.contexts[0].state, "closed");
});

test("a worklet processor error ends the run with error and releases everything", async () => {
  const env = setup();
  const { mic, ends } = makeMic();
  await mic.start();
  env.nodes[0].onprocessorerror({ type: "processorerror" });
  await flush();
  assert.deepEqual(ends.map((e) => e.reason), ["error"]);
  assert.equal(env.contexts[0].state, "closed");
  assert.deepEqual(env.tracks.map((t) => t.readyState), ["ended"]);
});

test("a worklet that never confirms stop doesn't block cleanup", async () => {
  const env = setup({ answerStop: false });
  const { mic, ends } = makeMic();
  await mic.start();
  const t0 = performance.now();
  await mic.stop();
  assert.ok(performance.now() - t0 >= config.workletStopTimeoutMs - 20);
  assert.equal(env.contexts[0].state, "closed");
  assert.equal(ends.length, 1);
});

test("no blocks are delivered after stop", async () => {
  const env = setup();
  const { mic, blocks } = makeMic();
  await mic.start();
  const node = env.nodes[0];
  const handler = node.port.onmessage;
  await mic.stop();
  handler({ data: { type: "block", frame: 0, channels: [new Float32Array(4)] } }); // a message already in flight
  assert.equal(blocks.length, 0);
});

const closeCalls = (env) => env.log.filter((x) => x === "ctx.close").length;

test("Stop while the prompt is open closes the context at once, before the prompt is answered", async () => {
  const env = setup({ gum: "manual" });
  const { mic } = makeMic();
  const started = mic.start();
  await flush();
  await mic.stop();
  await flush();
  assert.equal(env.contexts[0].state, "closed", "closed while the prompt is still open");
  assert.equal(closeCalls(env), 1);

  env.pendingGum.grant();
  const result = await started;
  assert.deepEqual(result, { status: "cancelled" }, "no error from closing a second time");
  assert.deepEqual(env.tracks.map((t) => t.readyState), ["ended"]);
  assert.equal(closeCalls(env), 1, "ctx.close is not called again");
});

test("closing twice is harmless: one ctx.close per run, and a context the system already closed is skipped", async () => {
  let env = setup();
  let { mic, ends } = makeMic();
  await mic.start();
  await mic.stop();
  assert.equal(closeCalls(env), 1);
  assert.equal(ends[0].releaseError, undefined);

  env = setup();
  ({ mic, ends } = makeMic());
  await mic.start();
  env.contexts[0].state = "closed"; // e.g. closed by the browser
  await mic.stop();
  assert.equal(closeCalls(env), 0);
  assert.equal(ends[0].releaseError, undefined);
});

test("a normal Stop doesn't close the context early: tracks still stop first", async () => {
  const env = setup();
  const { mic } = makeMic();
  await mic.start();
  const from = env.log.length;
  await mic.stop();
  const cleanup = env.log.slice(from);
  assert.equal(cleanup[0], "track.stop");
  assert.equal(cleanup.at(-1), "ctx.close");
});

for (const when of ["at-grant", "during-setup"]) {
  test(`a track that has ended before the listener is attached (${when}) is a failed start`, async () => {
    const env = setup({ trackEnded: when });
    const { mic, blocks, ends } = makeMic();
    const result = await mic.start();
    assert.equal(result.status, "failed");
    assert.equal(describeMicError(result.error).code, "aborted"); // "The microphone stopped while starting. Try again."
    assert.equal(mic.state, "idle");
    assert.equal(env.contexts[0].state, "closed");
    assert.equal(env.tracks[0].handlers.size, 0, "the ended listener was removed");
    assert.equal(ends.length, 0, "a run that never started fires no onEnd");
    assert.equal(blocks.length, 0);

    assert.equal((await mic.start()).status, "started", "Start works again with a live track");
  });
}
