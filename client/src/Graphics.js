// ============================================================================
// Graphics.js — Look-dev layer: procedural noise textures (colour / normal /
//               roughness), studio "soft box" environment, height fog, contact
//               shadows and the post chain (ACES → edge smoothing → colour
//               grade; nothing that blurs) behind a Low / High quality switch.
// ============================================================================
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

const GFX_KEY = 'wreckoning.gfx';   // 'auto' | 'high' | 'low'
let _maxAniso = 4;

/** Called once by Game after the renderer exists (texture anisotropy cap). */
export function setRendererCaps(renderer) {
    _maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
}

// ============================================================================
// Procedural noise — tileable value noise + fBm (seamless with RepeatWrapping)
// ============================================================================

function _hash(ix, iy, seed) {
    let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Value noise on [0,1)² that wraps every px × py lattice cells. */
function _valueNoise(x, y, px, py, seed) {
    const xs = x * px, ys = y * py;
    const xi = Math.floor(xs), yi = Math.floor(ys);
    const xf = xs - xi, yf = ys - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px;
    const y0 = ((yi % py) + py) % py, y1 = (y0 + 1) % py;
    const a = _hash(x0, y0, seed), b = _hash(x1, y0, seed);
    const c = _hash(x0, y1, seed), d = _hash(x1, y1, seed);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Fractal (fBm) noise in [0,1]; ridged=true gives sharp crease lines (cracks, rock facets). */
export function fbm(x, y, { px = 4, py = px, octaves = 5, seed = 1, ridged = false } = {}) {
    let sum = 0, amp = 0.5, norm = 0;
    for (let o = 0; o < octaves; o++) {
        let n = _valueNoise(x, y, px << o, py << o, seed + o * 101);
        if (ridged) n = 1 - Math.abs(n * 2 - 1);
        sum += n * amp; norm += amp; amp *= 0.5;
    }
    return sum / norm;
}

const _smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function _dataTexture(data, size, srgb) {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = _maxAniso;
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
}

const _surfaceCache = new Map();

/**
 * Build a matched colour + normal + roughness set from one procedural height field.
 *   style: 'cracked' (dry ground), 'puddles' (wet patches), 'streaks' (ash), 'rock', 'water',
 *          'asphalt', 'slabs' (paving)
 * Returns { map, normalMap, roughnessMap } (map is omitted for 'water').
 */
export function makeSurfaceTextures({
    key, size = 256, seed = 1, period = 4, style = 'rock',
    colorA = '#555555', colorB = '#999999', rough = [0.75, 0.98], normalStrength = 3
}) {
    if (key && _surfaceCache.has(key)) return _surfaceCache.get(key);

    const n = size * size;
    const height = new Float32Array(n), shade = new Float32Array(n), rgh = new Float32Array(n);
    const wet = new Float32Array(n);
    for (let j = 0; j < size; j++) {
        for (let i = 0; i < size; i++) {
            const x = i / size, y = j / size, k = j * size + i;
            let h = fbm(x, y, { px: period, octaves: 5, seed });
            let s = h, r = 0.5;
            if (style === 'cracked') {
                const crack = _smooth(0.9, 0.985, fbm(x, y, { px: period, octaves: 3, seed: seed + 7, ridged: true }));
                h -= crack * 0.55; s = h - crack * 0.35; r = 0.45 + crack * 0.5;
            } else if (style === 'puddles') {
                const w = _smooth(0.56, 0.66, fbm(x, y, { px: Math.max(1, period >> 1), octaves: 3, seed: seed + 3 }));
                h = h * (1 - w * 0.8); wet[k] = w; r = 0.55 - w * 0.5;
            } else if (style === 'streaks') {
                const st = fbm(x, y, { px: period * 4, py: Math.max(1, period >> 1), octaves: 3, seed: seed + 5 });
                h = h * 0.6 + st * 0.4; s = h; r = 0.4 + st * 0.3;
            } else if (style === 'rock') {
                const facet = fbm(x, y, { px: period, octaves: 4, seed: seed + 9, ridged: true });
                h = h * 0.55 + facet * 0.45; s = h; r = 0.35 + (1 - facet) * 0.5;
            } else if (style === 'asphalt') {           // fine grit, damp hollows
                const w = _smooth(0.42, 0.62, fbm(x, y, { px: 3, octaves: 3, seed: seed + 3 }));
                s = h * 0.5 + _hash(i, j, seed) * 0.35 - w * 0.2; h = h * 0.35 + _hash(i, j, seed + 1) * 0.10 * (1 - w); r = 0.75 - w * 0.7;
            } else if (style === 'slabs') {             // paving stones, 8 × 16 to the tile, staggered
                const row = Math.floor(y * 16), gx = (x * 8 + (row % 2) * 0.5) % 8, fx = gx % 1, fy = (y * 16) % 1;
                const joint = Math.min(_smooth(0, 0.04, Math.min(fx, 1 - fx)), _smooth(0, 0.08, Math.min(fy, 1 - fy)));
                const w = _smooth(0.45, 0.65, fbm(x, y, { px: 3, octaves: 3, seed: seed + 3 })), stone = _hash(Math.floor(gx), row, seed + 5);
                s = (h * 0.45 + stone * 0.4) * (0.35 + 0.65 * joint) - w * 0.12; h = h * 0.12 + joint * 0.16 + stone * 0.02; r = (0.7 - w * 0.6) * (0.5 + 0.5 * joint);
            } else if (style === 'water') {
                h = fbm(x, y, { px: period, octaves: 4, seed }) * 0.7 + fbm(x, y, { px: period * 2, py: period, octaves: 3, seed: seed + 11 }) * 0.3;
            }
            height[k] = h; shade[k] = s; rgh[k] = r;
        }
    }

    // Normal map from height (central differences with wrap-around → seamless)
    const nrm = new Uint8Array(n * 4), rough8 = new Uint8Array(n * 4);
    for (let j = 0; j < size; j++) {
        for (let i = 0; i < size; i++) {
            const k = j * size + i;
            const l = height[j * size + ((i - 1 + size) % size)], rr = height[j * size + ((i + 1) % size)];
            const d = height[((j - 1 + size) % size) * size + i], u = height[((j + 1) % size) * size + i];
            let nx = (l - rr) * normalStrength, ny = (d - u) * normalStrength, nz = 1;
            const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
            nrm[k * 4] = (nx * 0.5 + 0.5) * 255; nrm[k * 4 + 1] = (ny * 0.5 + 0.5) * 255;
            nrm[k * 4 + 2] = (nz * 0.5 + 0.5) * 255; nrm[k * 4 + 3] = 255;
            // Roughness lives in the G channel (three.js convention)
            const rv = THREE.MathUtils.clamp(rough[0] + (rough[1] - rough[0]) * rgh[k], 0.02, 1);
            rough8[k * 4] = rough8[k * 4 + 1] = rough8[k * 4 + 2] = rv * 255; rough8[k * 4 + 3] = 255;
        }
    }
    const out = {
        normalMap: _dataTexture(nrm, size, false),
        roughnessMap: _dataTexture(rough8, size, false)
    };

    if (style !== 'water') {
        const ca = new THREE.Color(colorA), cb = new THREE.Color(colorB), c = new THREE.Color();
        const col = new Uint8Array(n * 4);
        for (let k = 0; k < n; k++) {
            const speckle = 0.92 + _hash(k, 17, seed) * 0.16;
            c.copy(ca).lerp(cb, THREE.MathUtils.clamp(shade[k], 0, 1));
            if (wet[k] > 0) c.multiplyScalar(1 - wet[k] * 0.35);   // wet patches read darker
            c.convertLinearToSRGB();   // the texture is tagged sRGB
            col[k * 4] = Math.min(255, c.r * 255 * speckle);
            col[k * 4 + 1] = Math.min(255, c.g * 255 * speckle);
            col[k * 4 + 2] = Math.min(255, c.b * 255 * speckle);
            col[k * 4 + 3] = 255;
        }
        out.map = _dataTexture(col, size, true);
    }
    if (key) _surfaceCache.set(key, out);
    return out;
}

/** Soft radial blob used as baked contact shadow / ambient occlusion under objects. */
let _blobTex = null;
export function getContactShadowTexture() {
    if (_blobTex) return _blobTex;
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.45, 'rgba(0,0,0,0.6)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
    _blobTex = new THREE.CanvasTexture(c);
    return _blobTex;
}

/** Black→white radial falloff, used as an alphaMap for painted light glows. */
let _glowTex = null;
export function getGlowTexture() {
    if (_glowTex) return _glowTex;
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, '#fff'); g.addColorStop(0.4, '#777'); g.addColorStop(1, '#000');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
    return (_glowTex = new THREE.CanvasTexture(c));
}

let _blobMat = null;
export function getContactShadowMaterial() {
    if (!_blobMat) {
        _blobMat = new THREE.MeshBasicMaterial({
            map: getContactShadowTexture(), color: 0x000000, transparent: true, opacity: 0.55,
            depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, fog: false
        });
        _blobMat.userData.shared = true;   // never disposed by Car/World cleanup
    }
    return _blobMat;
}

// ============================================================================
// Studio environment — RoomEnvironment's ceiling panels act as soft boxes, so
// car paint and chrome pick up broad, soft highlights (the "soft box key").
// ============================================================================

export function createStudioEnvironment(renderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    return env;
}

// ============================================================================
// Height fog — patches three's fog chunks once: on top of the theme's exp²
// distance fog, a patchy layer hugs the ground and thins with altitude, so the
// arena floor sits in haze while mountain peaks stay clear.
// ============================================================================

const HEIGHT_FOG_STRENGTH = 0.55;   // max extra haze at ground level
const HEIGHT_FOG_FALLOFF = 0.11;    // per world unit of altitude

THREE.ShaderChunk.fog_pars_vertex = /* glsl */`
#ifdef USE_FOG
    varying float vFogDepth;
    varying vec3 vFogWorldPos;
#endif`;
THREE.ShaderChunk.fog_vertex = /* glsl */`
#ifdef USE_FOG
    vFogDepth = - mvPosition.z;
    vFogWorldPos = ( inverse( viewMatrix ) * mvPosition ).xyz;
#endif`;
THREE.ShaderChunk.fog_pars_fragment = /* glsl */`
#ifdef USE_FOG
    uniform vec3 fogColor;
    varying float vFogDepth;
    varying vec3 vFogWorldPos;
    #ifdef FOG_EXP2
        uniform float fogDensity;
    #else
        uniform float fogNear;
        uniform float fogFar;
    #endif
    float fogHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
    float fogNoise( vec2 p ) {
        vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
        return mix( mix( fogHash( i ), fogHash( i + vec2( 1, 0 ) ), f.x ),
                    mix( fogHash( i + vec2( 0, 1 ) ), fogHash( i + vec2( 1, 1 ) ), f.x ), f.y );
    }
#endif`;
THREE.ShaderChunk.fog_fragment = /* glsl */`
#ifdef USE_FOG
    #ifdef FOG_EXP2
        float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
        float groundRate = fogDensity * 3.0;
    #else
        float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
        float groundRate = 3.0 / max( fogFar, 1.0 );
    #endif
    float patches = 0.6 + 0.8 * fogNoise( vFogWorldPos.xz * 0.035 );
    float heightFade = exp( - max( vFogWorldPos.y, 0.0 ) * ${HEIGHT_FOG_FALLOFF.toFixed(3)} );
    float ground = ( 1.0 - exp( - vFogDepth * groundRate ) ) * heightFade * patches * ${HEIGHT_FOG_STRENGTH.toFixed(3)};
    fogFactor = clamp( 1.0 - ( 1.0 - fogFactor ) * ( 1.0 - ground ), 0.0, 1.0 );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`;

// ============================================================================
// Post-processing shaders
// ============================================================================

// Display-space colour grade: lift/gain tint, saturation, contrast, vignette + dither.
const GradeShader = {
    uniforms: {
        tDiffuse: { value: null },
        lift: { value: new THREE.Vector3() },
        gain: { value: new THREE.Vector3(1, 1, 1) },
        saturation: { value: 1.1 },
        contrast: { value: 1.06 },
        vignette: { value: 0.18 },
        pixel: { value: new THREE.Vector2() },       // size of one pixel of the picture that comes in
        sharpen: { value: 0.5 }
    },
    vertexShader: /* glsl */`
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
    fragmentShader: /* glsl */`
        uniform sampler2D tDiffuse;
        uniform vec3 lift, gain;
        uniform float saturation, contrast, vignette, sharpen;
        uniform vec2 pixel;
        varying vec2 vUv;
        void main() {
            // Contrast-adaptive sharpening (after AMD CAS): crisp detail, no halos around edges that are sharp already
            vec4 tex = texture2D( tDiffuse, vUv );
            vec3 n = texture2D( tDiffuse, vUv + vec2( 0.0, pixel.y ) ).rgb, s = texture2D( tDiffuse, vUv - vec2( 0.0, pixel.y ) ).rgb;
            vec3 e = texture2D( tDiffuse, vUv + vec2( pixel.x, 0.0 ) ).rgb, w = texture2D( tDiffuse, vUv - vec2( pixel.x, 0.0 ) ).rgb;
            vec3 low = min( tex.rgb, min( min( n, s ), min( e, w ) ) ), high = max( tex.rgb, max( max( n, s ), max( e, w ) ) );
            vec3 k = - sqrt( clamp( min( low, 1.0 - high ) / max( high, 1e-4 ), 0.0, 1.0 ) ) * mix( 0.1, 0.2, sharpen );
            vec3 p = clamp( ( tex.rgb + ( n + s + e + w ) * k ) / ( 1.0 + 4.0 * k ), 0.0, 1.0 );
            vec3 c = p * gain + lift * ( 1.0 - p );
            float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
            c = mix( vec3( l ), c, saturation );
            c = ( c - 0.5 ) * contrast + 0.5;
            float v = smoothstep( 0.95, 0.35, length( ( vUv - 0.5 ) * vec2( 1.2, 1.0 ) ) );
            c *= mix( 1.0 - vignette, 1.0, v );
            c += ( fract( sin( dot( vUv * 1000.0, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5 ) / 255.0;
            gl_FragColor = vec4( clamp( c, 0.0, 1.0 ), tex.a );
        }`
};

const GRADES = {
    wasteland: { lift: [0.025, 0.012, 0.0], gain: [1.06, 1.0, 0.9], saturation: 1.12, contrast: 1.07 },
    toxic:     { lift: [0.0, 0.018, 0.022], gain: [1.0, 1.0, 0.95], saturation: 0.95, contrast: 1.08 },
    storm:     { lift: [0.005, 0.01, 0.025], gain: [0.94, 0.97, 1.05], saturation: 0.86, contrast: 1.12 },
    city:      { lift: [0.012, 0.004, 0.034], gain: [1.03, 0.98, 1.08], saturation: 1.18, contrast: 1.06 },
    toy:       { lift: [0.0, 0.0, 0.006], gain: [1.02, 1.0, 1.0], saturation: 1.12, contrast: 1.03 }
};

// ============================================================================
// PostFX — quality switch + render path
// ============================================================================

export class PostFX {
    constructor(renderer, scene, camera, isMobile) {
        this.renderer = renderer;
        this.scene = scene;
        this.camera = camera;
        this.isMobile = isMobile;
        this.onQualityChange = null;
        this.setting = PostFX.loadSetting();
        this.quality = this.setting === 'auto' ? (isMobile ? 'low' : 'high') : this.setting;
        this._fpsFrames = 0; this._fpsTime = 0; this._fpsWarmup = 5; this._autoDropped = false;
        // Adaptive resolution: `scale` of the full pixel ratio currently drawn
        this._ratio = this._fullRatio();
        renderer.setPixelRatio(this._ratio);
        this.scale = 1; this._res = { frames: 0, time: 0, wait: 4, before: 0, good: 0, useless: 0 };
        this._grade = GRADES.wasteland;
        this.smooth = !isMobile;        // 4× MSAA; given up first when High is too slow
        this.composer = null;           // built the first time High is used
        if (this.quality === 'high') this._buildComposer();
    }

    static loadSetting() {
        try { const v = localStorage.getItem(GFX_KEY); return ['high', 'low', 'auto'].includes(v) ? v : 'auto'; }
        catch { return 'auto'; }
    }

    /** Pixels drawn per CSS pixel at full sharpness: the screen's own, up to what a phone or laptop can bear. */
    _fullRatio() { return Math.min(window.devicePixelRatio, !this.isMobile || this.quality === 'high' ? 2 : 1.5); }

    /**
     * Fewest pixels Auto-resolution may go down to. High stays close to the screen's own
     * resolution: fewer would look worse than Low.
     */
    get _minScale() { return this.quality === 'high' ? 0.8 : Math.min(1, Math.max(0.75, 1 / this._ratio)); }

    _buildComposer() {
        const w = window.innerWidth, h = window.innerHeight, pr = this._ratio * this.scale;
        // Colours are finished while the scene is drawn, as in Low, not afterwards: haze stays thin, edges are
        // smoothed in the colours you see, and one pass is saved. three.js does that only for targets marked like this.
        const target = new THREE.WebGLRenderTarget(w * pr, h * pr, { colorSpace: THREE.SRGBColorSpace });
        this.composer = new EffectComposer(this.renderer, target);
        for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) { t.isXRRenderTarget = true; t.texture.internalFormat = 'RGBA8'; }
        this.composer.setPixelRatio(pr);
        this.composer.setSize(w, h);

        this.composer.addPass(new RenderPass(this.scene, this.camera));
        this.fxaa = new ShaderPass(FXAAShader);              // the cheap way, for computers that can't hold 4× MSAA
        this.composer.addPass(this.fxaa);
        this.grade = new ShaderPass(GradeShader);
        this.composer.addPass(this.grade);
        this._sizeFxaa(w, h);
        this._setSmooth(this.smooth);
        this._applyGrade();
    }

    /** Compile the scene's shaders in the background, for the target they will be drawn to. */
    async prepare() {
        const r = this.renderer;
        if (this.quality === 'high') this._highReady = true;
        r.setRenderTarget(this.quality === 'high' ? this.composer.renderTarget1 : null);
        const compiled = r.compileAsync(this.scene, this.camera);
        r.setRenderTarget(null);
        await compiled;
    }

    /** Edges: four samples for every pixel of the 3D picture (sharp), or FXAA afterwards (cheap). */
    _setSmooth(on) {
        this.smooth = on;
        const c = this.composer;
        if (!c) return;
        this.fxaa.enabled = !on;
        // The scene is always drawn into renderTarget2 (see render): only that needs the samples.
        const samples = on ? 4 : 0;
        if (c.renderTarget2.samples !== samples) { c.renderTarget2.samples = samples; c.renderTarget2.dispose(); }
        this._sizeFxaa(window.innerWidth, window.innerHeight);
    }

    _sizeFxaa(w, h) {
        const pr = this._ratio * this.scale;
        this.fxaa.uniforms.resolution.value.set(1 / (w * pr), 1 / (h * pr));
        this.grade.uniforms.pixel.value.set(1 / (w * pr), 1 / (h * pr));
        this.grade.uniforms.sharpen.value = this.scale < 1 || !this.smooth ? 1 : 0.35;
    }

    setSize(w, h) {
        if (!this.composer) return;
        this.composer.setPixelRatio(this._ratio * this.scale);
        this.composer.setSize(w, h);
        this._sizeFxaa(w, h);
    }

    setTheme(theme) {
        this._grade = GRADES[theme] || GRADES.wasteland;
        if (this.composer) this._applyGrade();
    }

    _applyGrade() {
        const g = this._grade;
        const u = this.grade.uniforms;
        u.lift.value.fromArray(g.lift); u.gain.value.fromArray(g.gain);
        u.saturation.value = g.saturation; u.contrast.value = g.contrast;
    }

    /** G key: auto → high → low → auto. */
    cycleSetting() {
        const order = ['auto', 'high', 'low'];
        this.setting = order[(order.indexOf(this.setting) + 1) % order.length];
        try { localStorage.setItem(GFX_KEY, this.setting); } catch { /* private mode */ }
        this._autoDropped = false; this._fpsWarmup = 3;
        this._setSmooth(!this.isMobile);
        this._setQuality(this.setting === 'auto' ? (this.isMobile ? 'low' : 'high') : this.setting);
        toast(`Graphics: ${this.setting.toUpperCase()}${this.setting === 'auto' ? ` (${this.quality})` : this.setting !== this.quality ? ' — getting ready…' : ''}`);
    }

    /** First switch to High: keep playing on Low while its shaders compile in the background. */
    async _prepareHigh() {
        if (!this.composer) this._buildComposer();
        const r = this.renderer;
        this.onQualityChange?.('high');             // give the scene its High materials…
        r.setRenderTarget(this.composer.renderTarget1);
        const compiled = r.compileAsync(this.scene, this.camera);
        r.setRenderTarget(null);
        this.onQualityChange?.('low');              // …only for as long as it takes to list them
        await compiled.catch(() => {});
        this._highReady = true;
    }

    _setQuality(q) {
        const request = this._request = (this._request || 0) + 1;
        if (q === this.quality) return;
        if (q === 'high' && !this._highReady) {
            this._prepareHigh().then(() => { if (request === this._request) this._setQuality('high'); });
            return;
        }
        this.quality = q;
        this._ratio = this._fullRatio();
        this._setScale(1, true);
        this._res = { frames: 0, time: 0, wait: 3, before: 0, good: 0, useless: 0 };
        if (this.onQualityChange) this.onQualityChange(q);
    }

    // Auto mode: if High can't hold ~30 fps, drop to Low once (never flips back on its own).
    _watchFps(delta) {
        if (this.setting !== 'auto' || this.quality !== 'high' || this._autoDropped) return;
        if (delta > 0.5) { this._fpsFrames = this._fpsTime = 0; this._fpsWarmup = 2; return; }     // window covered or a round loading: says nothing about speed
        if (this._fpsWarmup > 0) { this._fpsWarmup -= delta; return; }
        this._fpsFrames++; this._fpsTime += delta;
        if (this._fpsTime >= 4) {
            const fps = this._fpsFrames / this._fpsTime;
            this._fpsFrames = 0; this._fpsTime = 0;
            if (fps < 28) {
                this._autoDropped = true;
                this._setQuality('low');
                toast('Graphics: AUTO (low) — change it with ' + (this.isMobile ? '⚙' : 'G'));
            }
        }
    }

    /** In High only the 3D picture gets fewer pixels; the last pass draws it sharpened at the screen's full resolution. */
    _setScale(s, always = false) {
        if (s === this.scale && !always) return;
        this.scale = s;
        this.renderer.setPixelRatio(this._ratio * (this.quality === 'high' ? 1 : s));
        this.setSize(window.innerWidth, window.innerHeight);
    }

    /**
     * Adaptive resolution: below ~45 fps draw fewer pixels, with room to spare draw
     * more again. If fewer pixels did not help (the limit is elsewhere, or the phone
     * caps the frame rate), go back to the sharper picture and wait longer each time before trying again.
     */
    _watchResolution(delta) {
        const r = this._res;
        if (delta > 0.25) return;       // tab was hidden or a round was loading
        if (r.wait > 0) { r.wait -= delta; return; }
        r.frames++; r.time += delta;
        if (r.time < 1.5) return;
        const fps = r.frames / r.time, min = this._minScale, slow = this.quality === 'high' ? 36 : 45;
        r.frames = r.time = 0;
        if (r.before) {
            if (r.before.smooth) { r.before = 0; return; }
            const helped = fps > r.before.fps * 1.06;
            if (!helped) { this._setScale(r.before.scale); r.before = 0; r.wait = 20 * 3 ** r.useless++; return; }
            r.before = 0;
        }
        if (fps < slow && this.quality === 'high' && this.smooth) {       // cheaper edges first: a sharp picture matters more
            r.before = { smooth: true }; r.good = 0; r.wait = 0.5;
            this._setSmooth(false);
        } else if (fps < slow && this.scale > min) {
            r.before = { fps, scale: this.scale }; r.good = 0; r.wait = 0.5;
            this._setScale(Math.max(min, this.scale * 0.8));
        } else if (fps > 56 && this.scale < 1) {
            if (++r.good >= 6) { r.good = 0; r.wait = 0.5; this._setScale(Math.min(1, this.scale * 1.12)); }
        } else r.good = 0;
    }

    render(delta) {
        this._watchFps(delta);
        this._watchResolution(delta);
        const c = this.composer;
        if (this.quality === 'high') { c.readBuffer = c.renderTarget2; c.writeBuffer = c.renderTarget1; c.render(delta); }
        else this.renderer.render(this.scene, this.camera);
    }

    dispose() {
        if (!this.composer) return;
        this.composer.renderTarget1.dispose();
        this.composer.renderTarget2.dispose();
    }
}

let _toastTimer = null;
export function toast(text) {
    let el = document.getElementById('gfx-toast');
    if (!el) {
        el = document.createElement('div');
        el.id = 'gfx-toast';
        el.style.cssText = 'position:fixed;left:50%;bottom:12%;transform:translateX(-50%);z-index:60;' +
            'padding:8px 16px;border-radius:6px;background:rgba(10,10,10,0.75);color:#eee;' +
            'font:600 14px system-ui,sans-serif;letter-spacing:0.05em;pointer-events:none;transition:opacity .3s';
        document.body.appendChild(el);
    }
    el.textContent = text; el.style.opacity = '1';
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => { el.style.opacity = '0'; }, 2200);
}
