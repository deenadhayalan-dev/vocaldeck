import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { runCleanup } from "../../core/input/cleanup.js";

test("runs steps in order and resolves when all succeed", async () => {
  const ran = [];
  await runCleanup([
    ["a", () => ran.push("a")],
    ["b", async () => { await null; ran.push("b"); }],
  ]);
  assert.deepEqual(ran, ["a", "b"]);
});

test("a failing step doesn't skip later ones; the error names the step", async () => {
  const ran = [];
  await assert.rejects(
    runCleanup([
      ["first", () => ran.push(1)],
      ["second", () => { throw new Error("boom"); }],
      ["third", () => ran.push(3)],
    ]),
    (err) => {
      assert.ok(err instanceof AggregateError);
      assert.equal(err.errors.length, 1);
      assert.equal(err.errors[0].message, "second: boom");
      return true;
    },
  );
  assert.deepEqual(ran, [1, 3]);
});

test("property: for any mix of passing, throwing and rejecting steps, every step runs once, in order", async () => {
  const outcome = fc.constantFrom("ok", "throw", "reject", "async-ok");
  await fc.assert(
    fc.asyncProperty(fc.array(outcome, { maxLength: 12 }), async (outcomes) => {
      const ran = [];
      const steps = outcomes.map((o, i) => [`step ${i}`, () => {
        ran.push(i);
        if (o === "throw") throw new Error("x");
        if (o === "reject") return Promise.reject(new Error("x"));
        if (o === "async-ok") return Promise.resolve();
        return undefined;
      }]);
      const failures = outcomes.filter((o) => o === "throw" || o === "reject").length;
      let error;
      await runCleanup(steps).catch((e) => { error = e; });
      assert.deepEqual(ran, outcomes.map((_, i) => i));
      if (failures === 0) assert.equal(error, undefined);
      else assert.equal(error.errors.length, failures);
    }),
  );
});
