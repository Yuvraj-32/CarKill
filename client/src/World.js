// ============================================================================
// World.js — 3D Arena: ground, sky, walls, obstacles, trees, sand, pits,
//            river, wooden bridges, ramps. Supports 5 themed environments
//            (what only the city has is in City.js, what only Toy Land has in Toy.js).
// Arena: 300×300 units (maps to server's 3000×3000 ÷ 10)
// ============================================================================
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ARENA_SIZE, HALF, BRIDGES, RAMPS, buildLayout, createSeededRng } from '../../shared/layout.mjs';
import { modelParts } from './Models.js';
import { makeSurfaceTextures, fbm, getContactShadowMaterial } from './Graphics.js';
import { City } from './City.js';
import { Toy } from './Toy.js';

// Theme definitions
const THEMES = {
    wasteland: {
        groundColor: '#6c5632', groundNoise: '#8b6f3c', // Slightly richer brown
        skyTurbidity: 10, skyRayleigh: 0.6, skyElevation: 12, skyAzimuth: 210, // Brighter sky
        fogColor: 0xe69f63, fogDensity: 0.0035, // Clearer, vibrant fog
        ambientColor: 0xffeedd, sunColor: 0xffc791,
        lightElevation: 28, sunIntensity: 4.6, fill: 0.5, environment: 0.21,     // sun strong against the rest: shadows you can see
        riverColor: '#8a7040', riverEmissive: 0x0,
        groundLabel: 'wasteland',
        // Procedural surface + scattered detail
        surface: { style: 'cracked', colorA: '#5a4528', colorB: '#a07f48', rough: [0.82, 1.0] },
        tuftColor: 0xa08850, tuftCount: 1400, pebbleColor: 0x6e604a
    },
    toxic: {
        groundColor: '#354d26', groundNoise: '#456631', // Brighter green ground
        skyTurbidity: 15, skyRayleigh: 1.2, skyElevation: 20, skyAzimuth: 90,
        fogColor: 0x7f9468, fogDensity: 0.004, // Hazy sage fog
        ambientColor: 0xdce8dc, sunColor: 0xf2f0c8,
        lightElevation: 36, sunIntensity: 3.6, fill: 0.5, environment: 0.21,
        riverColor: '#1a4a00', riverEmissive: 0x00ff44,
        groundLabel: 'toxic',
        surface: { style: 'puddles', colorA: '#2a4020', colorB: '#5a7d3c', rough: [0.42, 0.95] },
        tuftColor: 0x6fa23a, tuftCount: 1800, pebbleColor: 0x4a5040
    },
    storm: {
        groundColor: '#3a3a3a', groundNoise: '#4d4d4d', // Lighter grey
        skyTurbidity: 18, skyRayleigh: 0.3, skyElevation: 8, skyAzimuth: 270,
        fogColor: 0x55556b, fogDensity: 0.006, // Clearer, striking blue-grey fog
        ambientColor: 0xaaaacc, sunColor: 0x9a9ae0,
        lightElevation: 34, sunIntensity: 3.6, fill: 0.55, environment: 0.22,
        riverColor: '#0a0a0a', riverEmissive: 0x0,
        groundLabel: 'storm',
        surface: { style: 'streaks', colorA: '#2c2c2f', colorB: '#5c5c61', rough: [0.55, 0.95] },
        tuftColor: 0x5d5a55, tuftCount: 700, pebbleColor: 0x505056
    },
    city: {
        night: true, skyElevation: 52, skyAzimuth: 145,     // the "sun" is a pale moon
        fogColor: 0x241a38, fogDensity: 0.0036,
        ambientColor: 0x6f6aa8, sunColor: 0x9db4ff, sunIntensity: 0.75, groundLight: 0x59324a,
        environment: 0.85,
        groundLabel: 'city',
        surface: { style: 'slabs', colorA: '#26272e', colorB: '#565962', rough: [0.16, 0.8] },
        tuftColor: 0, tuftCount: 0, pebbleColor: 0x3c3e46, pebbleCount: 260
    },
    toy: {                          // everything else about its looks is in Toy.js
        skyElevation: 42, skyAzimuth: 215,
        fogColor: 0x5fa8e8, fogDensity: 0.0013,
        ambientColor: 0xe6f1ff, sunColor: 0xfff2dc, groundLight: 0x5c8a4c,
        lightElevation: 44, sunIntensity: 3.5, fill: 0.6, environment: 0.24,
        groundLabel: 'toy'
    }
};

export class World {
    constructor(scene, theme = 'wasteland', seed = 12345, quality = 'high') {
        this.scene = scene;
        this.theme = THEMES[theme] || THEMES.wasteland;
        this.themeName = theme;
        this.quality = quality;
        // Positions come from the shared layout (the server uses the same one);
        // these generators only vary looks.
        this.layout = buildLayout(seed, theme);
        this.rng = createSeededRng(seed);
        this.decorRng = createSeededRng((seed ^ 0x3c6ef372) >>> 0);
        this.scatterRng = createSeededRng((seed ^ 0x5bd1e995) >>> 0);
        this.pits = this.layout.pits;
        this.ramps = RAMPS;
        this._canvasTextures = []; // drawn for this world only
        this._meshes = []; // track all added meshes for cleanup
        this._ranged = []; // { mesh, range }: small things hidden when far away
        this._contactSpots = []; // [x, z, radius] for baked contact shadows

        this.city = this.theme.night ? new City(this, seed) : null;

        this.toy = theme === 'toy' ? new Toy(this, seed) : null;

        if (this.toy) this.toy.build();
        else {
            this._createMaterials();
            this._createGround();
            this._createSandPatches();
            this._createWalls();
            this._createObstacles();
            this._createTrees();
            this._createPits();
            this._createRiver();
            this._createBridges();
            this._createRamps();
            this._createScatter();
        }
        this._createContactShadows();
        this._createSky();
        this._setupLighting();
        this._setupFog();
        if (this.city) { this.city.streets(); this.city.canalLights(); this.city.rain(); this.city.setQuality(quality); }
    }

    /** Tear down all world objects so a new world can be built */
    destroy() {
        // Remove all tracked objects now, but free GPU memory a little later: if the
        // old materials went first, three.js would drop their compiled shaders and the
        // next world would have to recompile every one (a multi-second freeze).
        this.city?.destroy();
        const old = this._meshes, mats = [this._waterPhysicalMat, this._waterStandardMat];
        old.forEach(obj => this.scene.remove(obj));
        const disposeMat = m => { if (m && !m.userData.shared) m.dispose(); };
        setTimeout(() => { mats.forEach(disposeMat); old.forEach(obj => {
            obj.traverse(child => {
                if (child.isInstancedMesh) child.dispose();
                if (child.geometry && !child.geometry.userData.shared) child.geometry.dispose();
                if (Array.isArray(child.material)) child.material.forEach(disposeMat);
                else disposeMat(child.material);
            });
        }); }, 5000);
        const canvases = this._canvasTextures; setTimeout(() => canvases.forEach(t => t.dispose()), 5000);
        this._meshes = [];
        this.pits = [];
        this.ramps = [];
        // Remove sky
        if (this.sky) this.scene.remove(this.sky);
        // Remove lights
        if (this._lights) this._lights.forEach(l => this.scene.remove(l));
        // Remove fog
        this.scene.fog = null;
    }

    /** Helper — add object to scene and track it */
    _add(obj) {
        this.scene.add(obj);
        this._meshes.push(obj);
        return obj;
    }

    // ========================================================================
    // Ground
    // ========================================================================

    // ========================================================================
    // Shared materials (procedural rock: normal + roughness maps, per-instance tint)
    // ========================================================================

    _createMaterials() {
        const rock = makeSurfaceTextures({
            key: 'rock', seed: 31, period: 4, style: 'rock',
            colorA: '#5a5a55', colorB: '#a3a39a', rough: [0.6, 1.0], normalStrength: 4
        });
        this._rockTex = rock;
        // The models carry baked shading in their vertex colours; UVs are in metres.
        const mat = (o) => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
        const rockMat = (color) => mat({ color, map: rock.map, normalMap: rock.normalMap, roughnessMap: rock.roughnessMap, normalScale: new THREE.Vector2(1.2, 1.2), metalness: 0.02 });
        const wood = this._createWoodTexture();
        const [rockC, leafC] = { wasteland: [0xb08a66, 0x8a8a40], toxic: [0x8f9a80, 0x6f9440], storm: [0x8a8a96, 0x5c6658], city: [0x767a86, 0x5c6658] }[this.themeName] || [0x8a8a82, 0x6f9440];
        this._mats = {
            Rock: rockMat(rockC),
            Wood: mat({ color: 0xc8b8a4, map: wood, bumpMap: wood, bumpScale: 1.5, roughness: 0.88 }),
            Steel: mat({ color: 0x6d655e, roughnessMap: rock.roughnessMap, roughness: 0.75, metalness: 0.75 }),
            DarkMetal: mat({ color: 0x2a2a2c, roughness: 0.6, metalness: 0.6 }),
            Rubber: mat({ color: 0x1a1a1b, roughness: 0.9 }),
            Hazard: mat({ color: 0xe0a010, roughness: 0.6 }),
            Bark: mat({ color: 0x6b5644, map: rock.map, normalMap: rock.normalMap, roughness: 0.95 }),
            Leaf: mat({ color: leafC, normalMap: rock.normalMap, normalScale: new THREE.Vector2(1.6, 1.6), roughness: 0.85 }),
            // Lantern bulbs only look bright; no real light, to keep shading cheap.
            Lamp: new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffb060, emissiveIntensity: 4.0 })
        };
        if (this.city) {                // painted steel that shines in the rain, hazard stripes that glow
            this._mats.Wood.color.set(0x5a5d68); this._mats.Wood.roughness = 0.35;
            this._mats.Steel.color.set(0x4a5160); this._mats.Steel.roughness = 0.4;
            this._mats.Hazard.emissive.set(0xffa018); this._mats.Hazard.emissiveIntensity = 1.3;
        }
        this._mountainMat = rockMat(this._mats.Rock.color.clone().multiplyScalar(0.85));
    }

    /** Many copies of a Blender model. items: [{ x, y, z, rotY, sx, sy, sz, tint }] */
    _instances(model, items, { material = null, ...options } = {}) {
        for (const part of modelParts(model)) this._scatter(part.geometry, material || this._mats[part.name], items, options);
    }

    /**
     * Instanced copies, split into square areas so that areas outside the view (or
     * outside the shadow map) are skipped. tint: brightness or THREE.Color.
     * With `range`, an area is hidden when it is further than that from the player.
     */
    _scatter(geometry, material, items, { shadow = true, area = 100, range = 0 } = {}) {
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
        const areas = new Map();
        for (const it of items) {
            const key = Math.floor(it.x / area) + ',' + Math.floor(it.z / area);
            if (!areas.has(key)) areas.set(key, []);
            areas.get(key).push(it);
        }
        for (const list of areas.values()) {
            const mesh = new THREE.InstancedMesh(geometry, material, list.length);
            list.forEach((it, i) => {
                mesh.setMatrixAt(i, m.compose(p.set(it.x, it.y || 0, it.z), q.setFromAxisAngle(up, it.rotY), s.set(it.sx, it.sy, it.sz)));
                mesh.setColorAt(i, it.tint.isColor ? it.tint : c.setScalar(it.tint));
            });
            mesh.computeBoundingSphere();
            mesh.castShadow = shadow; mesh.receiveShadow = true;
            if (range) this._ranged.push({ mesh, range });
            this._add(mesh);
        }
    }

    // ========================================================================
    // Ground
    // ========================================================================

    _createGround() {
        const s = this.theme.surface;
        const tex = makeSurfaceTextures({
            key: 'ground-' + this.themeName, seed: 7, period: 8, size: 512,
            style: s.style, colorA: s.colorA, colorB: s.colorB, rough: s.rough, normalStrength: 3
        });
        [tex.map, tex.normalMap, tex.roughnessMap].forEach(t => t.repeat.set(11, 11));
        const mat = new THREE.MeshStandardMaterial({
            map: tex.map, normalMap: tex.normalMap, roughnessMap: tex.roughnessMap,
            normalScale: new THREE.Vector2(1.1, 1.1), roughness: 1.0, metalness: 0.0,
            vertexColors: true
        });

        // Split ground into two halves to make room for the sunken river
        const riverWidth = 24;
        const hw = riverWidth / 2;
        const groundDepth = HALF - hw;

        const makeHalf = (centerZ) => {
            const geo = new THREE.PlaneGeometry(ARENA_SIZE, groundDepth, 60, 28);
            this._applyMacroTint(geo, HALF, centerZ);
            const mesh = new THREE.Mesh(geo, mat);
            mesh.rotation.x = -Math.PI / 2;
            mesh.position.set(HALF, 0, centerZ);
            mesh.receiveShadow = true;
            return this._add(mesh);
        };
        makeHalf(groundDepth / 2);                  // North half
        makeHalf(HALF + hw + groundDepth / 2);      // South half
    }

    /** Large-scale brightness/tint variation as vertex colours, so the 30× tiled
     *  surface texture doesn't read as an obvious repeat. */
    _applyMacroTint(geo, cx, cz) {
        const pos = geo.attributes.position;
        const colors = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
            // PlaneGeometry lies in XY before the -90° X rotation: world z = cz - y
            const wx = cx + pos.getX(i), wz = cz - pos.getY(i);
            const m = fbm(wx / ARENA_SIZE, wz / ARENA_SIZE, { px: 3, octaves: 4, seed: 19 });
            const v = 0.78 + m * 0.42;
            colors[i * 3] = v * 1.02; colors[i * 3 + 1] = v; colors[i * 3 + 2] = v * 0.96;
        }
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }


    // ========================================================================
    // Sand patches
    // ========================================================================

    /** Sand drifts: one mesh whose edges are ragged and fade into the ground. */
    _createSandPatches() {
        const rng = this.rng, SEG = 40, RINGS = [0, 0.45, 0.68, 0.84, 0.94, 1.04], FADE = [0.95, 0.95, 0.85, 0.55, 0.22, 0];
        const pos = [], col = [], uv = [], idx = [], stones = [], c = new THREE.Color();
        const [h, sat, light] = { wasteland: [0.09, 0.38, 0.36], toxic: [0.13, 0.22, 0.26], storm: [0.62, 0.05, 0.24], city: [0.62, 0.12, 0.30] }[this.themeName] || [0.09, 0.35, 0.36];
        for (const { x, z, radius } of this.layout.sand) {
            const base = pos.length / 3, w = [rng() * 6, rng() * 6, rng() * 6];
            c.setHSL(h + rng() * 0.03, sat + rng() * 0.08, light + rng() * 0.05);
            RINGS.forEach((r, k) => {
                for (let i = 0; i <= SEG; i++) {
                    const a = i / SEG * Math.PI * 2, wob = 1 + (0.13 * Math.sin(a * 2 + w[0]) + 0.09 * Math.sin(a * 3 + w[1]) + 0.05 * Math.sin(a * 7 + w[2])) * r;
                    const px = Math.min(ARENA_SIZE, Math.max(0, x + Math.cos(a) * radius * r * wob)), pz = z + Math.sin(a) * radius * r * wob;
                    pos.push(px, 0, z < HALF ? Math.min(pz, HALF - 12.5) : Math.max(pz, HALF + 12.5)); uv.push(px / 6, pz / 6);
                    col.push(c.r, c.g, c.b, FADE[k]);
                    if (k && i) { const p = base + k * (SEG + 1) + i, q = p - SEG - 1; idx.push(q - 1, q, p - 1, q, p, p - 1); }
                }
            });
            for (let r = 0; r < Math.floor(3 + rng() * 5); r++) {
                const a = rng() * Math.PI * 2, d = rng() * radius * 0.8, k = 0.15 + rng() * 0.35;
                stones.push({ x: x + Math.cos(a) * d, y: -k * 0.2, z: z + Math.sin(a) * d, rotY: rng() * 6, sx: k, sy: k * 0.8, sz: k, tint: 0.8 + rng() * 0.3 });
            }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
        geo.setIndex(idx);
        const sand = new THREE.Mesh(geo, this.city ? this.city.puddleMaterial() : new THREE.MeshStandardMaterial({
            vertexColors: true, transparent: true, depthWrite: false, roughness: 0.95, side: THREE.DoubleSide,
            normalMap: this._rockTex.normalMap, normalScale: new THREE.Vector2(0.35, 0.35), polygonOffset: true, polygonOffsetFactor: -1
        }));
        sand.position.y = 0.012;
        sand.receiveShadow = true;
        this._add(sand);
        if (!this.city) this._instances('pebble', stones.filter(s => Math.abs(s.z - HALF) > 13));
    }

    // ========================================================================
    // Trees
    // ========================================================================

    _createTrees() {
        if (this.city) return this.city.streetLamps();
        const alive = this.themeName === 'toxic', kinds = alive ? 2 : 3;
        const rows = Array.from({ length: kinds }, () => []);
        for (const { x, z, height, rotY, seed } of this.layout.trees) {
            const k = height / 4.5;                         // models are 4.5 m tall
            rows[seed % kinds].push({ x, z, rotY, sx: k, sy: k, sz: k, tint: 0.8 + ((seed >>> 8) % 100) / 250 });
            this._contactSpots.push([x, z, alive ? 2.4 : 1.3]);
        }
        rows.forEach((items, i) => this._instances((alive ? 'pine' : 'tree') + i, items));
    }

    // ========================================================================
    // Pits
    // ========================================================================

    /** Lava pits: molten cracks under drifting crust, a scorched ragged rim and rubble. */
    _createPits() {
        const mat = this._lavaMat = new THREE.ShaderMaterial({
            uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uHue: { value: new THREE.Matrix3() } }]),
            fog: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3,
            vertexShader: `varying vec2 vP; varying vec3 vView; varying float vR;
                #include <fog_pars_vertex>
                void main() { vec4 w = modelMatrix * vec4(position, 1.); vP = position.xz; vR = length(modelMatrix[0].xyz); vView = w.xyz - cameraPosition;
                    vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
                    #include <fog_vertex>
                }`,
            fragmentShader: `uniform float uTime; uniform mat3 uHue; varying vec2 vP; varying vec3 vView; varying float vR;
                #include <fog_pars_fragment>
                float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
                float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1,0)), f.x), mix(h(i + vec2(0,1)), h(i + 1.), f.x), f.y); }
                float fbm(vec2 p) { return n(p) * .55 + n(p * 2.1 + 7.) * .3 + n(p * 4.3 + 3.) * .15; }
                void main() {
                    float r = length(vP), wob = (fbm(normalize(vP + 1e-4) * 2.6 + vR) - .5) * .34, edge = r - .96 - wob;     // 0 at the rim
                    vec2 sunk = vP * vR + normalize(vView).xz / max(.25, -normalize(vView).y) * .45;                          // lava lies below ground level
                    float inside = 1. - smoothstep(-.10, 0., length(sunk) / vR - .96 - wob);
                    vec2 q = sunk * .75 + vec2(uTime * .05, uTime * .03); float f = fbm(q + fbm(q * 1.4 - uTime * .04) * 1.3);
                    float crack = 1. - smoothstep(0., .11, abs(f - .5)), hot = smoothstep(.56, .72, f);
                    vec3 crust = vec3(.030, .018, .014) * (.6 + n(sunk * 6.)), lava = mix(vec3(1.5, .16, .01), vec3(3.2, 1.15, .16), max(hot, crack * crack));
                    vec3 molten = mix(crust, lava, clamp(max(crack, hot) + .05, 0., 1.)) + vec3(.35, .03, .0) * (1. - r);
                    vec3 wall = vec3(.05, .03, .022) + vec3(.9, .16, .02) * smoothstep(.10, -.02, edge + .10) * .5;
                    vec3 c = mix(wall, molten, inside);
                    float out_ = smoothstep(0., .42, edge); c = mix(c, vec3(.045, .032, .024), smoothstep(-.02, .06, edge));
                    c += vec3(.55, .09, .012) * exp(-max(0., edge) * 9.) * (.85 + .15 * sin(uTime * 2.3)) * step(0., edge);
                    gl_FragColor = vec4(uHue * c, (1. - out_) * (.98 - .25 * smoothstep(0., .3, edge) * n(vP * vR * 3.)));
                    #include <tonemapping_fragment>
                    #include <colorspace_fragment>
                    #include <fog_fragment>
                }`
        });
        if (this.city) mat.uniforms.uHue.value.set(0.10, 0.32, 0, 0.05, 0.50, 0.1, 0.62, 0.5, 0.2);    // a burst power line: violet to white-blue
        const geo = new THREE.CircleGeometry(1.5, 40).rotateX(-Math.PI / 2), rubble = [], rng = this.rng;
        for (const { x, z, radius } of this.layout.pits) {
            const pit = new THREE.Mesh(geo, mat);
            pit.position.set(x, 0.03, z); pit.scale.setScalar(radius);
            pit.renderOrder = 1;                            // always on top of sand drifts: a pit must be visible
            this._add(pit);
            for (let i = 0; i < 26; i++) {
                const a = i / 26 * Math.PI * 2 + rng() * 0.2, d = radius * (0.98 + rng() * 0.26), k = 0.14 + rng() ** 2 * 0.42;
                rubble.push({ x: x + Math.cos(a) * d, y: -k * 0.35, z: z + Math.sin(a) * d, rotY: rng() * 6, sx: k * 1.2, sy: k * 0.8, sz: k, tint: 0.3 + rng() * 0.25 });
            }
        }
        this._instances('pebble', rubble);
    }

    // ========================================================================
    // River
    // ========================================================================

    _createRiver() {
        const riverWidth = 24;
        const hw = riverWidth / 2;
        const riverZ = HALF;
        const rng = this.rng;

        // ---- Theme config ----
        const themes = {
            wasteland: {
                deepColor: 0x6a4010, shallowColor: 0x9a6828,
                foamColor: 'rgba(255,200,80,0.6)', flowColor: 'rgba(255,180,80,0.25)',
                bedColor: 0x2a1a08, bankColor: 0x5a3a1a,
                emissive: new THREE.Color(0x331100), lightColor: 0xffaa44
            },
            toxic: {
                deepColor: 0x003300, shallowColor: 0x008822,
                foamColor: 'rgba(50,255,100,0.6)', flowColor: 'rgba(20,255,80,0.3)',
                bedColor: 0x001500, bankColor: 0x1a3010,
                emissive: new THREE.Color(0x00ff44), lightColor: 0x00ff44
            },
            storm: {
                deepColor: 0x111111, shallowColor: 0x333333,
                foamColor: 'rgba(150,150,150,0.5)', flowColor: 'rgba(100,100,100,0.2)',
                bedColor: 0x030303, bankColor: 0x1a1a1a,
                emissive: new THREE.Color(0x111111), lightColor: 0x888888
            },
            city: {
                deepColor: 0x0a1430, shallowColor: 0x24346a,
                foamColor: 'rgba(130,160,255,0.4)', flowColor: 'rgba(255,60,160,0.22)',
                bedColor: 0x07080f, bankColor: 0x44464f,
                emissive: new THREE.Color(0x0a1238), lightColor: 0x4466ff
            }
        };
        const tc = themes[this.themeName] || themes.wasteland;

        // ---- River bed (slightly wider/deeper for depth illusion) ----
        const bed = new THREE.Mesh(
            new THREE.BoxGeometry(ARENA_SIZE - 4, 3, riverWidth + 6),
            new THREE.MeshStandardMaterial({ color: tc.bedColor, roughness: 1.0 })
        );
        bed.position.set(HALF, -2.5, riverZ);
        this._add(bed);

        // ---- Main water surface — deep center ----
        const mainWaterGeo = new THREE.PlaneGeometry(ARENA_SIZE - 4, riverWidth, 80, 8);
        // Vertex-displace the top surface slightly for wave shape
        const verts = mainWaterGeo.attributes.position;
        for (let i = 0; i < verts.count; i++) {
            const z = verts.getY(i); // PlaneGeometry Y is depth axis before rotation
            const noise = (rng() - 0.5) * 0.06;
            verts.setZ(i, noise); // gentle height variation
        }
        mainWaterGeo.computeVertexNormals();

        this._mainWaterTex = this._makeFlowTexture(tc.flowColor, tc.foamColor, rng);
        this._mainWaterTex.wrapS = THREE.RepeatWrapping;
        this._mainWaterTex.wrapT = THREE.RepeatWrapping;
        this._mainWaterTex.repeat.set(12, 2);
        this.waterTexture = this._mainWaterTex; // keep reference for update()

        const mainWaterMat = new THREE.MeshStandardMaterial({
            color: tc.deepColor,
            transparent: true, opacity: 0.95,
            roughness: 0.02, metalness: 0.88,
            bumpMap: this._mainWaterTex,
            bumpScale: 0.15
        });
        if (tc.emissive) {
            mainWaterMat.emissive = tc.emissive;
            mainWaterMat.emissiveIntensity = this.themeName === 'toxic' ? 0.8 : 0.4;
        }
        this._waterStandardMat = mainWaterMat;
        this._waterTheme = tc;
        const mainWater = new THREE.Mesh(mainWaterGeo, this._waterMaterialFor(this.quality));
        mainWater.rotation.x = -Math.PI / 2;
        mainWater.position.set(HALF, -0.85, riverZ); // Lowered river
        mainWater.receiveShadow = true;
        this._add(mainWater);
        this._waterMesh = mainWater;

        // ---- Shimmer layer (slightly above, fast-moving diagonal UV) ----
        this._shimmerTex = this._makeShimmerTexture(tc.foamColor, rng);
        this._shimmerTex.wrapS = THREE.RepeatWrapping;
        this._shimmerTex.wrapT = THREE.RepeatWrapping;
        this._shimmerTex.repeat.set(8, 3);

        const shimmerMat = new THREE.MeshBasicMaterial({
            color: tc.shallowColor,
            transparent: true, opacity: 0.35,
            map: this._shimmerTex,
            blending: THREE.AdditiveBlending, depthWrite: false
        });
        const shimmer = new THREE.Mesh(
            new THREE.PlaneGeometry(ARENA_SIZE - 4, riverWidth),
            shimmerMat
        );
        shimmer.rotation.x = -Math.PI / 2;
        shimmer.position.set(HALF, -0.75, riverZ); // Increased gap to prevent Z-fighting flashing
        this._add(shimmer);
        this._shimmerMesh = shimmer;

        // ---- Foam strips along both banks ----
        this._foamTex = this._makeFoamTexture(tc.foamColor, rng);
        this._foamTex.wrapS = THREE.RepeatWrapping;
        this._foamTex.wrapT = THREE.RepeatWrapping;
        this._foamTex.repeat.set(30, 1);
        [-1, 1].forEach(side => {
            const foamMat = new THREE.MeshBasicMaterial({
                color: 0xffffff,
                transparent: true, opacity: this.themeName === 'storm' || this.city ? 0.06 : 0.14,
                map: this._foamTex, depthWrite: false
            });
            const foam = new THREE.Mesh(
                new THREE.PlaneGeometry(ARENA_SIZE - 4, 1.6),
                foamMat
            );
            foam.rotation.x = -Math.PI / 2;
            foam.position.set(HALF, -0.70, riverZ + side * (hw - 2.4));
            this._add(foam);
        });

        this._createBanks(riverZ, hw, tc.bankColor);
    }

    /** Eroded river banks: a ribbon with a ragged top edge, sloping into the bed. */
    _createBanks(riverZ, hw, bankColor) {
        const N = 220, pos = [], col = [], uv = [], idx = [], stones = [], rng = this.decorRng;
        // [distance towards the water, height, darkness (wetness)]
        const P = [[-1.7, 0.012, 1.0], [0.08, 0.04, 1.05], [0.35, -0.12, 0.95], [1.0, -0.55, 0.75], [1.7, -0.95, 0.42], [3.4, -1.7, 0.34], [6.0, -2.9, 0.3]];
        const top = new THREE.Color(this.theme.surface.colorB).lerp(new THREE.Color(bankColor), 0.45);
        for (const side of [-1, 1]) {
            const base = pos.length / 3, off = side * 7.3;
            for (let i = 0; i <= N; i++) {
                const x = i / N * ARENA_SIZE;
                const wob = Math.sin(x * 0.21 + off) * 0.4 + Math.sin(x * 0.53 + off * 2) * 0.3 + Math.sin(x * 1.37 + off * 3) * 0.18;
                P.forEach(([d, y, k], r) => {
                    const push = r === 0 ? wob : r === 1 ? Math.max(0, wob * 0.5) : r < 6 ? Math.max(0, wob * 0.75 + 0.2) : 0;     // never back over the ground
                    const px = x + (r > 1 ? Math.sin(x * 2.3 + r * 2) * 0.25 : 0), z = riverZ + side * (hw - d - push), n = 0.88 + rng() * 0.24;
                    pos.push(px, y + (r > 1 && r < 6 ? (rng() - 0.5) * 0.16 : 0), z);
                    col.push(top.r * k * n, top.g * k * n, top.b * k * n, r ? 1 : 0); uv.push(px / 2.2, (d + (y < 0 ? -y : 0)) / 2.2);
                    if (i && r) { const p = base + i * P.length + r, q = p - P.length; idx.push(...(side < 0 ? [q - 1, q, p - 1, q, p, p - 1] : [q - 1, p - 1, q, q, p - 1, p])); }
                });
                if (rng() < 0.42) { const k = 0.15 + rng() ** 2 * 0.75; stones.push({ x: x + rng(), y: -0.75 - k * 0.3, z: riverZ + side * (hw - 0.9 - wob * 0.75 - rng() * 1.2), rotY: rng() * 6, sx: k, sy: k * 0.75, sz: k, tint: 0.55 + rng() * 0.35 }); }
            }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
        geo.setIndex(idx); geo.computeVertexNormals();
        const bank = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
            vertexColors: true, transparent: true, map: this._rockTex.map, normalMap: this._rockTex.normalMap, color: 0xd8d8d8, roughness: 0.85,
            side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2
        }));
        bank.receiveShadow = true;
        this._add(bank);
        const nearBridge = (it) => BRIDGES.some(b => Math.abs(it.x - b.x) < b.w / 2 + 0.6);
        if (!this.city) this._instances('pebble', stones.filter(it => !nearBridge(it)), { shadow: false, range: 150, material: this._mats.Rock });
    }

    /** High: refractive water (transmission) that shows the river bed and stones
     *  through moving ripples. Low: the original opaque-ish standard water. */
    _waterMaterialFor(quality) {
        if (quality !== 'high') return this._waterStandardMat;
        if (!this._waterPhysicalMat) {
            const tc = this._waterTheme;
            const ripples = makeSurfaceTextures({ key: 'water', seed: 53, period: 4, style: 'water', normalStrength: 5 });
            ripples.normalMap.repeat.set(14, 2);
            this._waterNormal = ripples.normalMap;
            this._waterPhysicalMat = new THREE.MeshPhysicalMaterial({
                color: new THREE.Color(tc.shallowColor).lerp(new THREE.Color(0xffffff), 0.35),
                roughness: 0.05, metalness: 0.0,
                transmission: 0.92, thickness: 1.6, ior: 1.33,
                attenuationColor: new THREE.Color(tc.deepColor), attenuationDistance: 2.2,
                normalMap: ripples.normalMap, normalScale: new THREE.Vector2(0.45, 0.45),
                specularIntensity: 1.0,
                emissive: tc.emissive || new THREE.Color(0),
                emissiveIntensity: this.themeName === 'toxic' ? 0.12 : 0.05
            });
        }
        return this._waterPhysicalMat;
    }

    /** Swap quality-dependent pieces at runtime (called from the G-key toggle / auto-drop). */
    setQuality(quality) {
        this.quality = quality;
        if (this._waterMesh) this._waterMesh.material = this._waterMaterialFor(quality);
        this.city?.setQuality(quality);
        this._setShadows(quality);
    }

    // ========================================================================
    // Instance scattering — pebbles, grass/scrub tufts and river-bed stones,
    // placed in noise-driven clusters (procedural, from scatterRng only).
    // ========================================================================

    _createScatter() {
        const rng = this.scatterRng, t = this.theme;
        const blocked = (x, z, pad) =>
            Math.abs(z - HALF) < 16 ||
            this.pits.some(pt => Math.hypot(x - pt.x, z - pt.z) < pt.radius + pad) ||
            this.ramps.some(r => Math.abs(x - r.x) < r.w / 2 + pad && Math.abs(z - r.z) < r.d / 2 + pad);
        const density = (x, z) => fbm(x / ARENA_SIZE, z / ARENA_SIZE, { px: 6, octaves: 3, seed: 77 });

        // ---- Pebbles ----
        const pebbleGeo = modelParts('pebble')[0].geometry;
        const pebbleMat = new THREE.MeshStandardMaterial({
            color: t.pebbleColor, normalMap: this._rockTex.normalMap, roughnessMap: this._rockTex.roughnessMap, roughness: 1.0
        });
        const pebbleX = [];
        for (let i = 0; i < 4000 && pebbleX.length < (t.pebbleCount ?? 900); i++) {
            const x = 4 + rng() * (ARENA_SIZE - 8), z = 4 + rng() * (ARENA_SIZE - 8);
            if (density(x, z) < 0.45 + rng() * 0.2 || blocked(x, z, 1)) continue;
            const r = 0.08 + Math.pow(rng(), 3) * 0.35;
            pebbleX.push([x, z, r, rng() * Math.PI, rng() * Math.PI, 0.5 + rng() * 0.4, 0.8 + rng() * 0.4]);
        }
        this._scatter(pebbleGeo, pebbleMat, pebbleX.map(([x, z, r, a, b, sy, tint]) => ({ x, z, rotY: a + b, sx: r, sy: r * sy, sz: r, tint })), { shadow: false, area: 50, range: 80 });

        // ---- Tufts (dry grass / toxic grass / dead twigs) ----
        const blades = [];
        for (let b = 0; b < 6; b++) {
            const h = 0.35 + (b % 3) * 0.12;
            const blade = new THREE.ConeGeometry(0.035, h, 3);
            blade.translate(0, h / 2, 0);
            blade.rotateZ((b % 2 ? 1 : -1) * (0.25 + (b * 0.07)));
            blade.rotateY(b * 1.05);
            blades.push(blade);
        }
        const tuftGeo = mergeGeometries(blades);
        blades.forEach(g => g.dispose());
        const tuftMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
        const tuftX = [];
        for (let i = 0; i < t.tuftCount * 4 && tuftX.length < t.tuftCount; i++) {
            const x = 3 + rng() * (ARENA_SIZE - 6), z = 3 + rng() * (ARENA_SIZE - 6);
            if (density(x + 37, z - 11) < 0.48 + rng() * 0.18 || blocked(x, z, 0.5)) continue;
            tuftX.push([x, z, 0.7 + rng() * 0.9, rng() * Math.PI * 2, 0.75 + rng() * 0.45]);
        }
        const base = new THREE.Color(t.tuftColor);
        this._scatter(tuftGeo, tuftMat, tuftX.map(([x, z, sc, rotY, tint]) => ({ x, z, rotY, sx: sc, sy: sc, sz: sc, tint: base.clone().multiplyScalar(tint) })), { shadow: false, area: 50, range: 80 });

        // ---- River-bed stones (visible through the refractive water on High) ----
        const bedX = [];
        for (let i = 0; i < (this.city ? 0 : 160); i++) {
            bedX.push([4 + rng() * (ARENA_SIZE - 8), HALF + (rng() - 0.5) * 22, 0.25 + rng() * 0.6, rng() * Math.PI, 0.6 + rng() * 0.5]);
        }
        this._scatter(pebbleGeo, pebbleMat, bedX.map(([x, z, r, rotY, tint]) => ({ x, y: -1.0, z, rotY, sx: r, sy: r * 0.5, sz: r, tint })), { shadow: false, range: 120 });
    }

    // ========================================================================
    // Baked contact shadows (ambient occlusion where objects meet the ground)
    // ========================================================================

    _createContactShadows() {
        const spots = this._contactSpots.filter(([, z]) => Math.abs(z - HALF) > 13);
        if (!spots.length) return;
        const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
        const mesh = new THREE.InstancedMesh(geo, getContactShadowMaterial(), spots.length);
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
        spots.forEach(([x, z, r], i) => mesh.setMatrixAt(i, m.compose(p.set(x, 0.03, z), q, s.set(r * 2, 1, r * 2))));
        mesh.renderOrder = 1;
        this._add(mesh);
    }

    /** Create a flowing water texture with diagonal streaks */
    _makeFlowTexture(flowColor, foamColor, rng) {
        const c = document.createElement('canvas');
        c.width = 512; c.height = 256;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, 512, 256);

        // Diagonal flow streaks
        for (let i = 0; i < 60; i++) {
            const x = rng() * 512;
            const len = 20 + rng() * 80;
            const width = 1 + rng() * 3;
            ctx.strokeStyle = flowColor;
            ctx.lineWidth = width;
            ctx.beginPath();
            ctx.moveTo(x, rng() * 256);
            ctx.lineTo(x + len * 0.3, rng() * 256);
            ctx.stroke();
        }
        // Ripple circles
        ctx.strokeStyle = foamColor;
        for (let i = 0; i < 30; i++) {
            ctx.lineWidth = 0.5 + rng() * 1.5;
            ctx.beginPath();
            ctx.arc(rng() * 512, rng() * 256, 3 + rng() * 20, 0, Math.PI * 2);
            ctx.stroke();
        }
        const own = new THREE.CanvasTexture(c);
        this._canvasTextures.push(own);
        return own;
    }

    /** Create a shimmer/highlight texture */
    _makeShimmerTexture(foamColor, rng) {
        const c = document.createElement('canvas');
        c.width = 256; c.height = 128;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, 256, 128);
        for (let i = 0; i < 40; i++) {
            const x = rng() * 256, y = rng() * 128;
            const r = 2 + rng() * 10;
            const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
            grad.addColorStop(0, foamColor);
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grad;
            ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        }
        const own = new THREE.CanvasTexture(c);
        this._canvasTextures.push(own);
        return own;
    }

    /** Create foam edge texture */
    _makeFoamTexture(foamColor, rng) {
        const c = document.createElement('canvas');
        c.width = 512; c.height = 64;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, 512, 64);
        // Irregular foam blobs
        for (let i = 0; i < 80; i++) {
            const x = rng() * 512, y = 10 + rng() * 44;
            const r = 2 + rng() * 8;
            const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
            grad.addColorStop(0, foamColor);
            grad.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = grad;
            ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        }
        const own = new THREE.CanvasTexture(c);
        this._canvasTextures.push(own);
        return own;
    }

    // ========================================================================
    // Wooden Bridges — rustic planks with log railings
    // ========================================================================

    _placeModel(name, x, z, rotY = 0) {
        const group = new THREE.Group();
        for (const part of modelParts(name)) {
            const mesh = new THREE.Mesh(part.geometry, this._mats[part.name]);
            mesh.castShadow = part.name !== 'Lamp'; mesh.receiveShadow = true;
            group.add(mesh);
        }
        group.position.set(x, 0, z); group.rotation.y = rotY;
        return this._add(group);
    }

    _createBridges() { BRIDGES.forEach(b => this._placeModel('bridge', b.x, HALF)); }

    _createRamps() { RAMPS.forEach(r => this._placeModel('ramp', r.x, r.z, r.rotY)); }

    /** Mountain ring outside the invisible wall. */
    _createWalls() {
        if (this.city) return this.city.skyline();
        const rows = [[], [], [], []];
        for (const it of this.layout.mountains)
            rows[Math.floor(it.variant * 4)].push({ x: it.x, y: -2, z: it.z, rotY: it.rotY, sx: it.radius, sy: it.height, sz: it.radius, tint: it.tint });
        rows.forEach((items, i) => this._instances('mountain' + i, items, { shadow: false, material: this._mountainMat }));
    }

    _createObstacles() {
        if (this.city) return this.city.obstacles();
        const rows = [[], [], []];
        for (const { x, z, radius: r, rotY, seed } of this.layout.boulders) {
            rows[seed % 3].push({ x, z, rotY: rotY * 2, sx: r, sy: r, sz: r, tint: 0.85 + ((seed >>> 8) % 100) / 330 });
            this._contactSpots.push([x, z, r * 1.6]);
        }
        rows.forEach((items, i) => this._instances('rock' + i, items));
    }

    // ========================================================================
    // Wood Texture Generator
    // ========================================================================

    _createWoodTexture() {
        const canvas = document.createElement('canvas');
        canvas.width = 512; canvas.height = 512;
        const ctx = canvas.getContext('2d');
        
        ctx.fillStyle = '#6b4c2a';
        ctx.fillRect(0, 0, 512, 512);
        
        ctx.lineWidth = 2;
        for (let i = 0; i < 200; i++) {
            ctx.beginPath();
            ctx.strokeStyle = `rgba(50, 30, 10, ${this.decorRng() * 0.25 + 0.05})`;
            const y1 = this.decorRng() * 512;
            const y2 = y1 + (this.decorRng() - 0.5) * 40;
            ctx.moveTo(0, y1);
            ctx.bezierCurveTo(170, y1 + 15, 340, y2 - 15, 512, y2);
            ctx.stroke();
        }
        
        ctx.fillStyle = 'rgba(0,0,0,0.05)';
        for (let i = 0; i < 6000; i++) {
            ctx.fillRect(this.decorRng() * 512, this.decorRng() * 512, 2, this.decorRng() * 5);
        }

        const texture = new THREE.CanvasTexture(canvas);
        texture.wrapS = THREE.RepeatWrapping; texture.wrapT = THREE.RepeatWrapping;
        texture.repeat.set(1, 2);
        const own = texture;
        this._canvasTextures.push(own);
        return own;
    }

    // ========================================================================
    // Sky
    // ========================================================================

    _createSky() {
        const t = this.theme;
        this.sunPosition = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - t.skyElevation), THREE.MathUtils.degToRad(t.skyAzimuth));
        if (this.city) { this._add(this.city.sky(t.fogColor)); return; }
        if (this.toy) { this._add(this.toy.sky(t.fogColor)); return; }

        this.sky = new Sky();
        this.sky.scale.setScalar(450000);
        this.scene.add(this.sky);

        const uniforms = this.sky.material.uniforms;
        uniforms['turbidity'].value    = t.skyTurbidity;
        uniforms['rayleigh'].value     = t.skyRayleigh;
        uniforms['mieCoefficient'].value   = 0.005;
        uniforms['mieDirectionalG'].value  = 0.8;

        uniforms['sunPosition'].value.copy(this.sunPosition);
    }

    // ========================================================================
    // Lighting & Fog
    // ========================================================================

    _setupLighting() {
        this._lights = [];
        const t = this.theme;
        const amb = new THREE.AmbientLight(t.ambientColor, 0.35 * (t.fill ?? 1)); // low: the studio environment supplies soft fill
        this.scene.add(amb); this._lights.push(amb);

        const hemi = new THREE.HemisphereLight(t.ambientColor, t.groundLight ?? 0x333333, 0.65 * (t.fill ?? 1)); // Boosted hemi light
        this.scene.add(hemi); this._lights.push(hemi);

        const sun = new THREE.DirectionalLight(t.sunColor, t.sunIntensity ?? 2.8); // Boosted sun intensity
        // The light comes from higher up than the sun is drawn: so low, it would hardly reach the ground.
        const from = this._sunOffset = new THREE.Vector3().setFromSphericalCoords(200, THREE.MathUtils.degToRad(90 - (t.lightElevation ?? t.skyElevation)), THREE.MathUtils.degToRad(t.skyAzimuth));
        sun.position.copy(from);
        sun.target.position.set(HALF, 0, HALF);
        sun.position.add(sun.target.position);
        sun.castShadow = true;
        const isMobile = window.innerWidth < 768 || /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        this._shadowsFine = !isMobile;
        sun.shadow.camera.near = 1; sun.shadow.camera.far = 600;
        sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
        this._sun = sun;
        const z = this._sunOffset.clone().normalize();              // the shadow map's own axes
        this._sunX = new THREE.Vector3(0, 1, 0).cross(z).normalize(); this._sunY = z.clone().cross(this._sunX);
        this._setShadows(this.quality);
        this.scene.add(sun); this.scene.add(sun.target);
        this._lights.push(sun); this._lights.push(sun.target);
    }

    /** The shadow map follows the player (see update). High: finer, and further ahead. */
    _setShadows(quality) {
        const { shadow } = this._sun, high = quality === 'high' && this._shadowsFine, size = high ? 4096 : this._shadowsFine ? 2048 : 1024, S = this._shadowSize = high ? 80 : 60;
        Object.assign(shadow.camera, { left: -S, right: S, top: S, bottom: -S }); shadow.camera.updateProjectionMatrix();
        shadow.radius = high ? 2.2 : 3;                             // soft edge, in shadow map pixels
        if (shadow.mapSize.x === size) return;
        shadow.mapSize.set(size, size);
        shadow.map?.dispose(); shadow.map = null;
    }

    _setupFog() {
        this.scene.fog = new THREE.FogExp2(this.theme.fogColor, this.theme.fogDensity);
    }

    // ========================================================================
    // Update (call per frame)
    // ========================================================================

    /** @param focus where the player is  @param yaw which way the camera looks: shadows are drawn mostly ahead of it */
    update(delta, focus, yaw = 0) {
        if (focus) {
            // Move in whole shadow map pixels so shadow edges don't shimmer.
            const ahead = this._shadowSize * 0.6, t = this._sun.target.position.set(focus.x + Math.sin(yaw) * ahead, 0, focus.z + Math.cos(yaw) * ahead);
            const pixel = this._shadowSize * 2 / this._sun.shadow.mapSize.x, x = t.dot(this._sunX), y = t.dot(this._sunY);
            t.addScaledVector(this._sunX, Math.round(x / pixel) * pixel - x).addScaledVector(this._sunY, Math.round(y / pixel) * pixel - y);
            this._sun.position.copy(t).add(this._sunOffset);
            for (const { mesh, range } of this._ranged) {
                const b = mesh.boundingSphere;
                mesh.visible = Math.hypot(b.center.x - focus.x, b.center.z - focus.z) < range + b.radius;
            }
        }
        const t = (this._time = (this._time || 0) + delta);
        if (this._lavaMat) this._lavaMat.uniforms.uTime.value = t;
        this.toy?.update(delta);
        this.city?.update(delta, focus);

        // ---- Main water flow (scroll along X axis = river direction) ----
        if (this.waterTexture) {
            this.waterTexture.offset.x += delta * 0.25;
        }

        // ---- Refractive water ripples (High quality) ----
        if (this._waterNormal) {
            this._waterNormal.offset.x += delta * 0.12;
            this._waterNormal.offset.y += delta * 0.02;
        }

        // ---- Shimmer layer scrolls diagonally at a different speed ----
        if (this._shimmerTex) {
            this._shimmerTex.offset.x += delta * 0.18;
            this._shimmerTex.offset.y += delta * 0.06;
        }
    }
}
