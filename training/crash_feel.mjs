// How steady the picture is in a crash: the drawn cars compared with what the server's cars really did.
//   node training/crash_feel.mjs [crashes=60] [one-way ms …]
import RAPIER from '@dimforge/rapier3d-compat';
import { GameRoom } from '../server/GameRoom.js';
import { ClientSim, unpackCar } from '../shared/prediction.mjs';
import { createSeededRng } from '../shared/layout.mjs';
import { VEHICLE_IDS } from '../shared/vehicles.mjs';

const yawOf = (q) => Math.atan2(2 * (q[0] * q[2] + q[3] * q[1]), 1 - 2 * (q[0] ** 2 + q[1] ** 2)), wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** One path of [t, x, z, yaw] at even times → how much it shakes. */
function shake(path) {
    let turn = 0, flips = 0, last = 0, jolt = 0, snap = 0;
    const dt = path[1][0] - path[0][0], at = path.map(p => p);
    for (let i = 1; i < at.length; i++) {
        const dy = wrap(at[i][3] - at[i - 1][3]) / dt; turn += Math.abs(dy) * dt; snap = Math.max(snap, Math.abs(dy));
        if (Math.abs(dy) > 0.6) { if (last && Math.sign(dy) !== last) flips++; last = Math.sign(dy); }
        if (i > 1) jolt += Math.hypot(at[i][1] - 2 * at[i - 1][1] + at[i - 2][1], at[i][2] - 2 * at[i - 1][2] + at[i - 2][2]) / dt;     // sum of speed changes, m/s
    }
    return { turn, flips, snap, jolt };
}

export function crash({ oneWayMs, seed, seconds = 3 }) {
    const rng = createSeededRng(seed), jitter = oneWayMs > 5 ? oneWayMs / 4 : 1, room = new GameRoom(), L = room.layout, FRAME = 1000 / 60;
    L.boulders.length = L.trees.length = L.pits.length = 0; room.physics.dispose(); room.physics = new room.physics.constructor(RAPIER, L);
    const pick = () => VEHICLE_IDS[Math.floor(rng() * VEHICLE_IDS.length)];
    room.addPlayer('A', 'A', pick()); room.addPlayer('B', 'B', pick(), null, true);
    room.crew.input = () => foe;                         // B is driven on the server, like a bot
    let foe = { throttle: 1, steer: 0, hand: 0 };
    const way = rng() * 6.28, gap = 26 + rng() * 14, off = (rng() - 0.5) * 3;
    room.physics.placeCar('A', 80, 70, 0); room.physics.placeCar('B', 80 + Math.sin(way) * gap + off, 70 + Math.cos(way) * gap, way + Math.PI);
    for (const p of room.players.values()) { p.maxHealth = p.health = 1e6; }
    const sim = new ClientSim(RAPIER, room.map, 'A'); sim.physics.dispose(); sim.physics = new room.physics.constructor(RAPIER, L); room.describePlayers().forEach(d => sim.place(d));
    const chase = (from, to) => { const d = Math.atan2(to.p[0] - from.p[0], to.p[2] - from.p[2]); return Math.max(-1, Math.min(1, wrap(d - yawOf(from.q)) * 2)); };
    const wire = [], last = {}, send = (now, key, fn) => { const at = Math.max(now + oneWayMs + rng() * jitter, last[key] || 0); last[key] = at; wire.push({ at, fn }); };
    const step = room.physics.step.bind(room.physics); let hit = null, clock = 0; room.physics.step = () => { const r = step(); if (hit === null && r.impacts.some(i => i.b && i.closing > 6)) hit = clock; return r; };
    const real = { A: [], B: [] }, seen = { A: [], B: [] }, apart = [];
    let steerA = 0;
    for (let now = 0; now < 6000 && (hit === null || now < hit + seconds * 1000); now += FRAME) {
        for (let i = 0; i < wire.length; i++) if (wire[i].at <= now) wire.splice(i--, 1)[0].fn();
        while (clock < now) {
            clock += FRAME; const a = room.physics.getState('A'), b = room.physics.getState('B');
            foe = { throttle: 1, steer: chase(b, a), hand: 0 }; room.step();
            for (const id of 'AB') { const s = room.physics.getState(id); real[id].push([clock / 1000, s.p[0], s.p[2], yawOf(s.q)]); }
            if (room.tick % 3 === 0) { const snap = JSON.stringify(room.getSnapshot()); send(clock, 's', () => sim.applySnapshot(JSON.parse(snap).map(unpackCar))); }
        }
        const a = sim.pose('A'), b = sim.pose('B'), want = chase(a, b); steerA = Math.abs(want) < 0.25 ? 0 : Math.sign(want);     // keys: all or nothing
        sim.setInput(1, steerA); sim.advance(FRAME / 1000);
        const out = sim.takeInputs(); if (out) send(now, 'c', () => room.queueInputs('A', out.first, out.inputs));
        for (const id of 'AB') { const s = sim.pose(id); seen[id].push([now / 1000, s.p[0], s.p[2], yawOf(s.q)]); }
        if (hit !== null) apart.push(sim.lastError);
    }
    sim.dispose(); room.physics.dispose();
    if (hit === null) return null;
    const from = (l, t) => l.filter(p => p[0] > t);
    const t = hit / 1000 - 0.15;
    return { real: shake(from(real.A, t)), seen: shake(from(seen.A, t)), realFoe: shake(from(real.B, t)), foe: shake(from(seen.B, t)), apart: Math.max(...apart) };
}

if (process.argv[1]?.endsWith('crash_feel.mjs')) {
    const n = Number(process.argv[2] ?? 60), waits = process.argv.slice(3).map(Number), mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
    for (const w of waits.length ? waits : [1, 30, 60, 110]) {
        const all = []; for (let s = 1; s <= n; s++) { const r = crash({ oneWayMs: w, seed: s }); if (r) all.push(r); }
        const f = (who, k) => mean(all.map(r => r[who][k])).toFixed(k === 'flips' ? 1 : 1);
        console.log(`one-way ${w} ms, ${all.length} crashes, 3 s each (server → screen)`);
        for (const [name, a, b] of [['own car  ', 'real', 'seen'], ['other car', 'realFoe', 'foe']]) console.log(`  ${name} turned ${f(a, 'turn')} → ${f(b, 'turn')} rad | changed turning direction ${f(a, 'flips')} → ${f(b, 'flips')}× | fastest spin ${f(a, 'snap')} → ${f(b, 'snap')} rad/s | jolts ${f(a, 'jolt')} → ${f(b, 'jolt')} m/s`);
        console.log(`  furthest apart from the server: ${mean(all.map(r => r.apart)).toFixed(2)} m`);
    }
}
