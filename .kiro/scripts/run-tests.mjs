// Runs `npm test` for the Stop hook in .kiro/hooks/run-tests.json.
// A Stop hook that exits with 1 starts another agent turn, so any failure this
// script sees (failing tests, npm missing or crashing) exits with 2 instead,
// which leaves the turn finished. If Kiro's hook timeout kills this script,
// it never reaches process.exit, so its exit code is not guaranteed, and
// last-test-run.log is not written for that run.
//
// Every completed run replaces last-test-run.log in the project root with the
// time, the exit codes and the full test output (stdout and stderr together).
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const logPath = fileURLToPath(new URL("../../last-test-run.log", import.meta.url));

// "2>&1" works in both cmd.exe and sh, and keeps stdout and stderr in order.
const result = spawnSync("npm test 2>&1", {
  cwd: root,
  shell: true,
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
});
const output = result.stdout ?? "";
const exitCode = result.status === 0 ? 0 : 2;

process.stdout.write(output);

const header = [
  `time: ${new Date().toISOString()}`,
  `npm test exit code: ${result.status ?? `none (signal ${result.signal})`}`,
  `hook exit code: ${exitCode}`,
  ...(result.error ? [`error: ${result.error.message}`] : []),
  "",
  "",
].join("\n");

try {
  writeFileSync(logPath, header + output, "utf8");
} catch (err) {
  // A log problem must not change the exit code.
  process.stderr.write(`Could not write ${logPath}: ${err.message}\n`);
}

process.exit(exitCode);
