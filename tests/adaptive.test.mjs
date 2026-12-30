// The rule-based drivers, the adaptive brain and the bots of the live game.
import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import { GameRoom, RULES } from '../server/GameRoom.js';
import { Duel } from '../training/duel.mjs';
import { fight, makeMind, NAMES } from '../training/match.mjs';
import { DRIVERS, foeOf } from '../server/bots/drivers.mjs';
import { Adaptive, COUNTER } from '../server/bots/adaptive.mjs';
import { Reader, READS } from '../server/bots/reader.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Lessons } from '../server/bots/lessons.mjs';
import { School, ROW } from '../server/bots/school.mjs';
import { play } from '../training/fake_people.mjs';
import { Tracker, SENSES } from '../server/bots/senses.mjs';
import { createSeededRng } from '../shared/layout.mjs';
import { VEHICLES } from '../shared/vehicles.mjs';

const EMPTY = { boulders: [], trees: [], pits: [], grip: 1 };
const car = (x, z, yaw = 0, more = {}) => ({ x, y: 0, z, fx: Math.sin(yaw), fz: Math.cos(yaw), vx: 0, vz: 0, w: 0, type: 'car', spec: VEHICLES.car, health: 1, ...more });
const facing = (me, foe) => { const t = new Tracker(); t.look(EMPTY, me, foe); return { layout: EMPTY, me, t, dt: 0.1 }; };

test('every mind gives valid controls in every fight, and rarely falls', () => {
    const duel = new Duel(); let fell = 0, n = 0;
    for (const name of NAMES) for (let s = 0; s < 3; s++) {
        const rng = createSeededRng(s), mind = makeMind(name, rng), drive = mind.drive.bind(mind);
        mind.drive = (k) => { const a = drive(k); assert.ok(a.length === 3 || a.length === 2, name); assert.ok(a.every(v => Number.isFinite(v ?? 0) && Math.abs(v ?? 0) <= 1), `${name}: ${a}`); return a; };
        const r = fight(duel, [mind, makeMind('Berserker', rng)], { seed: 40 + s });
        if (name !== 'Random') { n++; if (r.died[0] && r.died[0] !== 'crash') fell++; }
    }
    assert.ok(fell <= n / 4, `${fell} of ${n} fell`);
});

test('personalities: who charges, who backs off, who waits, who picks on the weak', () => {
    const me = car(60, 60), near = car(60, 85, Math.PI), act = (name, foe, self = me) => makeMind(name, createSeededRng(1), true).drive(facing(self, foe));
    assert.equal(act('Berserker', near)[1], 1); assert.equal(act('Survivor', near)[1], -1); assert.equal(act('Matador', near)[1], 0);
    assert.equal(act('Vulture', near)[1], -1, 'as healthy as I am: careful'); assert.equal(act('Vulture', { ...near, health: 0.5 })[1], 1, 'weaker: attack');
    const dodge = act('Matador', { ...near, vz: -20 }); assert.equal(Math.abs(dodge[0]), 1); assert.equal(dodge[1], 1, 'jumps aside from a charge');
});

test('no driver uses what it cannot see', () => {
    for (const name of [...Object.keys(DRIVERS), 'Adaptive']) {
        const run = (x, z) => { const mind = makeMind(name, createSeededRng(3)), t = new Tracker(), out = []; for (let i = 0; i < 20; i++) { const me = car(60, 60); t.look(EMPTY, me, car(x, z)); out.push(mind.drive({ layout: EMPTY, me, t, dt: 0.1 })); } return JSON.stringify(out); };
        assert.equal(run(60, 20), run(110, 30), `${name} knew where the opponent behind it was`);
    }
});

test('reader: says nothing too early, and its chances add up', () => {
    const r = new Reader(), me = car(60, 60), foe = car(60, 95, Math.PI, { vz: -12 }), k = facing(me, foe);
    for (let i = 0; i < 59; i++) r.watch(k, foeOf(k));
    assert.equal(r.read().sure, 0); for (let i = 0; i < 400; i++) r.watch(k, foeOf(k));
    const { all, seconds } = r.read(); assert.equal(seconds, 30, 'keeps 30 s'); assert.ok(Math.abs(Object.values(all).reduce((a, v) => a + v) - 1) < 1e-6);
});

test('adaptive: opens as Berserker, then only plays the counters of slide 14, and forgets on request', () => {
    const duel = new Duel(); let switched = 0;
    for (const style of ['Berserker', 'Survivor', 'Matador', 'Vulture']) {
        const rng = createSeededRng(8), mind = new Adaptive(rng); let first = null;
        fight(duel, [mind, makeMind(style, rng)], { seed: 71 }, () => { first ??= mind.playing; assert.ok(COUNTER[mind.against].includes(mind.playing) || mind.drivers.Matador.step !== 'WAITING', `${mind.playing} against ${mind.against}`); if (mind.playing !== 'Berserker') switched++; });
        assert.equal(first, 'Berserker');
        mind.forget(undefined); assert.equal(mind.readers.size, 0);
    }
    assert.ok(switched > 0, 'never switched'); assert.deepEqual(Object.keys(COUNTER), READS);
});

test('live game: bots come with the first person, play by the rules and leave with the last', () => {
    const room = new GameRoom({ bots: 2 }), real = Date.now; let now = real(); Date.now = () => now;
    try {
        assert.equal(room.players.size, 0); room.addPlayer('A', 'A', 'car', 'city');
        assert.equal(room.players.size, 3); assert.equal(room.people, 1); assert.equal(room.map.theme, 'city');
        room.addPlayer('B', 'B', 'car', 'toxic'); assert.equal(room.players.size, 4); assert.equal(room.map.theme, 'city');
        const at = (id) => room.physics.getState(id).p, length = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]); let far = 0, was = at('bot-1');
        for (let i = 0; i < 600; i++) { now += 1000 / 60; room.step(); const p = at('bot-1'), d = length(p, was); if (d < 5) far += d; was = p; }
        assert.ok(far > 15, `the bot drove ${far.toFixed(1)} m`); assert.ok(room.getSnapshot().flat().every(v => typeof v === 'string' || Number.isFinite(v)));
        const bot = room.players.get('bot-2'); room._hazardDeath({ id: 'bot-2', type: 'pit' }); assert.equal(bot.health, 0);
        bot.coins = 0; for (let i = 0; i < 6 * 60 + 5; i++) { now += 1000 / 60; room.step(); }
        assert.ok(bot.health > 0, 'came back'); assert.ok(bot.coins >= 0);
        assert.equal(room.crew.thoughts().length, 2); room.startNewRound(); assert.equal(room.players.size, 4);
        for (let i = 0; i < 60; i++) { now += 1000 / 60; room.step(); }
        room.removePlayer('B'); assert.ok([...room.crew.bots.values()].every(b => !b.trackers.has('B') && !b.mind.readers.has('B')), 'notes about B are gone');
        room.removePlayer('A'); assert.equal(room.players.size, 0, 'an empty server does no work');
        room.addPlayer('A', 'A', 'car', 'storm'); assert.equal(room.players.size, 3); assert.equal(room.map.theme, 'storm');
    } finally { Date.now = real; }
});

test('live game: a bot hits a parked person, and every hit is told to its brain', () => {
    const room = new GameRoom({ bots: 1 }), real = Date.now; let now = real(); Date.now = () => now;
    try {
        room.addPlayer('A', 'A', 'tank', 'storm'); room.layout.boulders.length = room.layout.trees.length = room.layout.pits.length = 0;
        room.physics.dispose(); room.physics = new room.physics.constructor(RAPIER, room.layout);
        for (const p of room.players.values()) room.physics.addCar(p.id, p.vehicleType, p.bot ? 60 : 60, p.bot ? 40 : 90, 0);
        now += RULES.spawnProtectionMs + 10; let hits = 0;
        for (let i = 0; i < 900 && !hits; i++) { now += 1000 / 60; room.step(); hits += room.drainMessages().filter(m => m.event === 'hit').length; }
        assert.ok(hits, 'no hit in 15 s'); assert.equal(room.crew.bots.get('bot-1').mind.reader('A').hits.length, 1);
    } finally { Date.now = real; }
});

test('lessons: finds out what works against people, keeps a personal memory, and survives saving', () => {
    const rng = createSeededRng(5), l = new Lessons(), truth = { Berserker: -10, Survivor: -10, Matador: -5, Vulture: 20 }, bell = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
    let late = 0;
    for (let i = 0; i < 300; i++) { const s = l.pick('other', 'A', rng); if (i >= 200 && s === 'Vulture') late++; l.learn('other', s, 'A', truth[s] + 30 * bell()); }
    assert.ok(late > 80, `picks the best one ${late} times in 100`);
    const again = new Lessons(JSON.parse(JSON.stringify(l))); assert.deepEqual(again.all, l.all); assert.equal(again.count, 300); assert.equal(again.own.size, 0, 'nothing about single people is saved');
    assert.ok(l.expect('other', 'Vulture', 'A').n > l.expect('other', 'Vulture', 'B').n); l.forget('A'); assert.equal(l.own.size, 0);
    for (const bad of [null, {}, { all: 3 }, { count: 'x', all: { rams: { Matador: { n: 'a', sum: 1 } } } }]) assert.equal(new Lessons(bad).count, 0);
});

test('school: records what a person saw and did, without saying who it was', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wreckoning-')); 
    try {
        const school = new School(dir); play('Berserker', 3, school);
        const files = fs.readdirSync(dir), bins = files.filter(f => f.endsWith('.bin')); assert.equal(bins.length, 1); assert.match(bins[0], /^drive-[0-9a-f]{12}\.bin$/);
        const raw = fs.readFileSync(path.join(dir, bins[0])); assert.equal(raw.length % ROW, 0); assert.ok(raw.length / ROW > 200, `${raw.length / ROW} moments`);
        let gas = 0; for (let i = 0; i < raw.length; i += ROW) if (raw.readInt8(i + ROW - 2) > 100) gas++;
        assert.ok(gas > raw.length / ROW * 0.5, 'a Berserker is mostly on the gas');
        const text = fs.readFileSync(path.join(dir, 'lessons.json'), 'utf8'); assert.deepEqual(Object.keys(JSON.parse(text)), ['count', 'all']); assert.ok(JSON.parse(text).count > 0);
        fs.writeFileSync(path.join(dir, 'lessons.json'), '{broken'); assert.equal(new School(dir).lessons.count, 0, 'a damaged file does not stop the game');
    } finally { fs.rmSync(dir, { recursive: true }); }
});
