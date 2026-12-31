// ============================================================================
// physics.mjs — The driving simulation (Rapier rigid bodies + raycast wheels).
// The server runs it as the authority; each browser runs the same code to
// predict its own car, so steering feels instant whatever the network lag.
//
// Fixed step only: call step() exactly TICK_RATE times per simulated second.
// A car's origin is the ground point under its centre, +z is forward.
// ============================================================================
import { ARENA_SIZE, ARENA_MARGIN, HALF, RIVER, BRIDGES, RAMPS } from './layout.mjs';
import { vehicleSpec, wheelLayout } from './vehicles.mjs';
import { CRASH, describeCrash } from './crash.mjs';
import { POWERS, shockPush } from './powers.mjs';

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const GRAVITY = 18;              // stronger than Earth: keeps the small arena punchy

const NEUTRAL = Object.freeze({ throttle: 0, steer: 0, hand: 0 });
export const STEER_RATE = 5.5;                 // rad/s the front wheels can swing
const FLIP_SECONDS = 1.4;               // upside down this long → set back on its wheels
export const STUCK_SECONDS = 2;                // on the pedal this long without moving → hop free
export const DRIFT = {                         // handbrake: the locked rear tyres let go, so the tail swings out
    rearGrip: 0.42, brake: 5, lock: 1.4, letGo: 0.12, catchUp: 0.45     // last two: seconds to lose and regain grip
};
/** Cornering: tyres hold `grip` times better than real ones, up to `heavy` less for 5 t and more; steering uses this share of it. */
export const CORNER = { grip: 1.75, heavy: 0.45, use: 0.95 };
/** Hit in the side or rear: the tyres let go for a moment. How long, grip left (front, rear), and the closing speed for the full effect. */
export const KNOCK = { seconds: 0.8, front: 0.45, rear: 0.35, full: 22 };
const LEVEL = { seconds: 0.8, rise: 0.2, tip: 0.5, right: 6 };     // after two cars touch: how long they are held down, fastest climb (m/s), share of tipping taken out per tick, how fast they pull upright (1/s)
const SCENERY = 0x0004fffd, BODY = 0x00010004, SHELL = 0x00020002;       // who touches whom: bodies only scenery, shells only shells
const PLAIN = { accel: 1, speed: 1 };      // no nitro
const ANTI_ROLL = 0.3;                  // share of the rolling motion taken out every tick
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Turn anything a client sends into a safe input. */
export function cleanInput(i) {
    const n = (v) => (Number.isFinite(v) ? clamp(v, -1, 1) : 0);
    return i ? { throttle: n(i.throttle), steer: n(i.steer), hand: i.hand ? 1 : 0 } : NEUTRAL;
}

const yawQuat = (yaw) => ({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });
function rotate(q, x, y, z) {
    const tx = 2 * (q.y * z - q.z * y), ty = 2 * (q.z * x - q.x * z), tz = 2 * (q.x * y - q.y * x);
    return { x: x + q.w * tx + q.y * tz - q.z * ty, y: y + q.w * ty + q.z * tx - q.x * tz, z: z + q.w * tz + q.x * ty - q.y * tx };
}

export const tyreGrip = (spec) => spec.grip * (CORNER.grip - CORNER.heavy * Math.min(1, spec.mass / 5000));

/** After a crash, whoever was not hit on the nose slides for a moment. */
export function knockLoose(a, b, { closing, partA, partB }) {
    const force = clamp(closing / KNOCK.full, 0, 1);
    if (partA !== 'front') a.knock = Math.max(a.knock, force);
    if (partB !== 'front') b.knock = Math.max(b.knock, force);
}

/** A car as crash.mjs wants it: flat, with the speed it had just before the crash. */
function outline(car) {
    const p = car.body.translation(), f = rotate(car.body.rotation(), 0, 0, 1), flat = Math.hypot(f.x, f.z) || 1;
    return { x: p.x, z: p.z, fx: f.x / flat, fz: f.z / flat, vx: car.prevVel.x, vz: car.prevVel.z, bodyL: car.spec.bodyL };
}

export class ArenaPhysics {
    /** @param RAPIER initialised rapier module  @param layout from buildLayout(seed) */
    constructor(RAPIER, layout) {
        this.R = RAPIER;
        this.layout = layout;
        this.grip = layout.grip ?? 1;   // wet roads hold less
        this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
        this.world.timestep = DT;
        this.events = new RAPIER.EventQueue(true);
        this.cars = new Map();          // id → car
        this._byCollider = new Map();   // collider handle → car
        this._buildArena();
        this.world.forEachCollider(c => c.setCollisionGroups(SCENERY));
    }

    // ---- Static arena ------------------------------------------------------

    _buildArena() {
        const { ColliderDesc } = this.R;
        const box = (x1, x2, y1, y2, z1, z2, friction = 0.6) => this.world.createCollider(
            ColliderDesc.cuboid((x2 - x1) / 2, (y2 - y1) / 2, (z2 - z1) / 2)
                .setTranslation((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2).setFriction(friction));
        const S = ARENA_SIZE, M = ARENA_MARGIN;

        box(-60, S + 60, -8, 0, -60, RIVER.z1);                         // north bank
        box(-60, S + 60, -8, 0, RIVER.z2, S + 60);                      // south bank
        box(-60, S + 60, -8, RIVER.bedY, RIVER.z1, RIVER.z2);           // river bed
        box(-40, M, -8, 60, -40, S + 40, 0.05); box(S - M, S + 40, -8, 60, -40, S + 40, 0.05);
        box(-40, S + 40, -8, 60, -40, M, 0.05); box(-40, S + 40, -8, 60, S - M, S + 40, 0.05);

        for (const b of BRIDGES) {
            box(b.x - b.w / 2, b.x + b.w / 2, -0.5, 0, RIVER.z1, RIVER.z2);
            for (const side of [-1, 1]) {
                const rx = b.x + side * (b.w / 2 - 0.2);
                box(rx - 0.2, rx + 0.2, 0, 0.75, HALF - b.len / 2, HALF + b.len / 2, 0.1);
            }
        }
        for (const r of RAMPS) {
            const w = r.w / 2, d = r.d / 2, q = yawQuat(r.rotY);
            const hull = new Float32Array([-w, 0, -d, w, 0, -d, -w, 0, d, w, 0, d, -w, r.height, d, w, r.height, d]);
            this.world.createCollider(ColliderDesc.convexHull(hull).setTranslation(r.x, 0, r.z).setRotation(q).setFriction(0.6));
        }
        // Boulders: upright sides and a domed top. (With a ball, a car's nose slides
        // under the bulge and is pinned to the ground.)
        for (const b of this.layout.boulders) {
            const pts = [];
            for (let i = 0; i < 14; i++) {
                const c = Math.cos(i / 14 * Math.PI * 2) * b.radius, s = Math.sin(i / 14 * Math.PI * 2) * b.radius, h = b.radius;
                pts.push(c * 0.97, -1, s * 0.97, c * 0.97, h * 0.8, s * 0.97, c * 0.5, h * 1.4, s * 0.5);
            }
            this.world.createCollider(ColliderDesc.convexHull(new Float32Array(pts)).setTranslation(b.x, 0, b.z).setFriction(0.3));
        }
        for (const t of this.layout.trees)
            this.world.createCollider(ColliderDesc.cylinder(t.height / 2, t.trunkRadius * 1.1).setTranslation(t.x, t.height / 2, t.z).setFriction(0.3));
    }

    // ---- Cars --------------------------------------------------------------

    addCar(id, type, x, z, yaw = 0) {
        this.removeCar(id);
        const { RigidBodyDesc, ColliderDesc, ActiveEvents } = this.R;
        const s = vehicleSpec(type), m = s.mass, hL = s.bodyL / 2, hW = s.bodyW / 2;

        const inertia = {                                   // solid box, a little lazy in roll
            x: m / 12 * (s.bodyL ** 2 + 1.0) * 1.1, y: m / 12 * (s.bodyL ** 2 + s.bodyW ** 2) * 1.15,
            z: m / 12 * (s.bodyW ** 2 + 1.0) * 1.6
        };
        const body = this.world.createRigidBody(RigidBodyDesc.dynamic()
            .setTranslation(x, 0.05, z).setRotation(yawQuat(yaw))
            .setAdditionalMassProperties(m, { x: 0, y: s.comY, z: 0 }, inertia, { x: 0, y: 0, z: 0, w: 1 })
            .setLinearDamping(0.02).setAngularDamping(0.7).setCanSleep(false).setCcdEnabled(true)
            .setSoftCcdPrediction(0.5));                    // cars meeting fast bounce back instead of climbing over each other

        // Body shell: chamfered nose and tail so ramps don't snag it.
        const y0 = s.clear ?? 0.36, y1 = y0 + 0.26, nose = s.nose ?? 0.55, y2 = 0.36 + s.bodyH, y3 = y2 + s.cabinH, yTop = Math.max(y2, 1.05), pts = [];
        for (const sx of [-1, 1]) pts.push(
            sx * hW, y0, hL - 0.75, sx * hW, y0, -hL + 0.5, sx * hW, y1, hL + nose, sx * hW, y1, -hL,
            sx * hW, yTop, hL + nose - 0.05, sx * hW, yTop, -hL,       // upright bull-bar: shoves, never scoops
            sx * hW * 0.8, y3, hL * 0.25, sx * hW * 0.8, y3, -hL * 0.6);
        const collider = this.world.createCollider(ColliderDesc.convexHull(new Float32Array(pts))
            .setDensity(0).setFriction(0.25).setRestitution(0.18).setActiveEvents(ActiveEvents.COLLISION_EVENTS).setCollisionGroups(BODY), body);
        // Against other cars: the same outline with upright sides, so there is no slope to climb.
        const sides = []; for (const y of [0.25, 2.1]) for (const sx of [-1, 1]) sides.push(sx * hW, y, hL + nose, sx * hW, y, -hL);
        const shell = this.world.createCollider(ColliderDesc.convexHull(new Float32Array(sides))
            .setDensity(0).setFriction(0.25).setRestitution(0.18).setActiveEvents(ActiveEvents.COLLISION_EVENTS).setCollisionGroups(SHELL), body);

        const v = this.world.createVehicleController(body);
        v.indexUpAxis = 1; v.setIndexForwardAxis = 2;
        const sag = GRAVITY / (4 * s.stiffness), rest = s.travel, damp = 2 * Math.sqrt(s.stiffness);
        wheelLayout(s).forEach((w, i) => {
            v.addWheel({ x: w.x, y: s.wheelR + rest - sag, z: w.z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, rest, s.wheelR);
            v.setWheelSuspensionStiffness(i, s.stiffness);
            v.setWheelSuspensionCompression(i, damp * 0.38);
            v.setWheelSuspensionRelaxation(i, damp * 0.5);
            v.setWheelMaxSuspensionTravel(i, s.travel * 0.9);
            v.setWheelMaxSuspensionForce(i, m * GRAVITY * 3);
            v.setWheelSideFrictionStiffness(i, 1.0);
        });

        const car = { id, type, spec: s, body, collider, shell, vehicle: v, input: NEUTRAL, steer: 0, slide: 0, knock: 0, level: 0, flipped: 0, stuck: 0, hops: 0, boost: 0, anchor: { x, z }, enabled: true,
                      prevVel: { x: 0, y: 0, z: 0 }, wheelBase: s.bodyL * 0.7, fresh: true };
        this.cars.set(id, car);
        this._byCollider.set(collider.handle, car); this._byCollider.set(shell.handle, car);
        return car;
    }

    removeCar(id) {
        const car = this.cars.get(id);
        if (!car) return;
        this._byCollider.delete(car.collider.handle); this._byCollider.delete(car.shell.handle);
        this.world.removeVehicleController(car.vehicle);
        this.world.removeRigidBody(car.body);
        this.cars.delete(id);
    }

    placeCar(id, x, z, yaw = 0, y = 0.05) {
        const car = this.cars.get(id);
        if (!car) return;
        car.body.setTranslation({ x, y, z }, true); car.body.setRotation(yawQuat(yaw), true);
        car.body.setLinvel({ x: 0, y: 0, z: 0 }, true); car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        car.steer = 0; car.slide = 0; car.knock = 0; car.level = 0; car.flipped = 0; car.stuck = 0; car.boost = 0; car.input = NEUTRAL;
    }

    /** Take a wreck out of the simulation (or bring it back). */
    setEnabled(id, on) {
        const car = this.cars.get(id);
        if (!car || car.enabled === on) return;
        car.enabled = on; car.body.setEnabled(on); car.input = NEUTRAL;
    }

    setInput(id, input) {
        const car = this.cars.get(id);
        if (car) car.input = input;
    }

    /** From now on only this car drives (null: none). The others brake hard and stay where they are. For this map only. */
    lockAllBut(id) { this.solo = id; }

    /** Nitro: stronger and faster for this long. */
    boost(id, seconds) { const car = this.cars.get(id); if (car) car.boost = seconds; }

    /** Every other car nearby is thrown away from this one. Returns who was hit. spare: ids that are left alone. */
    shock(id, spare = []) {
        const from = this.cars.get(id)?.body.translation(), hit = [];
        if (!from) return hit;
        for (const car of this.cars.values()) {
            if (car.id === id || !car.enabled || spare.includes(car.id)) continue;
            const push = shockPush(from, car.body.translation(), car.spec.mass);
            if (!push) continue;
            const v = car.body.linvel();
            car.body.setLinvel({ x: v.x + push.x, y: Math.max(v.y, POWERS.shock.lift), z: v.z + push.z }, true);
            car.knock = 1; car.level = 0;                   // sliding, not held to the ground
            hit.push(car.id);
        }
        return hit;
    }

    // ---- Simulation --------------------------------------------------------

    _hold(car) {
        const v = car.body.linvel(), w = car.body.angvel(), k = 0.9;
        car.input = NEUTRAL; car.boost = 0;
        car.body.setLinvel({ x: v.x * k, y: v.y, z: v.z * k }, true); car.body.setAngvel({ x: w.x, y: w.y * k, z: w.z }, true);
    }

    _drive(car) {
        const { spec: s, body, vehicle: v, input } = car;
        const q = body.rotation(), vel = body.linvel(), fwd = rotate(q, 0, 0, 1);
        const speed = vel.x * fwd.x + vel.y * fwd.y + vel.z * fwd.z, abs = Math.abs(speed);
        car.speed = speed;

        // Engine: full torque low down, constant power above ~40 % of top speed.
        const nitro = car.boost > 0 ? POWERS.nitro : PLAIN, accel = s.accel * nitro.accel, top = s.maxSpeed * nitro.speed, knee = top * 0.4;
        car.boost = Math.max(0, car.boost - DT);
        let force = 0, brake = 0;
        if (input.throttle > 0) {
            if (speed < -1) brake = s.brake * input.throttle;
            else force = s.mass * accel * Math.min(1, knee / Math.max(abs, 0.1)) * input.throttle;
        } else if (input.throttle < 0) {
            if (speed > 1) brake = s.brake * -input.throttle;
            else if (speed > -s.maxSpeed * 0.3) force = s.mass * s.accel * 0.55 * input.throttle;
        } else brake = abs < 0.6 ? 3 : 1.4;                 // engine braking; hold still when stopped

        // Handbrake: `slide` runs from 0 (gripping) to 1 (rear tyres sliding).
        car.slide = clamp(car.slide + (input.hand ? DT / DRIFT.letGo : -DT / DRIFT.catchUp), 0, 1);
        car.knock = Math.max(0, car.knock - DT / KNOCK.seconds);
        const grip = tyreGrip(s) * this.grip, front = 1 - car.knock * (1 - KNOCK.front);
        const rear = (1 - car.slide * (1 - DRIFT.rearGrip * (s.tail ?? 1))) * (1 - car.knock * (1 - KNOCK.rear));

        // Steering: the lock shrinks with speed to what the tyres can hold.
        const lock = Math.min(0.58, (1 + car.slide * (DRIFT.lock - 1)) * Math.atan(car.wheelBase * grip * GRAVITY * CORNER.use / Math.max(abs * abs, 1)));
        const want = input.steer * lock, d = STEER_RATE * DT * 0.6;
        car.steer += clamp(want - car.steer, -d, d);

        for (let i = 0; i < 4; i++) {
            v.setWheelSteering(i, i < 2 ? car.steer : 0);
            v.setWheelEngineForce(i, force / 4);
            v.setWheelBrake(i, s.mass * (brake * (i < 2 ? 0.3 : 0.2) + (i > 1 && input.hand ? DRIFT.brake / 2 : 0)) * DT);
            v.setWheelFrictionSlip(i, grip * (i < 2 ? 0.97 * front : 1.06 * rear));      // mild, safe understeer
        }

        // Air drag balances the engine exactly at top speed.
        const total = Math.hypot(vel.x, vel.y, vel.z);
        if (total > 1) {
            const k = s.mass * accel * knee / top ** 3 * total * DT;
            body.applyImpulse({ x: -vel.x * k, y: 0, z: -vel.z * k }, true);
        }

        // Anti-roll bar: a car shoved sideways slides instead of tripping over its tyres.
        const w = body.angvel(), roll = (w.x * fwd.x + w.y * fwd.y + w.z * fwd.z) * ANTI_ROLL;
        body.setAngvel({ x: w.x - fwd.x * roll, y: w.y - fwd.y * roll, z: w.z - fwd.z * roll }, true);

        // Rolled over and stuck → put it back on its wheels.
        const up = rotate(q, 0, 1, 0);
        car.flipped = up.y < 0.35 && total < 4 ? car.flipped + DT : 0;
        if (car.flipped > FLIP_SECONDS) {
            const p = body.translation();
            this.placeCar(car.id, p.x, p.z, Math.atan2(fwd.x, fwd.z), Math.max(p.y, 0) + 0.8);
        }

        // Wedged, or hanging on an edge with the wheels in the air → a small hop:
        // backwards first, then forwards, in turn.
        const p = body.translation();
        if (Math.hypot(p.x - car.anchor.x, p.z - car.anchor.z) > 0.6) { car.anchor = { x: p.x, z: p.z }; car.stuck = 0; }
        else if (Math.abs(input.throttle) > 0.5 && !input.hand) car.stuck += DT;
        if (car.stuck > STUCK_SECONDS && this._againstCar(car)) car.stuck = 0;      // two cars pushing each other are not wedged: no jumping about in a fight
        if (car.stuck > STUCK_SECONDS) {
            const k = car.hops++ % 2 ? 4 : -4;
            car.stuck = 0;
            body.setLinvel({ x: fwd.x * k, y: 5, z: fwd.z * k }, true); body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        }
    }

    /**
     * Advance one tick.
     * @returns {{ impacts: {a, b, speedA, speedB, closing, partA, partB, at}[], hazards: {id, type}[] }}
     *   impacts — chassis touched something (b = null: scenery, without parts and place).
     *             partA/partB = where each car was touched: 'front', 'rear' or 'side'.
     *             speedA/speedB = how fast each was moving towards the other.
     */
    step() {
        for (const car of this.cars.values()) {
            if (!car.enabled) continue;
            if (this.solo !== undefined && car.id !== this.solo) this._hold(car);
            this._drive(car);
            car.vehicle.updateVehicle(DT);
            const v = car.body.linvel();
            car.prevVel.x = v.x; car.prevVel.y = v.y; car.prevVel.z = v.z;
        }
        this.world.step(this.events);
        // Rapier 0.21 leaves a body frozen if it is created after the world has begun
        // running. Switching it off and on again after its first step brings it to life.
        for (const c of this.cars.values()) if (c.fresh) {
            c.fresh = false;
            if (c.enabled) { c.body.setEnabled(false); c.body.setEnabled(true); }
        }

        const impacts = [];
        this.events.drainCollisionEvents((h1, h2, started) => {
            if (!started) return;
            let a = this._byCollider.get(h1), b = this._byCollider.get(h2);
            if (!a) { a = b; b = null; }
            if (!a) return;
            if (!b) {
                const v = a.body.linvel(), p = a.prevVel;
                impacts.push({ a: a.id, b: null, speedA: Math.hypot(v.x - p.x, v.z - p.z), speedB: 0, closing: Math.hypot(v.x - p.x, v.z - p.z) });
                return;
            }
            const A = outline(a), B = outline(b), dx = B.x - A.x, dz = B.z - A.z, len = Math.hypot(dx, dz) || 1;
            const { x, z, at } = this._touch(a, b, dx / len, dz / len);
            const crash = describeCrash(A, B, x, z, at);
            knockLoose(a, b, crash);
            a.level = b.level = LEVEL.seconds;
            impacts.push({ a: a.id, b: b.id, ...crash, at });
        });

        const hazards = [];
        for (const car of this.cars.values()) {
            if (!car.enabled) continue;
            if (car.level > 0) this._holdDown(car);
            const p = car.body.translation();
            if (!Number.isFinite(p.x + p.y + p.z) || p.y < -20) { this.placeCar(car.id, HALF, 60); continue; }
            if (p.y < -0.9 && p.z > RIVER.z1 - 2 && p.z < RIVER.z2 + 2) hazards.push({ id: car.id, type: 'river' });
            else if (p.y < 0.6 && this.layout.pits.some(h => Math.hypot(p.x - h.x, p.z - h.z) < h.radius * 0.85)) hazards.push({ id: car.id, type: 'pit' });
        }
        return { impacts, hazards };
    }

    /** Sloped noses would lift one car over the other. Right after a crash both stay on their wheels. */
    _holdDown(car) {
        car.level -= DT;
        const { body } = car, v = body.linvel(), w = body.angvel(), up = rotate(body.rotation(), 0, 1, 0);
        if (v.y > LEVEL.rise) body.setLinvel({ x: v.x, y: LEVEL.rise, z: v.z }, true);
        const spin = w.x * up.x + w.y * up.y + w.z * up.z, keep = 1 - LEVEL.tip, back = LEVEL.right * LEVEL.tip;      // up × (0,1,0) = the way back upright
        body.setAngvel({ x: up.x * spin + (w.x - up.x * spin) * keep - up.z * back, y: up.y * spin + (w.y - up.y * spin) * keep, z: up.z * spin + (w.z - up.z * spin) * keep + up.x * back }, true);
    }

    _againstCar(car) {
        let touching = false;
        this.world.contactPairsWith(car.shell, (other) => { this.world.contactPair(car.shell, other, (m) => { touching ||= m.numContacts() > 0; }); });
        return touching;
    }

    /** Who is shoving whom right now: touching, and both going the pusher's way. @returns {{ from, to }[]} */
    pushes() {
        const out = [];
        for (const a of this.cars.values()) if (a.enabled) this.world.contactPairsWith(a.shell, (other) => {
            const b = this._byCollider.get(other.handle);
            if (!b || b === a || !b.enabled) return;
            let touching = false;
            this.world.contactPair(a.shell, b.shell, (m) => { touching ||= m.numContacts() > 0; });
            if (!touching) return;
            const pa = a.body.translation(), pb = b.body.translation(), dx = pb.x - pa.x, dz = pb.z - pa.z, len = Math.hypot(dx, dz) || 1;
            const { x, z } = this._touch(a, b, dx / len, dz / len), along = (v) => v.x * x + v.z * z;
            if (along(a.body.linvel()) >= CRASH.pushSpeed && along(b.body.linvel()) >= CRASH.pushSpeed) out.push({ from: a.id, to: b.id });
        });
        return out;
    }

    /** Where two cars touch, and the level direction of the push from a to b (given: from centre to centre). */
    _touch(a, b, x, z) {
        const pa = a.body.translation(), pb = b.body.translation();
        let at = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 + 0.6, z: (pa.z + pb.z) / 2 };
        this.world.contactPair(a.shell, b.shell, (m) => {
            const n = m.normal(), flat = Math.hypot(n.x, n.z), p = m.numSolverContacts() ? m.solverContactPoint(0) : null;
            if (p) at = { x: p.x, y: (pa.y + pb.y) / 2 + 0.6, z: p.z };
            if (flat < 0.3) return;                         // one on top of the other: keep the centres
            const sign = n.x * x + n.z * z < 0 ? -1 : 1;
            x = sign * n.x / flat; z = sign * n.z / flat;
        });
        return { x, z, at };
    }

    // ---- State (for networking) --------------------------------------------

    getState(id) {
        const car = this.cars.get(id);
        if (!car) return null;
        const p = car.body.translation(), q = car.body.rotation(), v = car.body.linvel(), w = car.body.angvel();
        return { p: [p.x, p.y, p.z], q: [q.x, q.y, q.z, q.w], v: [v.x, v.y, v.z], w: [w.x, w.y, w.z], steer: car.steer,
                 grip: [car.slide, car.knock, Math.max(0, car.level), car.stuck, car.flipped, car.hops % 2, car.boost] };
    }

    setState(id, s) {
        const car = this.cars.get(id);
        if (!car) return;
        car.body.setTranslation({ x: s.p[0], y: s.p[1], z: s.p[2] }, true);
        car.body.setRotation({ x: s.q[0], y: s.q[1], z: s.q[2], w: s.q[3] }, true);
        car.body.setLinvel({ x: s.v[0], y: s.v[1], z: s.v[2] }, true);
        if (s.w) car.body.setAngvel({ x: s.w[0], y: s.w[1], z: s.w[2] }, true);
        car.steer = s.steer;
        if (s.grip) [car.slide, car.knock, car.level, car.stuck, car.flipped, car.hops, car.boost = 0] = s.grip;
    }

    /** Per-wheel visual data: suspension drop from rest pose (m), roll angle, contact. */
    wheelState(id, i) {
        const car = this.cars.get(id), s = car.spec;
        const len = car.vehicle.wheelSuspensionLength(i) ?? s.travel;
        return { drop: (s.travel - GRAVITY / (4 * s.stiffness)) - len, spin: car.vehicle.wheelRotation(i) || 0, contact: car.vehicle.wheelIsInContact(i) };
    }

    dispose() { this.events.free(); this.world.free(); this.cars.clear(); this._byCollider.clear(); }
}
