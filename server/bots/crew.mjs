// ============================================================================
// crew.mjs — The bots of the live game: looking, thinking and pressing pedals.
//
// Bots are ordinary players of GameRoom (p.bot = true). They only send steering,
// throttle and handbrake, like a person, a moment after they decided.
// ============================================================================
import { Adaptive } from './adaptive.mjs';
import { Driver, foeOf } from './drivers.mjs';
import { SENSES, Tracker, reach, viewCar } from './senses.mjs';
import { POWERS } from '../../shared/powers.mjs';
import { VEHICLES, VEHICLE_IDS, START_VEHICLE } from '../../shared/vehicles.mjs';
import { cleanInput, TICK_RATE } from '../../shared/physics.mjs';
import { HALF } from '../../shared/layout.mjs';

export const BOTS = {
    names: ['🤖 Rusty', '🤖 Blaze'],
    reactionTicks: 6,                   // 0.1 s, as in training, between deciding and doing
    respawnSeconds: [3, 6],
    crates: { far: 70, foeFar: 40, useAfter: 0.8, swapAfter: 8 },     // m to a crate worth fetching; no opponent nearer than this; s before a new power-up is used; s after which another kind is better
    preferPeople: 0.6,                  // a person counts as this much closer than a bot
    preferWanted: 0.6                   // and so does the MOST WANTED
};
const EVERY = Math.round(SENSES.everySeconds * TICK_RATE), pick = (l) => l[Math.floor(Math.random() * l.length)];

export class Crew {
    /** school: where bots learn from people, or null. */
    constructor(room, count, school = null) { this.school = school; this.room = room; this.count = Math.min(count, BOTS.names.length); this.bots = new Map(); }

    fill() {
        for (let i = 0; i < this.count; i++) {
            const id = `bot-${i + 1}`;
            if (this.bots.has(id)) continue;
            this.bots.set(id, { id, turn: i * 3, mind: this.school ? new Adaptive().learnFrom(this.school.lessons) : new Adaptive(), trackers: new Map(), pending: [], input: cleanInput(null), target: null, backAt: 0, fetcher: new Driver(), hold: null, holdFor: 0 });
            this.room.addPlayer(id, BOTS.names[i], START_VEHICLE, null, true);
        }
    }
    dismiss() { for (const id of [...this.bots.keys()]) { this.bots.delete(id); this.room.removePlayer(id); } }

    /** Someone left: delete every note about them. */
    forget(id) { for (const b of this.bots.values()) { b.trackers.delete(id); b.mind.forget(id); if (b.target === id) b.target = null; } }

    /** Someone was wrecked or the map changed: nobody knows where anybody is, but styles are remembered. */
    lose(id) { for (const b of this.bots.values()) { if (b.id === id || id === null) { for (const t of b.trackers.values()) t.reset(); b.pending.length = 0; b.input = cleanInput(null); } else b.trackers.get(id)?.reset(); } }

    /** A crash: both feel where it came from. */
    hit(attacker, victim, type, damage = 0, attackerDamage = 0) {
        for (const [me, foe] of [[attacker, victim], [victim, attacker]]) {
            const b = this.bots.get(me.id);
            if (!b) continue;
            if (type !== 'shock') b.mind.hit({ who: foe.id, mine: me === attacker, type });
            const [dealt, taken] = me === attacker ? [damage, attackerDamage] : [attackerDamage, damage];
            b.mind.score(foe.id, 100 * (dealt / foe.maxHealth - taken / me.maxHealth));
            const t = this._tracker(b, foe.id);
            if (t.state !== 'VISIBLE') t.hitFrom(this._view(me), this._view(foe));
            if (me === victim) b.target = foe.id;
        }
    }

    /** A wreck, or a fall (killer: whoever hurt them most, or null): the end of a clash. Call before lose(). */
    died(victim, killer) {
        for (const b of this.bots.values()) {
            const who = b.mind.clash?.now?.who;
            if (!who) continue;
            if (b.id === victim) b.mind.score(who, -50, true); else if (who === victim) b.mind.score(who, b.id === killer ? 50 : 0, true);
        }
    }

    _view(p) { return viewCar(this.room.physics, p.id, p.vehicleType, p.health / p.maxHealth); }
    _tracker(b, id) { let t = b.trackers.get(id); if (!t) b.trackers.set(id, t = new Tracker()); return t; }

    /** The controls of a bot for this tick. */
    input(p) {
        const b = this.bots.get(p.id), { tick } = this.room;
        if (p.health <= 0) { this._comeBack(b, p); return cleanInput(null); }
        if ((tick + b.turn) % EVERY === 0) b.pending.push({ at: tick + BOTS.reactionTicks, input: this._think(b, p) });
        while (b.pending.length && b.pending[0].at <= tick) b.input = b.pending.shift().input;
        return b.input;
    }

    _think(b, p) {
        const me = this._view(p), { players, layout } = this.room; let best = null, least = Infinity;
        for (const foe of players.values()) {
            if (foe === p) continue;
            const t = this._tracker(b, foe.id);
            t.look(layout, me, foe.health > 0 && !this.room.isLoading(foe) ? this._view(foe) : null);
            const f = foeOf({ me, t });
            if (!f) continue;
            const far = f.d * (foe.bot ? 1 : BOTS.preferPeople) * (foe.id === this.room.wanted?.id ? BOTS.preferWanted : 1) * (foe.id === b.target ? 0.6 : 1) * (f.visible ? 1 : 1.5);     // stay with one unless another is much closer
            if (far < least) { least = far; best = foe.id; }
        }
        b.target = best;
        const k = { layout, me, t: best ? b.trackers.get(best) : NOBODY, dt: SENSES.everySeconds };
        const [steer, throttle, hand] = this._power(b, p, k) ?? b.mind.drive({ ...k, who: best, person: !!best && !players.get(best).bot });
        return cleanInput({ steer, throttle, hand });
    }

    /** Power-ups, by simple rules: use the one carried at the right moment, or fetch one. Returns controls only while fetching. */
    _power(b, p, k) {
        const { me, layout } = k, foe = foeOf(k);
        if (!layout.crates) return null;
        b.holdFor = p.power === b.hold ? b.holdFor + k.dt : 0; b.hold = p.power;
        if (p.power && b.holdFor > BOTS.crates.useAfter && wants(p.power, me, foe, layout)) { this.room.usePower(p.id); return null; }
        if (p.power && b.holdFor < BOTS.crates.swapAfter) return null;
        if (foe && foe.d < BOTS.crates.foeFar) return null;                     // a fight comes first
        let goal = null, least = BOTS.crates.far;
        this.room.crates.forEach(c => {
            const d = Math.hypot(c.x - me.x, c.z - me.z);
            if (c.power && c.power !== p.power && d < least && (c.z < HALF) === (me.z < HALF)) { least = d; goal = c; }
        });
        if (!goal) return null;
        b.fetcher.goal = goal; b.fetcher.goalTime = Infinity;
        return b.fetcher.drive({ ...k, t: NOBODY });
    }

    /** Same coin rules as for people. */
    _comeBack(b, p) {
        const { tick } = this.room;
        if (!b.backAt) { const [lo, hi] = BOTS.respawnSeconds; b.backAt = tick + Math.round((lo + Math.random() * (hi - lo)) * TICK_RATE); }
        if (tick < b.backAt || this.room.matchState !== 'playing') return;
        b.backAt = 0;
        const { coins } = p;
        this.room.respawn(p.id, pick(VEHICLE_IDS.filter(t => VEHICLES[t].price <= coins)));
    }

    /** For the "what do the bots think" panel (key B). */
    thoughts() {
        return [...this.bots.values()].map(b => {
            const p = this.room.players.get(b.id), foe = this.room.players.get(b.target), { read, playing, mode, against } = b.mind;
            return { name: p.name, target: foe?.name ?? null, state: foe ? b.trackers.get(b.target).state : 'SEARCH', style: read.style, sure: Math.round(read.sure * 100), seen: Math.round(read.seconds), against: against ?? 'Unclear', playing, mode: p.health > 0 ? mode : 'wrecked',
                     learned: this.school && foe && !foe.bot ? { ...this.school.lessons.favourite(b.mind.rams ? 'rams' : 'other', b.target), clashes: this.school.lessons.count } : null };
        });
    }
}
const NOBODY = new Tracker();

/** Is this the moment? foe: what foeOf() knows, or null. */
function wants(power, me, foe, layout) {
    if (power === 'repair') return me.health < 1 - POWERS.repair.heal;
    if (!foe?.visible) return false;
    if (power === 'shield') return foe.ttc < 1.4 || foe.d < 9;
    if (power === 'shock') return foe.d < 9 && (foe.closing > 4 || me.health < foe.health);
    const ahead = (foe.dx * me.fx + foe.dz * me.fz) / foe.d;                    // nitro: lined up, and nothing in between
    return ahead > 0.92 && foe.d > 10 && foe.d < 60 && Math.min(...reach(layout, me, foe.dx / foe.d, foe.dz / foe.d, foe.d, 1)) >= foe.d - 3;
}
