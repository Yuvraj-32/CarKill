// ============================================================================
// Car.js — One vehicle on screen: the Blender model, its wheels, name tag, dust
// and exhaust. Movement comes from the simulation (applyPose).
// ============================================================================
import * as THREE from 'three';
import { getContactShadowMaterial } from './Graphics.js';
import { hasVehicle, vehicleGeometry, vehicleMaterial } from './Models.js';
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
        this._spin = 0;         // wheel roll angle
        this.nameSprite = null;
        this._lods = [];

        this.group = new THREE.Group();
        this.chassis = new THREE.Group();       // body; tumbles when wrecked
        this.group.add(this.chassis);
        this._build(vehicleMaterial(getColor(colorIndex)));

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
    _model(name, material) {
        const lod = new THREE.LOD(), full = new THREE.Mesh(vehicleGeometry(name), material), near = new THREE.Group();
        const light = new THREE.Mesh(vehicleGeometry(name + '_low'), material), caster = new THREE.Mesh(light.geometry, shadowOnly);
        light.castShadow = caster.castShadow = true;
        light.receiveShadow = full.receiveShadow = true;
        near.add(full, caster);
        lod.addLevel(near, 0, 0.05).addLevel(light, Car.detailDistance, 0.05);
        this._lods.push(lod);
        return lod;
    }

    _build(material) {
        const { spec, type } = this, look = LOOK[type];
        this.chassis.add(this._model(this.model + '_body', material));

        this.wheelPivots = [];      // FL, FR, RL, RR — same order as the physics
        this.wheels = [];
        wheelLayout(spec).forEach(({ x, z }) => {
            const pivot = new THREE.Group(), wheel = new THREE.Group(), model = this._model(this.model + '_wheel', material);
            pivot.position.set(x, spec.wheelR, z);
            if (x < 0) model.rotation.y = Math.PI;      // hub caps face outwards
            wheel.add(model); pivot.add(wheel); this.group.add(pivot);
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

    /** Undo wreck tumbling and wheel roll (respawn). */
    resetPose() { this.chassis.rotation.set(0, 0, 0); this._spin = 0; this.speed = this.slip = 0; this._yaw = this._pace = undefined; }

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
        this._spin += _vel.z * dt / this.spec.wheelR;
        this._lean(pose, dt);

        let grounded = 0;
        this.wheelPivots.forEach((pivot, i) => {
            const w = wheel(i);
            if (w.contact) grounded++;
            pivot.position.y += (this.spec.wheelR + w.drop - pivot.position.y) * Math.min(1, dt * 30);
            if (i < 2) pivot.rotation.y = pose.steer;
            this.wheels[i].rotation.x = this._spin;
        });
        this.contactShadow.visible = grounded >= 2;
        if (this.beam) this.beam.visible = grounded >= 2;
        this._emitDust(grounded, dt);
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
        // Model geometry and paint are shared by all cars; only the name tag is ours.
        if (this.nameSprite) { this.nameSprite.material.map.dispose(); this.nameSprite.material.dispose(); }
    }
}
