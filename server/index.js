// ============================================================
// index.js — Vehikill main server entry point
// Express static file server + Socket.io real-time game server
// ============================================================

const path        = require('path');
const express     = require('express');
const http        = require('http');
const compression = require('compression');
const { Server }  = require('socket.io');
const GameRoom    = require('./GameRoom');

// --- Express + HTTP setup ---
const app    = express();
const server = http.createServer(app);

// Gzip all responses (JS, Three.js, etc.) so local assets load as fast as
// the old CDN did — no external dependency, and the version is locked.
app.use(compression());

// Serve Three.js locally from node_modules (referenced by the client's
// import map) instead of a third-party CDN. Long-cache since it's versioned.
app.use('/vendor/three', express.static(
    path.join(__dirname, '..', 'node_modules', 'three'),
    { maxAge: '30d', immutable: true }
));

// Serve the client/ directory (one level up from server/)
app.use(express.static(path.join(__dirname, '..', 'client')));

// --- Socket.io setup with wide-open CORS for dev ---
const io = new Server(server, {
    cors: { origin: '*' }
});

// --- Single global game room ---
const room = new GameRoom();

// ============================================================
// Lightweight per-socket rate limiter
// Drops an event if it arrives sooner than `minIntervalMs` after the
// last accepted one of the same type. Protects the server from a client
// (buggy or malicious) spamming movement/coin/respawn packets.
// ============================================================
function rateLimited(socket, event, minIntervalMs) {
    const now = Date.now();
    socket.data.rl = socket.data.rl || {};
    if (now - (socket.data.rl[event] || 0) < minIntervalMs) return true;
    socket.data.rl[event] = now;
    return false;
}

// ============================================================
// Socket event handling
// ============================================================
io.on('connection', (socket) => {
    console.log(`[Connect] Socket ${socket.id} connected`);

    // ----------------------------------------------------------
    // playerJoin — A new player enters the arena
    // ----------------------------------------------------------
    socket.on('playerJoin', (data) => {
        if (rateLimited(socket, 'playerJoin', 1000)) return;
        data = data || {};
        // Sanitise the display name: trim, cap length, fall back to Anonymous.
        const rawName     = typeof data.name === 'string' ? data.name.trim() : '';
        const name        = rawName ? rawName.slice(0, 20) : 'Anonymous';
        const vehicleType = data.vehicleType || 'car';

        const player = room.addPlayer(socket.id, name, vehicleType);
        console.log(`[Join] ${player.name} (${player.vehicleType}) joined — ${room.getPlayerCount()} players online`);

        // Tell everyone (including sender) about the new player
        io.emit('playerJoined', player);

        // Send the full game state only to the joining player
        socket.emit('currentPlayers', room.getGameState());

        // Send map config, current match timer, and existing coins
        socket.emit('mapConfig', room.getMapConfig());
        socket.emit('matchTimer', { timeLeft: room.matchTimeLeft, state: room.matchState });
        socket.emit('coinsState', room.getCoins());

        // Broadcast updated leaderboard
        io.emit('leaderboard', room.getLeaderboard());
    });

    // ----------------------------------------------------------
    // playerMove — Client reports its own position (validated server-side)
    // ----------------------------------------------------------
    socket.on('playerMove', (data) => {
        if (rateLimited(socket, 'playerMove', 25)) return;
        room.updatePlayerPosition(socket.id, data);
    });

    // ----------------------------------------------------------
    // pitFall — Player fell into a pit hole
    // ----------------------------------------------------------
    socket.on('pitFall', () => {
        if (rateLimited(socket, 'hazardFall', 200)) return;
        handleHazardDeath(socket.id, '💀 The Pit');
    });

    // ----------------------------------------------------------
    // riverFall — Player fell into the river
    // ----------------------------------------------------------
    socket.on('riverFall', () => {
        if (rateLimited(socket, 'hazardFall', 200)) return;
        handleHazardDeath(socket.id, '🌊 The River');
    });

    // ----------------------------------------------------------
    // collectCoin — Player claims a specific coin (validated server-side)
    // ----------------------------------------------------------
    socket.on('collectCoin', (data) => {
        if (rateLimited(socket, 'collectCoin', 20)) return;
        const coinId = data && data.coinId;
        if (typeof coinId !== 'string') return;

        const result = room.collectCoin(socket.id, coinId);
        if (!result) return; // already taken, too far, or dead

        io.emit('coinsRemoved', [result.coinId]);
        socket.emit('coinCollected', { coins: result.coins });
    });

    // ----------------------------------------------------------
    // requestRespawn — Player clicked respawn (with optional upgrade)
    // ----------------------------------------------------------
    socket.on('requestRespawn', (data) => {
        if (rateLimited(socket, 'requestRespawn', 500)) return;
        const vehicleType = (data && data.vehicleType) || 'car';
        const player = room.respawnWithUpgrade(socket.id, vehicleType);
        if (!player) return;

        const respawned = room.getGameState().find((p) => p.id === socket.id);
        if (respawned) {
            io.emit('playerRespawned', respawned);
        }
        // Send updated coin count to the player
        socket.emit('coinCollected', { coins: player.coins });
        io.emit('leaderboard', room.getLeaderboard());
    });

    // ----------------------------------------------------------
    // disconnect — Player leaves (tab close, network drop, etc.)
    // ----------------------------------------------------------
    socket.on('disconnect', () => {
        const removed = room.removePlayer(socket.id);
        if (removed) {
            console.log(`[Disconnect] ${removed.name} left — ${room.getPlayerCount()} players online`);
        }

        // Tell remaining clients to remove this player
        io.emit('playerLeft', { id: socket.id });

        // Broadcast updated leaderboard
        io.emit('leaderboard', room.getLeaderboard());
    });
});

// ============================================================
// Shared: a player dying to an environmental hazard (pit/river)
// ============================================================
function handleHazardDeath(socketId, killerLabel) {
    const victim = room.handlePitFall(socketId);
    if (!victim) return;

    io.emit('playerDied', {
        killerId:   null,
        killerName: killerLabel,
        victimId:   socketId,
        victimName: victim.name
    });

    // Drop coins at the death location, same as a combat kill.
    const coins = room.spawnDeathCoins(victim.x, victim.y);
    if (coins.length) io.emit('coinsSpawned', coins);

    io.emit('leaderboard', room.getLeaderboard());
}

// ============================================================
// Server tick loop — 20 Hz (every 50 ms)
// Runs authoritative collision detection, then broadcasts state.
// ============================================================
setInterval(() => {
    const { hits, deaths, coinSpawns } = room.stepCollisions();

    // Damage notifications (targeted to each victim for knockback + FX)
    hits.forEach(h => {
        io.to(h.victimId).emit('playerHit', {
            damage:    h.damage,
            force:     h.force,
            attackerX: h.attackerX,
            attackerY: h.attackerY
        });
    });

    // Deaths + resulting coin drops
    deaths.forEach(d => io.emit('playerDied', d));
    if (coinSpawns.length) io.emit('coinsSpawned', coinSpawns);
    if (deaths.length)     io.emit('leaderboard', room.getLeaderboard());

    // Authoritative world snapshot (lean — dynamic fields only)
    io.emit('gameState', room.getStateSnapshot());
}, 50);

// ============================================================
// Match timer loop — runs every 1 second
// ============================================================
setInterval(() => {
    // Cull expired coins regardless of match phase.
    const expired = room.cullExpiredCoins();
    if (expired.length) io.emit('coinsRemoved', expired);

    if (room.matchState !== 'playing') return;

    room.matchTimeLeft = Math.max(0, room.matchTimeLeft - 1);
    io.emit('matchTimer', { timeLeft: room.matchTimeLeft, state: room.matchState });

    if (room.matchTimeLeft <= 0) {
        // Round over — find winner and enter celebration phase
        room.matchState = 'celebrating';
        const winner = room.getWinner();

        io.emit('matchEnd', {
            winnerId:   winner ? winner.id   : null,
            winnerName: winner ? winner.name : 'No one',
            kills:      winner ? winner.kills : 0
        });

        console.log(`[Match] Round over! Winner: ${winner ? winner.name : 'No one'} with ${winner ? winner.kills : 0} kills`);

        // After 10 seconds of celebration, start a new round
        setTimeout(() => {
            room.startNewRound();
            io.emit('matchStart', room.getMapConfig());
            // Respawn all players with the fresh round state
            const newState = room.getGameState();
            io.emit('roundReset', newState);
            io.emit('leaderboard', room.getLeaderboard());
            console.log(`[Match] New round started! Theme: ${room.mapTheme}, Seed: ${room.mapSeed}`);
        }, 10000);
    }
}, 1000);

// ============================================================
// Start listening
// ============================================================
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`[Vehikill] Server running on port ${PORT}`);
});
