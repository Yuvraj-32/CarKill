// ============================================================================
// usage.mjs — What the adaptive bot thinks of a known opponent, and which personality it plays, over time.
//
//   MATADOR=Matador_charge CHARGE=1 node training/usage.mjs [fights = 40]
// ============================================================================
import { Duel } from './duel.mjs';
import { fight, makeMind } from './match.mjs';
import { trialAdaptive } from './trial.mjs';
import { createSeededRng } from '../shared/layout.mjs';
import { STYLES } from '../server/bots/drivers.mjs';
const N = Number(process.argv[2] ?? 40), d = new Duel(undefined, false);
for (const foe of ['Berserker', 'Survivor', 'Matador', 'Vulture', 'Random', 'Joker']) {
    const play = {}, read = {}; let t = 0, first = [];
    for (let s = 0; s < N; s++) {
        const r = createSeededRng(s), m = trialAdaptive(r); let named = null;
        fight(d, [m, makeMind(foe, r, true)], { seed: 13000000 + s, apart: 50 }, () => { if (!d.trackers[0].known) return; t++; play[m.playing] = (play[m.playing] ?? 0) + 1; const a = m.against ?? 'Unclear'; read[a] = (read[a] ?? 0) + 1; if (a === foe) named ??= d.time; });
        first.push(named ?? Infinity);
    }
    const pc = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round(100 * v / t)}%`).join(', '); first.sort((a, b) => a - b);
    console.log(`${foe.padEnd(10)} thinks: ${pc(read)}\n${''.padEnd(10)} plays:  ${pc(play)}   named right after ${first[N >> 1].toFixed(0)} s (middle fight)`);
}
