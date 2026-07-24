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
- `server/` — authoritative game server. `GameRoom` owns all player state and
  runs collision detection, coin drops, and the match/round timer; the client
  only reports its own position and requests coin pickups, which the server
  validates.
- `client/src/` — Three.js renderer, vehicle physics, HUD, particles, audio,
  and mobile controls. `Network.js` maps between server units `[0,3000]` and
  the 3D scene `[0,300]`.
