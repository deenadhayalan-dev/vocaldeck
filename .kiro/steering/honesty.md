# Honesty

VocalDeck describes how a voice **sounds** compared with the speaker's normal voice.
It never knows what someone feels.

## What a score means
A score (0–1) shows how well the sound matches a state's rule.
It is **not** the probability that the person feels that way. Never describe it as a percentage chance of an emotion.

## Wording rules
- Emotion states always say "possibly": "possibly happy", "possibly angry". Never "you are angry".
- Always show the score next to a state. Never show a state without its score.
- Hesitant describes pauses and pace. It never proves that someone is confused or lying.
- Angry mainly catches loud anger and may miss cold anger. Don't present it as covering every kind of anger.
- If the top states are too close: show the energy level and say "emotion unsure".
- If there isn't enough voice, or the evidence is mostly weak: say "unsure" and give the reason.
- Results based on a clip measured against itself say "relative to this clip only".
- The apps show a short note: results are guesses from sound, not facts about feelings.
- Never claim an accuracy we haven't measured.

## Not for
Judging people: hiring, health, policing, school grading, or lie detection. The README says so.

## Privacy
All audio stays on the user's device and is never sent anywhere. The UI says this at the point where the mic is requested.

## Expected reliability by state (not yet tested)
These ratings are design expectations, not measurements. Replace them with results from testing.md as they come in.

| State | Points to it | Confused with | Expected reliability |
|---|---|---|---|
| Energy level | loudness, pitch level, pitch movement, pace | shouting from far away, mic distance | moderate to good |
| Neutral | everything near normal | calm sad, bored, mild happy | moderate |
| Happy | higher pitch, wide rising pitch movement, smooth starts | angry, excited, laughter | low to moderate |
| Sad | low energy, lower and flatter pitch, slow, dull | tired, bored, calm, hesitant | low to moderate |
| Angry | high energy, sharp sound, hard bursts, flat or falling pitch | happy or excited, emphasis | low to moderate; mainly loud anger, may miss cold anger |
| Surprised | quick pitch jump up, often with a burst | question intonation, laughs, coughs | low |
| Hesitant | many 0.4–2 s pauses, few bursts, slow pace | careful reading, thinking, non-native speech, speech differences | moderate, as a pause pattern only |
