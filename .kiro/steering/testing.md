# Testing

## Where
- `npm test`: unit and property-based tests in `test/unit/` (Node, fast-check).
- `test/index.html`, served with `npm start`, holds the debug panel and the browser test runner.
  - Debug panel: live graphs of the Layer 1 values, the baseline, the gesture log, energy, and state scores.

## Recordings
- `samples/`: demo recordings. These, plus synthetic signals, are the **only** material used for tuning.
- `test/recordings/`: held-out recordings, each with a label file giving the expected state and change times.
  - **Never tune thresholds or rules on test recordings.** If a test result is used to change a setting, that recording must move to the tuning set and stops counting as a test.
  - Must include one continuous recording with **real** (not acted) tone changes.
  - Keep accuracy recordings mono and no longer than 15 s.
  - One longer file is allowed only for testing the start-time slider. It is left out of all accuracy results.

## Unit and property-based tests (examples)
- Timeline segments stay in order, never overlap, and stay inside the clip.
- Every score is between 0 and 1. Below the threshold, the label is "unsure".
- Emotion labels always start with "possibly".
- The selected section is never longer than `maxClipSeconds` and always lies inside the file.
- Splitting the same audio into blocks of different sizes gives the same frames.
- Frame times match at 44.1 kHz and 48 kHz.
- The overall-result rules from product.md: "mixed" only with at least two clear states; mostly weak evidence gives "unsure".

## Accuracy tests
1. **Synthetic sweeps:** generated tones with a known change lasting X = 0.5, 1, 1.5, 2 and 3 s, with about 20 variations each (pitch, noise). This checks timing.
2. **Spliced real recordings:** join pieces of real recordings so the change points are known exactly.
3. **Same-pipeline check:** a file run at real-time speed and at full speed must give the same gestures and states.
4. **State correctness:** compare reported states with the labels.

## Report
- Per state:
  - how often it is correct
  - what it gets confused with (a confusion table)
  - how often it says "unsure"
- How quickly changes are caught, and the timing error.
- The number of clips and of different speakers behind every number.
- The real continuous recording reported **separately** from acted recordings.

## Timing targets (estimates until measured)
| What | Shortest reliable |
|---|---|
| Burst | ~40 ms, reported in 60–80 ms |
| Rising / falling | ~150 ms glide, reported in 150–250 ms |
| Holding / silent | 500 ms / 400 ms (config) |
| Surprised | ~300 ms |
| State change | about 2 s; shift time within ±0.5 s |
| Hesitant | about 4 s |

- Document a number only after measuring it. Use the shortest length detected at least 90% of the time with timing within 0.5 s.
- Only test and document clips up to 15 s.
