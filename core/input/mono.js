// Mixing to mono: a pure function shared by the mic and file sources.

/**
 * Average several channels into one.
 *
 * A single channel is returned as-is (the same array, not a copy).
 * The sum is taken in double precision before being stored as 32-bit floats.
 *
 * @param {Float32Array[]} channels One array per channel, all the same length.
 * @returns {Float32Array}
 * @throws {TypeError} If there are no channels, a channel isn't a Float32Array,
 *   or the channels differ in length.
 */
export function mixToMono(channels) {
  if (!Array.isArray(channels) || channels.length === 0) {
    throw new TypeError("mixToMono needs at least one channel");
  }
  const length = channels[0]?.length;
  for (const channel of channels) {
    if (!(channel instanceof Float32Array)) {
      throw new TypeError("mixToMono: every channel must be a Float32Array");
    }
    if (channel.length !== length) {
      throw new TypeError("mixToMono: channels differ in length");
    }
  }
  if (channels.length === 1) return channels[0];

  const count = channels.length;
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    // Start from the first channel, not 0: 0 + -0 is +0, which would turn
    // identical -0 channels into +0.
    let sum = channels[0][i];
    for (let c = 1; c < count; c++) sum += channels[c][i];
    out[i] = sum / count;
  }
  return out;
}
