// ============================================================================
// compare.mjs — How closely does the 2D arena follow the 3D game?
//   node training/compare.mjs [handling | driving | crashes]
// Both get the same controls; the difference between the two is the answer.
// ============================================================================
import RAPIER from '@dimforge/rapier3d-compat';
import { ArenaPhysics } from '../shared/physics.mjs';
import { Arena2D } from './arena2d.mjs';
import { VEHICLE_IDS, VEHICLES } from '../shared/vehicles.mjs';
import { createSeededRng } from '../shared/layout.mjs';
import { crashDamage } from '../shared/crash.mjs';

await RAPIER.init();
const EMPTY = { boulders: [], trees: [], pits: [], grip: 1 };
const both = (layout = EMPTY) => [new ArenaPhysics(RAPIER, layout), new Arena2D(layout)];
export const yawOf = ({ q }) => Math.atan2(2 * (q[0] * q[2] + q[3] * q[1]), 1 - 2 * (q[0] ** 2 + q[1] ** 2));
const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const median = (l) => [...l].sort((a, b) => a - b)[l.length >> 1], p90 = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length * 0.9)];

/** Launch, braking, cornering and drifting numbers for one vehicle in one arena. */
export function handling(sim, type) {
    const run = (n, input, each) => { for (let i = 0; i < n; i++) { sim.setInput('A', input); sim.step(); each?.(sim.getState('A'), i); } };
    const speed = () => Math.hypot(sim.getState('A').v[0], sim.getState('A').v[2]), out = {};
    sim.addCar('A', type, 60, 20, 0); run(30, { throttle: 0, steer: 0, hand: 0 });
    run(120, { throttle: 1, steer: 0, hand: 0 }); out.speed2s = speed(); out.dist2s = sim.getState('A').p[2] - 20;
    const z = sim.getState('A').p[2]; let n = 0; while (speed() > 0.5 && n++ < 400) run(1, { throttle: -1, steer: 0, hand: 0 }); out.brakeDist = sim.getState('A').p[2] - z;
    for (const [name, hand] of [['turn', 0], ['drift', 1]]) {
        sim.placeCar('A', 60, 60, Math.PI / 2); run(150, { throttle: 1, steer: 0, hand: 0 }); const y0 = yawOf(sim.getState('A')); let last = y0, sum = 0;
        run(60, { throttle: 1, steer: 1, hand }, (s) => { const y = yawOf(s); sum += angle(y - last); last = y; }); out[name] = sum * 180 / Math.PI; out[name + 'Speed'] = speed();
    }
    sim.removeCar('A'); return out;
}

/** The same random driving in both arenas. Returns the distance between them after 1, 2 and 3 s. */
export function driving(type, seed, layout = EMPTY) {
    const [a, b] = both(layout), rng = createSeededRng(seed), err = [];
    for (const s of [a, b]) s.addCar('A', type, 12, 70, Math.PI / 2);
    let input = { throttle: 1, steer: 0, hand: 0 };
    for (let t = 0; t < 300; t++) {
        if (t >= 120 && t % 20 === 0) input = { throttle: rng() < 0.75 ? 1 : rng() * 2 - 1, steer: rng() < 0.3 ? 0 : rng() * 2 - 1, hand: rng() < 0.12 ? 1 : 0 };
        for (const s of [a, b]) { s.setInput('A', input); s.step(); }
        if (t === 119) { // start the comparison from exactly the same state
            const s = a.getState('A'), c = b.cars.get('A'); Object.assign(c, { x: s.p[0], z: s.p[2], vx: s.v[0], vz: s.v[2], w: s.w[1], yaw: yawOf(s), steer: s.steer }); c.fx = Math.sin(c.yaw); c.fz = Math.cos(c.yaw);
        }
        if (t === 179 || t === 239 || t === 299) { const p = a.getState('A').p, q = b.getState('A').p; err.push(Math.hypot(p[0] - q[0], p[2] - q[2])); }
    }
    a.dispose(); b.dispose(); return err;
}

/** One staged crash in both arenas. */
export function crash(typeA, typeB, yawB, side, moveB = 0) {
    return both().map(sim => {
        sim.addCar('A', typeA, 150 + side, 40, 0); sim.addCar('B', typeB, 150, 72, yawB); let hit = null;
        for (let i = 0; i < 240 && !hit; i++) { sim.setInput('A', { throttle: 1, steer: 0, hand: 0 }); sim.setInput('B', { throttle: moveB, steer: 0, hand: 0 }); hit = sim.step().impacts.find(h => h.b) ?? null; }
        if (!hit) { sim.dispose(); return null; }
        const flip = hit.a !== 'A', h = flip ? { speedA: hit.speedB, speedB: hit.speedA, closing: hit.closing, partA: hit.partB, partB: hit.partA } : hit;
        const d = crashDamage(h, VEHICLES[typeA], VEHICLES[typeB]);
        for (let i = 0; i < 30; i++) sim.step();
        const pa = sim.getState('A'), pb = sim.getState('B'); sim.dispose();
        return { ...d, closing: h.closing, a: [pa.p[0], pa.p[2]], b: [pb.p[0], pb.p[2]], turn: angle(yawOf(pb) - yawB) };
    });
}

if (process.argv[1]?.endsWith('compare.mjs')) {
    const part = process.argv[2], want = (p) => !part || part === p;
    if (want('handling')) {
    console.log('HANDLING              3D / 2D\nvehicle  speed@2s     dist@2s      brake dist   turn in 1 s    drift in 1 s   speed after drift');
    for (const type of VEHICLE_IDS) {
        const [a, b] = both().map(s => { const h = handling(s, type); s.dispose(); return h; }), f = (k, d = 1) => `${a[k].toFixed(d)}/${b[k].toFixed(d)}`.padEnd(13);
        console.log(type.padEnd(8), f('speed2s'), f('dist2s'), f('brakeDist'), f('turn', 0) + '° ', f('drift', 0) + '° ', f('driftSpeed'));
    }
    }
    if (want('driving')) {
    console.log('\nSAME RANDOM DRIVING: metres apart after 1 s, 2 s, 3 s (middle / worst 10 %)');
    for (const type of VEHICLE_IDS) { const e = Array.from({ length: 24 }, (_, i) => driving(type, i + 1)); console.log(type.padEnd(8), [0, 1, 2].map(k => `${median(e.map(x => x[k])).toFixed(2)} / ${p90(e.map(x => x[k])).toFixed(2)}`.padEnd(16)).join('')); }
    }
    if (want('crashes')) {
    let n = 0, same = 0; const dmg = [], apart = [], turn = [], odd = [];
    for (const A of ['car', 'tank', 'super']) for (const B of VEHICLE_IDS) for (const yaw of [0, 0.3, Math.PI / 2, Math.PI / 2 + 0.3, -Math.PI / 2 - 0.3, Math.PI, Math.PI - 0.3]) for (const side of [-1, 0, 1]) {
        const [x, y] = crash(A, B, yaw, side); n++;
        if (!x || !y) { if (!x && !y) same++; else odd.push(`${A}>${B} ${yaw.toFixed(1)} ${side} one missed`); continue; }
        if (x.type === y.type && x.aHits === y.aHits) same++; else odd.push(`${A}>${B} yaw ${yaw.toFixed(1)} side ${side}: 3D ${x.type} 2D ${y.type}`);
        dmg.push(Math.abs(x.toB - y.toB) / Math.max(x.toB, 1)); apart.push(Math.hypot(x.b[0] - y.b[0], x.b[1] - y.b[1])); turn.push(Math.abs(angle(x.turn - y.turn)) * 57.3);
    }
    console.log(`\nCRASHES: same type and same attacker in ${same} of ${n}; damage differs by ${(median(dmg) * 100).toFixed(1)} % (worst 10 %: ${(p90(dmg) * 100).toFixed(0)} %)`);
    console.log(`half a second later the car that was hit is ${median(apart).toFixed(2)} m (worst 10 %: ${p90(apart).toFixed(2)} m) and ${median(turn).toFixed(0)}° (${p90(turn).toFixed(0)}°) away from its 3D twin`);
    console.log(odd.slice(0, 12).join('\n'));
    }
}
