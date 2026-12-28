// ============================================================================
// learn_from_people.mjs — Better brains from the driving people recorded while playing.
//
//   node training/learn_from_people.mjs [Matador] [minutes = 15] [folder = data/people]
//
//   1. clone_people.py learns to drive like the recorded people
//   2. ppo.py trains the personality on, half of the time against that driver
//   3. accept.mjs compares it with the one in the game, on maps used for neither.
//      (TRY=1: only look, change nothing.) Only a brain that is better against people AND no worse against bots goes in.
// ============================================================================
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const [, , style = 'Matador', minutes = '15', folder = fileURLToPath(new URL('../data/people', import.meta.url))] = process.argv, LEAST = 20;
const here = (f) => fileURLToPath(new URL(f, import.meta.url)), python = process.env.PYTHON ?? 'python';
const run = (what, args, env = {}) => {
    console.log(`\n== ${what}`);
    const r = spawnSync(args[0], args.slice(1), { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 1e8 }); process.stdout.write(r.stdout ?? '');
    if (r.status !== 0) { console.error('That did not work, so nothing in the game was changed.', r.error?.message ?? ''); process.exit(1); }
    return r.stdout;
};
if (!['Matador', 'Survivor', 'Vulture'].includes(style)) { console.error('Choose Matador, Survivor or Vulture.'); process.exit(1); }
const have = fs.existsSync(folder) ? fs.readdirSync(folder).filter(f => f.endsWith('.bin')).reduce((a, f) => a + fs.statSync(`${folder}/${f}`).size, 0) / 60 / 600 : 0;
console.log(`${have.toFixed(0)} minutes of people's driving recorded.`);
if (have < LEAST) { console.log(`At least ${LEAST} are needed (only moments with an opponent in view count). Play some more first.`); process.exit(0); }

const kept = ['pt', 'mjs'].map(e => [here(`runs/${style}.${e}`), here(`runs/${style}_kept.${e}`)]); for (const [a, b] of kept) fs.copyFileSync(a, b);      // to go back to if it does not work out
run('Learning to drive like people', [python, here('clone_people.py'), folder]);
run(`Training ${style} for ${minutes} minutes`, [python, here('ppo.py'), style, minutes, 'again'], { PEOPLE: '1' });
const seed = String(30000000 + Math.floor(Math.random() * 1e6) * 100), score = (out) => { const m = out.match(/rules (\d+)–(\d+), trained (\d+)–(\d+)/).slice(1).map(Number); return { old: m[0] - m[1], now: m[2] - m[3], text: `${m[0]}–${m[1]} → ${m[2]}–${m[3]}` }; };
const test = (who, n) => score(run(`Old against new ${style}, opponents: ${who}`, ['node', here('accept.mjs'), style, String(n), 'look', seed, who], { VS_GAME: '1' }));
const people = test('Human,Human,Human', 130), bots = test('Berserker,Survivor,Vulture,Random,Joker', 80);
const good = people.now > people.old + 10 && bots.now >= bots.old - 10;
console.log(`\nAgainst people's driving ${people.text}, against bots ${bots.text}`);
if (!good || process.env.TRY) {
    for (const [a, b] of kept) fs.copyFileSync(b, a);
    console.log(good ? 'Better, but this was only a try: nothing was changed.' : 'Not clearly better, so the game keeps the old brain. More recorded driving helps most.');
} else {
    const to = here(`../server/bots/brains/${style}.mjs`); fs.copyFileSync(to, here(`runs/${style}_before_people.mjs`)); fs.copyFileSync(here(`runs/${style}.mjs`), to);
    console.log(`Better: the new ${style} is in the game after a restart. The old one is training/runs/${style}_before_people.mjs`);
}
