// ============================================================================
// accept.mjs — Is a trained brain better than the rule-based driver? Only then the game gets it.
//
//   node training/accept.mjs Matador [fights per opponent = 40] [keep|look] [first map number] [opponents, e.g. Berserker,Berserker*]
//
// Both fight the same opponents on the same maps, which were never used in
// training. With "keep" a better brain is copied to server/bots/brains/.
// ============================================================================
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Duel } from './duel.mjs';
import { fight, makeMind } from './match.mjs';
import { createSeededRng } from '../shared/layout.mjs';
import { VEHICLE_IDS } from '../shared/vehicles.mjs';
import { Adaptive } from '../server/bots/adaptive.mjs';
import { trialAdaptive, anyMind } from './trial.mjs';
import { Brain, Learned, fromBrain, best } from '../server/bots/brain.mjs';

const HERE = fileURLToPath(import.meta.url), FOES = process.argv[6]?.split(',') ?? ['Berserker', 'Survivor', 'Matador', 'Vulture', 'Random', 'Joker'];
if (!isMainThread) {
    const { style, foe, fights, seed0 } = workerData, brain = new Brain((await import(`./runs/${style}.mjs`)).default), duel = new Duel(undefined, false), out = {};
    const minds = { trained: (rng) => (style === 'Manager' ? new Adaptive(rng, (x) => best(brain.run(x), 0, 4)) : new Learned(rng, fromBrain(brain))), rules: (rng) => (style === 'Manager' ? trialAdaptive(rng) : makeMind(style.split('_')[0], rng, !process.env.VS_GAME)) };       // VS_GAME=1: compare with the one in the game now
    for (const [who, make] of Object.entries(minds)) {
        const s = out[who] = { won: 0, lost: 0, fell: 0, dealt: 0, taken: 0, flank: 0, hits: 0 };
        for (let n = 0; n < fights; n++) {
            const rng = createSeededRng(seed0 + n), type = VEHICLE_IDS[n % VEHICLE_IDS.length], i = n % 2, me = make(rng), other = anyMind(foe, rng, true);
            const r = fight(duel, i ? [other, me] : [me, other], { seed: seed0 + n, types: [type, type], apart: 50 }, (_, __, q) => { for (const h of q.hits) if (h.by === i) { s.hits++; if (h.type !== 'headOn') s.flank++; } });
            if (r.winner === i) s.won++; else if (r.winner !== null) s.lost++;
            if (r.died[i] && r.died[i] !== 'crash') s.fell++;
            s.dealt += r.dealt[i] / fights; s.taken += r.dealt[1 - i] / fights;
        }
    }
    parentPort.postMessage([foe, out]);
} else {
    const [, , style, count = '40', keep, seed0 = '900000'] = process.argv, all = { trained: { won: 0, lost: 0, fell: 0, dealt: 0, taken: 0 }, rules: { won: 0, lost: 0, fell: 0, dealt: 0, taken: 0 } };
    const results = await Promise.all(FOES.map((foe, i) => new Promise((ok, no) => new Worker(HERE, { workerData: { style, foe, fights: Number(count), seed0: Number(seed0) + 500000 * FOES.slice(0, i).filter(f => f === foe).length } }).on('message', ok).on('error', no))));
    for (const [foe, r] of results) for (const who of ['rules', 'trained']) {
        const s = r[who]; for (const k in all[who]) all[who][k] += s[k];
        console.log(`${who === 'rules' ? foe.padEnd(10) : ''.padEnd(10)} ${who.padEnd(8)} won ${String(s.won).padStart(3)}  lost ${String(s.lost).padStart(3)}  fell ${String(s.fell).padStart(3)}  dealt ${s.dealt.toFixed(0).padStart(3)} %  taken ${s.taken.toFixed(0).padStart(3)} %  side/rear hits ${s.flank} of ${s.hits}`);
    }
    const worth = (s) => s.won - s.lost, better = worth(all.trained) > worth(all.rules);
    console.log(`${style}: rules ${all.rules.won}–${all.rules.lost}, trained ${all.trained.won}–${all.trained.lost} (${FOES.length * count} fights each) → ${better ? 'the trained one is better' : 'keep the rules'}`);
    if (better && keep === 'keep') {
        fs.copyFileSync(new URL(`./runs/${style}.mjs`, import.meta.url), new URL(`../server/bots/brains/${style}.mjs`, import.meta.url));
        const have = fs.readdirSync(new URL('../server/bots/brains/', import.meta.url)).filter(f => f !== 'index.mjs').map(f => f.replace('.mjs', ''));
        fs.writeFileSync(new URL('../server/bots/brains/index.mjs', import.meta.url), `// Written by training/accept.mjs: the trained personalities.\n${have.map(h => `import ${h} from './${h}.mjs';`).join('\n')}\nexport const BRAINS = { ${have.join(', ')} };\n`);
        console.log('copied into the game');
    }
}
