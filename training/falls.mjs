// ============================================================================
// falls.mjs — How do the adaptive bot's falls happen? Prints the last moments before each.
//
//   node training/falls.mjs [fights per opponent = 40] [first map number]
// ============================================================================
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Duel } from './duel.mjs';
import { fight, makeMind } from './match.mjs';
import { createSeededRng } from '../shared/layout.mjs';
import { VEHICLE_IDS } from '../shared/vehicles.mjs';
import { reach } from '../server/bots/senses.mjs';

if (!isMainThread) {
    const { foe, fights, seed0 } = workerData, duel = new Duel(undefined, false), falls = [];
    for (let n = 0; n < fights; n++) {
        const rng = createSeededRng(seed0 + n), type = VEHICLE_IDS[n % VEHICLE_IDS.length], i = n % 2, me = makeMind('Adaptive', rng), other = makeMind(foe, rng, true);
        let log = [], hitAt = -99, bumpAt = -99, was = null;
        const r = fight(duel, i ? [other, me] : [me, other], { seed: seed0 + n, types: [type, type], apart: 50 }, (_, __, q) => {
            const v = duel.views[i], d = me.drivers[me.playing], pace = Math.hypot(v.vx, v.vz);
            if (q.hits.length) hitAt = duel.time; if (q.bumps[i] > 2) bumpAt = duel.time;
            log.push({ mode: d.mode, pace, fwd: v.vx * v.fx + v.vz * v.fz, edge: pace > 1 ? reach(duel.layout, v, v.vx / pace, v.vz / pace, 60, 1.5)[1] : 60, known: duel.trackers[i].known, act: duel.late?.[i] });
            if (log.length > 25) log.shift();
        });
        if (r.died[i] && r.died[i] !== 'crash') falls.push({ foe, n, type, how: r.died[i], play: me.playing, sinceHit: duel.time - hitAt, sinceBump: duel.time - bumpAt, log });
    }
    parentPort.postMessage(falls);
} else {
    const fights = Number(process.argv[2] ?? 40), seed0 = Number(process.argv[3] ?? 4000000);
    const all = (await Promise.all(['Berserker', 'Survivor', 'Matador', 'Vulture', 'Random', 'Joker'].map(foe => new Promise((ok, no) => new Worker(fileURLToPath(import.meta.url), { workerData: { foe, fights, seed0 } }).on('message', ok).on('error', no))))).flat();
    for (const f of all) console.log(`${f.foe.padEnd(9)} ${f.how.padEnd(6)} ${f.type.padEnd(10)} ${f.play.padEnd(9)} hit ${f.sinceHit < 90 ? f.sinceHit.toFixed(1) : '-'} s before, bump ${f.sinceBump < 90 ? f.sinceBump.toFixed(1) : '-'} | ` + [20, 14, 10, 7, 4, 2, 1].map(b => { const l = f.log.at(-b); return l ? `${l.known ? '' : '?'}${l.mode} v${l.fwd.toFixed(0)}/${l.pace.toFixed(0)} e${l.edge.toFixed(0)} [${(l.act ?? []).map(a => Number(a).toFixed(1)).join(' ')}]` : ''; }).join(' > '));
    console.log(`${all.length} falls in ${fights * 6} fights`);
}
