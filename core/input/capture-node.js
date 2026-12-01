// Main-thread side of the capture worklet, shared by the mic source and (later)
// real-time file playback.
//
// The node has one input and no outputs, so nothing sent into it can reach the
// speakers.

/** Must match the name registered in capture-worklet.js. */
export const CAPTURE_PROCESSOR_NAME = "vocaldeck-capture";

const MODULE_URL = new URL("./capture-worklet.js", import.meta.url);

/** One addModule per AudioContext. @type {WeakMap<BaseAudioContext, Promise<void>>} */
const loaded = new WeakMap();

/**
 * @typedef {object} CaptureMessage
 * @property {number} frame Context frame of the block's first sample.
 * @property {Float32Array[]} channels One copy per input channel.
 */

/**
 * @typedef {object} CaptureNode
 * @property {AudioWorkletNode} node Connect sources to this.
 * @property {(timeoutMs: number) => Array<[string, () => unknown]>} cleanupSteps
 *   Steps for runCleanup: ask the worklet to stop and wait for it (up to
 *   timeoutMs), then close the port and disconnect the node.
 */

/**
 * Load the worklet module (once per context) and create a capture node.
 * @param {BaseAudioContext} ctx
 * @param {{ onBlock: (msg: CaptureMessage) => void, onError: (event: Event) => void }} handlers
 *   `onError` is called on a processorerror event, after which the processor outputs nothing.
 * @returns {Promise<CaptureNode>}
 */
export async function createCaptureNode(ctx, { onBlock, onError }) {
  if (!loaded.has(ctx)) loaded.set(ctx, ctx.audioWorklet.addModule(MODULE_URL));
  await loaded.get(ctx);

  const node = new AudioWorkletNode(ctx, CAPTURE_PROCESSOR_NAME, { numberOfInputs: 1, numberOfOutputs: 0 });
  /** @type {() => void} */
  let markDone = () => {};
  const done = new Promise((resolve) => { markDone = resolve; });

  node.port.onmessage = (event) => {
    const data = event.data;
    if (data?.type === "block") onBlock(data);
    else if (data?.type === "done") markDone();
  };
  node.onprocessorerror = onError;

  return {
    node,
    cleanupSteps: (timeoutMs) => [
      ["stop worklet", () => {
        node.port.postMessage({ type: "stop" });
        let timer;
        const timeout = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); });
        return Promise.race([done, timeout]).finally(() => clearTimeout(timer));
      }],
      ["close worklet port", () => {
        node.port.onmessage = null;
        node.port.close();
      }],
      ["disconnect worklet", () => {
        node.onprocessorerror = null;
        node.disconnect();
      }],
    ],
  };
}
