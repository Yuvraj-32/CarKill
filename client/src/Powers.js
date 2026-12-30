// ============================================================================
// Powers.js — What power-ups look like: the crates, the shield round a car, the
// flames of nitro. The server decides who has what (shared/powers.mjs).
// ============================================================================
import * as THREE from 'three';
import { POWERS, POWER_IDS } from '../../shared/powers.mjs';
import { vehicleGeometry } from './Models.js';
import { plastic } from './Toy.js';

const glow = (paint, fragment, o = {}) => new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(paint) }, uTime: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, ...o,
    vertexShader: 'varying vec2 vUv; varying vec3 vN, vV; void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
    fragmentShader: `uniform vec3 uColor; uniform float uTime; varying vec2 vUv; varying vec3 vN, vV; void main() { float a; ${fragment} gl_FragColor = vec4(uColor * a, a); \n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n }`
});

let looks = null;
/** One set of materials for all crates of a kind. */
const lookOf = (kind) => (looks ??= Object.fromEntries(POWER_IDS.map(id => [id, {
    body: Object.assign(plastic(POWERS[id].color), { emissive: new THREE.Color(POWERS[id].color), emissiveIntensity: 0.12 }),
    beam: glow(POWERS[id].color, 'a = pow(1. - vUv.y, 2.2) * .9 * (.8 + .2 * sin(uTime * 3.));'),
    ring: glow(POWERS[id].color, 'float r = length(vUv - .5) * 2.; a = smoothstep(.72, .86, r) * smoothstep(1., .9, r) * 1.1 + smoothstep(1., .2, r) * .22;')
}])))[kind];
const beamGeo = new THREE.CylinderGeometry(1.5, 1.5, 7, 20, 1, true).translate(0, 3.5, 0), ringGeo = new THREE.PlaneGeometry(6.4, 6.4).rotateX(-Math.PI / 2);

export class Crates {
    /** @param states what lies at each place now: a power or null */
    constructor(scene, places, states) {
        this.scene = scene; this.time = 0;
        this.list = places.map(({ x, z }, i) => {
            const group = new THREE.Group(), body = new THREE.Mesh(), beam = new THREE.Mesh(beamGeo), ring = new THREE.Mesh(ringGeo);
            body.castShadow = true; ring.position.y = 0.06; ring.renderOrder = 2; beam.renderOrder = 4;
            group.position.set(x, 0, z); group.add(body, beam, ring); scene.add(group);
            const c = { group, body, beam, ring, size: 1, turn: i };
            this._show(c, states?.[i] ?? null);
            return c;
        });
    }
    _show(c, kind) {
        c.group.visible = !!kind;
        if (!kind) return;
        const look = lookOf(kind);
        c.body.geometry = vehicleGeometry('crate_' + kind); c.body.material = look.body; c.beam.material = look.beam; c.ring.material = look.ring;
    }
    set(i, kind) { const c = this.list[i]; if (!c) return; if (kind) c.size = 0; this._show(c, kind); }
    update(delta) {
        this.time += delta;
        if (looks) for (const k of POWER_IDS) looks[k].beam.uniforms.uTime.value = this.time;
        for (const c of this.list) {
            c.size += (1 - c.size) * Math.min(1, delta * 7);
            c.body.scale.setScalar(Math.max(0.001, c.size)); c.body.rotation.y = this.time * 1.1 + c.turn; c.body.position.y = 0.75 + Math.sin(this.time * 2.2 + c.turn) * 0.22;
        }
    }
    destroy() { this.list.forEach(c => this.scene.remove(c.group)); this.list = []; }
}

const bubbleGeo = new THREE.SphereGeometry(1, 28, 18);
let bubbleMat = null;
/** A see-through bubble round a car, on or off. */
export function setShield(car, on) {
    if (on && !car.bubble) {
        bubbleMat ??= glow(POWERS.shield.color, 'float rim = 1. - abs(dot(vN, vV)); a = pow(rim, 2.2) * 1.5 + .10 + .10 * step(.93, fract(vUv.y * 12. - uTime));', { side: THREE.FrontSide });
        const b = car.bubble = new THREE.Mesh(bubbleGeo, bubbleMat), s = car.spec;
        b.scale.set(s.bodyW / 2 + 1.15, (s.bodyH + s.cabinH) / 2 + 1.1, s.bodyL / 2 + 1.1); b.position.y = 0.95; b.renderOrder = 6; car.group.add(b);
    }
    if (car.bubble) { car.bubble.visible = on; if (on) bubbleMat.uniforms.uTime.value = performance.now() / 1000 % 1000; }
}
