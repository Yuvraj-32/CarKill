// ============================================================================
// fake_people.mjs — The real game room with a scripted "person" in it, faster than real time.
//
//   node training/fake_people.mjs prior [minutes per core = 60]       points per clash for lessons.mjs PRIOR
//   node training/fake_people.mjs learn Berserker [minutes = 60]      does the bot learn against this one? (saves nothing)
//   node training/fake_people.mjs drive Berserker [minutes] [folder]  practice data for learn_from_people.mjs
// ============================================================================
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { GameRoom } from '../server/GameRoom.js';
import { School } from '../server/bots/school.mjs';
import { KINDS } from '../server/bots/lessons.mjs';
import { STYLES, foeOf } from '../server/bots/drivers.mjs';
import { Tracker, viewCar } from '../server/bots/senses.mjs';
import { makeMind } from './match.mjs';

/** Play `minutes` with a person who drives like `style`. */
export function play(style, minutes, school, each) {
    const real = Date.now; let now = real(); Date.now = () => now;
    const room = new GameRoom({ bots: 2, school }); let mind, seq = 0, input = [0, 0, 0], dead = 0; const trackers = new Map(), nobody = new Tracker();
    try {
        const pick = () => { mind = makeMind(typeof style === 'string' ? style : style[Math.floor(Math.random() * style.length)], Math.random, true); };
        pick(); room.addPlayer('P', 'P', 'car', ['wasteland', 'toxic', 'storm', 'city'][Math.floor(Math.random() * 4)]);      // not Toy Land: nothing is learned there
        for (let t = 0; t < minutes * 3600; t++) {
            now += 1000 / 60; const p = room.players.get('P');
            if (t % 60 === 0 && room.secondPassed()) { room.startNewRound(); trackers.clear(); pick(); }
            if (p.health <= 0) { trackers.clear(); if (++dead > 120) { dead = 0; room.respawn('P', 'car'); } }
            else if (t % 6 === 0) {
                const me = viewCar(room.physics, 'P', p.vehicleType, p.health / p.maxHealth); let best = null, least = Infinity;
                for (const q of room.players.values()) if (q !== p) {
                    let k = trackers.get(q.id); if (!k) trackers.set(q.id, k = new Tracker());
                    k.look(room.layout, me, q.health > 0 ? viewCar(room.physics, q.id, q.vehicleType, q.health / q.maxHealth) : null);
                    const f = foeOf({ me, t: k }); if (f && f.d < least) { least = f.d; best = k; }
                }
                input = mind.drive({ layout: room.layout, me, t: best ?? nobody, dt: 0.1 });
            }
            room.queueInputs('P', seq++, [[input[1], input[0], input[2]]]); room.step(); room.drainMessages(); each?.(room, t);
        }
        room.removePlayer('P');
    } finally { Date.now = real; }
}

if (!isMainThread) {
    const { job, style, minutes, dir } = workerData, school = new School(dir ?? null), log = [], { lessons } = school, learn = lessons.learn.bind(lessons);
    if (job === 'prior') lessons.pick = () => STYLES[Math.floor(Math.random() * STYLES.length)];        // every personality equally often
    lessons.learn = (kind, s, who, points) => { log.push([kind, s, points]); learn(kind, s, who, points); };
    play(style, minutes, school); parentPort.postMessage(log);
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const [, , job, a, b, dir] = process.argv, PEOPLE = ['Berserker', 'Berserker', 'Joker', 'Joker', 'Vulture', 'Random', 'Survivor', 'Matador'], cores = job === 'drive' ? 3 : 6;
    const data = job === 'prior' ? { job, style: PEOPLE, minutes: Number(a ?? 60) } : { job, style: a, minutes: Number(b ?? 60), dir };
    const logs = await Promise.all(Array.from({ length: cores }, () => new Promise((ok, no) => new Worker(fileURLToPath(import.meta.url), { workerData: data }).on('message', ok).on('error', no))));
    const table = (l) => { for (const k of KINDS) console.log(`  ${k.padEnd(6)}` + STYLES.map(s => { const p = l.filter(x => x[0] === k && x[1] === s).map(x => x[2]), m = p.reduce((q, v) => q + v, 0) / (p.length || 1), sd = Math.sqrt(p.reduce((q, v) => q + (v - m) ** 2, 0) / (p.length || 1)); return `${s} ${m.toFixed(1)} ± ${(sd / Math.sqrt(p.length || 1)).toFixed(1)} (${p.length}, spread ${sd.toFixed(0)})`; }).join('  ')); };
    if (job === 'learn') for (const [name, from, to] of [['first quarter', 0, 0.25], ['last quarter', 0.75, 1]]) { const l = logs.flatMap(x => x.slice(x.length * from, x.length * to)); console.log(`${name}: ${(l.reduce((q, x) => q + x[2], 0) / l.length).toFixed(1)} points a clash`); table(l); }
    else table(logs.flat());
}
