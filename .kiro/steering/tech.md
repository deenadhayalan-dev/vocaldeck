# Tech

## Stack
- Plain JavaScript ES modules. No build step, no framework, no TypeScript.
- Types are written as JSDoc comments.
- Target: desktop Chrome.
- The apps run with nothing installed. `node_modules/` is only for running tests.

## Audio
- The mic is opened with `getUserMedia`, asking for echoCancellation, noiseSuppression and autoGainControl to be off.
  - Ask with plain `false`, not `{ exact: false }`, so the mic isn't refused on devices that can't turn processing off.
  - Then read `track.getSettings()` and show what was really applied in the test page's debug panel.
  - A property missing from `getSettings()` counts as unknown, not off.
- An AudioWorklet only forwards blocks of samples to the main thread. It does no analysis.
- Uploaded files are decoded with `decodeAudioData` at the same sample rate, mixed to mono, and cut into the same blocks.
- Layer 1 consists of plain functions that work on sample blocks, so mic and file input share the same code.
  - Tone Replay runs files as fast as possible.
  - Pitch Pilot's demo feeds a file at real-time speed while playing it, with the mic off.
- Frames: about 43 ms of audio each, a new one every 20 ms. Define these in milliseconds, not samples.

## Pitch detection
- Use Pitchy (McLeod Pitch Method, MIT licence), wrapped in `core/signal/pitch.js`.
- The wrapper adds a voice range of about 60–500 Hz, a clarity threshold, octave-jump correction and light smoothing.
- Never load it from a CDN at runtime.

### Pitchy's dependency (checked against the npm registry)
- `pitchy@4.1.0` depends on `fft.js@^4.0.4` (MIT, by Fedor Indutny). `fft.js` has no dependencies of its own.
- Two problems for a browser without a build step:
  - Pitchy imports it by bare name: `import FFT from "fft.js"`.
  - `fft.js` is CommonJS (`module.exports = FFT`), not an ES module.
- Plan:
  1. Copy `pitchy@4.1.0/index.js` and its LICENSE into `core/vendor/pitchy/`.
  2. Copy `fft.js@4.0.4/lib/fft.js` and its LICENSE into `core/vendor/fft.js/`.
  3. Patch two lines:
     - in fft.js, `module.exports = FFT;` → `export default FFT;`
     - in Pitchy, `from "fft.js"` → `from "../fft.js/fft.js"`
  4. Record the versions, source URLs, integrity hashes and both patches in `core/vendor/README.md`.
- Relative paths work in Chrome and in Node tests alike, with no import map.

### Verify before relying on it
- Before Layer 1 is built on top of it, read the whole fft.js file to confirm there is no other CommonJS usage.
- A Node test: the vendored Pitchy finds a 220 Hz sine within ±1 Hz.
- The same check on the test page in Chrome.
- If either check fails, stop and revisit the plan.

## Tests
- `npm test` runs `node --test "test/unit/**/*.test.js"` (Node 22+), covering pure functions only.
- `fast-check` is in `devDependencies` only, for property-based tests.
- Browser-only parts (mic, worklet, decoding) are checked on `test/index.html`.

## Privacy
- Never send audio, or numbers derived from it, over the network.
- Load no external scripts at runtime.
- Store no voice profiles.

## Running
- Locally: `npm start` (runs `npx serve .`, which downloads a server on first use). Backup: `python -m http.server`.
- Open the local test page at `/test/index.html` (http://localhost:3000/test/index.html).
- Opening files directly (`file://`) does not work, because Chrome blocks modules, worklets and the mic there.
- Hosting: one GitHub Pages site published from the repo root. It uses HTTPS, which the mic requires.
