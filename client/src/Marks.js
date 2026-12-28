// ============================================================================
// Marks.js — What a fight leaves on the ground: tyre marks and scorched patches.
// Both are rings of fixed size (the oldest is reused) and one draw call each.
// They fade by themselves, in the shader.
// ============================================================================
import * as THREE from 'three';

const PIECES = 1600, SCORCHES = 24;             // a piece of tyre mark is ~0.4 m long
const SKID_SECONDS = 26, SCORCH_SECONDS = 75;
const decal = (vertexShader, fragmentShader, extra) => new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0x0d0a08) } }, vertexShader, fragmentShader,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, ...extra
});
const FAR = 'exp(-vFar * vFar * .00022)';       // gone in the haze by ~120 m

export class Marks {
    constructor(scene) {
        this.scene = scene;
        this._next = 0; this._scorch = 0; this._trails = new Map();     // car → its four wheels' last edge

        const geo = this._geo = new THREE.BufferGeometry(), n = PIECES * 4, idx = new Uint16Array(PIECES * 6);
        for (let i = 0; i < PIECES; i++) idx.set([0, 1, 2, 2, 1, 3].map(k => k + i * 4), i * 6);
        const buffer = (size) => new THREE.BufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('position', buffer(3)); geo.setAttribute('look', buffer(3));          // look: across the tyre −1 … 1, strength, when
        geo.setIndex(new THREE.BufferAttribute(idx, 1));
        this.skids = new THREE.Mesh(geo, decal(
            `attribute vec3 look; varying vec3 vLook; varying float vFar; uniform float uTime;
             void main() { vLook = look; vec4 p = modelViewMatrix * vec4(position, 1.); vFar = length(p.xyz); gl_Position = projectionMatrix * p; }`,
            `uniform vec3 uColor; uniform float uTime; varying vec3 vLook; varying float vFar;
             void main() { float x = abs(vLook.x), age = (uTime - vLook.z) / ${SKID_SECONDS.toFixed(1)};
                 float a = vLook.y * smoothstep(1., .72, x) * (.72 + .28 * cos(vLook.x * 14.)) * smoothstep(1., .55, age) * ${FAR};
                 if (a < .01) discard; gl_FragColor = vec4(uColor, a);
                 #include <colorspace_fragment>
             }`));

        this._when = new THREE.InstancedBufferAttribute(new Float32Array(SCORCHES).fill(-1e4), 1);
        const plane = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2); plane.setAttribute('when', this._when);
        this.scorches = new THREE.InstancedMesh(plane, decal(
            `attribute float when; varying vec2 vP; varying float vFar, vAge, vSeed; uniform float uTime;
             void main() { vP = position.xz; vAge = (uTime - when) / ${SCORCH_SECONDS.toFixed(1)}; vSeed = fract(when * 7.13) * 40.; vec4 p = modelViewMatrix * instanceMatrix * vec4(position, 1.); vFar = length(p.xyz); gl_Position = projectionMatrix * p; }`,
            `uniform vec3 uColor; varying vec2 vP; varying float vFar, vAge, vSeed;
             float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + vSeed) * 43758.5453); }
             float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
             void main() { float r = length(vP), rough = n(vP * 5. + 9.) * .6 + n(vP * 13. + 9.) * .4, rays = n(vec2(atan(vP.y, vP.x) * 4., 3.));
                 float a = smoothstep(1., .15, r + (rough - .5) * .5 + (rays - .5) * .35) * smoothstep(1., .9, r) * (.62 + rough * .45) * smoothstep(1., .6, vAge) * ${FAR};
                 if (a < .01) discard; gl_FragColor = vec4(uColor, min(a, .92));
                 #include <colorspace_fragment>
             }`), SCORCHES);
        this.scorches.instanceMatrix.array.fill(0);
        for (const m of [this.skids, this.scorches]) { m.frustumCulled = false; m.renderOrder = 1; scene.add(m); }
        this.scorches.renderOrder = 0;
    }

    /** Colour of rubber on this map's ground. */
    setTint(hex) { this.skids.material.uniforms.uColor.value.set(hex); this.scorches.material.uniforms.uColor.value.set(0x080605); }

    /** One wheel is sliding at (x, z), `wide` metres of tyre, strength 0 … 1. Call every frame; strength 0 lifts the wheel. */
    skid(car, wheel, x, z, wide, strength) {
        let trail = this._trails.get(car);
        if (!trail) this._trails.set(car, trail = []);
        const last = trail[wheel];
        if (strength <= 0) { trail[wheel] = null; return; }
        if (!last) { trail[wheel] = { x, z, k: 0 }; return; }
        const dx = x - last.x, dz = z - last.z, d = Math.hypot(dx, dz);
        if (d < 0.4) return;
        if (d > 4) { trail[wheel] = { x, z, k: 0 }; return; }               // respawned or corrected: no line across the map
        const nx = -dz / d * wide / 2, nz = dx / d * wide / 2, i = this._next, now = this.time;
        this._next = (i + 1) % PIECES;
        const edge = [x + nx, z + nz, x - nx, z - nz], from = last.edge ?? [last.x + nx, last.z + nz, last.x - nx, last.z - nz];
        const { position: p, look: l } = this._geo.attributes, y = 0.026;
        p.array.set([from[0], y, from[1], from[2], y, from[3], edge[0], y, edge[1], edge[2], y, edge[3]], i * 12);
        l.array.set([1, last.k, now, -1, last.k, now, 1, strength, now, -1, strength, now], i * 12);
        for (const a of [p, l]) { a.addUpdateRange(i * 12, 12); a.needsUpdate = true; }
        trail[wheel] = { x, z, k: strength, edge };
    }

    /** Something burnt here. */
    scorch(x, z, radius) {
        const i = this._scorch; this._scorch = (i + 1) % SCORCHES;
        this.scorches.setMatrixAt(i, new THREE.Matrix4().makeRotationY(Math.random() * 6.28).scale(new THREE.Vector3(radius, 1, radius)).setPosition(x, 0.022, z));
        this._when.setX(i, this.time);
        this.scorches.instanceMatrix.needsUpdate = this._when.needsUpdate = true;
    }

    get time() { return this.skids.material.uniforms.uTime.value; }
    update(delta) { this.skids.material.uniforms.uTime.value += delta; this.scorches.material.uniforms.uTime.value += delta; }
    forget(car) { this._trails.delete(car); }

    /** A new map. */
    clear() {
        const { look } = this._geo.attributes;
        look.array.fill(0); look.clearUpdateRanges(); look.needsUpdate = true;
        this._when.array.fill(-1e4); this._when.needsUpdate = true; this._trails.clear();
    }
}
