// ============================================================================
// Network.js — Socket.io wrapper. All positions are metres, same as the scene.
// ============================================================================
import { SERVER } from './App.js';

const EVENTS = ['thoughts', 'init', 'playerJoined', 'playerLeft', 'playerRespawned', 'playerDied', 'hit', 'snap', 'leaderboard',
    'coinCollected', 'coinsSpawned', 'coinsRemoved', 'matchTimer', 'matchEnd', 'roundReset', 'votes', 'crate', 'power', 'banked', 'wanted'];

const WAKING = 'Waking up the server — this can take a minute…';

export class Network {
    constructor() { this.socket = null; this._handlers = {}; }

    on(event, handler) { this._handlers[event] = handler; }
    _emit(event, ...args) { this._handlers[event]?.(...args); }

    /** Connect, and join once the promise `ready` is done. After a dropped connection it rejoins by itself. */
    connect(name, getVehicleType, getMap, ready, getPurse) {
        const s = this.socket = SERVER ? io(SERVER) : io();       // global from /socket.io/socket.io.js
        const status = (state, text) => this._emit('status', { state, text });
        // The free server sleeps when nobody plays, and needs up to a minute to wake up.
        const waking = setTimeout(() => { if (!s.connected) status('connecting', WAKING); }, 5000);
        let met = false;
        s.on('connect', async () => {
            met = true; clearTimeout(waking); status('ok', 'Connected');
            const { id } = s;
            await ready;
            if (s.id === id) s.emit('playerJoin', { name, vehicleType: getVehicleType(), map: getMap(), ...getPurse() });
        });
        s.on('disconnect', () => status('error', 'Connection lost — reconnecting…'));
        s.on('connect_error', () => status('connecting', met ? 'No connection — trying again…' : WAKING));
        s.io.on('reconnect_attempt', () => { if (met) status('connecting', 'Reconnecting…'); });
        for (const e of EVENTS) s.on(e, (...args) => this._emit(e, ...args));
    }

    get id() { return this.socket?.id ?? null; }
    sendInputs(first, inputs) { if (this.socket?.connected) this.socket.emit('input', first, inputs); }
    usePower() { this.socket?.emit('usePower'); }
    watchBots(on) { this.socket?.emit('watchBots', on); }
    vote(map) { this.socket?.emit('vote', map); }
    requestRespawn(vehicleType) { this.socket?.emit('requestRespawn', { vehicleType }); }
    disconnect() { this.socket?.disconnect(); }
}
