// ============================================================
// index.js — Wreckoning server: serves the site and runs the game loop.
// ============================================================
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import compression from 'compression';
import { Server } from 'socket.io';
import { START_VEHICLE } from '../shared/vehicles.mjs';
import { GameRoom, TICK_RATE, RULES } from './GameRoom.js';
import { School } from './bots/school.mjs';
import { PROTOCOL, SHELL, APK_URL } from '../shared/version.mjs';
import { appBundle } from './appBundle.mjs';
import { openBank } from './bank.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = express();
const server = http.createServer(app);
app.use(compression());

// Libraries come from node_modules, never a third-party CDN.
const longCache = { maxAge: '30d', immutable: true };
app.use('/vendor/three', express.static(path.join(ROOT, 'node_modules', 'three'), longCache));
app.use('/vendor/rapier', express.static(path.join(ROOT, 'node_modules', '@dimforge', 'rapier3d-compat', 'dist'), longCache));
app.use('/shared', express.static(path.join(ROOT, 'shared')));

const io = new Server(server, { cors: { origin: '*' } });
// Bots learn from people in the local game only; LEARN=1 / LEARN=0 decides otherwise.
const learn = process.env.LEARN ? process.env.LEARN === '1' : process.env.NODE_ENV !== 'production';
const school = learn ? new School(path.join(ROOT, 'data', 'people')) : null;
if (school) console.log(`[School] ${school.lessons.count} clashes learned from, ${school.minutes} minutes of driving saved`);
const bank = openBank(ROOT);
const room = new GameRoom({ school, bank, bots: Math.max(0, Math.min(2, Number(process.env.BOTS ?? 2) || 0)) });      // BOTS=0, 1 or 2

// The Android app fetches its game files from here when they have changed.
let bundle = null;
try { bundle = appBundle(ROOT); } catch (e) { console.warn('[App] no updates for the app:', e.message); }
app.get('/app/manifest.json', (_req, res) => bundle ? res.set({ 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }).json({ version: bundle.version, files: bundle.list }) : res.sendStatus(404));
app.get(/^\/app\/files\/(.+)$/, (req, res) => {
    const f = bundle?.files.get(req.params[0]);
    if (!f) return res.sendStatus(404);
    res.set('Cache-Control', 'no-cache');
    if (f.body) res.type(path.extname(req.params[0])).send(f.body); else res.sendFile(f.file);
});

// What the start screen shows: who is playing, and where. The Android app asks from another address.
app.get('/arena', (_req, res) => res.set({ 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }).json({ app: bundle?.version, shell: SHELL, apk: APK_URL, protocol: PROTOCOL, players: room.people, theme: room.map.theme, learning: !!school, bank: !!bank }));

// The garage: look into a purse, or buy something. Text, not JSON: then a browser needs no extra question first (CORS).
app.post('/bank', express.text({ limit: '8kb' }), (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    if (!bank) return res.sendStatus(404);
    let ask;
    try { ask = JSON.parse(req.body); } catch { return res.sendStatus(400); }
    const purse = bank.open(ask?.save), { purse: now, ok } = ask?.buy === undefined ? { purse, ok: true } : bank.buy(purse, ask.buy);
    res.json({ ok, save: bank.save(now) });
});
app.use(express.static(path.join(ROOT, 'client')));

/** Drop an event that arrives sooner than minMs after the last accepted one. */
function tooSoon(socket, event, minMs) {
    const now = Date.now(), last = (socket.data.last ??= {});
    if (now - (last[event] || 0) < minMs) return true;
    last[event] = now;
    return false;
}
function flush() {
    for (const { event, data, to } of room.drainMessages()) (to ? io.to(to) : io).emit(event, data);
}

io.on('connection', (socket) => {
    socket.on('playerJoin', (data) => {
        if (tooSoon(socket, 'join', 1000)) return;
        const raw = typeof data?.name === 'string' ? data.name.trim() : '';
        const p = room.addPlayer(socket.id, raw.slice(0, 20) || 'Anonymous', START_VEHICLE, data?.map, false, { save: data?.save, looks: data?.looks });
        room.waitFor(p.id);
        console.log(`[Join] ${p.name} (${p.vehicleType}) — ${room.players.size} online`);
        flush();
        socket.emit('init', { map: room.map, players: room.describePlayers(), coins: room.getCoins(), crates: room.getCrates(),
                              timeLeft: room.matchTimeLeft, state: room.matchState, ending: room.getEnding(), wanted: room.getWanted() });
        socket.broadcast.emit('playerJoined', room.describe(p));
        io.emit('leaderboard', room.getLeaderboard());
    });

    socket.on('input', (firstSeq, inputs) => {
        // Lag makes honest packets arrive in bunches, so cap the count per second.
        const sec = Math.floor(Date.now() / 1000), d = socket.data;
        if (d.inputSec !== sec) { d.inputSec = sec; d.inputCount = 0; }
        if (++d.inputCount > 120) return;
        room.queueInputs(socket.id, firstSeq, inputs);
    });

    socket.on('requestRespawn', (data) => {
        if (tooSoon(socket, 'respawn', 500)) return;
        room.respawn(socket.id, data?.vehicleType);
        flush();
    });

    socket.on('usePower', () => {
        if (tooSoon(socket, 'power', 200)) return;
        room.usePower(socket.id);
        flush();
    });

    socket.on('vote', (map) => {
        if (tooSoon(socket, 'vote', 150)) return;
        room.vote(socket.id, map);
        flush();
    });

    socket.on('watchBots', (on) => { if (on === true) socket.join('thoughts'); else socket.leave('thoughts'); });

    socket.on('disconnect', () => {
        const p = room.removePlayer(socket.id);
        if (!p) return;
        console.log(`[Leave] ${p.name} — ${room.players.size} online`);
        io.emit('playerLeft', { id: socket.id });
        io.emit('votes', room.countVotes());
        io.emit('leaderboard', room.getLeaderboard());
    });
});

// ---- Simulation: 60 ticks/s, state broadcast every 3rd tick (20 Hz) --------
const STEP_MS = 1000 / TICK_RATE, MAX_CATCH_UP = 6;
let owed = 0, last = performance.now();
setInterval(() => {
    const now = performance.now();
    owed += now - last; last = now;
    if (room.players.size === 0) { owed = 0; return; }              // nobody here: use no CPU
    if (owed > STEP_MS * MAX_CATCH_UP) owed = STEP_MS * MAX_CATCH_UP; // slow host: slow down, don't spiral
    let send = false;
    while (owed >= STEP_MS) { owed -= STEP_MS; room.step(); send ||= room.tick % 3 === 0; }
    flush();
    if (send) io.volatile.emit('snap', room.tick, room.getSnapshot());
    if (send && room.tick % 30 < 3 && io.sockets.adapter.rooms.has('thoughts')) io.to('thoughts').emit('thoughts', room.crew.thoughts());
}, 1000 / TICK_RATE);

if (school) setInterval(() => school.save(), 20000);
setInterval(() => {
    const ended = room.secondPassed();
    flush();
    const { round } = room;                                         // unless everybody left and a new game began meanwhile
    if (ended) setTimeout(() => { if (room.round !== round) return; room.startNewRound(); flush(); console.log(`[Match] New round: ${room.map.theme} #${room.map.seed}`); }, RULES.celebrateSeconds * 1000);
}, 1000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`[Wreckoning] Server running on port ${PORT}`));
