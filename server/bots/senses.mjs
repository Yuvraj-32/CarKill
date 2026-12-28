// ============================================================================
// senses.mjs — What a bot knows. The only thing its brain ever gets to see.
//
//   Tracker      sees, remembers or loses one opponent (deck: vision states)
//   buildInputs  packs that and the bot's surroundings into 54 numbers, −1 … 1
//
// Used unchanged by the 2D training arena and the live game. A bot never gets
// the opponent's real position unless it can see it.
// ============================================================================
import { ARENA_SIZE, ARENA_MARGIN, HALF, RIVER, BRIDGES, RAMPS } from '../../shared/layout.mjs';
import { VEHICLES, vehicleSpec } from '../../shared/vehicles.mjs';

export const SENSES = {
    everySeconds: 0.1,              // a bot looks and decides 10× a second
    halfCone: Math.PI / 8,          // 45° view cone
    memorySeconds: 3,               // follows a lost opponent in its mind this long
    hitSeconds: 2.5,                // remembers where a blow came from this long
    duelSeconds: 120,
    rays: 8, rayLength: 60,         // metres; every 45°, starting straight ahead, going left
    topSpeed: 56                    // the fastest vehicle, to scale speeds
};
export const STATES = ['VISIBLE', 'MEMORY', 'HIT', 'SEARCH'];
export const HIT_SIDES = ['NONE', 'FRONT', 'REAR', 'LEFT', 'RIGHT'];

/** Name of every input, in order: 33 from the deck, then 21 for the 3D game. */
export const INPUT_NAMES = [
    'my x', 'my z', 'my heading sin', 'my heading cos', 'my speed', 'my health',
    'foe distance', 'foe bearing sin (+ left)', 'foe bearing cos (+ ahead)', 'foe closing speed', 'foe heading sin', 'foe heading cos', 'foe health',
    ...STATES.map(s => 'state ' + s), 'state time left',
    ...Array.from({ length: 8 }, (_, i) => `free way ${i * 45}°`), 'clock',
    ...HIT_SIDES.map(s => 'hit ' + s), 'hit time left',
    'my top speed', 'my launch', 'my tyres', 'my ram', 'my length', 'my max health',
    'foe top speed', 'foe launch', 'foe ram', 'foe max health',
    'my sideways speed', 'my spin', 'road grip',
    ...Array.from({ length: 8 }, (_, i) => `safe way ${i * 45}°`)
];
export const INPUT_COUNT = INPUT_NAMES.length;

const clamp = (v, lo = -1, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const ram = (s) => Math.sqrt(s.mass) * (s.ram ?? 1), MAX_RAM = Math.max(...Object.values(VEHICLES).map(ram));

/** A car as the senses want it, from ArenaPhysics or Arena2D. health: 0 … 1. */
export function viewCar(sim, id, type, health) {
    const { p, q, v, w } = sim.getState(id);
    const fx = 2 * (q[0] * q[2] + q[3] * q[1]), fz = 1 - 2 * (q[0] * q[0] + q[1] * q[1]), n = Math.hypot(fx, fz) || 1;
    return { x: p[0], y: p[1], z: p[2], fx: fx / n, fz: fz / n, vx: v[0], vz: v[2], w: w[1], type, spec: vehicleSpec(type), health };
}

// ---- Seeing ----------------------------------------------------------------

/** Does a boulder or ramp stand between two points? (Trees and lamps are too thin to hide a car.) */
function hidden(layout, x1, z1, x2, z2) {
    const dx = x2 - x1, dz = z2 - z1, d2 = dx * dx + dz * dz || 1e-9;
    for (const b of layout.boulders) {
        const t = clamp(((b.x - x1) * dx + (b.z - z1) * dz) / d2, 0, 1), ex = x1 + dx * t - b.x, ez = z1 + dz * t - b.z;
        if (ex * ex + ez * ez < (b.radius * 0.9) ** 2) return true;
    }
    if (Math.min(z1, z2) < 175 && Math.max(z1, z2) > 125) for (const r of RAMPS) {      // the part taller than a car
        const back = Math.cos(r.rotY) > 0 ? 1 : -1, z0 = r.z - back * r.d * 0.05, z9 = r.z + back * r.d / 2;
        if (rayBox(x1, z1, dx, dz, r.x - r.w / 2, r.x + r.w / 2, Math.min(z0, z9), Math.max(z0, z9)) < 1) return true;
    }
    return false;
}

/** Where along (dx, dz) a ray enters a box: 0 … 1, or Infinity. Inside the box → 0. */
function rayBox(x, z, dx, dz, x1, x2, z1, z2) {
    const ix = 1 / (dx || 1e-9), iz = 1 / (dz || 1e-9), a = (x1 - x) * ix, b = (x2 - x) * ix, c = (z1 - z) * iz, d = (z2 - z) * iz;
    const enter = Math.max(Math.min(a, b), Math.min(c, d)), exit = Math.min(Math.max(a, b), Math.max(c, d));
    return exit < 0 || enter > exit ? Infinity : Math.max(0, enter);
}

export function canSee(layout, me, foe) {
    const dx = foe.x - me.x, dz = foe.z - me.z, d = Math.hypot(dx, dz);
    return d < 1e-3 || ((dx * me.fx + dz * me.fz) / d >= Math.cos(SENSES.halfCone) && !hidden(layout, me.x, me.z, foe.x, foe.z));
}

// ---- Remembering -----------------------------------------------------------

/** Kalman filter for one axis: position and speed, assuming the speed stays about the same. */
class Axis {
    start(p) { this.p = p; this.v = 0; this.a = 0.1; this.b = 0; this.c = 400; }
    predict(dt) {
        const q = 15 * 15;                                  // cars can change speed by about 15 m/s²
        this.p += this.v * dt;
        this.a += dt * (2 * this.b + dt * this.c) + q * dt ** 4 / 4; this.b += dt * this.c + q * dt ** 3 / 2; this.c += q * dt * dt;
    }
    measure(z) {
        const s = this.a + 0.04, k = this.a / s, l = this.b / s, e = z - this.p;    // seen to within 0.2 m
        this.p += k * e; this.v += l * e;
        this.c -= l * this.b; this.b *= 1 - k; this.a *= 1 - k;
    }
}

/** One bot's knowledge of one opponent. */
export class Tracker {
    constructor() { this.x = new Axis(); this.z = new Axis(); this.reset(); }

    /** Forget everything (new round, or the opponent was wrecked). */
    reset() { this.state = 'SEARCH'; this.memory = 0; this.hitTime = 0; this.hitSide = 'NONE'; this.known = false; this.seen = null; }

    /** Call every SENSES.everySeconds. foe: viewCar(), or null when it is wrecked or gone. */
    look(layout, me, foe, dt = SENSES.everySeconds) {
        this.hitTime = Math.max(0, this.hitTime - dt);
        if (!this.hitTime) this.hitSide = 'NONE';
        if (!foe) { this.state = 'SEARCH'; this.known = false; this.memory = 0; return; }

        if (canSee(layout, me, foe)) {
            if (!this.known || this.state === 'HIT') { this.x.start(foe.x); this.z.start(foe.z); this.x.v = foe.vx; this.z.v = foe.vz; }
            else { this.x.predict(dt); this.z.predict(dt); this.x.measure(foe.x); this.z.measure(foe.z); }
            this.state = 'VISIBLE'; this.known = true; this.memory = SENSES.memorySeconds; this.hitTime = 0; this.hitSide = 'NONE';
            this.seen = { fx: foe.fx, fz: foe.fz, health: foe.health, spec: foe.spec };
            return;
        }
        if (this.known) {
            this.x.predict(dt); this.z.predict(dt);
            for (const a of [this.x, this.z]) if (a.p < ARENA_MARGIN || a.p > ARENA_SIZE - ARENA_MARGIN) { a.p = clamp(a.p, ARENA_MARGIN, ARENA_SIZE - ARENA_MARGIN); a.v = 0; }
            this.memory = Math.max(0, this.memory - dt);
        }
        if (this.hitTime) this.state = 'HIT';
        else if (this.known && this.memory > 1e-9) this.state = 'MEMORY';
        else { this.state = 'SEARCH'; this.known = false; }
    }

    /** This opponent just hurt us: we feel where from, even without seeing it. */
    hitFrom(me, foe) {
        this.x.start(foe.x); this.z.start(foe.z); this.known = true;
        this.hitTime = SENSES.hitSeconds; this.memory = Math.max(this.memory, SENSES.hitSeconds);
        const dx = foe.x - me.x, dz = foe.z - me.z, ahead = dx * me.fx + dz * me.fz, left = dx * me.fz - dz * me.fx;
        this.hitSide = Math.abs(ahead) >= Math.abs(left) ? (ahead > 0 ? 'FRONT' : 'REAR') : left > 0 ? 'LEFT' : 'RIGHT';
        this.state = 'HIT';
        this.seen ??= { fx: 0, fz: 0, health: foe.health, spec: foe.spec };
    }

    get timeLeft() { return this.state === 'HIT' ? this.hitTime / SENSES.hitSeconds : this.state === 'SEARCH' ? 0 : this.memory / SENSES.memorySeconds; }
}

// ---- Feeling the surroundings ----------------------------------------------

/**
 * Free metres in one direction (dx, dz: length 1), for something as wide as the car: [until something solid, until something deadly].
 * solid: walls, boulders, trees, rails, ramp sides.  deadly: pits and the river.  spare: extra room to leave, in metres.
 */
export function reach(layout, me, dx, dz, far = SENSES.rayLength, spare = 0) {
    const half = me.spec.bodyW / 2 + 0.2, lo = ARENA_MARGIN + half, hi = ARENA_SIZE - ARENA_MARGIN - half;
    const round = (x, z, r) => {                                        // distance along the ray to a circle
        const ox = x - me.x, oz = z - me.z, along = ox * dx + oz * dz, off = Math.abs(ox * dz - oz * dx);
        return along < 0 || off > r ? far : Math.max(0, along - Math.sqrt(r * r - off * off));
    };
    let d = far, k = far;
    if (dx > 1e-9) d = Math.min(d, (hi - me.x) / dx); else if (dx < -1e-9) d = Math.min(d, (lo - me.x) / dx);
    if (dz > 1e-9) d = Math.min(d, (hi - me.z) / dz); else if (dz < -1e-9) d = Math.min(d, (lo - me.z) / dz);
    for (const b of layout.boulders) d = Math.min(d, round(b.x, b.z, b.radius + half + spare * 0.4));
    for (const t of layout.trees) d = Math.min(d, round(t.x, t.z, t.trunkRadius + half + spare * 0.4));
    for (const p of layout.pits) k = Math.min(k, round(p.x, p.z, p.radius + spare));
    if (Math.abs(me.z - HALF) < far + 20) {
        for (const b of BRIDGES) for (const side of [-1, 1]) {
            const x = b.x + side * (b.w / 2 - 0.2);
            d = Math.min(d, far * rayBox(me.x, me.z, dx * far, dz * far, x - half, x + half, HALF - b.len / 2, HALF + b.len / 2));
        }
        for (const r of RAMPS) {                                        // a wall, unless driving up it
            const up = Math.cos(r.rotY) > 0 ? 1 : -1, t = far * rayBox(me.x, me.z, dx * far, dz * far, r.x - r.w / 2, r.x + r.w / 2, r.z - r.d / 2, r.z + r.d / 2);
            if (t > 0 && t < d && ((me.z + dz * t - r.z) * up > -r.d / 2 + 2.5)) d = t;
        }
        k = Math.min(k, water(me.x, me.z, dx, dz, far));
    }
    return [Math.max(0, d), Math.max(0, k)];
}

/** reach() in 8 directions around the car. */
export function feelers(layout, me, solid = new Float32Array(8), deadly = new Float32Array(8)) {
    for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4, c = Math.cos(a), s = Math.sin(a);
        [solid[i], deadly[i]] = reach(layout, me, me.fx * c + me.fz * s, me.fz * c - me.fx * s);        // turning left
    }
    return { solid, deadly };
}

/** Distance along a ray to open water; bridges are safe. */
function water(x, z, dx, dz, far) {
    if (z <= RIVER.z1 ? dz <= 1e-9 : z >= RIVER.z2 ? dz >= -1e-9 : false) return far;
    let t = z <= RIVER.z1 ? (RIVER.z1 - z) / dz : z >= RIVER.z2 ? (RIVER.z2 - z) / dz : 0;
    if (t >= far) return far;
    const px = x + dx * t, b = BRIDGES.find(o => Math.abs(px - o.x) < o.w / 2);
    if (!b) return t;                                                   // straight into the water
    const side = dx > 1e-9 ? (b.x + b.w / 2 - px) / dx : dx < -1e-9 ? (b.x - b.w / 2 - px) / dx : far;     // off the side of the bridge
    const over = dz > 1e-9 ? (RIVER.z2 - z) / dz : dz < -1e-9 ? (RIVER.z1 - z) / dz : far;
    return t + side < over ? Math.min(far, t + side) : far;
}

// ---- The 54 numbers --------------------------------------------------------

/**
 * @param layout from buildLayout()   @param me viewCar() of the bot   @param t its Tracker of the opponent
 * @param clock seconds left (a duel is 120 s; more counts as 120)
 */
export function buildInputs(layout, me, t, clock, out = new Float32Array(INPUT_COUNT)) {
    const S = SENSES, s = me.spec, forward = me.vx * me.fx + me.vz * me.fz, left = me.vx * me.fz - me.vz * me.fx;
    let i = 0; const put = (v) => { out[i++] = clamp(v); };
    put(me.x / HALF - 1); put(me.z / HALF - 1); put(me.fx); put(me.fz); put(forward / S.topSpeed); put(me.health);

    if (t.known) {
        const dx = t.x.p - me.x, dz = t.z.p - me.z, d = Math.hypot(dx, dz) || 1e-6, ux = dx / d, uz = dz / d;
        put(d / (d + 30));                                              // fine steps nearby, coarse far away
        put(ux * me.fz - uz * me.fx); put(ux * me.fx + uz * me.fz);
        put(-(t.x.v * ux + t.z.v * uz) / S.topSpeed);                   // + = coming at me
        put(t.seen.fx * me.fz - t.seen.fz * me.fx); put(t.seen.fx * me.fx + t.seen.fz * me.fz);
        put(t.seen.health);
    } else { put(1); for (let k = 0; k < 5; k++) put(0); put(t.seen?.health ?? 1); }

    for (const name of STATES) put(t.state === name ? 1 : 0);
    put(t.timeLeft);
    const { solid, deadly } = feelers(layout, me, SOLID, DEADLY);
    for (let k = 0; k < 8; k++) put(solid[k] / S.rayLength);
    put(clock / S.duelSeconds);
    for (const side of HIT_SIDES) put(t.hitSide === side ? 1 : 0);
    put(t.hitTime / S.hitSeconds);

    put(s.maxSpeed / S.topSpeed); put(s.accel / 20); put(s.grip / 1.75); put(ram(s) / MAX_RAM); put(s.bodyL / 7); put(s.maxHealth / 320);
    const f = t.seen?.spec;
    put(f ? f.maxSpeed / S.topSpeed : 0); put(f ? f.accel / 20 : 0); put(f ? ram(f) / MAX_RAM : 0); put(f ? f.maxHealth / 320 : 0);
    put(left / 20); put(me.w / 4); put(layout.grip ?? 1);
    for (let k = 0; k < 8; k++) put(deadly[k] / S.rayLength);
    return out;
}
const SOLID = new Float32Array(8), DEADLY = new Float32Array(8);
