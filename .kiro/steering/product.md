# Product: VocalDeck

VocalDeck is a browser template for apps that react to **how** someone speaks, not what they say.
No AI, no speech-to-text, plain JavaScript. All audio stays on the user's device.

## Target (version 1)
- Desktop Chrome only. One person speaking English in a reasonably quiet room.
- Ignore mobile for now.

## Input
- Two kinds: live microphone, and recorded or uploaded audio.
- Both go through exactly the same pipeline.
- Clip limit: `maxClipSeconds` (default 15) in `core/config.js`. Never hard-code it elsewhere.
- Recording stops at the limit, and the user can stop earlier.
- Uploads longer than the limit: tell the user and let them choose the part with a **start-time slider**.
- A separate config setting caps the longest file we accept, because Chrome decodes the whole file into memory.
- We only test and document clips up to 15 seconds.

## Example apps (in `my_apps/`)
- **Pitch Pilot**: a game steered by voice.
  - Steering uses continuous pitch compared with the speaker's normal voice. Actions use gestures.
  - While it is still learning the voice, it steers with broad default pitch settings and tells the player so.
  - A recorded file can play as a demo, and the mic is off during the demo.
- **Tone Replay**: record or upload a clip, then see a timeline of how the tone changed.

## Response time
- Live steering and gestures: 100–200 ms.
- States need about 2 s of voice. Hesitant needs about 4 s.

## Gestures (version 1, only these five)
rising, falling, burst, holding, silent.

## Speaker's normal voice (baseline)
1. Optional 3-second calibration: the user reads a sentence in their normal voice. The length is a config setting.
2. Uploads use this session's calibration only if the user confirms it's the same speaker. Otherwise the clip is its own baseline (two passes), and the result is marked "relative to this clip only".
3. Live with no calibration: warm up on the first ~5 s of voice, saying "unsure" until then, then freeze the baseline.
- There are no saved voice profiles.

## States
- First, work out the **energy level**: high, normal or low compared with the speaker's normal voice. Then score the states.
- Version 1, switched on: neutral, happy, sad, angry.
  - Angry stands in for the whole Anger family for now. It mainly catches loud anger and may miss cold anger.
- Experiments: surprised (its own fast detector) and hesitant (more pauses and slower speech).
  - Hesitant is outside the roadmap list and never proves someone is confused.
- Later: crying.

## Roadmap: the full list of 29 states in 8 families
This list includes the states already in use: neutral, happy and sad (switched on), the Anger family (covered by "angry" for now), and surprised (an experiment).
- Reference: neutral
- Anger: hot anger, cold anger, frustrated, unfriendly
- Joy: happy, elated, excited, amused, joking, proud, achievement
- Sadness: sad, despair, disappointed, hurt
- Fear: panic fear, anxious, worried
- Warmth: tender, kind
- Attention: interested, bored, surprised
- Social and self: ashamed, disgusted, contempt, jealous, sneaky

Many of these may never be detectable from sound alone without AI. The roadmap is a list of ideas, not a promise.

## Results
- Show segments in order, each with start, end, family and score.
  Example: possibly happy → possibly surprised → hesitant → possibly happy.
- If the top states in a segment are too close: show the energy level and say the emotion is unsure.

## Overall result
Apply these checks in order:
1. Not enough voice to go on: say "unsure".
2. Evidence mostly weak (most speaking time unsure or low-scoring): say "unsure".
3. Otherwise, name every state that clearly lasts at least ~1.5 s, plus any surprise.
4. A state covering at least 60% of speaking time is the **main** state.
5. Add "mixed" only when there is no main state and at least two states clearly appear.
