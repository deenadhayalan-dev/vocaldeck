# Vendored code

Pinned third-party code, copied in so the apps run with no build step and no CDN.
Do not edit these files except for the patches listed here.

## pitchy 4.1.0

- Licence: MIT, Ian Johnson. See `pitchy/LICENSE` (copied from the package).
- Source: https://registry.npmjs.org/pitchy/-/pitchy-4.1.0.tgz
- Project: https://github.com/ianprime0509/pitchy
- Tarball integrity (npm registry `dist.integrity`, checked locally):
  `sha512-E8nQ8svBroGSMcc3qu2KvLHIuRYAIfrSkqDKWhjgj3WizseqWQXjQ+Q5t4g1CU73R5Euk+DAinyNFDK+KZw7zA==`
- Copied file: `package/index.js` → `pitchy/index.js`
  - SHA-256 before patch: `79B92333CDE9EC16798757F73B624ABD13522DA31E8FAB2993C19D319B3BB36E`
  - SHA-256 after patch: `1385A69BCDB5FCC8491BEEDAAF3C6D727B42AE0A3AA812325327AD5C3052C1C9`
- Patch (line 1), because browsers cannot resolve bare package names without an import map:
  ```diff
  -import FFT from "fft.js";
  +import FFT from "../fft.js/fft.js";
  ```

## fft.js 4.0.4

- Licence: MIT, Fedor Indutny. The npm package has no LICENSE file, so
  `fft.js/LICENSE` is the licence section of the package's own `README.md`, copied word for word.
- Source: https://registry.npmjs.org/fft.js/-/fft.js-4.0.4.tgz
- Project: https://github.com/indutny/fft.js
- Tarball integrity (npm registry `dist.integrity`, checked locally):
  `sha512-f9c00hphOgeQTlDyavwTtu6RiK8AIFjD6+jvXkNkpeQ7rirK3uFWVpalkoS4LAwbdX7mfZ8aoBfFVQX1Re/8aw==`
- Copied file: `package/lib/fft.js` → `fft.js/fft.js`
  - SHA-256 before patch: `4092B92CEC888377666265B724D676628D377D4D5F56B03B76D9C2C27FD061EA`
  - SHA-256 after patch: `8D2FD1F37385F571FBC8EA7CF43F967FC9F4349EF466F7AB5CA88B3B6A32536D`
- The whole file was read before patching. `module.exports = FFT;` (line 43) is its only
  CommonJS usage: no `require`, no other `exports`. It has no dependencies.
- Patch (line 43), to turn it into an ES module:
  ```diff
  -module.exports = FFT;
  +export default FFT;
  ```

SHA-256 values are for the files with LF line endings, as shipped.

## Check

`npm test` and `test/index.html` both check that the vendored Pitchy finds a 220 Hz sine within ±1 Hz.
