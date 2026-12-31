// ============================================================================
// Particles.js — Pooled GPU point-sprite particle system (single draw call)
// ============================================================================
import * as THREE from 'three';

const MAX_PARTICLES   = 700;  // absolute hard cap — all types combined
const MAX_COINS       = 30;   // coins use separate mesh array (need physics/collect)

// ---- Particle types ----
// from/to: size in metres over life; fall: gravity m/s²; drag: 1/s; glow > 0 = fire/sparks (brighter than white)
const KINDS = {
    dust:   { from: 0.35, to: 1.9,  alpha: 0.34, fall: 0.4,  drag: 2.2, glow: 0 },
    fumes:  { from: 0.12, to: 0.75, alpha: 0.30, fall: -0.8, drag: 1.5, glow: 0 },
    smoke:  { from: 0.9,  to: 4.4,  alpha: 0.60, fall: -1.6, drag: 1.6, glow: 0 },
    fire:   { from: 0.7,  to: 2.6,  alpha: 0.95, fall: -2.0, drag: 3.0, glow: 3.2 },
    spark:  { from: 0.16, to: 0.03, alpha: 1.0,  fall: 15,   drag: 0.4, glow: 5.0 },
    debris: { from: 0.42, to: 0.22, alpha: 1.0,  fall: 15,   drag: 0.1, glow: 0 },
    flame:  { from: 0.5,  to: 0.95, alpha: 0.95, fall: -1.5, drag: 0.2, glow: 0 },       // solid colours: in bright daylight light alone would look white
    bit:    { from: 0.34, to: 0.08, alpha: 1.0,  fall: 9,    drag: 0.8, glow: 0 }
};
const KIND = Object.values(KINDS);
Object.keys(KINDS).forEach((k, i) => { KINDS[k].id = i; });
const rnd = (a, b) => a + Math.random() * (b - a);
const spread = (v) => (Math.random() - 0.5) * 2 * v;

/** Soft, slightly ragged puffs; premultiplied so smoke covers and fire adds light. */
function puffMaterial() {
    return new THREE.ShaderMaterial({
        uniforms: { uScale: { value: 500 } },
        transparent: true, depthWrite: false,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        vertexShader: `attribute vec3 tint; attribute vec4 look; uniform float uScale; varying vec3 vTint; varying vec3 vLook;
            void main() { vec4 mv = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mv;
                gl_PointSize = min(look.x * uScale / max(.1, -mv.z), 420.); vTint = tint; vLook = look.yzw; }`,
        fragmentShader: `varying vec3 vTint; varying vec3 vLook;   // look: alpha, glow, random
            void main() { vec2 p = gl_PointCoord * 2. - 1.; float a = atan(p.y, p.x), r = length(p);
                float edge = .82 + .10 * sin(a * 3. + vLook.z * 40.) + .06 * sin(a * 7. - vLook.z * 90.);
                float d = smoothstep(edge, edge * .15, r); if (d < .01) discard;
                float alpha = d * vLook.x; vec3 c = vTint * (vLook.y > 0. ? vLook.y * (.35 + d) : .72 + .38 * -p.y);
                gl_FragColor = vec4(c * alpha, vLook.y > 0. ? alpha * .35 : alpha);
                #include <tonemapping_fragment>
                #include <colorspace_fragment>
            }`
    });
}

const _viewport = new THREE.Vector4();

export class ParticleSystem {
    /** @param blasts false: no explosions here, so no light for them */
    constructor(scene, blasts = true) {
        this.scene = scene;

        this.dustTint = [0.36, 0.29, 0.21];     // set per arena theme
        const n = MAX_PARTICLES;
        this._positions = new Float32Array(n * 3);
        this._tints = new Float32Array(n * 3);
        this._look = new Float32Array(n * 4);   // size, alpha, glow, random
        this._vel = new Float32Array(n * 3);
        this._age = new Float32Array(n);
        this._life = new Float32Array(n);       // 0 = free slot
        this._kind = new Uint8Array(n);
        this._scale = new Float32Array(n);
        this._next = 0;

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(this._positions, 3));
        geo.setAttribute('tint', new THREE.BufferAttribute(this._tints, 3));
        geo.setAttribute('look', new THREE.BufferAttribute(this._look, 4));
        this._points = new THREE.Points(geo, puffMaterial());
        this._points.frustumCulled = false;
        this._points.renderOrder = 5;
        this._points.onBeforeRender = (renderer, _s, camera) => {
            this._points.material.uniforms.uScale.value = renderer.getCurrentViewport(_viewport).w * 0.5 * camera.projectionMatrix.elements[5];
        };
        scene.add(this._points);

        // ---- Coins: server-authoritative. Keyed by the server's coin id;
        //      the client only renders/animates them and reports pickups. ----
        this.coins = new Map(); // id -> THREE.Mesh

        // ---- Blast shockwaves (expanding ring + flash light) ----
        this._blasts = []; // { ring, light, age, life }
        // One reusable flash light: adding lights on the fly would rebuild every shader.
        this._flash = new THREE.PointLight(0xff8822, 0, 45);
        if (blasts) scene.add(this._flash);
    }

    // -------------------------------------------------------------------------
    // Internal helpers
    // -------------------------------------------------------------------------

    _spawn(kind, x, y, z, vx, vy, vz, tint, life, scale = 1) {
        let i = this._next;                     // ring buffer: the oldest slot is reused when full
        this._next = (i + 1) % MAX_PARTICLES;
        this._kind[i] = kind.id; this._age[i] = 0; this._life[i] = life; this._scale[i] = scale;
        this._positions.set([x, y, z], i * 3); this._vel.set([vx, vy, vz], i * 3); this._tints.set(tint, i * 3);
        this._look[i * 4 + 3] = Math.random();
    }

    /** One particle of a kind above, for effects that live elsewhere (Celebration.js). */
    emit(kind, ...rest) { this._spawn(KINDS[kind], ...rest); }

    // -------------------------------------------------------------------------
    // Effects
    // -------------------------------------------------------------------------

    /** Metal on metal: a fan of sparks and a little dust. */
    spawnCollision(p, intensity = 1) {
        for (let i = 0, n = 10 + intensity * 12; i < n; i++) {
            const v = 4 + Math.random() * 8 * intensity;
            this._spawn(KINDS.spark, p.x + spread(0.4), p.y + spread(0.3), p.z + spread(0.4), spread(v), Math.random() * v * 0.8 + 1.5, spread(v), [1, rnd(0.45, 0.8), 0.2], rnd(0.25, 0.7));
        }
        for (let i = 0; i < 4 * intensity; i++) this._spawn(KINDS.dust, p.x + spread(0.7), 0.4, p.z + spread(0.7), spread(3), rnd(0.5, 2), spread(3), this.dustTint, rnd(0.5, 0.9));
    }

    /**
     * Two cars, or a car and something solid, meeting hard: sparks and bits of metal thrown
     * the way the car was going, and a puff of dust. force: 0 … 1, vx, vz: that direction (m/s).
     */
    spawnCrash(p, force, vx = 0, vz = 0) {
        for (let i = 0, n = 8 + force * 34; i < n; i++) {
            const v = 3 + 11 * force * Math.random();
            this._spawn(KINDS.spark, p.x + spread(0.5), p.y + spread(0.4), p.z + spread(0.5), vx * 0.35 + spread(v), 1.5 + Math.random() * v * 0.8, vz * 0.35 + spread(v), [1, rnd(0.45, 0.8), 0.2], rnd(0.25, 0.8), 0.8 + force * 0.5);
        }
        for (let i = 0, n = Math.round(force * 12); i < n; i++) {               // torn metal and a little glass
            const g = Math.random() < 0.3 ? rnd(0.5, 0.8) : rnd(0.08, 0.25);
            this._spawn(KINDS.debris, p.x + spread(0.6), p.y + 0.2, p.z + spread(0.6), vx * 0.4 + spread(9), rnd(3, 8), vz * 0.4 + spread(9), [g, g, g * 1.08], rnd(0.8, 1.6), rnd(0.35, 0.8));
        }
        for (let i = 0, n = 2 + force * 7; i < n; i++) this._spawn(KINDS.dust, p.x + spread(1), 0.4, p.z + spread(1), vx * 0.15 + spread(4), rnd(0.6, 2.4), vz * 0.15 + spread(4), this.dustTint, rnd(0.6, 1.2), 1 + force * 0.6);
    }

    /** A damaged engine. bad: 0 (light steam) … 1 (black smoke and embers). */
    spawnDamageSmoke(p, bad) {
        const g = 0.42 - bad * 0.36;
        this._spawn(KINDS.smoke, p.x + spread(0.3), p.y, p.z + spread(0.3), spread(0.8), rnd(1.5, 3), spread(0.8), [g, g, g], rnd(0.6, 1.1), 0.3 + bad * 0.35);
        if (bad > 0.6 && Math.random() < 0.35) this._spawn(KINDS.spark, p.x + spread(0.4), p.y, p.z + spread(0.4), spread(2), rnd(2, 4), spread(2), [1, 0.5, 0.15], rnd(0.3, 0.6), 0.8);
    }

    spawnDust(p, _direction, speed) {
        if (speed < 15) return;
        const k = rnd(0.8, 1.15);
        this._spawn(KINDS.dust, p.x + spread(0.25), 0.2, p.z + spread(0.25), spread(1.2), rnd(0.4, 1.4), spread(1.2), this.dustTint.map(c => c * k), rnd(0.5, 1.0), Math.min(1.5, 0.6 + speed / 90));
    }

    spawnExhaustSmoke(p, scale = 1) {
        const g = rnd(0.10, 0.18);
        this._spawn(KINDS.fumes, p.x, p.y, p.z, spread(0.4), rnd(0.3, 0.9), spread(0.4), [g, g, g * 1.05], rnd(0.4, 0.8), scale);
    }

    spawnExplosion(p, scale = 1) {
        for (let i = 0; i < 26 * scale; i++) {
            const v = rnd(2, 11) * scale;
            this._spawn(KINDS.fire, p.x + spread(0.8), p.y + rnd(0, 1), p.z + spread(0.8), spread(v), rnd(1, 7) * scale, spread(v), [1, rnd(0.25, 0.6), rnd(0.03, 0.12)], rnd(0.3, 0.75), scale);
        }
        for (let i = 0; i < 14 * scale; i++) {
            const g = rnd(0.03, 0.10);
            this._spawn(KINDS.smoke, p.x + spread(1), p.y + rnd(0.3, 1.5), p.z + spread(1), spread(4), rnd(2, 6), spread(4), [g, g, g], rnd(1.0, 2.2), scale);
        }
        for (let i = 0; i < 22 * scale; i++) {
            const v = rnd(6, 18);
            this._spawn(KINDS.spark, p.x, p.y + 0.5, p.z, spread(v), rnd(3, 12), spread(v), [1, rnd(0.4, 0.8), 0.15], rnd(0.5, 1.2), 1.4);
        }
    }

    spawnBlast(position, scale = 1.8) {
        // Core fireball + smoke
        this.spawnExplosion(position, scale);

        // Flung debris — dark chunks arcing outward
        const debrisCount = Math.floor(14 * scale);
        for (let i = 0; i < debrisCount; i++) {
            const speed = (6 + Math.random()*14) * scale;
            const c = 0.05 + Math.random() * 0.06;
            this._spawn(KINDS.debris, position.x, (position.y || 0.5) + 0.3, position.z,
                (Math.random() - 0.5) * speed, Math.random() * speed * 0.6 + 7, (Math.random() - 0.5) * speed,
                [c, c * 0.8, c * 0.65], rnd(0.7, 1.4));
        }

        // Brief flash of light
        const light = this._flash;
        light.intensity = 7;
        light.position.set(position.x, 2.5, position.z);
        this._ring(position, 0xffc890, 14, 0.6, light);
    }

    /** A ring that races outwards over the ground, to `size` metres. */
    _ring(position, color, size, life, light = null) {
        const ringGeo = new THREE.RingGeometry(0.35, 1, 40, 4);
        const fade = [0, 0.25, 0.8, 1, 0], rgba = new Float32Array(ringGeo.attributes.position.count * 4);
        for (let v = 0; v < rgba.length / 4; v++) rgba.set([1, 1, 1, fade[Math.floor(v / 41)]], v * 4);
        ringGeo.setAttribute('color', new THREE.BufferAttribute(rgba, 4));
        const ringMat = new THREE.MeshBasicMaterial({
            color, vertexColors: true, transparent: true, opacity: 0.5,
            side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(position.x, 0.15, position.z);
        this.scene.add(ring);

        this._blasts.push({ ring, light, age: 0, life, size, strong: light ? 0.5 : 1 });
        return ringMat;
    }

    // ---- Power-ups ----

    /** Nitro: a flame out of the exhaust. dir: the way the car points. */
    spawnNitro(p, dir, vx, vz, { hot, core }) {
        const back = rnd(5, 9);
        this._spawn(KINDS.flame, p.x, p.y, p.z, vx - dir.x * back + spread(0.6), rnd(0, 0.8), vz - dir.z * back + spread(0.6), Math.random() < 0.3 ? core : [hot[0], hot[1] * rnd(0.6, 1.5), hot[2]], rnd(0.16, 0.36), 1.25);
    }

    /** Bright bits in one colour rising round a car: picked up, mended, shield gone. */
    spawnGlitter(p, [r, g, b], n = 26) {
        for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, d = rnd(1, 2.6); this._spawn(KINDS.bit, p.x + Math.cos(a) * d, p.y + rnd(0, 1.2), p.z + Math.sin(a) * d, Math.cos(a) * 2.5, rnd(3, 8), Math.sin(a) * 2.5, i % 3 ? [r * 1.8, g * 1.8, b * 1.8] : [2, 2, 2], rnd(0.5, 1), 1.5); }
    }

    spawnShock(p, radius) {
        for (const [size, life] of [[radius, 0.55], [radius * 0.65, 0.4]]) Object.assign(this._ring(p, 0x8a1cf0, size, life), { blending: THREE.NormalBlending });
        for (let i = 0; i < 34; i++) { const a = i / 34 * 6.28, v = rnd(16, 24); this._spawn(KINDS.dust, p.x + Math.cos(a) * 2, 0.4, p.z + Math.sin(a) * 2, Math.cos(a) * v, rnd(0.5, 2), Math.sin(a) * v, [0.45, 0.16, 0.9], rnd(0.45, 0.8), 1.2); }
    }

    // -------------------------------------------------------------------------
    // Coins — server-authoritative. The server owns positions and awards;
    // the client just renders a spinning mesh per coin id and reports pickups.
    // -------------------------------------------------------------------------

    /** addCoin — Render a coin the server spawned. Ignores duplicate ids. */
    addCoin(id, x, z, value = 1) {
        if (this.coins.has(id)) return;

        const geo = new THREE.CylinderGeometry(0.3, 0.3, 0.08, 12);
        const mat = new THREE.MeshStandardMaterial({
            color: 0xffd700, emissive: 0xffaa00, emissiveIntensity: 0.4,
            metalness: 0.9, roughness: 0.2, transparent: true, opacity: 1
        });
        const coin = new THREE.Mesh(geo, mat);
        coin.position.set(x, 0.5, z);
        coin.rotation.x = Math.PI / 2;
        coin.userData = {
            value,
            y0:        0.5,
            age:       Math.random() * Math.PI * 2, // desync the bob/pulse
            spinSpeed: 3 + Math.random() * 3
        };

        this.scene.add(coin);
        this.coins.set(id, coin);
    }

    /** removeCoin — Despawn a single coin by id (collected or expired). */
    removeCoin(id) {
        const coin = this.coins.get(id);
        if (!coin) return;
        this.scene.remove(coin);
        coin.geometry.dispose();
        coin.material.dispose();
        this.coins.delete(id);
    }

    /** removeCoins — Despawn a batch of coins by id. */
    removeCoins(ids) {
        ids.forEach(id => this.removeCoin(id));
    }

    /** clearAllCoins — Drop every coin (e.g. on a new round). */
    clearAllCoins() {
        this.removeCoins(Array.from(this.coins.keys()));
    }

    /**
     * getCollectibleCoinId — Nearest coin id within `radius` of the player,
     * or null. Used by the local player to decide when to claim a coin.
     */
    getCollectibleCoinId(playerPos, radius = 3) {
        const r2 = radius * radius;
        let bestId = null;
        let bestD2 = r2;
        for (const [id, coin] of this.coins) {
            const dx = playerPos.x - coin.position.x;
            const dz = playerPos.z - coin.position.z;
            const d2 = dx * dx + dz * dz;
            if (d2 < bestD2) { bestD2 = d2; bestId = id; }
        }
        return bestId;
    }

    // -------------------------------------------------------------------------
    // Update — called every frame
    // -------------------------------------------------------------------------

    update(delta) {
        const dt = Math.min(delta, 0.05);
        for (let i = 0; i < MAX_PARTICLES; i++) {
            const l = i * 4;
            if (!this._life[i]) continue;
            this._age[i] += dt;
            const t = this._age[i] / this._life[i], k = KIND[this._kind[i]], p = i * 3;
            if (t >= 1) { this._life[i] = 0; this._look[l] = this._look[l + 1] = 0; continue; }

            const slow = Math.max(0, 1 - k.drag * dt);
            this._vel[p] *= slow; this._vel[p + 2] *= slow;
            this._vel[p + 1] = this._vel[p + 1] * slow - k.fall * dt;
            for (let a = 0; a < 3; a++) this._positions[p + a] += this._vel[p + a] * dt;
            if (this._positions[p + 1] < 0.08 && k.fall > 1) { this._positions[p + 1] = 0.08; this._vel[p + 1] *= -0.3; }

            this._look[l] = (k.from + (k.to - k.from) * Math.sqrt(t)) * this._scale[i];
            this._look[l + 1] = k.alpha * Math.min(1, t * 12) * (1 - t) ** (k.glow ? 0.8 : 1.4);
            this._look[l + 2] = k.glow * (1 - t * 0.7);
        }
        for (const a of ['position', 'tint', 'look']) this._points.geometry.attributes[a].needsUpdate = true;

        // Animate coins: gentle bob, spin, and emissive pulse. Positions are
        // owned by the server; spawn/removal come in over the network.
        for (const coin of this.coins.values()) {
            coin.userData.age += dt;
            coin.rotation.z += coin.userData.spinSpeed * dt;
            coin.position.y = coin.userData.y0 + 0.15 + Math.sin(coin.userData.age * 3) * 0.15;
            coin.material.emissiveIntensity = 0.3 + Math.sin(coin.userData.age * 4) * 0.15;
        }

        // Animate blast shockwaves: expand the ring, fade it and the light out.
        for (let i = this._blasts.length - 1; i >= 0; i--) {
            const b = this._blasts[i];
            b.age += dt;
            const t = b.age / b.life;
            if (t >= 1) {
                this.scene.remove(b.ring);
                b.ring.geometry.dispose();
                b.ring.material.dispose();
                if (b.light) b.light.intensity = 0;
                this._blasts.splice(i, 1);
                continue;
            }
            const s = 1 + Math.sqrt(t) * (b.size - 1);
            b.ring.scale.set(s, s, s);
            b.ring.material.opacity = b.strong * (1 - t) ** (b.light ? 2 : 1);
            if (b.light) b.light.intensity = 7 * (1 - t);
        }

    }

    destroy() {
        this.scene.remove(this._points);
        this._points.geometry.dispose();
        this._points.material.dispose();
        this.coins.forEach(c => {
            this.scene.remove(c);
            c.geometry.dispose();
            c.material.dispose();
        });
        this.coins.clear();

        this._blasts.forEach(b => {
            this.scene.remove(b.ring);
            b.ring.geometry.dispose();
            b.ring.material.dispose();
            if (b.light) b.light.intensity = 0;
        });
        this._blasts = [];
    }
}
