// The capture worklet, run in Node with stand-ins for the AudioWorklet globals.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { CAPTURE_PROCESSOR_NAME } from "../../core/input/capture-node.js";

let registered;

before(async () => {
  globalThis.AudioWorkletProcessor = class {
    constructor() {
      this.posted = [];
      this.port = {
        onmessage: null,
        postMessage: (message, transfer) => this.posted.push({ message, transfer }),
      };
    }
  };
  globalThis.registerProcessor = (name, cls) => { registered = { name, cls }; };
  globalThis.currentFrame = 0;
  await import("../../core/input/capture-worklet.js");
});

const make = () => new registered.cls();
const blocksPosted = (p) => p.posted.filter((x) => x.message.type === "block");

test("registers under the name the main thread uses", () => {
  assert.equal(registered.name, CAPTURE_PROCESSOR_NAME);
});

test("empty input posts nothing and keeps running", () => {
  const p = make();
  assert.equal(p.process([[]]), true);
  assert.equal(p.process([]), true);
  assert.equal(p.posted.length, 0);
});

test("posts copies of every channel, tagged with currentFrame, and transfers them", () => {
  const p = make();
  const left = new Float32Array([0.1, 0.2, 0.3]);
  const right = new Float32Array([-0.1, -0.2, -0.3]);
  globalThis.currentFrame = 384;
  assert.equal(p.process([[left, right]]), true);

  const [{ message, transfer }] = blocksPosted(p);
  assert.equal(message.frame, 384);
  assert.equal(message.channels.length, 2);
  assert.notEqual(message.channels[0], left, "must be a copy, not the browser's array");
  assert.deepEqual(Array.from(message.channels[0]), Array.from(left));
  assert.deepEqual(Array.from(message.channels[1]), Array.from(right));
  assert.deepEqual(transfer, message.channels.map((c) => c.buffer));

  left[0] = 9; // the browser reuses its arrays for the next block
  assert.notEqual(message.channels[0][0], 9);
});

test("uses each block's real length", () => {
  const p = make();
  p.process([[new Float32Array(128)]]);
  p.process([[new Float32Array(256)]]);
  assert.deepEqual(blocksPosted(p).map((x) => x.message.channels[0].length), [128, 256]);
});

test("after stop: posts done once, then returns false and posts no more blocks", () => {
  const p = make();
  p.port.onmessage({ data: { type: "stop" } });
  p.port.onmessage({ data: { type: "stop" } });
  assert.deepEqual(p.posted.map((x) => x.message), [{ type: "done" }]);
  assert.equal(p.process([[new Float32Array(128)]]), false);
  assert.equal(blocksPosted(p).length, 0);
});

test("ignores other messages", () => {
  const p = make();
  p.port.onmessage({ data: { type: "something" } });
  p.port.onmessage({ data: null });
  assert.equal(p.posted.length, 0);
  assert.equal(p.process([[new Float32Array(4)]]), true);
});
