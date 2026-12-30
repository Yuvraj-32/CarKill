// ToyStage.js — The start screen's scenery for Toy Land: a play table of studded
// plates. Everything pops up out of the floor when the map is chosen.
import * as THREE from 'three';
import { loadMapModels, vehicleGeometry } from './Models.js';
import { getContactShadowMaterial } from './Graphics.js';
import { plastic } from './Toy.js';
import { POWERS } from '../../shared/powers.mjs';

//  model, x, z, size, turn, colour of its 'Paint' parts, options (ky: height, y, spin, drift, flat: no shadow)
const THINGS = [
    ['rainbow', 0, -19, .145, 0, null, { flat: 1 }],
    ['brickhill0', -15, -27, 8, .3, '#2b8fc9', { ky: 5.2, flat: 1 }], ['brickhill1', 15, -28, 9, 1.2, '#63bd45', { ky: 5.6, flat: 1 }], ['brickhill0', 1, -31, 8, 2, '#f0b429', { ky: 3.4, flat: 1 }],
    ['castle', -8.6, -14, .62, .38, '#3b78d8'], ['turret', 9.4, -14.5, .36, 0, '#e03131'], ['turret', 12.6, -16.5, .29, 0, '#3b78d8'],
    ['tower1', 5.4, -9.6, 1.25, .5, '#e03131'], ['tower0', -4.9, -9.8, 1.1, -.4, '#f7b500'], ['tower2', 8.4, -8.6, 1.0, .2, '#2b8fc9'], ['tower0', -12.4, -9.5, 1.3, .9, '#e8590c'],
    ['toytree0', -8.2, -7.8, .72, 0, '#2f9e44'], ['toytree1', 11.6, -9.8, .85, 1, '#74b816'], ['toytree1', -10.6, -5.8, .6, 2, '#f08c00'], ['toytree0', 3.3, -13.5, .7, 1.5, '#37b24d'], ['toytree0', 9.6, -4.9, .55, .7, '#66a80f'], ['toytree1', -2.4, -13.8, .62, .2, '#2f9e44'],
    ['crate_nitro', -5.7, -2.9, .62, .4, POWERS.nitro.color, { spin: .7 }], ['crate_shield', 5.7, -2.9, .62, -.4, POWERS.shield.color, { spin: -.7 }], ['crate_repair', -3.1, -6.6, .52, .9, POWERS.repair.color, { spin: .6 }], ['crate_shock', 3.1, -6.6, .52, 0, POWERS.shock.color, { spin: -.6 }],
    ['loose', -6.6, .6, .42, .5, '#e03131'], ['loose', 6.9, .2, .42, -.7, '#f7b500'], ['loose', 6.1, 1.5, .34, 1.1, '#2b8fc9'], ['loose', -7.4, -1.6, .36, 2.2, '#2b8fc9'],
    ['flower', -5.6, 1.9, .9, 0, '#ff6fae'], ['flower', -7.6, .1, 1, 1, '#ffffff'], ['flower', 7.8, -1.4, 1, 2, '#ff6fae'], ['flower', 4.9, 2.6, .9, .4, '#ffd43b'],
    ['cloud', -8.5, -25, .42, .1, null, { y: 7.6, drift: .5, flat: 1 }], ['cloud', 8.8, -26, .5, -.1, null, { y: 6.6, drift: .35, flat: 1 }]
];

export class ToyStage {
    constructor(scene) { this.scene = scene; this.group = new THREE.Group(); this.group.visible = false; scene.add(this.group); this.things = []; this.k = 0; this.time = 0; this.age = 0; this.mats = []; }

    async _load() {
        try { await loadMapModels('toy'); } catch { this._loading = null; return; }        // no connection: just the floor and the sky
        const mats = new Map(), mat = (c) => { if (!mats.has(c)) { const m = plastic(c); mats.set(c, m); this.mats.push(m); } return mats.get(c); };
        THINGS.forEach(([name, x, z, size, turn, paint = null, o = {}], i) => {
            const m = new THREE.Mesh(vehicleGeometry(name), mat(paint)); m.position.set(x, o.y ?? 0, z); m.rotation.y = turn; m.scale.setScalar(.001); this.group.add(m);
            let shade = null;
            if (!o.flat) { const b = m.geometry; b.boundingBox ?? b.computeBoundingBox(); const s = b.boundingBox; shade = new THREE.Mesh(SHADE, getContactShadowMaterial()); shade.position.set(x, .014, z); shade.rotation.y = turn; shade.renderOrder = 3; shade.userData.size = [(s.max.x - s.min.x) * size * 1.5, (s.max.z - s.min.z) * size * 1.5]; this.group.add(shade); }
            this.things.push({ m, shade, size, ky: (o.ky ?? size), o, x, y: o.y ?? 0, wait: .05 + i * .028 });
        });
        this.age = 0;
    }

    /** on: Toy Land is chosen. Returns 0…1: how much of the stage is toy. */
    update(dt, on, calm) {
        if (on) this._loading ??= this._load();
        this.k += ((on ? 1 : 0) - this.k) * (1 - Math.exp(-dt * (on ? 4 : 6)));
        this.group.visible = this.k > .02;
        if (!this.group.visible) { this.age = 0; return this.k; }
        this.time += calm ? 0 : dt; if (on) this.age += dt;
        for (const { m, shade, size, ky, o, x, y, wait } of this.things) {
            const t = this.age - wait, up = t <= 0 ? .001 : calm ? 1 : 1 - Math.exp(-t * 6) * Math.cos(t * 13), s = Math.max(.001, on ? up : Math.min(up, this.k));       // springs up a little too far
            m.scale.set(size * s, ky * s, size * s);
            if (o.spin) { m.rotation.y += o.spin * dt; m.position.y = .18 + .1 * Math.sin(this.time * 2 + x); }
            if (o.drift) m.position.x = x + Math.sin(this.time * .12 * o.drift + x) * 1.6;
            if (o.y) m.position.y = y + (1 - Math.min(1, s)) * 3;
            shade?.scale.set(shade.userData.size[0] * Math.min(1, s), 1, shade.userData.size[1] * Math.min(1, s));
        }
        return this.k;
    }
    dispose() { this.mats.forEach(m => m.dispose()); }
}
const SHADE = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
