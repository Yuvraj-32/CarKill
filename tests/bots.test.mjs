import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import { ArenaPhysics } from '../shared/physics.mjs';
import { Arena2D } from '../training/arena2d.mjs';
import { Duel } from '../training/duel.mjs';
import { driving, handling, crash } from '../training/compare.mjs';
import { buildLayout, findSpawn, createSeededRng, RIVER } from '../shared/layout.mjs';
import { VEHICLE_IDS, VEHICLES } from '../shared/vehicles.mjs';
import { MAP_IDS } from '../shared/maps.mjs';
import { INPUT_COUNT, INPUT_NAMES, SENSES, Tracker, viewCar, buildInputs, feelers, canSee } from '../server/bots/senses.mjs';

await RAPIER.init();
const real = (layout) => new ArenaPhysics(RAPIER, layout), ARENAS = { '3D': real, '2D': (l) => new Arena2D(l) };
const EMPTY = { boulders: [], trees: [], pits: [], grip: 1 };
const car = (x, z, yaw = 0, more = {}) => ({ x, y: 0, z, fx: Math.sin(yaw), fz: Math.cos(yaw), vx: 0, vz: 0, w: 0, type: 'car', spec: VEHICLES.car, health: 1, ...more });
const named = (list) => Object.fromEntries(INPUT_NAMES.map((n, i) => [n, list[i]]));
const nearly = (a, b, d, what) => assert.ok(Math.abs(a - b) <= d, `${what}: ${a} should be about ${b}`);

// ---- The 2D arena follows the 3D game --------------------------------------

test('2D twin: every vehicle launches, brakes, turns and drifts like in 3D', () => {
    for (const type of VEHICLE_IDS) {
        const [a, b] = Object.values(ARENAS).map(make => handling(make(EMPTY), type));
        for (const [k, part] of [['speed2s', 0.02], ['dist2s', 0.02], ['brakeDist', 0.04], ['turn', 0.08], ['drift', 0.18], ['driftSpeed', 0.1]]) nearly(b[k], a[k], Math.abs(a[k]) * part, `${type} ${k}`);
    }
});

test('2D twin: the same blind driving ends in nearly the same place', () => {
    const e = VEHICLE_IDS.flatMap(type => [1, 2, 3, 4].map(seed => driving(type, seed))), mid = (k) => e.map(x => x[k]).sort((a, b) => a - b)[e.length >> 1];
    assert.ok(mid(0) < 0.3 && mid(1) < 1 && mid(2) < 2.2, `metres apart after 1, 2, 3 s: ${[0, 1, 2].map(k => mid(k).toFixed(2))}`);
});

test('2D twin: crashes have the same type, attacker and damage', () => {
    let same = 0, n = 0;
    for (const A of ['car', 'tank']) for (const B of VEHICLE_IDS) for (const yaw of [0, Math.PI / 2 + 0.3, Math.PI]) for (const side of [-1, 1]) {
        const [x, y] = crash(A, B, yaw, side); n++;
        if (x && y && x.type === y.type && x.aHits === y.aHits && Math.abs(x.toA - y.toA) < 1.5 && Math.abs(x.toB - y.toB) < 1.5) same++;
    }
    assert.ok(same / n > 0.97, `${same} of ${n}`);
});

test('2D twin: ramps jump the river, bridges carry, water kills', () => {
    for (const [name, make] of Object.entries(ARENAS)) for (const [x, z0, ends] of [[40, 60, 'over'], [80, 80, 'over'], [120, 100, 'river']]) {
        const sim = make(EMPTY); sim.addCar('A', 'car', x, z0, 0); let end = null, top = 0;
        for (let i = 0; i < 480 && !end; i++) { sim.setInput('A', { throttle: 1, steer: 0, hand: 0 }); const { hazards } = sim.step(), p = sim.getState('A').p; top = Math.max(top, p[1]); if (hazards.length) end = hazards[0].type; else if (p[2] > RIVER.z2 + 6) end = 'over'; }
        assert.equal(end, ends, `${name} at x ${x}`); if (x === 40) assert.ok(top > 3.5, `${name} jumped ${top}`);
    }
});

// ---- Seeing and remembering ------------------------------------------------

test('sight: a 45° cone, blocked by boulders and ramps but not by trees', () => {
    const me = car(60, 60), at = (deg, d = 30) => car(60 + Math.sin(deg / 57.3) * d, 60 + Math.cos(deg / 57.3) * d);
    for (const [deg, seen] of [[0, true], [21, true], [-21, true], [24, false], [-24, false], [180, false]]) assert.equal(canSee(EMPTY, me, at(deg)), seen, `${deg}°`);
    assert.equal(canSee({ ...EMPTY, boulders: [{ x: 60, z: 75, radius: 2 }] }, me, at(0)), false);
    assert.equal(canSee({ ...EMPTY, trees: [{ x: 60, z: 75, trunkRadius: 0.3, height: 5 }] }, me, at(0)), true);
    assert.equal(canSee(EMPTY, car(40, 110), car(40, 170)), false, 'through a ramp'); assert.equal(canSee(EMPTY, car(60, 110), car(60, 170)), true, 'beside it');
});

test('memory: follows a lost car for 3 s, then searches; the real position never leaks', () => {
    const t = new Tracker(), me = car(150, 40); let foe = car(150, 60, Math.PI / 2, { vx: 6 });
    const step = () => { foe = { ...foe, x: foe.x + foe.vx * 0.1 }; t.look(EMPTY, me, foe); };
    for (let i = 0; i < 6; i++) step();
    assert.equal(t.state, 'VISIBLE'); nearly(t.x.p, foe.x, 0.1, 'seen position'); nearly(t.x.v, 6, 0.5, 'seen speed');
    while (t.state === 'VISIBLE') step();
    assert.equal(t.state, 'MEMORY');
    for (let i = 0; i < 10; i++) step();
    nearly(t.x.p, foe.x, 0.8, 'remembered while it drives straight on');
    // From here it teleports: nothing the bot knows may change with it.
    const twin = Object.assign(new Tracker(), structuredClone({ state: t.state, memory: t.memory, hitTime: 0, hitSide: 'NONE', known: true }), { seen: t.seen }); Object.assign(twin.x, t.x); Object.assign(twin.z, t.z);
    t.look(EMPTY, me, car(290, 290)); twin.look(EMPTY, me, car(10, 20, 2, { vz: 30, health: 0.1 }));
    assert.deepEqual([...buildInputs(EMPTY, me, t, 60)], [...buildInputs(EMPTY, me, twin, 60)]);
    for (let i = 0; i < 30; i++) t.look(EMPTY, me, car(290, 290));
    assert.equal(t.state, 'SEARCH'); assert.equal(t.known, false);
    const o = named(buildInputs(EMPTY, me, t, 60)); assert.equal(o['foe distance'], 1); assert.equal(o['foe bearing cos (+ ahead)'], 0); assert.equal(o['state SEARCH'], 1);
});

test('hits: feels the side and turns that way for 2.5 s', () => {
    for (const [dx, dz, side] of [[0, 4, 'FRONT'], [0, -4, 'REAR'], [4, 0, 'LEFT'], [-4, 0, 'RIGHT']]) {
        const t = new Tracker(), me = car(100, 60), foe = car(100 + dx, 60 + dz); t.hitFrom(me, foe);
        assert.equal(t.hitSide, side); assert.equal(t.state, 'HIT');
        const o = named(buildInputs(EMPTY, me, t, 60)); nearly(o['foe bearing sin (+ left)'], dx / 4, 0.01, side); assert.equal(o['hit ' + side], 1);
        if (side === 'FRONT') continue;                                                // it would simply be seen
        for (let i = 0; i < 24; i++) t.look(EMPTY, me, foe);
        assert.equal(t.state, 'HIT'); for (let i = 0; i < 2; i++) t.look(EMPTY, me, foe); assert.notEqual(t.state, 'HIT'); assert.equal(t.hitSide, 'NONE');
    }
});

test('steering towards the bearing brings the opponent ahead, in both arenas', () => {
    for (const [name, make] of Object.entries(ARENAS)) for (const x of [90, 210]) {
        const sim = make(EMPTY); sim.addCar('A', 'car', 150, 50, 0); const foe = car(x, 90), t = new Tracker(); let o;
        for (let i = 0; i < 22; i++) { const me = viewCar(sim, 'A', 'car', 1); t.hitFrom(me, foe); o = named(buildInputs(EMPTY, me, t, 60)); for (let k = 0; k < 6; k++) { sim.setInput('A', { throttle: 0.7, steer: Math.max(-1, Math.min(1, o['foe bearing sin (+ left)'] * 3)), hand: 0 }); sim.step(); } }
        assert.ok(o['foe bearing cos (+ ahead)'] > 0.97, `${name}, opponent at x ${x}: ${o['foe bearing cos (+ ahead)']}`);
    }
});

// ---- Feelers tell the truth about the 3D game ------------------------------

test('feelers: driving straight in 3D hits something exactly where they said', () => {
    let n = 0, right = 0; const wrong = [];
    for (let seed = 0; seed < 90; seed++) {
        const rng = createSeededRng(seed), layout = buildLayout(seed, MAP_IDS[seed % 4]), sim = real(layout), s = findSpawn(layout, [], rng), yaw = rng() * 6.28;
        sim.addCar('A', 'car', s.x, s.z, yaw); const me = viewCar(sim, 'A', 'car', 1), { solid, deadly } = feelers(layout, me);
        const said = Math.min(solid[0], deadly[0]), what = said >= 60 ? 'free' : solid[0] < deadly[0] ? 'solid' : 'deadly'; let got = 'free', d = 0;
        for (let i = 0; i < 300 && got === 'free' && d < 56; i++) {
            const p0 = sim.getState('A'), off = (s.x - p0.p[0]) * Math.cos(yaw) - (s.z - p0.p[2]) * Math.sin(yaw);
            sim.setInput('A', { throttle: 0.6, steer: Math.max(-1, Math.min(1, off * 0.5)), hand: 0 }); const r = sim.step(), p = sim.getState('A').p; d = Math.hypot(p[0] - s.x, p[2] - s.z);
            if (r.hazards.length) got = 'deadly'; else if (r.impacts.length) got = 'solid';
        }
        sim.dispose(); n++;
        const ok = what === 'free' ? got === 'free' : said > 54 ? true : got === what && Math.abs(d - said) < 6;      // the nose is 2.5 m ahead; pits kill a little inside their edge
        if (ok) right++; else wrong.push(`seed ${seed}: said ${what} ${said.toFixed(1)}, got ${got} ${d.toFixed(1)}`);
    }
    assert.ok(right / n >= 0.95, `${right} of ${n}\n${wrong.join('\n')}`);
});

// ---- The duel --------------------------------------------------------------

test('duels: valid inputs on every map, repeatable, and ending within 120 s', () => {
    assert.equal(INPUT_COUNT, 54);
    const drive = (o, n) => [Math.sin(n / 9) * 0.8 + o[7], 1, n % 40 < 4 ? 1 : 0];
    const play = (seed, make) => { const d = new Duel(make); d.reset({ seed, theme: MAP_IDS[seed % 4] }); const log = []; let r, n = 0; do { r = d.act([drive(d.inputs[0], n), drive(d.inputs[1], n + 9)]); n++; for (const o of d.inputs) for (const [i, v] of o.entries()) assert.ok(v >= -1 && v <= 1, `${INPUT_NAMES[i]} = ${v}`); log.push(...d.health); } while (!r.over); assert.ok(d.time <= SENSES.duelSeconds + 0.1); return { r, log }; };
    for (let seed = 0; seed < 24; seed++) play(seed);
    assert.deepEqual(play(5), play(5));
    for (let seed = 0; seed < 4; seed++) play(seed, real);                             // the same environment on the real physics
});

test('duels: a ram is felt by the victim and costs % of its health', () => {
    for (const make of [undefined, real]) {
        const d = new Duel(make); d.reset({ seed: 3, theme: 'storm', types: ['pickup', 'car'] }); Object.assign(d.layout, { boulders: [], trees: [], pits: [] }); if (d.sim.posts) d.sim.posts.length = 0;
        d.sim.placeCar('0', 150, 40, 0); d.sim.placeCar('1', 150, 62, Math.PI / 2); let r; for (let i = 0; i < 40; i++) { r = d.act([[0, 1, 0], [0, 0, 0]]); if (r.hits.length) break; }
        assert.equal(r.hits[0].type, 'side'); assert.equal(r.hits[0].by, 0); assert.ok(r.taken[1] > 15 && r.taken[1] < 35, `${r.taken[1]} %`); assert.equal(r.taken[0], 0);
        assert.equal(d.trackers[1].state, 'HIT'); assert.equal(d.trackers[1].hitSide, 'LEFT'); nearly(d.inputs[1][5], 1 - r.taken[1] / 100, 1e-6, 'own health');
    }
});
