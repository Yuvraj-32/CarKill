// ============================================================================
// school.mjs — Keeps what bots learn from people on disk, for the local game.
//
//   lessons.json     which personality works (lessons.mjs), used at once
//   drive-*.bin      how people drive, for training/learn_from_people.mjs
//
// No names, no IDs, no addresses, no times: only what a driver could see, in the
// bots' own 57 numbers, and the pedals pressed 0.1 s later. 60 bytes a moment.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { SENSES, Tracker, viewCar, buildInputs, INPUT_COUNT } from './senses.mjs';
import { foeOf } from './drivers.mjs';
import { Lessons } from './lessons.mjs';

export const ROW = INPUT_COUNT + 3 + 3;             // senses, own last pedals, the pedals to learn
const FULL = 200e6, BLOCK = 300, IDLE = 50;         // stop at 200 MB; save every 30 s; 5 s without touching anything = not playing

export class School {
    /** dir: where to keep it, or null to only learn in memory. */
    constructor(dir = null) {
        this.dir = dir; this.pupils = new Map(); let saved = null; this.bytes = 0;
        if (dir) {
            fs.mkdirSync(dir, { recursive: true });
            try { saved = JSON.parse(fs.readFileSync(path.join(dir, 'lessons.json'), 'utf8')); } catch { /* first time, or damaged: start afresh */ }
            for (const f of fs.readdirSync(dir)) if (f.endsWith('.bin')) this.bytes += fs.statSync(path.join(dir, f)).size;
        }
        this.lessons = new Lessons(saved); this.savedCount = this.lessons.count;
    }

    /** Every tick, for every person: remember what they saw and what they did next. */
    watch(room, p) {
        if (!this.dir || room.tick % 6 || this.bytes >= FULL) return;
        let u = this.pupils.get(p.id);
        if (!u) this.pupils.set(p.id, u = { file: `drive-${randomBytes(6).toString('hex')}.bin`, trackers: new Map(), rows: Buffer.alloc(BLOCK * ROW), n: 0, x: new Float32Array(INPUT_COUNT), open: false, last: [0, 0, 0], still: 0 });
        const did = [p.steer, p.throttle, p.hand ? 1 : 0];
        u.still = did.every((v, i) => v === u.last[i]) && !did[0] && !did[1] ? u.still + 1 : 0;
        if (u.open && u.still < IDLE) {                                 // finish the moment 0.1 s ago
            const at = u.n * ROW, put = (i, v) => u.rows.writeInt8(Math.round(Math.max(-1, Math.min(1, v)) * 127), at + i);
            u.x.forEach((v, i) => put(i, v)); u.last.forEach((v, i) => put(INPUT_COUNT + i, v)); did.forEach((v, i) => put(INPUT_COUNT + 3 + i, v));
            if (++u.n === BLOCK) this._write(u);
        }
        u.last = did; u.open = false;
        if (p.health <= 0 || room.matchState !== 'playing') { u.trackers.clear(); return; }
        const me = viewCar(room.physics, p.id, p.vehicleType, p.health / p.maxHealth); let best = null, least = Infinity;
        for (const q of room.players.values()) {
            if (q === p) continue;
            let t = u.trackers.get(q.id); if (!t) u.trackers.set(q.id, t = new Tracker());
            t.look(room.layout, me, q.health > 0 ? viewCar(room.physics, q.id, q.vehicleType, q.health / q.maxHealth) : null);
            const f = foeOf({ me, t }); if (f && f.d < least) { least = f.d; best = t; }
        }
        if (best) { buildInputs(room.layout, me, best, SENSES.duelSeconds / 2, u.x); u.open = true; }
    }

    leave(id) { const u = this.pupils.get(id); if (u) { this._write(u); this.pupils.delete(id); } this.lessons.forget(id); this.save(); }
    _write(u) {
        if (!u.n) return;
        try { fs.appendFileSync(path.join(this.dir, u.file), u.rows.subarray(0, u.n * ROW)); this.bytes += u.n * ROW; } catch (e) { console.warn('[School] cannot save driving:', e.message); }
        u.n = 0;
    }

    /** Called now and then: writes the lessons if there are new ones. */
    save() {
        if (!this.dir || this.lessons.count === this.savedCount) return;
        const file = path.join(this.dir, 'lessons.json');
        try { fs.writeFileSync(file + '.new', JSON.stringify(this.lessons)); fs.renameSync(file + '.new', file); this.savedCount = this.lessons.count; } catch (e) { console.warn('[School] cannot save lessons:', e.message); }
    }
    get minutes() { return Math.round(this.bytes / ROW / 600); }
}
