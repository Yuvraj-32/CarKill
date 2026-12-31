import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import { GameRoom, RULES } from '../server/GameRoom.js';
import { ClientSim, unpackCar } from '../shared/prediction.mjs';
import { VEHICLES, VEHICLE_IDS, START_VEHICLE } from '../shared/vehicles.mjs';
import { crash as watchCrash } from '../training/crash_feel.mjs';
import { CRASH } from '../shared/crash.mjs';
import { createSeededRng, HALF, RIVER, buildLayout, CITY, CRATES, RAMPS } from '../shared/layout.mjs';
import { POWERS, POWER_IDS, CRATE } from '../shared/powers.mjs';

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
    const stats = { err: [], jump: 0 }, pics = {}, speeds = {};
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
                const pose = s.pose(other), k = id + other, fast = Math.max(Math.hypot(...pose.v), speeds[k] ?? 0); speeds[k] = Math.hypot(...pose.v);      // it may have hit something in between
                if (pics[k] && now > 1500) stats.jump = Math.max(stats.jump, Math.hypot(...pose.p.map((v, i) => v - pics[k][i])) - fast * Math.min(dt / 1000, .1));
                pics[k] = pose.p;
            }
        }
    }
    stats.err.sort((a, b) => a - b);
    return { room, sims, median: stats.err[stats.err.length >> 1], p95: stats.err[Math.floor(stats.err.length * .95)], jump: stats.jump };
}
const weave = (id, t, s) => s.setInput(1, Math.sin(t * 1.7 + (id === 'B' ? 1 : 0)) * 0.9);

test('a crash looks the same on the screen as on the server, whatever the lag', () => {
    for (const oneWayMs of [1, 60, 110]) {
        let real = 0, seen = 0, apart = 0;
        for (let seed = 1; seed <= 12; seed++) { const r = watchCrash({ oneWayMs, seed }); if (r) { real += r.real.jolt + r.realFoe.jolt; seen += r.seen.jolt + r.foe.jolt; apart = Math.max(apart, r.apart); } }
        assert.ok(real > 0 && seen < real * 1.35, `${oneWayMs} ms: jolts ${real.toFixed(0)} on the server, ${seen.toFixed(0)} on the screen`);
        assert.ok(apart < 0.3, `${oneWayMs} ms: ${apart.toFixed(2)} m apart`);
    }
});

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

test('a fall long after the last push gives the kill to the opponent who did the most damage', () => {
    const room = new GameRoom(); clearLayout(room);
    for (const [id, type] of [['V', 'tank'], ['A', 'car'], ['B', 'car']]) room.addPlayer(id, id, type);
    const p = (id) => room.players.get(id);
    const hurt = (from, times) => { for (let i = 0; i < times; i++) { for (const q of room.players.values()) q.invulnerableUntil = 0; room._hitCooldowns.clear(); put(room, from, 60, 60); put(room, 'V', 60, 82, Math.PI / 2); put(room, from === 'A' ? 'B' : 'A', 250, 40); for (let n = 0; n < 130; n++) { room.queueInputs(from, ++seq, [[1, 0]]); room.step(); } } };
    let seq = 0; const fall = (type) => { room.tick += CRASH.pushClaim * 60 + 1; room.drainMessages(); room._hazardDeath({ id: 'V', type }); return events(room, 'playerDied')[0]; };
    hurt('A', 2); hurt('B', 1); assert.ok(p('V').health > 0 && p('V').hurtBy.get('A') > p('V').hurtBy.get('B') && p('V').hurtBy.get('B') > 0, 'both hurt it, A more');
    p('V').kills = 2; const coins = p('A').coins, d = fall('river');
    assert.deepEqual([d.killerId, d.killerName, d.hazard], ['A', 'A', 'river']); assert.deepEqual([p('A').kills, p('B').kills, p('V').kills, p('V').deaths], [1, 0, 1, 1]); assert.equal(p('A').coins, coins + RULES.killReward);
    room._spawn(p('V')); assert.equal(fall('pit').killerId, null, 'a new life starts clean'); assert.equal(p('A').kills, 1);
    room._spawn(p('V')); hurt('A', 2); hurt('B', 1); room.removePlayer('A'); assert.equal(fall('pit').killerId, 'B', 'A left: the next one'); assert.equal(p('B').kills, 1);
    room._spawn(p('V')); hurt('B', 1); p('V').power = 'repair'; room.usePower('V'); assert.equal(p('V').health, p('V').maxHealth); assert.equal(fall('pit').killerId, null, 'repaired to full: nothing to claim');
});

test('pushing a car into the river or a pit gives the kill, however gently', () => {
    const room = new GameRoom(); clearLayout(room); for (const id of ['A', 'V', 'C']) room.addPlayer(id, id, 'car');
    const p = (id) => room.players.get(id); let seq = 0;
    const go = (x, z, ax, az, yaw, ticks, throttle, driver = 'A') => {
        for (const q of room.players.values()) { if (q.health <= 0) room._spawn(q); q.invulnerableUntil = 0; }
        room._hitCooldowns.clear(); put(room, 'C', 250, 40); put(room, 'V', x, z, yaw); put(room, 'A', ax, az, yaw); p('V').hurtBy.clear(); p('V').thrownBy = p('A').thrownBy = null; p('V').hurtBy.set('C', 30); room.drainMessages();
        const died = []; for (let i = 0; i < ticks && !died.length; i++) { for (const id of ['A', 'V']) room.queueInputs(id, ++seq, [[id === driver ? throttle : 0, 0]]); room.step(); died.push(...events(room, 'playerDied')); }
        return died[0];
    };
    const z = RIVER.z1 - 12, shove = go(60, z, 60, z - 5, 0, 900, 0.35);
    assert.ok(shove, 'it went in'); assert.deepEqual([shove.killerId, shove.victimId, shove.hazard], ['A', 'V', 'river'], 'before the one who did damage'); assert.equal(p('A').kills, 1);
    const own = go(60, RIVER.z1 - 12, 60, RIVER.z1 - 17.5, 0, 600, 1, 'V');
    assert.deepEqual([own.victimId, own.killerId], ['V', 'C'], 'drove in alone: only damage counts');
    const rammer = go(60, z - 30, 60, z, 0, 900, 1, 'V');
    assert.ok(rammer); assert.notDeepEqual([rammer.victimId, rammer.killerId], ['V', 'A'], 'a parked car pushes nobody');
    room._spawn(p('V')); room._pushed('A', 'V'); room.tick += CRASH.pushClaim * 60 + 1; room.drainMessages(); room._hazardDeath({ id: 'V', type: 'pit' });
    assert.equal(events(room, 'playerDied')[0].killerId, null, 'long after the push it no longer counts');
});

test('most wanted: the leader pays more the longer they live, and the crown moves on', () => {
    const room = new GameRoom(); clearLayout(room); for (const id of ['A', 'B', 'C']) room.addPlayer(id, id, 'car');
    const p = (id) => room.players.get(id), { reward, every, grow, most, kills } = RULES.wanted, news = () => events(room, 'wanted');
    const wreck = (from, to) => { if (p(to).health <= 0) room._spawn(p(to)); p(to).health = 0; const before = p(from).coins; room._die(p(to), from, from, null, room._pay(p(from), p(to))); return p(from).coins - before; };
    news(); assert.equal(wreck('A', 'B'), RULES.killReward); assert.equal(room.getWanted(), null, 'one kill is not enough');
    for (let i = 1; i < kills; i++) wreck('A', 'B');
    assert.deepEqual(news(), [{ id: 'A', name: 'A', reward }]);
    for (let i = 0; i < every; i++) room.secondPassed(); assert.deepEqual(news(), [{ id: 'A', name: 'A', reward: reward + grow }]);
    for (let i = 0; i < 300; i++) room.secondPassed(); assert.equal(room.getWanted().reward, most, 'it stops growing');
    room.drainMessages(); assert.equal(wreck('C', 'A'), most); assert.equal(p('C').kills, 1);
    const d = room.drainMessages(); assert.ok(d.find(m => m.event === 'playerDied').data.wanted); assert.deepEqual(room.getWanted(), { id: 'A', name: 'A', reward }, 'still the leader, cheap again');
    for (let i = 0; i < every; i++) room.secondPassed(); assert.equal(room.getWanted().reward, reward, 'a wreck earns no time');
    while (p('C').kills < p('A').kills) wreck('C', 'B'); assert.equal(room.getWanted().id, 'A', 'equal: the crown stays');
    wreck('C', 'B'); assert.equal(room.getWanted().id, 'C'); room.removePlayer('C'); assert.equal(room.getWanted().id, 'A', 'gone: the next one');
});

test('final minute: every coin counts double, and it ends with the round', () => {
    const room = new GameRoom(); clearLayout(room); for (const id of ['A', 'B']) room.addPlayer(id, id, 'car'); const a = room.players.get('A'), b = room.players.get('B');
    const pick = () => { const { p } = room.physics.getState('A'), had = a.coins; room.coins.set('x', { id: 'x', x: p[0], z: p[2], value: 1, expiresAt: Infinity }); room._collectCoins(); return a.coins - had; };
    while (room.matchTimeLeft > RULES.finalSeconds + 1) room.secondPassed();
    assert.equal(pick(), 1); room.secondPassed(); assert.equal(pick(), 2); assert.equal(room._pay(a, b), RULES.killReward * 2);
    room._pay(a, b); room._findWanted(); assert.equal(room._pay(b, a), RULES.wanted.reward * 2);
    while (!room.secondPassed()); assert.equal(room.finalMinute, false); assert.equal(room.getWanted(), null);
    room.startNewRound(); assert.equal(room.times, 1); assert.equal(room.getWanted(), null);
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

test('after a round only the winner drives, and nobody can be hurt, fall for good or respawn', () => {
    const room = new GameRoom({ bots: 1 }); clearLayout(room); for (const id of ['A', 'B', 'C']) room.addPlayer(id, id, 'car');
    put(room, 'A', 60, 60, 0); put(room, 'B', 90, 60, 0); let k = 1;
    const go = (n) => { for (let i = 0; i < n; i++, k++) { for (const id of ['A', 'B', 'C']) room.queueInputs(id, k, [[1, 0]]); room.step(); } };
    go(40);
    const A = room.players.get('A'), C = room.players.get('C'); A.kills = 2; A.health = 0; C.health = 0; for (const p of [A, C]) room.physics.setEnabled(p.id, false);
    room.matchTimeLeft = 1; room.drainMessages(); assert.equal(room.secondPassed(), true);
    const said = room.drainMessages(), end = said.find(m => m.event === 'matchEnd').data; assert.equal(end.winnerId, 'A'); assert.ok(end.seconds >= 10 && end.seconds <= 15);
    assert.ok(A.health > 0 && said.findIndex(m => m.event === 'playerRespawned') < said.findIndex(m => m.event === 'matchEnd'), 'a wrecked winner is put back first');
    assert.equal(room.respawn('C', 'car'), false);
    put(room, 'A', 60, 60, 0); go(60); const b = room.physics.getState('B').p, a = room.physics.getState('A').p; go(120);
    const b2 = room.physics.getState('B').p, a2 = room.physics.getState('A').p;
    assert.ok(Math.hypot(b2[0] - b[0], b2[2] - b[2]) < 0.1, 'B is locked'); assert.ok(Math.hypot(a2[0] - a[0], a2[2] - a[2]) > 10, 'A drives');
    put(room, 'A', 120, 128); go(300); assert.ok(A.health > 0); assert.equal(A.kills, 2); assert.equal(room.getEnding().winnerId, 'A');
    room.startNewRound(); assert.equal(room.getEnding(), null); assert.equal(room.physics.solo, undefined, 'free again'); assert.ok(C.health > 0);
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
    room.startNewRound(); for (const id of ['B', 'C', 'D']) {                 // from where the game itself put them
        const from = room.physics.getState(id).p, p = room.players.get(id);
        for (let i = 0; i < 60; i++) { room.queueInputs(id, p.lastSeq + p.queue.length + 1, [[1, 0]]); room.step(); }
        const at = room.physics.getState(id).p, far = Math.hypot(at[0] - from[0], at[2] - from[2]); assert.ok(far > 2.5, `new round: ${id} moved only ${far.toFixed(2)} m`);
    }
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

/** B stands at (150, 60) and A drives into it. Returns the first 'hit' and both healths. */
function crash({ typeA = 'car', typeB = 'car', yawB, side = 0, from = 26, moveB = 0 }) {
    const room = new GameRoom(); clearLayout(room); room.addPlayer('A', 'A', typeA); room.addPlayer('B', 'B', typeB);
    for (const p of room.players.values()) p.invulnerableUntil = 0;
    put(room, 'B', 150, 60 + from, yawB); put(room, 'A', 150 + side, 60, 0); room.drainMessages();
    for (let i = 1; i < 240; i++) {
        room.queueInputs('A', i, [[1, 0]]); room.queueInputs('B', i, [[moveB, 0]]); room.step();
        const m = room.drainMessages(), hit = m.find(e => e.event === 'hit');
        if (hit) return { ...hit.data, died: m.filter(e => e.event === 'playerDied').map(e => e.data), a: room.players.get('A'), b: room.players.get('B') };
    }
    assert.fail('no crash');
}

test('crash types: head-on hurts both, side hurts more than rear, and only the car hit', () => {
    const head = crash({ yawB: Math.PI }), rear = crash({ yawB: 0 }), side = crash({ yawB: Math.PI / 2 }), other = crash({ yawB: -Math.PI / 2 });
    console.log('head-on', head.damage, head.attackerDamage, 'rear', rear.damage, 'side', side.damage, other.damage);
    assert.equal(head.type, 'headOn'); assert.ok(head.damage > 0 && head.attackerDamage > head.damage * 1.5, 'the one who charged is hurt more'); assert.ok(head.a.health < 80 && head.b.health < 80);
    assert.equal(rear.type, 'rear'); assert.equal(rear.attackerDamage, 0); assert.equal(rear.a.health, 80); assert.ok(rear.b.health < 80);
    for (const s of [side, other]) { assert.equal(s.type, 'side'); assert.equal(s.attackerId, 'A'); assert.equal(s.a.health, 80); }
    assert.ok(side.damage > rear.damage * 1.2 && rear.damage > (head.damage + head.attackerDamage) / 2 * 1.2, 'side > rear > head-on');
});

test('crash types hold for every vehicle, off-centre hits and slanted cars', () => {
    for (const type of VEHICLE_IDS) for (const other of ['car', type]) {
        const half = VEHICLES[type].bodyL * 0.3;
        for (const side of [-half, 0, half]) for (const slant of [-0.3, 0, 0.3]) {
            const c = crash({ typeA: other, typeB: type, yawB: Math.PI / 2 + slant, side, from: 30 });
            assert.equal(c.type, 'side', `${other} into the side of ${type}, ${side.toFixed(1)} m off, slant ${slant}: ${c.type}`); assert.equal(c.victimId, 'B');
        }
        for (const side of [-0.8, 0.8]) for (const slant of [-0.3, 0.3]) {
            assert.equal(crash({ typeA: other, typeB: type, yawB: slant, side, from: 30 }).type, 'rear', `${other} into the rear of ${type}`);
            assert.equal(crash({ typeA: other, typeB: type, yawB: Math.PI + slant, side, from: 30 }).type, 'headOn', `${other} head-on with ${type}`);
        }
    }
});

test('a nose in the side is the attacker, even against a faster car', () => {
    // B races past to the right and reaches A's nose with its side
    const room = new GameRoom(); clearLayout(room); room.addPlayer('A', 'A', 'car'); room.addPlayer('B', 'B', 'super'); for (const p of room.players.values()) p.invulnerableUntil = 0;
    put(room, 'A', 150, 60, 0); put(room, 'B', 120, 66, Math.PI / 2); room.drainMessages(); let hit;
    for (let i = 1; i < 240 && !hit; i++) { room.queueInputs('A', i, [[room.physics.getState('B').p[0] > 133 ? 1 : 0, 0]]); room.queueInputs('B', i, [[1, 0]]); room.step(); hit = events(room, 'hit')[0]; }
    assert.ok(hit, 'they met'); assert.equal(hit.attackerId, 'A'); assert.equal(hit.type, 'side');
});

test('a head-on can wreck both, and both score', () => {
    const room = new GameRoom(); clearLayout(room); room.addPlayer('A', 'A', 'super'); room.addPlayer('B', 'B', 'super');
    for (const p of room.players.values()) { p.invulnerableUntil = 0; p.health = 3; }
    put(room, 'A', 150, 60, 0); put(room, 'B', 150, 86, Math.PI); room.drainMessages(); let died = [];
    for (let i = 1; i < 240 && !died.length; i++) { for (const id of 'AB') room.queueInputs(id, i, [[1, 0]]); room.step(); died = events(room, 'playerDied'); }
    assert.equal(died.length, 2); for (const p of room.players.values()) { assert.equal(p.kills, 1); assert.equal(p.deaths, 1); assert.equal(p.health, 0); }
});

test('nobody can hurt a player whose screen is still loading', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1e6 });
    const room = new GameRoom(); clearLayout(room); room.addPlayer('A', 'A', 'tank'); room.addPlayer('B', 'B', 'car'); room.waitFor('B');
    const ram = () => {
        put(room, 'A', 100, 60, 0); put(room, 'B', 100, 80, Math.PI / 2); room._hitCooldowns.clear(); room.drainMessages();
        for (let i = 0; i < 180; i++) { const p = room.players.get('A'); room.queueInputs('A', p.lastSeq + p.queue.length + 1, [[1, 0]]); room.step(); }
        return events(room, 'hit').length;
    };
    const B = room.players.get('B');
    t.mock.timers.tick(5000); assert.equal(ram(), 0, 'still loading');
    put(room, 'B', 120, RIVER.z1 + 6); room.drainMessages(); for (let i = 0; i < 200 && B.life < 2; i++) room.step();
    assert.equal(events(room, 'playerRespawned').length, 1, 'pushed into the river: put back'); assert.equal(B.deaths, 0); assert.ok(B.health > 0);
    assert.equal(ram(), 0, 'still loading after that');
    room.queueInputs('B', 1, [[0, 0]]);                                     // the screen is ready
    t.mock.timers.tick(1500); assert.equal(ram(), 0, 'normal spawn protection');
    t.mock.timers.tick(600); assert.ok(ram() > 0, 'and then it is a target like any other');

    room.addPlayer('B', 'B', 'car'); room.waitFor('B');                      // one that never gets ready
    t.mock.timers.tick(9900); assert.equal(ram(), 0);
    t.mock.timers.tick(200); assert.ok(ram() > 0, 'protection has a limit');
});

test('everybody begins a round in the free car, bots too', () => {
    const room = new GameRoom({ bots: 2 }); room.addPlayer('A', 'A', START_VEHICLE, 'storm');
    assert.equal(VEHICLES[START_VEHICLE].price, 0); assert.ok([...room.players.values()].every(p => p.vehicleType === START_VEHICLE));
    const p = room.players.get('A'); p.coins = 12; p.health = 0; assert.ok(room.respawn('A', 'pickup')); assert.equal(p.vehicleType, 'pickup');
    room.startNewRound(); assert.equal(p.vehicleType, START_VEHICLE); assert.equal(p.coins, 0);
});

// ---- Power-ups (Toy Land) ------------------------------------------------
const toyRoom = (options) => { const room = new GameRoom(options); room.addPlayer('A', 'A', 'car', 'toy'); return room; };
/** The same without obstacles, and still without players. */
const flatToy = () => { const room = new GameRoom(); room._newMap('toy'); clearLayout(room); return room; };
const drive = (room, id, n, input = [0, 0, 0]) => { const p = room.players.get(id); for (let i = 0; i < n; i++) { room.queueInputs(id, p.lastSeq + p.queue.length + 1, [input]); room.step(); } };

test('Toy Land: roads and crates are free, and no other map has crates', () => {
    for (let seed = 0; seed < 60; seed++) {
        const l = buildLayout(seed, 'toy'); assert.ok(l.trees.length > 12 && l.boulders.length > 6 && l.pits.length > 2, `seed ${seed} is empty`);
        for (const o of [...l.boulders, ...l.pits, ...l.trees]) {
            const r = o.radius ?? 0.5;
            for (const x of CITY.avenues) assert.ok(Math.abs(o.x - x) > CITY.roadW / 2 + r, `seed ${seed}: on an avenue`);
            for (const z of CITY.streets) assert.ok(Math.abs(o.z - z) > CITY.roadW / 2 + r, `seed ${seed}: on a street`);
            for (const c of CRATES) assert.ok(Math.hypot(o.x - c.x, o.z - c.z) > r + 5, `seed ${seed}: crate blocked`);
            for (const q of RAMPS) assert.ok(Math.abs(o.x - q.x) > q.w / 2 + r || Math.abs(o.z - q.z) > q.d / 2 + r);
        }
    }
    for (const map of ['wasteland', 'toxic', 'storm', 'city']) assert.equal(buildLayout(1, map).crates, undefined);
    const other = new GameRoom(); other.addPlayer('A', 'A', 'car', 'storm'); assert.deepEqual(other.getCrates(), []); assert.equal(other.usePower('A'), false);
});

test('a crate is picked up once, swapped for another kind, and comes back', () => {
    const room = toyRoom(), p = room.players.get('A'), [c, d] = room.crates; c.power = 'nitro'; d.power = 'nitro';
    put(room, 'A', c.x, c.z); room.drainMessages(); drive(room, 'A', 8);
    assert.equal(p.power, 'nitro'); assert.equal(c.power, null); assert.deepEqual(events(room, 'crate').map(e => [e.i, e.by, e.got]), [[0, 'A', 'nitro']]);
    put(room, 'A', d.x, d.z); drive(room, 'A', 8); assert.equal(d.power, 'nitro', 'the same kind stays there');
    d.power = 'shock'; drive(room, 'A', 8); assert.equal(p.power, 'shock'); put(room, 'A', 150, 90);
    drive(room, 'A', CRATE.backAfter * 60 - 30); assert.equal(c.power, null); drive(room, 'A', 45); assert.ok(POWER_IDS.includes(c.power), 'back again');
    const unpacked = unpackCar(JSON.parse(JSON.stringify(room.getSnapshot()[0]))); assert.equal(unpacked.power, 'shock'); assert.equal(unpacked.shield, false);
});

test('nitro makes every vehicle faster for a while, then it is as before', () => {
    for (const type of VEHICLE_IDS) {
        const top = (nitro) => { const room = flatToy(); room.addPlayer('A', 'A', type); put(room, 'A', 10, 50, Math.PI / 2); const p = room.players.get('A');
            drive(room, 'A', 60, [1, 0, 0]); if (nitro) { p.power = 'nitro'; assert.ok(room.usePower('A')); } drive(room, 'A', 150, [1, 0, 0]); return Math.hypot(...room.physics.getState('A').v); };
        const plain = top(false), fast = top(true); assert.ok(fast > plain * 1.15 && fast < VEHICLES[type].maxSpeed * POWERS.nitro.speed * 1.03, `${type}: ${plain.toFixed(1)} → ${fast.toFixed(1)}`);
    }
});

test('repair mends part, and is kept when there is nothing to mend', () => {
    const room = toyRoom(), p = room.players.get('A'); p.power = 'repair';
    assert.equal(room.usePower('A'), false); assert.equal(p.power, 'repair');
    p.health = 10; assert.ok(room.usePower('A')); assert.equal(p.health, 10 + p.maxHealth * POWERS.repair.heal); assert.equal(p.power, null); assert.equal(room.usePower('A'), false, 'used up');
    p.health = p.maxHealth - 1; p.power = 'repair'; room.usePower('A'); assert.equal(p.health, p.maxHealth);
});

test('a shield takes one hit, or runs out', () => {
    const room = flatToy(); room.addPlayer('A', 'A', 'car'); room.addPlayer('B', 'B', 'car'); const B = room.players.get('B');
    const ram = () => { for (const p of room.players.values()) { p.invulnerableUntil = 0; p.health = p.maxHealth; } room._hitCooldowns.clear(); put(room, 'A', 150, 80, 0); put(room, 'B', 150, 96, Math.PI / 2); room.drainMessages(); for (let i = 0; i < 90; i++) { drive(room, 'A', 1, [1, 0, 0]); if (room._outbox.some(m => m.event === 'hit')) break; } return events(room, 'hit')[0]; };
    B.power = 'shield'; assert.ok(room.usePower('B'));
    const first = ram(); assert.deepEqual(first.blocked, ['B']); assert.equal(first.damage, 0); assert.equal(B.health, B.maxHealth);
    const second = ram(); assert.equal(second.blocked, undefined); assert.ok(second.damage > 0);
    B.power = 'shield'; room.usePower('B'); room.tick += POWERS.shield.seconds * 60; assert.ok(ram().damage > 0, 'ran out');
});

test('a shockwave throws near cars away, not far, loading or own ones, and nobody rolls over', () => {
    for (const type of VEHICLE_IDS) {
        const room = flatToy(); room.addPlayer('A', 'A', 'car'); for (const id of ['B', 'C', 'D']) room.addPlayer(id, id, type); const now = (id) => room.physics.getState(id);
        for (const p of room.players.values()) p.invulnerableUntil = 0; room.waitFor('D');
        put(room, 'A', 150, 90); put(room, 'B', 154, 90); put(room, 'C', 150, 104); put(room, 'D', 150, 85); drive(room, 'A', 20);
        room.players.get('A').power = 'shock'; assert.ok(room.usePower('A')); drive(room, 'A', 90);
        const b = now('B'); assert.ok(b.p[0] > 158, `${type} thrown to ${b.p[0].toFixed(1)}`); assert.ok(1 - 2 * (b.q[0] ** 2 + b.q[2] ** 2) > 0.8, `${type} rolled over`);
        assert.ok(Math.hypot(now('C').p[0] - 150, now('C').p[2] - 104) < 1.5, 'far away'); assert.ok(Math.hypot(now('D').p[0] - 150, now('D').p[2] - 85) < 1.5, 'still loading'); assert.ok(Math.hypot(now('A').p[0] - 150, now('A').p[2] - 90) < 1.5);
    }
});

test('a shockwave does damage: more up close, a shield stops it, and it can wreck', () => {
    const room = flatToy(); for (const id of ['A', 'B', 'C', 'D', 'E']) room.addPlayer(id, id, 'car');
    const p = (id) => room.players.get(id); for (const q of room.players.values()) q.invulnerableUntil = 0;
    put(room, 'A', 150, 90); put(room, 'B', 154, 90); put(room, 'C', 150, 100); put(room, 'D', 146, 90); put(room, 'E', 200, 90); drive(room, 'A', 20);
    p('D').shieldUntil = room.tick + 600; const wave = () => { room.drainMessages(); p('A').power = 'shock'; room.usePower('A'); return room.drainMessages(); };
    const hits = wave().filter(m => m.event === 'hit').map(m => m.data); assert.equal(hits.length, 3);
    const lost = (id) => p(id).maxHealth - p(id).health; assert.ok(lost('B') > lost('C') && lost('C') >= 10 && lost('B') <= POWERS.shock.damage, `${lost('B')} ${lost('C')}`);
    assert.deepEqual([lost('A'), lost('D'), lost('E'), p('D').shieldUntil], [0, 0, 0, 0]); assert.deepEqual(hits.find(h => h.victimId === 'D').blocked, ['D']);
    put(room, 'B', 154, 90); put(room, 'C', 250, 40); put(room, 'D', 250, 60); p('B').health = 5; const m = wave();
    assert.equal(m.find(e => e.event === 'playerDied').data.killerId, 'A'); assert.equal(p('A').kills, 1); assert.equal(p('A').coins, RULES.killReward);
});

test('a shockwave that throws a car into the river gives its user the kill', () => {
    const room = flatToy(); for (const id of ['A', 'B', 'C']) room.addPlayer(id, id, 'car');
    const p = (id) => room.players.get(id), x = 60, z = RIVER.z1 - 5;
    const ready = () => { for (const q of room.players.values()) q.invulnerableUntil = 0; put(room, 'C', 250, 40); put(room, 'A', x, z - 5); put(room, 'B', x, z); drive(room, 'A', 5); room.drainMessages(); };
    ready(); p('B').hurtBy.set('C', 30); p('A').power = 'shock'; assert.ok(room.usePower('A')); drive(room, 'A', 240);
    const d = events(room, 'playerDied'); assert.equal(d.length, 1); assert.deepEqual([d[0].killerId, d[0].victimId, d[0].hazard], ['A', 'B', 'river'], 'before the one who did damage');
    assert.deepEqual([p('A').kills, p('C').kills], [1, 0]);
    room._spawn(p('B')); assert.equal(p('B').thrownBy, null); ready(); put(room, 'B', x, z - 14); p('A').power = 'shock'; room.usePower('A'); assert.equal(p('B').thrownBy.id, 'A');
    room.physics.step(); put(room, 'B', 200, 60); drive(room, 'A', POWERS.shock.claim * 60 + 5); p('B').hurtBy.set('C', 30); room.drainMessages(); room._hazardDeath({ id: 'B', type: 'pit' });
    assert.equal(events(room, 'playerDied')[0].killerId, 'C', 'long after the push only damage counts');
});

test('the browser follows a car with nitro as well as one without', () => {
    const err = (nitro) => {
        const room = flatToy(); room.addPlayer('A', 'A', 'car'); put(room, 'A', 20, 50, Math.PI / 2);
        const s = new ClientSim(RAPIER, room.map, 'A'); s.physics.dispose(); s.physics = new room.physics.constructor(RAPIER, room.layout); room.describePlayers().forEach(d => s.place(d));
        const wire = []; let worst = 0;
        for (let i = 0; i < 260; i++) {
            s.setInput(1, Math.sin(i / 25) * 0.3); s.advance(1 / 60 + 1e-9); const out = s.takeInputs(); if (out) wire.push([i + 5, () => room.queueInputs('A', out.first, out.inputs)]);
            if (nitro && i === 60) { room.players.get('A').power = 'nitro'; room.usePower('A'); }
            room.step(); if (i % 3 === 0) { const snap = JSON.stringify(room.getSnapshot()); wire.push([i + 5, () => s.applySnapshot(JSON.parse(snap).map(unpackCar))]); }
            for (let j = 0; j < wire.length; j++) if (wire[j][0] <= i) { wire.splice(j--, 1)[0][1](); }
            if (i > 90) worst = Math.max(worst, s.lastError);
        }
        return worst;
    };
    const plain = err(false), fast = err(true); assert.ok(fast < plain + 0.15, `error ${plain.toFixed(3)} → ${fast.toFixed(3)} m`);
});

test('bots fetch crates and use what they carry', () => {
    const used = {}, falls = { n: 0 }; let got = 0, games = 0; const uses = () => Object.values(used).reduce((a, b) => a + b, 0);
    // Matches are random: play until they have shown it, at most 12 minutes.
    for (; games < 8 && (games < 3 || got < 6 || uses() < 4); games++) {
        const room = toyRoom({ bots: 2 });
        for (let i = 0; i < 60 * 60 * 1.5; i++) { room.step(); if (i % 60 === 0) for (const { event, data } of room.drainMessages()) { if (event === 'power') used[data.kind] = (used[data.kind] || 0) + 1; if (event === 'crate' && data.by?.startsWith('bot')) got++; if (event === 'playerDied' && data.hazard && data.victimId.startsWith('bot')) falls.n++; } }
    }
    console.log(`  ${games * 1.5} minutes, 2 bots: ${got} crates, used ${JSON.stringify(used)}, falls ${falls.n}`);
    assert.ok(got >= 6, `only ${got} crates`); assert.ok(uses() >= 4, `used only ${uses()}`);
});
