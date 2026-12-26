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
/** One material per player colour; all colours share one compiled shader. */
export function vehicleMaterial(color) {
    if (paints.has(color)) return paints.get(color);
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, envMapIntensity: 1.6 });
    const uPaint = { value: new THREE.Color(color).multiplyScalar(0.8) };
    m.onBeforeCompile = (s) => {
        s.uniforms.uPaint = uPaint;
        s.vertexShader = s.vertexShader
            .replace('#include <common>', '#include <common>\nattribute vec4 surf; varying vec4 vSurf; varying vec3 vLocal;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = surf; vLocal = position;');
        s.fragmentShader = s.fragmentShader
            .replace('#include <common>', `#include <common>
                uniform vec3 uPaint; varying vec4 vSurf; varying vec3 vLocal;
                float h31(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
                float grime(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
                    return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
                               mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
            .replace('#include <color_fragment>', `#include <color_fragment>
                diffuseColor.rgb *= mix(vec3(1.), uPaint, vSurf.w);
                float wear = grime(vLocal * 5.) * .65 + grime(vLocal * 17.) * .35;
                float dust = smoothstep(.45, .85, wear) * smoothstep(1.5, .3, vLocal.y) * step(vSurf.z, .01);
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.27, .20, .13) * (.35 + vColor.r * .65), dust * .5);`)
            .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vSurf.x + (wear - .5) * .22 + dust * .45, .06, 1.);')
            .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y * (1. - dust * .7);')
            .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vColor.rgb * vSurf.z;');
    };
    m.customProgramCacheKey = () => 'vehicle';
    m.userData.shared = true;
    paints.set(color, m);
    return m;
}
