// Running cleanup steps so that one failing step can't skip the others.

/**
 * Run every step in order, waiting for each. A step that throws or rejects is
 * recorded and the next step still runs.
 *
 * @param {Array<[name: string, step: () => unknown]>} steps
 * @returns {Promise<void>}
 * @throws {AggregateError} After all steps have run, if any failed. Each error
 *   in `.errors` has the failing step's name in its message.
 */
export async function runCleanup(steps) {
  const errors = [];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (err) {
      errors.push(new Error(`${name}: ${err?.message ?? String(err)}`, { cause: err }));
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, `Cleanup failed: ${errors.map((e) => e.message).join("; ")}`);
  }
}
