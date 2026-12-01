import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { createLifecycle } from "../../core/input/source-lifecycle.js";

/** Let every pending promise callback run. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

/**
 * A lifecycle whose acquire and release calls stay pending until the test
 * settles them, so any order of events can be played out.
 */
function harness() {
  const acquires = []; // { resolve, reject, end, signal, settled }
  const releases = []; // { resource, reason, finish, done }
  const live = new Set(); // resources acquired and not yet released
  const acquired = [];
  const releaseCount = new Map();
  const ends = [];
  let nextResource = 1;

  const lc = createLifecycle({
    acquire: ({ signal, end }) =>
      new Promise((resolve, reject) => {
        const entry = { signal, end, settled: false };
        entry.resolve = () => {
          entry.settled = true;
          const resource = { id: nextResource++ };
          acquired.push(resource);
          live.add(resource);
          resolve(resource);
        };
        entry.reject = () => {
          entry.settled = true;
          reject(new Error("acquire failed"));
        };
        acquires.push(entry);
      }),
    release: (resource, reason) => {
      releaseCount.set(resource, (releaseCount.get(resource) ?? 0) + 1);
      live.delete(resource);
      return new Promise((resolve, reject) => {
        const entry = { resource, reason, done: false };
        entry.finish = (fail) => {
          entry.done = true;
          if (fail) reject(new Error("release failed"));
          else resolve();
        };
        releases.push(entry);
      });
    },
  });
  lc.onEnd((reason, releaseError) => ends.push({ reason, releaseError }));
  return { lc, acquires, releases, live, acquired, releaseCount, ends };
}

const pending = (list, done) => list.filter((e) => !e[done]);

test("start calls acquire synchronously, inside the caller's click", () => {
  let called = false;
  const lc = createLifecycle({ acquire: () => { called = true; return new Promise(() => {}); }, release: () => {} });
  lc.start();
  assert.equal(called, true);
  assert.equal(lc.state, "starting");
});

test("a second start while starting returns the same promise and acquires once", async () => {
  const h = harness();
  const a = h.lc.start();
  const b = h.lc.start();
  assert.equal(a, b);
  assert.equal(h.acquires.length, 1);
  h.acquires[0].resolve();
  assert.deepEqual(await a, { status: "started" });
  assert.equal(h.lc.start(), a, "start while running returns the same promise too");
});

test("stop while starting: the late resource is released at once and start reports cancelled", async () => {
  const h = harness();
  const started = h.lc.start();
  await h.lc.stop();
  assert.equal(h.lc.state, "idle");
  assert.equal(h.acquires[0].signal.aborted, true);
  h.acquires[0].resolve(); // e.g. the user clicks Allow after pressing Stop
  await flush();
  assert.equal(h.live.size, 0);
  assert.equal(h.releases[0].reason, "cancelled");
  h.releases[0].finish();
  assert.deepEqual(await started, { status: "cancelled" });
  assert.equal(h.ends.length, 0, "a run that never started doesn't fire onEnd");
});

test("stop while running releases once, then fires onEnd once with the reason", async () => {
  const h = harness();
  const started = h.lc.start();
  h.acquires[0].resolve();
  await started;
  const s1 = h.lc.stop();
  const s2 = h.lc.stop("ignored");
  assert.equal(s1, s2);
  assert.equal(h.lc.state, "stopping");
  assert.equal(h.ends.length, 0, "onEnd waits until release has finished");
  h.releases[0].finish();
  await s1;
  assert.equal(h.lc.state, "idle");
  assert.deepEqual(h.ends, [{ reason: "stopped", releaseError: undefined }]);
  assert.equal(h.releaseCount.get(h.acquired[0]), 1);
});

test("a failed acquire goes back to idle, and start works again", async () => {
  const h = harness();
  const first = h.lc.start();
  h.acquires[0].reject();
  const result = await first;
  assert.equal(result.status, "failed");
  assert.match(String(result.error), /acquire failed/);
  assert.equal(h.lc.state, "idle");
  const second = h.lc.start();
  assert.notEqual(second, first);
  h.acquires[1].resolve();
  assert.deepEqual(await second, { status: "started" });
});

test("acquire that throws synchronously counts as failed", async () => {
  const lc = createLifecycle({ acquire: () => { throw new Error("sync"); }, release: () => {} });
  assert.equal((await lc.start()).status, "failed");
  assert.equal(lc.state, "idle");
});

test("end() from the resource stops its own run; a stale end() does nothing", async () => {
  const h = harness();
  let started = h.lc.start();
  h.acquires[0].resolve();
  await started;
  h.acquires[0].end("device-lost");
  h.releases[0].finish();
  await flush();
  assert.deepEqual(h.ends.map((e) => e.reason), ["device-lost"]);

  started = h.lc.start();
  h.acquires[1].resolve();
  await started;
  h.acquires[0].end("error"); // from the old run
  await flush();
  assert.equal(h.lc.state, "running");
});

test("a release that fails still ends the run and reports the error", async () => {
  const h = harness();
  const started = h.lc.start();
  h.acquires[0].resolve();
  await started;
  const stopped = h.lc.stop("error");
  h.releases[0].finish(true);
  await stopped;
  assert.equal(h.lc.state, "idle");
  assert.equal(h.ends.length, 1);
  assert.equal(h.ends[0].reason, "error");
  assert.match(String(h.ends[0].releaseError), /release failed/);
});

test("start while stopping waits for the release, then starts a new run", async () => {
  const h = harness();
  const first = h.lc.start();
  h.acquires[0].resolve();
  await first;
  h.lc.stop();
  const second = h.lc.start();
  await flush();
  assert.equal(h.acquires.length, 1, "no new acquire until the old release is done");
  h.releases[0].finish();
  await flush();
  assert.equal(h.acquires.length, 2);
  h.acquires[1].resolve();
  assert.deepEqual(await second, { status: "started" });
});

// Random sequences of user actions and device events, in any order.
const action = fc.oneof(
  fc.constant({ type: "start" }),
  fc.record({ type: fc.constant("stop"), reason: fc.constantFrom("stopped", "limit", "ended") }),
  fc.record({ type: fc.constant("resolve"), pick: fc.nat() }),
  fc.record({ type: fc.constant("reject"), pick: fc.nat() }),
  fc.record({ type: fc.constant("end"), pick: fc.nat(), reason: fc.constantFrom("device-lost", "error") }),
  fc.record({ type: fc.constant("finishRelease"), pick: fc.nat(), fail: fc.boolean() }),
);

test("property: any order of starts, stops, grants, refusals and device events leaks nothing", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(action, { maxLength: 40 }), async (actions) => {
      const h = harness();
      const results = [];
      const track = (p) => p.then((r) => results.push(r));

      const check = () => {
        assert.ok(h.live.size <= 1, `${h.live.size} resources held at once`);
        assert.equal(h.live.size, h.lc.state === "running" ? 1 : 0, `state ${h.lc.state} with ${h.live.size} held`);
        for (const [, n] of h.releaseCount) assert.equal(n, 1, "a resource was released twice");
        const started = new Set(results.filter((r) => r.status === "started"));
        assert.ok(h.ends.length <= started.size, "onEnd fired more often than runs started");
      };

      for (const a of actions) {
        if (a.type === "start") track(h.lc.start());
        else if (a.type === "stop") h.lc.stop(a.reason);
        else if (a.type === "end") h.acquires.length && h.acquires[a.pick % h.acquires.length].end(a.reason);
        else if (a.type === "finishRelease") {
          const open = pending(h.releases, "done");
          if (open.length) open[a.pick % open.length].finish(a.fail);
        } else {
          const open = pending(h.acquires, "settled");
          if (open.length) open[a.pick % open.length][a.type]();
        }
        await flush();
        check();
      }

      // Clean up: grant every open request, finish every release, stop.
      for (let round = 0; round < 10; round++) {
        for (const e of pending(h.acquires, "settled")) e.resolve();
        await flush();
        h.lc.stop();
        for (const e of pending(h.releases, "done")) e.finish(false);
        await flush();
        check();
      }

      assert.equal(h.lc.state, "idle");
      assert.equal(h.live.size, 0);
      assert.equal(pending(h.acquires, "settled").length, 0);
      assert.equal(pending(h.releases, "done").length, 0);
      for (const r of h.acquired) assert.equal(h.releaseCount.get(r), 1, `resource ${r.id} not released exactly once`);
      const startCalls = actions.filter((a) => a.type === "start").length;
      assert.equal(results.length, startCalls, "every start() call settled");
      const started = new Set(results.filter((r) => r.status === "started"));
      assert.equal(h.ends.length, started.size, "onEnd fired exactly once per run that started");
    }),
    { numRuns: 300 },
  );
});
