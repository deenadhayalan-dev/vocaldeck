import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { config } from "../../core/config.js";
import {
  PRIVACY_NOTE,
  INSECURE_CONTEXT_ERROR,
  describeMicError,
  describeFileError,
  describeAppliedSettings,
} from "../../core/input/messages.js";

const MIC_CASES = [
  ["NotAllowedError", "blocked"],
  ["NotFoundError", "no-mic"],
  ["NotReadableError", "mic-busy"],
  ["OverconstrainedError", "unsupported-settings"],
  ["AbortError", "aborted"],
  ["SecurityError", "disabled"],
  [INSECURE_CONTEXT_ERROR, "insecure"],
];

test("each known mic error name maps to its own code", () => {
  for (const [name, code] of MIC_CASES) {
    assert.equal(describeMicError(new DOMException("x", name)).code, code, name);
  }
  assert.equal(new Set(MIC_CASES.map(([, code]) => code)).size, MIC_CASES.length);
  assert.ok(!MIC_CASES.some(([, code]) => code === "unknown"));
});

test("a blocked mic says where to allow it", () => {
  assert.match(describeMicError(new DOMException("denied", "NotAllowedError")).message, /site settings/);
});

test("unknown mic errors get the generic message", () => {
  for (const err of [new Error("boom"), new TypeError("x"), new DOMException("x", "WeirdError"), { name: "toString" }]) {
    assert.equal(describeMicError(err).code, "unknown");
  }
});

test("property: describeMicError never throws and always gives a non-empty message", () => {
  fc.assert(
    fc.property(fc.anything(), (err) => {
      const { code, message } = describeMicError(err);
      assert.equal(typeof code, "string");
      assert.ok(typeof message === "string" && message.trim().length > 0);
    }),
  );
});

test("describeMicError survives a name getter that throws", () => {
  const err = { get name() { throw new Error("no"); } };
  assert.equal(describeMicError(err).code, "unknown");
});

test("file messages show the numbers and the configured caps", () => {
  assert.equal(
    describeFileError("too-big", { bytes: 75.5 * 1024 * 1024 }).message,
    "This file is 75.5 MB. The limit is 50 MB.",
  );
  assert.equal(describeFileError("too-long", { seconds: 412 }).message, "This file is 412 s long. The limit is 300 s.");
  assert.match(describeFileError("needs-section", { seconds: 40 }).message, new RegExp(`Only ${config.maxClipSeconds} s`));
  assert.match(describeFileError("needs-section", { seconds: 40, maxClipSeconds: 20 }).message, /Only 20 s/);
  assert.equal(describeFileError("undecodable").code, "undecodable");
  assert.equal(describeFileError("no-audio").code, "no-audio");
  assert.equal(describeFileError("empty").code, "empty");
  assert.equal(describeFileError("something-else").code, "unknown");
});

test("huge lengths and sizes are shown as numbers, never as Infinity", () => {
  const huge = 1.797693134862316e307; // the counterexample fast-check found: huge * 10 overflows
  assert.equal(
    describeFileError("needs-section", { seconds: huge }).message,
    `This file is ${huge} s long. Only ${config.maxClipSeconds} s can be analysed at a time, so choose where to start.`,
  );
  assert.equal(
    describeFileError("too-long", { seconds: Number.MAX_VALUE }).message,
    `This file is ${Number.MAX_VALUE} s long. The limit is ${config.maxFileSeconds} s.`,
  );
  // Dividing bytes by 1 MiB keeps even the largest double from overflowing, so
  // check the text is clean and the size shown is not below the real size.
  const { message } = describeFileError("too-big", { bytes: Number.MAX_VALUE });
  assert.doesNotMatch(message, /NaN|Infinity|undefined/);
  const shownMB = Number(/^This file is (\S+) MB\. The limit is 50 MB\.$/.exec(message)?.[1]);
  assert.ok(shownMB >= Number.MAX_VALUE / (1024 * 1024), message);
});

test("the file's own size and length are rounded up; caps are not", () => {
  assert.equal(
    describeFileError("needs-section", { seconds: 15.04 }).message,
    "This file is 15.1 s long. Only 15 s can be analysed at a time, so choose where to start.",
  );
  assert.equal(
    describeFileError("too-long", { seconds: 300.01 }).message,
    "This file is 300.1 s long. The limit is 300 s.",
  );
  assert.equal(
    describeFileError("too-big", { bytes: config.maxFileBytes + 1 }).message,
    "This file is 50.1 MB. The limit is 50 MB.",
  );
  // Caps keep rounding to the nearest tenth.
  assert.match(describeFileError("needs-section", { seconds: 40, maxClipSeconds: 15.04 }).message, /Only 15 s/);
  assert.match(describeFileError("too-long", { seconds: 400, maxFileSeconds: 300.04 }).message, /The limit is 300 s\./);
  assert.match(describeFileError("too-big", { bytes: 80 * 1024 * 1024, maxFileBytes: 50.04 * 1024 * 1024 }).message, /The limit is 50 MB\./);
});

test("values already on a tenth are not bumped up", () => {
  assert.match(describeFileError("needs-section", { seconds: 0.3 }).message, /^This file is 0\.3 s long\./); // 0.3 * 10 is 3.0000000000000004
  assert.match(describeFileError("too-long", { seconds: 412 }).message, /^This file is 412 s long\./);
  assert.match(describeFileError("too-big", { bytes: 75.5 * 1024 * 1024 }).message, /^This file is 75\.5 MB\./);
});

test("property: file messages never throw, are never empty and never show NaN, Infinity or undefined", () => {
  const code = fc.oneof(
    fc.constantFrom("empty", "too-big", "too-long", "undecodable", "no-audio", "needs-section"),
    fc.string(),
  );
  const num = fc.oneof(fc.double(), fc.constantFrom(NaN, Infinity, -Infinity, undefined), fc.anything());
  const details = fc.oneof(
    fc.anything(),
    fc.record(
      { bytes: num, seconds: num, maxFileBytes: num, maxFileSeconds: num, maxClipSeconds: num },
      { requiredKeys: [] },
    ),
  );
  fc.assert(
    fc.property(code, details, (c, d) => {
      const { message } = describeFileError(c, d);
      assert.ok(typeof message === "string" && message.trim().length > 0);
      assert.doesNotMatch(message, /NaN|Infinity|undefined/);
    }),
  );
});

test("applied settings: false is off, true is on, missing is unknown", () => {
  assert.deepEqual(
    describeAppliedSettings({ echoCancellation: false, noiseSuppression: true }),
    [
      { name: "echoCancellation", value: "off" },
      { name: "noiseSuppression", value: "on" },
      { name: "autoGainControl", value: "unknown" },
    ],
  );
});

test("property: describeAppliedSettings never throws and only calls a setting off when it is false", () => {
  fc.assert(
    fc.property(fc.anything(), (settings) => {
      const rows = describeAppliedSettings(settings);
      assert.deepEqual(rows.map((r) => r.name), ["echoCancellation", "noiseSuppression", "autoGainControl"]);
      for (const { name, value } of rows) {
        const raw = settings !== null && typeof settings === "object" ? settings[name] : undefined;
        assert.equal(value, raw === true ? "on" : raw === false ? "off" : "unknown");
      }
    }),
  );
});

test("the privacy note says audio stays on the device", () => {
  assert.match(PRIVACY_NOTE, /stays on this device/);
  assert.match(PRIVACY_NOTE, /never sent/);
});
