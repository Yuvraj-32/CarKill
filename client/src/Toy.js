// ============================================================================
// Toy.js — What only TOY LAND has: a studded baseplate with smooth roads, a river
// of loose blue pieces, lava bricks, brick hills, a castle wall, clouds and rainbows.
// Models come from blender/toy.py; the studs on the ground are drawn by a shader, so
// 90,000 of them cost no more than a flat floor. 1 stud = 1 metre.
// ============================================================================
import * as THREE from 'three';
import { ARENA_SIZE as S, HALF, RIVER, BRIDGES, RAMPS, CITY, CRATES, createSeededRng } from '../../shared/layout.mjs';
import { vehicleGeometry } from './Models.js';

const GREENS = ['#2f9e44', '#58b83c', '#1f7f3a', '#86c232'], BRIGHT = ['#e03131', '#1971c2', '#fcc419', '#2f9e44', '#f76707', '#f1f3f5', '#9c36b5', '#e64980'];
const color = (hex) => new THREE.Color(hex);

/** Shiny plastic with the colours of the model; only its 'Paint' parts take the colour of each copy (or `paint`). */
export function plastic(paint = null) {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0 });
    m.onBeforeCompile = (s) => {
        s.uniforms.uPaint = { value: color(paint ?? '#ffffff') };
        s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 surf; uniform vec3 uPaint;')
            .replace('#include <color_vertex>', `vColor = vec3(color) * mix(vec3(1.), uPaint, surf.w);
                #ifdef USE_INSTANCING_COLOR
                    vColor *= mix(vec3(1.), instanceColor.rgb, surf.w);
                #endif`);
    };
    m.customProgramCacheKey = () => 'plastic';
    return m;
}

export class Toy {
    constructor(world, seed) {
        this.w = world;
        this.rng = createSeededRng((seed ^ 0x70b1c5) >>> 0);
        this.uTime = { value: 0 };
        this.mat = plastic();
        this.clouds = [];
    }
    build() { this.ground(); this.river(); this.pits(); this.obstacles(); this.trees(); this.bridges(); this.ramps(); this.walls(); this.scatter(); }
    _pick(list) { return list[Math.floor(this.rng() * list.length)]; }
    _put(name, items, options) { this.w._scatter(vehicleGeometry(name), this.mat, items.map(i => ({ y: 0, rotY: 0, sx: i.k ?? 1, sy: i.ky ?? i.k ?? 1, sz: i.k ?? 1, tint: 1, ...i })), options); }

    // ========================================================================
    // Ground
    // ========================================================================

    /** What colour every plate has, 4 pixels to a metre. */
    _plan() {
        const N = 1200, k = N / S, c = document.createElement('canvas'), g = c.getContext('2d'), rng = this.rng; c.width = c.height = N;
        const rect = (x1, x2, z1, z2, f) => { g.fillStyle = f; g.fillRect(x1 * k, z1 * k, (x2 - x1) * k, (z2 - z1) * k); };
        rect(0, S, 0, S, '#3aa648');
        for (let i = 0; i < 95; i++) {                                      // plates in other colours, mostly green
            const w = 4 * (1 + Math.floor(rng() * 6)), d = 4 * (1 + Math.floor(rng() * 6)), x = 4 * Math.floor(rng() * S / 4), z = 4 * Math.floor(rng() * S / 4);
            rect(x, x + w, z, z + d, this._pick(['#2f9440', '#2f9440', '#49b34f', '#49b34f', '#63bd45', '#d9b45f', '#2b8fc9']));
        }
        for (const { x, z, radius: r } of this.w.layout.boulders) rect(x - Math.ceil(r) - 1, x + Math.ceil(r) + 1, z - Math.ceil(r) - 1, z + Math.ceil(r) + 1, '#d9b45f');
        const R = CITY.roadW / 2, road = '#595f68', kerb = '#c9ced6', white = '#f4f5f7';
        for (const x of CITY.avenues) rect(x - R - 1, x + R + 1, 0, S, kerb);
        for (const z of CITY.streets) rect(0, S, z - R - 1, z + R + 1, kerb);
        for (const x of CITY.avenues) rect(x - R, x + R, 0, S, road);
        for (const z of CITY.streets) rect(0, S, z - R, z + R, road);
        for (const x of CITY.avenues) for (let z = 3; z < S; z += 8) if (CITY.streets.every(s => Math.abs(z + 2 - s) > R + 6)) rect(x - 0.25, x + 0.25, z, z + 4, white);
        for (const z of CITY.streets) for (let x = 3; x < S; x += 8) if (CITY.avenues.every(a => Math.abs(x + 2 - a) > R + 6)) rect(x, x + 4, z - 0.25, z + 0.25, white);
        for (const x of CITY.avenues) for (const z of CITY.streets) for (let i = -6; i < 6; i += 2) for (const s of [-1, 1]) {      // zebra crossings
            rect(x + i + 0.5, x + i + 1.5, z + s * (R + 2.5) - 1.5, z + s * (R + 2.5) + 1.5, white); rect(x + s * (R + 2.5) - 1.5, x + s * (R + 2.5) + 1.5, z + i + 0.5, z + i + 1.5, white);
        }
        for (const { x, z, w, d } of RAMPS) rect(x - w / 2 - 1, x + w / 2 + 1, z - d / 2 - 5, z + d / 2 + 5, '#f0b429');
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.magFilter = THREE.NearestFilter; t.anisotropy = 4;
        this.w._canvasTextures.push(t);
        return t;
    }

    /** Studs, and the joints between plates. smooth: the roads have none. */
    _studded(o, smooth) {
        const m = new THREE.MeshStandardMaterial({ roughness: 0.38, metalness: 0, ...o }), R = CITY.roadW / 2 + 1, list = (a) => a.map(v => `abs(p - ${v.toFixed(1)})`).reduce((a, b) => `min(${a}, ${b})`);
        m.onBeforeCompile = (s) => {
            s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = position.xz;');
            s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vG;
                float avenue(float p) { return ${list(CITY.avenues)}; } float street(float p) { return ${list(CITY.streets)}; }`)
                .replace('#include <map_fragment>', `#include <map_fragment>
                    vec2 f = fract(vG) - .5; float r = length(f), px = max(fwidth(vG.x), fwidth(vG.y)), near = 1. - smoothstep(.12, .45, px);
                    float flatRoad = ${smooth ? `step(min(avenue(vG.x), street(vG.y)), ${R.toFixed(1)})` : '0.'}, studs = (1. - flatRoad) * near;
                    const vec2 sun = vec2(-.57, -.82);                                                                       // where the light comes from
                    float top = 1. - smoothstep(.29 - px, .29 + px, r), wall = smoothstep(.27, .30, r) * (1. - smoothstep(.31, .34 + px, r));
                    float dark = (1. - smoothstep(.27, .35, length(f + sun * .15))) * (1. - top), lit = dot(f / max(r, .01), sun);
                    diffuseColor.rgb *= 1. + studs * (top * .08 + wall * lit * .32 - dark * .52 - smoothstep(.46, .33, r) * (1. - top) * .15);
                    vec2 q = abs(fract(vG / mix(8., 2., flatRoad) + .5) - .5) * mix(8., 2., flatRoad); float joint = 1. - smoothstep(.02, .035 + px, min(q.x, q.y));
                    diffuseColor.rgb *= 1. - joint * mix(.4, .22, flatRoad) * (1. - smoothstep(.15, .6, px));`)
                .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
                    normal = normalize(normal + (viewMatrix * vec4(f.x, 0., f.y, 0.)).xyz / max(r, .01) * wall * studs * .45);`);
        };
        m.customProgramCacheKey = () => 'studs' + smooth;
        return m;
    }

    /** Flat rectangles [x1, x2, z1, z2] at height y, positions in metres of the world. */
    _flat(list, y, material) {
        const pos = [], uv = [], idx = [];
        list.forEach(([x1, x2, z1, z2], i) => { pos.push(x1, y, z1, x2, y, z1, x2, y, z2, x1, y, z2); uv.push(x1 / S, z1 / S, x2 / S, z1 / S, x2 / S, z2 / S, x1 / S, z2 / S); idx.push(...[0, 2, 1, 0, 3, 2].map(k => k + i * 4)); });
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setIndex(idx);
        const m = new THREE.Mesh(g, material); m.receiveShadow = true;
        return this.w._add(m);
    }

    ground() {
        const { z1, z2 } = RIVER, far = 420;
        this._flat([[0, S, 0, z1], [0, S, z2, S]], 0, this._studded({ map: this._plan() }, true));
        this._flat([[-far, S + far, -far, 0], [-far, S + far, S, S + far], [-far, 0, 0, z1], [-far, 0, z2, S], [S, S + far, 0, z1], [S, S + far, z2, S]], 0, this._studded({ color: 0x3aa648 }, false));
    }

    /** Loose round blue pieces, rocking as if they flowed; the banks are walls of tan bricks. */
    river() {
        const { z1, z2, waterY } = RIVER, far = 420, m = new THREE.MeshStandardMaterial({ color: 0x1c7ed6, roughness: 0.3, metalness: 0 });
        m.onBeforeCompile = (s) => {
            s.uniforms.uTime = this.uTime;
            s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = position.xz;');
            s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vG; uniform float uTime; float h2(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }')
                .replace('#include <map_fragment>', `#include <map_fragment>
                    vec2 p = vG - vec2(uTime * 1.6, 0.), i = floor(p), f = p - i - .5; float r = length(f), id = h2(i), px = max(fwidth(vG.x), fwidth(vG.y)), near = 1. - smoothstep(.12, .5, px);
                    float wave = sin(vG.x * .35 - uTime * 2.2 + sin(vG.y * .5) * 1.4) * .5 + .5;
                    diffuseColor.rgb = mix(vec3(.004, .10, .46), vec3(.10, .46, .86), clamp(wave * .65 + id * .45, 0., 1.));
                    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.62, .84, 1.), step(.965, id) * .75);
                    diffuseColor.rgb *= 1. - near * (smoothstep(.44, .48, r) * .8 + smoothstep(.31, .27, r) * smoothstep(.2, .25, r) * .35);`)
                .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
                    vec2 tilt = (vec2(h2(i + 3.), h2(i + 7.)) - .5) * .26 + vec2(sin(uTime * 2.6 + id * 40.), cos(uTime * 2.1 + id * 31.)) * .08;
                    normal = normalize(normal + (viewMatrix * vec4(tilt.x, 0., tilt.y, 0.)).xyz * near * step(r, .46));`);
        };
        m.customProgramCacheKey = () => 'brick-river';
        this._flat([[-far, S + far, z1 - 1, z2 + 1]], waterY, m);
        const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 64; c.height = 32; g.fillStyle = '#d3a94f'; g.fillRect(0, 0, 64, 32); g.fillStyle = '#7c5a1f'; g.fillRect(0, 0, 64, 2); g.fillRect(0, 16, 64, 2); g.fillRect(0, 0, 2, 16); g.fillRect(32, 16, 2, 16);
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set((S + 2 * far) / 2, 1); t.anisotropy = 4; this.w._canvasTextures.push(t);
        const wall = new THREE.MeshStandardMaterial({ map: t, roughness: 0.4 });
        for (const side of [-1, 1]) { const b = new THREE.Mesh(new THREE.PlaneGeometry(S + 2 * far, 1), wall); b.position.set(HALF, -0.5, side < 0 ? z1 : z2); b.rotation.y = side < 0 ? 0 : Math.PI; b.receiveShadow = true; this.w._add(b); }
    }

    /** Holes where the plate is missing and hot orange bricks glow. */
    pits() {
        const mat = new THREE.ShaderMaterial({
            uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]), fog: true, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
            vertexShader: `varying vec2 vP; varying float vR;
                #include <fog_pars_vertex>
                void main() { vR = length(modelMatrix[0].xyz); vP = position.xz * vR; vec4 mvPosition = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mvPosition;
                    #include <fog_vertex>
                }`,
            fragmentShader: `uniform float uTime; varying vec2 vP; varying float vR;
                #include <fog_pars_fragment>
                float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
                void main() {
                    vec2 i = floor(vP), f = fract(vP) - .5; float far_ = length(i + .5) / vR, r = length(f), id = h(i + vR), px = fwidth(vP.x) + .001;
                    if (far_ > 1.22) discard;                                       // whole bricks only: a jagged edge
                    float heat = .5 + .5 * sin(uTime * (1.2 + id * 1.6) + id * 40.), rim = step(1., far_);
                    vec3 c = mix(mix(vec3(1.3, .10, .01), vec3(2.7, .85, .06), heat * .75 + (1. - far_) * .3), vec3(.030, .030, .036), rim);
                    c *= 1. - .45 * smoothstep(.44, .5, max(abs(f.x), abs(f.y)));
                    c *= 1. + (1. - smoothstep(.27 - px, .27 + px, r)) * .25 - smoothstep(.40, .32, r) * smoothstep(.27, .31, r) * .4;
                    c += vec3(.6, .10, .01) * rim * smoothstep(1.25, 1., far_) * .5;
                    gl_FragColor = vec4(c, 1.);
                    #include <tonemapping_fragment>
                    #include <colorspace_fragment>
                    #include <fog_fragment>
                }`
        });
        mat.uniforms.uTime = this.uTime;
        const geo = new THREE.PlaneGeometry(2.8, 2.8).rotateX(-Math.PI / 2), around = [];
        for (const { x, z, radius } of this.w.layout.pits) {
            const p = new THREE.Mesh(geo, mat); p.position.set(x, 0.03, z); p.scale.setScalar(radius); p.renderOrder = 1; this.w._add(p);
            for (let i = 0; i < 7; i++) { const a = this.rng() * 6.28, d = radius * 1.22 + 1 + this.rng() * 1.6; around.push({ x: x + Math.cos(a) * d, z: z + Math.sin(a) * d, rotY: this.rng() * 6.28, k: 0.3, tint: color(this._pick(['#f76707', '#fcc419', '#343a40'])) }); }
        }
        this._put('loose', around, { area: 50, range: 90 });
    }

    // ========================================================================
    // Things standing about
    // ========================================================================

    obstacles() {
        const by = [[], [], []];
        for (const { x, z, radius: k, rotY, seed } of this.w.layout.boulders) { by[seed % 3].push({ x, z, k, rotY }); this.w._contactSpots.push([x, z, k * 1.45]); }
        by.forEach((l, i) => this._put('tower' + i, l));
    }

    trees() {
        const by = [[], []];
        for (const { x, z, height, rotY, seed } of this.w.layout.trees) { by[seed % 2].push({ x, z, rotY, k: height / 4.5, tint: color(seed % 7 === 0 ? this._pick(['#f783ac', '#ffa94d']) : GREENS[(seed >>> 4) % 4]) }); this.w._contactSpots.push([x, z, 1.7]); }
        by.forEach((l, i) => this._put('toytree' + i, l));
    }

    scatter() {
        const rng = this.rng, w = this.w, loose = [], flowers = [], R = CITY.roadW / 2 + 1.5;
        const free = (x, z, pad) => Math.abs(z - HALF) > 14 && CITY.avenues.every(a => Math.abs(x - a) > R) && CITY.streets.every(s => Math.abs(z - s) > R) && !CRATES.some(c => Math.hypot(x - c.x, z - c.z) < 4) &&
            !RAMPS.some(r => Math.abs(x - r.x) < r.w / 2 + 1 && Math.abs(z - r.z) < r.d / 2 + 6) && !w.pits.some(p => Math.hypot(x - p.x, z - p.z) < p.radius * 1.3 + pad) && !w.layout.boulders.some(b => Math.hypot(x - b.x, z - b.z) < b.radius + pad);
        for (let i = 0; i < 420; i++) { const x = 5 + rng() * (S - 10), z = 5 + rng() * (S - 10); if (free(x, z, 0.6)) loose.push({ x, z, rotY: rng() * 6.28, k: 0.16 + rng() * 0.12, tint: color(this._pick(BRIGHT)) }); }
        for (let i = 0; i < 75; i++) {                                      // flowers grow in little beds, one to a stud
            const cx = Math.floor(8 + rng() * (S - 16)), cz = Math.floor(8 + rng() * (S - 16)), tint = color(this._pick(['#ff6b9a', '#ffffff', '#ffd43b', '#ff5c5c', '#9775fa']));
            for (let j = 0; j < 9; j++) { const x = cx + Math.floor(rng() * 5) + 0.5, z = cz + Math.floor(rng() * 5) + 0.5; if (free(x, z, 0.6)) flowers.push({ x, z, y: 0.02, rotY: rng() * 6.28, k: 1 + rng() * 0.35, tint }); }
        }
        this._put('loose', loose, { shadow: false, area: 50, range: 75 });
        this._put('flower', flowers, { shadow: false, area: 50, range: 85 });
    }

    bridges() { this._put('toybridge', BRIDGES.map(b => ({ x: b.x, z: HALF }))); }
    ramps() { this._put('toyramp', RAMPS.map(r => ({ x: r.x, z: r.z, rotY: r.rotY }))); }

    sky(fog) {
        const m = new THREE.ShaderMaterial({
            uniforms: { uLow: { value: new THREE.Color(fog) } }, side: THREE.BackSide, depthWrite: false, fog: false,
            vertexShader: 'varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.); gl_Position = p.xyww; }',
            fragmentShader: `uniform vec3 uLow; varying vec3 vD; void main() { float h = max(0., normalize(vD).y);
                vec3 c = mix(uLow, vec3(.012, .14, .62), smoothstep(0., .75, h)); c = mix(vec3(.45, .74, .98), c, smoothstep(-.02, .22, h));
                gl_FragColor = vec4(c, 1.); \n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n }`
        });
        const s = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), m); s.frustumCulled = false; s.renderOrder = -1;
        return s;
    }

    // ========================================================================
    // Around the arena
    // ========================================================================

    walls() {
        const rng = this.rng, wall = [], towers = [], hills = [[], []], out = 1.4;        // cars stop 4 m from the edge
        const at = (side, a, off) => side === 0 ? [a, off, 0] : side === 1 ? [a, S - off, Math.PI] : side === 2 ? [off, a, Math.PI / 2] : [S - off, a, -Math.PI / 2];
        for (let side = 0; side < 4; side++) {
            for (let i = 0; i < 25; i++) { const a = 6 + i * 12; if (side > 1 && a + 6 > RIVER.z1 && a - 6 < RIVER.z2) continue; const [x, z, rotY] = at(side, a, out); wall.push({ x, z, rotY }); }
            for (const a of side > 1 ? [RIVER.z1 - 5, RIVER.z2 + 5, 75, 225] : [0, 75, 150, 225, S]) { const [x, z, rotY] = at(side, a, 0); towers.push({ x, z, rotY }); }
        }
        this._put('castle', wall, { shadow: true, area: 75 }); this._put('turret', towers);
        const tone = ['#2f9e44', '#40b34f', '#74b816', '#1f8a5b', '#4dabf7', '#ffd43b', '#ff922b'];
        for (const m of Array.from({ length: 74 }, () => {
            const side = Math.floor(rng() * 4), radius = 16 + rng() * 30, [x, z] = at(side, -40 + rng() * (S + 80), -(radius * 1.25 + 8 + rng() * 70)); return { x, z, radius, height: 14 + rng() * 42 }; })) {
            if (Math.abs(m.z - HALF) < m.radius * 1.2 + 14) continue;       // the river runs on between them
            hills[rng() < 0.4 ? 0 : 1].push({ x: m.x, z: m.z, rotY: Math.floor(rng() * 4) * Math.PI / 2, k: m.radius, ky: m.height, tint: color(this._pick(tone.slice(0, m.height > 38 ? 7 : 4))) });
        }
        hills.forEach((l, i) => this._put('brickhill' + i, l, { shadow: false, area: 200 }));
        this._put('rainbow', [{ x: -95, z: HALF, rotY: Math.PI / 2, y: -2 }, { x: S + 95, z: HALF, rotY: Math.PI / 2, y: -2 }], { shadow: false, area: 1000 });
        const geo = vehicleGeometry('cloud'), soft = plastic(); soft.emissive.set(0xbfd8f2); soft.emissiveIntensity = 0.55;
        for (let i = 0; i < 16; i++) {
            const c = new THREE.Mesh(geo, soft), a = rng() * 6.28, d = 60 + rng() * 230; c.position.set(HALF + Math.cos(a) * d, 62 + rng() * 38, HALF + Math.sin(a) * d); c.scale.setScalar(1 + rng() * 1.3); c.rotation.y = Math.floor(rng() * 2) * Math.PI;
            this.w._add(c); this.clouds.push(c);
        }
    }

    update(delta) {
        this.uTime.value += delta;
        for (const c of this.clouds) { c.position.x += delta * 1.4; if (c.position.x > S + 190) c.position.x = -190; }
    }
}
