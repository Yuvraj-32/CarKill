import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import { GameRoom, RULES } from '../server/GameRoom.js';
import { ClientSim, unpackCar } from '../shared/prediction.mjs';
import { createSeededRng, HALF, RIVER } from '../shared/layout.mjs';

const events = (room, name) => room.drainMessages().filter(m => m.event === name).map(m => m.data);
const put = (room, id, x, z, yaw = 0) => room.physics.placeCar(id, x, z, yaw);
const clearLayout = (room) => { room.layout.boulders.length = 0; room.layout.trees.length = 0; room.layout.pits.length = 0; room.physics.dispose(); room.physics = new room.physics.constructor(RAPIER, room.layout); };

/** Two browsers talking to a real GameRoom through a fake network. */
function network({ oneWayMs, jitterMs, seconds, seed = 1, drive }) {
    const rng = createSeededRng(seed), room = new GameRoom(); clearLayout(room);
    const ids = ['A', 'B'], wire = [], sims = {};
    room.addPlayer('A', 'A', 'car'); room.addPlayer('B', 'B', 'pickup');
    put(room, 'A', 60, 60, 1.5); put(room, 'B', 60, 90, 1.5);
    for (const id of ids) { const s = sims[id] = new ClientSim(RAPIER, room.map, id); s.physics.dispose(); s.physics = new room.physics.constructor(RAPIER, room.layout); s.views.clear(); room.describePlayers().forEach(d => s.place(d)); }
    const last = {}; // sockets are ordered: never deliver before the previous packet
    const send = (now, key, fn) => { const at = Math.max(now + oneWayMs + rng() * jitterMs, last[key] || 0); last[key] = at; wire.push({ at, fn }); };
    const stats = { err: [], jump: 0 }, pics = {};
    let serverClock = 0;
    for (let now = 0, frame = 0; now < seconds * 1000; frame++) {
        const dt = 14 + rng() * 22; now += dt;                            // uneven 28–70 fps
        for (let i = 0; i < wire.length; i++) if (wire[i].at <= now) { wire.splice(i--, 1)[0].fn(); }
        while (serverClock < now) { serverClock += 1000 / 60; room.step(); if (room.tick % 3 === 0) { const snap = JSON.stringify(room.getSnapshot()); for (const id of ids) send(serverClock, 's' + id, () => sims[id].applySnapshot(JSON.parse(snap).map(unpackCar))); } }
        for (const id of ids) {
            const s = sims[id]; drive(id, now / 1000, s); s.advance(dt / 1000);
            const out = s.takeInputs(); if (out) send(now, 'c' + id, () => room.queueInputs(id, out.first, out.inputs));
            if (now > 1500) stats.err.push(s.lastError);
            for (const other of ids) { // picture must move no further than its speed allows
                const pose = s.pose(other), k = id + other;
                if (pics[k] && now > 1500) stats.jump = Math.max(stats.jump, Math.hypot(...pose.p.map((v, i) => v - pics[k][i])) - Math.hypot(...pose.v) * Math.min(dt / 1000, .1));
                pics[k] = pose.p;
            }
        }
    }
    stats.err.sort((a, b) => a - b);
    return { room, sims, median: stats.err[stats.err.length >> 1], p95: stats.err[Math.floor(stats.err.length * .95)], jump: stats.jump };
}
const weave = (id, t, s) => s.setInput(1, Math.sin(t * 1.7 + (id === 'B' ? 1 : 0)) * 0.9);

test('prediction stays accurate while drifting on the handbrake', () => {
    const drift = (id, t, s) => s.setInput(1, Math.sin(t * 1.7 + (id === 'B' ? 1 : 0)) * 0.9, t % 2.5 < 0.7 ? 1 : 0);
    const r = network({ oneWayMs: 60, jitterMs: 20, seconds: 12, drive: drift });
    console.log(`drifting: error median ${r.median.toFixed(3)} m, 95% ${r.p95.toFixed(2)} m, worst picture jump ${r.jump.toFixed(2)} m`);
    assert.ok(r.median < 0.45, `median ${r.median}`); assert.ok(r.p95 < 2, `p95 ${r.p95}`); assert.ok(r.jump < 1, `jump ${r.jump}`);
});

for (const [name, oneWayMs, jitterMs] of [['local', 1, 2], ['typical 120 ms ping', 60, 20], ['bad 300 ms ping', 150, 60]]) {
    test(`prediction stays accurate and smooth: ${name}`, () => {
        const r = network({ oneWayMs, jitterMs, seconds: 12, drive: weave });
        console.log(`${name}: error median ${r.median.toFixed(3)} m, 95% ${r.p95.toFixed(2)} m, worst picture jump ${r.jump.toFixed(2)} m`);
        assert.ok(r.median < 0.35, `median ${r.median}`); assert.ok(r.p95 < 1.5, `p95 ${r.p95}`); assert.ok(r.jump < 0.8, `jump ${r.jump}`);
    });
}

test('ramming damages the slower car, protects spawns, and kills award coins', () => {
    const room = new GameRoom(); clearLayout(room); room.addPlayer('A', 'A', 'tank'); room.addPlayer('B', 'B', 'car');
    let seq = 0; const go = (n) => { for (let i = 0; i < n; i++) { room.queueInputs('A', ++seq, [[1, 0]]); room.step(); } };
    put(room, 'A', 60, 60); put(room, 'B', 60, 80); room.drainMessages(); go(120);
    assert.equal(events(room, 'hit').length, 0, 'spawn protection'); assert.equal(room.players.get('B').health, 80);
    let kills = 0;
    for (let round = 0; round < 12 && !kills; round++) {
        for (const p of room.players.values()) p.invulnerableUntil = 0; room._hitCooldowns.clear();
        put(room, 'A', 60, 60); put(room, 'B', 60, 82); go(120);
        const m = room.drainMessages(); const hit = m.find(e => e.event === 'hit');
        assert.ok(hit && hit.data.attackerId === 'A' && hit.data.victimId === 'B' && hit.data.damage >= 10); kills = m.filter(e => e.event === 'playerDied').length;
        if (kills) assert.equal(m.find(e => e.event === 'coinsSpawned').data.length, 5);
    }
    assert.equal(kills, 1); assert.equal(room.players.get('A').kills, 1); assert.ok(room.players.get('A').coins >= RULES.killReward);
    const b = room.players.get('B'); assert.equal(room.respawn('B', 'tank'), false, 'cannot afford a tank');
    b.coins = 12; assert.equal(room.respawn('B', 'pickup'), true); assert.equal(b.coins, 2); assert.equal(b.health, 120); assert.equal(room.respawn('B', 'car'), false, 'alive');
});

test('river kills, and its coins land somewhere reachable', () => {
    const room = new GameRoom(); clearLayout(room); room.addPlayer('A', 'A', 'car'); put(room, 'A', 120, 128); room.players.get('A').kills = 2; room.drainMessages();
    for (let i = 1; i < 300; i++) { room.queueInputs('A', i, [[0.4, 0]]); room.step(); }
    const m = room.drainMessages(), died = m.filter(e => e.event === 'playerDied');
    assert.equal(died.length, 1); assert.equal(died[0].data.hazard, 'river'); assert.equal(room.players.get('A').kills, 1);
    for (const c of m.find(e => e.event === 'coinsSpawned').data) assert.ok(c.z < RIVER.z1 || c.z > RIVER.z2, `coin in river ${c.z}`);
});

test('cheating and junk input cannot move a car faster or crash the server', () => {
    const run = (perTick) => { const room = new GameRoom(); clearLayout(room); room.addPlayer('A', 'A', 'car'); put(room, 'A', 20, 60, Math.PI / 2); let seq = 1;
        for (let i = 0; i < 180; i++) { for (let k = 0; k < perTick; k++) room.queueInputs('A', seq++, [[99, 0]]); room.step(); } return room.physics.getState('A').p[0]; };
    assert.ok(Math.abs(run(1) - run(8)) < 1.5);
    const room = new GameRoom(); room.addPlayer('A', 'A', '__proto__'); assert.equal(room.players.get('A').vehicleType, 'car');
    for (const [s, i] of [[NaN, [[1, 1]]], [1, 'x'], [1, [null, 5, {}]], [2, [[NaN, Infinity]]], [1e300, [[1, 1]]], [undefined, undefined], [3, Array(999).fill([1, 1])]]) { room.queueInputs('A', s, i); room.step(); }
    room.queueInputs('ghost', 1, [[1, 1]]); assert.ok(room.physics.getState('A').p.every(Number.isFinite));
});

test('round ends, resets everyone and builds a new map', () => {
    const room = new GameRoom(); room.addPlayer('A', 'A', 'car'); room.players.get('A').kills = 3; room.matchTimeLeft = 1; const old = room.map.seed;
    assert.equal(room.secondPassed(), true); assert.equal(events(room, 'matchEnd')[0].winnerId, 'A'); room.startNewRound();
    assert.notEqual(room.map.seed, old); assert.equal(room.players.get('A').kills, 0); assert.equal(room.matchState, 'playing'); room.step(); room.removePlayer('A'); room.step();
});

// Real players join a world that is already running. (Rapier froze those cars once.)
const drives = (room, id) => {
    put(room, id, 60 + 25 * [...room.players.keys()].indexOf(id), 60, 0);
    const p = room.players.get(id), z0 = room.physics.getState(id).p[2];
    for (let i = 0; i < 90; i++) { room.queueInputs(id, p.lastSeq + p.queue.length + 1, [[1, 0]]); room.step(); }
    return room.physics.getState(id).p[2] - z0;
};
const wait = (room, n) => { for (let i = 0; i < n; i++) room.step(); };
const moves = (room, id, why, least = 8) => { const d = drives(room, id); assert.ok(d > least, `${why}: ${id} moved only ${d.toFixed(2)} m`); };

test('after a round change the server still obeys the player straight away', () => {
    const room = new GameRoom(); room.addPlayer('A', 'A', 'car');
    let sim = null;
    const startMap = () => { sim = new ClientSim(RAPIER, room.map, 'A', sim); room.describePlayers().forEach(d => sim.place(d)); };
    const drive = (seconds) => {
        const from = room.physics.getState('A').p; let far = 0, err = 0;
        for (let i = 0; i < seconds * 60; i++) {
            sim.setInput(1, 0); sim.advance(1 / 60 + 1e-9);
            const out = sim.takeInputs(); if (out) room.queueInputs('A', out.first, out.inputs);
            room.step();
            if (i % 3 === 0) sim.applySnapshot(JSON.parse(JSON.stringify(room.getSnapshot())).map(unpackCar));
            const p = room.physics.getState('A').p; far = Math.max(far, Math.hypot(p[0] - from[0], p[2] - from[2])); err = Math.max(err, sim.lastError);
        }
        return { far, err };
    };
    startMap(); drive(20);
    for (let round = 2; round <= 4; round++) {
        room.startNewRound(); clearLayout(room);
        room.players.get('A').life--; room._spawn(room.players.get('A'));
        startMap(); sim.physics.dispose(); sim.physics = new room.physics.constructor(RAPIER, room.layout); sim.views.clear(); room.describePlayers().forEach(d => sim.place(d));
        const { far, err } = drive(1.5);
        assert.ok(far > 8, `round ${round}: the server moved the car only ${far.toFixed(1)} m`);
        assert.ok(err < 0.5, `round ${round}: browser and server disagree by ${err.toFixed(2)} m`);
    }
});

test('cars that join, rejoin, respawn or change vehicle mid-game can drive', () => {
    const room = new GameRoom(); clearLayout(room); wait(room, 120);
    room.addPlayer('A', 'A', 'car'); wait(room, 60); moves(room, 'A', 'joined a running world');
    room.addPlayer('B', 'B', 'tank'); wait(room, 1); moves(room, 'B', 'second to join'); moves(room, 'A', 'after B joined');
    room.removePlayer('A'); wait(room, 60); moves(room, 'B', 'after A left');
    room.addPlayer('C', 'C', 'van'); room.addPlayer('D', 'D', 'pickup'); moves(room, 'C', 'joined after a leave'); moves(room, 'D', 'joined together');
    for (const type of ['van', 'car']) {        // same vehicle, then a different one
        put(room, 'C', 150, RIVER.z1 + 12 - 6, 0); for (let i = 0; i < 400 && room.players.get('C').health > 0; i++) room.step();
        assert.equal(room.players.get('C').health, 0, 'river kills'); wait(room, 200);
        room.players.get('C').coins = 60; room.respawn('C', type); assert.ok(room.players.get('C').health > 0, 'respawned'); wait(room, 30); moves(room, 'C', `respawned as ${type}`);
    }
    room.startNewRound(); room.layout.pits.length = 0; for (const id of ['B', 'C', 'D']) moves(room, id, 'new round', 1.5);      // a rock may be in the way
});

test('map choice: an empty arena switches at once, a busy one counts votes', () => {
    const room = new GameRoom();
    room.addPlayer('A', 'A', 'car', 'city'); assert.equal(room.map.theme, 'city');
    const seed = room.map.seed;
    room.addPlayer('B', 'B', 'car', 'toxic'); assert.equal(room.map.theme, 'city', 'nobody is thrown out of a running game'); assert.equal(room.map.seed, seed);
    room.addPlayer('C', 'C', 'car', 'toxic'); room.addPlayer('D', 'D', 'car', 'no such map');
    assert.deepEqual([room.countVotes().city, room.countVotes().toxic], [1, 2]);
    room.startNewRound(); assert.equal(room.map.theme, 'toxic', 'most votes win');
    for (const bad of ['__proto__', null, {}, 7]) room.vote('A', bad);
    room.vote('nobody', 'city'); assert.equal(room.countVotes().city, 0);
});

test('map votes: a tie is drawn among the tied maps, no votes means any map', () => {
    const seen = new Set(), any = new Set();
    for (let i = 0; i < 60; i++) {
        const room = new GameRoom(); room.addPlayer('A', 'A', 'car', 'city'); room.addPlayer('B', 'B', 'car', 'storm');
        seen.add(room._winningMap());
        room.vote('A', null); room.vote('B', null); assert.equal(room._winningMap(), null);
        if (i < 25) { room.startNewRound(); any.add(room.map.theme); }
        room.physics.dispose();
    }
    assert.deepEqual([...seen].sort(), ['city', 'storm']); assert.ok(any.size > 1);
});

test('a new map replaces the finished one when everybody has left', () => {
    const room = new GameRoom(); room.addPlayer('A', 'A', 'car', 'city'); const { round } = room;
    room.removePlayer('A'); room.addPlayer('B', 'B', 'car', 'storm');
    assert.equal(room.map.theme, 'storm'); assert.notEqual(room.round, round, 'the old round timer can tell that it is stale');
});

test('every vehicle starts with open road ahead', () => {
    for (const map of ['storm', 'city']) for (const type of ['bus', 'super']) for (let i = 0; i < 8; i++) {
        const room = new GameRoom(); room.addPlayer('A', 'A', type, map); wait(room, 20);
        const a = room.physics.getState('A').p; let seq = 1;
        for (let k = 0; k < 90; k++) { room.queueInputs('A', seq++, [[1, 0, 0]]); room.step(); }
        const b = room.physics.getState('A').p, d = Math.hypot(b[0] - a[0], b[2] - a[2]);
        assert.ok(d > 8.5 && room.players.get('A').health > 0, `${type} on ${map}: ${d.toFixed(1)} m in 1.5 s`);
    }
});
