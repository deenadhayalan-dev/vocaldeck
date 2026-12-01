// WAV writing and reading (test/wav.js), used by the recorder panel and the diagnose script.
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { encodeWav, decodeWav } from "../wav.js";
import { analyse, tone, noise, mix, VOICE_HARMONICS } from "./synth.js";

const f32 = (list) => Float32Array.from(list);
const tag = (buf, at) => String.fromCharCode(...new Uint8Array(buf, at, 4));

/** Build a WAV by hand from chunks, for formats encodeWav doesn't write. */
function handmade(chunks) {
  const parts = chunks.map(([id, body]) => {
    const pad = body.length % 2;
    const out = new Uint8Array(8 + body.length + pad);
    out.set([...id].map((c) => c.charCodeAt(0)), 0);
    new DataView(out.buffer).setUint32(4, body.length, true);
    out.set(body, 8);
    return out;
  });
  const size = 4 + parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(8 + size);
  out.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0);
  new DataView(out.buffer).setUint32(4, size, true);
  out.set([..."WAVE"].map((c) => c.charCodeAt(0)), 8);
  let at = 12;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A fmt chunk body. */
function fmtBody(format, channels, sampleRate, bits, extensibleSub = null) {
  const width = bits / 8;
  const body = new Uint8Array(extensibleSub === null ? 16 : 40);
  const v = new DataView(body.buffer);
  v.setUint16(0, extensibleSub === null ? format : 0xfffe, true);
  v.setUint16(2, channels, true);
  v.setUint32(4, sampleRate, true);
  v.setUint32(8, sampleRate * width * channels, true);
  v.setUint16(12, width * channels, true);
  v.setUint16(14, bits, true);
  if (extensibleSub !== null) {
    v.setUint16(16, 22, true);
    v.setUint16(18, bits, true);
    v.setUint16(24, extensibleSub, true);
  }
  return body;
}

test("float32 round trip keeps every sample exactly, at 44.1 and 48 kHz", () => {
  for (const sr of [44100, 48000]) {
    const x = f32([0, -0, 1, -1, 0.5, -0.25, 1e-7, 0.123456789, -0.999]);
    const back = decodeWav(encodeWav(x, sr));
    assert.equal(back.sampleRate, sr);
    assert.equal(back.format, "float");
    assert.equal(back.bitsPerSample, 32);
    assert.equal(back.channels.length, 1);
    assert.deepEqual(back.channels[0], x);
    assert.equal(back.comment, null);
    assert.equal(back.truncated, false);
  }
});

test("property: float32 round trip is exact for any samples and length, including empty", () => {
  fc.assert(fc.property(
    fc.float32Array({ noNaN: true, noDefaultInfinity: true, minLength: 0, maxLength: 500 }),
    fc.constantFrom(8000, 22050, 44100, 48000, 96000),
    (x, sr) => {
      const back = decodeWav(encodeWav(x, sr));
      assert.equal(back.sampleRate, sr);
      assert.deepEqual(back.channels[0], x);
    },
  ), { numRuns: 200 });
});

test("property: pcm16 round trip is within two steps and clips to -1..1", () => {
  fc.assert(fc.property(fc.float32Array({ noNaN: true, min: -2, max: 2, maxLength: 300 }), (x) => {
    const back = decodeWav(encodeWav(x, 48000, { format: "pcm16" }));
    assert.equal(back.format, "pcm");
    assert.equal(back.bitsPerSample, 16);
    back.channels[0].forEach((y, i) => // Positive values scale by 32767 and read back over 32768, so up to ~1.5 steps near full scale.
    assert.ok(Math.abs(y - Math.max(-1, Math.min(1, x[i]))) <= 2 / 32768, `${x[i]} -> ${y}`));
  }), { numRuns: 200 });
});

test("the header is standard: RIFF size, fmt, data size, even chunk sizes", () => {
  const x = f32([0.1, 0.2, 0.3]);
  const buf = encodeWav(x, 48000);
  const v = new DataView(buf);
  assert.equal(tag(buf, 0), "RIFF");
  assert.equal(v.getUint32(4, true), buf.byteLength - 8);
  assert.equal(tag(buf, 8), "WAVE");
  assert.equal(tag(buf, 12), "fmt ");
  assert.equal(v.getUint16(20, true), 3, "IEEE float");
  assert.equal(v.getUint16(22, true), 1, "mono");
  assert.equal(v.getUint32(24, true), 48000);
  assert.equal(v.getUint32(28, true), 48000 * 4, "byte rate");
  assert.equal(tag(buf, 36), "data");
  assert.equal(v.getUint32(40, true), 12);
  assert.equal(buf.byteLength, 44 + 12);
  const odd = encodeWav(f32([0.1, 0.2, 0.3]), 8000, { format: "pcm16" });
  assert.equal(new DataView(odd).getUint32(40, true), 6);
  const oddLength = encodeWav(f32([0.1]), 8000, { format: "pcm16" });
  assert.equal(oddLength.byteLength % 2, 0, "data chunk padded to an even length");
});

test("the comment (applied mic settings) round-trips, for odd and even lengths", () => {
  for (const comment of ["", "a", "ab", "noiseSuppression off, autoGainControl unknown, track sampleRate 48000"]) {
    const x = f32([0.25, -0.5]);
    const back = decodeWav(encodeWav(x, 48000, { comment }));
    assert.equal(back.comment, comment);
    assert.deepEqual(back.channels[0], x, "samples still read correctly after the LIST chunk");
  }
  assert.throws(() => encodeWav(f32([0]), 48000, { comment: "héllo" }), TypeError);
});

test("reads PCM 8, 16, 24 and 32-bit, float 64-bit, and the extensible header", () => {
  const values = [0, 0.5, -0.5, -1];
  const cases = [
    [1, 8, (v, p, x) => v.setUint8(p, Math.round(x * 128 + 128) > 255 ? 255 : Math.round(x * 128 + 128)), 1 / 128],
    [1, 16, (v, p, x) => v.setInt16(p, Math.round(x * 32768) > 32767 ? 32767 : Math.round(x * 32768), true), 1 / 32768],
    [1, 24, (v, p, x) => {
      const n = Math.max(-8388608, Math.min(8388607, Math.round(x * 8388608)));
      v.setUint8(p, n & 0xff);
      v.setUint8(p + 1, (n >> 8) & 0xff);
      v.setUint8(p + 2, (n >> 16) & 0xff);
    }, 1 / 8388608],
    [1, 32, (v, p, x) => v.setInt32(p, Math.max(-2147483648, Math.min(2147483647, Math.round(x * 2147483648))), true), 1e-9],
    [3, 64, (v, p, x) => v.setFloat64(p, x, true), 0],
  ];
  for (const [format, bits, write, tol] of cases) {
    for (const extensible of [false, true]) {
      const body = new Uint8Array(values.length * (bits / 8));
      const v = new DataView(body.buffer);
      values.forEach((x, i) => write(v, i * (bits / 8), x));
      const wav = handmade([["fmt ", fmtBody(format, 1, 44100, bits, extensible ? format : null)], ["data", body]]);
      const back = decodeWav(wav);
      assert.equal(back.bitsPerSample, bits);
      back.channels[0].forEach((y, i) => assert.ok(Math.abs(y - values[i]) <= tol, `${bits}-bit ${extensible ? "ext" : ""}: ${values[i]} -> ${y}`));
    }
  }
});

test("reads several channels, skips unknown chunks (odd sizes padded), and reads a Uint8Array view", () => {
  const body = new Uint8Array(3 * 2 * 2);
  const v = new DataView(body.buffer);
  [[1000, -1000], [2000, -2000], [3000, -3000]].forEach(([l, r], i) => {
    v.setInt16(i * 4, l, true);
    v.setInt16(i * 4 + 2, r, true);
  });
  const wav = handmade([["JUNK", new Uint8Array(3)], ["fmt ", fmtBody(1, 2, 48000, 16)], ["bext", new Uint8Array(5)], ["data", body]]);
  const padded = new Uint8Array(wav.length + 7);
  padded.set(wav, 3);
  const back = decodeWav(padded.subarray(3, 3 + wav.length));
  assert.equal(back.channels.length, 2);
  assert.deepEqual(Array.from(back.channels[0], (x) => Math.round(x * 32768)), [1000, 2000, 3000]);
  assert.deepEqual(Array.from(back.channels[1], (x) => Math.round(x * 32768)), [-1000, -2000, -3000]);
});

test("a data chunk that claims more than the file holds is read as far as it goes and flagged", () => {
  const buf = new Uint8Array(encodeWav(f32([0.1, 0.2, 0.3, 0.4]), 48000));
  new DataView(buf.buffer).setUint32(40, 0xffffffff, true); // as some streaming recorders write
  const back = decodeWav(buf.subarray(0, buf.length - 2)); // and the last sample cut in half
  assert.equal(back.truncated, true);
  assert.deepEqual(back.channels[0], f32([0.1, 0.2, 0.3]));
});

test("rejects what it can't read", () => {
  assert.throws(() => decodeWav(new Uint8Array(4)), TypeError);
  assert.throws(() => decodeWav(new TextEncoder().encode("RIFF\0\0\0\0AVI LIST")), TypeError);
  assert.throws(() => decodeWav(handmade([["data", new Uint8Array(4)]])), /no fmt/);
  assert.throws(() => decodeWav(handmade([["fmt ", fmtBody(1, 1, 8000, 16)]])), /no data/);
  assert.throws(() => decodeWav(handmade([["fmt ", fmtBody(2, 1, 8000, 4)], ["data", new Uint8Array(4)]])), /unsupported/);
  assert.throws(() => encodeWav([0.1], 48000), TypeError);
  assert.throws(() => encodeWav(f32([0]), 44100.5), TypeError);
  assert.throws(() => encodeWav(f32([0]), 48000, { format: "mp3" }), TypeError);
});

test("a float32 WAV gives exactly the same signal-layer readings as the samples it came from", () => {
  const sr = 48000;
  const x = mix(tone(120, sr, 1, -22, VOICE_HARMONICS), noise(sr, 1, -31, 3, "brown"));
  const back = decodeWav(encodeWav(x, sr));
  assert.deepEqual(analyse(back.channels[0], sr).readings, analyse(x, sr).readings);
});
