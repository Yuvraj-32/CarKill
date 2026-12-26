// ============================================================================
// City.js — Everything special about the NEON RAIN map: the skyline outside the
// arena, wet streets, neon, rain, storm sky, traffic and the airship.
// Models come from blender/city.py; windows, signs and screens are drawn here.
//
// Only one real lamp light exists (it follows the player from street lamp to
// street lamp); every other glow is painted, which keeps slow computers fast.
// ============================================================================
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ARENA_SIZE as S, HALF, CITY, BRIDGES, RIVER, createSeededRng } from '../../shared/layout.mjs';
import { modelParts } from './Models.js';
import { makeSurfaceTextures } from './Graphics.js';

const NEON = [0xff2f8f, 0x19d3ff, 0x8a4dff, 0xffa02e, 0x2dffa3, 0xff4038].map(c => new THREE.Color(c));
const AMBER = new THREE.Color(1.0, 0.62, 0.28), COLD = new THREE.Color(0.62, 0.82, 1.0);
const SIGNS_WIDE = [['VEHIKILL', '#ff3d9a'], ['HOTEL LUX', '#27d8ff'], ['NOODLES', '#ffb02e'], ['ARCADE', '#a05cff'], ['GARAGE 24H', '#37ffa8'], ['WRECK BAR', '#ff4a3d'], ['TYRES', '#ffe14a'], ['NIGHT CLUB', '#ff5fd0']];
const SIGNS_TALL = [['HOTEL', '#ff3d9a'], ['RAMEN', '#ffb02e'], ['TURBO', '#27d8ff'], ['CRASH', '#ff4a3d'], ['DRIFT', '#37ffa8'], ['DINER', '#ffe14a'], ['PARTS', '#a05cff'], ['MOTEL', '#ff5fd0']];

const HASH = `float h1(float n) { return fract(sin(n) * 43758.5453); }
    float h2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`;
const COLOR_OUT = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';      // an #include must start its line

// ----------------------------------------------------------------------------
// Models: all parts merged into one mesh. `surf` = roughness, metalness, glow, kind
// ----------------------------------------------------------------------------
const KIND = { Neon: 1, Facade: 2, Screen: 3, Beacon: 4 };     // 0 = plain, 5 = shop fronts
const merged = new Map();
function geometryOf(name) {
    if (merged.has(name)) return merged.get(name);
    const list = modelParts(name).map(({ name: part, material: m, geometry: src }) => {
        const g = new THREE.BufferGeometry(), n = src.attributes.position.count, ao = src.attributes.color;
        for (const a of ['position', 'normal', 'uv']) g.setAttribute(a, src.attributes[a]);
        g.setIndex(src.index);
        const kind = part === 'Screen' && name === 'shops' ? 5 : KIND[part] || 0, glow = kind === 1 ? 3 : kind === 4 ? 5 : part === 'Lamp' ? 5 : 0;
        const base = kind === 1 ? [1, 1, 1] : name === 'airship' && part === 'Steel' ? [0.75, 0.72, 0.9] : m.color.toArray(), color = new Float32Array(n * 3), surf = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) {
            const k = glow || !ao ? [1, 1, 1] : [ao.getX(i), ao.getY(i), ao.getZ(i)];
            color.set(base.map((v, c) => v * k[c]), i * 3);
            surf.set([m.roughness, m.metalness, glow, kind], i * 4);
        }
        g.setAttribute('color', new THREE.BufferAttribute(color, 3));
        g.setAttribute('surf', new THREE.BufferAttribute(surf, 4));
        return g;
    });
    const geo = mergeGeometries(list);
    geo.userData.shared = true;
    merged.set(name, geo);
    return geo;
}

/** Scrolling LED text for kiosks and the airship. */
function tickerTexture() {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 64;
    const g = c.getContext('2d'), text = [['VEHIKILL', '#ff4fa3'], ['RAM', '#ffb02e'], ['WRECK', '#ff5a4a'], ['DRIFT', '#3dffb0'], ['NEON RAIN', '#35dcff']];
    g.fillStyle = '#000'; g.fillRect(0, 0, 1024, 64);
    g.font = '900 46px system-ui, "Segoe UI", Roboto, sans-serif'; g.textBaseline = 'middle';
    const wide = text.map(([t]) => g.measureText(t).width), gap = (1024 - wide.reduce((a, b) => a + b, 0)) / text.length;
    let x = gap / 2;
    text.forEach(([t, color], i) => { g.fillStyle = color; g.fillText(t, x, 34); g.fillRect(x + wide[i] + gap / 2 - 5, 27, 10, 10); x += wide[i] + gap; });
    const tex = new THREE.CanvasTexture(c); tex.wrapS = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/** All neon signs in one picture: 8 wide ones on top, 8 tall ones below. */
function signTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 1024;
    const g = c.getContext('2d');
    g.fillStyle = '#06060c'; g.fillRect(0, 0, 1024, 1024); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const tube = (draw, color) => {         // coloured glow, coloured tube, white-hot core
        g.shadowColor = color; g.shadowBlur = 18; g.strokeStyle = color; g.lineWidth = 7; draw();
        g.shadowBlur = 0; g.strokeStyle = '#fff'; g.globalAlpha = 0.6; g.lineWidth = 2; draw(); g.globalAlpha = 1;
    };
    SIGNS_WIDE.forEach(([text, color], i) => {
        const x = (i % 2) * 512, y = Math.floor(i / 2) * 128;
        g.font = '800 66px "Segoe UI", system-ui, Roboto, sans-serif';
        tube(() => g.strokeText(text, x + 256, y + 68, 440), color);
        tube(() => g.strokeRect(x + 16, y + 14, 480, 100), i % 3 ? color : SIGNS_WIDE[(i + 1) % 8][1]);
    });
    SIGNS_TALL.forEach(([text, color], i) => {
        const x = i * 128;
        g.font = '800 76px "Segoe UI", system-ui, Roboto, sans-serif';
        [...text].forEach((ch, k) => tube(() => g.strokeText(ch, x + 64, 512 + 68 + k * 94, 84), color));
        tube(() => g.strokeRect(x + 12, 512 + 12, 104, 488), i % 2 ? color : SIGNS_TALL[(i + 3) % 8][1]);
    });
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    return tex;
}

const TICKER = `vec3 ticker(vec2 uv, float speed) {
    vec2 dots = vec2(300., 18.), id = floor(uv * dots), f = fract(uv * dots) - .5;      // LED dots, a plain picture from afar
    float far = smoothstep(.25, .7, fwidth(uv.y) * dots.y), dot_ = mix(smoothstep(.5, .3, length(f)) * 1.5, .8, far);
    return texture2D(uTicker, mix((id + .5) / dots, uv, far) + vec2(uTime * speed, 0.)).rgb * dot_ + vec3(.012, .02, .05); }`;

export class City {
    /** @param world the World being built; its _add/_scatter keep track of what to clean up */
    constructor(world, seed) {
        this.world = world;
        this.rng = createSeededRng((seed ^ 0x2f6e2b1) >>> 0);
        this.u = { uTime: { value: 0 }, uFlash: { value: 0 }, uTicker: { value: tickerTexture() } };
        world._canvasTextures.push(this.u.uTicker.value);
        this._nextBolt = 6; this._bolt = 9;
        this.lamps = world.layout.trees.map(t => ({ x: t.x + Math.sin(t.rotY) * 3, z: t.z + Math.cos(t.rotY) * 3, color: CITY.avenues.some(a => Math.abs(a - t.x) < 12) ? AMBER : COLD }));
        this.high = [];                 // drawn on High quality only
        this._makeMaterials();
    }

    _makeMaterials() {
        // Distant things: no lighting at all, everything is worked out in this shader.
        this.farMat = new THREE.ShaderMaterial({
            uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...this.u }, fog: true,
            vertexShader: `attribute vec3 color; attribute vec4 surf; varying vec3 vCol, vTint, vN; varying vec4 vSurf; varying vec2 vUv2; varying float vY, vSeed;
                #include <fog_pars_vertex>
                void main() { mat4 im = modelMatrix * instanceMatrix; vec4 w = im * vec4(position, 1.); vCol = color; vTint = instanceColor; vSurf = surf;
                    vN = normalize(mat3(im) * normal); vUv2 = uv * vec2(1., surf.w == 2. ? length(im[1].xyz) : 1.); vY = w.y; vSeed = fract(dot(im[3].xz, vec2(.137, .311)));
                    vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
                    #include <fog_vertex>
                }`,
            fragmentShader: `uniform float uTime, uFlash; uniform sampler2D uTicker; varying vec3 vCol, vTint, vN; varying vec4 vSurf; varying vec2 vUv2; varying float vY, vSeed;
                #include <fog_pars_fragment>
                ${HASH} ${TICKER}
                void main() {
                    float street = exp(-max(vY, 0.) / 13.), k = floor(vSurf.w + .5);
                    vec3 glow = mix(vec3(.62, .46, .40), vTint, .25);
                    vec3 c = vCol * (vec3(.20, .19, .34) * (.55 + .45 * vN.y) + glow * street * .62 + vec3(1.1, 1.2, 1.6) * uFlash * (.5 + .5 * vN.y));
                    if (k == 2.) {
                        vec2 g = vUv2 / vec2(2.5, 3.5) + vec2(.5, 0.), id = floor(g), f = fract(g), aa = fwidth(g);
                        float face = floor(dot(vN.xz, vec2(3.1, 7.3)) * 2.), h = h2(id * .071 + face * .37 + vSeed * 9.), floor_ = h2(vec2(id.y * .13, vSeed + face));
                        float on = step(floor_ > .86 ? .15 : .63 + .12 * vSeed, h), v = h2(id * .19 + vSeed * 5.);
                        vec2 e = smoothstep(vec2(.14, .22) - aa, vec2(.14, .22) + aa, f) * smoothstep(vec2(.14, .16) - aa, vec2(.14, .16) + aa, 1. - f);
                        vec3 lamp = v < .55 ? vec3(1., .66, .32) : v < .82 ? vec3(.62, .82, 1.) : v < .93 ? vec3(1., .86, .62) : vTint;
                        float tv = v > .78 && v < .80 ? .55 + .45 * h1(floor(uTime * 7.) + id.x) : 1.;
                        vec3 pane = mix(vec3(.012, .018, .036) + vec3(.05, .05, .09) * uFlash, lamp * (.35 + 1.1 * h2(id * .37)) * (.55 + .6 * f.y) * tv, on);
                        c = mix(c, mix(pane, lamp * .24, smoothstep(.45, 1.1, max(aa.x, aa.y))), e.x * e.y);
                    } else if (k == 1.) c = vTint * vSurf.z * (.9 + .1 * sin(uTime * 2. + vSeed * 40.));
                    else if (k == 3.) c = ticker(vUv2, .035) * 2.2;
                    else if (k == 4.) c = vec3(4.5, .12, .06) * smoothstep(.55, 1., sin(uTime * 2.4 + vSeed * 30.) * .5 + .5) + vec3(.12, .01, .01);
                    else if (k == 5.) {
                        vec2 g = vec2(vUv2.x / 4.2 + .5, vUv2.y / 4.4); float id = floor(g.x), v = h1(id * 7.1 + vSeed * 91.), fx = fract(g.x);
                        vec3 shop = v < .35 ? vec3(1., .72, .4) : v < .6 ? vec3(.5, .85, 1.) : vTint;
                        float shelf = .55 + .45 * step(.35, h2(floor(vec2(fx * 9., g.y * 6.)) * .17 + id + vSeed));
                        c = shop * (.25 + 1.15 * g.y) * shelf * (v > .86 ? .1 : 1.) * smoothstep(.04, .07, fx) * smoothstep(.96, .93, fx);
                    } else if (vSurf.z > 0.) c = vec3(1., .75, .45) * 1.8;
                    gl_FragColor = vec4(c, 1.);
                    ${COLOR_OUT}
                    #include <fog_fragment>
                }`
        });

        // Things inside the arena: normal lighting, so headlights work on them.
        this.nearMat = new THREE.MeshStandardMaterial({ vertexColors: true });
        this.nearMat.onBeforeCompile = (s) => {
            Object.assign(s.uniforms, this.u);
            s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 surf; varying vec4 vSurf; varying vec2 vUv2; varying float vSeed;')
                .replace('#include <color_vertex>', 'vColor = color; vSurf = surf; vUv2 = uv; vSeed = fract(dot(instanceMatrix[3].xz, vec2(.137, .311)));\n#ifdef USE_INSTANCING_COLOR\nif (surf.w == 1.) vColor *= instanceColor;\n#endif');
            s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uTime; uniform sampler2D uTicker; varying vec4 vSurf; varying vec2 vUv2; varying float vSeed; ${TICKER}`)
                .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.x * .75;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
                .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += vColor.rgb * vSurf.z * (vSurf.w == 4. ? smoothstep(.55, 1., sin(uTime * 2.4 + vSeed * 30.) * .5 + .5) : 1.);
                    if (vSurf.w == 3.) totalEmissiveRadiance += ticker(vec2(vUv2.x * .55 + vSeed, vUv2.y), .03) * 1.9;`);
        };
        this.nearMat.customProgramCacheKey = () => 'city-near';
    }

    /** items: [{ x, y, z, rotY, sx, sy, sz, tint }] */
    _put(name, items, material = this.nearMat, options = {}) { this.world._scatter(geometryOf(name), material, items, options); }
    _pick() { return NEON[Math.floor(this.rng() * NEON.length)]; }

    // ========================================================================
    // Streets
    // ========================================================================

    /** Roads, kerbs and paint lie on top of the paving; all flat, so nothing changes for the physics. */
    streets() {
        const w = this.world, W = CITY.roadW, quads = { road: [], line: [], kerb: [] };
        const rect = (list, x1, x2, z1, z2) => list.push([x1, x2, z1, z2]);
        const gaps = (list, d) => list.some(c => Math.abs(c - d) < W / 2 + 4.2);
        for (const x of CITY.avenues) for (const [z1, z2] of [[4, RIVER.z1 - 1.6], [RIVER.z2 + 1.6, S - 4]]) {
            rect(quads.road, x - W / 2, x + W / 2, z1, z2);
            for (let z = z1 + 3; z < z2 - 3; z += 8) if (!gaps(CITY.streets, z + 1.7)) rect(quads.line, x - 0.1, x + 0.1, z, z + 3.4);
        }
        for (const z of CITY.streets) {
            let from = 4;
            for (const a of [...CITY.avenues, S - 4 + W / 2]) { rect(quads.road, from, a - W / 2, z - W / 2, z + W / 2); from = a + W / 2; }
            for (let x = 7; x < S - 7; x += 8) if (!gaps(CITY.avenues, x + 1.7)) rect(quads.line, x, x + 3.4, z - 0.1, z + 0.1);
            for (const x of CITY.avenues) for (let k = -4; k <= 4; k++) for (const s of [-1, 1]) {        // zebra crossings
                rect(quads.line, x + k * 1.4 - 0.32, x + k * 1.4 + 0.32, z + s * (W / 2 + 2) - 1.4, z + s * (W / 2 + 2) + 1.4);
                rect(quads.line, x + s * (W / 2 + 2) - 1.4, x + s * (W / 2 + 2) + 1.4, z + k * 1.4 - 0.32, z + k * 1.4 + 0.32);
            }
        }
        for (const [x1, x2, z1, z2] of quads.road) {
            if (x2 - x1 < z2 - z1) for (const x of [x1, x2]) { for (const [a, b] of this._between(z1, z2, CITY.streets)) rect(quads.kerb, x - 0.16, x + 0.16, a, b); }
            else for (const z of [z1, z2]) rect(quads.kerb, x1, x2, z - 0.16, z + 0.16);
        }
        const flat = (list, y, material) => {
            const pos = [], uv = [], idx = [];
            list.forEach(([x1, x2, z1, z2], i) => { pos.push(x1, y, z1, x2, y, z1, x2, y, z2, x1, y, z2); uv.push(x1, z1, x2, z1, x2, z2, x1, z2); idx.push(...[0, 2, 1, 0, 3, 2].map(k => k + i * 4)); });
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv.map(v => v / 9), 2));
            g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setIndex(idx);
            const m = new THREE.Mesh(g, material); m.receiveShadow = true;
            return w._add(m);
        };
        const tar = makeSurfaceTextures({ key: 'asphalt', seed: 23, period: 8, size: 512, style: 'asphalt', colorA: '#15161b', colorB: '#3a3c44', rough: [0.1, 0.75], normalStrength: 2 });
        const decal = (o, k) => new THREE.MeshStandardMaterial({ polygonOffset: true, polygonOffsetFactor: -k, polygonOffsetUnits: -k, ...o });
        this.roadMat = decal({ map: tar.map, normalMap: tar.normalMap, roughnessMap: tar.roughnessMap, metalness: 0.25 }, 1);
        flat(quads.road, 0.012, this.roadMat);
        flat(quads.kerb, 0.02, decal({ color: 0x5c5f69, roughness: 0.4 }, 2));
        flat(quads.line, 0.02, decal({ color: 0x8f949f, roughness: 0.4, emissive: 0x15171f }, 2));

        // Outside the barrier: more road, and the canal running on into the city.
        const far = 420, out = [[-far, S + far, -far, 0.5], [-far, S + far, S - 0.5, S + far], [-far, 0.5, 0, RIVER.z1], [-far, 0.5, RIVER.z2, S], [S - 0.5, S + far, 0, RIVER.z1], [S - 0.5, S + far, RIVER.z2, S]];
        flat(out, -0.02, new THREE.MeshStandardMaterial({ color: 0x1b1c24, roughness: 0.3, metalness: 0.3 }));
        flat([[-far, 3, RIVER.z1, RIVER.z2], [S - 3, S + far, RIVER.z1, RIVER.z2]], -0.85, new THREE.MeshStandardMaterial({ color: 0x0c1222, roughness: 0.12, metalness: 0.7 }));
    }

    _between(a, b, centres) {                  // a…b without the crossings
        const r = CITY.roadW / 2, out = [];
        for (const c of centres.filter(c => c > a && c < b)) { out.push([a, c - r]); a = c + r; }
        out.push([a, b]);
        return out;
    }

    /** Puddles: mirror-like, with rings from the falling rain. */
    puddleMaterial() {
        const m = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, depthWrite: false, roughness: 0.05, metalness: 0.75, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
        m.onBeforeCompile = (s) => {
            s.uniforms.uTime = this.u.uTime;
            s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = position.xz;');
            s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uTime; varying vec2 vGround; ${HASH}
                vec2 rings(vec2 p, float t) { vec2 i = floor(p), f = fract(p) - .5; float r = h2(i * .31), a = fract(t + r), k = h2(i * .17 + floor(t + r)); f -= (vec2(k, fract(k * 7.)) - .5) * .5;
                    float d = length(f), w = d - a * .45; return f / max(d, .02) * sin(w * 46.) * smoothstep(.10, .0, abs(w)) * (1. - a); }`)
                .replace('#include <normal_fragment_maps>', `vec2 rip = (rings(vGround * 1.7, uTime * 1.5) + rings(vGround * 2.6 + 9.3, uTime * 1.9)) * smoothstep(38., 12., length(vViewPosition));
                    normal = normalize(normal + (viewMatrix * vec4(rip.x, 0., rip.y, 0.)).xyz * .4);`);
        };
        m.customProgramCacheKey = () => 'city-puddle';
        return m;
    }

    // ========================================================================
    // Inside the arena
    // ========================================================================

    obstacles() {
        const rows = [[], [], []], names = ['kiosk', 'sculpture', 'gastank'];
        for (const { x, z, radius: r, rotY, seed } of this.world.layout.boulders) {
            rows[seed % 3].push({ x, z, rotY: rotY * 2, sx: r, sy: r, sz: r, tint: NEON[(seed >>> 8) % NEON.length] });
            this.world._contactSpots.push([x, z, r * 1.7]);
        }
        rows.forEach((items, i) => this._put(names[i], items));
        // Coloured light spilling from the neon onto the wet ground
        this._pools(this.world.layout.boulders.filter(b => b.seed % 3 < 2).map(b => ({ x: b.x, z: b.z, r: b.radius * 3.4, color: b.seed % 3 ? NEON[(b.seed >>> 8) % NEON.length] : NEON[1], k: 0.42 })));
    }

    streetLamps() {
        this._put('lamp', this.world.layout.trees.map(t => ({ x: t.x, z: t.z, rotY: t.rotY, sx: 1, sy: 1, sz: 1, tint: 1 })));
        this._pools(this.lamps.map(l => ({ ...l, r: 9.5, k: 0.5 })));
        const cone = new THREE.ConeGeometry(4.6, 6.3, 20, 1, true).translate(0, 3.2, 0), m = new THREE.Matrix4();
        const beams = new THREE.InstancedMesh(cone, this._glowMaterial(`float side = abs(dot(normalize(vNorm), normalize(vView))); a = pow(side, 2.2) * smoothstep(0., 1., vUv2.y) * .10;`), this.lamps.length);
        this.lamps.forEach((l, i) => { beams.setMatrixAt(i, m.makeTranslation(l.x, 0, l.z)); beams.setColorAt(i, l.color); });
        beams.computeBoundingSphere(); beams.renderOrder = 4;
        this.high.push(this.world._add(beams));
        this._dots(this.lamps.map(l => ({ x: l.x, y: 6.4, z: l.z, size: 3.2, color: l.color, k: 0.55 })));
    }

    /** Additive glow with a small shader body that sets `a`. */
    _glowMaterial(body, extra = {}) {
        return new THREE.ShaderMaterial({
            uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, ...extra,
            vertexShader: `varying vec2 vUv2; varying vec3 vNorm, vView, vTint; varying float vDist;
                void main() { mat4 im = modelMatrix * instanceMatrix; vec4 w = im * vec4(position, 1.); vUv2 = uv; vTint = instanceColor; vNorm = mat3(im) * normal; vView = cameraPosition - w.xyz; vDist = length(vView); gl_Position = projectionMatrix * viewMatrix * w; }`,
            fragmentShader: `uniform float uTime; varying vec2 vUv2; varying vec3 vNorm, vView, vTint; varying float vDist;
                void main() { float a = 0.; ${body} gl_FragColor = vec4(vTint * a * exp(-vDist * .006), 1.); ${COLOR_OUT} }`
        });
    }

    /** Light lying on the ground. items: [{ x, z, r, color, k }] */
    _pools(items) {
        const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), this._poolMat ??= this._glowMaterial('float d = length(vUv2 * 2. - 1.); a = pow(max(0., 1. - d), 1.9);', { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), items.length);
        const m = new THREE.Matrix4(), c = new THREE.Color();
        items.forEach((p, i) => { mesh.setMatrixAt(i, m.makeScale(p.r, 1, p.r).setPosition(p.x, 0.035, p.z)); mesh.setColorAt(i, c.copy(p.color).multiplyScalar(p.k)); });
        mesh.computeBoundingSphere(); mesh.renderOrder = 2;
        this.world._add(mesh);
    }

    /** Round glows that always face the camera. */
    _dots(items) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(items.flatMap(d => [d.x, d.y, d.z]), 3));
        g.setAttribute('look', new THREE.Float32BufferAttribute(items.flatMap(d => [d.color.r * d.k, d.color.g * d.k, d.color.b * d.k, d.size]), 4));
        this.world._add(new THREE.Points(g, this._pointMaterial('vec3 p = position;')));
    }

    _pointMaterial(move, attributes = '') {
        return new THREE.ShaderMaterial({
            uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
            vertexShader: `attribute vec4 look; ${attributes} uniform float uTime; varying vec3 vC;
                void main() { ${move} vec4 mv = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(look.w * 620. / -mv.z, 1.5, 200.); vC = look.rgb * exp(mv.z * .0035); }`,
            fragmentShader: `varying vec3 vC; void main() { float d = length(gl_PointCoord * 2. - 1.), a = pow(max(0., 1. - d), 2.5); gl_FragColor = vec4(vC * (a * 1.6 + smoothstep(.3, .05, d) * 1.5), 1.); ${COLOR_OUT} }`
        });
    }

    /** A glowing line on each canal bank: at night nobody should miss the edge. */
    canalLights() {
        const m = new THREE.Matrix4(), bars = [];
        for (const [z, color] of [[RIVER.z1 - 0.35, NEON[1]], [RIVER.z2 + 0.35, NEON[0]]]) {
            let from = 4;
            for (const b of [...BRIDGES, { x: S - 4 + 5.4, w: 10 }]) { bars.push([(from + b.x - b.w / 2 - 0.4) / 2, z, b.x - b.w / 2 - 0.4 - from, color]); from = b.x + b.w / 2 + 0.4; }
        }
        const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.09, 0.12), new THREE.MeshBasicMaterial({ fog: true }), bars.length);
        bars.forEach(([x, z, len, color], i) => { mesh.setMatrixAt(i, m.makeScale(len, 1, 1).setPosition(x, 0.07, z)); mesh.setColorAt(i, color.clone().multiplyScalar(2.4)); });
        this.world._add(mesh);
        this._strips(bars);
    }
    _strips(bars) {                            // the line's glow on the ground
        const mat = this._glowMaterial('float d = abs(vUv2.y * 2. - 1.); a = pow(1. - d, 2.4) * .5;', { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), m = new THREE.Matrix4();
        const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 5).rotateX(-Math.PI / 2), mat, bars.length);
        bars.forEach(([x, z, len, color], i) => { mesh.setMatrixAt(i, m.makeScale(len, 1, 1).setPosition(x, 0.045, z)); mesh.setColorAt(i, color); });
        mesh.renderOrder = 2;
        this.world._add(mesh);
    }

    // ========================================================================
    // Outside the arena
    // ========================================================================

    skyline() {
        const rng = this.rng, far = this.farMat, by = {}, signs = [];
        // side: 0 north, 1 south, 2 west, 3 east; every front faces the arena
        const at = (side, along, off) => side === 0 ? [along, -off, 0] : side === 1 ? [along, S + off, Math.PI] : side === 2 ? [-off, along, Math.PI / 2] : [S + off, along, -Math.PI / 2];
        const put = (name, side, along, off, k = 1, ky = k) => {
            const [x, z, rotY] = at(side, along, off), tint = this._pick();
            (by[name] ??= []).push({ x, y: -0.1, z, rotY, sx: k, sy: ky, sz: k, tint });
        };
        const sign = (side, along, off, y, wide, tall, tile) => { const [x, z, rotY] = at(side, along, off); signs.push({ x, y, z, rotY, wide, tall, tile, seed: rng() }); };
        const row = (off, step, jitter, names, side, end, fn) => { for (let a = -end + rng() * 8; a < S + end; a += step + rng() * jitter) { if (side > 1 && off < 80 && Math.abs(a - HALF) < 27) continue; fn(names[Math.floor(rng() * names.length)], a); } };
        for (let side = 0; side < 4; side++) {
            row(15, 29, 3, ['shops', 'shops', 'flats'], side, 10, (n, a) => {
                const k = 0.95 + rng() * 0.12; put(n, side, a, 15, k);
                if (n === 'shops') { if (rng() < 0.8) sign(side, a + (rng() - 0.5) * 6, 15 - 7 * k - 0.5, 12.1, 10, 2.5, Math.floor(rng() * 8)); }
                else if (rng() < 0.85) sign(side, a + (rng() < 0.5 ? -8.2 : 8.2), 15 - 8.4 * k - 0.3, 16 + rng() * 10, 2.9, 11.6, 8 + Math.floor(rng() * 8));
            });
            row(60, 33, 8, ['office', 'drum', 'deco', 'flats', 'glass'], side, 60, (n, a) => {
                const k = 0.95 + rng() * 0.25; put(n, side, a, 60, k, k * (0.75 + rng() * 0.5));
                if (rng() < 0.55) sign(side, a, 60 - 14.5 * k, 26 + rng() * 14, 20, 5, Math.floor(rng() * 8));
            });
            row(112, 40, 12, ['glass', 'deco', 'office', 'drum'], side, 110, (n, a) => { const k = 1.1 + rng() * 0.4; put(n, side, a, 112 + rng() * 14, k, k * (0.8 + rng() * 0.6)); });
            row(185, 56, 16, ['glass', 'deco', 'office'], side, 150, (n, a) => { const k = 1.5 + rng() * 0.5; put(n, side, a, 185 + rng() * 25, k, k * (0.8 + rng() * 0.5)); });
        }
        for (const [name, items] of Object.entries(by)) this._put(name, items, far, { shadow: false, area: 170 });

        // Edge barrier: its inner face stands exactly where the invisible wall is
        const rail = [];
        for (let side = 0; side < 4; side++) for (let i = 0; i < 49; i++) {
            const a = 6 + i * 6; if (side > 1 && Math.abs(a - HALF) < 14.5) continue;
            const [x, z, rotY] = at(side, a, -3.7);
            rail.push({ x, z, rotY, sx: 1, sy: 1, sz: 1, tint: NEON[side === 0 ? 1 : side === 1 ? 0 : side === 2 ? 2 : 3] });
        }
        this._put('barrier', rail, this.nearMat, { shadow: false });

        // Elevated roads all around, with traffic
        const via = [];
        for (let side = 0; side < 4; side++) for (let a = -156; a < S + 170; a += 24) { const [x, z, rotY] = at(side, a, 37); via.push({ x, z, rotY, sx: 1, sy: 1, sz: 1, tint: NEON[side % 2 ? 2 : 1] }); }
        this._put('viaduct', via, far, { shadow: false, area: 170 });
        this._traffic(at);
        this._signs(signs);
        this._searchlights();

        const ship = this.ship = new THREE.InstancedMesh(geometryOf('airship'), far, 1);
        ship.setMatrixAt(0, new THREE.Matrix4()); ship.setColorAt(0, NEON[0]); ship.frustumCulled = false; ship.scale.setScalar(1.25);
        this.world._add(ship);
    }

    _signs(list) {
        const pos = [], uv = [], seed = [], idx = [], p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
        for (const s of list) {
            const b = pos.length / 3, t = s.tile, [u, v, du, dv] = t < 8 ? [(t % 2) / 2, 1 - (Math.floor(t / 2) + 1) / 8, 0.5, 0.125] : [(t - 8) / 8, 0, 0.125, 0.5];
            for (const [a, c] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
                p.set((a - 0.5) * s.wide, (c - 0.5) * s.tall, 0).applyAxisAngle(up, s.rotY);
                pos.push(s.x + p.x, s.y + p.y, s.z + p.z); uv.push(u + a * du, v + c * dv); seed.push(s.seed);
            }
            idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
        }
        const g = new THREE.BufferGeometry(), map = signTexture();
        this.world._canvasTextures.push(map);
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('seed', new THREE.Float32BufferAttribute(seed, 1)); g.setIndex(idx);
        this.world._add(new THREE.Mesh(g, new THREE.ShaderMaterial({
            uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...this.u, map: { value: map } }, fog: true,
            vertexShader: `attribute float seed; varying vec2 vUv2; varying float vS;
                #include <fog_pars_vertex>
                void main() { vUv2 = uv; vS = seed; vec4 mvPosition = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mvPosition;
                    #include <fog_vertex>
                }`,
            fragmentShader: `uniform sampler2D map; uniform float uTime; varying vec2 vUv2; varying float vS; ${HASH}
                #include <fog_pars_fragment>
                void main() { float bad = step(.82, vS) * step(.72, h1(floor(uTime * 11.) + vS * 90.)), pulse = .92 + .08 * sin(uTime * 3. + vS * 50.);     // a few tubes are failing
                    gl_FragColor = vec4(texture2D(map, vUv2).rgb * 1.9 * pulse * (1. - bad * .85), 1.);
                    ${COLOR_OUT}
                    #include <fog_fragment>
                }`
        })));
    }

    /** Head and tail lights streaming along the elevated roads. */
    _traffic(at) {
        const from = [], to = [], look = [], ride = [], rng = this.rng;
        for (let i = 0; i < 260; i++) {
            const side = i % 4, dir = rng() < 0.5 ? 1 : -1, lane = dir * (1.6 + (rng() < 0.4 ? 1.7 : 0)), [x1, z1] = at(side, -160, 37 - lane), [x2, z2] = at(side, S + 160, 37 - lane);
            const phase = rng(), speed = (15 + rng() * 10) / 620, head = rng() < 0.5, c = head ? [1.3, 1.15, 0.9] : [1.5, 0.08, 0.05];
            for (const d of [0]) { from.push(...(dir > 0 ? [x1, 12.5, z1] : [x2, 12.5, z2])); to.push(...(dir > 0 ? [x2, 12.5, z2] : [x1, 12.5, z1])); look.push(...c, 2.1); ride.push(phase + d, speed); }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(from, 3)); g.setAttribute('goal', new THREE.Float32BufferAttribute(to, 3));
        g.setAttribute('look', new THREE.Float32BufferAttribute(look, 4)); g.setAttribute('ride', new THREE.Float32BufferAttribute(ride, 2));
        const m = new THREE.Points(g, this._pointMaterial('vec3 p = mix(position, goal, fract(ride.x + uTime * ride.y));', 'attribute vec3 goal; attribute vec2 ride;'));
        m.frustumCulled = false;
        this.world._add(m);
    }

    _searchlights() {
        const geo = new THREE.ConeGeometry(9, 190, 18, 1, true).rotateX(Math.PI).translate(0, 95, 0);
        this.beams = new THREE.InstancedMesh(geo, this._glowMaterial('float side = abs(dot(normalize(vNorm), normalize(vView))); a = pow(side, 1.6) * vUv2.y * vUv2.y * .20;', { fog: false }), 4);
        for (let i = 0; i < 4; i++) this.beams.setColorAt(i, COLD);
        this.beams.frustumCulled = false; this.beams.renderOrder = 1;
        this.world._add(this.beams);
        this._aimBeams(0);
    }
    _aimBeams(t) {
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1);
        [[60, -95], [255, S + 90], [-95, 230], [S + 95, 70]].forEach(([x, z], i) => {
            q.setFromEuler(e.set(Math.sin(t * (0.16 + i * 0.03) + i * 2) * 0.5, 0, Math.cos(t * (0.13 + i * 0.02) + i) * 0.5));
            this.beams.setMatrixAt(i, m.compose(new THREE.Vector3(x, 20, z), q, one));
        });
        this.beams.instanceMatrix.needsUpdate = true;
    }

    // ========================================================================
    // Sky and rain
    // ========================================================================

    /** Low clouds lit from below by the city. Returns the mesh; it moves with the camera. */
    sky(fogColor) {
        const dome = new THREE.Mesh(new THREE.SphereGeometry(520, 32, 20), new THREE.ShaderMaterial({
            uniforms: { ...this.u, uFog: { value: new THREE.Color(fogColor) } }, side: THREE.BackSide, depthWrite: false,
            vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
            fragmentShader: `uniform float uTime, uFlash; uniform vec3 uFog; varying vec3 vD; ${HASH}
                float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2(i * .013), h2((i + vec2(1, 0)) * .013), f.x), mix(h2((i + vec2(0, 1)) * .013), h2((i + 1.) * .013), f.x), f.y); }
                void main() { vec3 d = normalize(vD); float y = max(d.y, 0.); vec2 p = d.xz / (y + .16) * 1.5 + uTime * vec2(.012, .007);
                    float c = n(p) * .55 + n(p * 2.3 + 5.) * .3 + n(p * 5.1) * .15, lit = smoothstep(.35, .8, c), low = exp(-y * 4.5);
                    vec3 col = mix(vec3(.006, .009, .026), vec3(.055, .045, .10), lit) + vec3(.42, .15, .20) * low * low * (.4 + .5 * lit) + vec3(.05, .10, .19) * low * n(d.xz * 3. + 2.);
                    vec2 m = vec2(dot(d, normalize(vec3(.55, 0., -.83))), y - .47); float moon = exp(-dot(vec2(m.x - .80, m.y), vec2(m.x - .80, m.y)) * 60.);
                    col += vec3(.30, .34, .46) * moon * (1.2 - lit);                                     // the moon behind thin cloud
                    col += vec3(.62, .66, 1.) * uFlash * (.25 + lit * .9) * (.3 + n(p * .4 + 3.));
                    gl_FragColor = vec4(mix(col, uFog, exp(-y * 16.) * .75), 1.);
                    ${COLOR_OUT} }`
        }));
        dome.frustumCulled = false; dome.renderOrder = -10;
        dome.onBeforeRender = (_r, _s, cam) => { dome.position.setFromMatrixPosition(cam.matrixWorld); dome.updateMatrixWorld(); dome.modelViewMatrix.multiplyMatrices(cam.matrixWorldInverse, dome.matrixWorld); };
        return dome;
    }

    /** Falling streaks around the camera and splashes around the car, animated entirely on the GPU. */
    rain() {
        const R = Math.random, make = (count, index, corners, per, material) => {
            const g = new THREE.InstancedBufferGeometry();
            g.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3)); g.setIndex(index);
            g.setAttribute('seed', new THREE.InstancedBufferAttribute(new Float32Array(count * 4).map(R), 4)); g.instanceCount = per;
            const m = new THREE.Mesh(g, material); m.frustumCulled = false; m.renderOrder = 6;
            return this.world._add(m);
        };
        const quad = [0, 1, 2, 0, 2, 3], blend = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
        this.drops = make(2600, quad, [-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 2600, new THREE.ShaderMaterial({
            uniforms: this.u, ...blend, side: THREE.DoubleSide,
            vertexShader: `attribute vec4 seed; uniform float uTime; varying float vA, vX;
                void main() { vec3 box = vec3(46., 26., 46.), fall = vec3(3.2, -27. - seed.w * 7., 1.4), p = mod(seed.xyz * box + fall * uTime - cameraPosition, box) - box * .5 + cameraPosition;
                    vec3 dir = normalize(fall), side = normalize(cross(dir, cameraPosition - p)); float d = distance(p, cameraPosition);
                    p += dir * position.y * (.7 + seed.w * .7) + side * position.x * (.007 + d * .0006);
                    vA = smoothstep(1.2, 4., d) * smoothstep(23., 14., d) * step(0., p.y) * (.10 + .14 * seed.w); vX = position.y;
                    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
            fragmentShader: `uniform float uFlash; varying float vA, vX; void main() { gl_FragColor = vec4(vec3(.62, .72, .95) * vA * (1. + uFlash * 3.) * sin(vX * 3.14), 1.); ${COLOR_OUT} }`
        }));
        const around = this.uAround = { value: new THREE.Vector3() };
        this.splash = make(420, quad, [-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 420, new THREE.ShaderMaterial({
            uniforms: { ...this.u, uAround: around }, ...blend, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5,
            vertexShader: `attribute vec4 seed; uniform float uTime; uniform vec3 uAround; varying vec2 vP; varying float vT; ${HASH}
                void main() { float t = uTime * (1.7 + seed.w) + seed.z * 9., k = floor(t); vT = fract(t); vec2 c = vec2(h1(k * 1.31 + seed.x * 71.), h1(k * 2.17 + seed.y * 53.)) * 44.;
                    c = mod(c - uAround.xz, 44.) - 22. + uAround.xz; vP = position.xz;                                // stays put while the car drives on
                    float y = c.y > ${RIVER.z1.toFixed(1)} && c.y < ${RIVER.z2.toFixed(1)} ? -.8 : .05;
                    gl_Position = projectionMatrix * viewMatrix * vec4(c.x + position.x * (.03 + vT * .15), y, c.y + position.z * (.03 + vT * .15), 1.); }`,
            fragmentShader: `varying vec2 vP; varying float vT; void main() { float d = length(vP), a = smoothstep(.30, .0, abs(d - .7)) * (1. - vT) * .26; gl_FragColor = vec4(vec3(.6, .7, .9) * a, 1.); ${COLOR_OUT} }`
        }));
    }

    /** What shiny things reflect: bars of city light around the horizon. */
    environment(renderer) {
        const scene = new THREE.Scene(), rng = createSeededRng(77), box = new THREE.BoxGeometry(1, 1, 1), used = [];
        scene.background = new THREE.Color(0x0b0b18);
        const bar = (a, y, w, h, color, k) => { const m = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(k), side: THREE.DoubleSide }), b = new THREE.Mesh(box, m); b.position.set(Math.cos(a) * 20, y, Math.sin(a) * 20); b.scale.set(0.4, h, w); b.rotation.y = -a; scene.add(b); used.push(m); };
        for (let i = 0; i < 46; i++) { const a = i / 46 * Math.PI * 2, warm = rng() < 0.5; bar(a, 2.5 + rng() * 3, 1.5, 4 + rng() * 9, warm ? AMBER : COLD, 0.25 + rng() * 0.4); }
        for (let i = 0; i < 22; i++) bar(rng() * Math.PI * 2, 1.2 + rng() * 5, 0.5 + rng() * 1.2, 1 + rng() * 5, NEON[i % NEON.length], 4 + rng() * 5);
        for (let i = 0; i < 5; i++) { const m = new THREE.MeshBasicMaterial({ color: COLD.clone().multiplyScalar(3) }), b = new THREE.Mesh(box, m); b.position.set((i - 2) * 7, 17, (i % 2 ? 1 : -1) * 6); b.scale.set(3.5, 0.3, 1.2); scene.add(b); used.push(m); }
        const pmrem = new THREE.PMREMGenerator(renderer), env = pmrem.fromScene(scene, 0.01).texture;
        pmrem.dispose(); box.dispose(); used.forEach(m => m.dispose());
        return env;
    }

    // ========================================================================
    // Every frame
    // ========================================================================

    setQuality(q) {
        this.high.forEach(m => { m.visible = q === 'high'; });
        this.drops.geometry.instanceCount = q === 'high' ? 2600 : 1100;
        this.splash.geometry.instanceCount = q === 'high' ? 420 : 160;
    }

    update(delta, focus) {
        const t = this.u.uTime.value += delta, w = this.world;
        // Lightning: a soft double flicker, thunder follows
        if ((this._nextBolt -= delta) < 0) { this._nextBolt = 11 + Math.random() * 16; this._bolt = 0; window.vehikill?.audio?.playThunder?.(0.5 + Math.random() * 1.6); }
        this._bolt += delta;
        const b = this._bolt, flash = this.u.uFlash.value = b > 1.2 ? 0 : Math.max(0, 1 - Math.abs(b - 0.08) / 0.08) * 0.5 + Math.max(0, 1 - Math.abs(b - 0.32) / 0.14) + Math.max(0, 0.35 - b * 0.35) * 0.6;
        w._sun.intensity = w.theme.sunIntensity * (1 + flash * 1.8);

        const a = t * 0.035, r = 118;            // the airship circles slowly over the arena's edge
        this.ship.position.set(HALF + Math.cos(a) * r, 44 + Math.sin(t * 0.2) * 1.5, HALF + Math.sin(a) * r); this.ship.rotation.y = -a;
        this._aimBeams(t);
        if (!focus) return;
        this.uAround.value.copy(focus);

        // One real light, borrowed from the explosions, plays the nearest street lamp.
        const fx = window.particleSystem, light = fx?._flash;
        if (!light) return;
        if (fx._blasts.length) { light.color.setHex(0xff8822); return; }
        let best = null, near = 1e9;
        for (const l of this.lamps) { const d = Math.hypot(l.x - focus.x, l.z - focus.z); if (d < near) { near = d; best = l; } }
        light.color.copy(best.color); light.position.set(best.x, 6.2, best.z);
        light.intensity = 85 * THREE.MathUtils.smoothstep(17 - near, 0, 9);
    }

    destroy() {
        const light = window.particleSystem?._flash;
        if (light) { light.intensity = 0; light.color.setHex(0xff8822); }
        // World frees the meshes it knows; materials used by nothing else go with them.
    }
}
