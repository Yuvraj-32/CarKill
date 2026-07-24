// ============================================================================
// Particles.js — Pooled GPU point-sprite particle system (single draw call)
// ============================================================================
import * as THREE from 'three';

const MAX_PARTICLES   = 800;  // absolute hard cap — all types combined
const MAX_COINS       = 30;   // coins use separate mesh array (need physics/collect)

// ---- Particle types ----
const TYPE_COLLISION  = 0;
const TYPE_DUST       = 1;
const TYPE_EXHAUST    = 2;
const TYPE_EXPLOSION  = 3;

export class ParticleSystem {
    constructor(scene) {
        this.scene = scene;

        // ---- GPU point sprites ----
        this._positions  = new Float32Array(MAX_PARTICLES * 3);
        this._colors     = new Float32Array(MAX_PARTICLES * 3);
        this._sizes      = new Float32Array(MAX_PARTICLES);
        this._alphas     = new Float32Array(MAX_PARTICLES);  // for shader

        // CPU-side state (no per-particle mesh objects)
        this._vx = new Float32Array(MAX_PARTICLES);
        this._vy = new Float32Array(MAX_PARTICLES);
        this._vz = new Float32Array(MAX_PARTICLES);
        this._age      = new Float32Array(MAX_PARTICLES);
        this._lifetime = new Float32Array(MAX_PARTICLES);
        this._active   = new Uint8Array(MAX_PARTICLES);       // 0=free, 1=active
        this._type     = new Uint8Array(MAX_PARTICLES);
        this._count    = 0; // next-free hint

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(this._positions, 3));
        geo.setAttribute('color',    new THREE.BufferAttribute(this._colors,    3));
        geo.setAttribute('size',     new THREE.BufferAttribute(this._sizes,     1));

        const mat = new THREE.PointsMaterial({
            size: 0.5,
            vertexColors: true,
            transparent: true,
            opacity: 1,
            depthWrite: false,
            sizeAttenuation: true,
        });

        this._points = new THREE.Points(geo, mat);
        this._points.frustumCulled = false;
        scene.add(this._points);

        // ---- Coins: server-authoritative. Keyed by the server's coin id;
        //      the client only renders/animates them and reports pickups. ----
        this.coins = new Map(); // id -> THREE.Mesh

        // ---- Blast shockwaves (expanding ring + flash light) ----
        this._blasts = []; // { ring, light, age, life }
    }

    // -------------------------------------------------------------------------
    // Internal helpers
    // -------------------------------------------------------------------------

    _alloc() {
        // Find a free slot — linear scan with wrap
        const n = MAX_PARTICLES;
        for (let i = 0; i < n; i++) {
            const idx = (this._count + i) % n;
            if (!this._active[idx]) {
                this._count = (idx + 1) % n;
                return idx;
            }
        }
        return -1; // pool full, drop particle
    }

    _spawn(x, y, z, vx, vy, vz, r, g, b, size, lifetime, type) {
        const i = this._alloc();
        if (i < 0) return;
        this._active[i]   = 1;
        this._type[i]     = type;
        this._age[i]      = 0;
        this._lifetime[i] = lifetime;
        this._positions[i*3]   = x;
        this._positions[i*3+1] = y;
        this._positions[i*3+2] = z;
        this._vx[i] = vx; this._vy[i] = vy; this._vz[i] = vz;
        this._colors[i*3]   = r;
        this._colors[i*3+1] = g;
        this._colors[i*3+2] = b;
        this._sizes[i] = size;
        this._alphas[i] = 1;
    }

    // -------------------------------------------------------------------------
    // Public spawn API — matches original interface
    // -------------------------------------------------------------------------

    spawnCollision(position, intensity = 1) {
        const count = Math.floor(8 + intensity * 6);
        for (let i = 0; i < count; i++) {
            const colors = [[1,0.4,0],[1,0.7,0],[1,0.2,0],[1,1,0],[1,0.55,0]];
            const [r,g,b] = colors[Math.floor(Math.random() * colors.length)];
            const speed = 3 + Math.random() * 7 * intensity;
            this._spawn(
                position.x + (Math.random()-0.5)*1.5,
                position.y + 0.5 + Math.random()*0.5,
                position.z + (Math.random()-0.5)*1.5,
                (Math.random()-0.5)*speed, Math.random()*speed*0.7+2, (Math.random()-0.5)*speed,
                r, g, b,
                0.5 + Math.random()*0.5,
                0.1 + Math.random()*0.15, // IMMEDIATELY: 0.1-0.25s
                TYPE_COLLISION
            );
        }
    }

    spawnDust(position, _direction, speed) {
        if (speed < 15) return;
        for (let i = 0; i < 2; i++) {
            const g = 0.45 + Math.random()*0.2;
            this._spawn(
                position.x + (Math.random()-0.5)*0.8,
                0.15,
                position.z + (Math.random()-0.5)*0.8,
                (Math.random()-0.5)*3, Math.random()*2.5+0.8, (Math.random()-0.5)*3,
                g, g, g,
                0.4 + Math.random()*0.3,
                0.18 + Math.random()*0.12,  // SHORT: 0.18-0.3s
                TYPE_DUST
            );
        }
    }

    spawnExhaustSmoke(position, scale = 1) {
        const gray = 0.05 + Math.random()*0.08;
        this._spawn(
            position.x + (Math.random()-0.5)*0.1,
            position.y + (Math.random()-0.5)*0.1,
            position.z + (Math.random()-0.5)*0.1,
            (Math.random()-0.5)*0.6, 2.5+Math.random()*2.0, (Math.random()-0.5)*0.6, // faster upward
            gray, gray, gray,
            (0.5 + Math.random()*0.4) * scale,
            0.05 + Math.random()*0.05,  // IMMEDIATELY: 0.05-0.1s
            TYPE_EXHAUST
        );
    }

    spawnExplosion(position, scale = 1) {
        const expColors = [[1,0.13,0],[1,0.33,0],[1,0.53,0],[1,0.8,0],[1,1,0],[0.65,0,0],[1,0.65,0]];
        // Fire particles
        const fireCount = Math.floor(35 * scale);
        for (let i = 0; i < fireCount; i++) {
            const [r,g,b] = expColors[Math.floor(Math.random() * expColors.length)];
            const speed = (5 + Math.random()*15) * scale;
            this._spawn(
                position.x + (Math.random()-0.5)*2*scale,
                position.y + 0.5 + Math.random()*1,
                position.z + (Math.random()-0.5)*2*scale,
                (Math.random()-0.5)*speed, Math.random()*speed*0.8+4, (Math.random()-0.5)*speed,
                r, g, b,
                0.6 + Math.random()*0.7,
                0.15 + Math.random()*0.15, // IMMEDIATELY: 0.15-0.3s
                TYPE_EXPLOSION
            );
        }
        // Smoke
        const smokeCount = Math.floor(12 * scale);
        for (let i = 0; i < smokeCount; i++) {
            const gv = 0.25 + Math.random()*0.15;
            const speed2 = (2 + Math.random()*4) * scale;
            this._spawn(
                position.x + (Math.random()-0.5)*2*scale,
                position.y + 0.8,
                position.z + (Math.random()-0.5)*2*scale,
                (Math.random()-0.5)*speed2, 1+Math.random()*3, (Math.random()-0.5)*speed2,
                gv, gv, gv,
                0.9 + Math.random()*0.6,
                0.2 + Math.random()*0.15, // IMMEDIATELY: 0.2-0.35s
                TYPE_EXHAUST
            );
        }
    }

    /**
     * spawnBlast — A dramatic explosion for hazard deaths: a big fireball,
     * flung debris, an expanding ground shockwave ring, and a brief flash of
     * light. Used when a vehicle is destroyed by a pit or the river.
     */
    spawnBlast(position, scale = 1.8) {
        // Core fireball + smoke
        this.spawnExplosion(position, scale);

        // Flung debris — dark chunks arcing outward
        const debrisCount = Math.floor(14 * scale);
        for (let i = 0; i < debrisCount; i++) {
            const speed = (6 + Math.random()*14) * scale;
            const c = 0.12 + Math.random()*0.1;
            this._spawn(
                position.x, (position.y || 0.5) + 0.3, position.z,
                (Math.random()-0.5)*speed, Math.random()*speed*0.6+7, (Math.random()-0.5)*speed,
                c, c*0.75, c*0.55,
                0.4 + Math.random()*0.4,
                0.45 + Math.random()*0.3,
                TYPE_EXPLOSION
            );
        }

        // Ground shockwave ring
        const ringGeo = new THREE.RingGeometry(0.5, 0.9, 32);
        const ringMat = new THREE.MeshBasicMaterial({
            color: 0xffcc55, transparent: true, opacity: 0.85,
            side: THREE.DoubleSide, depthWrite: false
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(position.x, 0.15, position.z);
        this.scene.add(ring);

        // Brief flash of light
        const light = new THREE.PointLight(0xff8822, 7, 45);
        light.position.set(position.x, 2.5, position.z);
        this.scene.add(light);

        this._blasts.push({ ring, light, age: 0, life: 0.6 });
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
        let needsUpdate = false;

        for (let i = 0; i < MAX_PARTICLES; i++) {
            if (!this._active[i]) {
                // Make sure dead particles are invisible (position them far away)
                this._sizes[i] = 0;
                this._positions[i*3+1] = -9999;
                continue;
            }

            this._age[i] += dt;
            const t  = this._age[i] / this._lifetime[i];

            if (t >= 1) {
                this._active[i] = 0;
                this._sizes[i]  = 0;
                this._positions[i*3+1] = -9999;
                needsUpdate = true;
                continue;
            }

            // Move
            this._positions[i*3]   += this._vx[i] * dt;
            this._positions[i*3+1] += this._vy[i] * dt;
            this._positions[i*3+2] += this._vz[i] * dt;

            // Gravity (exhaust rises fast then falls, others fall)
            if (this._type[i] === TYPE_EXHAUST) {
                this._vy[i] -= 4 * dt; // buoyancy loss — smoke slows as it rises
            } else {
                this._vy[i] -= 15 * dt;
            }

            // Bounce off ground
            if (this._positions[i*3+1] < 0.05) {
                this._positions[i*3+1] = 0.05;
                this._vy[i] *= -0.25;
            }

            // Squared fade — particles vanish sharply at end, not a slow linear linger
            const fade = 1 - t * t;
            this._sizes[i] = fade * (this._type[i] === TYPE_DUST || this._type[i] === TYPE_EXHAUST ? 0.7 : 0.5);

            needsUpdate = true;
        }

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
                this.scene.remove(b.light);
                this._blasts.splice(i, 1);
                continue;
            }
            const s = 1 + t * 20;
            b.ring.scale.set(s, s, s);
            b.ring.material.opacity = 0.85 * (1 - t);
            b.light.intensity = 7 * (1 - t);
        }

        if (needsUpdate) {
            this._points.geometry.attributes.position.needsUpdate = true;
            this._points.geometry.attributes.color.needsUpdate    = true;
            this._points.geometry.attributes.size.needsUpdate     = true;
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
            this.scene.remove(b.light);
        });
        this._blasts = [];
    }
}
