// Run: npm test   (node --test, no extra packages)
import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import { ArenaPhysics, TICK_RATE, cleanInput } from '../shared/physics.mjs';
import { buildLayout, findSpawn, createSeededRng, RIVER, HALF, CITY } from '../shared/layout.mjs';
import { MAP_IDS, validMap } from '../shared/maps.mjs';
import { VEHICLES, VEHICLE_IDS, ramWeight, vehicleStats } from '../shared/vehicles.mjs';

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
        let turn = 0, last = null, quarter = 0, t = 0; s.setInput('a', { throttle: 1, steer: 1 });
        run(s, 2, () => {                                   // add up small steps: it can turn further than half a circle
            const h = s.getState('a'), dir = Math.atan2(h.v[0], h.v[2]); minUp = Math.min(minUp, upY(h)); t++;
            if (last !== null) turn += Math.atan2(Math.sin(dir - last), Math.cos(dir - last));
            last = dir; if (!quarter && turn > Math.PI / 2) quarter = t / TICK_RATE;
        });
        const h1 = s.getState('a');
        report(type, 'turn rad', turn.toFixed(2), 'minUp', minUp.toFixed(3), 'speed', flat(h1).toFixed(1));
        assert.ok(minUp > 0.9, `rolled: ${minUp}`); assert.ok(quarter && quarter < 1.75, `stiff: a quarter turn at speed takes ${quarter || 'over 2'} s`);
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
    for (const bad of [null, undefined, {}, { throttle: NaN, steer: Infinity }, { throttle: '9', steer: [] }]) assert.deepEqual({ ...cleanInput(bad) }, { throttle: 0, steer: 0, hand: 0 });
    assert.deepEqual(cleanInput({ throttle: 50, steer: -9 }), { throttle: 1, steer: -1, hand: 0 });
    assert.equal(cleanInput({ throttle: 0, steer: 0, hand: 1 }).hand, 1);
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

test('city: roads stay free, spawns are clear, same for everybody', () => {
    assert.deepEqual(buildLayout(7, 'city'), buildLayout(7, 'city'));
    const onRoad = (x, z, pad) => CITY.avenues.some(a => Math.abs(x - a) < CITY.roadW / 2 + pad) || CITY.streets.some(s => Math.abs(z - s) < CITY.roadW / 2 + pad);
    for (let seed = 0; seed < 60; seed++) {
        const l = buildLayout(seed, 'city'), r = createSeededRng(seed);
        assert.ok(l.trees.length > 15 && l.boulders.length > 5, `seed ${seed} is empty`);
        for (const o of [...l.boulders, ...l.pits]) assert.ok(!onRoad(o.x, o.z, o.radius), `seed ${seed}: something on the road`);
        for (const t of l.trees) assert.ok(!onRoad(t.x, t.z, 0.5), `seed ${seed}: lamp on the road`);
        for (let i = 0; i < 10; i++) {
            const p = findSpawn(l, [], r);
            for (const o of [...l.boulders, ...l.pits]) assert.ok(Math.hypot(o.x - p.x, o.z - p.z) > o.radius + 3);
            for (const t of l.trees) assert.ok(Math.hypot(t.x - p.x, t.z - p.z) > 3);
        }
    }
});

test('maps: only known names are accepted', () => {
    for (const id of MAP_IDS) assert.equal(validMap(id), id);
    for (const bad of [null, undefined, '', 'nope', '__proto__', 'constructor', {}, ['city'], 3]) assert.equal(validMap(bad), null);
});

/** Get up to speed along x, turn hard for a second, then drive on straight. */
function corner(type, layout, hand) {
    const s = sim(layout), spec = VEHICLES[type]; s.addCar('a', type, 20, 70); s.placeCar('a', 20, 70, Math.PI / 2);
    s.setInput('a', { throttle: 1, steer: 0 });
    for (let i = 0; i < 360 && flat(s.getState('a')) < spec.maxSpeed * 0.65; i++) s.step();
    const nose = (q) => [2 * (q[0] * q[2] + q[3] * q[1]), 1 - 2 * (q[0] ** 2 + q[1] ** 2)];
    const slip = () => { const st = s.getState('a'), [x, z] = nose(st.q); return Math.acos(Math.max(-1, Math.min(1, (st.v[0] * x + st.v[2] * z) / (flat(st) || 1)))); };
    let turned = 0, prev = nose(s.getState('a').q), most = 0, minUp = 1;
    const track = () => { const n = nose(s.getState('a').q); turned += Math.atan2(prev[0] * n[1] - prev[1] * n[0], prev[0] * n[0] + prev[1] * n[1]); prev = n; most = Math.max(most, slip()); minUp = Math.min(minUp, upY(s.getState('a'))); };
    s.setInput('a', { throttle: 1, steer: 1, hand }); run(s, 1, track); const during = Math.abs(turned);
    s.setInput('a', { throttle: 1, steer: 0, hand: 0 }); run(s, 1.8, track);
    return { turned: during, slide: most, after: slip(), minUp };
}
for (const type of Object.keys(VEHICLES)) test(`${type}: the handbrake swings the tail out, and it recovers`, () => {
    const a = corner(type, EMPTY, 0), b = corner(type, EMPTY, 1);
    report(type, a, b);
    assert.ok(b.turned > a.turned * 1.25, `turned ${b.turned} vs ${a.turned}`); assert.ok(b.slide > a.slide + 0.1, `slide ${b.slide} vs ${a.slide}`);
    assert.ok(b.after < 0.2, `still sliding: ${b.after}`); assert.ok(b.minUp > 0.7, 'must not roll over');
});

test('wet city streets are a bit more slippery', () => {
    const dry = corner('car', EMPTY, 0), wet = corner('car', { ...EMPTY, grip: buildLayout(1, 'city').grip }, 0);
    assert.ok(wet.turned < dry.turned * 0.97 && wet.turned > dry.turned * 0.7, `${wet.turned} vs ${dry.turned}`);
});

test('vehicles: the supercar is the fastest, the plough hits hardest, nothing beats everything', () => {
    const best = (f) => VEHICLE_IDS.reduce((a, b) => (f(VEHICLES[b]) > f(VEHICLES[a]) ? b : a));
    assert.equal(best(v => v.maxSpeed), 'super'); assert.equal(best(v => ramWeight(v, VEHICLES.van)), 'plough'); assert.equal(best(v => v.maxHealth), 'bus');
    for (const a of VEHICLE_IDS) for (const b of VEHICLE_IDS) if (a !== b && VEHICLES[b].price <= VEHICLES[a].price) {
        const x = vehicleStats(a), y = vehicleStats(b);
        assert.ok(Object.keys(x).some(k => x[k] > y[k]), `${a} is no better than the cheaper ${b} at anything`);
    }
});

test('the supercar really outruns the car', () => {
    const at = (type) => { const s = sim(); s.addCar('a', type, 8, 60, Math.PI / 2); s.placeCar('a', 8, 60, Math.PI / 2); s.setInput('a', { throttle: 1, steer: 0 }); let t = 0; while (s.getState('a').p[0] < 270 && t < 1200) { s.step(); t++; } return t / TICK_RATE; };
    const a = at('super'), b = at('car'); report('262 m:', a, b); assert.ok(a < b * 0.9, `${a} s vs ${b} s`);
});

test('two cars pushing nose to nose stay on the ground', () => {
    const s = sim(EMPTY); s.addCar('A', 'car', 150, 40, 0); s.addCar('B', 'car', 150, 48, Math.PI);
    let high = 0; run(s, 6, () => { for (const id of 'AB') { s.setInput(id, { throttle: 1, steer: 0, hand: 0 }); high = Math.max(high, s.getState(id).p[1]); } });
    assert.ok(high < 0.3, `jumped ${high.toFixed(2)} m`);
});

test('after a crash: nobody climbs or rolls over, a hit in the tail spins the car, and it grips again', () => {
    for (const [A, B] of [['car', 'car'], ['pickup', 'pickup'], ['super', 'van'], ['plough', 'buggy'], ['buggy', 'tank'], ['buggy', 'super'], ['monster', 'super'], ['van', 'buggy'], ['pickup', 'hotrod']]) for (const [how, yaw, side] of [['head-on', Math.PI, 0], ['head-on, off centre', Math.PI, 0.9], ['side', Math.PI / 2, 0], ['tail', Math.PI / 2, 1.4], ['rear', 0, 0]]) {
        const s = sim(EMPTY); s.addCar('A', A, 150 + side, 40, 0); s.addCar('B', B, 150, 52, yaw); run(s, 0.3);
        s.cars.get('A').body.setLinvel({ x: 0, y: 0, z: 20 }, true); if (yaw === Math.PI) s.cars.get('B').body.setLinvel({ x: 0, y: 0, z: -20 }, true);
        let high = 0, up = 1, spin = 0, last = null; const what = `${A} into ${B}, ${how}`;
        run(s, 2, () => { for (const id of 'AB') { const h = s.getState(id); high = Math.max(high, h.p[1]); up = Math.min(up, upY(h)); }
            const q = s.getState('B').q, y = 2 * Math.atan2(q[1], q[3]); if (last !== null) spin += Math.atan2(Math.sin(y - last), Math.cos(y - last)); last = y; });
        assert.ok(high < 0.6, `${what}: went up ${high.toFixed(2)} m`); assert.ok(up > 0.6, `${what}: tipped to ${up.toFixed(2)}`);
        if (how === 'tail' && B !== 'tank') assert.ok(Math.abs(spin) > 0.4, `${what}: hardly spun (${spin.toFixed(2)} rad)`);
        assert.equal(s.cars.get('B').knock, 0, 'full grip again');
    }
});
