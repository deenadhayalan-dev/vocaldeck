// User-facing messages for the input layer. Pure: no DOM, no audio.
import { config } from "../config.js";

/** Shown next to the Start mic button, where the mic is requested. */
export const PRIVACY_NOTE = "Audio stays on this device and is never sent anywhere.";

/**
 * Error name the mic source uses when `navigator.mediaDevices` is missing,
 * which happens on pages that aren't secure (not https:// or localhost).
 */
export const INSECURE_CONTEXT_ERROR = "InsecureContextError";

/**
 * @typedef {object} Message
 * @property {string} code Stable code for tests and the debug panel.
 * @property {string} message Plain-English text for the user.
 */

/** @type {Record<string, Message>} getUserMedia error names (per MDN) and our own. */
const MIC_ERRORS = {
  NotAllowedError: {
    code: "blocked",
    message: "Microphone access is blocked. Allow it in the site settings next to the address bar, then try again.",
  },
  NotFoundError: { code: "no-mic", message: "No microphone was found. Connect one and try again." },
  NotReadableError: {
    code: "mic-busy",
    message: "The microphone couldn't be opened. Another app may be using it, or the system blocked it.",
  },
  OverconstrainedError: {
    code: "unsupported-settings",
    message: "This microphone doesn't support the requested settings.",
  },
  AbortError: { code: "aborted", message: "The microphone stopped while starting. Try again." },
  SecurityError: { code: "disabled", message: "The browser has turned off microphone use for this page." },
  [INSECURE_CONTEXT_ERROR]: {
    code: "insecure",
    message: "The microphone only works on a secure page (https:// or localhost).",
  },
};

const UNKNOWN_MIC_ERROR = { code: "unknown", message: "Couldn't start the microphone. Try again, or reload the page." };

/**
 * Turn a getUserMedia (or mic start-up) error into a message. Never throws.
 * @param {unknown} err
 * @returns {Message}
 */
export function describeMicError(err) {
  let name;
  try {
    name = typeof err === "object" && err !== null ? err.name : undefined;
  } catch {
    name = undefined;
  }
  const known = typeof name === "string" && Object.hasOwn(MIC_ERRORS, name) ? MIC_ERRORS[name] : UNKNOWN_MIC_ERROR;
  return { ...known };
}

/**
 * @typedef {object} FileErrorDetails
 * @property {number} [bytes] File size.
 * @property {number} [seconds] File length.
 * @property {number} [maxFileBytes] Defaults to config.
 * @property {number} [maxFileSeconds] Defaults to config.
 * @property {number} [maxClipSeconds] Defaults to config.
 */

/**
 * Turn a file problem into a message. Never throws. Numbers that are missing or
 * not finite are left out of the text rather than shown as "NaN".
 * @param {"empty" | "too-big" | "too-long" | "undecodable" | "no-audio" | "needs-section" | string} code
 * @param {FileErrorDetails} [details]
 * @returns {Message}
 */
export function describeFileError(code, details) {
  const d = details && typeof details === "object" ? details : {};
  const maxBytes = pick(d.maxFileBytes, config.maxFileBytes);
  const maxSeconds = pick(d.maxFileSeconds, config.maxFileSeconds);
  const maxClip = pick(d.maxClipSeconds, config.maxClipSeconds);
  const bytes = finite(d.bytes);
  const seconds = finite(d.seconds);

  switch (code) {
    case "empty":
      return { code, message: "This file is empty." };
    case "too-big":
      return {
        code,
        message: bytes === undefined
          ? `This file is larger than the ${megabytes(maxBytes, "nearest")} limit.`
          : `This file is ${megabytes(bytes, "up")}. The limit is ${megabytes(maxBytes, "nearest")}.`,
      };
    case "too-long":
      return {
        code,
        message: seconds === undefined
          ? `This file is longer than the ${secondsText(maxSeconds, "nearest")} limit.`
          : `This file is ${secondsText(seconds, "up")} long. The limit is ${secondsText(maxSeconds, "nearest")}.`,
      };
    case "undecodable":
      return { code, message: "Couldn't read this file as audio. Try another file, such as WAV or MP3." };
    case "no-audio":
      return { code, message: "This file has no audio in it." };
    case "needs-section":
      return {
        code,
        message: (seconds === undefined ? "This file is long." : `This file is ${secondsText(seconds, "up")} long.`) +
          ` Only ${secondsText(maxClip, "nearest")} can be analysed at a time, so choose where to start.`,
      };
    default:
      return { code: "unknown", message: "Couldn't use this file." };
  }
}

const SETTING_NAMES = /** @type {const} */ (["echoCancellation", "noiseSuppression", "autoGainControl"]);

/**
 * Label the processing settings the browser really applied, from `track.getSettings()`.
 * A setting that is missing (or not a boolean) is "unknown", never "off". Never throws.
 * @param {unknown} settings
 * @returns {{ name: string, value: "on" | "off" | "unknown" }[]}
 */
export function describeAppliedSettings(settings) {
  return SETTING_NAMES.map((name) => {
    let value;
    try {
      value = settings !== null && typeof settings === "object" ? settings[name] : undefined;
    } catch {
      value = undefined;
    }
    return { name, value: value === true ? "on" : value === false ? "off" : "unknown" };
  });
}

/** @param {unknown} n @returns {number | undefined} */
function finite(n) {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** @param {unknown} n @param {number} fallback */
function pick(n, fallback) {
  return finite(n) ?? fallback;
}

/**
 * Show a number with at most one decimal place (no trailing ".0").
 *
 * "nearest" is used for caps. "up" is used for the file's own size and length,
 * so a 15.04 s file reads "15.1 s", not "15 s", next to a 15 s limit. Rounding
 * up never shows a number below the real one.
 *
 * If rounding would overflow (n * 10 is past the largest double) or can't be
 * represented, the number is shown as it is instead of as "Infinity".
 *
 * @param {number} n Finite, at least 0.
 * @param {"nearest" | "up"} mode
 */
function short(n, mode) {
  let tenths = Math.round(n * 10);
  // Compare against n itself rather than using Math.ceil(n * 10): n * 10 can
  // land just above a whole number (0.3 * 10 is 3.0000000000000004).
  if (mode === "up" && tenths / 10 < n) tenths += 1;
  const shown = tenths / 10;
  const ok = Number.isFinite(shown) && (mode !== "up" || shown >= n);
  return String(ok ? shown : n);
}

/** @param {number} bytes @param {"nearest" | "up"} mode */
function megabytes(bytes, mode) {
  return `${short(bytes / (1024 * 1024), mode)} MB`;
}

/** @param {number} seconds @param {"nearest" | "up"} mode */
function secondsText(seconds, mode) {
  return `${short(seconds, mode)} s`;
}
