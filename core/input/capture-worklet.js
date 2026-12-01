// AudioWorklet processor: copies each input block and posts it to the main
// thread. It does no mixing and no analysis.
//
// Messages posted:  { type: "block", frame, channels }  and  { type: "done" }.
// Messages handled: { type: "stop" }.
//
// The name below must match CAPTURE_PROCESSOR_NAME in capture-node.js. It is
// repeated so this worklet loads no other files; a Node test checks they match.

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.stopped = false;
    this.port.onmessage = (event) => {
      if (event.data?.type === "stop" && !this.stopped) {
        this.stopped = true;
        this.port.postMessage({ type: "done" });
      }
    };
  }

  /** @param {Float32Array[][]} inputs */
  process(inputs) {
    if (this.stopped) return false;
    const input = inputs[0];
    // No active source connected (yet): nothing to forward, but keep running.
    if (!input || input.length === 0) return true;
    // Copy: the browser reuses these arrays for the next block. Read each
    // channel's real length, since block size may change in future.
    const channels = input.map((channel) => channel.slice());
    this.port.postMessage(
      { type: "block", frame: currentFrame, channels },
      channels.map((channel) => channel.buffer),
    );
    return true;
  }
}

registerProcessor("vocaldeck-capture", CaptureProcessor);
