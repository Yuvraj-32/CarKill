// ============================================================================
// brain.mjs — Runs a trained network, and the driver that listens to one.
// Networks are made by training/ppo.py and stored in brains/*.mjs.
// ============================================================================
import { Driver } from './drivers.mjs';
import { buildInputs, INPUT_COUNT, reach } from './senses.mjs';

export const STEER = [-1, -0.5, 0, 0.5, 1], PEDAL = [-1, 0, 1], HEADS = [5, 3, 2];     // what a brain can choose: steering, pedal, handbrake
export const BRAIN_INPUTS = INPUT_COUNT + 3;                    // the 54 senses and its own last choice

/** Two hidden layers (tanh). data: base64 of all weights, layer by layer, as 32-bit floats. */
export class Brain {
    constructor({ sizes, data }) {
        const raw = atob(data), bytes = Uint8Array.from(raw, c => c.charCodeAt(0)), all = new Float32Array(bytes.buffer); let at = 0;
        const take = (n) => all.subarray(at, at += n);
        this.layers = sizes.slice(1).map((out, i) => ({ w: take(out * sizes[i]), b: take(out), y: new Float32Array(out) }));
    }
    run(x) {
        this.layers.forEach(({ w, b, y }, l) => {
            const n = x.length;
            for (let j = 0, k = 0; j < y.length; j++) { let s = b[j]; for (let i = 0; i < n; i++) s += w[k++] * x[i]; y[j] = l < this.layers.length - 1 ? Math.tanh(s) : s; }
            x = y;
        });
        return x;
    }
}
export const best = (l, from, n) => { let b = 0; for (let i = 1; i < n; i++) if (l[from + i] > l[from + b]) b = i; return b; };

/** A driver whose fighting is decided by choose(inputs) → [steer index, pedal index, hand]. Searching and getting unstuck stay as they are. */
export class Learned extends Driver {
    constructor(rng, choose) { super(rng); this.choose = choose; this.last = [0, 0, 0]; this.x = new Float32Array(BRAIN_INPUTS); }
    see(k) { buildInputs(k.layout, k.me, k.t, 60, this.x); this.x.set(this.last, INPUT_COUNT); return this.x; }       // no clock: a live match has none
    search(k) { this.last = [0, 0, 0]; return super.search(k); }
    fight(k) {
        const [s, p, h] = this.choose(this.see(k));
        this.mode = 'fighting (trained)';
        return this._keepOff(k, this.last = [STEER[s], PEDAL[p], h]);
    }

    /** Close to a pit or the river the careful driver takes over: the brain says where to, it says how. */
    _keepOff(k, out) {
        const { me, layout } = k, pace = Math.hypot(me.vx, me.vz), v = me.vx * me.fx + me.vz * me.fz;
        const stop = pace * pace / (2 * 5.5 * (layout.grip ?? 1)) + 8 + pace * 0.15;             // metres to stop or turn away, late reaction included
        const gx = pace > 3 ? me.vx / pace : me.fx, gz = pace > 3 ? me.vz / pace : me.fz, a = out[0] * 0.6, c = Math.cos(a), s = Math.sin(a), tx = me.fx * c + me.fz * s, tz = me.fz * c - me.fx * s;
        const near = Math.min(reach(layout, me, gx, gz, 60, 1.5)[1], v < -1 ? 60 : reach(layout, me, tx, tz, 60, 1.5)[1]);
        if (near >= Math.min(60, stop)) return out;
        if (v < -1) return out;                                         // backwards: drive() looks after that
        if (out[1] < 0) return out;                                     // already braking
        this.mode = 'keeping off the edge';
        return this.head(k, tx, tz, Math.max(0.3, out[1]));
    }
}
export const fromBrain = (brain) => (x) => { const o = brain.run(x); return [best(o, 0, 5), best(o, 5, 3), best(o, 8, 2)]; };
