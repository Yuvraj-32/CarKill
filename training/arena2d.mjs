// ============================================================================
// arena2d.mjs — A fast flat twin of the 3D game, for training bots.
//
// Same metres, maps, vehicles, controls and crash rules as shared/physics.mjs,
// and the same functions (addCar, setInput, step, getState …), so anything that
// drives here can drive there. Cars are seen from above and never roll or tip;
// each one still has a height, so ramps, jumps, bridges and the river work.
// How closely it follows the 3D game is measured by training/compare.mjs.
// ============================================================================
import { ARENA_SIZE, ARENA_MARGIN, HALF, RIVER, BRIDGES, RAMPS } from '../shared/layout.mjs';
import { vehicleSpec } from '../shared/vehicles.mjs';
import { DT, GRAVITY, DRIFT, CORNER, KNOCK, STEER_RATE, STUCK_SECONDS, tyreGrip, knockLoose } from '../shared/physics.mjs';
import { describeCrash } from '../shared/crash.mjs';
import { FIT } from './fit2d.mjs';

const NEUTRAL = Object.freeze({ throttle: 0, steer: 0, hand: 0 });
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const LOW = ARENA_MARGIN, HIGH = ARENA_SIZE - ARENA_MARGIN;
const SCENERY_BOUNCE = 0.09, CAR_BOUNCE = 0.18, CAR_FRICTION = 0.25;

/** Bridge rails, as boxes on the ground. */
const RAILS = BRIDGES.flatMap(b => [-1, 1].map(side => {
    const x = b.x + side * (b.w / 2 - 0.2);
    return { x1: x - 0.2, x2: x + 0.2, z1: HALF - b.len / 2, z2: HALF + b.len / 2 };
}));
/** Ramps climb along z: `up` = +1 or −1. */
const SLOPES = RAMPS.map(r => ({ x1: r.x - r.w / 2, x2: r.x + r.w / 2, z1: r.z - r.d / 2, z2: r.z + r.d / 2, up: Math.cos(r.rotY) > 0 ? 1 : -1, slope: r.height / r.d, height: r.height }));

const slopeAt = (x, z) => { for (const r of SLOPES) if (x > r.x1 && x < r.x2 && z > r.z1 && z < r.z2) return r; return null; };
const heightOn = (r, z) => (r.up > 0 ? z - r.z1 : r.z2 - z) * r.slope;

/** Height of the ground (or ramp, bridge, river bed) under a point. */
export function groundAt(x, z) {
    const r = slopeAt(x, z);
    if (r) return heightOn(r, z);
    if (z <= RIVER.z1 || z >= RIVER.z2) return 0;
    for (const b of BRIDGES) if (Math.abs(x - b.x) < b.w / 2) return 0;
    return RIVER.bedY;
}

export class Arena2D {
    constructor(layout) {
        this.layout = layout;
        this.grip = layout.grip ?? 1;
        this.cars = new Map();
        this.posts = [...layout.boulders.map(b => ({ x: b.x, z: b.z, r: b.radius * 0.97 })), ...layout.trees.map(t => ({ x: t.x, z: t.z, r: t.trunkRadius * 1.1 }))];
        this._touching = new Set();         // pairs of cars in contact
    }

    // ---- Cars --------------------------------------------------------------

    addCar(id, type, x, z, yaw = 0) {
        const s = vehicleSpec(type), fit = this.fit?.[type] ?? FIT[type] ?? { front: 1, rear: 1, inertia: 1 }, car = {
            fit,
            id, type, spec: s, enabled: true, input: NEUTRAL,
            front: s.bodyL / 2 + (s.nose ?? 0.55), back: s.bodyL / 2, half: s.bodyW / 2, reach: Math.hypot(s.bodyL / 2 + 1, s.bodyW / 2),
            grip: tyreGrip(s), axle: s.bodyL * 0.35, wheelBase: s.bodyL * 0.7, inertia: s.mass / 12 * (s.bodyL ** 2 + s.bodyW ** 2) * 1.15 * fit.inertia,
            x: 0, z: 0, y: 0, yaw: 0, vx: 0, vz: 0, vy: 0, w: 0
        };
        this.cars.set(id, car);
        this.placeCar(id, x, z, yaw);
        return car;
    }

    removeCar(id) { this.cars.delete(id); }

    placeCar(id, x, z, yaw = 0) {
        const c = this.cars.get(id);
        if (!c) return;
        Object.assign(c, { x, z, y: Math.max(0, groundAt(x, z)), yaw, vx: 0, vz: 0, vy: 0, w: 0, fx: Math.sin(yaw), fz: Math.cos(yaw), pvx: 0, pvz: 0,
                           steer: 0, slide: 0, knock: 0, stuck: 0, hops: 0, ax: 0, anchorX: x, anchorZ: z, sceneryTicks: 9, grounded: true, input: NEUTRAL });
    }

    setEnabled(id, on) { const c = this.cars.get(id); if (c) { c.enabled = on; c.input = NEUTRAL; } }
    setInput(id, input) { const c = this.cars.get(id); if (c) c.input = input; }

    // ---- One tick ----------------------------------------------------------

    _drive(c) {
        const s = c.spec, { throttle, hand } = c.input, m = s.mass, fx = c.fx, fz = c.fz;
        const forward = c.vx * fx + c.vz * fz, abs = Math.abs(forward);

        // Engine, brakes, handbrake and steering: the same rules as the 3D game.
        const knee = s.maxSpeed * 0.4;
        let force = 0, brake = 0;
        if (throttle > 0) {
            if (forward < -1) brake = s.brake * throttle;
            else force = m * s.accel * Math.min(1, knee / Math.max(abs, 0.1)) * throttle;
        } else if (throttle < 0) {
            if (forward > 1) brake = s.brake * -throttle;
            else if (forward > -s.maxSpeed * 0.3) force = m * s.accel * 0.55 * throttle;
        } else brake = abs < 0.6 ? 3 : 1.4;
        c.slide = clamp(c.slide + (hand ? DT / DRIFT.letGo : -DT / DRIFT.catchUp), 0, 1);
        c.knock = Math.max(0, c.knock - DT / KNOCK.seconds);
        const grip = c.grip * this.grip, front = 1 - c.knock * (1 - KNOCK.front);
        const rear = (1 - c.slide * (1 - DRIFT.rearGrip * (s.tail ?? 1))) * (1 - c.knock * (1 - KNOCK.rear));
        const lock = Math.min(0.58, (1 + c.slide * (DRIFT.lock - 1)) * Math.atan(c.wheelBase * grip * GRAVITY * CORNER.use / Math.max(abs * abs, 1)));
        c.steer += clamp(c.input.steer * lock - c.steer, -STEER_RATE * DT * 0.6, STEER_RATE * DT * 0.6);

        if (c.grounded) {
            // Each axle pushes sideways to stop its slip and forwards with engine or brake,
            // together never more than its grip. Speeding up loads the rear, braking the front.
            const shift = clamp(m * c.ax * s.comY / c.wheelBase, -m * GRAVITY * 0.45, m * GRAVITY * 0.45), before = forward;
            let jx = 0, jz = 0, spin = 0;
            for (let i = 0; i < 2; i++) {
                const a = i ? -c.axle : c.axle, d = i ? 0 : c.steer, cs = Math.cos(d), sn = Math.sin(d);
                const wfx = fx * cs + fz * sn, wfz = fz * cs - fx * sn;            // the way the wheels point
                const wsx = wfz, wsz = -wfx;                                       // and their left
                const px = c.vx + c.w * a * fz, pz = c.vz - c.w * a * fx;          // speed of the ground under them
                const mSide = 1 / (1 / m + (a * cs) ** 2 / c.inertia), mFwd = 1 / (1 / m + (a * sn) ** 2 / c.inertia);
                let side = -0.4 * mSide * (px * wsx + pz * wsz), along = force / 2 * DT;
                if (!force && brake) {
                    const most = m * (brake * (i ? 0.2 : 0.3) + (i && hand ? DRIFT.brake / 2 : 0)) * DT * 2;
                    along = clamp(-(px * wfx + pz * wfz) * mFwd / 2, -most, most);
                }                                                                  // (engine on: the 3D wheels ignore the brake too)
                const most = (m * GRAVITY / 2 + (i ? shift : -shift)) * DT * grip * (i ? 1.06 * rear * c.fit.rear : 0.97 * front * c.fit.front), size = Math.hypot(along * 0.5, side);
                if (size > most) { side *= most / size; along *= most / size; }
                const ix = wsx * side + wfx * along, iz = wsz * side + wfz * along;
                jx += ix; jz += iz; spin += a * (fz * ix - fx * iz);
            }
            c.vx += jx / m; c.vz += jz / m; c.w += spin / c.inertia;
            c.ax += ((c.vx * fx + c.vz * fz - before) / DT - c.ax) * 0.15;
        }

        const total = Math.hypot(c.vx, c.vz, c.vy);                                // air drag
        if (total > 1) { const k = 1 - s.accel * knee / s.maxSpeed ** 3 * total * DT; c.vx *= k; c.vz *= k; }

        // Wedged → a small hop, backwards first, then forwards.
        if (Math.hypot(c.x - c.anchorX, c.z - c.anchorZ) > 0.6) { c.anchorX = c.x; c.anchorZ = c.z; c.stuck = 0; }
        else if (Math.abs(throttle) > 0.5 && !hand) c.stuck += DT;
        if (c.stuck > STUCK_SECONDS) {
            const k = c.hops++ % 2 ? 4 : -4;
            c.stuck = 0; c.vx = fx * k; c.vz = fz * k; c.vy = 5; c.w = 0; c.grounded = false;
        }
    }

    _move(c) {
        c.vx *= 1 - 0.02 * DT; c.vz *= 1 - 0.02 * DT; c.w *= 1 - 0.7 * DT;
        const on = c.grounded ? slopeAt(c.x, c.z) : null;
        if (on) c.vz -= on.up * GRAVITY * on.slope / (1 + on.slope ** 2) * DT;     // rolling back down
        c.x += c.vx * DT; c.z += c.vz * DT; c.yaw += c.w * DT;
        c.fx = Math.sin(c.yaw); c.fz = Math.cos(c.yaw);

        const g = groundAt(c.x, c.z);
        c.vy -= GRAVITY * DT;
        c.y += c.vy * DT;
        c.grounded = c.y <= g + 0.12;
        if (c.y <= g) {
            c.y = g;
            const r = slopeAt(c.x, c.z);
            c.vy = r ? c.vz * r.up * r.slope : 0;
        }
    }

    /** Bounce a car off something that does not move. nx, nz points out of the obstacle. */
    _bump(c, px, pz, nx, nz, depth, friction) {
        c.x += nx * depth; c.z += nz * depth;
        const rx = px - c.x, rz = pz - c.z, vx = c.vx + c.w * rz, vz = c.vz - c.w * rx, vn = vx * nx + vz * nz;
        c.scenery = true;
        if (vn >= 0) return;
        const m = c.spec.mass, armN = rz * nx - rx * nz, j = -(1 + SCENERY_BOUNCE) * vn / (1 / m + armN * armN / c.inertia);
        const tx = nz, tz = -nx, armT = rz * tx - rx * tz, jt = clamp(-(vx * tx + vz * tz) / (1 / m + armT * armT / c.inertia), -friction * j, friction * j);
        const ix = nx * j + tx * jt, iz = nz * j + tz * jt;
        c.vx += ix / m; c.vz += iz / m; c.w += (rz * ix - rx * iz) / c.inertia;
    }

    _hitScenery(c) {
        c.scenery = false;
        const sx = c.fz, sz = -c.fx, reach = c.reach;
        // Walls: each corner that is outside.
        if (c.x < LOW + reach || c.x > HIGH - reach || c.z < LOW + reach || c.z > HIGH - reach)
            for (let i = 0; i < 4; i++) {
                const f = i < 2 ? c.front : -c.back, l = i % 2 ? c.half : -c.half, px = c.x + c.fx * f + sx * l, pz = c.z + c.fz * f + sz * l;
                if (px < LOW) this._bump(c, px, pz, 1, 0, LOW - px, 0.15); else if (px > HIGH) this._bump(c, px, pz, -1, 0, px - HIGH, 0.15);
                if (pz < LOW) this._bump(c, px, pz, 0, 1, LOW - pz, 0.15); else if (pz > HIGH) this._bump(c, px, pz, 0, -1, pz - HIGH, 0.15);
            }
        // Boulders and trees: round posts.
        if (c.y < 2) for (const p of this.posts) {
            const dx = p.x - c.x, dz = p.z - c.z, far = reach + p.r;
            if (dx * dx + dz * dz > far * far) continue;
            const f = dx * c.fx + dz * c.fz, l = dx * sx + dz * sz, qf = clamp(f, -c.back, c.front), ql = clamp(l, -c.half, c.half);
            let nf = qf - f, nl = ql - l, d = Math.hypot(nf, nl);
            if (d > p.r) continue;
            if (d < 1e-6) { nf = f > 0 ? -1 : 1; nl = 0; d = 1; }
            nf /= d; nl /= d;
            this._bump(c, c.x + c.fx * qf + sx * ql, c.z + c.fz * qf + sz * ql, c.fx * nf + sx * nl, c.fz * nf + sz * nl, p.r - d, 0.275);
        }
        if (c.z < 112 || c.z > 188) return;                     // rails and ramps are all near the river
        if (c.y < 0.75) for (const r of RAILS) this._boxBump(c, r.x1, r.x2, r.z1, r.z2, 0.175);
        for (const r of SLOPES) {                               // a ramp is a wall where it stands higher than the bumper
            const step = c.y + 0.5 + r.slope * Math.abs(c.fz) * c.front;
            if (step >= r.height || (c.x > r.x1 && c.x < r.x2 && c.z > r.z1 && c.z < r.z2)) continue;
            const from = step / r.slope;
            this._boxBump(c, r.x1, r.x2, r.up > 0 ? r.z1 + from : r.z1, r.up > 0 ? r.z2 : r.z2 - from, 0.425);
        }
    }

    _boxBump(c, x1, x2, z1, z2, friction) {
        if (c.x + c.reach < x1 || c.x - c.reach > x2 || c.z + c.reach < z1 || c.z - c.reach > z2) return;
        const hit = overlap(c, { x: (x1 + x2) / 2, z: (z1 + z2) / 2, fx: 0, fz: 1, front: (z2 - z1) / 2, back: (z2 - z1) / 2, half: (x2 - x1) / 2 });
        if (hit) this._bump(c, hit.px, hit.pz, -hit.nx, -hit.nz, hit.depth, friction);
    }

    /** Two cars overlapping: push them apart and swap momentum. Returns the contact, or null. */
    _collide(a, b) {
        const reach = a.reach + b.reach;
        if (Math.abs(a.y - b.y) > 1.2 || (a.x - b.x) ** 2 + (a.z - b.z) ** 2 > reach * reach) return null;
        const hit = overlap(a, b);
        if (!hit) return null;
        const { nx, nz, px, pz, depth } = hit, ma = 1 / a.spec.mass, mb = 1 / b.spec.mass, share = ma / (ma + mb);
        a.x -= nx * depth * share; a.z -= nz * depth * share; b.x += nx * depth * (1 - share); b.z += nz * depth * (1 - share);
        const ax = px - a.x, az = pz - a.z, bx = px - b.x, bz = pz - b.z;
        const vx = b.vx + b.w * bz - a.vx - a.w * az, vz = b.vz - b.w * bx - a.vz + a.w * ax, vn = vx * nx + vz * nz;
        if (vn < 0) {
            const mass = (ux, uz) => 1 / (ma + mb + (az * ux - ax * uz) ** 2 / a.inertia + (bz * ux - bx * uz) ** 2 / b.inertia);
            const j = -(1 + CAR_BOUNCE) * vn * mass(nx, nz), tx = nz, tz = -nx, jt = clamp(-(vx * tx + vz * tz) * mass(tx, tz), -CAR_FRICTION * j, CAR_FRICTION * j);
            const ix = nx * j + tx * jt, iz = nz * j + tz * jt;
            a.vx -= ix * ma; a.vz -= iz * ma; a.w -= (az * ix - ax * iz) / a.inertia;
            b.vx += ix * mb; b.vz += iz * mb; b.w += (bz * ix - bx * iz) / b.inertia;
        }
        return hit;
    }

    /** Advance 1/60 s. Same answer as ArenaPhysics.step(). */
    step() {
        const impacts = [], hazards = [], list = [];
        for (const c of this.cars.values()) if (c.enabled) { list.push(c); this._drive(c); c.pvx = c.vx; c.pvz = c.vz; this._move(c); }

        for (const c of list) {
            const vx = c.vx, vz = c.vz;
            this._hitScenery(c);
            if (!c.scenery) c.sceneryTicks++;
            else { if (c.sceneryTicks > 2) { const d = Math.hypot(c.vx - vx, c.vz - vz); impacts.push({ a: c.id, b: null, speedA: d, speedB: 0, closing: d }); } c.sceneryTicks = 0; }
        }
        for (let i = 0; i < list.length; i++) for (let k = i + 1; k < list.length; k++) {
            const a = list[i], b = list[k], hit = this._collide(a, b), key = `${a.id}|${b.id}`;
            if (!hit) { if (this._touching.size && !near(a, b)) this._touching.delete(key); continue; }
            if (this._touching.has(key)) continue;
            this._touching.add(key);
            const at = { x: hit.px, y: Math.max(a.y, b.y) + 0.7, z: hit.pz }, o = (c) => ({ x: c.x, z: c.z, fx: c.fx, fz: c.fz, vx: c.pvx, vz: c.pvz, bodyL: c.spec.bodyL });
            const crash = describeCrash(o(a), o(b), hit.nx, hit.nz, at);
            knockLoose(a, b, crash);
            impacts.push({ a: a.id, b: b.id, ...crash, at });
        }
        for (const c of list) {
            if (c.y < -0.9) hazards.push({ id: c.id, type: 'river' });
            else if (c.y < 0.6) for (const h of this.layout.pits) if ((c.x - h.x) ** 2 + (c.z - h.z) ** 2 < (h.radius * 0.85) ** 2) { hazards.push({ id: c.id, type: 'pit' }); break; }
        }
        return { impacts, hazards };
    }

    /** The same shape as ArenaPhysics.getState(). */
    getState(id) {
        const c = this.cars.get(id);
        return c ? { p: [c.x, c.y, c.z], q: [0, Math.sin(c.yaw / 2), 0, Math.cos(c.yaw / 2)], v: [c.vx, c.vy, c.vz], w: [0, c.w, 0], steer: c.steer } : null;
    }

    dispose() { this.cars.clear(); this._touching.clear(); }
}

/** Still (almost) touching? Keeps one long push from counting as many crashes. */
function near(a, b) {
    const grown = { ...a, front: a.front + 0.04, back: a.back + 0.04, half: a.half + 0.04 };
    return overlap(grown, b) !== null;
}

/** Overlap of two rectangles { x, z, fx, fz, front, back, half }: push direction a → b, depth and contact point, or null. */
function overlap(a, b) {
    const ax = a.x + a.fx * (a.front - a.back) / 2, az = a.z + a.fz * (a.front - a.back) / 2, al = (a.front + a.back) / 2;
    const bx = b.x + b.fx * (b.front - b.back) / 2, bz = b.z + b.fz * (b.front - b.back) / 2, bl = (b.front + b.back) / 2;
    const dx = bx - ax, dz = bz - az, dot = Math.abs(a.fx * b.fx + a.fz * b.fz), cross = Math.abs(a.fx * b.fz - a.fz * b.fx);
    let depth = Infinity, nx = 0, nz = 0;
    for (let i = 0; i < 4; i++) {
        const c = i < 2 ? a : b, ux = i % 2 ? c.fz : c.fx, uz = i % 2 ? -c.fx : c.fz, d = dx * ux + dz * uz;
        const own = i % 2 ? c.half : (i < 2 ? al : bl), o = i < 2 ? b : a, ol = i < 2 ? bl : al;
        const other = i % 2 ? ol * cross + o.half * dot : ol * dot + o.half * cross, deep = own + other - Math.abs(d);
        if (deep <= 0) return null;
        if (deep < depth) { depth = deep; const s = d < 0 ? -1 : 1; nx = ux * s; nz = uz * s; }
    }
    // Contact point: the middle of all corners that are inside the other car.
    let px = 0, pz = 0, n = 0;
    for (let i = 0; i < 8; i++) {
        const o = i < 4 ? a : b, k = i < 4 ? b : a, f = i & 1 ? o.front : -o.back, l = i & 2 ? o.half : -o.half;
        const x = o.x + o.fx * f + o.fz * l, z = o.z + o.fz * f - o.fx * l, rx = x - k.x, rz = z - k.z, kf = rx * k.fx + rz * k.fz, kl = rx * k.fz - rz * k.fx;
        if (kf > -k.back - 0.01 && kf < k.front + 0.01 && Math.abs(kl) < k.half + 0.01) { px += x; pz += z; n++; }
    }
    if (!n) { px = (ax + bx) / 2; pz = (az + bz) / 2; n = 1; }      // crossed, no corner inside
    return { nx, nz, depth, px: px / n, pz: pz / n };
}
