// ============================================================================
// Network.js — Socket.io networking with coordinate transforms
// Server uses (x,y) in [0,3000]. Three.js uses (x,z) in [0,300].
// ============================================================================

const SCALE = 10; // server units per 3D unit

export function toServer(x3d, z3d, angle, speed) {
    return {
        x:     Math.round(x3d * SCALE),
        y:     Math.round(z3d * SCALE),
        angle: angle,
        speed: Math.round(speed * SCALE)
    };
}

export function fromServer(sx, sy) {
    return { x: sx / SCALE, z: sy / SCALE };
}

export class Network {
    constructor() {
        this.socket = null;
        this.callbacks = {};
    }

    connect() {
        // `io` is a global from the Socket.io client script
        this.socket = io();
        this._setupListeners();
    }

    joinGame(name, vehicleType) {
        this.socket.emit('playerJoin', { name, vehicleType });
    }

    sendPosition(x3d, z3d, angle, speed) {
        if (!this.socket) return;
        this.socket.emit('playerMove', toServer(x3d, z3d, angle, speed));
    }

    sendPitFall() {
        if (!this.socket) return;
        this.socket.emit('pitFall');
    }

    sendRiverFall() {
        if (!this.socket) return;
        this.socket.emit('riverFall');
    }

    sendCollectCoin(coinId) {
        if (!this.socket) return;
        this.socket.emit('collectCoin', { coinId });
    }

    requestRespawn(vehicleType) {
        if (!this.socket) return;
        this.socket.emit('requestRespawn', { vehicleType });
    }

    get id() {
        return this.socket ? this.socket.id : null;
    }

    on(event, callback) {
        this.callbacks[event] = callback;
    }

    disconnect() {
        if (this.socket) this.socket.disconnect();
    }

    // ---- Internal ----

    _setupListeners() {
        const s = this.socket;

        // ---- Connection lifecycle (surfaced to the HUD) ----
        s.on('connect', () => {
            this._emit('status', { state: 'ok', text: 'Connected' });
        });
        s.on('disconnect', () => {
            this._emit('status', { state: 'error', text: 'Connection lost — reconnecting…' });
        });
        s.on('connect_error', () => {
            this._emit('status', { state: 'connecting', text: 'Connecting…' });
        });
        // Reconnection attempts live on the underlying Manager (socket.io)
        if (s.io && s.io.on) {
            s.io.on('reconnect_attempt', () => {
                this._emit('status', { state: 'connecting', text: 'Reconnecting…' });
            });
            s.io.on('reconnect', () => {
                this._emit('status', { state: 'ok', text: 'Reconnected' });
            });
        }

        s.on('currentPlayers', (players) => {
            const mapped = players.map(p => this._mapPlayer(p));
            this._emit('currentPlayers', mapped);
        });

        s.on('playerJoined', (p) => {
            this._emit('playerJoined', this._mapPlayer(p));
        });

        s.on('playerLeft', (data) => {
            this._emit('playerLeft', data);
        });

        s.on('gameState', (players) => {
            const mapped = players.map(p => this._mapPlayer(p));
            this._emit('gameState', mapped);
        });

        s.on('playerHit', (data) => {
            this._emit('playerHit', data);
        });

        s.on('playerDied', (data) => {
            this._emit('playerDied', data);
        });

        s.on('playerRespawned', (p) => {
            this._emit('playerRespawned', this._mapPlayer(p));
        });

        s.on('leaderboard', (data) => {
            this._emit('leaderboard', data);
        });

        s.on('coinCollected', (data) => {
            this._emit('coinCollected', data);
        });

        // Server-authoritative coins (positions in server units → mapped to 3D)
        s.on('coinsState', (coins) => {
            this._emit('coinsState', coins.map(c => this._mapCoin(c)));
        });
        s.on('coinsSpawned', (coins) => {
            this._emit('coinsSpawned', coins.map(c => this._mapCoin(c)));
        });
        s.on('coinsRemoved', (ids) => {
            this._emit('coinsRemoved', ids);
        });

        // Match system events
        s.on('mapConfig', (data) => {
            this._emit('mapConfig', data);
        });
        s.on('matchTimer', (data) => {
            this._emit('matchTimer', data);
        });
        s.on('matchEnd', (data) => {
            this._emit('matchEnd', data);
        });
        s.on('matchStart', (data) => {
            this._emit('matchStart', data);
        });
        s.on('roundReset', (data) => {
            this._emit('roundReset', data);
        });
    }

    _mapPlayer(p) {
        const pos = fromServer(p.x, p.y);
        return {
            ...p,
            x3d: pos.x,
            z3d: pos.z,
            angle: p.angle
        };
    }

    _mapCoin(c) {
        const pos = fromServer(c.x, c.y);
        return { id: c.id, x3d: pos.x, z3d: pos.z, value: c.value };
    }

    _emit(event, data) {
        if (this.callbacks[event]) {
            this.callbacks[event](data);
        }
    }
}
