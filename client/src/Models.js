// ============================================================================
// Models.js — Loads the Blender-made models (blender/*.py → assets/models/*.glb)
// and prepares them for drawing.
// ============================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const FILES = ['car', 'rocks', 'mountains', 'trees', 'pines', 'ramp', 'bridge'];
const models = new Map();       // model name → [{ material, name, geometry }]
let loading = null;
const extra = new Map();        // file → promise, for what is fetched only when somebody needs it

const load = (files) => {
    const loader = new GLTFLoader();
    return Promise.all(files.map(async (file) => {
        const { scene } = await loader.loadAsync(`/assets/models/${file}.glb`);
        for (const node of scene.children) {
            const parts = [];
            node.traverse(o => { if (o.isMesh) { o.geometry.userData.shared = true; parts.push({ name: o.material.name, material: o.material, geometry: o.geometry }); } });
            models.set(node.name, parts);
        }
    }));
};
const loadOnce = (file) => {
    if (!extra.has(file)) extra.set(file, load([file]).catch(e => { extra.delete(file); throw e; }));
    return extra.get(file);
};
/** Everything each game needs: the scenery, and the car as a stand-in for vehicles still on their way. */
export const loadModels = () => loading ??= Promise.all([load(FILES.slice(1)), loadOnce('car')]);
export const loadVehicle = loadOnce;
/** For the MOST WANTED (Wanted.js): fetched the first time there is one. */
export const loadCrown = () => loadOnce('crown');
export const hasVehicle = (type) => models.has(type + '_body');
/** The extra models a map needs. Fetched only when that map comes up, to keep the first load small. */
export const loadMapModels = (theme) => theme === 'city' || theme === 'toy' ? loadOnce(theme) : Promise.resolve();

/** Parts of a model: [{ name: Blender material name, geometry }] */
export const modelParts = (name) => models.get(name);

// ----------------------------------------------------------------------------
// Vehicles: every material of a model is merged into one mesh. Roughness,
// metalness, glow and "takes the player's colour" are stored per vertex.
// ----------------------------------------------------------------------------

const merged = new Map();
/** @param part 'turning' or 'still': only that half of a wheel (a brake caliper does not go round); null if there is none */
export function vehicleGeometry(name, part = '') {
    const key = name + part;
    if (merged.has(key)) return merged.get(key);
    const chosen = modelParts(name).filter(p => !part || (p.name === 'Hazard') === (part === 'still'));
    if (!chosen.length) { merged.set(key, null); return null; }
    const list = chosen.map(({ name: matName, material: m, geometry: src }) => {
        const g = new THREE.BufferGeometry(), n = src.attributes.position.count;
        g.setAttribute('position', src.attributes.position); g.setAttribute('normal', src.attributes.normal); g.setIndex(src.index);
        const paint = matName === 'Paint', color = new Float32Array(n * 3), surf = new Float32Array(n * 4), c = src.attributes.color;
        const [r, gr, b] = paint ? [1, 1, 1] : m.color.toArray();
        const glow = m.emissive.getHex() ? (matName === 'Taillight' ? 1.6 : 2.2) : 0;
        for (let i = 0; i < n; i++) {
            const ao = glow || !c ? [1, 1, 1] : [c.getX(i), c.getY(i), c.getZ(i)];
            color.set([r * ao[0], gr * ao[1], b * ao[2]], i * 3);
            surf.set([m.roughness, m.metalness, glow, paint ? 1 : 0], i * 4);
        }
        g.setAttribute('color', new THREE.BufferAttribute(color, 3));
        g.setAttribute('surf', new THREE.BufferAttribute(surf, 4));
        return g;
    });
    const geo = mergeGeometries(list);
    geo.userData.shared = true;
    merged.set(key, geo);
    return geo;
}

/**
 * How a wheel looks when it turns too fast to see: a smooth shell just over it, coloured with
 * the average of what passes by at each distance from the axle. It looks the same however far
 * the wheel has turned, so it cannot flicker or seem to run backwards.
 */
export function wheelBlur(name) {
    const key = name + ' blur';
    if (merged.has(key)) return merged.get(key);
    const src = vehicleGeometry(name, 'turning'), P = src.attributes.position, C = src.attributes.color, S = src.attributes.surf, I = src.index;
    let R = 0, inner = 0;
    for (let i = 0; i < P.count; i++) { R = Math.max(R, Math.hypot(P.getY(i), P.getZ(i))); inner = Math.min(inner, P.getX(i)); }
    // Look at the outer face straight on: what is nearest, at N × N points?
    const N = 96, near = new Float32Array(N * N).fill(-Infinity), look = new Float32Array(N * N * 7), at = (v) => (v / R + 1) * N / 2 - .5;
    const value = (i) => [C.getX(i), C.getY(i), C.getZ(i), S.getX(i), S.getY(i), S.getZ(i), S.getW(i)];
    for (let t = 0; t < I.count; t += 3) {
        const v = [I.getX(t), I.getX(t + 1), I.getX(t + 2)], u = v.map(i => at(P.getZ(i))), w = v.map(i => at(P.getY(i)));
        const area = (u[1] - u[0]) * (w[2] - w[0]) - (u[2] - u[0]) * (w[1] - w[0]);
        if (Math.abs(area) < 1e-6) continue;
        const from = (l) => Math.max(0, Math.ceil(Math.min(...l))), to = (l) => Math.min(N - 1, Math.floor(Math.max(...l)));
        let seen = null;
        for (let y = from(w); y <= to(w); y++) for (let x = from(u); x <= to(u); x++) {
            const b = ((x - u[0]) * (w[2] - w[0]) - (u[2] - u[0]) * (y - w[0])) / area, c = ((u[1] - u[0]) * (y - w[0]) - (x - u[0]) * (w[1] - w[0])) / area, a = 1 - b - c;
            if (a < 0 || b < 0 || c < 0) continue;
            const depth = a * P.getX(v[0]) + b * P.getX(v[1]) + c * P.getX(v[2]), k = y * N + x;
            if (depth <= near[k]) continue;
            near[k] = depth; seen ??= v.map(value);
            for (let j = 0; j < 7; j++) look[k * 7 + j] = a * seen[0][j] + b * seen[1][j] + c * seen[2][j];
        }
    }
    const RINGS = 22, rings = Array.from({ length: RINGS }, (_, i) => ({ r: R * .965 * i / (RINGS - 1), x: -Infinity, n: 0, sum: new Array(7).fill(0) }));
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const k = y * N + x, ring = rings[Math.round(Math.hypot(x + .5 - N / 2, y + .5 - N / 2) / (N / 2) / .965 * (RINGS - 1))];
        if (!ring || near[k] === -Infinity) continue;
        ring.x = Math.max(ring.x, near[k]); ring.n++;
        for (let j = 0; j < 7; j++) ring.sum[j] += look[k * 7 + j];
    }
    const profile = rings.filter(g => g.n).map(g => ({ r: g.r, x: g.x + .004, v: g.sum.map(s => s / g.n) }));
    // …and round over the tread, which is what you see from behind.
    const edge = profile.at(-1), tread = new Array(7).fill(0); let count = 0;
    for (let i = 0; i < P.count; i++) if (Math.hypot(P.getY(i), P.getZ(i)) > R * .96) { value(i).forEach((q, j) => { tread[j] += q; }); count++; }
    const rubber = tread.map(q => q / count);
    for (const [x, r] of [[edge.x * .9, 1.003], [0, 1.004], [inner * .9, 1.003], [inner - .003, .96]]) profile.push({ r: R * r, x, v: rubber });
    const M = 40, pos = [], col = [], surf = [], index = [];
    profile.forEach((g, i) => {
        for (let j = 0; j <= M; j++) {
            const a = j / M * Math.PI * 2;
            pos.push(g.x, Math.sin(a) * g.r, Math.cos(a) * g.r); col.push(g.v[0], g.v[1], g.v[2]); surf.push(g.v[3], g.v[4], g.v[5], g.v[6]);
            if (i && j < M) { const p = (i - 1) * (M + 1) + j, q = i * (M + 1) + j; index.push(p, q + 1, q, p, p + 1, q + 1); }
        }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.setAttribute('surf', new THREE.Float32BufferAttribute(surf, 4));
    geo.setIndex(index); geo.computeVertexNormals(); geo.userData.shared = true;
    merged.set(key, geo);
    return geo;
}

const paints = new Map();
export const DENTS = 6;                 // how many blows a car shows at once
/** Uniforms for one car's own damage: where it was hit (x, y, z on the car, strength) and how much health is gone (0 … 1). */
// (All four zeros are needed: an empty Vector4 starts with w = 1, which here is a full-strength blow.)
export const carDamage = (spec) => ({ uHits: { value: Array.from({ length: DENTS }, () => new THREE.Vector4(0, 0, 0, 0)) }, uHurt: { value: 0 }, uGlow: { value: new THREE.Color(0, 0, 0) }, uHalf: { value: new THREE.Vector2(spec.bodyW / 2, spec.bodyL / 2) } });
const UNHURT = carDamage({ bodyW: 2, bodyL: 4 });

/** One material per paint, or one of its own for a car that can be damaged. All share one compiled shader. finish: [roughness, metal, rust] of special paint. */
export function vehicleMaterial({ color, finish = null }, damage = null) {
    const key = `${color}/${finish}`;
    if (!damage && paints.has(key)) return paints.get(key);
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, envMapIntensity: 1.6 });
    const uPaint = { value: new THREE.Color(color).multiplyScalar(0.8) }, uFinish = { value: new THREE.Vector3(...(finish ?? [-1, -1, 0])) };
    m.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, { uPaint, uFinish }, damage || UNHURT);
        s.vertexShader = s.vertexShader
            .replace('#include <common>', '#include <common>\nattribute vec4 surf; varying vec4 vSurf; varying vec3 vLocal; varying float vHurt; uniform vec4 uHits[6]; uniform vec2 uHalf;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>
                vSurf = surf; vLocal = position; vHurt = 0.;
                for (int i = 0; i < 6; i++) if (uHits[i].w > 0.) {          // pushed in where it was hit, and a little crumpled
                    vec4 h = uHits[i]; float k = h.w * smoothstep(1.5, .1, length((position - h.xyz) * vec3(1., .7, 1.)));
                    vec3 inwards = abs(h.x) / uHalf.x > abs(h.z) / uHalf.y ? vec3(-sign(h.x), 0., 0.) : vec3(0., 0., -sign(h.z));
                    transformed += (inwards * (.26 + .12 * sin(position.x * 7. + position.y * 9. + position.z * 6.)) - vec3(0., .05, 0.)) * k;
                    vHurt = max(vHurt, k);
                }`);
        s.fragmentShader = s.fragmentShader
            .replace('#include <common>', `#include <common>
                uniform vec3 uPaint; uniform vec3 uFinish; uniform float uHurt; uniform vec3 uGlow; varying vec4 vSurf; varying vec3 vLocal; varying float vHurt;
                float h31(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
                float grime(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
                    return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
                               mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
            .replace('#include <color_fragment>', `#include <color_fragment>
                diffuseColor.rgb *= mix(vec3(1.), uPaint, vSurf.w);
                if (uFinish.z > 0.) {       // rust: brown with ragged dark scabs, and fine orange specks where it is fresh
                    vec3 q = vLocal + (vec3(grime(vLocal * 7.), grime(vLocal * 7. + 5.), grime(vLocal * 7. + 11.)) - .5) * .35;
                    float fine = grime(q * 31.), old = grime(q * 2.1 + 7.) * .45 + grime(q * 6.) * .25 + grime(q * 15.) * .18 + fine * .12;
                    float fresh = grime(q * 12. + 21.) * .45 + grime(q * 47.) * .55, k = uFinish.z * vSurf.w;
                    diffuseColor.rgb *= mix(1., .6 + .8 * fine, k);
                    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.085, .032, .016) * vColor.rgb, smoothstep(.44, .60, old) * .85 * k);
                    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.62, .19, .035) * vColor.rgb, smoothstep(.60, .80, fresh) * .55 * k);
                }
                float wear = grime(vLocal * 5.) * .65 + grime(vLocal * 17.) * .35;
                float dust = smoothstep(.45, .85, wear) * smoothstep(1.5, .3, vLocal.y) * step(vSurf.z, .01);
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.27, .20, .13) * (.35 + vColor.r * .65), dust * .5);
                float hurt = clamp(vHurt * 1.1 + uHurt * .4, 0., 1.), bare = 0., broken = 0.;
                if (hurt > .02) {           // paint scraped down to the metal, soot, dead lights
                    float streak = grime(vLocal * vec3(4., 24., 3.)) * .6 + grime(vLocal * vec3(11., 55., 7.)) * .4, line = 1. - hurt * .6;
                    bare = smoothstep(line, line + .07, streak) * vSurf.w;
                    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.33, .32, .31) * vColor.rgb, bare);
                    diffuseColor.rgb *= 1. - .8 * clamp(smoothstep(.5, 1., uHurt) * grime(vLocal * 1.7 + 3.) * 1.3 + vHurt * .3, 0., 1.);
                    broken = step(.01, vSurf.z) * max(step(.28, vHurt), step(.7, uHurt) * step(0., vLocal.x * vLocal.z));     // a blow near it, or badly hurt: one in front, one behind
                    diffuseColor.rgb *= 1. - broken * .85;
                }`)
            .replace('#include <roughnessmap_fragment>', 'vec2 made = mix(vSurf.xy, uFinish.xy, vSurf.w * step(0., uFinish.x)); float roughnessFactor = clamp(mix(made.x + (wear - .5) * .22 + dust * .45, .42, bare), .06, 1.);')
            .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = mix(made.y * (1. - dust * .7), .85, bare);')
            .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
                if (vHurt > .02) normal = normalize(normal + (vec3(grime(vLocal * 8.), grime(vLocal * 8. + 9.), grime(vLocal * 8. + 19.)) - .5) * vHurt * 1.2);`)
            .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += vColor.rgb * vSurf.z * (1. - broken);
                totalEmissiveRadiance += uGlow * (.10 + 1.0 * pow(1. - abs(dot(normalize(vViewPosition), normal)), 2.));        // the winner shines`);
    };
    m.customProgramCacheKey = () => 'vehicle'; m.userData.paint = { color, finish };
    if (!damage) { m.userData.shared = true; paints.set(key, m); }
    return m;
}
