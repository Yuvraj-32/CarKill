// ============================================================================
// prediction.mjs — The browser's copy of the simulation.
//  • Your own input counts at once, so the browser is a little ahead of the server.
//  • 20×/s the server's state arrives. All cars are put there together and the
//    inputs it has not seen yet are played again, so a crash happens between the
//    same cars, at the same moment, with the same grip as on the server.
// Corrections never pop: the difference goes into a visual offset that fades.
// ============================================================================
import { ArenaPhysics, DT, cleanInput } from './physics.mjs';
import { buildLayout } from './layout.mjs';
import { POWER_IDS } from './powers.mjs';

const TELEPORT = 12;            // m of error that is shown as a jump instead of a glide
const FADE_PER_SEC = 9;         // how fast the visual offset disappears
const MAX_GLIDE = 14;                   // m/s, the fastest a picture may slide towards the truth
const MAX_STEPS = 6;            // per frame, so a stalled tab can't freeze itself
const MAX_REPLAY = 45;          // ticks played again at most (0.75 s of lag)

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
             state: { p: a.slice(7, 10), q: a.slice(10, 14), v: a.slice(14, 17), w: a.slice(17, 20), steer: a[20], grip: a.slice(22, 29) },
             power: POWER_IDS[a[29] - 1] ?? null, shield: !!a[30] };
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
        this._history = new Map();      // seq → { input, p } of our own car
        this._unsent = [];
        this._news = null;               // newest server state, not yet used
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
        if (this._news) { this._catchUp(this._news); this._news = null; }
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
                this._history.set(this._seq, { input: this.input, p: me.cur.p });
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

    /** @param cars array of unpackCar() results. Used at the next advance(); only the newest matters. */
    applySnapshot(cars) { this._news = cars; }

    /** Everyone to where the server has them, then our own inputs since then again. */
    _catchUp(cars) {
        const known = cars.filter(c => { const v = this.views.get(c.id); return v?.alive && c.life === v.life && c.health > 0; });
        if (!known.length) return;
        const before = new Map([...this.views].filter(([, v]) => v.alive).map(([id]) => [id, this.pose(id)]));
        const others = [...before.keys()].filter(id => !known.some(c => c.id === id)).map(id => [id, this.physics.getState(id)]);     // no news of them: leave them alone
        const own = known.find(c => c.id === this.myId);
        for (const c of known) {
            this.physics.setState(c.id, c.state);
            this.physics.setInput(c.id, { throttle: c.throttle, steer: c.steerInput, hand: c.hand });
            this.views.get(c.id).prev = this.views.get(c.id).cur = c.state;
        }
        if (own) {
            const then = this._history.get(own.lastSeq);
            if (then) this.lastError = len(sub(own.state.p, then.p));
            for (const seq of this._history.keys()) if (seq <= own.lastSeq) this._history.delete(seq); else break;
            const again = [...this._history.values()].slice(-MAX_REPLAY);
            again.forEach((h, i) => {
                this.physics.setInput(this.myId, h.input);
                this.physics.step();
                h.p = this.physics.getState(this.myId).p;
                if (i >= again.length - 2) for (const [id, v] of this.views) if (v.alive) { v.prev = v.cur; v.cur = this.physics.getState(id); }
            });
        }
        for (const [id, s] of others) { this.physics.setState(id, s); const v = this.views.get(id); v.prev = v.cur = s; }
        // The picture stays where it was; the difference fades away.
        for (const [id, was] of before) {
            const v = this.views.get(id);
            v.offP = [0, 0, 0]; v.offQ = IDENTITY;
            const now = this.pose(id), d = sub(was.p, now.p);
            if (len(d) < TELEPORT) { v.offP = d; v.offQ = mul(was.q, inv(now.q)); }
        }
    }

    /** Smooth pose for drawing: { p, q, v, steer, hand } between the last two ticks. */
    pose(id) {
        const v = this.views.get(id);
        if (!v) return null;
        const t = this._acc / DT;
        const p = add(add(v.prev.p, sub(v.cur.p, v.prev.p), t), v.offP);
        const q = mul(v.offQ, nlerp(v.prev.q, v.cur.q, t));
        return { p, q, v: v.cur.v, steer: v.cur.steer, hand: (v.cur.grip?.[0] ?? 0) > 0.5 };
    }

    dispose() { this.physics.dispose(); this.views.clear(); this._history.clear(); }
}
