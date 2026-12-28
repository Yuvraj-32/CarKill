// ============================================================================
// prediction.mjs — The browser's copy of the simulation.
//  • Own car: driven immediately from local input, then gently corrected when
//    the server's result for the same input arrives.
//  • Other cars: set to the server's state 20×/s and simulated in between.
// Corrections never pop: the difference goes into a visual offset that fades.
// ============================================================================
import { ArenaPhysics, DT, cleanInput } from './physics.mjs';
import { buildLayout } from './layout.mjs';

const SNAP_DISTANCE = 1.5;      // m of error above which we stop being gentle
const TELEPORT = 12;            // m of error that is shown as a jump instead of a glide
const BLEND_POS = 0.2, BLEND_VEL = 0.35;
const FADE_PER_SEC = 9;         // how fast the visual offset disappears
const MAX_GLIDE = 14;                   // m/s, the fastest a picture may slide towards the truth
const MAX_STEPS = 6;            // per frame, so a stalled tab can't freeze itself

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const mul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
                       a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const inv = (q) => [-q[0], -q[1], -q[2], q[3]];
const IDENTITY = [0, 0, 0, 1];
function nlerp(a, b, t) {
    const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
    const q = [0, 1, 2, 3].map(i => a[i] + (b[i] * s - a[i]) * t), l = Math.hypot(...q) || 1;
    return q.map(v => v / l);
}

/** Undo GameRoom.getSnapshot()'s packing. */
export function unpackCar(a) {
    return { id: a[0], life: a[1], lastSeq: a[2], health: a[3], coins: a[4], throttle: a[5], steerInput: a[6], hand: a[21],
             state: { p: a.slice(7, 10), q: a.slice(10, 14), v: a.slice(14, 17), w: a.slice(17, 20), steer: a[20] } };
}

export class ClientSim {
    /** @param previous last round's ClientSim: input numbers must keep counting up, because
     *  the server ignores any number it has already passed. */
    constructor(RAPIER, map, myId, previous = null) {
        this.layout = buildLayout(map.seed, map.theme);
        this.physics = new ArenaPhysics(RAPIER, this.layout);
        this.myId = myId;
        this.views = new Map();         // id → { life, alive, prev, cur, offP, offQ }
        this.input = cleanInput(null);
        this._seq = previous?._seq ?? 0; this._acc = 0;
        this._history = new Map();      // seq → own state after that input
        this._unsent = [];
        this.lastError = 0;
    }

    /** Add a player, or move them to a fresh spawn. `d` = GameRoom.describe(). */
    place(d) {
        this.physics.addCar(d.id, d.vehicleType, d.state.p[0], d.state.p[2]);
        this.physics.setState(d.id, d.state);
        this.physics.setEnabled(d.id, d.health > 0);
        this.views.set(d.id, { life: d.life, alive: d.health > 0, prev: d.state, cur: d.state, offP: [0, 0, 0], offQ: IDENTITY });
        if (d.id === this.myId) this._history.clear();
    }
    remove(id) { this.physics.removeCar(id); this.views.delete(id); }
    kill(id) { const v = this.views.get(id); if (v) { v.alive = false; this.physics.setEnabled(id, false); } }

    setInput(throttle, steer, hand = 0) { this.input = cleanInput({ throttle, steer, hand }); }

    /** Advance by real time. Returns crashes that happened, for sparks and sound. */
    advance(seconds) {
        this._acc = Math.min(this._acc + seconds, DT * MAX_STEPS);
        const impacts = [];
        while (this._acc >= DT) {
            this._acc -= DT;
            const me = this.views.get(this.myId);
            if (me?.alive) {
                this.physics.setInput(this.myId, this.input);
                this._unsent.push([Math.round(this.input.throttle * 100) / 100, Math.round(this.input.steer * 100) / 100, this.input.hand]);
                this._seq++;
            }
            impacts.push(...this.physics.step().impacts);
            for (const [id, v] of this.views) if (v.alive) { v.prev = v.cur; v.cur = this.physics.getState(id); }
            if (me?.alive) {
                this._history.set(this._seq, me.cur);
                if (this._history.size > 240) this._history.delete(this._history.keys().next().value);
            }
        }
        const keep = Math.exp(-FADE_PER_SEC * seconds);
        for (const v of this.views.values()) {
            const far = Math.hypot(...v.offP), left = Math.max(keep, far > 0 ? 1 - MAX_GLIDE * seconds / far : 0);     // a big correction glides instead of jumping
            v.offP = v.offP.map(x => x * left); v.offQ = nlerp(IDENTITY, v.offQ, keep);
        }
        return impacts;
    }

    /** Inputs to send, or null. */
    takeInputs() {
        if (!this._unsent.length) return null;
        const inputs = this._unsent; this._unsent = [];
        return { first: this._seq - inputs.length + 1, inputs };
    }

    /** @param cars array of unpackCar() results */
    applySnapshot(cars) {
        for (const c of cars) {
            const view = this.views.get(c.id);
            if (!view || !view.alive || c.life !== view.life || c.health <= 0) continue;
            if (c.id === this.myId) this._correctOwn(view, c);
            else {
                this._move(view, c.id, c.state);
                this.physics.setInput(c.id, { throttle: c.throttle, steer: c.steerInput, hand: c.hand });
            }
        }
    }

    _correctOwn(view, c) {
        const then = this._history.get(c.lastSeq);
        if (!then) return;
        for (const seq of this._history.keys()) if (seq < c.lastSeq) this._history.delete(seq); else break;

        const eP = sub(c.state.p, then.p), eV = sub(c.state.v, then.v), eW = sub(c.state.w, then.w);
        const eQ = mul(c.state.q, inv(then.q)), dist = len(eP);
        this.lastError = dist;
        const angle = 2 * Math.acos(Math.min(1, Math.abs(eQ[3])));
        if (dist < 0.01 && angle < 0.004 && len(eV) < 0.05) return;

        const hard = dist > SNAP_DISTANCE || angle > 0.5;
        const kP = hard ? 1 : BLEND_POS, kV = hard ? 1 : BLEND_VEL, dQ = nlerp(IDENTITY, eQ, kP);
        const fix = (s) => ({ p: add(s.p, eP, kP), q: nlerp(mul(dQ, s.q), mul(dQ, s.q), 0), v: add(s.v, eV, kV), w: add(s.w, eW, kV), steer: s.steer });
        this._move(view, this.myId, fix(this.physics.getState(this.myId)));
        for (const [seq, s] of this._history) this._history.set(seq, fix(s));      // so the same error isn't corrected twice
    }

    /** Put a car's body somewhere else without the picture jumping. */
    _move(view, id, state) {
        const d = sub(state.p, view.cur.p);
        if (len(d) < TELEPORT) {
            view.offP = sub(view.offP, d);
            view.offQ = mul(view.offQ, mul(view.cur.q, inv(state.q)));
        } else { view.offP = [0, 0, 0]; view.offQ = IDENTITY; }
        const dPrev = sub(view.prev.p, view.cur.p), qPrev = mul(view.prev.q, inv(view.cur.q));
        view.cur = state;
        view.prev = { ...state, p: add(state.p, dPrev), q: mul(qPrev, state.q) };
        this.physics.setState(id, state);
    }

    /** Smooth pose for drawing: { p, q, v, steer } between the last two ticks. */
    pose(id) {
        const v = this.views.get(id);
        if (!v) return null;
        const t = this._acc / DT;
        const p = add(add(v.prev.p, sub(v.cur.p, v.prev.p), t), v.offP);
        const q = mul(v.offQ, nlerp(v.prev.q, v.cur.q, t));
        return { p, q, v: v.cur.v, steer: v.cur.steer };
    }

    dispose() { this.physics.dispose(); this.views.clear(); this._history.clear(); }
}
