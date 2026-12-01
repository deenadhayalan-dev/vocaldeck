# VocalDeck

A browser template for apps that react to **how** someone speaks, not what they say.
Plain JavaScript, no AI, no speech-to-text. All audio stays on your device and is never sent anywhere.

Status: early setup. Only the pitch library and its tests are in place so far.

## Not for judging people

Results are guesses from sound, not facts about feelings.
Do not use VocalDeck for hiring, health, policing, school grading, or lie detection.

## Run it

Needs desktop Chrome. Opening files directly (`file://`) does not work; use a local server:

```
npm start
```

Then open http://localhost:3000/test/index.html. Backup server: `python -m http.server`.

## Tests

Needs Node 22 or newer.

```
npm install
npm test
```

Browser checks run on `test/index.html`.

## Licence

MIT, see [LICENSE](LICENSE). Third-party code in `core/vendor/` keeps its own MIT licences.
