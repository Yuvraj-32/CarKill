# Vehikill

🚗💥 A fast-paced 3D multiplayer vehicular combat arena built with Three.js and Socket.io.

## Features
- 3D chase-camera perspective
- 4 vehicle types (Car, Pickup, Van, Tank) with front spikes
- Realistic environment with trees, sand patches, and pit traps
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
- **Docker**: `docker build -t vehikill . && docker run -p 3000:3000 vehikill`.

The server reads `process.env.PORT` and falls back to `3000`, so it works on
either host without code changes.

## Architecture
- `shared/` — code used by both sides: vehicle data, arena layout, the Rapier
  physics (suspension, tyre grip, 60 ticks/s) and client-side prediction.
- `server/` — runs the real simulation. `GameRoom` owns health, damage, coins,
  hazards and the round timer. Browsers only send steering and throttle.
- `client/src/` — Three.js rendering, effects, HUD, audio, mobile controls. The
  own car is predicted locally, then gently corrected from server snapshots.
- `blender/` — Python scripts that model every vehicle and prop in Blender and
  export them to `client/assets/models/*.glb`. Run `build_vehicles.py` or
  `build_scenery.py` inside Blender to rebuild; `vehikill_garage.blend` shows all
  four vehicles.
- `tests/` — `npm test` checks physics, game rules and prediction.

Press **G** in game (or ⚙ on a phone) to change graphics quality. The drawing
resolution also lowers itself when a device cannot keep up.
