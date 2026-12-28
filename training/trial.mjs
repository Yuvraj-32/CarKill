// ============================================================================
// trial.mjs — Things we try in training only. The game never loads this file.
//
//   CHARGE=0.5               head-on rule (duel.mjs reads this one)
//   MATADOR=Matador_charge   the adaptive bot uses this brain from runs/
//   SPOT=0.6  SPOTNET=1      the Berserker spotter and its limit; SPOTNET=1: training/runs/spot.json
//   SURE=0.45                how sure the Reader must be
//
// Also: 'Human', an opponent that drives like the recorded people (learn_from_people.mjs).
// ============================================================================
import fs from 'node:fs';
import { Brain, Learned, HEADS, fromBrain } from '../server/bots/brain.mjs';
import { MANAGER } from '../server/bots/adaptive.mjs';
import { makeMind } from './match.mjs';

const env = process.env, run = (f) => new URL(`./runs/${f}`, import.meta.url);
if (env.SURE) MANAGER.sure = Number(env.SURE);
if (env.SPOT) MANAGER.spot = Number(env.SPOT);
const brain = env.MATADOR && new Brain((await import(run(`${env.MATADOR}.mjs`))).default), net = env.SPOTNET && JSON.parse(fs.readFileSync(run('spot.json')));

/** The adaptive bot with everything we are trying. */
export function trialAdaptive(rng) {
    const mind = makeMind('Rules', rng);
    if (brain) mind.drivers.Matador = trialMatador(rng);
    if (net) { const reader = mind.reader; mind.reader = function (who) { const r = reader.call(this, who); r.spot = function () { return Object.getPrototypeOf(this).spot.call(this, net); }; return r; }; }
    return mind;
}
export const trialMatador = (rng) => (brain ? Object.assign(new Learned(rng, fromBrain(brain)), { style: 'Matador' }) : makeMind('Matador', rng));

const people = fs.existsSync(run('Human.mjs')) ? new Brain((await import(run('Human.mjs'))).default) : null;
/** Drives like the recorded people: draws each choice as often as they made it, a little more decided. */
export function human(rng) {
    if (!people) throw new Error('no training/runs/Human.mjs yet: run training/learn_from_people.mjs');
    return new Learned(rng, (x) => {
        const o = people.run(x); let at = 0;
        return HEADS.map(n => {
            const l = Array.from(o.subarray(at, at += n)), top = Math.max(...l), e = l.map(v => Math.exp((v - top) * 1.5)); let r = rng() * e.reduce((a, v) => a + v, 0);
            for (let i = 0; i < n; i++) if ((r -= e[i]) <= 0) return i;
            return n - 1;
        });
    });
}
/** makeMind() plus Human. */
export const anyMind = (name, rng, rule) => (name.startsWith('Human') ? human(rng) : makeMind(name, rng, rule));
