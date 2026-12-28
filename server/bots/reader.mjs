// ============================================================================
// reader.mjs — Which style does this opponent drive in?
//
// Looks only at what the bot really saw: the last 30 s in which the opponent was
// visible and near, as three windows of 10 s. A small network (trained by
// training/train_reader.mjs on simulated fights) turns that into a style and
// how sure it is.
// ============================================================================
import { NET } from './reader_net.mjs';
import { SPOT } from './spot_net.mjs';

export const READS = ['Berserker', 'Survivor', 'Matador', 'Vulture', 'Unclear'];     // Unclear = Random or Joker
export const READ = { near: 90, window: 100, windows: 3, least: 60, spotLeast: 20 };                // metres; samples of 0.1 s
const clamp = (v, lo = -1, hi = 1) => (v < lo ? lo : v > hi ? hi : v);

export class Reader {
    constructor() { this.seen = []; this.hits = []; this.last = null; }

    /** Call at every decision. foe: foeOf() or null. */
    watch({ me }, foe) {
        if (!foe?.visible || foe.d > READ.near) { this.last = null; return; }
        const forward = foe.vx * foe.fx + foe.vz * foe.fz, turn = this.last ? Math.abs(Math.atan2(foe.fx * this.last.fz - foe.fz * this.last.fx, foe.fx * this.last.fx + foe.fz * this.last.fz)) * 10 : 0;
        const mine = (me.vx * foe.dx + me.vz * foe.dz) / foe.d, across = Math.abs(foe.vx * foe.dz - foe.vz * foe.dx) / foe.d;
        // Does it steer towards me? Turn (rad/s), + = towards, 0 while its nose is already on me.
        const side = foe.fz * foe.dx - foe.fx * foe.dz, swing = this.last ? this.last.fx * foe.fz - this.last.fz * foe.fx : 0, toward = Math.abs(side) < foe.d * 0.08 ? 0 : clamp(swing * 10 * Math.sign(side), -2, 2);
        this.seen.push({ d: foe.d, closing: foe.closing, forward, speed: Math.hypot(foe.vx, foe.vz), facing: -(foe.fx * foe.dx + foe.fz * foe.dz) / foe.d, turn, lead: foe.health - me.health, charged: mine > 8 && foe.d / mine < 2, across, toward });
        if (this.seen.length > READ.window * READ.windows) this.seen.shift();
        this.last = { fx: foe.fx, fz: foe.fz };
    }

    /** A crash between us. mine: I was the attacker. */
    hit({ mine, type }) { this.hits.push({ mine, type, at: this.seen.length }); if (this.hits.length > 8) this.hits.shift(); }

    get seconds() { return this.seen.length / 10; }

    features() {
        const s = this.seen, n = s.length || 1, part = (f) => s.reduce((a, x) => a + (f(x) ? 1 : 0), 0) / n, mean = (f, l = s) => l.reduce((a, x) => a + f(x), 0) / (l.length || 1);
        const pace = (x) => clamp(x.closing / 20), when = (f) => { const l = s.filter(f); return l.length < 5 ? 0 : mean(pace, l); };
        const windows = [0, 1, 2].map(i => s.slice(i * READ.window, (i + 1) * READ.window)).filter(w => w.length > 20).map(w => mean(pace, w)), all = mean(pace);
        const charged = s.filter(x => x.charged), hits = this.hits, h = Math.max(1, hits.length);
        return [
            all, part(x => x.closing > 6), part(x => x.closing < -4), part(x => x.forward < -1), part(x => x.speed < 1.5), part(x => x.speed < 1.5 && x.facing > 0.9),
            part(x => x.facing > 0.9), part(x => x.facing < -0.5), mean(x => x.facing), clamp(mean(x => x.turn) / 2), mean(x => x.speed) / 30, mean(x => x.across) / 20, mean(x => x.d) / READ.near,
            when(x => x.lead > 0.02), when(x => x.lead <= 0.02), part(x => x.lead > 0.02), Math.sqrt(mean(x => (pace(x) - all) ** 2)),
            windows.length > 1 ? Math.max(...windows) - Math.min(...windows) : 0,
            charged.length / n, charged.length ? mean(x => clamp(x.across / 12), charged) : 0, charged.length ? mean(pace, charged) : 0, charged.length ? mean(x => (x.speed < 2 ? 1 : 0), charged) : 0,
            hits.filter(x => !x.mine).length / h, hits.filter(x => !x.mine && x.type !== 'headOn').length / h, Math.min(1, n / 300)
        ];
    }

    /** What the Berserker spotter looks at: the whole memory, and the last 5 s seen. */
    spotFeatures() {
        const s = this.seen, mean = (f, l) => l.reduce((a, x) => a + f(x), 0) / (l.length || 1), part = (f, l) => mean(x => (f(x) ? 1 : 0), l);
        const short = (l) => [
            mean(x => clamp(x.closing / 20), l), mean(x => x.facing, l), part(x => x.facing > 0.9, l), part(x => x.facing > 0.7 && x.forward > 4, l), part(x => x.closing < -3 && x.facing < 0, l),
            part(x => x.speed < 1.5, l), part(x => x.forward < -1, l), mean(x => x.forward / 30, l), mean(x => x.toward, l), part(x => x.toward > 0.15, l), part(x => x.toward < -0.15, l), mean(x => x.across / 20, l), mean(x => x.d / READ.near, l)
        ];
        return [...this.features(), ...short(s.slice(-50)), ...short(s).slice(3, 5), mean(x => x.toward, s), part(x => x.toward > 0.15, s), part(x => x.toward < -0.15, s), Math.min(1, s.length / 100)];
    }

    /** How likely this is a Berserker, 0 … 1; null while there is too little to go by. */
    spot(net = SPOT) { return !net || this.seen.length < READ.spotLeast ? null : forward(net, this.spotFeatures()).p[1]; }

    /** → { style, sure: 0 … 1, all: { Berserker: 0.1, … }, seconds } */
    read(net = NET) {
        const seconds = this.seconds;
        if (!net || this.seen.length < READ.least) return { style: 'Unclear', sure: 0, all: null, seconds };
        const p = forward(net, this.features()).p, best = p.indexOf(Math.max(...p));
        return { style: READS[best], sure: p[best], all: Object.fromEntries(READS.map((r, i) => [r, p[i]])), seconds };
    }
}

/** One hidden layer. net: { mean, std, w1, b1, w2, b2 } */
export function forward(net, x) {
    const z = x.map((v, i) => (v - net.mean[i]) / net.std[i]);
    const h = net.b1.map((b, j) => Math.tanh(z.reduce((a, v, i) => a + v * net.w1[j][i], b)));
    const o = net.b2.map((b, j) => h.reduce((a, v, i) => a + v * net.w2[j][i], b)), top = Math.max(...o), e = o.map(v => Math.exp(v - top)), sum = e.reduce((a, v) => a + v, 0);
    return { z, h, p: e.map(v => v / sum) };
}
