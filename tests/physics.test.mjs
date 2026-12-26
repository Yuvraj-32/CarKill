// Run: npm test   (node --test, no extra packages)
import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import { ArenaPhysics, TICK_RATE, cleanInput } from '../shared/physics.mjs';
import { buildLayout, findSpawn, createSeededRng, RIVER, HALF } from '../shared/layout.mjs';
import { VEHICLES } from '../shared/vehicles.mjs';

await RAPIER.init();
const EMPTY = { boulders: [], trees: [], pits: [], sand: [], mountains: [] };
const sim = (layout = EMPTY) => new ArenaPhysics(RAPIER, layout);
const run = (s, seconds, each) => { const out = []; for (let i = 0; i < seconds * TICK_RATE; i++) { each?.(i); const r = s.step(); out.push(...r.hazards); } return out; };
const upY = ({ q }) => 1 - 2 * (q[0] ** 2 + q[2] ** 2);
const flat = (st) => Math.hypot(st.v[0], st.v[2]);
const report = (...a) => process.env.VERBOSE && console.log(...a);

for (const [type, spec] of Object.entries(VEHICLES)) {
    test(`${type}: rests level on its wheels`, () => {
        const s = sim(); s.addCar('a', type, 60, 60); run(s, 3);
        const st = s.getState('a');
        assert.ok(Math.abs(st.p[1]) < 0.06, `height ${st.p[1]}`); assert.ok(upY(st) > 0.999); assert.ok(flat(st) < 0.05);
        assert.ok(Math.hypot(st.p[0] - 60, st.p[2] - 60) < 0.1, 'must not creep');
    });

    test(`${type}: reaches top speed, then brakes to a stop`, () => {
        const s = sim(); s.addCar('a', type, 100, 8);
        // Straight run along x (the arena is only clear of the river in that direction).
        s.placeCar('a', 8, 60, Math.PI / 2); s.setInput('a', { throttle: 1, steer: 0 });
        let t60 = null, top = 0;
        run(s, 7, i => { const v = flat(s.getState('a')); top = Math.max(top, v); if (t60 === null && v > spec.maxSpeed * 0.6) t60 = i / 60; if (s.getState('a').p[0] > 230) s.setInput('a', { throttle: -1, steer: 0 }); });
        report(type, 'top', top.toFixed(1), 'of', spec.maxSpeed, '60% in', t60?.toFixed(2));
        assert.ok(top > spec.maxSpeed * 0.82 && top < spec.maxSpeed * 1.06, `top ${top}`);
        assert.ok(t60 < 3.5, `slow: ${t60}`);
    });

    test(`${type}: full lock at any speed turns without rolling over`, () => {
        const s = sim(); s.addCar('a', type, 150, 60); let minUp = 1;
        s.placeCar('a', 20, 70, Math.PI / 2); s.setInput('a', { throttle: 1, steer: 0 }); run(s, 2.2);
        const h0 = s.getState('a'); s.setInput('a', { throttle: 1, steer: 1 });
        run(s, 2, () => { minUp = Math.min(minUp, upY(s.getState('a'))); });
        const h1 = s.getState('a'), a0 = Math.atan2(h0.v[0], h0.v[2]), a1 = Math.atan2(h1.v[0], h1.v[2]);
        let turn = a1 - a0; while (turn > Math.PI) turn -= 2 * Math.PI; while (turn < -Math.PI) turn += 2 * Math.PI;
        report(type, 'turn rad', turn.toFixed(2), 'minUp', minUp.toFixed(3), 'speed', flat(h1).toFixed(1));
        assert.ok(minUp > 0.9, `rolled: ${minUp}`); assert.ok(Math.abs(turn) > 0.6, `barely turns: ${turn}`);
        assert.ok(turn > 0, 'steer +1 must turn left (yaw increases)');
    });
}

test('ramp jump clears the river; driving in without a ramp drowns; bridge is safe', () => {
    for (const type of ['car', 'pickup', 'van']) {
        const s = sim(); s.addCar('a', type, 40, 60); s.setInput('a', { throttle: 1, steer: 0 }); let peak = 0;
        const hz = run(s, 6, () => { peak = Math.max(peak, s.getState('a').p[1]); });
        report(type, 'jump peak', peak.toFixed(1), 'landed z', s.getState('a').p[2].toFixed(0), hz[0]);
        assert.equal(hz.length, 0, `${type} fell in`); assert.ok(peak > 3.5); assert.ok(s.getState('a').p[2] > RIVER.z2);
    }
    const s = sim(); s.addCar('a', 'car', 120, 125); s.setInput('a', { throttle: 0.3, steer: 0 });
    assert.equal(run(s, 5)[0]?.type, 'river');
    const b = sim(); b.addCar('a', 'tank', 80, 110); b.setInput('a', { throttle: 1, steer: 0 });
    assert.equal(run(b, 6).length, 0); assert.ok(b.getState('a').p[2] > RIVER.z2);
});

test('pit is a hazard; upside-down car recovers', () => {
    const s = sim({ ...EMPTY, pits: [{ x: 60, z: 80, radius: 4 }] }); s.addCar('a', 'car', 60, 60); s.setInput('a', { throttle: 1, steer: 0 });
    assert.equal(run(s, 3)[0]?.type, 'pit');
    const f = sim(); f.addCar('a', 'van', 60, 60); f.setState('a', { p: [60, 2.5, 60], q: [0, 0, 1, 0], v: [0, 0, 0], w: [0, 0, 0], steer: 0 });
    run(f, 6); assert.ok(upY(f.getState('a')) > 0.98);
});

test('a car can always get away again: rammed boulders, and hanging on the river bank', () => {
    const l = buildLayout(647911), s = sim({ ...EMPTY, boulders: l.boulders }), r = createSeededRng(7), types = Object.keys(VEHICLES);
    const escapes = () => {
        const from = s.getState('a').p; let far = 0;
        for (const [throttle, steer] of [[-1, 0], [-1, 1], [1, -1], [-1, -1], [1, 1]]) {
            s.setInput('a', { throttle, steer });
            run(s, 1.3, () => { const p = s.getState('a').p; far = Math.max(far, Math.hypot(p[0] - from[0], p[2] - from[2])); });
        }
        return far;
    };
    for (let n = 0; n < 60; n++) {
        const b = l.boulders[n % l.boulders.length], a = r() * 6.28, d = b.radius + 9, x = b.x + Math.sin(a) * d, z = b.z + Math.cos(a) * d;
        if (Math.min(x, z) < 12 || Math.max(x, z) > 288 || Math.abs(z - HALF) < 20) continue;
        s.addCar('a', types[n % 4], x, z, Math.atan2(b.x - x, b.z - z) + (r() - 0.5) * 0.7);
        s.setInput('a', { throttle: 1, steer: 0 }); run(s, 1); s.setInput('a', { throttle: 1, steer: Math.floor(r() * 3) - 1 }); run(s, 1.5);
        const far = escapes(); assert.ok(far > 2, `crash ${n} (${types[n % 4]}): moved only ${far.toFixed(2)} m`);
    }
    for (const type of types) {
        s.addCar('a', type, 110, RIVER.z1 - 1, 0); run(s, 1);            // further out it slides in and drowns
        const far = escapes(); assert.ok(far > 2, `${type} on the bank: moved only ${far.toFixed(2)} m`);
    }
});

test('heavier vehicle keeps more momentum in a crash', () => {
    const s = sim(); s.addCar('t', 'tank', 60, 60); s.addCar('c', 'car', 60, 90); s.setInput('t', { throttle: 1, steer: 0 });
    let hit = null; for (let i = 0; i < 300 && !hit; i++) hit = s.step().impacts.find(e => e.b); for (let i = 0; i < 6; i++) s.step();
    assert.ok(hit && hit.closing > 8, JSON.stringify(hit));
    assert.ok(s.getState('c').v[2] > 6, 'car is shoved'); assert.ok(s.getState('t').v[2] > 6, 'tank ploughs on');
});

test('same inputs give the same result (browser prediction relies on this)', () => {
    const go = () => { const rng = createSeededRng(5), s = sim(buildLayout(99)); s.addCar('a', 'car', 60, 60); run(s, 10, i => i % 20 === 0 && s.setInput('a', { throttle: rng() * 2 - 0.5, steer: rng() * 2 - 1 })); return JSON.stringify(s.getState('a')); };
    assert.equal(go(), go());
});

test('bad client input is neutralised', () => {
    for (const bad of [null, undefined, {}, { throttle: NaN, steer: Infinity }, { throttle: '9', steer: [] }]) assert.deepEqual({ ...cleanInput(bad) }, { throttle: 0, steer: 0 });
    assert.deepEqual(cleanInput({ throttle: 50, steer: -9 }), { throttle: 1, steer: -1 });
});

test('layouts: deterministic, spawns are clear', () => {
    assert.deepEqual(buildLayout(7), buildLayout(7));
    for (let seed = 0; seed < 60; seed++) {
        const l = buildLayout(seed), r = createSeededRng(seed);
        assert.ok(l.boulders.length > 6 && l.trees.length > 15 && l.pits.length > 1, `sparse map ${seed}`);
        for (let i = 0; i < 10; i++) { const p = findSpawn(l, [], r); assert.ok(Math.abs(p.z - HALF) >= 30); assert.ok(l.pits.every(h => Math.hypot(h.x - p.x, h.z - p.z) > h.radius + 8)); }
    }
});

test('fuzz: 8 cars, random driving, never NaN, never out of bounds, fast enough', () => {
    const l = buildLayout(1234), s = sim(l), r = createSeededRng(3), types = Object.keys(VEHICLES);
    for (let i = 0; i < 8; i++) { const p = findSpawn(l, [], r); s.addCar('p' + i, types[i % 4], p.x, p.z, r() * 6); }
    const t = performance.now(), secs = 90;
    for (let i = 0; i < secs * 60; i++) {
        if (i % 15 === 0) for (let k = 0; k < 8; k++) if (r() < 0.4) s.setInput('p' + k, { throttle: r() < 0.8 ? 1 : -1, steer: r() * 2 - 1 });
        for (const h of s.step().hazards) { const p = findSpawn(l, [], r); s.placeCar(h.id, p.x, p.z, r() * 6); }
        if (i % 30 === 0) for (let k = 0; k < 8; k++) { const { p } = s.getState('p' + k); assert.ok(p.every(Number.isFinite)); assert.ok(p[0] > 0 && p[0] < 300 && p[2] > 0 && p[2] < 300 && p[1] < 25, `escaped ${p}`); }
    }
    const ms = (performance.now() - t) / (secs * 60);
    console.log(`8 cars: ${ms.toFixed(3)} ms per tick = ${(ms * 6).toFixed(1)}% of one CPU core at 60 Hz`);
    assert.ok(ms < 4);
});
