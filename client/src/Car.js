// ============================================================================
// Car.js — One vehicle on screen: the Blender model, its wheels, name tag, dust
// and exhaust. Movement comes from the simulation (applyPose).
// ============================================================================
import * as THREE from 'three';
import { getContactShadowMaterial } from './Graphics.js';
import { carDamage, hasVehicle, vehicleGeometry, vehicleMaterial, wheelBlur } from './Models.js';
import { vehicleSpec, wheelLayout } from '../../shared/vehicles.mjs';

// Where things sit on each model (metres): exhaust tips, headlight beam, name tag
const LOOK = {
    car:    { exhaust: [0.50, 0.37, -2.28], beam: [0.98, 2.2], tagY: 2.6 },
    pickup: { exhaust: [0.93, 1.98, -0.68], beam: [1.06, 2.4], tagY: 3.0 },
    van:    { exhaust: [0.68, 0.38, -2.68], beam: [1.10, 2.6], tagY: 3.5 },
    tank:   { exhaust: [0.98, 1.44, -2.70], beam: [1.17, 2.3], tagY: 3.4 },
    super:  { exhaust: [0.13, 0.62, -2.52], beam: [0.46, 2.6], tagY: 2.4 },
    hotrod: { exhaust: [0.88, 0.41, -0.82], beam: [0.98, 1.9], tagY: 2.6 },
    buggy:  { exhaust: [0.16, 1.02, -2.16], beam: [0.98, 1.5], tagY: 3.1 },
    monster:{ exhaust: [0.67, 2.64, -0.94], beam: [1.48, 2.3], tagY: 3.7 },
    fire:   { exhaust: [0.74, 0.38, -3.22], beam: [1.08, 3.1], tagY: 3.2 },
    bus:    { exhaust: [0.76, 0.38, -3.66], beam: [1.12, 3.6], tagY: 3.9 },
    plough: { exhaust: [1.02, 2.64, 0.70],  beam: [1.70, 2.8], tagY: 3.7 }
};
const shadowOnly = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });    // invisible, but casts a shadow
const shadowPlane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

// At night every car throws a painted patch of light on the road ahead.
const beamPlane = new THREE.PlaneGeometry(9, 17).rotateX(-Math.PI / 2).translate(0, 0, 8.5);
const beamMaterial = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
    vertexShader: 'varying vec2 vP; void main() { vP = vec2(position.x, position.z); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec2 vP; void main() { float z = vP.y / 17., a = 0.; for (float s = -1.; s < 2.; s += 2.) { float d = (vP.x - s * (.55 + z * .7)) / (.45 + z * 2.6); a += exp(-d * d * 2.2); }
        gl_FragColor = vec4(vec3(1., .84, .60) * a * smoothstep(0., .07, z) * pow(1. - z, 1.5) * .55, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
    }`
});

// Color palette matching server
const COLOR_PALETTE = [
    0xe74c3c, 0x3498db, 0x2ecc71, 0xf39c12, 0x9b59b6,
    0xe67e22, 0x1abc9c, 0xfd79a8, 0x00cec9, 0x6c5ce7
];

const COLOR_HEX_MAP = {
    '#e74c3c': 0, '#3498db': 1, '#2ecc71': 2, '#f39c12': 3, '#9b59b6': 4,
    '#e67e22': 5, '#1abc9c': 6, '#fd79a8': 7, '#00cec9': 8, '#6c5ce7': 9
};

const _pos = new THREE.Vector3(), _vel = new THREE.Vector3(), _inv = new THREE.Quaternion();

export function colorHexToIndex(hex) {
    return COLOR_HEX_MAP[hex] !== undefined ? COLOR_HEX_MAP[hex] : 0;
}

export function getColor(index) {
    return COLOR_PALETTE[index % COLOR_PALETTE.length];
}

const MAX_STEP = 0.3;            // most a wheel is turned in one picture, rad: well under half the gap between two spokes

export class Car {
    /** Beyond this many metres the lighter model is drawn (set by the quality level). */
    static detailDistance = 24;
    /** Set by the map: lights matter. */
    static night = false;

    /** @param {boolean} isLocal - true for the player's own car */
    constructor(scene, type, colorIndex, isLocal) {
        this.scene = scene;
        this.type = LOOK[type] ? type : 'car';
        /** Which model is drawn: the car stands in until the right one has loaded. */
        this.model = hasVehicle(this.type) ? this.type : 'car';
        this.isLocal = isLocal;
        this.id = null;
        const spec = this.spec = vehicleSpec(this.type);
        this.health = this.maxHealth = spec.maxHealth;
        this.speed = 0;         // m/s along the car's nose (negative = reversing)
        this.slip = 0;          // m/s sideways: tyres sliding
        this._rate = [0, 0, 0, 0];      // how fast each wheel turns, rad/s
        this._blur = 0;         // 0 = you can see the wheels turn, 1 = too fast to see
        this.nameSprite = null;
        this._lods = [];

        this.group = new THREE.Group();
        this.chassis = new THREE.Group();       // body; tumbles when wrecked
        this.group.add(this.chassis);
        this.damage = carDamage(spec);
        this._skin = vehicleMaterial(getColor(colorIndex), this.damage);        // only this car's: it shows its dents
        this._build(this._skin, vehicleMaterial(getColor(colorIndex)));

        // Baked contact shadow (soft AO blob) under the car
        this.contactShadow = new THREE.Mesh(shadowPlane, getContactShadowMaterial());
        this.contactShadow.scale.set(spec.bodyW * 1.9, 1, spec.bodyL * 1.4);
        this.contactShadow.position.y = 0.05;
        this.contactShadow.renderOrder = 1;
        this.group.add(this.contactShadow);
        if (Car.night) {
            this.beam = new THREE.Mesh(beamPlane, beamMaterial);
            this.beam.position.set(0, 0.06, spec.bodyL / 2);
            this.beam.renderOrder = 3;
            this.group.add(this.beam);
        }
        scene.add(this.group);
    }

    /** A model that switches to its lighter version with distance; that version also casts the shadow. */
    _model(name, material, part) {
        const lod = new THREE.LOD(), full = new THREE.Mesh(vehicleGeometry(name, part), material), near = new THREE.Group();
        const light = new THREE.Mesh(vehicleGeometry(name + '_low', part), material), caster = new THREE.Mesh(light.geometry, shadowOnly);
        light.castShadow = caster.castShadow = true;
        light.receiveShadow = full.receiveShadow = true;
        near.add(full, caster);
        lod.addLevel(near, 0, 0.05).addLevel(light, Car.detailDistance, 0.05);
        this._lods.push(lod);
        return lod;
    }

    _build(material, wheelMaterial) {
        const { spec, type } = this, look = LOOK[type];
        this.chassis.add(this._model(this.model + '_body', material));

        this.wheelPivots = [];      // FL, FR, RL, RR — same order as the physics
        this.wheels = [];
        const name = this.model + '_wheel', still = vehicleGeometry(name, 'still');
        this._fast = vehicleMaterial(wheelMaterial.userData.color, carDamage(spec));      // this car's own: it fades with speed
        Object.assign(this._fast, { transparent: true, depthWrite: false, opacity: 0 });
        this.blurs = [];
        wheelLayout(spec).forEach(({ x, z }) => {
            const pivot = new THREE.Group(), wheel = new THREE.Group(), model = this._model(name, wheelMaterial, 'turning');
            pivot.position.set(x, spec.wheelR, z);
            if (x < 0) model.rotation.y = Math.PI;      // hub caps face outwards
            wheel.add(model); pivot.add(wheel); this.group.add(pivot);
            const blur = new THREE.Mesh(wheelBlur(name), this._fast);
            for (const m of still ? [blur, new THREE.Mesh(still, wheelMaterial)] : [blur]) { m.rotation.y = model.rotation.y; m.receiveShadow = true; pivot.add(m); }
            blur.visible = false; this.blurs.push(blur);
            this.wheelPivots.push(pivot); this.wheels.push(wheel);
        });

        this.exhaustPipes = [-1, 1].map(side => {
            const tip = new THREE.Object3D();
            tip.position.set(side * look.exhaust[0], look.exhaust[1], look.exhaust[2]);
            this.chassis.add(tip);
            return tip;
        });

        // One real headlight beam, on the player's own car only: live lights on every
        // car would slow each pixel and rebuild all shaders whenever somebody joins.
        if (this.isLocal) {
            const spot = new THREE.SpotLight(0xffeecc, Car.night ? 13 : 3.5, 50, Math.PI / 4.5, 0.6, 1);
            spot.position.set(0, look.beam[0], look.beam[1]);
            spot.target.position.set(0, 0.5, look.beam[1] + 20);
            this.chassis.add(spot, spot.target);
        }
    }

    setDetailDistance(d) { this._lods.forEach(l => { l.levels[1].distance = d; }); }

    setNameTag(name) {
        if (this.nameSprite) {
            this.group.remove(this.nameSprite);
            this.nameSprite.material.map.dispose();
            this.nameSprite.material.dispose();
        }

        const canvas = document.createElement('canvas');
        canvas.width = 256; canvas.height = 88;
        const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace;
        const mat = new THREE.SpriteMaterial({ map, transparent: true, toneMapped: false, fog: false });
        this.nameSprite = new THREE.Sprite(mat);
        this.nameSprite.scale.set(4, 1.375, 1);
        this.nameSprite.position.set(0, LOOK[this.type].tagY + 0.15, 0);
        this.group.add(this.nameSprite);
        this._tagName = name; this._tagShown = this.health; this._tagKey = null;
        this._updateTag(0);
    }

    /** Name and health bar. Health just lost stays white for a moment. Redrawn only when something changed. */
    _updateTag(dt) {
        if (!this.nameSprite) return;
        const part = Math.max(0, Math.min(1, this.health / this.maxHealth));
        const gone = this._tagShown / this.maxHealth - part;
        this._tagShown = gone <= 0.004 ? this.health : Math.max(this.health, this._tagShown - (0.15 + gone * 2.5) * this.maxHealth * dt);
        const key = `${Math.ceil(this.health)}/${this.maxHealth}/${Math.round(this._tagShown / this.maxHealth * 110)}`;
        if (key === this._tagKey) return;
        this._tagKey = key;

        const map = this.nameSprite.material.map, ctx = map.image.getContext('2d'), wide = 232;
        ctx.clearRect(0, 0, 256, 88);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.55)'; ctx.fillRect(6, 4, 244, 80);
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = 'bold 28px system-ui, "Segoe UI", Roboto, sans-serif';
        ctx.fillText(this._tagName, 128, 27, wide);
        ctx.fillStyle = '#3a3a3a'; ctx.fillRect(12, 50, wide, 26);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(12, 50, wide * Math.min(1, this._tagShown / this.maxHealth), 26);
        ctx.fillStyle = part > 0.6 ? '#2ecc71' : part > 0.3 ? '#f39c12' : '#e74c3c'; ctx.fillRect(12, 50, wide * part, 26);
        ctx.font = 'bold 21px system-ui, "Segoe UI", Roboto, sans-serif'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
        const text = `${Math.ceil(this.health)} / ${this.maxHealth}`;
        ctx.strokeText(text, 128, 64); ctx.fillStyle = '#ffffff'; ctx.fillText(text, 128, 64);
        map.needsUpdate = true;
    }

    /** A blow at a place in the world (x, z): the body is pushed in there. hard: 0 … 1. */
    dent(x, z, hard) {
        const { spec } = this, p = _pos.set(x, 0, z).sub(this.group.position).applyQuaternion(_inv.copy(this.group.quaternion).invert());
        this.dentAt(p.x, p.z, hard);
    }
    /** The same, for a place on the car: x to its left, z towards the nose. */
    dentAt(x, z, hard) {
        const w = this.spec.bodyW / 2, l = this.spec.bodyL / 2, out = Math.max(Math.abs(x) / w, Math.abs(z) / l, 0.01), hits = this.damage.uHits.value;
        x /= out; z /= out;                                         // onto the outside of the body
        let h = hits.find(o => o.w > 0 && Math.hypot(o.x - x, o.z - z) < 0.7);
        if (h) { h.w = Math.min(1, h.w + hard * 0.6); return; }
        h = hits.reduce((a, b) => (b.w < a.w ? b : a));
        h.set(x, 0.75, z, Math.min(1, hard));
    }

    /** Undo wreck tumbling, wheel roll and damage (respawn). */
    resetPose() { this.damage.uHits.value.forEach(h => h.set(0, 0, 0, 0)); this.damage.uHurt.value = 0; window.wreckoning?.marks?.forget(this);
        this.chassis.rotation.set(0, 0, 0); this._rate.fill(0); this._blur = 0; this.speed = this.slip = 0; this._yaw = this._pace = undefined; }

    /**
     * Put the model exactly where the simulation has it.
     * @param pose  ClientSim.pose()   @param wheel (i) → { drop, contact }
     */
    applyPose(pose, wheel, dt) {
        const g = this.group;
        g.position.fromArray(pose.p);
        g.quaternion.fromArray(pose.q);

        _vel.fromArray(pose.v).applyQuaternion(_inv.copy(g.quaternion).invert());   // velocity as the driver feels it
        this.speed = _vel.z; this.slip = Math.abs(_vel.x);
        this._lean(pose, dt);

        let grounded = 0, fastest = 0;
        this.wheelPivots.forEach((pivot, i) => {
            const w = wheel(i);
            if (w.contact) grounded++;
            pivot.position.y += (this.spec.wheelR + w.drop - pivot.position.y) * Math.min(1, dt * 30);
            if (i < 2) pivot.rotation.y = pose.steer;
            // On the ground a wheel turns with the car, unless the handbrake holds it (the rear ones); in the air it spins on.
            if (w.contact) this._rate[i] += ((i > 1 && pose.hand ? 0 : _vel.z / this.spec.wheelR) - this._rate[i]) * Math.min(1, dt * 25);
            const step = this._rate[i] * dt;
            fastest = Math.max(fastest, Math.abs(step));
            this.wheels[i].rotation.x += THREE.MathUtils.clamp(step, -MAX_STEP, MAX_STEP);
        });
        // From one picture to the next a fast wheel turns by more than the gap between two spokes, and
        // would seem to jump about or run backwards. By then the blurred wheel has taken over.
        this._blur += (THREE.MathUtils.smoothstep(fastest, 0.08, 0.3) - this._blur) * Math.min(1, dt * 12);
        this._fast.opacity = this._blur * 0.94;
        this.blurs.forEach((b, i) => { b.visible = this._blur > 0.02 && !(i > 1 && pose.hand); });
        this.contactShadow.visible = grounded >= 2;
        if (this.beam) this.beam.visible = grounded >= 2;
        this._emitDust(grounded, dt);
        this._skid(pose, wheel, dt);
        this.damage.uHurt.value = Math.max(0, 1 - this.health / this.maxHealth);
        this._updateTag(dt);
    }

    /** The body leans out of corners and dips when braking. Only for the eye: the physics stays flat. */
    _lean(pose, dt) {
        if (!this.chassis || dt <= 0) return;
        const yaw = Math.atan2(2 * (pose.q[0] * pose.q[2] + pose.q[3] * pose.q[1]), 1 - 2 * (pose.q[0] ** 2 + pose.q[1] ** 2));
        const turn = this._yaw === undefined ? 0 : Math.atan2(Math.sin(yaw - this._yaw), Math.cos(yaw - this._yaw)) / dt, push = this._pace === undefined ? 0 : (this.speed - this._pace) / dt;
        this._yaw = yaw; this._pace = this.speed;
        const limit = (v, m) => Math.max(-m, Math.min(m, v)), ease = 1 - Math.exp(-7 * dt), c = this.chassis.rotation;
        c.z += (limit(turn * this.speed * 0.0021, 0.085) - c.z) * ease;
        c.x += (limit(-push * 0.0018, 0.05) - c.x) * ease;
    }

    /** Sliding tyres leave lines on the ground (not on ramps or in the river bed). */
    _skid(pose, wheel, dt) {
        const marks = window.wreckoning?.marks;
        if (!marks || dt <= 0) return;
        const side = Math.min(1, (this.slip - 3) / 7), locked = pose.hand && Math.abs(this.speed) > 6 ? 0.75 : 0;      // handbrake: the rear wheels
        this.wheelPivots.forEach((pivot, i) => {
            const k = Math.max(side, i > 1 ? locked : 0) * 0.62;
            if (k <= 0 || !this.group.visible || !wheel(i).contact) { marks.skid(this, i, 0, 0, 0, 0); return; }
            _pos.copy(pivot.position); _pos.y -= this.spec.wheelR; _pos.applyQuaternion(this.group.quaternion).add(this.group.position);
            marks.skid(this, i, _pos.x, _pos.z, this.spec.wheelW * 0.9, Math.abs(_pos.y) < 0.18 ? k : 0);
        });
    }

    _emitDust(grounded, dt) {
        const fx = window.particleSystem, pace = Math.abs(this.speed) / this.spec.maxSpeed;
        if (!fx) return;
        const sliding = this.slip > 4;
        if (grounded && (sliding || pace > 0.15) && Math.random() < (sliding ? 1 : pace * 0.6) * dt * 60) {
            (sliding ? this.wheelPivots : this.wheelPivots.slice(2)).forEach(w => {
                w.getWorldPosition(_pos); _pos.y -= this.spec.wheelR * 0.7;
                fx.spawnDust(_pos, null, sliding ? 80 : Math.abs(this.speed) * 1.7);
            });
        }
        const hurt = 1 - this.health / this.maxHealth;                  // under half health the engine smokes, more and blacker
        if (hurt > 0.5 && this.health > 0 && Math.random() < (hurt - 0.35) * dt * 40) {
            _pos.set(0, 1.1, this.spec.bodyL * 0.32).applyQuaternion(this.group.quaternion).add(this.group.position);
            fx.spawnDamageSmoke(_pos, (hurt - 0.5) * 2);
        }
        if (Math.random() < 0.15 * dt * 60) this.exhaustPipes.forEach(e => { e.getWorldPosition(_pos); _pos.y += 0.15; fx.spawnExhaustSmoke(_pos, 1); });
    }

    destroy() {
        this.scene.remove(this.group);
        this._skin.dispose(); this._fast.dispose(); window.wreckoning?.marks?.forget(this);
        // Model geometry and paint are shared by all cars; only the name tag is ours.
        if (this.nameSprite) { this.nameSprite.material.map.dispose(); this.nameSprite.material.dispose(); }
    }
}
