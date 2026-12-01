# Using the engine

Apps import only `core/engine.js` (and pieces from `core/ui/`). Nothing else in `core/`.

Status: `analyseClip` is built. `createLiveSession`, `recordClip` and `playClip` are not
built yet; their sections below describe the frames and rules they will use.

## Things every app must show

- `PRIVACY_NOTE`, next to the button that asks for the microphone.
- For a clip: `timeline.note` ("relative to this clip only") with the results.
- When the baseline failed: its `problem.message`, which starts with "Unsure".

## A clip measured against itself: `analyseClip(clip)`

```js
import { analyseClip } from "../../core/engine.js";

const timeline = await analyseClip({ samples, sampleRate }); // mono Float32Array, at most maxClipSeconds
```

The clip's own voice is the baseline (two passes over the same audio). The page stays
responsive while it works; the result never depends on that.

| Field | Meaning |
|---|---|
| `duration` | Seconds. |
| `relativeTo`, `note` | Always `"clip"` and "relative to this clip only" for now. |
| `baseline` | `status` (`"ready"` or `"failed"`), `problem` (`{ code, message }` or null), the clip's own `pitchLowHz`, `pitchCentreHz`, `pitchHighHz` (null if failed), `voicedSeconds`. |
| `frames` | One per 20 ms: `time`, `voiced`, `held`, `pitchHz`, `semitones` (from the clip's centre; null with no pitch or a failed baseline), `levelDb`. |
| `events` | Every gesture event in order (rising, falling, burst, holding, silent). |
| `spans` | Holding and silent as `{ gesture, start, end, closedAtEnd }`, by start time. |

A holding or silent still open when the clip ends is closed at its last frame, with
`closedAtEnd: true`: it may really have gone on longer.

With too little voice (less than 1.5 s) the baseline fails: `semitones` are null, every event
is `provisional`, and the app should say "unsure" with `baseline.problem.message`. The
`pitchHz` values are still there to draw.

## The baseline changes once: don't score before it's ready

Live, until the speaker's normal voice is known, pitch is measured against broad defaults:
a centre of 150 Hz, with the steering edges at 80 and 300 Hz. When the baseline becomes
ready (after calibration, or after about 5 s of voice), it switches to the speaker's own
centre, with the edges at ±6 semitones (`config.steering.rangeSemitones`). Every steering
value moves at once. For a voice centred on 120 Hz, the same note moves from about -0.36
to 0 on the -1..+1 scale.

Each live frame says which baseline it used:

- `frame.provisional` is true while the broad defaults are in use.
- `frame.steer.ready` is the same, for the steering value itself.
- `frame.baselineChanged` is true on exactly one frame: the first one measured against the
  new baseline.

What a game should do:

- **Don't score, punish or end a round while `provisional` is true.** Let the player move,
  but treat it as practice, and tell them it is still learning their voice.
- **On the frame with `baselineChanged`, expect a jump.** Re-centre whatever follows the
  voice (for example ease the ship to its new position over a moment instead of letting it
  snap), and don't count collisions during that moment.
- Scoring can start once `provisional` is false.

A failed calibration doesn't count as a change: the engine goes back to learning on the
same broad defaults, keeping the voice it heard during the attempt.

## Steering through gaps

`frame.steer` is `{ semitones, position, held, ready }`, or null.

- `position` runs from -1 to +1 and is clamped.
- Through short gaps in the voice the last pitch is kept, with `held: true`, for up to
  250 ms (`config.steering.holdGapMs`). After that `steer` is null: there is no voice, and
  the game decides what that means (keep course, drift back, pause).

## Known limits

See [known-limits.md](known-limits.md). In short: very short, quick words often give no pitch,
so calibration can fail; rising and falling only catch fairly fast glides; air hitting the mic
might trigger a burst (untested).
