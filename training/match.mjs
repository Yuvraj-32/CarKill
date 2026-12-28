// ============================================================================
// match.mjs — Fights between two bot minds. Also runs in the browser (viewer).
//
// A mind is anything with drive(k) → [steer, throttle, hand]. It may also have
// hit({ mine, type, damage }), told after every crash.
// ============================================================================
import { Duel } from './duel.mjs';
import { SENSES } from '../server/bots/senses.mjs';
import { DRIVERS, makeRule } from '../server/bots/drivers.mjs';
import { Adaptive, makeDriver } from '../server/bots/adaptive.mjs';

export const NAMES = [...Object.keys(DRIVERS), 'Adaptive'];
/** 'Matador' is the trained one if there is one; 'Matador!' is always the rule-based one, 'Matador*' never (even with rule = true). */
export const makeMind = (name, rng, rule = false) => (name.endsWith('*') ? makeDriver(name.replace('*', ''), rng) : name === 'Adaptive' ? new Adaptive(rng) : name === 'Rules' ? new Adaptive(rng, null) : rule || name.endsWith('!') ? makeRule(name.replace('!', ''), rng) : makeDriver(name, rng));

/** What mind i gets to know right now. */
export const knows = (duel, i) => ({ layout: duel.layout, me: duel.views[i], t: duel.trackers[i], dt: SENSES.everySeconds });

/** One decision of both minds. As in the live game, it takes a moment (0.1 s) before a decision reaches the pedals. */
export function turn(duel, minds) {
    const late = duel.time < 0.05 || !duel.late ? [[0, 0, 0], [0, 0, 0]] : duel.late;
    duel.late = minds.map((m, i) => m.drive(knows(duel, i)));
    const r = duel.act(late);
    for (const h of r.hits) minds.forEach((m, i) => m.hit?.({ mine: h.by === i, type: h.type, damage: h.damage }));
    return r;
}

/** A whole fight → { winner, seconds, dealt: [%, %], died, hits: [n, n] }. watch(duel, minds, r): called after every decision. */
export function fight(duel, minds, setup, watch) {
    duel.reset(setup);
    const sum = { winner: null, seconds: 0, dealt: [0, 0], died: [null, null], hits: [0, 0], stuck: [0, 0] };
    for (let r = { over: false }; !r.over;) {
        r = turn(duel, minds); watch?.(duel, minds, r);
        for (const i of [0, 1]) { sum.dealt[i] += r.taken[1 - i]; sum.died[i] ??= r.died[i]; }
        for (const h of r.hits) sum.hits[h.by]++;
        sum.winner = r.winner; sum.seconds = duel.time;
    }
    return sum;
}
