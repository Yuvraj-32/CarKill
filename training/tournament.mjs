// ============================================================================
// tournament.mjs — Every style against every other style.
//
//   node training/tournament.mjs [fights per pair = 12] [2d|3d] [names] [seed]
//
// The name Trial is the adaptive bot with everything trial.mjs is told to try.
// ============================================================================
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Duel } from './duel.mjs';
import { fight, makeMind, NAMES } from './match.mjs';
import { createSeededRng } from '../shared/layout.mjs';
import { trialAdaptive } from './trial.mjs';

/** Everybody against everybody, swapping sides, on fresh maps. */
export function tournament(names, fights, makeArena, { seed0 = 5000, part = 0, parts = 1 } = {}) {
    const table = {}, duel = new Duel(makeArena);
    let pair = 0;
    for (const a of names) for (const b of names) {
        if (names.indexOf(a) >= names.indexOf(b) || pair++ % parts !== part) continue;
        const s = table[`${a}|${b}`] = { a, b, won: [0, 0], draws: 0, dealt: [0, 0], fell: [0, 0], quiet: 0, seconds: 0, n: fights };
        for (let n = 0; n < fights; n++) {
            const seed = seed0 + (n >> 1), swap = n % 2, rng = createSeededRng(seed * 7 + swap), types = seedTypes(seed);
            const r = fight(duel, (swap ? [b, a] : [a, b]).map(x => (x === 'Trial' ? trialAdaptive(rng) : makeMind(x, rng))), { seed, types });
            for (const i of [0, 1]) { const side = swap ? 1 - i : i; s.dealt[i] += r.dealt[side]; if (r.died[side] && r.died[side] !== 'crash') s.fell[i]++; if (r.winner === side) s.won[i]++; }
            if (r.winner === null) s.draws++;
            if (!r.hits[0] && !r.hits[1]) s.quiet++;
            s.seconds += r.seconds;
        }
    }
    return table;
}
/** Both drive the same vehicle, so only the driving counts. */
const seedTypes = (seed) => { const t = ['car', 'pickup', 'hotrod', 'van', 'buggy', 'tank'][seed % 6]; return [t, t]; };

export function printTable(names, table) {
    const cell = (a, b) => { const s = table[`${a}|${b}`]; if (s) return s.won; const r = table[`${b}|${a}`]; return r ? [r.won[1], r.won[0]] : null; };
    console.log('won–lost'.padEnd(11) + names.map(n => n.slice(0, 9).padStart(10)).join('') + '     won  lost  dealt/taken %   fell');
    for (const a of names) {
        let won = 0, lost = 0, dealt = 0, taken = 0, fell = 0, n = 0;
        for (const s of Object.values(table)) { const i = s.a === a ? 0 : s.b === a ? 1 : -1; if (i < 0) continue; won += s.won[i]; lost += s.won[1 - i]; dealt += s.dealt[i]; taken += s.dealt[1 - i]; fell += s.fell[i]; n += s.n; }
        console.log(a.padEnd(11) + names.map(b => { const c = cell(a, b); return (c ? c.join('–') : '·').padStart(10); }).join('') + `  ${String(won).padStart(6)}${String(lost).padStart(6)}  ${(dealt / n).toFixed(0).padStart(6)} / ${(taken / n).toFixed(0).padEnd(5)}${String(fell).padStart(5)}`);
    }
    const all = Object.values(table), n = all.reduce((a, s) => a + s.n, 0);
    console.log(`${n} fights, ${all.reduce((a, s) => a + s.draws, 0)} without a winner, ${all.reduce((a, s) => a + s.quiet, 0)} without any contact, ${(all.reduce((a, s) => a + s.seconds, 0) / n).toFixed(0)} s on average`);
}

async function arena3D() {
    const R = (await import('@dimforge/rapier3d-compat')).default, { ArenaPhysics } = await import('../shared/physics.mjs');
    await R.init();
    return (layout) => new ArenaPhysics(R, layout);
}
const HERE = fileURLToPath(import.meta.url);
if (!isMainThread && workerData?.names) {
    const { names, fights, real, part, parts, seed0 } = workerData;
    parentPort.postMessage(tournament(names, fights, real ? await arena3D() : undefined, { part, parts, seed0 }));
} else if (process.argv[1] === HERE) {
    const fights = Number(process.argv[2]) || 12, real = process.argv[3] === '3d', names = process.argv[4]?.split(',') ?? NAMES, parts = 4, seed0 = Number(process.argv[5]) || 5000;
    const tables = await Promise.all(Array.from({ length: parts }, (_, part) => new Promise((ok, no) => new Worker(HERE, { workerData: { names, fights, real, part, parts, seed0 } }).on('message', ok).on('error', no))));
    printTable(names, Object.assign({}, ...tables));
}
