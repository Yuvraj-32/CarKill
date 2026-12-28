// ============================================================================
// Network.js — Socket.io wrapper. All positions are metres, same as the scene.
// ============================================================================
const EVENTS = ['thoughts', 'init', 'playerJoined', 'playerLeft', 'playerRespawned', 'playerDied', 'hit', 'snap', 'leaderboard',
    'coinCollected', 'coinsSpawned', 'coinsRemoved', 'matchTimer', 'matchEnd', 'roundReset', 'votes'];

export class Network {
    constructor() { this.socket = null; this._handlers = {}; }

    on(event, handler) { this._handlers[event] = handler; }
    _emit(event, ...args) { this._handlers[event]?.(...args); }

    /** Connect and join. After a dropped connection it rejoins by itself. */
    connect(name, getVehicleType, getMap) {
        const s = this.socket = io();       // global from /socket.io/socket.io.js
        const status = (state, text) => this._emit('status', { state, text });
        s.on('connect', () => { status('ok', 'Connected'); s.emit('playerJoin', { name, vehicleType: getVehicleType(), map: getMap() }); });
        s.on('disconnect', () => status('error', 'Connection lost — reconnecting…'));
        s.on('connect_error', () => status('connecting', 'Connecting…'));
        s.io.on('reconnect_attempt', () => status('connecting', 'Reconnecting…'));
        for (const e of EVENTS) s.on(e, (...args) => this._emit(e, ...args));
    }

    get id() { return this.socket?.id ?? null; }
    sendInputs(first, inputs) { if (this.socket?.connected) this.socket.emit('input', first, inputs); }
    watchBots(on) { this.socket?.emit('watchBots', on); }
    vote(map) { this.socket?.emit('vote', map); }
    requestRespawn(vehicleType) { this.socket?.emit('requestRespawn', { vehicleType }); }
    disconnect() { this.socket?.disconnect(); }
}
