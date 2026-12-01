// Start/stop bookkeeping shared by the mic and file sources. Pure: the real work
// is done by the `acquire` and `release` functions passed in.
//
// States: "idle" -> "starting" -> "running" -> "stopping" -> "idle".
//
// - start() calls `acquire` synchronously, so anything acquire creates first
//   (such as an AudioContext) is created inside the click that called start().
// - A second start() while starting or running returns the same promise.
// - stop() while starting cancels the run straight away and goes back to idle.
//   If acquire later delivers a resource anyway (for example the user allows the
//   mic after pressing Stop), it is released at once with reason "cancelled".
// - stop() while running calls `release` once, waits for it, goes back to idle,
//   then fires onEnd(reason) once.
// - If acquire fails, it must clean up whatever it created itself. `release` is
//   only ever called with resources acquire returned.

/** @typedef {"idle" | "starting" | "running" | "stopping"} LifecycleState */

/**
 * @typedef {object} StartResult
 * @property {"started" | "cancelled" | "failed"} status
 * @property {unknown} [error] Why acquire failed ("failed"), or why releasing a
 *   late resource failed ("cancelled").
 */

/**
 * @typedef {object} AcquireContext
 * @property {AbortSignal} signal Aborted when this run is stopped or cancelled.
 *   Acquire can check it between awaits to give up early.
 * @property {(reason: string) => void} end Ends this run from inside, for example
 *   "device-lost" or "error". Does nothing once a newer run has begun.
 */

/**
 * @template R
 * @typedef {object} Lifecycle
 * @property {() => Promise<StartResult>} start
 * @property {(reason?: string) => Promise<void>} stop
 * @property {(cb: (reason: string, releaseError?: unknown) => void) => () => void} onEnd
 *   Returns a function that removes the listener.
 * @property {LifecycleState} state
 */

/**
 * @template R
 * @param {{
 *   acquire: (ctx: AcquireContext) => Promise<R> | R,
 *   release: (resource: R, reason: string) => Promise<void> | void,
 * }} hooks
 * @returns {Lifecycle<R>}
 */
export function createLifecycle({ acquire, release }) {
  /** @type {LifecycleState} */
  let state = "idle";
  /** @type {null | { controller: AbortController, cancelled: boolean, resource?: R, startPromise: Promise<StartResult> }} */
  let run = null;
  /** @type {Promise<void> | null} */
  let stopping = null;
  /** @type {Set<(reason: string, releaseError?: unknown) => void>} */
  const listeners = new Set();

  /** Call release and turn any throw or rejection into a resolved value. */
  function safeRelease(resource, reason) {
    let result;
    try {
      result = release(resource, reason);
    } catch (err) {
      return Promise.resolve({ error: err });
    }
    return Promise.resolve(result).then(() => ({ error: undefined }), (err) => ({ error: err }));
  }

  function emit(reason, releaseError) {
    for (const cb of [...listeners]) {
      try {
        cb(reason, releaseError);
      } catch (err) {
        // One faulty listener must not stop the others or break the lifecycle.
        queueMicrotask(() => { throw err; });
      }
    }
  }

  function start() {
    if (state === "starting" || state === "running") return run.startPromise;
    if (state === "stopping") return stopping.then(() => start());

    const current = { controller: new AbortController(), cancelled: false, resource: undefined, startPromise: undefined };
    run = current;
    state = "starting";

    const ctx = {
      signal: current.controller.signal,
      end: (reason) => {
        if (run === current) stop(reason);
      },
    };
    let acquired;
    try {
      acquired = Promise.resolve(acquire(ctx));
    } catch (err) {
      acquired = Promise.reject(err);
    }

    current.startPromise = acquired.then(
      (resource) => {
        if (current.cancelled) {
          return safeRelease(resource, "cancelled").then(({ error }) =>
            error === undefined ? { status: "cancelled" } : { status: "cancelled", error });
        }
        current.resource = resource;
        state = "running";
        return { status: "started" };
      },
      (error) => {
        if (current.cancelled) return { status: "cancelled" };
        run = null;
        state = "idle";
        return { status: "failed", error };
      },
    );
    return current.startPromise;
  }

  function stop(reason = "stopped") {
    if (state === "idle") return Promise.resolve();
    if (state === "stopping") return stopping;

    const current = run;
    current.controller.abort();
    if (state === "starting") {
      current.cancelled = true;
      run = null;
      state = "idle";
      return Promise.resolve();
    }

    state = "stopping";
    stopping = safeRelease(current.resource, reason).then(({ error }) => {
      run = null;
      stopping = null;
      state = "idle";
      emit(reason, error);
    });
    return stopping;
  }

  return {
    start,
    stop,
    onEnd(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    get state() {
      return state;
    },
  };
}
