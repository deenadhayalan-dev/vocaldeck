// WAV writing and reading for the test tools (recorder panel, diagnose script, tests).
// Pure: no DOM, no Node APIs, so the browser and Node share it. Not used by the apps.
//
// Writing: mono 32-bit float by default, so a recording keeps exactly the samples the
// capture path delivered and the diagnose script sees the same numbers the live page did.
// 16-bit PCM is available for smaller files.
// Reading: PCM 8/16/24/32-bit and float 32/64-bit, WAVE_FORMAT_EXTENSIBLE, any channel
// count, unknown chunks skipped, and an optional LIST/INFO comment (ICMT).

const FORMAT_PCM = 1;
const FORMAT_FLOAT = 3;
const FORMAT_EXTENSIBLE = 0xfffe;

/**
 * @typedef {object} WavData
 * @property {number} sampleRate
 * @property {Float32Array[]} channels One array per channel, values in -1..1.
 * @property {"pcm" | "float"} format
 * @property {number} bitsPerSample
 * @property {string | null} comment The INFO/ICMT text, if any.
 * @property {boolean} truncated The data chunk claimed more bytes than the file holds.
 */

/** @param {string} s */
const ascii = (s) => Array.from(s, (c) => c.charCodeAt(0));

/**
 * Encode mono samples as a WAV file.
 * @param {Float32Array} samples
 * @param {number} sampleRate Whole number of Hz, at least 1.
 * @param {{ format?: "float32" | "pcm16", comment?: string }} [options]
 *   `comment` is stored as INFO/ICMT; it must be plain ASCII.
 * @returns {ArrayBuffer}
 */
export function encodeWav(samples, sampleRate, { format = "float32", comment } = {}) {
  if (!(samples instanceof Float32Array)) throw new TypeError("encodeWav: samples must be a Float32Array");
  if (!Number.isInteger(sampleRate) || sampleRate < 1) throw new TypeError("encodeWav: sampleRate must be a whole number of at least 1");
  if (format !== "float32" && format !== "pcm16") throw new TypeError(`encodeWav: unknown format ${format}`);
  if (comment !== undefined && !/^[\x20-\x7e\n\t]*$/.test(comment)) throw new TypeError("encodeWav: comment must be plain ASCII");
  const bytesPerSample = format === "float32" ? 4 : 2;
  const dataBytes = samples.length * bytesPerSample;
  /** @type {number[]} */
  let info = [];
  if (comment !== undefined) {
    const text = [...ascii(comment), 0]; // NUL-terminated
    const size = text.length;
    if (size % 2) text.push(0); // pad byte, not counted in the chunk size
    info = [...ascii("INFO"), ...ascii("ICMT"), ...u32(size), ...text];
  }
  const listBytes = info.length ? 8 + info.length : 0;
  const total = 12 + 24 + listBytes + 8 + dataBytes + (dataBytes % 2);
  const buf = new ArrayBuffer(total);
  const v = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let at = 0;
  const put = (/** @type {number[]} */ list) => {
    bytes.set(list, at);
    at += list.length;
  };
  put(ascii("RIFF"));
  v.setUint32(at, total - 8, true);
  at += 4;
  put(ascii("WAVE"));
  put(ascii("fmt "));
  v.setUint32(at, 16, true);
  v.setUint16(at + 4, format === "float32" ? FORMAT_FLOAT : FORMAT_PCM, true);
  v.setUint16(at + 6, 1, true);
  v.setUint32(at + 8, sampleRate, true);
  v.setUint32(at + 12, sampleRate * bytesPerSample, true);
  v.setUint16(at + 16, bytesPerSample, true);
  v.setUint16(at + 18, bytesPerSample * 8, true);
  at += 20;
  if (listBytes) {
    put(ascii("LIST"));
    v.setUint32(at, info.length, true);
    at += 4;
    put(info);
  }
  put(ascii("data"));
  v.setUint32(at, dataBytes, true);
  at += 4;
  for (let i = 0; i < samples.length; i++, at += bytesPerSample) {
    if (format === "float32") v.setFloat32(at, samples[i], true);
    else {
      const x = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(at, Math.round(x < 0 ? x * 0x8000 : x * 0x7fff), true);
    }
  }
  return buf;
}

/** @param {number} n */
function u32(n) {
  return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
}

/**
 * Decode a WAV file.
 * @param {ArrayBuffer | Uint8Array} input
 * @returns {WavData}
 * @throws {TypeError} If it isn't a WAV file this reader supports.
 */
export function decodeWav(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (/** @type {number} */ at) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new TypeError("decodeWav: not a RIFF/WAVE file");
  /** @type {{ format: number, channels: number, sampleRate: number, blockAlign: number, bits: number } | null} */
  let fmt = null;
  /** @type {{ start: number, size: number } | null} */
  let data = null;
  /** @type {string | null} */
  let comment = null;
  let truncated = false;
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = tag(at);
    const size = v.getUint32(at + 4, true);
    const body = at + 8;
    if (id === "fmt ") {
      if (size < 16 || body + 16 > bytes.length) throw new TypeError("decodeWav: fmt chunk too short");
      let format = v.getUint16(body, true);
      if (format === FORMAT_EXTENSIBLE) {
        if (size < 40) throw new TypeError("decodeWav: extensible fmt chunk too short");
        format = v.getUint16(body + 24, true); // first two bytes of the sub-format GUID
      }
      fmt = {
        format, channels: v.getUint16(body + 2, true), sampleRate: v.getUint32(body + 4, true),
        blockAlign: v.getUint16(body + 12, true), bits: v.getUint16(body + 14, true),
      };
    } else if (id === "data") {
      const available = bytes.length - body;
      truncated = size > available;
      data = { start: body, size: Math.min(size, available) };
    } else if (id === "LIST" && body + 4 <= bytes.length && tag(body) === "INFO") {
      const end = Math.min(bytes.length, body + size);
      for (let p = body + 4; p + 8 <= end;) {
        const len = v.getUint32(p + 4, true);
        if (tag(p) === "ICMT") {
          const text = bytes.subarray(p + 8, Math.min(end, p + 8 + len));
          const zero = text.indexOf(0);
          comment = String.fromCharCode(...(zero >= 0 ? text.subarray(0, zero) : text));
        }
        p += 8 + len + (len % 2);
      }
    }
    if (id === "data" && truncated) break;
    at = body + size + (size % 2);
  }
  if (!fmt) throw new TypeError("decodeWav: no fmt chunk");
  if (!data) throw new TypeError("decodeWav: no data chunk");
  const { format, channels: count, sampleRate, bits } = fmt;
  if (count < 1) throw new TypeError("decodeWav: no channels");
  if (!(sampleRate > 0)) throw new TypeError("decodeWav: sample rate must be greater than 0");
  const isFloat = format === FORMAT_FLOAT;
  if (!(format === FORMAT_PCM && [8, 16, 24, 32].includes(bits)) && !(isFloat && (bits === 32 || bits === 64))) {
    throw new TypeError(`decodeWav: unsupported format ${format} with ${bits} bits`);
  }
  const width = bits / 8;
  const frameBytes = width * count;
  const frames = Math.floor(data.size / frameBytes);
  const channels = Array.from({ length: count }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < count; c++) {
      const p = data.start + i * frameBytes + c * width;
      let x;
      if (isFloat) x = bits === 32 ? v.getFloat32(p, true) : v.getFloat64(p, true);
      else if (bits === 8) x = (v.getUint8(p) - 128) / 128;
      else if (bits === 16) x = v.getInt16(p, true) / 32768;
      else if (bits === 24) x = (((v.getUint8(p + 2) << 24) | (v.getUint8(p + 1) << 16) | (v.getUint8(p) << 8)) >> 8) / 8388608;
      else x = v.getInt32(p, true) / 2147483648;
      channels[c][i] = x;
    }
  }
  return { sampleRate, channels, format: isFloat ? "float" : "pcm", bitsPerSample: bits, comment, truncated };
}
