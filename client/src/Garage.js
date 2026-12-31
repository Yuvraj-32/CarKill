// ============================================================================
// Garage.js — The live 3D start screen: the chosen vehicle on a wet stage. Sky,
// skyline, lights and weather follow the chosen map.
// ============================================================================
import * as THREE from 'three';
import { createStudioEnvironment, getContactShadowMaterial } from './Graphics.js';
import { carDamage, loadVehicle, vehicleGeometry, vehicleMaterial } from './Models.js';
import { LOOK, paintOf } from './Car.js';
import { Celebration } from './Celebration.js';
import { ParticleSystem } from './Particles.js';
import { LOOKS } from '../../shared/looks.mjs';
import { ToyStage } from './ToyStage.js';
import { MAPS, MAP_IDS } from '../../shared/maps.mjs';
import { VEHICLES, wheelLayout } from '../../shared/vehicles.mjs';

// Linear colours. city: 0 = mountains, 1 = towers; fall: m/s the weather drops (negative = rises)
const MOODS = {
    wasteland: { top: [.055, .035, .11], low: [.95, .34, .085], shape: [.050, .022, .022], key: [1, .80, .58], rim: [1, .42, .12], city: 0, sun: 1, bolt: 0, fall: -.55, streak: 0, dust: [1, .50, .16] },
    toxic:     { top: [.010, .040, .022], low: [.20, .46, .075], shape: [.006, .026, .012], key: [.92, 1, .78], rim: [.42, 1, .16], city: 0, sun: .25, bolt: 0, fall: -.28, streak: 0, dust: [.50, 1, .22] },
    storm:     { top: [.020, .020, .042], low: [.20, .20, .32], shape: [.018, .018, .028], key: [.86, .90, 1], rim: [.50, .52, 1], city: 0, sun: 0, bolt: 1, fall: .8, streak: 0, dust: [.62, .62, .74] },
    city:      { top: [.010, .006, .040], low: [.33, .055, .30], shape: [.010, .007, .026], key: [.90, .86, 1], rim: [1, .13, .48], city: 1, sun: 0, bolt: .5, fall: 13, streak: 1, dust: [.55, .66, 1] },
    toy:       { top: [.045, .27, .80], low: [.52, .78, 1], shape: [.10, .42, .13], key: [1, .97, .90], rim: [1, .93, .78], city: 0, sun: 0, bolt: 0, fall: -.3, streak: 0, dust: [.10, .09, .04] }
};
const NOISE = `float h1(float n) { return fract(sin(n * 127.1) * 43758.5453); } float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
    float fb(vec2 p) { return n2(p) * .55 + n2(p * 2.1 + 7.) * .28 + n2(p * 4.3 + 3.) * .17; }`;
const OUT = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';

export class Garage {
    /** @param stage element whose place on the page the vehicle should fill
     *  @param onMood called with a map id whenever the scenery changes */
    constructor(canvas, stage, onMood) {
        this.canvas = canvas; this.stage = stage; this.onMood = onMood;
        const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
        r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.1;
        this.scene = new THREE.Scene(); this.scene.environment = createStudioEnvironment(r); this.scene.environmentIntensity = .42;
        this.camera = new THREE.PerspectiveCamera(30, 1, .5, 200);
        this.calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        this.mood = structuredClone(MOODS.storm); this.target = MOODS.storm;
        const c = (v) => ({ value: new THREE.Vector3(...v) });
        this.u = { uTime: { value: 0 }, uAspect: { value: 1 }, uHorizon: { value: 0 }, uCentre: { value: 0 }, uTop: c([0, 0, 0]), uLow: c([0, 0, 0]), uShape: c([0, 0, 0]), uDust: c([1, 1, 1]), uAccent: c([1, 1, 1]),
                   uCity: { value: 0 }, uSun: { value: 0 }, uFlash: { value: 0 }, uPhase: { value: 0 }, uStreak: { value: 0 }, uToy: { value: 0 }, uPixels: { value: 600 } };
        this.accent = new THREE.Color(1, 1, 1);
        this._backdrop(); this._lights(); this._floor(); this._weather(); this.toy = new ToyStage(this.scene); this.fx = new ParticleSystem(this.scene, false);
        this.yaw = -.65; this.push = 0; this.drop = 1; this.dist = 0; this._bolt = 9; this._nextBolt = 3; this._cycle = 0; this._frames = 0;

        this._onResize = () => this._layout();
        window.addEventListener('resize', this._onResize);
        this._drag(stage);
        this._last = performance.now(); this.running = true;
        this._layout(); this._tick = this._tick.bind(this); requestAnimationFrame(this._tick);
    }

    // ---- Scenery -----------------------------------------------------------

    _backdrop() {
        const m = new THREE.ShaderMaterial({ uniforms: this.u, depthTest: false, depthWrite: false,
            vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = vec4(position.xy, 1., 1.); }',
            fragmentShader: `uniform float uTime, uAspect, uHorizon, uCentre, uCity, uSun, uFlash, uToy; uniform vec3 uTop, uLow, uShape, uAccent; varying vec2 vP; ${NOISE}
                vec3 view(vec2 p, float sharp) {                      // p: x across, y above the horizon
                    float clouds = fb(vec2(p.x * 1.3 + uTime * .012, p.y * 3.2 - uTime * .004));
                    vec3 c = mix(uLow, uTop, pow(clamp(p.y * 1.15, 0., 1.), .55)); c *= mix(.72 + clouds * .6, 1., uToy);
                    c += (vec3(.55, .6, .85) * clouds * (1. - p.y * .6)) * uFlash;
                    float d = length(p - vec2(-.42, .20)); c += uSun * (vec3(1., .55, .22) * smoothstep(.125, .115, d) * 1.6 + vec3(1., .38, .10) * exp(-d * 3.4) * .55);
                    for (int i = 0; i < 3; i++) {
                        float k = float(i), near = k / 2.; vec2 q = vec2(p.x + k * 3.7, p.y); q.x = mix(q.x, floor(q.x * 13.) / 13., step(.5, uToy));
                        float hill = (.34 - near * .17) * (.35 + fb(vec2(q.x * (1.7 + k * .9), k * 9.)) * 1.15) ;
                        float w = 11. + k * 5., id = floor(q.x * w), h = (.50 - near * .26) * (.28 + .95 * pow(h1(id + k * 57.), 1.5)), fx = fract(q.x * w);
                        h *= mix(1., .82, step(.5, h1(id + 9.)) * step(.62, abs(fx - .5) * 2.));                 // stepped tops
                        hill = mix(hill, floor(hill * .62 * 26.) / 26., step(.5, uToy));                          // hills of bricks
                        float top = mix(hill, h, uCity), in_ = smoothstep(.003, -.003, p.y - top);
                        vec3 s = mix(uLow * .30, uShape, .35 + near * .65) + uFlash * .05;
                        vec2 g = vec2(fx * 5., p.y * (66. - k * 15.)), cell = floor(g), f = fract(g); float lit = step(.66, h2(cell + id * 13. + k * 71.)) * step(.22, f.x) * step(f.x, .80) * step(.25, f.y) * step(f.y, .78) * step(.35, g.x) * step(g.x, 4.65);
                        vec3 lamp = mix(vec3(1., .72, .38), mix(vec3(.45, .8, 1.), vec3(1., .22, .55), step(.5, h1(cell.x + id))), step(.80, h2(cell.yx + id)));
                        s += lamp * mix(.10, lit, sharp) * uCity * (.55 + near * .45) * (.75 + .25 * sin(uTime * .7 + h2(cell) * 40.));
                        c = mix(c, s, in_);
                        c = mix(c, uLow * .75, in_ * exp(-max(p.y, 0.) * 16.) * (.62 - near * .3));                // haze at their feet
                    }
                    return c;
                }
                void main() {
                    vec2 p = vec2((vP.x - uCentre) * uAspect, vP.y - uHorizon); vec3 c;
                    if (p.y > 0.) c = view(p, 1.);
                    else { float deep = -p.y, rip = (n2(vec2(p.x * 9., 26. / (deep + .06) + uTime * .5)) - .5) * (.03 + deep * .10); c = view(vec2(p.x + rip, deep * 1.05 + abs(rip) * .4), .25) * vec3(.62, .64, .70) * exp(-deep * .5); }
                    c *= 1. - .30 * dot(vP * vec2(.8, .7), vP * vec2(.8, .7));
                    gl_FragColor = vec4(c, 1.); }` });
        // Costly, so it is drawn at half size and every other frame; the softness suits a background.
        const full = (material) => { const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material); q.frustumCulled = false; q.renderOrder = -10; return q; };
        this.sky = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false });
        this.skyScene = new THREE.Scene(); this.skyScene.add(full(m));
        this.scene.add(full(new THREE.ShaderMaterial({ uniforms: { sky: { value: this.sky.texture } }, depthTest: false, depthWrite: false,
            vertexShader: 'varying vec2 vUv2; void main() { vUv2 = uv; gl_Position = vec4(position.xy, 1., 1.); }',
            fragmentShader: `uniform sampler2D sky; varying vec2 vUv2; void main() { gl_FragColor = texture2D(sky, vUv2); ${OUT} }` })));

        // A big neon ring behind the car, and its mirror image
        const ring = new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
            vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
            fragmentShader: `uniform float uTime, uToy; uniform vec3 uAccent; varying vec2 vP; void main() { float r = abs(length(vP) - 3.); float a = atan(vP.y, vP.x), run = .75 + .5 * pow(.5 + .5 * sin(a - uTime * .8), 8.);
                float core = smoothstep(.055, .025, r), glow = exp(-r * 4.2) * .34 + exp(-r * 1.3) * .07; glow *= smoothstep(4.8, 3.8, length(vP));
                gl_FragColor = vec4((mix(uAccent, vec3(1.), .55) * core * 1.8 + uAccent * glow) * run * (1. - uToy), 1.); ${OUT} }` });
        this.ring = new THREE.Group(); this.scene.add(this.ring);
        for (const s of [1, -1]) { const m2 = new THREE.Mesh(new THREE.PlaneGeometry(9.8, 9.8), ring); m2.position.set(0, s * 2.35, 0); m2.renderOrder = -5; this.ring.add(m2); }
    }

    _lights() {
        this.key = new THREE.DirectionalLight(0xffffff, 2.3); this.key.position.set(-3, 6, 6);
        this.rimA = new THREE.DirectionalLight(0xffffff, 3.2); this.rimA.position.set(-6, 2.5, -5);
        this.rimB = new THREE.DirectionalLight(0xffffff, 2.2); this.rimB.position.set(7, 3, -3);
        this.scene.add(this.key, this.rimA, this.rimB);
    }

    /** Black, wet floor. It is see-through: the "reflection" is a second car hanging upside down below it. */
    _floor() {
        const m = new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false,
            vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
            fragmentShader: `uniform float uTime, uStreak, uToy; uniform vec3 uAccent, uLow; varying vec3 vW; ${NOISE}
                // Studded plates, lit from the front left; in the middle a round turntable of coloured bricks
                vec3 plates(vec2 p, float r, float a) {
                    float disc = step(r, 4.6), seg = floor((a / 6.2832 + .5) * 28.);
                    vec3 c = mix(vec3(.035, .33, .075), vec3(.085, .45, .095), step(.5, h2(floor(p / 4.) + 3.))); c = mix(c, vec3(.17, .50, .07), step(.86, h2(floor(p / 4.) + 11.)));
                    vec3 rim = mod(seg, 4.) < 1. ? vec3(.74, .035, .03) : mod(seg, 4.) < 2. ? vec3(.92, .50, .01) : mod(seg, 4.) < 3. ? vec3(.02, .22, .66) : vec3(.86, .87, .9);
                    c = mix(c, r > 3.9 ? rim : vec3(.62, .65, .70), disc);
                    vec2 f = (fract(p / .5) - .5), L = normalize(vec2(-.45, .9)); float d = length(f), px = fwidth(p.y) / .5 + .01, near = (1. - smoothstep(.25, .8, px)) * (disc > .5 && abs(r - 4.25) > .3 && r > 3.8 ? 0. : 1.);
                    float top = 1. - smoothstep(.30 - px, .30 + px, d), dark = (1. - smoothstep(.28, .40, length(f + L * .14))) * (1. - top), edge = smoothstep(.2, .3, d) * top * dot(f / max(d, .01), L);
                    c *= 1. + near * (top * .10 + edge * .35 - dark * .45);
                    vec2 q = abs(fract(p / 4. + .5) - .5) * 4.; c *= 1. - .35 * (1. - disc) * (1. - smoothstep(.02, .04 + fwidth(p.y), min(q.x, q.y)));
                    c *= 1. - .5 * smoothstep(.10, .0, abs(r - 4.6)) - .25 * smoothstep(.05, .0, abs(r - 3.9));
                    return mix(c * (1.05 + .12 * smoothstep(7., 0., r)), uLow * .9, smoothstep(16., 58., r) * .75);
                }
                void main() { vec2 p = vW.xz; float r = length(p), wet = smoothstep(.36, .62, fb(p * .55)), a = atan(p.y, p.x);
                    vec3 c = vec3(.012, .012, .016) + vec3(.030) * (1. - wet) * (.6 + .8 * n2(p * 14.));
                    float alpha = mix(.93, .66, wet);
                    vec2 g = abs(fract(p * .5) - .5); c *= .55 + .45 * smoothstep(.492, .484, max(g.x, g.y));               // slabs
                    float edge = abs(r - 4.1), ticks = step(.30, fract((a + uTime * .10) * 11.459)) * smoothstep(.07, .05, abs(r - 4.42));
                    c += uAccent * (smoothstep(.05, .022, edge) * 1.7 + exp(-edge * 3.2) * .20 + ticks * .45) + uAccent * exp(-r * .34) * .07;
                    vec2 q = p * 1.6, id = floor(q); float t = uTime * 1.3 + h2(id) * 9., life = fract(t), d = length(fract(q) - .5 - (vec2(h2(id + floor(t)), h2(id.yx + floor(t))) - .5) * .6);
                    c += vec3(.35, .40, .55) * uStreak * smoothstep(.035, .0, abs(d - life * .30)) * (1. - life) * .7;       // rain rings
                    vec4 wetFloor = vec4(c, alpha * smoothstep(60., 14., r));
                    gl_FragColor = uToy < .004 ? wetFloor : mix(wetFloor, vec4(plates(p, r, a), 1.), uToy); ${OUT} }` });
        const mesh = new THREE.Mesh(new THREE.CircleGeometry(60, 64).rotateX(-Math.PI / 2), m); mesh.renderOrder = 2; this.scene.add(mesh);
        this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), getContactShadowMaterial()); this.shadow.position.y = .012; this.shadow.renderOrder = 3; this.scene.add(this.shadow);
    }

    _weather() {
        const n = 260, pos = new Float32Array(n * 3), rnd = new Float32Array(n);
        for (let i = 0; i < n; i++) { pos.set([(Math.random() - .5) * 20, Math.random() * 9, (Math.random() - .5) * 16 + 1], i * 3); rnd[i] = Math.random(); }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('rnd', new THREE.BufferAttribute(rnd, 1));
        const m = new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
            vertexShader: `attribute float rnd; uniform float uTime, uPhase, uStreak, uPixels; varying float vA; void main() { vec3 p = position; p.y = mod(p.y - uPhase * (.7 + rnd * .6), 9.); float w = 1. - uStreak; p.x += sin(uTime * (.3 + rnd) + rnd * 40.) * .5 * w; p.z += cos(uTime * (.25 + rnd * .6) + rnd * 20.) * .4 * w;
                vec4 v = viewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * v; gl_PointSize = uPixels * mix(.05 + rnd * .06, .62, uStreak) / -v.z; vA = smoothstep(0., .8, p.y) * smoothstep(9., 7., p.y) * (.35 + rnd * .65); }`,
            fragmentShader: `uniform vec3 uDust; uniform float uStreak; varying float vA; void main() { vec2 q = gl_PointCoord - .5; float dot_ = smoothstep(.5, .0, length(q)), line = smoothstep(.028, .0, abs(q.x + q.y * .04)) * smoothstep(.5, .1, abs(q.y)); gl_FragColor = vec4(uDust * mix(dot_ * .85, line * .42, uStreak) * vA, 1.); ${OUT} }` });
        const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.renderOrder = 5; this.scene.add(pts);
    }

    /** A map id, or null = "any map": the scenery wanders through all of them. */
    setMap(id) { this.any = !id; this._cycle = 0; this._setMood(id || this.moodId || MAP_IDS[Math.floor(Math.random() * MAP_IDS.length)]); }
    _setMood(id) {
        if (this.moodId === undefined) { this.mood = structuredClone(MOODS[id]); this.accent.set(MAPS[id].accent); }
        this.moodId = id; this.target = MOODS[id]; this.onMood?.(id);
    }

    // ---- Vehicle -----------------------------------------------------------

    /** Paint from the looks shop, bought or just tried on. */
    setPaint(id) {
        this.paint = id;
        if (!this.car) return;
        const m = vehicleMaterial(paintOf(id), this.car.shine);
        for (const { g } of [this.car, this.twin]) g.traverse(o => { if (o.isMesh) o.material = m; });
    }

    /** Nitro flames out of the exhausts, or null: the same ones as in a match. The car turns its tail to us and stays that way. */
    setFlame(id) {
        const on = LOOKS.flame[id] ?? null;
        if (on && !this.flame) { const to = 2.45; this.turnTo = this.yaw + Math.atan2(Math.sin(to - this.yaw), Math.cos(to - this.yaw)); }
        if (!on) this.turnTo = null;
        this.flame = on;
    }
    /** A celebration (shared/looks.mjs) round the car for some seconds; null stops it. */
    celebrate(id, seconds = 0) {
        this.party?.destroy(); this.party = null;
        if (LOOKS.win[id] && this.car) { this.party = new Celebration(this.scene, this.fx, this.spec, LOOKS.win[id], this.car.shine.uGlow); this.partyLeft = seconds; }
    }
    _burn(dt) {
        if (this.party) { this.party.update(dt, this.car.g.position); if ((this.partyLeft -= dt) < 0) this.celebrate(null); }
        if (this.flame && this.car && !this.car.g.position.y) {
            const [x, y, z] = LOOK[this.type].exhaust, sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
            for (const side of [-1, 1]) for (let n = dt * 70 + Math.random(); n > 1; n--) this.fx.spawnNitro(_v.set(side * x * cos + z * sin, y + this.car.body.position.y, z * cos - side * x * sin), { x: sin, z: cos }, 0, 0, this.flame);
        }
        this.fx.update(dt);
    }

    /** Put another vehicle on the stage as soon as its model has arrived. */
    async show(type) {
        this.wanted = type;
        try { await loadVehicle(type); } catch { return; }
        if (this.wanted !== type || !this.running) return;
        const spec = VEHICLES[type], shine = carDamage(spec), paint = vehicleMaterial(paintOf(this.paint), shine);
        const build = (low) => {
            const g = new THREE.Group(), body = new THREE.Mesh(vehicleGeometry(`${type}_body${low}`), paint), wheels = []; g.add(body);
            wheelLayout(spec).forEach(({ x, z, front }) => { const w = new THREE.Mesh(vehicleGeometry(`${type}_wheel${low}`), paint); w.position.set(x, spec.wheelR, z); w.rotation.y = (x < 0 ? Math.PI : 0) + (front ? .38 : 0); g.add(w); wheels.push(w); });
            return { g, body, wheels, shine };
        };
        const car = build(''), worn = this.paint;
        // No hitch when it appears; some drivers never report back, so don't wait for ever.
        const compiling = this.renderer.compileAsync(car.g, this.camera, this.scene).catch(() => {});
        this._busy = Promise.all([this._busy, compiling]);
        await Promise.race([compiling, new Promise(r => setTimeout(r, 1500))]);
        if (this.wanted !== type || !this.running) return;
        this.celebrate(null);
        if (this.car) this.scene.remove(this.car.g, this.mirror);
        this.spec = spec; this.car = car; this.twin = build('_low'); this.type = type;
        if (this.paint !== worn) this.setPaint(this.paint);         // changed while it was loading
        this.mirror = new THREE.Group(); this.mirror.scale.y = -1; this.mirror.add(this.twin.g);
        this.scene.add(this.car.g, this.mirror);
        this.shadow.scale.set(spec.bodyW * 1.9, 1, spec.bodyL * 1.4);
        const box = vehicleGeometry(`${type}_body_low`); box.boundingBox ?? box.computeBoundingBox(); this.box = box.boundingBox;
        this.drop = 0; this.push = 2.2;
        this._layout();
        this.canvas.classList.add('ready');
    }

    // ---- Camera: the vehicle fills the stage element, wherever the page puts it

    _layout() {
        const W = this.canvas.clientWidth || innerWidth, H = this.canvas.clientHeight || innerHeight, s = this.stage.getBoundingClientRect(), cam = this.camera;
        this.detail ??= Math.min(window.devicePixelRatio, 1.5, Math.sqrt(1.4e6 / (W * H)));
        this.renderer.setPixelRatio(this.detail); this.renderer.setSize(W, H, false);
        this.sky.setSize(Math.ceil(W * this.detail / 2), Math.ceil(H * this.detail / 2)); this._skyDue = true;
        const b = this.box, half = b ? Math.hypot(Math.max(b.max.z, -b.min.z), b.max.x) * .93 : 2.8, high = Math.min(b ? b.max.y : 1.6, 3), tan = Math.tan(cam.fov * Math.PI / 360);
        this.want = Math.max(2 * half * H / (2 * tan * Math.max(s.width, 60)), (high + 1.5) * H / (2 * tan * Math.max(s.height, 60))) + half * .5;
        this.dist ||= this.want; this.lookY = high * .46;
        cam.aspect = W / H; cam.setViewOffset(W, H, W / 2 - (s.left + s.width / 2), H / 2 - (s.top + s.height * .52), W, H);
        this.u.uAspect.value = W / H; this.u.uCentre.value = (s.left + s.width / 2) / W * 2 - 1; this.u.uPixels.value = H * this.renderer.getPixelRatio() / (2 * tan);
        if (this.car) this._draw(true);          // a new size wipes the picture: don't leave it empty until the next frame
    }

    _draw(sky) {
        const r = this.renderer;
        if (sky) { r.setRenderTarget(this.sky); r.render(this.skyScene, this.camera); r.setRenderTarget(null); }
        r.render(this.scene, this.camera);
    }

    _drag(el) {
        let x = null;
        el.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; x = e.clientX; el.setPointerCapture?.(e.pointerId); });
        el.addEventListener('pointermove', (e) => { if (x === null) return; const d = (e.clientX - x) * .009; this.turnTo = null; this.yaw += d; this.push = d * 22; x = e.clientX; });
        for (const n of ['pointerup', 'pointercancel']) el.addEventListener(n, () => { x = null; });
    }

    _tick(now) {
        if (!this.running) return;
        requestAnimationFrame(this._tick);
        const dt = Math.min((now - this._last) / 1000, .1), u = this.u, m = this.mood, T = this.target, k = 1 - Math.exp(-dt * 2.6); this._last = now;
        u.uTime.value += this.calm ? dt * .3 : dt;
        if (this.any && (this._cycle += dt) > 7) { this._cycle = 0; this._setMood(MAP_IDS[(MAP_IDS.indexOf(this.moodId) + 1) % MAP_IDS.length]); }
        for (const key in m) m[key] = Array.isArray(m[key]) ? m[key].map((v, i) => v + (T[key][i] - v) * k) : m[key] + (T[key] - m[key]) * k;
        if (this.moodId) this.accent.lerp(_c.set(MAPS[this.moodId].accent), k);
        u.uTop.value.fromArray(m.top); u.uLow.value.fromArray(m.low); u.uShape.value.fromArray(m.shape); u.uDust.value.fromArray(m.dust); u.uAccent.value.set(this.accent.r, this.accent.g, this.accent.b);
        const toy = u.uToy.value = this.toy.update(dt, this.moodId === 'toy', this.calm); this.ring.visible = toy < .98; if (this.mirror) this.mirror.visible = toy < .98;
        this.scene.environmentIntensity = .42 + .5 * toy;
        u.uCity.value = m.city; u.uSun.value = m.sun; u.uStreak.value = m.streak; u.uPhase.value += m.fall * dt;
        this.key.color.setRGB(...m.key); this.rimA.color.setRGB(...m.rim); this.rimB.color.copy(this.accent).lerp(_c.set(0xffffff), toy); this.rimA.intensity = 3.2 - 1.9 * toy; this.rimB.intensity = 2.2 - 1.2 * toy;
        if ((this._nextBolt -= dt) < 0) { this._nextBolt = 5 + Math.random() * 8; this._bolt = 0; }
        const b = this._bolt += dt, flash = this.calm ? 0 : m.bolt * (Math.max(0, 1 - Math.abs(b - .07) / .07) * .6 + Math.max(0, 1 - Math.abs(b - .3) / .16)); u.uFlash.value = flash; this.key.intensity = 2.3 + flash * 2.5;

        this.push *= Math.exp(-dt * 2.4); this.yaw += ((this.calm || this.flame ? 0 : .22) + this.push) * dt;
        if (this.turnTo != null) this.yaw += (this.turnTo - this.yaw) * (1 - Math.exp(-dt * 5));
        this.dist += (this.want - this.dist) * (1 - Math.exp(-dt * 7));
        if (this.car) {
            // It drops onto the stage and settles on its springs
            const t = this.drop += dt, fall = Math.max(0, .55 - 11 * t * t), land = Math.max(0, t - .22), dip = fall ? 0 : -Math.exp(-land * 5) * Math.sin(land * 15) * Math.min(.13, this.spec.travel * .4);
            for (const c of [this.car, this.twin]) { c.g.rotation.y = this.yaw; c.g.position.y = fall; c.body.position.y = dip; }
            this.shadow.rotation.y = this.yaw; this.shadow.scale.y = 1;
        }
        this._burn(dt);
        const cam = this.camera, d = this.dist; cam.position.set(0, this.lookY + d * .17, d); cam.lookAt(0, this.lookY, 0); this.ring.position.z = -4.6; this.ring.scale.setScalar(Math.min(1.15, d / 15.5)); cam.updateMatrixWorld();
        this.u.uHorizon.value = _v.set(0, cam.position.y, -1e5).project(cam).y;
        this._draw((this._skyDue = !this._skyDue) === false);
        if (this.car) this._keepSmooth(now);
    }

    /** Too slow for this device? Draw fewer pixels. */
    _keepSmooth(now) {
        this._from ??= now;
        if (++this._frames < 45) return;
        const ms = (now - this._from) / this._frames;
        this._frames = 0; this._from = now;
        if (ms > 24 && ms < 400 && this.detail > .55) { this.detail = Math.max(.55, this.detail * .8); this._layout(); }
    }

    destroy() {
        this.running = false; window.removeEventListener('resize', this._onResize); this.canvas.remove();
        // three.js trips over materials that vanish while they are still compiling
        Promise.resolve(this._busy).then(() => { this.toy.dispose(); this.fx.destroy(); this.scene.environment.dispose(); this.sky.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss(); });
    }
}
const _v = new THREE.Vector3(), _c = new THREE.Color();
