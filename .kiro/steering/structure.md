# Structure

## Folders
```
vocaldeck/
├─ .kiro/                steering files and Kiro settings; must be committed
├─ .gitignore            ignores node_modules/; must never list .kiro/
├─ .gitattributes        core/vendor/** -text, so vendored files keep their hashes
├─ LICENSE               MIT
├─ README.md
├─ index.html            landing page linking both apps and the test page
├─ package.json          "npm start" and "npm test"; dev-only dependency: fast-check
├─ package-lock.json     locks dev dependency versions; committed
├─ serve.json            settings for "npm start" (cleanUrls off, so relative paths work)
├─ core/                 the template engine shared by both apps
│  ├─ config.js          every setting lives here (including maxClipSeconds)
│  ├─ engine.js          the public doorway for apps
│  ├─ input/             mic source, file source, audio worklet, recorder
│  ├─ signal/            Layer 1: raw values per frame (pitch.js wraps Pitchy)
│  ├─ baseline/          Layer 1b: the speaker's normal voice, calibration
│  ├─ gestures/          Layer 2: one file per gesture
│  ├─ states/            Layer 3: energy.js, one file per state, catalog of all 29
│  ├─ clip/              Layer 4: timeline, shift points, overall result
│  ├─ ui/                shared UI pieces (start button, file picker, start-time slider, calibration)
│  └─ vendor/            pinned third-party code with licences (see tech.md)
│     ├─ README.md       versions, sources and the patches we applied
│     ├─ pitchy/
│     └─ fft.js/
├─ my_apps/
│  ├─ pitch-pilot/
│  └─ tone-replay/
├─ docs/                 project notes, such as known-limits.md
├─ samples/              demo recordings anyone can try; may be used for tuning
└─ test/
   ├─ index.html         debug panel and browser test runner
   ├─ pitch-check.js     220 Hz Pitchy check shared by the Node test and the test page
   ├─ unit/              unit and property-based tests run by "npm test" (Node)
   └─ recordings/        held-out recordings for testing only, with label files
```

## Layers and what reads what
Rule: a layer may read any layer **below** it, never one above it.

| Part | Reads from |
|---|---|
| Input (mic or file) | the mic or a file |
| 1 Signal | Input |
| 1b Baseline | 1 |
| 2 Gestures | 1, 1b |
| 3 States (energy first, then states) | 1, 1b, 2 |
| 4 Clip analysis | 1, 2, 3 |
| `core/engine.js` | Input, 1–4 |
| `core/ui/` | `core/engine.js` only |
| Apps | `core/engine.js` and `core/ui/` only |

## Rules
- Apps import only `core/engine.js` and pieces from `core/ui/`. Nothing else from `core/`.
- Each state has its own file in `core/states/`. Each gesture has its own file in `core/gestures/`.
- `core/states/catalog.js` lists all 29 roadmap states with their family and an on/off flag.
- All settings live in `core/config.js`.
- Use relative paths only. GitHub Pages serves the site from a subfolder.
- The debug panel lives only on the test page, never in the apps.
- File and folder names use kebab-case, with three exceptions: `my_apps/`, `core/vendor/fft.js/`, and standard files such as `LICENSE` and `README.md`.
