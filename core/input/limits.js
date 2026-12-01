// File size and length checks. Pure: callers pass in the numbers they have.
import { config } from "../config.js";

/**
 * @typedef {object} SizeCheck
 * @property {boolean} ok
 * @property {"ok" | "empty" | "too-big"} code
 */

/**
 * @typedef {object} DurationCheck
 * @property {boolean} ok False only for "too-long".
 * @property {"ok" | "needs-section" | "unknown" | "too-long"} code
 *   - "ok": no longer than maxClipSeconds.
 *   - "needs-section": longer than maxClipSeconds but within maxFileSeconds; the user picks a start.
 *   - "unknown": not a finite, non-negative number (e.g. NaN or Infinity from metadata); skip this check.
 *   - "too-long": longer than maxFileSeconds.
 */

/**
 * Check a file's size in bytes before reading it.
 * @param {number} bytes Whole number, at least 0 (as `File.size`).
 * @param {Pick<import("../config.js").Config, "maxFileBytes">} [cfg=config]
 * @returns {SizeCheck}
 * @throws {TypeError} If `bytes` isn't a whole number of at least 0.
 */
export function checkFileSize(bytes, cfg = config) {
  if (!Number.isInteger(bytes) || bytes < 0) {
    throw new TypeError("checkFileSize: bytes must be a whole number of at least 0");
  }
  if (bytes === 0) return { ok: false, code: "empty" };
  if (bytes > cfg.maxFileBytes) return { ok: false, code: "too-big" };
  return { ok: true, code: "ok" };
}

/**
 * Check a length in seconds, from metadata or after decoding.
 * @param {unknown} seconds
 * @param {Pick<import("../config.js").Config, "maxClipSeconds" | "maxFileSeconds">} [cfg=config]
 * @returns {DurationCheck}
 */
export function checkDuration(seconds, cfg = config) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
    return { ok: true, code: "unknown" };
  }
  if (seconds > cfg.maxFileSeconds) return { ok: false, code: "too-long" };
  if (seconds > cfg.maxClipSeconds) return { ok: true, code: "needs-section" };
  return { ok: true, code: "ok" };
}
