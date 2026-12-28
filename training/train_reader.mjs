// ============================================================================
// train_reader.mjs — Teaches the Reader to recognise styles; writes server/bots/reader_net.mjs.
//
//   node training/train_reader.mjs [fights per style and core = 150]     (about 4 minutes)
//   node training/train_reader.mjs again       learn again from the same fights
//
// The true style is known in simulated fights, so nothing is labelled by hand.
// Judged on fights (other maps, other vehicles) that were not used for training.
// ============================================================================
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Duel } from './duel.mjs';
import { fight } from './match.mjs';
import { createSeededRng } from '../shared/layout.mjs';
import { makeRule as makeDriver, foeOf } from '../server/bots/drivers.mjs';
import { SENSES } from '../server/bots/senses.mjs';
import { Reader, READS, forward } from '../server/bots/reader.mjs';

const HERE = fileURLToPath(import.meta.url), TRUE = ['Berserker', 'Survivor', 'Matador', 'Vulture', 'Random', 'Joker'];
const pick = (rng, l) => l[Math.floor(rng() * l.length)];

/** Fights seen through an observer's eyes → [{ x: features, y: class, game, seconds }] */
function collect(from, count) {
    const duel = new Duel(), out = [];
    for (let g = from; g < from + count; g++) for (const [c, style] of TRUE.entries()) {
        const rng = createSeededRng(g * 31 + c), observer = makeDriver(pick(rng, ['Berserker', 'Berserker', 'Matador', 'Survivor', 'Joker']), rng), reader = new Reader();
        const mind = { drive(k) { reader.watch(k, foeOf(k)); return observer.drive(k); }, hit: (h) => reader.hit(h) };
        const start = [0.4 + rng() * 0.6, 0.4 + rng() * 0.6]; let next = 60;
        fight(duel, [mind, makeDriver(style, rng)], { seed: g * 13 + c, apart: 45, health: start }, () => {
            if (duel.time > 60) duel.time = SENSES.duelSeconds;         // long enough; more fights teach more than longer ones
            if (reader.seen.length >= next || (false)) {
                out.push({ x: reader.features(), y: Math.min(c, 4), game: g, seconds: reader.seconds });
                next = reader.seen.length >= 300 ? Math.max(next, 300) + 100 : next + 40;
            }
        });
    }
    return out;
}

function train(all, hidden = 20, epochs = 40) {
    const data = all.filter(d => d.game % 5 !== 1), check = all.filter(d => d.game % 5 === 1); let best = null, least = Infinity;     // keep the network that does best on fights it does not learn from
    const n = data[0].x.length, rng = createSeededRng(1), mean = Array.from({ length: n }, (_, i) => data.reduce((a, d) => a + d.x[i], 0) / data.length);
    const std = mean.map((m, i) => Math.sqrt(data.reduce((a, d) => a + (d.x[i] - m) ** 2, 0) / data.length) || 1);
    const mat = (r, c, s) => Array.from({ length: r }, () => Array.from({ length: c }, () => (rng() - 0.5) * s));
    const net = { mean, std, w1: mat(hidden, n, 0.6), b1: Array(hidden).fill(0), w2: mat(READS.length, hidden, 0.6), b2: Array(READS.length).fill(0) };
    const weight = READS.map((_, y) => data.length / READS.length / Math.max(1, data.filter(d => d.y === y).length));
    const speed = JSON.parse(JSON.stringify({ w1: net.w1, b1: net.b1, w2: net.w2, b2: net.b2 }), (_, v) => (typeof v === 'number' ? 0 : v));
    for (let e = 0; e < epochs; e++) {
        const rate = 0.002 * (1 - e / epochs) + 0.0001;
        for (let i = data.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [data[i], data[j]] = [data[j], data[i]]; }
        for (const d of data) {
            const { z, h, p } = forward(net, d.x), eo = p.map((v, j) => (v - (j === d.y ? 1 : 0)) * weight[d.y]);
            const eh = h.map((v, i) => eo.reduce((a, g, j) => a + g * net.w2[j][i], 0) * (1 - v * v));
            const move = (w, v, i, g) => { v[i] = v[i] * 0.8 + g + w[i] * 1e-3; w[i] -= rate * v[i]; };
            eo.forEach((g, j) => { for (let i = 0; i < hidden; i++) move(net.w2[j], speed.w2[j], i, g * h[i]); move(net.b2, speed.b2, j, g); });
            eh.forEach((g, j) => { for (let i = 0; i < n; i++) move(net.w1[j], speed.w1[j], i, g * z[i]); move(net.b1, speed.b1, j, g); });
        }
        const loss = check.reduce((a, d) => a - weight[d.y] * Math.log(forward(net, d.x).p[d.y] + 1e-9), 0) / check.length;
        if (loss < least) { least = loss; best = JSON.stringify(net); }
    }
    return JSON.parse(best);
}

if (!isMainThread) parentPort.postMessage(collect(workerData.from, workerData.count));
else if (process.argv[1] === HERE) {
    const cache = new URL('./fights.json', import.meta.url), count = Number(process.argv[2]) || 150, parts = 6;
    if (process.argv[2] !== 'again') fs.writeFileSync(cache, JSON.stringify((await Promise.all(Array.from({ length: parts }, (_, i) => new Promise((ok, no) => new Worker(HERE, { workerData: { from: 1 + i * count, count } }).on('message', ok).on('error', no))))).flat(), (_, v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v)));
    const all = JSON.parse(fs.readFileSync(cache));
    const test = all.filter(d => d.game % 5 === 0), net = train(all.filter(d => d.game % 5));
    const seen = test.map(d => { const p = forward(net, d.x).p, y = p.indexOf(Math.max(...p)); return { ...d, said: y, sure: p[y] }; });
    const share = (l) => (l.length ? `${(100 * l.filter(d => d.said === d.y).length / l.length).toFixed(0)} % of ${l.length}` : '–');
    console.log(`${all.length} readings; on new fights right in ${share(seen)}`);
    console.log(`  after 6–12 s seen ${share(seen.filter(d => d.seconds < 12))}, 12–20 s ${share(seen.filter(d => d.seconds >= 12 && d.seconds < 20))}, 20 s or more ${share(seen.filter(d => d.seconds >= 20))};  when at least 60 % sure ${share(seen.filter(d => d.sure >= 0.6))}`);
    console.log('truth \\ read '.padEnd(14) + READS.map(r => r.padStart(10)).join(''));
    READS.forEach((r, y) => { const l = seen.filter(d => d.y === y); console.log(r.padEnd(14) + READS.map((_, j) => `${(100 * l.filter(d => d.said === j).length / (l.length || 1)).toFixed(0)} %`.padStart(10)).join('')); });
    const plan = (y) => (y === 0 ? 'dodge' : y === 2 ? 'mixed' : 'attack');       // Survivor, Vulture and Unclear mostly get the same answer
    console.log(`right kind of counter: ${(100 * seen.filter(d => plan(d.said) === plan(d.y)).length / seen.length).toFixed(0)} %`);
    const short = (_, v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v);
    fs.writeFileSync(new URL('../server/bots/reader_net.mjs', import.meta.url), `// Written by training/train_reader.mjs. Do not edit.\nexport const NET = ${JSON.stringify(net, short)};\n`);
}
