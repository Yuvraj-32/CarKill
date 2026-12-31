// ============================================================================
// Celebration.js — What goes round the winner's vehicle at the end of a round:
// confetti, stars, fireworks, fire or lightning. Bought looks (shared/looks.mjs).
// The beats in there drive the sound (AudioManager.playWin), the bursts here and
// the glow of the car, so all three always happen together.
// ============================================================================
import * as THREE from 'three';

const TAU = Math.PI * 2, rnd = (a, b) => a + Math.random() * (b - a), any = (l) => l[Math.floor(Math.random() * l.length)];
const ringGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
const starGeo = (() => {
    const s = new THREE.Shape();
    for (let i = 0; i < 10; i++) { const a = i / 10 * TAU, r = i % 2 ? 0.17 : 0.4; s[i ? 'lineTo' : 'moveTo'](Math.sin(a) * r, Math.cos(a) * r); }
    return new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: false }).translate(0, 0, -0.05);
})();
const starMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.15, 0.55, 0.02), fog: false });

/** The same colour, no brighter than paint: too much light turns every colour white. */
const pure = (c) => { const k = Math.max(c.r, c.g, c.b), low = Math.min(c.r, c.g, c.b) * 0.8; return new THREE.Color((c.r - low) / (k - low), (c.g - low) / (k - low), (c.b - low) / (k - low)); };

export class Celebration {
    /** @param fx ParticleSystem   @param look a row of LOOKS.win   @param glow the uniform that lights the car up */
    constructor(scene, fx, spec, look, glow) {
        Object.assign(this, { scene, fx, look, glow }); this.time = 0; this._due = 0;
        this.radius = Math.hypot(spec.bodyL, spec.bodyW) / 2 + 0.9; this.high = 0.36 + spec.bodyH + spec.cabinH;
        this.at = new THREE.Vector3(); this.v = new THREE.Vector3(); this.first = true;
        this.colors = look.colors.map(c => new THREE.Color(...c));
        this.group = new THREE.Group(); scene.add(this.group);
        this.ring = new THREE.Mesh(ringGeo, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: { value: 0 }, uBeat: { value: 0 }, uA: { value: pure(this.colors[0]) }, uB: { value: pure(this.colors[1]) } },
            vertexShader: 'varying vec2 vP; void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
            fragmentShader: `uniform float uTime, uBeat; uniform vec3 uA, uB; varying vec2 vP; void main() { float r = length(vP), a = atan(vP.y, vP.x), dash = smoothstep(.25, .35, abs(fract(a * 1.9099 + uTime * .5) - .5) * 2.);
                float line = smoothstep(.05, .02, abs(r - .84)) * dash + smoothstep(.03, .01, abs(r - .73)), wash = smoothstep(1., .3, r) * (.12 + .30 * uBeat);
                gl_FragColor = vec4(mix(uA, uB, smoothstep(-.25, .25, sin(a * 2. - uTime * 2.))) * (.75 + .5 * uBeat), clamp(line * (.6 + .4 * uBeat) + wash, 0., 1.)); \n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n }` }));
        this.ring.renderOrder = 2; this.ring.position.y = 0.09; this.group.add(this.ring);
        this.stars = look.effect === 'stars' ? Array.from({ length: 6 }, () => { const m = new THREE.Mesh(starGeo, starMat); this.group.add(m); return m; }) : [];
    }

    /** 0 … 1: how fresh the last beat is. */
    _beat() {
        const t = this.time % this.look.every; let b = 0;
        for (const h of this.look.beats) if (t >= h) b = Math.max(b, Math.exp(-(t - h) * 4.5));
        return b;
    }

    /** p: where the vehicle stands now. */
    update(dt, p) {
        const { look, v } = this, before = this.time % look.every;
        if (dt > 0) { if (!this.first) { const k = 1 - Math.exp(-dt * 12); v.x += ((p.x - this.at.x) / dt - v.x) * k; v.z += ((p.z - this.at.z) / dt - v.z) * k; if (v.length() > 90) v.set(0, 0, 0); } this.first = false; }
        this.at.copy(p); this.time += dt;
        const beat = this._beat(), t = this.time, now = t % look.every;
        this.group.position.copy(p);
        this.ring.scale.setScalar(this.radius * (1.35 + 0.18 * beat)); this.ring.material.uniforms.uTime.value = t; this.ring.material.uniforms.uBeat.value = beat;
        this.glow.value.copy(this.ring.material.uniforms.uA.value).lerp(this.ring.material.uniforms.uB.value, 0.5 + 0.5 * Math.sin(t * 2)).multiplyScalar(0.7 + 2.6 * beat);
        for (const h of look.beats) if (now < before ? h > before || h <= now : h > before && h <= now || t === dt && h === 0) this[`_${look.effect}Burst`]();
        this._due += dt * 60;                                       // the same amount at any frame rate
        const n = Math.min(4, Math.floor(this._due)); this._due -= Math.floor(this._due);
        this[`_${look.effect}`](t, n);
    }

    /** One of n things circling the car: its place, seen from the car. */
    _round(i, n, speed, y, r = this.radius) { const a = this.time * speed + i / n * TAU; return [Math.cos(a) * r, y, Math.sin(a) * r]; }
    /** A particle at a place seen from the car, moving along with it. */
    _put(kind, [x, y, z], [vx, vy, vz], tint, life, size, along = 0.9) { this.fx.emit(kind, this.at.x + x, this.at.y + y, this.at.z + z, this.v.x * along + vx, vy, this.v.z * along + vz, tint, life, size); }
    _tint() { const c = any(this.colors); return [c.r, c.g, c.b]; }

    // ---- Confetti: three streamers winding round, paper guns on the beat
    _confetti(t, n) { for (; n > 0; n--) for (let i = 0; i < 3; i++) { const p = this._round(i, 3, 3.2, 1.6 + 1.1 * Math.sin(t * 2 + i * 2.1)); this._put('bit', p, [p[0] * 0.5 + rnd(-1, 1), rnd(1.5, 4), p[2] * 0.5 + rnd(-1, 1)], this._tint(), rnd(0.6, 1.1), 0.75); } }
    _confettiBurst() { for (let i = 0; i < 48; i++) { const a = Math.floor(i / 12) / 4 * TAU + this.time * 3.2 + rnd(-0.25, 0.25), s = rnd(1, 5); this._put('bit', [Math.cos(a) * this.radius, 0.4, Math.sin(a) * this.radius], [-Math.cos(a) * s, rnd(8, 14), -Math.sin(a) * s], this._tint(), rnd(1, 1.7), 1.1); } }

    // ---- Stars: a crown of golden stars with glittering tails
    _stars(t, n) {
        this.stars.forEach((m, i) => { const p = this._round(i, 6, 2.1, this.high * 0.55 + 0.9 + 0.55 * Math.sin(t * 2.6 + i * TAU / 3)); m.position.set(...p); m.rotation.y = t * 4 + i; m.scale.setScalar(1.15 + 0.5 * this._beat()); for (let k = 0; k < n; k++) if (Math.random() < 0.4) this._put('bit', p, [rnd(-0.5, 0.5), rnd(0, 1.2), rnd(-0.5, 0.5)], this._tint(), rnd(0.35, 0.7), 0.6); });
    }
    _starsBurst() { for (let i = 0; i < 24; i++) { const a = i / 24 * TAU; this._put('bit', [Math.cos(a) * this.radius, 0.6, Math.sin(a) * this.radius], [Math.cos(a) * 3, rnd(4, 8), Math.sin(a) * 3], this._tint(), rnd(0.6, 1), 1); } }

    // ---- Fireworks: rockets race round the car, others burst above it
    _fireworks(t, n) { for (; n > 0; n--) for (let i = 0; i < 3; i++) { const p = this._round(i, 3, 4.2, 1.2 + 0.7 * Math.sin(t * 3 + i * 2)); this._put('flame', p, [rnd(-0.4, 0.4), rnd(-0.6, 0.6), rnd(-0.4, 0.4)], [3, 2.2, 0.9], rnd(0.15, 0.3), 0.45); if (Math.random() < 0.35) this._put('spark', p, [rnd(-2, 2), rnd(0, 3), rnd(-2, 2)], [1, 0.7, 0.3], rnd(0.2, 0.5), 1); } }
    _fireworksBurst() {
        const a = this.time * 2.4, x = Math.cos(a) * rnd(2.5, 5), z = Math.sin(a) * rnd(2.5, 5), y = rnd(5, 8), tint = this._tint(), second = this._tint();
        for (let i = 0; i < 12; i++) this._put('flame', [x * i / 12, 1 + (y - 1) * i / 12, z * i / 12], [0, 1, 0], [3, 2, 0.8], 0.12 + i * 0.02, 0.4);
        for (let i = 0; i < 60; i++) { const u = rnd(-1, 1), b = rnd(0, TAU), s = Math.sqrt(1 - u * u), k = rnd(6, 9); this._put('flame', [x, y, z], [s * Math.cos(b) * k, u * k, s * Math.sin(b) * k], i % 3 ? tint : second, rnd(0.5, 0.95), 0.42); }
    }

    // ---- Fire storm: a whirl of flames climbing round the car
    _fire(t, n) { for (; n > 0; n--) for (let i = 0; i < 4; i++) { const up = (t * 0.7 + i / 4) % 1, p = this._round(i, 4, 4.6, 0.2 + up * 3.6, this.radius * (1.05 - 0.25 * up)); this._put('flame', p, [-p[2] * 0.8, rnd(1, 2.5), p[0] * 0.8], [3, rnd(0.5, 1.5), 0.05], rnd(0.22, 0.42), 0.85); } }
    _fireBurst() { for (let i = 0; i < 44; i++) { const a = i / 44 * TAU, c = Math.cos(a), s = Math.sin(a), k = this.radius * 1.1; this._put('flame', [c * k, 0.2, s * k], [c * 1.5 - s * 3, rnd(5, 11), s * 1.5 + c * 3], [3, rnd(0.4, 1.6), 0.05], rnd(0.3, 0.55), 1.3); } }

    // ---- Thunder: three crackling balls joined by lightning, and bolts from the sky
    _bolt(a, b, points, size, life, wild) {
        const bends = Array.from({ length: 9 }, (_, i) => [0, 1, 2].map(j => a[j] + (b[j] - a[j]) * i / 8 + (i % 8 ? rnd(-wild, wild) : 0)));        // straight pieces between sharp bends
        for (let i = 0; i <= points; i++) { const k = Math.min(7.999, i / points * 8), n = Math.floor(k); this._put('flame', [0, 1, 2].map(j => bends[n][j] + (bends[n + 1][j] - bends[n][j]) * (k - n)), [0, 0, 0], i % 4 ? [1.1, 1.8, 3.4] : [3, 3, 3.4], life, size, 1); }
    }
    _thunder(t, n) {
        if (!n) return;
        const balls = [0, 1, 2].map(i => this._round(i, 3, 2.8, 1.5 + 0.6 * Math.sin(t * 3 + i * 2)));
        for (const p of balls) { this._put('flame', p, [0, 0, 0], [0.7, 0.9, 3.4], 0.12, 1.3, 1); this._put('flame', p, [0, 0, 0], [3, 3, 3.4], 0.09, 0.6, 1); }
        if ((this._arc = (this._arc ?? 0) + n) > 6) { this._arc = 0; const i = Math.floor(Math.random() * 3); this._bolt(balls[i], balls[(i + 1) % 3], 34, 0.34, 0.12, 0.5); }
    }
    _thunderBurst() {
        const a = rnd(0, TAU), k = this.radius + 0.8, foot = [Math.cos(a) * k, 0.1, Math.sin(a) * k];
        this._bolt([foot[0] + rnd(-3, 3), 13, foot[2] + rnd(-3, 3)], foot, 110, 0.75, 0.3, 0.9);
        for (let i = 0; i < 22; i++) this._put('spark', foot, [rnd(-7, 7), rnd(3, 10), rnd(-7, 7)], [0.6, 0.8, 1], rnd(0.3, 0.7), 1.2);
    }

    destroy() { this.glow.value.setRGB(0, 0, 0); this.scene.remove(this.group); this.ring.material.dispose(); }
}
