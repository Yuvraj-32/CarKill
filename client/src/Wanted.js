// ============================================================================
// Wanted.js — MOST WANTED: a crown over the leader's car, and a pointer at the
// edge of the screen that shows everybody else where they are. Who it is and
// what a wreck pays is decided by the server (GameRoom.js).
// ============================================================================
import * as THREE from 'three';
import { loadCrown, vehicleGeometry } from './Models.js';
import { LOOK } from './Car.js';

const NEAR = 45;                    // m: from here the crown itself is easy to see
let gold = null;
const _p = new THREE.Vector3();

export class Wanted {
    constructor(scene) {
        this.id = null; this.time = 0;
        this.crown = new THREE.Mesh(); this.crown.visible = false; scene.add(this.crown);
        this.el = document.getElementById('wanted-marker'); this.arrow = this.el.querySelector('i'); this.far = this.el.querySelector('b');
        this._ready = false;
    }

    set(id) {
        this.id = id;
        if (!id || this._ready) return;
        loadCrown().then(() => {
            gold ??= new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.75, roughness: 0.25, emissive: 0xff9a10, emissiveIntensity: 0.22 });
            this.crown.geometry = vehicleGeometry('crown'); this.crown.material = gold; this._ready = true;
        }).catch(() => {});         // no connection: the pointer still works
    }

    /** @param own our id  @param hidden no pointer now (shop, end of the round) */
    update(delta, cars, camera, own, hidden) {
        const car = this.id && cars[this.id], shown = !!car && car.health > 0 && car.group.visible;
        this.crown.visible = shown && this._ready;
        if (shown) {
            this.time += delta;
            const p = car.group.position, far = p.distanceTo(camera.position);
            this.crown.position.set(p.x, p.y + LOOK[car.type].tagY + 0.45 + Math.sin(this.time * 2.4) * 0.09, p.z);
            this.crown.rotation.y = this.time * 1.3; this.crown.scale.setScalar(Math.max(0.85, Math.min(3, far / 20)));       // still visible far away
        }
        if (!shown || hidden || this.id === own) { this.el.hidden = true; return; }
        this._point(car, camera, cars[own]);
    }

    _point(car, camera, me) {
        const w = window.innerWidth, h = window.innerHeight, far = me ? me.group.position.distanceTo(car.group.position) : 0;
        _p.copy(car.group.position).setY(car.group.position.y + LOOK[car.type].tagY + 1.6).applyMatrix4(camera.matrixWorldInverse);
        const behind = _p.z > -0.5;
        if (behind) _p.z = -0.5;
        _p.applyMatrix4(camera.projectionMatrix);
        let x = _p.x, y = behind ? -Math.abs(_p.y) - 1 : _p.y;                 // behind us → at the bottom
        const inside = !behind && Math.abs(x) < 0.92 && Math.abs(y) < 0.8;
        this.el.hidden = inside && far < NEAR;
        if (this.el.hidden) return;
        // Keep it clear of the panels in the corners: onto an oval inside the screen.
        const over = Math.hypot(x / 0.8, y / 0.5);
        if (!inside && over > 0) { x /= over; y /= over; }
        const px = (x * 0.5 + 0.5) * w, py = (0.5 - y * 0.5) * h;
        this.el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) translate(-50%, -50%)`;
        this.arrow.style.transform = `rotate(${inside ? 90 : Math.atan2(-y * h, x * w) * 180 / Math.PI}deg)`;
        const text = `${Math.round(far)} m`; if (this.far.textContent !== text) this.far.textContent = text;
    }
}
