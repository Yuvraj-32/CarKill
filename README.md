# Wreckoning

🚗💥 A fast-paced 3D multiplayer vehicular combat arena built with Three.js and Socket.io.

## Features
- 3D chase-camera perspective
- 11 vehicles, from a fragile supercar to a battle bus, each with its own speed,
  launch, health and ramming power. Everyone starts a round in the CAR; after a wreck
  the others can be bought with coins
- A live 3D garage as the start screen: turn the vehicle, flick through the others,
  and the stage changes with the chosen map
- 5 maps: Wasteland, Toxic Zone, Ash Storm, Neon Rain (a city square at night,
  in the rain, with slightly slippery streets) and Toy Land (a toy world of studded bricks)
- Power-ups, only in Toy Land: drive into a crate, then press **E** (or the extra button on a
  phone) to use it. Nitro, Repair, Shield or Shockwave, one at a time; numbers are in `shared/powers.mjs`.
  A shockwave also does damage: 20 right beside it, 10 at its edge
- Coin bank: coins you still have when a round ends are kept, and buy looks only (paint, nitro flames, and
  the celebration round your car when you win) under LOOKS on the start screen. What is sold and what it costs is in `shared/looks.mjs`
- After each round the winner alone can drive for 12 seconds (`RULES.celebrateSeconds`) while everybody watches
- Pick a map on the start screen: an empty arena loads it straight away, otherwise
  it counts as your vote for the next round
- River or pit: an instant wreck and one point less. Whoever pushed you in (or threw you with a shockwave) gets the kill,
  even without any damage. Nobody did? Then it goes to the opponent who had damaged you most
- MOST WANTED: the leader (from 2 kills) wears a crown and everybody can see where they are. Wrecking them pays 15 coins, 5 more
  for every 30 seconds they stay alive, 40 at most (`RULES.wanted`)
- Final minute: all coins count double and the music speeds up
- Three kinds of crash: a head-on hurts both cars (the faster one more), a rear hit hurts the car in front
  more, and a hit in the side hurts most. Speed and weight count too
- Handbrake (Space, or DRIFT on a phone) for sliding around corners
- Two adaptive bots join whoever plays: they work out how you drive and play the
  counter to it. Key B shows what they think. `BOTS=0`, `1` or `2` sets how many
- Locally the bots also learn from people (`LEARN=0` turns it off): no names are stored, the
  data stays in `data/people/`. `node training/learn_from_people.mjs` trains better brains from it.
  With `NODE_ENV=production` this is off
- Real-time multiplayer via WebSockets
- Leaderboard, kill feed, speedometer HUD
- **Server-authoritative** combat, coins, and movement (cheat-resistant)

## Run Locally
```bash
npm install
npm start
```
Open http://localhost:3000

## Tech Stack
- **Physics**: Rapier (server and browser)
- **Models**: Blender
- **Frontend**: Three.js (3D), HTML5, CSS3, Vanilla JS (ES Modules)
- **Backend**: Node.js, Express, Socket.io
- **Deployment**: Render (`render.yaml`) or any Docker host (`Dockerfile`)

## Deployment
- **Render**: the included `render.yaml` defines a free Node web service. It runs
  `npm install` then `node server/index.js`, and sets `PORT=10000`.
- **Docker**: `docker build -t wreckoning . && docker run -p 3000:3000 wreckoning`.
- **Android app**: `cd mobile && npm install && npm run apk` makes `mobile/Wreckoning.apk` (needs Android Studio).
  The game files are inside the app; matches run on the online server (`SERVER=https://…` picks another).
- **App updates**: at the start screen the app asks the server for its version and fetches changed game files by
  itself (`server/appBundle.mjs`, `client/src/App.js`, `Updater.java`). Every file is checked by its fingerprint, and
  a version whose start screen doesn't come up is taken back. So deploying the server updates the apps too.
  Only a change in `mobile/android` needs a new APK: raise `SHELL` in `shared/version.mjs` and `versionCode` in
  `build.gradle`, and attach the new `Wreckoning.apk` to a GitHub release. The app then shows a download button.
  Raise `PROTOCOL` in `shared/version.mjs` when a change would break older installed apps.

**Coin bank**: set the environment variable `BANK_KEY` to a long random text (16 characters or more). Each player's
purse is kept in their own browser and signed with this key (`server/bank.mjs`), so there is no database. Without the
key a live server has no bank and hides LOOKS; changing it empties every purse. At home a key is made in `data/bank.key`.

The server reads `process.env.PORT` and falls back to `3000`, so it works on
either host without code changes.

## Architecture
- `shared/` — code used by both sides: vehicle and map lists, arena layout, the Rapier
  physics (suspension, tyre grip, 60 ticks/s) and client-side prediction.
- `server/` — runs the real simulation. `GameRoom` owns health, damage, coins,
  hazards, map votes and the round timer. Browsers only send steering, throttle
  and handbrake.
- `server/bots/` — the bots: `senses` (what they can see), `drivers` (six rule-based
  personalities), `reader` (recognises a style), `adaptive` (picks the counter), `crew`
  (connects them to the game).
- `training/` — a fast 2D copy of the game to train and test bots, never used by the
  live server. `node training/viewer/server.mjs` shows it at http://localhost:3100,
  `node training/tournament.mjs` lets all styles fight, `node training/train_reader.mjs`
  retrains the reader. See `RL_PLAN.md`.
- `client/src/` — Three.js rendering, effects, HUD, audio, mobile controls
  (`City.js` is everything special to Neon Rain, `Toy.js` to Toy Land, `Powers.js` draws the
  power-ups). The
  own car is predicted locally, then gently corrected from server snapshots.
- `blender/` — Python scripts that model every vehicle and prop in Blender and
  export them to `client/assets/models/*.glb`. Run `build_vehicles.py` or
  `build_scenery.py` inside Blender to rebuild; `vehikill_garage.blend` shows the
  first four vehicles.
- To add a vehicle: model it (`blender/cars2.py`), then add a row to
  `shared/vehicles.mjs`, a `LOOK` entry in `client/src/Car.js` and a picture in
  `client/assets/thumbs/`. Menu, shop and tests pick it up from there. Vehicle models
  are downloaded only when somebody uses them.
- `tests/` — `npm test` checks physics, game rules and prediction.

Press **M** for music and **N** for vehicle sounds (or the buttons 🎵 🚗). All of it is calculated in
the browser: `Music.js` (one song per map), `Engine.js` (one engine per vehicle), `AudioManager.js`.

Press **G** in game (or ⚙ on a phone) to change graphics quality. The drawing
resolution also lowers itself when a device cannot keep up.
