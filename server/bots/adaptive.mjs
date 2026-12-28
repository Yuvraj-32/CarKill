// ============================================================================
// adaptive.mjs — The adaptive bot (Detective in the deck).
//
// Opens as Berserker, reads each opponent's style (reader.mjs) and plays the
// counter from slide 14. Combined counters take turns; the Manager chooses twice
// a second. Notes on an opponent last until forget(id).
// ============================================================================
import { STYLES, makeRule, foeOf } from './drivers.mjs';
import { Brain, Learned, fromBrain, best } from './brain.mjs';
import { buildInputs, INPUT_COUNT } from './senses.mjs';
import { Reader, READS } from './reader.mjs';
import { BRAINS } from './brains/index.mjs';
import { Clash } from './lessons.mjs';

const loaded = Object.fromEntries(Object.entries(BRAINS).map(([k, b]) => [k, new Brain(b)]));
/** The trained personality if there is one, else the rule-based one. */
export const makeDriver = (name, rng) => (loaded[name] ? Object.assign(new Learned(rng, fromBrain(loaded[name])), { style: name }) : makeRule(name, rng));
export const MANAGER_INPUTS = INPUT_COUNT + READS.length + 1 + STYLES.length;       // senses, the Reader's chances, seconds watched, who drives now

export const COUNTER = {
    Berserker: ['Survivor', 'Matador'],
    Survivor: ['Berserker'],
    Matador: ['Berserker', 'Matador'],
    Vulture: ['Survivor', 'Berserker', 'Matador'],
    Unclear: ['Berserker']
};
export const MANAGER = { every: 0.5, sure: 0.6, spot: 0.55 };        // seconds between choices; how sure a read must be; the Berserker spotter's limit (0 = off)

export class Adaptive {
    /** choose(inputs) → index in STYLES: the trained Manager. Without one, simple rules choose. */
    constructor(rng = Math.random, choose = loaded.Manager ? (x) => best(loaded.Manager.run(x), 0, STYLES.length) : null) {
        this.rng = rng; this.choose = choose; this.x = new Float32Array(MANAGER_INPUTS); this.style = 'Adaptive';
        this.drivers = Object.fromEntries(STYLES.map(s => [s, makeDriver(s, rng)]));
        this.readers = new Map();                       // opponent id → Reader
        this.clash = null;                              // set by learnFrom()
        this.playing = 'Berserker'; this.wait = 0; this.pause = 0; this.read = new Reader().read();
    }

    /** From now on learn from people (k.person) which personality works. */
    learnFrom(lessons) { this.clash = new Clash(lessons); return this; }
    /** Points for the personality being played: share of health in %, ±50 for a wreck, −50 for a fall. */
    score(who, points, over = false) { this.clash?.score(who, points); if (over) this.clash?.end(); }

    get mode() { return this.drivers[this.playing].mode; }
    reader(who) { let r = this.readers.get(who); if (!r) this.readers.set(who, r = new Reader()); return r; }
    forget(who) { this.readers.delete(who); if (this.clash?.now && this.clash.now.who === who) this.clash.now = null; }
    hit(h) { this.reader(h.who).hit(h); }

    /** k as for a driver, plus who: the opponent's id. */
    drive(k) {
        const foe = foeOf(k), reader = this.reader(k.who);
        reader.watch(k, foe); this.who = k.who;
        this.wait -= k.dt; this.pause -= k.dt;
        const step = this.drivers.Matador.step, busy = !this.choose && this.playing === 'Matador' && step && step !== 'WAITING';     // finish a dodge first
        if (this.wait <= 1e-6 && !busy) {
            this.wait = MANAGER.every; this.read = reader.read();
            this.playing = !this.choose ? this._choose(k, foe) : foe ? STYLES[this.choose(this.see(k))] : 'Berserker';
            if (this.choose) this.against = this.read.sure >= MANAGER.sure ? this.read.style : 'Unclear';
        }
        if (this.clash && k.person && foe) this.playing = this.clash.play(k.who, this.rams ? 'rams' : 'other', foe.visible, k.dt, this.rng);      // against people experience decides
        return this.drivers[this.playing].drive(k);
    }

    /** Will the next drive() ask the trained Manager? */
    wants(k) { return k.t.known && this.wait - k.dt <= 1e-6; }

    /** What the trained Manager gets to see. */
    see(k) {
        buildInputs(k.layout, k.me, k.t, 60, this.x);
        const read = this.reader(k.who).read(); let i = INPUT_COUNT;
        for (const r of READS) this.x[i++] = read.all?.[r] ?? 0;
        this.x[i++] = Math.min(1, read.seconds / 30);
        for (const s of STYLES) this.x[i++] = this.playing === s ? 1 : 0;
        return this.x;
    }

    /** Which of the allowed counters fits this moment? */
    _choose({ me }, foe) {
        let style = this.read.sure >= MANAGER.sure ? this.read.style : 'Unclear';
        if (MANAGER.spot) {                                             // the spotter alone decides about Berserkers
            const p = this.reader(this.who).spot();
            if (p !== null) this.rams = p >= MANAGER.spot - (this.rams ? 0.15 : 0);
            else this.rams = false;
            if (this.rams) { this.against = 'Berserker'; return 'Matador'; }
            if (style === 'Berserker') style = 'Unclear';
        }
        this.against = style;
        if (!foe || COUNTER[style].length === 1) return COUNTER[style].includes('Berserker') ? 'Berserker' : 'Matador';
        const charged = foe.closing > 7 && foe.ttc < 3.5, behind = foe.health - me.health;
        if (style === 'Berserker') return !charged && behind > 0.25 ? 'Survivor' : 'Matador';
        if (style === 'Vulture') return charged ? 'Matador' : behind > 0.02 && me.health < 0.4 ? 'Survivor' : 'Berserker';
        if (charged) return 'Matador';                                  // against a Matador: charge, now and then wait it out
        if (this.pause < -6) this.pause = this.rng() < 0.3 ? 2.5 : -3;
        return this.pause > 0 ? 'Matador' : 'Berserker';
    }
}
