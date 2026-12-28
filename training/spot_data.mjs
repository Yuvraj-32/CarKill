// ============================================================================
// spot_data.mjs — Fights for train_spot.py: what an opponent looks like, and whether it was a Berserker.
//
//   CHARGE=0.5 MATADOR=Matador_charge node training/spot_data.mjs [fights per core = 600]
// ============================================================================
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Duel } from './duel.mjs';
import { fight, makeMind } from './match.mjs';
import { createSeededRng } from '../shared/layout.mjs';
import { foeOf } from '../server/bots/drivers.mjs';
import { Reader, READ } from '../server/bots/reader.mjs';
import { SENSES } from '../server/bots/senses.mjs';
import { trialAdaptive, trialMatador } from './trial.mjs';

const FOES = ['Berserker', 'Berserker', 'Berserker', 'Berserker', 'Survivor', 'Matador', 'Vulture', 'Vulture', 'Random', 'Joker'], parts = 6;
if (!isMainThread) {
    const { from, count } = workerData, duel = new Duel(undefined, false), rows = [];
    for (let g = from; g < from + count; g++) {
        const rng = createSeededRng(g * 31 + 7), foe = FOES[Math.floor(rng() * FOES.length)], roll = rng(), reader = new Reader();
        const eyes = roll < 0.4 ? trialAdaptive(rng) : roll < 0.7 ? makeMind('Berserker', rng) : trialMatador(rng);
        const mind = { drive(k) { reader.watch(k, foeOf(k)); return eyes.drive(k); }, hit(h) { reader.hit(h); eyes.hit?.(h); } }; let next = READ.spotLeast;
        fight(duel, [mind, makeMind(foe, rng, true)], { seed: 20000000 + g, apart: 50, health: rng() < 0.5 ? [1, 1] : [0.4 + rng() * 0.6, 0.4 + rng() * 0.6] }, () => {
            const time = duel.time; if (time > 60) duel.time = SENSES.duelSeconds;
            if (reader.seen.length >= next) { next = Math.min(300, next) === 300 ? Infinity : next + 15; rows.push([g, foe === 'Berserker' ? 1 : 0, time, ...reader.spotFeatures()]); }
        });
    }
    parentPort.postMessage(rows);
} else {
    const count = Number(process.argv[2] ?? 600);
    const rows = (await Promise.all(Array.from({ length: parts }, (_, i) => new Promise((ok, no) => new Worker(fileURLToPath(import.meta.url), { workerData: { from: 1 + i * count, count } }).on('message', ok).on('error', no))))).flat();
    fs.writeFileSync(new URL('./runs/spot_data.json', import.meta.url), JSON.stringify(rows, (_, v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v)));
    console.log(`${rows.length} moments from ${parts * count} fights, ${rows[0].length - 3} features`);
}
