// ============================================================
// GameRoom.js — Authoritative game room managing all players
// Owns the canonical player map and processes combat events
// ============================================================

const PlayerManager = require('./PlayerManager');

class GameRoom {
    constructor() {
        /** @type {Map<string, object>} Socket id → player state */
        this.players = new Map();

        // Match timing & state
        this.matchDuration  = 10 * 60;                                           // 10 minutes in seconds
        this.matchTimeLeft  = 10 * 60;
        this.matchState     = 'playing';                                          // 'playing' | 'celebrating'

        // Map generation — randomised each round
        this.mapSeed  = Math.floor(Math.random() * 1000000);
        this.mapTheme = ['wasteland', 'toxic', 'storm'][Math.floor(Math.random() * 3)];

        // --- Server-authoritative coins ---
        /** @type {Map<string, object>} coinId → { id, x, y, value, expiresAt } */
        this.coins          = new Map();
        this._coinIdCounter = 0;

        // --- Collision cooldowns (pairKey → last-hit timestamp ms) ---
        this._collisionCooldowns = new Map();
    }

    /** Spawn-protection window in ms (must match the client respawn flash). */
    static get SPAWN_PROTECTION_MS() { return 2000; }

    /** Minimum ms between damaging hits on the same pair of players. */
    static get COLLISION_COOLDOWN_MS() { return 300; }

    /** How long a dropped coin lingers before it despawns (ms). */
    static get COIN_LIFETIME_MS() { return 30000; }

    /** Distance (server units) within which a player may collect a coin. */
    static get COIN_PICKUP_RANGE() { return 60; }

    // ----------------------------------------------------------
    // Player lifecycle
    // ----------------------------------------------------------

    /**
     * addPlayer — Create and register a new player in the room.
     * @param {string} id          - Socket id
     * @param {string} name        - Display name
     * @param {string} vehicleType - Vehicle key (car/pickup/van/tank)
     * @returns {object} The newly created player object
     */
    addPlayer(id, name, vehicleType) {
        const player = PlayerManager.createPlayer(id, name, vehicleType);
        this.players.set(id, player);
        return player;
    }

    /**
     * removePlayer — Delete a player from the room.
     * @param {string} id - Socket id
     * @returns {object|null} The removed player, or null if not found
     */
    removePlayer(id) {
        const player = this.players.get(id);
        if (!player) return null;
        this.players.delete(id);

        // Drop any collision-cooldown entries that reference this player.
        this._collisionCooldowns.forEach((_, key) => {
            if (key.includes(id)) this._collisionCooldowns.delete(key);
        });

        return player;
    }

    // ----------------------------------------------------------
    // Movement
    // ----------------------------------------------------------

    /**
     * updatePlayerPosition — Patch a player's motion state.
     * Only writes if the player exists; silently ignores unknown ids
     * (e.g. a late packet arriving after disconnect).
     */
    updatePlayerPosition(id, data) {
        const player = this.players.get(id);
        if (!player || !data) return;

        // Reject malformed packets: coordinates must be finite numbers.
        // A single NaN/undefined would otherwise poison the shared game state
        // and break every distance calculation that reads this player.
        if (!Number.isFinite(data.x) || !Number.isFinite(data.y)) return;

        const MAX = PlayerManager.ARENA_WIDTH;
        const newX = Math.max(0, Math.min(MAX, data.x));
        const newY = Math.max(0, Math.min(MAX, data.y));

        // --- Anti-cheat: reject physically impossible moves (teleport/speed hack) ---
        // Allowed distance = top speed × elapsed time, with a generous fudge to
        // tolerate drift, ramp boosts, knockback, and network jitter/batching.
        // Only blatant jumps are rejected; the player is kept at their last
        // valid position so a modified client can't warp across the arena.
        const now  = Date.now();
        const last = player._lastMoveTs || 0;
        if (last) {
            const dt      = Math.min(Math.max((now - last) / 1000, 0.02), 0.5);
            const topSpd  = PlayerManager.getTopSpeed(player.vehicleType);
            const allowed = topSpd * 3 * dt + 80; // fudge factor + base tolerance
            const dx = newX - player.x;
            const dy = newY - player.y;
            if ((dx * dx + dy * dy) > allowed * allowed) {
                player._lastMoveTs = now; // count the packet, but ignore the jump
                player.angle = Number.isFinite(data.angle) ? data.angle : player.angle;
                return;
            }
        }
        player._lastMoveTs = now;

        player.x     = newX;
        player.y     = newY;
        player.angle = Number.isFinite(data.angle) ? data.angle : player.angle;
        player.speed = Number.isFinite(data.speed) ? data.speed : 0;
    }

    // ----------------------------------------------------------
    // Combat
    // ----------------------------------------------------------

    /**
     * stepCollisions — Server-authoritative collision detection.
     *
     * Called once per server tick. Scans every unique pair of players and,
     * where their vehicles overlap, deals damage using only the server's own
     * position/speed data — the client no longer reports hits, so it cannot
     * fabricate them. The faster-moving vehicle is treated as the attacker.
     *
     * @returns {{hits: object[], deaths: object[], coinSpawns: object[]}}
     *   hits       — { victimId, damage, force, attackerX, attackerY }
     *   deaths     — { killerId, killerName, victimId, victimName }
     *   coinSpawns — coin objects to broadcast (from death drops)
     */
    stepCollisions() {
        const hits = [];
        const deaths = [];
        const coinSpawns = [];

        // No combat during the celebration phase between rounds.
        if (this.matchState !== 'playing') return { hits, deaths, coinSpawns };

        const now  = Date.now();
        const list = Array.from(this.players.values());

        for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
                const p1 = list[i];
                const p2 = list[j];

                // Both must be alive and past their spawn-protection window.
                if (p1.health <= 0 || p2.health <= 0) continue;
                if ((p1.invulnerableUntil && now < p1.invulnerableUntil) ||
                    (p2.invulnerableUntil && now < p2.invulnerableUntil)) continue;

                // Overlap test using real vehicle radii.
                const dx = p1.x - p2.x;
                const dy = p1.y - p2.y;
                const dist = Math.sqrt(dx * dx + dy * dy);
                const minDist = PlayerManager.getRadius(p1.vehicleType)
                              + PlayerManager.getRadius(p2.vehicleType);
                if (dist >= minDist) continue;

                // Per-pair cooldown so a sustained overlap doesn't drain health
                // every single tick (20×/s).
                const key  = p1.id < p2.id ? `${p1.id}|${p2.id}` : `${p2.id}|${p1.id}`;
                const last = this._collisionCooldowns.get(key) || 0;
                if (now - last < GameRoom.COLLISION_COOLDOWN_MS) continue;

                // Attacker = the faster vehicle. Server speed is client speed×10
                // (see Network.SCALE); divide back to keep the original damage feel.
                const attacker = Math.abs(p1.speed) >= Math.abs(p2.speed) ? p1 : p2;
                const victim   = attacker === p1 ? p2 : p1;

                const force = Math.min(Math.abs(attacker.speed) / 10, 50);
                if (force < 3) continue; // ignore gentle bumps / idle overlap

                this._collisionCooldowns.set(key, now);

                const damage = Math.max(force * 0.4, 10);
                victim.health -= damage;

                if (victim.health <= 0) {
                    victim.health = 0;
                    attacker.kills += 1;
                    attacker.coins += 5; // reward coins for a kill
                    victim.deaths  += 1;
                    deaths.push({
                        killerId:   attacker.id,
                        killerName: attacker.name,
                        victimId:   victim.id,
                        victimName: victim.name
                    });
                    coinSpawns.push(...this.spawnDeathCoins(victim.x, victim.y));
                }

                hits.push({
                    victimId:  victim.id,
                    damage:    damage,
                    force:     force,
                    attackerX: attacker.x,
                    attackerY: attacker.y
                });
            }
        }

        return { hits, deaths, coinSpawns };
    }

    // ----------------------------------------------------------
    // Coins (server-authoritative)
    // ----------------------------------------------------------

    /**
     * spawnDeathCoins — Drop `count` coins scattered around (x, y).
     * @returns {object[]} Broadcast-ready coin objects { id, x, y, value }
     */
    spawnDeathCoins(x, y, count = 5) {
        const spawned = [];
        for (let i = 0; i < count; i++) {
            const coin = {
                id:        `c${this._coinIdCounter++}`,
                x:         x + (Math.random() - 0.5) * 60,
                y:         y + (Math.random() - 0.5) * 60,
                value:     1,
                expiresAt: Date.now() + GameRoom.COIN_LIFETIME_MS
            };
            this.coins.set(coin.id, coin);
            spawned.push({ id: coin.id, x: coin.x, y: coin.y, value: coin.value });
        }
        return spawned;
    }

    /**
     * collectCoin — Award a coin to a player if they're genuinely near it.
     * Validates existence + distance server-side so a client can't claim
     * coins it isn't touching, and the first claimant wins (no double credit).
     * @returns {{coins: number, coinId: string}|null}
     */
    collectCoin(playerId, coinId) {
        const player = this.players.get(playerId);
        const coin   = this.coins.get(coinId);
        if (!player || !coin || player.health <= 0) return null;

        const dx = player.x - coin.x;
        const dy = player.y - coin.y;
        if (Math.sqrt(dx * dx + dy * dy) > GameRoom.COIN_PICKUP_RANGE) return null;

        this.coins.delete(coinId);
        player.coins += coin.value;
        return { coins: player.coins, coinId };
    }

    /** getCoins — Full coin list for syncing a newly joined client. */
    getCoins() {
        return Array.from(this.coins.values())
            .map(c => ({ id: c.id, x: c.x, y: c.y, value: c.value }));
    }

    /** cullExpiredCoins — Remove timed-out coins; returns their ids. */
    cullExpiredCoins() {
        const now = Date.now();
        const removed = [];
        this.coins.forEach((coin, id) => {
            if (now >= coin.expiresAt) {
                this.coins.delete(id);
                removed.push(id);
            }
        });
        return removed;
    }

    // ----------------------------------------------------------
    // Match management
    // ----------------------------------------------------------

    /**
     * startNewRound — Generate a fresh map seed/theme, reset the
     * match timer, and respawn every player with zeroed stats.
     */
    startNewRound() {
        this.mapSeed       = Math.floor(Math.random() * 1000000);
        this.mapTheme      = ['wasteland', 'toxic', 'storm'][Math.floor(Math.random() * 3)];
        this.matchTimeLeft = this.matchDuration;
        this.matchState    = 'playing';

        // Fresh round — clear leftover coins and stale collision cooldowns.
        this.coins.clear();
        this._collisionCooldowns.clear();

        // Reset all player scores and respawn at new positions
        this.players.forEach(player => {
            player.kills  = 0;
            player.deaths = 0;
            player.coins  = 0;
            const spawn   = PlayerManager.getRandomSpawnPoint();
            player.health = player.maxHealth;
            player.x      = spawn.x;
            player.y      = spawn.y;
            player.speed  = 0;
            player.invulnerableUntil = Date.now() + GameRoom.SPAWN_PROTECTION_MS;
            player._lastMoveTs = 0; // reset movement baseline after teleport
        });
    }

    /**
     * getWinner — Return the player with the highest kill count.
     * Returns null if the room is empty.
     */
    getWinner() {
        let winner = null;
        this.players.forEach(player => {
            if (!winner || player.kills > winner.kills) winner = player;
        });
        return winner;
    }

    /**
     * getMapConfig — Return the current map seed and theme.
     * @returns {{ seed: number, theme: string }}
     */
    getMapConfig() {
        return { seed: this.mapSeed, theme: this.mapTheme };
    }

    // ----------------------------------------------------------
    // Respawn
    // ----------------------------------------------------------

    /**
     * respawnPlayer — Reset a dead player to full health at a new
     * random spawn point, with zero speed.
     */
    respawnPlayer(id) {
        const player = this.players.get(id);
        if (!player) return;

        const spawn   = PlayerManager.getRandomSpawnPoint();
        player.health = player.maxHealth;
        player.x      = spawn.x;
        player.y      = spawn.y;
        player.speed  = 0;
        player.invulnerableUntil = Date.now() + GameRoom.SPAWN_PROTECTION_MS;
        player._lastMoveTs = 0; // reset movement baseline after teleport
    }

    /**
     * respawnWithUpgrade — Respawn with a new vehicle type if affordable.
     * Vehicle prices: car=0, pickup=10, van=25, tank=50
     */
    respawnWithUpgrade(id, newVehicleType) {
        const player = this.players.get(id);
        if (!player) return null;
        if (player.health > 0) return null; // not dead

        const prices = { car: 0, pickup: 10, van: 25, tank: 50 };
        const type = PlayerManager.VEHICLE_TYPES[newVehicleType] ? newVehicleType : player.vehicleType;
        const cost = prices[type] || 0;

        if (player.coins < cost) return null; // can't afford
        player.coins -= cost;

        // Upgrade vehicle stats
        if (type !== player.vehicleType) {
            const stats = PlayerManager.VEHICLE_TYPES[type];
            player.vehicleType = type;
            player.maxHealth = stats.maxHealth;
        }

        // Respawn at new location
        const spawn = PlayerManager.getRandomSpawnPoint();
        player.health = player.maxHealth;
        player.x = spawn.x;
        player.y = spawn.y;
        player.speed = 0;
        player.invulnerableUntil = Date.now() + GameRoom.SPAWN_PROTECTION_MS;
        player._lastMoveTs = 0; // reset movement baseline after teleport

        return player;
    }

    /**
     * handlePitFall — Player died to an environmental hazard (pit or river).
     * Increment deaths, decrement kills (min 0), and set health to 0.
     */
    handlePitFall(id) {
        const player = this.players.get(id);
        if (!player) return null;
        if (player.health <= 0) return null; // already dead

        player.health  = 0;
        player.deaths += 1;
        if (player.kills > 0) player.kills -= 1;

        return player;
    }

    // ----------------------------------------------------------
    // Serialization / queries
    // ----------------------------------------------------------

    /**
     * getGameState — Snapshot of every player, suitable for
     * broadcasting to all clients each server tick.
     */
    getGameState() {
        const state = [];
        this.players.forEach((player) => {
            state.push({
                id:          player.id,
                name:        player.name,
                x:           player.x,
                y:           player.y,
                angle:       player.angle,
                speed:       player.speed,
                health:      player.health,
                maxHealth:   player.maxHealth,
                vehicleType: player.vehicleType,
                color:       player.color,
                kills:       player.kills,
                coins:       player.coins
            });
        });
        return state;
    }

    /**
     * getStateSnapshot — Lean per-tick snapshot for the 20 Hz broadcast.
     *
     * Only the fields that change frame-to-frame, with positions/angle rounded
     * to cut bandwidth. Static data (name, color, vehicleType, maxHealth) is
     * delivered once via playerJoined/currentPlayers, so it isn't resent 20×/s.
     */
    getStateSnapshot() {
        const state = [];
        this.players.forEach((player) => {
            state.push({
                id:     player.id,
                x:      Math.round(player.x),
                y:      Math.round(player.y),
                angle:  Math.round(player.angle * 100) / 100,
                health: Math.round(player.health),
                coins:  player.coins
            });
        });
        return state;
    }

    /**
     * getLeaderboard — Top 10 players ranked by kills (desc).
     */
    getLeaderboard() {
        const sorted = Array.from(this.players.values())
            .sort((a, b) => b.kills - a.kills)
            .slice(0, 10);

        return sorted.map((p) => ({
            id:          p.id,
            name:        p.name,
            kills:       p.kills,
            deaths:      p.deaths,
            vehicleType: p.vehicleType,
            coins:       p.coins
        }));
    }

    /**
     * getPlayerCount — How many players are currently in the room.
     */
    getPlayerCount() {
        return this.players.size;
    }
}

module.exports = GameRoom;
