// ============================================================================
// duel.mjs — One fight between two cars: the environment bots train in.
//
//   const d = new Duel();                       // or new Duel(real3DPhysics) to test in the game
//   d.reset({ seed, theme, types });            // d.inputs[0], d.inputs[1]: what each one senses
//   d.act([[steer, throttle, hand], [...]]);    // 0.1 s of driving → what happened
//
// A fight ends with a wreck or after 120 s. Damage is in % of a car's health.
// ============================================================================
import { Arena2D } from './arena2d.mjs';
import { buildLayout, findSpawn, openHeading, createSeededRng } from '../shared/layout.mjs';
import { VEHICLE_IDS, vehicleSpec } from '../shared/vehicles.mjs';
import { MAP_IDS } from '../shared/maps.mjs';
import { CRASH, crashDamage } from '../shared/crash.mjs';
import { cleanInput, TICK_RATE } from '../shared/physics.mjs';
import { SENSES, INPUT_COUNT, Tracker, viewCar, buildInputs } from '../server/bots/senses.mjs';

if (globalThis.process?.env?.CHARGE) CRASH.charge = Number(process.env.CHARGE);      // try the head-on rule: CHARGE=0.6 node training/...

export const TICKS = Math.round(SENSES.everySeconds * TICK_RATE);      // 6 physics ticks per decision

export class Duel {
    /** makeArena(layout): which physics to fight in; the 2D arena unless told otherwise. */
    constructor(makeArena = (layout) => new Arena2D(layout), packInputs = true) {
        this.packInputs = packInputs;               // false: skip duel.inputs, for minds that build their own
        this.makeArena = makeArena;
        this.inputs = [new Float32Array(INPUT_COUNT), new Float32Array(INPUT_COUNT)];
    }

    /** Anything left out is drawn from the seed. `apart`: how far away the opponent starts, in metres. `health`: 0 … 1 each. */
    reset({ seed = Math.floor(Math.random() * 1e9), theme, types, apart, health = [1, 1] } = {}) {
        const rng = this.rng = createSeededRng(seed), pick = (l) => l[Math.floor(rng() * l.length)];
        this.theme = theme ?? pick(MAP_IDS.filter(id => id !== 'toy'));      // bots learn without power-ups
        this.layout = buildLayout(Math.floor(rng() * 1e6), this.theme);
        this.sim?.dispose();
        this.sim = this.makeArena(this.layout);
        this.types = types ?? [pick(VEHICLE_IDS), pick(VEHICLE_IDS)];
        const a = findSpawn(this.layout, [], rng); let b = null;
        for (let i = 0; i < 60; i++) {                                  // on the same bank, about `apart` metres away
            const s = findSpawn(this.layout, [], rng), miss = Math.abs(Math.hypot(s.x - a.x, s.z - a.z) - (apart ?? 60)) + ((s.z < 150) === (a.z < 150) ? 0 : 200);
            if (!b || miss < b.miss) b = { ...s, miss };
        }
        [a, b].forEach((s, i) => this.sim.addCar(String(i), this.types[i], s.x, s.z, openHeading(this.layout, s.x, s.z) + (rng() - 0.5) * 0.6));
        this.max = this.types.map(t => vehicleSpec(t).maxHealth);
        this.health = [...health]; this.time = 0; this.cooldown = 0; this.over = false;
        this.trackers = [new Tracker(), new Tracker()];
        this._sense();
        return this.inputs;
    }

    view(i) { return viewCar(this.sim, String(i), this.types[i], this.health[i]); }

    _sense() {
        const v = this.views = [this.view(0), this.view(1)];
        for (const i of [0, 1]) {
            this.trackers[i].look(this.layout, v[i], this.health[1 - i] > 0 ? v[1 - i] : null);
            if (this.packInputs) buildInputs(this.layout, v[i], this.trackers[i], SENSES.duelSeconds - this.time, this.inputs[i]);
        }
    }

    /**
     * Drive both cars for 0.1 s.
     * @returns {{ over, winner, taken: [%,%], hits: [], bumps: [m/s,m/s], died: [null|'crash'|'river'|'pit', …] }}
     *   bumps: how hard each hit scenery.  winner: 0, 1, or null (draw, or not over)
     */
    act(actions) {
        const out = { over: false, winner: null, taken: [0, 0], hits: [], bumps: [0, 0], died: [null, null] };
        actions.forEach((a, i) => this.sim.setInput(String(i), cleanInput({ steer: a[0], throttle: a[1], hand: a[2] > 0.5 })));
        for (let t = 0; t < TICKS && !this.over; t++) {
            const { impacts, hazards } = this.sim.step();
            this.time += 1 / TICK_RATE; this.cooldown -= 1000 / TICK_RATE;
            for (const h of impacts) if (h.b === null) out.bumps[h.a] = Math.max(out.bumps[h.a], h.closing); else this._crash(h, out);
            for (const h of hazards) if (this.health[h.id] > 0) { this.health[h.id] = 0; out.died[h.id] = h.type; }
            this.over = this.health[0] <= 0 || this.health[1] <= 0 || this.time >= SENSES.duelSeconds - 1e-6;
        }
        this._sense();
        for (const h of out.hits) for (const i of [0, 1]) if (h.damage[i]) { const v = this.views; if (this.trackers[i].state !== 'VISIBLE') { this.trackers[i].hitFrom(v[i], v[1 - i]); buildInputs(this.layout, v[i], this.trackers[i], SENSES.duelSeconds - this.time, this.inputs[i]); } }
        out.over = this.over;
        const [a, b] = this.health;
        if (this.over && (a <= 0) !== (b <= 0)) out.winner = a > 0 ? 0 : 1;
        return out;
    }

    _crash(h, out) {
        if (h.closing < CRASH.minHitSpeed || this.cooldown > 0) return;
        this.cooldown = CRASH.cooldownMs;
        const a = Number(h.a), b = 1 - a, d = crashDamage(h, vehicleSpec(this.types[a]), vehicleSpec(this.types[b])), damage = [0, 0];
        damage[a] = Math.min(this.health[a], d.toA / this.max[a]); damage[b] = Math.min(this.health[b], d.toB / this.max[b]);
        for (const i of [0, 1]) { this.health[i] -= damage[i]; if (this.health[i] < 1e-6) this.health[i] = 0; out.taken[i] += damage[i] * 100; if (damage[i] && !this.health[i]) out.died[i] = 'crash'; }
        out.hits.push({ by: d.aHits ? a : b, type: d.type, damage });
    }
}
