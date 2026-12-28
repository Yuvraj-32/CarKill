// ============================================================================
// drivers.mjs — The six rule-based personalities from sim/agents, for the 3D game.
//
//   const d = makeDriver('Berserker', rng);
//   d.drive(k) → [steer, throttle, handbrake]       10× a second
//
// k = { layout, me: viewCar(), t: Tracker, dt }. That is all a driver knows: no
// driver reads the opponent's real position. Distances of the 2D version were
// converted at 1 px = 0.17 m.
// ============================================================================
import { ARENA_SIZE, HALF, RIVER, BRIDGES } from '../../shared/layout.mjs';
import { SENSES, reach } from './senses.mjs';

const clamp = (v, lo = -1, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const forwardSpeed = (me) => me.vx * me.fx + me.vz * me.fz;
/** Angle from the car's nose to a direction, + = left. */
const angleTo = (me, dx, dz) => Math.atan2(dx * me.fz - dz * me.fx, dx * me.fx + dz * me.fz);

export const TUNE = {
    stuckSpeed: 1.2, stuckSeconds: 0.7, backSeconds: 0.9,
    survivor: { safe: 44, react: 2.5, room: 14 },
    matador: { charge: 8, react: 1.5, evade: 0.8, ram: 3.5 }
};

/** What a driver may know about its opponent, or null when it has no idea. */
export function foeOf({ me, t }) {
    if (!t.known) return null;
    const dx = t.x.p - me.x, dz = t.z.p - me.z, d = Math.hypot(dx, dz) || 1e-6;
    const closing = -(t.x.v * dx + t.z.v * dz) / d;                     // its own speed towards me
    return { x: t.x.p, z: t.z.p, vx: t.x.v, vz: t.z.v, dx, dz, d, closing, ttc: closing > 1 ? d / closing : Infinity,
             fx: t.seen.fx, fz: t.seen.fz, health: t.seen.health, visible: t.state === 'VISIBLE' };
}

/** Everything the personalities share: finding a way, not crashing, getting unstuck, looking around. */
export class Driver {
    constructor(rng = Math.random) { this.rng = rng; this.stuck = 0; this.back = 0; this.goal = null; this.goalTime = 0; this.mode = ''; }

    drive(k) {
        const { me, dt } = k, foe = foeOf(k);
        let out = foe ? this.fight(k, foe) : this.search(k);
        const v = forwardSpeed(me);
        if (this.back > 0) {                                            // backing out of a corner, nose swinging to open ground
            this.back -= dt;
            return this._mindBehind(k, [this.backSteer, -1, 0]);
        }
        this.stuck = Math.abs(out[1]) > 0.5 && Math.hypot(me.vx, me.vz) < TUNE.stuckSpeed ? this.stuck + dt : Math.max(0, this.stuck - 2 * dt);
        if (this.stuck > TUNE.stuckSeconds) {
            this.stuck = 0; this.goal = null;
            if (out[1] > 0) { this.back = TUNE.backSeconds; this.backSteer = angleTo(me, HALF - me.x, (me.z < HALF ? 70 : 230) - me.z) > 0 ? -1 : 1; }
            else out = [out[0], 1, 0];
        }
        return this._mindBehind(k, [clamp(out[0]), clamp(out[1]), out[2] && v > 8 ? 1 : 0]);
    }

    /** Whoever is driving: never roll backwards into a pit or the river. */
    _mindBehind({ me, layout }, out) {
        const v = forwardSpeed(me), pace = Math.hypot(me.vx, me.vz);
        if (v > 1 || (out[1] >= 0 && v > -1)) return out;               // not going backwards, and not about to
        const need = pace * pace / (2 * 5.5 * (layout.grip ?? 1)) + 5 + pace * 0.3;      // metres to stop, late reaction included
        const behind = reach(layout, me, -me.fx, -me.fz, 40, 1.5)[1], going = pace > 1 ? reach(layout, me, me.vx / pace, me.vz / pace, 40, 1.5)[1] : behind;
        if (Math.min(behind, going) >= need) return out;
        this.back = 0;
        return [out[0], v < -0.5 ? 1 : Math.max(0, out[1]), 0];
    }

    /** Nobody in sight: tour the arena, often over a bridge, so the 45° view sweeps new ground. */
    search(k) {
        const { me, dt } = k;
        this.mode = 'searching';
        this.goalTime -= dt;
        if (!this.goal || this.goalTime < 0 || Math.hypot(this.goal.x - me.x, this.goal.z - me.z) < 14) {
            const south = me.z < HALF ? this.rng() < 0.65 : this.rng() < 0.35;
            this.goal = { x: 35 + this.rng() * (ARENA_SIZE - 70), z: (south ? 0 : HALF + 15) + 30 + this.rng() * 90 };
            this.goalTime = 14;
        }
        return this.goTo(k, this.goal.x, this.goal.z, 0.75);
    }

    /** Drive to a point, over a bridge if it is across the river. */
    goTo(k, x, z, throttle = 1, ram = false) {
        const { me } = k, side = (v) => (v < RIVER.z1 ? -1 : v > RIVER.z2 ? 1 : 0), from = side(me.z), to = side(z) || (z < HALF ? -1 : 1);
        if (from !== to) {
            const b = BRIDGES.reduce((a, c) => (Math.abs(a.x - me.x) + Math.abs(a.x - x) <= Math.abs(c.x - me.x) + Math.abs(c.x - x) ? a : c));
            const entry = HALF + from * 27, lined = from === 0 || (Math.abs(me.x - b.x) < 3.5 && Math.abs(me.z - HALF) < 34);
            x = b.x; z = lined ? HALF + to * 24 : entry; ram = false;
            if (from && Math.abs(me.z - HALF) < 45) throttle = Math.min(throttle, forwardSpeed(me) > 15 ? 0 : 0.7);
        }
        const dx = x - me.x, dz = z - me.z, d = Math.hypot(dx, dz) || 1e-6;
        return this.head(k, dx / d, dz / d, throttle, ram ? d : Infinity);
    }

    /** Drive in a direction, bending around whatever is in the way. until: ignore solid things further than this. */
    head({ layout, me }, dx, dz, throttle, until = Infinity) {
        const v = forwardSpeed(me), look = clamp(Math.abs(v) * 1.2 + 9, 14, SENSES.rayLength);
        let best = -Infinity, bx = dx, bz = dz;
        for (const off of OFFSETS) {
            const c = Math.cos(off), s = Math.sin(off), x = dx * c + dz * s, z = dz * c - dx * s;
            const [solid, deadly] = reach(layout, me, x, z, look, 1.8), free = Math.min(solid >= Math.min(until, look) - 2 ? 1 : solid / look, deadly / look);
            const score = c + 2.2 * free + 0.25 * (x * me.fx + z * me.fz);
            if (score > best) { best = score; bx = x; bz = z; }
            if (!off && free === 1) break;                              // the straight way is open
        }
        const a = angleTo(me, bx, bz), steer = clamp(a * 2.4 - me.w * 0.22);
        const pace = Math.hypot(me.vx, me.vz), gx = pace > 3 ? me.vx / pace : me.fx, gz = pace > 3 ? me.vz / pace : me.fz;     // the way it is really going
        const [solid, deadly] = reach(layout, me, gx, gz, SENSES.rayLength, 1.5), hold = 2 * 9 * (layout.grip ?? 1);
        const safe = Math.min(solid < until - 2 ? Math.sqrt(hold * Math.max(0, solid - 3)) + 3 : Infinity, deadly < SENSES.rayLength ? Math.sqrt(hold * 0.6 * Math.max(0, deadly - 7)) : Infinity);
        const turnTo = reach(layout, me, bx, bz, SENSES.rayLength, 1.5)[1];    // turning towards water or a pit: slow down before, not after
        const h = Math.atan2(gx * bz - gz * bx, gx * bx + gz * bz) / 2, hc = Math.cos(h), hs = Math.sin(h);
        const across = Math.abs(h) > 0.2 && pace > 6 ? reach(layout, me, gx * hc - gz * hs, gz * hc + gx * hs, SENSES.rayLength, 1.5)[1] : SENSES.rayLength;    // what the bend itself sweeps over
        const limit = (far) => (far < SENSES.rayLength ? Math.sqrt(hold * 0.6 * Math.max(0, far - 5)) + 4 : Infinity), slow = Math.min(safe, limit(turnTo), limit(across));
        if (deadly < 7 && gx * bx + gz * bz < 0.95) {                   // on the edge: back away, unless the way out is ahead
            const [wall, drop] = reach(layout, me, -me.fx, -me.fz, 10, 1.5);
            if (Math.min(wall, drop) > 6 && v < 4) { this.back = 0.7; this.backSteer = -Math.sign(a) || 1; }
            if (v > 1 || this.back > 0) return [steer, -1, 0];
        }
        if (v > slow) return [steer, v > slow + 1.5 ? -1 : 0, 0];       // slow enough to stop, or to turn, before it
        if (Math.abs(a) > 0.7 && v > 15) return [steer, 0, Math.abs(a) > 1.3 && v < 27 ? 1 : 0];    // too fast for this corner
        return [steer, throttle, 0];
    }

    /** Turn the nose towards a point while standing or rolling backwards. */
    watch({ me }, x, z, throttle) {
        const a = angleTo(me, x - me.x, z - me.z), v = forwardSpeed(me);
        return [clamp(a * 2.4) * (v < -0.5 || throttle < 0 ? -1 : 1), throttle];
    }

    /** Pedal that brings the car to a stop. */
    brake(me) { const v = forwardSpeed(me); return v > 1.5 ? -1 : v < -1.5 ? 1 : 0; }
}
const OFFSETS = [0, 0.22, -0.22, 0.5, -0.5, 0.85, -0.85, 1.3, -1.3, 1.9, -1.9];

/** Charges, always. Aims where the paths cross, less so the closer it gets. */
export class Berserker extends Driver {
    fight(k, foe) {
        const { me } = k, top = Math.max(12, Math.hypot(me.vx, me.vz), me.spec.maxSpeed * 0.6);
        this.mode = 'charging';
        const a = foe.vx ** 2 + foe.vz ** 2 - top * top, b = 2 * (foe.dx * foe.vx + foe.dz * foe.vz), root = Math.sqrt(Math.max(0, b * b - 4 * a * foe.d ** 2));
        const times = Math.abs(a) < 1e-6 ? [] : [(-b + root) / (2 * a), (-b - root) / (2 * a)].filter(t => t > 0);
        const lead = Math.min(1.4, times.length ? Math.min(...times) : 1.4) * clamp(foe.d / 14, 0, 1);
        return this.goTo(k, foe.x + foe.vx * lead, foe.z + foe.vz * lead, 1, true);
    }
}

/** Keeps away and keeps watching: reverses from a threat, turns and runs when it comes fast. */
export class Survivor extends Driver {
    fight(k, foe) {
        const { me } = k, S = TUNE.survivor;
        if (this.run > 0) this.run -= k.dt;
        if (foe.d >= S.safe && foe.ttc >= S.react && !(this.run > 0)) { this.mode = 'watching'; return this.watch(k, foe.x, foe.z, this.brake(me)); }
        if (foe.ttc < S.react || foe.d < 16) this.run = 1.5;            // reversing is too slow to escape this
        if (!(this.run > 0)) {
            const [solid, deadly] = reach(k.layout, me, -me.fx, -me.fz, S.room, 1.8);
            if (Math.min(solid, deadly) >= S.room) { this.mode = 'backing off'; return this.watch(k, foe.x, foe.z, -1); }
        }
        this.mode = 'running';
        let best = -Infinity, bx = 0, bz = 0;
        for (let i = 0; i < 12; i++) {                                  // the most open way that leads away from the opponent
            const x = Math.sin(i * Math.PI / 6), z = Math.cos(i * Math.PI / 6), [solid, deadly] = reach(k.layout, me, x, z, 45, 1.8);
            const away = -(x * foe.dx + z * foe.dz) / foe.d, score = Math.min(solid, deadly) / 45 + away * 0.9 + (x * me.fx + z * me.fz) * 0.5;
            if (score > best) { best = score; bx = x; bz = z; }
        }
        return this.head(k, bx, bz, 1);
    }
}

/** Stops and waits for a charge, jumps aside at the last moment, then goes for the side or tail. */
export class Matador extends Driver {
    constructor(rng) { super(rng); this.step = 'WAITING'; this.time = 0; this.side = 1; }
    search(k) { this.step = 'WAITING'; return super.search(k); }

    fight(k, foe) {
        const { me, dt } = k, M = TUNE.matador, v = forwardSpeed(me);
        this.time -= dt;
        if (this.step === 'WAITING' && foe.visible && foe.closing > M.charge && foe.ttc < M.react) {
            const across = foe.vx * -foe.dz + foe.vz * foe.dx;          // to the side its path already misses me on
            this.side = Math.abs(across) < foe.d * 0.6 ? (this.rng() < 0.5 ? 1 : -1) : across > 0 ? 1 : -1;
            const free = [1, -1].map(s => { const [a, b] = reach(k.layout, me, me.fx * 0.5 + me.fz * s * 0.87, me.fz * 0.5 - me.fx * s * 0.87, 20, 1.8); return Math.min(a, b); });
            if (free[this.side === 1 ? 0 : 1] < 8) this.side = free[0] > free[1] ? 1 : -1;
            this.step = 'EVADING'; this.time = M.evade;
        }
        if (this.step === 'EVADING') {
            this.mode = 'dodging';
            if (this.time > 0) return [this.side, 1, 0];
            this.step = 'RAMMING'; this.time = M.ram;
        }
        if (this.step === 'RAMMING') {
            this.mode = 'striking back';
            if (this.time > 0 && foe.d < 70) {
                const lead = Math.min(1, foe.d / 25), back = Math.min(4, foe.d * 0.25);      // its tail, not its nose
                return this.goTo(k, foe.x + foe.vx * lead - foe.fx * back, foe.z + foe.vz * lead - foe.fz * back, 1, true);
            }
            this.step = 'WAITING';
        }
        this.mode = 'waiting';
        return this.watch(k, foe.x, foe.z, Math.abs(v) > 1.5 ? this.brake(me) : Math.abs(angleTo(me, foe.dx, foe.dz)) > 0.25 ? 0.35 : 0);
    }
}

/** Survivor while the opponent is at least as healthy, Berserker as soon as it is weaker. */
export class Vulture extends Driver {
    constructor(rng) { super(rng); this.safe = new Survivor(rng); this.wild = new Berserker(rng); }
    fight(k, foe) {
        const now = foe.health >= k.me.health ? this.safe : this.wild, out = now.fight(k, foe);
        this.mode = now.mode;
        return out;
    }
}

/** Ignores everybody; a new random idea every 1.5 s. */
export class Random extends Driver {
    fight(k) { return this.search(k); }
    search({ layout, me, dt }) {
        this.mode = 'whatever';
        this.goalTime -= dt;
        if (this.goalTime <= 0) { this.goalTime = 1.5; this.idea = [this.rng() * 2 - 1, this.rng() * 2 - 0.7]; }
        const [solid, deadly] = reach(layout, me, me.fx, me.fz, 40, 1.8), v = forwardSpeed(me);
        if (Math.min(solid, deadly) < Math.max(8, v * 1.3)) return this.head({ layout, me }, HALF - me.x > 0 ? 0.7 : -0.7, (me.z < HALF ? 70 : 230) - me.z > 0 ? 0.7 : -0.7, 0.6);
        return [this.idea[0], this.idea[1], 0];
    }
}

/** Plays one of the four real personalities, a new one every 3 to 8 s. */
export class Joker extends Driver {
    constructor(rng) { super(rng); this.left = 0; }
    fight(k, foe) { const out = this.now(k).fight(k, foe); this.mode = this.who.mode; return out; }
    search(k) { return this.now(k).search(k); }
    now(k) {
        this.left -= k.dt;
        if (this.left <= 0) { this.left = 3 + this.rng() * 5; this.who = makeRule(STYLES[Math.floor(this.rng() * 4)], this.rng); }
        return this.who;
    }
}

export const DRIVERS = { Berserker, Survivor, Matador, Vulture, Random, Joker };
export const STYLES = ['Berserker', 'Survivor', 'Matador', 'Vulture'];          // the four an adaptive bot can play
export const makeRule = (name, rng) => Object.assign(new DRIVERS[name](rng), { style: name });
