// ============================================================================
// lessons.mjs — What the adaptive bot has learned from fighting real people.
//
// After every clash (some 8 s with a person in view) it notes how that went for
// the personality it was playing: damage dealt − taken, ±50 for a wreck, −50 for
// its own fall. Better personalities get picked more often; the others are still
// tried now and then. Two memories: everyone together (saved, no names) and this
// one person (only until they leave).
// ============================================================================
import { STYLES } from './drivers.mjs';

export const LESSON = {
    seconds: 8, least: 2,               // length of a clash; shorter ones without a hit teach nothing
    spread: 30,                         // how much one clash differs from the next, in points
    trust: 12,                          // the simulator's opinion counts as this many clashes
    fade: 0.995,                        // old clashes slowly count less: people change
    most: 40, own: 3                    // everyone together counts as at most 40 clashes; one with this very person as 3
};
export const KINDS = ['rams', 'other'];         // does this person charge like a Berserker?
/** Points per clash in the simulator (training/fake_people.mjs prior). */
export const PRIOR = {
    rams: { Berserker: -0.7, Survivor: -11.9, Matador: 2.1, Vulture: 1.3 },
    other: { Berserker: 15.2, Survivor: -5.4, Matador: 4.4, Vulture: -1.7 }
};
const empty = () => Object.fromEntries(KINDS.map(k => [k, Object.fromEntries(STYLES.map(s => [s, { n: 0, sum: 0 }]))]));

export class Lessons {
    /** saved: what toJSON() gave earlier. */
    constructor(saved = null) {
        this.all = empty(); this.own = new Map(); this.count = Number.isFinite(saved?.count) ? saved.count : 0;
        for (const k of KINDS) for (const s of STYLES) { const e = saved?.all?.[k]?.[s]; if (Number.isFinite(e?.n) && Number.isFinite(e?.sum) && e.n >= 0) this.all[k][s] = { n: e.n, sum: e.sum }; }
    }
    toJSON() { return { count: this.count, all: this.all }; }

    /** → { mean, n }: expected points for a personality against this person. */
    expect(kind, style, who) {
        const a = this.all[kind][style], o = this.own.get(who)?.[kind][style], w = Math.min(a.n, LESSON.most), v = o ? o.n * LESSON.own : 0;
        const n = LESSON.trust + w + v;
        return { n, mean: (PRIOR[kind][style] * LESSON.trust + (a.n ? a.sum / a.n * w : 0) + (o?.n ? o.sum / o.n * v : 0)) / n };
    }

    /** Pick by chance, the more often the better and the less certain (Thompson sampling). */
    pick(kind, who, rng = Math.random) {
        let best = null, top = -Infinity;
        for (const s of STYLES) {
            const { mean, n } = this.expect(kind, s, who), bell = Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
            const v = mean + bell * LESSON.spread / Math.sqrt(n);
            if (v > top) { top = v; best = s; }
        }
        return best;
    }

    learn(kind, style, who, points) {
        const p = Math.max(-100, Math.min(100, points));
        for (const s of STYLES) { const e = this.all[kind][s]; e.n *= LESSON.fade; e.sum *= LESSON.fade; }
        let o = this.own.get(who); if (!o) this.own.set(who, o = empty());
        for (const e of [this.all[kind][style], o[kind][style]]) { e.n++; e.sum += p; }
        this.count++;
    }
    forget(who) { this.own.delete(who); }

    /** The favourite against this kind of person, for the key-B panel. */
    favourite(kind, who) {
        const l = STYLES.map(style => ({ style, ...this.expect(kind, style, who) })).sort((a, b) => b.mean - a.mean)[0];
        return { style: l.style, points: Math.round(l.mean * 10) / 10 };
    }
}

/** One clash after the other with one person: which personality is on trial, and how it does. */
export class Clash {
    constructor(lessons) { this.lessons = lessons; this.now = null; }
    /** Every decision. → the personality to play */
    play(who, kind, seen, dt, rng) {
        const c = this.now;
        if (c && (c.who !== who || c.time >= LESSON.seconds || c.blind > 3)) this.end();
        if (!this.now) this.now = { who, kind, style: this.lessons.pick(kind, who, rng), time: 0, blind: 0, points: 0, touched: false };
        if (seen) { this.now.time += dt; this.now.blind = 0; } else this.now.blind += dt;
        return this.now.style;
    }
    score(who, points) { if (this.now && this.now.who === who) { this.now.points += points; this.now.touched = true; } }
    end() {
        const c = this.now; this.now = null;
        if (c && (c.touched || c.time >= LESSON.seconds)) this.lessons.learn(c.kind, c.style, c.who, c.points);
    }
}
