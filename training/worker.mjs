// ============================================================================
// worker.mjs — Many fights at once, for ppo.py. Talks over stdin/stdout in raw 32-bit floats.
//
//   node training/worker.mjs <style> <fights> <seed> [teach]
//
// Only moments in which the learner knows where its opponent is are sent; while
// it is searching, the ordinary search drives and the reward adds up.
// ============================================================================
import fs from 'node:fs';
import { Duel } from './duel.mjs';
import { turn } from './match.mjs';
import { anyMind } from './trial.mjs';
import { Reward } from './rewards.mjs';
import { createSeededRng } from '../shared/layout.mjs';
import { VEHICLE_IDS } from '../shared/vehicles.mjs';
import { makeRule } from '../server/bots/drivers.mjs';
import { Learned, BRAIN_INPUTS, STEER } from '../server/bots/brain.mjs';
import { Adaptive, MANAGER_INPUTS } from '../server/bots/adaptive.mjs';

const [style, n, seed, teach] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4]), process.argv[5] === 'teach'], manager = style === 'Manager';
const MIX = {                                                           // who the learner meets, how often
    Berserker: { Berserker: 2, Survivor: 2, Matador: 2, Vulture: 1.5, Random: 1.5, Joker: 1.5 },
    Survivor: { Berserker: 4, 'Berserker*': 4, Vulture: 1, Joker: 1 },         // these two are the answer to a Berserker (slide 14); * = the trained one
    Matador: { Berserker: 4, 'Berserker*': 4, Vulture: 1, Joker: 1 },
    Vulture: { Berserker: 3, Survivor: 1.5, Matador: 1.5, Joker: 2, Random: 1, Vulture: 1 },
    Manager: { Berserker: 3, Survivor: 1.5, Matador: 1.5, Vulture: 1.5, Joker: 1, Random: 0.7 }
}[style];
if (process.env.PEOPLE) MIX.Human = Object.values(MIX).reduce((a, v) => a + v);           // half of all fights against people's driving
const SIZE = manager ? MANAGER_INPUTS : BRAIN_INPUTS, HEADS = manager ? 1 : 3, rng = createSeededRng(seed), pick = (l) => l[Math.floor(rng() * l.length)];
const draw = () => { let r = rng() * Object.values(MIX).reduce((a, v) => a + v); for (const [k, v] of Object.entries(MIX)) if ((r -= v) < 0) return k; return 'Berserker'; };

class Fight {
    constructor() { this.duel = new Duel(undefined, false); this.action = [2, 1, 0]; this.reset(); }
    reset() {
        this.foe = draw(); this.i = rng() < 0.5 ? 0 : 1; this.reward = new Reward(style);
        this.asked = false; this.late = null;
        const ask = (x) => { this.x.set(x); this.asked = true; return this.action; };
        this.x ??= new Float32Array(SIZE);
        this.me = manager ? new Adaptive(rng, (x) => ask(x)[0]) : new Learned(rng, ask);
        this.teacher = teach && !manager ? makeRule(style, rng) : null;
        const same = pick(VEHICLE_IDS), hurt = rng() < 0.35;
        this.duel.reset({ seed: Math.floor(rng() * 1e9), apart: 30 + rng() * 40, types: rng() < 0.4 ? [same, same] : undefined, health: hurt ? [0.35 + rng() * 0.65, 0.35 + rng() * 0.65] : [1, 1] });
        const other = anyMind(this.foe, rng, true); this.minds = this.i ? [other, this.me] : [this.me, other];
        this.until();
    }
    /** Drive on until the learner has to decide again → { sum, over, outcome } */
    until() {
        let sum = 0; const d = this.duel;
        for (;;) {
            // Is a decision needed now? Learned asks inside drive(), so look first.
            const k = { layout: d.layout, me: d.views[this.i], t: d.trackers[this.i], dt: 0.1 };
            if (!this.ready && (manager ? this.me.wants(k) : k.t.known)) {
                this.x.set(manager ? this.me.see(k) : this.me.see(k));
                this.label = this.teacher ? this.teacher.drive(k) : null; this.ready = true;
                return { sum, over: false };
            }
            this.ready = false;
            const r = turn(d, this.minds); sum += this.reward.score(d, r, this.i);
            if (r.over) return { sum, over: true, outcome: r.died[this.i] && r.died[this.i] !== 'crash' ? 4 : r.winner === null ? 3 : r.winner === this.i ? 1 : 2 };
        }
    }
    step(a) {
        this.action = a; const r = this.until();
        if (r.over) this.reset();
        return r;
    }
}
const nearest = (v) => { let b = 0; STEER.forEach((s, i) => { if (Math.abs(s - v) < Math.abs(STEER[b] - v)) b = i; }); return b; };
const fights = Array.from({ length: n }, () => new Fight()), out = new Float32Array(n * (SIZE + 3 + 3)), bytes = Buffer.from(out.buffer);
function write(results) {
    fights.forEach((f, j) => {
        const at = j * (SIZE + 6), r = results?.[j]; out.set(f.x, at);
        out[at + SIZE] = (r?.sum ?? 0) / 25; out[at + SIZE + 1] = r?.over ? 1 : 0; out[at + SIZE + 2] = r?.outcome ?? 0;
        if (f.label) { out[at + SIZE + 3] = nearest(f.label[0]); out[at + SIZE + 4] = f.label[1] > 0.3 ? 2 : f.label[1] < -0.3 ? 0 : 1; out[at + SIZE + 5] = f.label[2] ? 1 : 0; }
    });
    for (let done = 0; done < bytes.length;) done += fs.writeSync(1, bytes, done);
}
write();
let waiting = Buffer.alloc(0);
process.stdin.on('data', (d) => {
    waiting = Buffer.concat([waiting, d]);
    while (waiting.length >= n * HEADS) { const a = waiting.subarray(0, n * HEADS); waiting = waiting.subarray(n * HEADS); write(fights.map((f, j) => f.step([...a.subarray(j * HEADS, (j + 1) * HEADS)]))); }
});
process.stdin.on('end', () => process.exit(0));
