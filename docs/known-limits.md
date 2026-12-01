# Known limits

What we know so far about where VocalDeck's pitch and gestures fall short.
Accuracy has not been measured yet; nothing here is an accuracy figure.

## Where this comes from

- Two 15-second recordings of one person's voice (the developer's), on one laptop mic,
  in a noisy room, with echo cancellation, noise suppression and auto gain all off.
- Generated test signals (tones, glides and noise).

That is far too little to say how VocalDeck works for other voices, mics or rooms.

## Very short, quick words

- In the recording of quick rising "hey?"s, the short words (about 0.2–0.3 s each) got
  only 0–3 pitch points each. Those are frames voiced and not held, the only ones the baseline learns from.
- The main reason: clarity stayed under the `minClarity` of 0.7 while the pitch moved fast.
  These words rose about 11 semitones in 160 ms, so the pitch changes by about 3 semitones
  within one 43 ms frame. In some frames the pitch detector also picked a far too low
  pitch (23–30 Hz).
- So the baseline can learn too little from speech made of short, quick words, and
  calibration can fail (it needs at least 1.5 s of voice in 10 s).
- Longer sounds in the same session were picked up well.

### Tried, not adopted

We tried a high-pass filter before pitch detection (60–100 Hz), limiting the pitch
peak search to 60–500 Hz, and both together. None of them fixed the short words
(with both together at 80 Hz: still 0–2 pitch points each). Both together raised the
one longer sound in that recording from 27 to 44 of 52 frames. It found no voice in the quiet parts or in generated noise, but we haven't
adopted it.

## Rising and falling need fairly fast glides

Rising and falling look at the last 200 ms and need a change of at least 2 semitones
in it, so they only catch glides faster than about 10 semitones per second. On generated
tones at 110–130 Hz with room noise, 30 tries each:

| Glide | Caught |
|---|---|
| 3 semitones in 150–200 ms | 27–30 of 30 |
| 3 semitones in 100 ms | 19–23 of 30 |
| 3 semitones in 300 ms | 3–8 of 30 |

These are generated tones only, not real voices.

## Air hitting the mic

In the recordings, some "loud sounds" were mostly below 80 Hz: air pushing on the mic
(breath or a plosive), not voice. They were up to 23 dB above the room level. Burst is
measured on the full level, so such a push near voice might trigger a burst.
This is untested.
