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
export const hasVehicle = (type) => models.has(type + '_body');
/** The extra models a map needs. Fetched only when that map comes up, to keep the first load small. */
export const loadMapModels = (theme) => theme === 'city' ? loadOnce('city') : Promise.resolve();

/** Parts of a model: [{ name: Blender material name, geometry }] */
export const modelParts = (name) => models.get(name);

// ----------------------------------------------------------------------------
// Vehicles: every material of a model is merged into one mesh. Roughness,
// metalness, glow and "takes the player's colour" are stored per vertex.
// ----------------------------------------------------------------------------

const merged = new Map();
export function vehicleGeometry(name) {
    if (merged.has(name)) return merged.get(name);
    const list = modelParts(name).map(({ name: matName, material: m, geometry: src }) => {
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
    merged.set(name, geo);
    return geo;
}

const paints = new Map();
export const DENTS = 6;                 // how many blows a car shows at once
/** Uniforms for one car's own damage: where it was hit (x, y, z on the car, strength) and how much health is gone (0 … 1). */
export const carDamage = (spec) => ({ uHits: { value: Array.from({ length: DENTS }, () => new THREE.Vector4()) }, uHurt: { value: 0 }, uHalf: { value: new THREE.Vector2(spec.bodyW / 2, spec.bodyL / 2) } });
const UNHURT = carDamage({ bodyW: 2, bodyL: 4 });

/** One material per player colour, or one of its own for a car that can be damaged. All share one compiled shader. */
export function vehicleMaterial(color, damage = null) {
    if (!damage && paints.has(color)) return paints.get(color);
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, envMapIntensity: 1.6 });
    const uPaint = { value: new THREE.Color(color).multiplyScalar(0.8) };
    m.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, { uPaint }, damage || UNHURT);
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
                uniform vec3 uPaint; uniform float uHurt; varying vec4 vSurf; varying vec3 vLocal; varying float vHurt;
                float h31(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
                float grime(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
                    return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
                               mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
            .replace('#include <color_fragment>', `#include <color_fragment>
                diffuseColor.rgb *= mix(vec3(1.), uPaint, vSurf.w);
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
            .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(mix(vSurf.x + (wear - .5) * .22 + dust * .45, .42, bare), .06, 1.);')
            .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = mix(vSurf.y * (1. - dust * .7), .85, bare);')
            .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
                if (vHurt > .02) normal = normalize(normal + (vec3(grime(vLocal * 8.), grime(vLocal * 8. + 9.), grime(vLocal * 8. + 19.)) - .5) * vHurt * 1.2);`)
            .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vColor.rgb * vSurf.z * (1. - broken);');
    };
    m.customProgramCacheKey = () => 'vehicle';
    if (!damage) { m.userData.shared = true; paints.set(color, m); }
    return m;
}
