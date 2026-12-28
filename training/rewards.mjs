// ============================================================================
// rewards.mjs — What each personality is taught to want (Vehikill_Reward_Structure_V2.docx).
//
// 1 point = 1 % of a car's health. The document counts per tick of 1/60 s; a
// decision is 6 ticks. 1 px = 0.17 m. Changed for the 3D game: falling into a pit
// or the river costs at least 100, and the dodge timing fits real cars.
// ============================================================================
const TICKS = 6, KIND = { side: 2, rear: 1.5, headOn: 1 };
const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const RULES = {
    Berserker: { kill: 150, dead: 50, deal: 2, take: 0.25 },
    Survivor: { kill: 50, dead: 200, deal: 0.5, take: 1.5 },
    Matador: { kill: 100, dead: 100, deal: 1, take: 1 },
    Vulture: { kill: 100, dead: 100, deal: 1, take: 1.5 },
    Manager: { kill: 100, dead: 100, deal: 1, take: 1 }
};

export class Reward {
    constructor(style) { this.style = style; this.rule = RULES[style]; this.landed = 0; this.wall = 0; this.charge = null; this.clean = 0; }

    /** After every decision. duel, what act() said, and which car (i) is learning. */
    score(duel, r, i) {
        const R = this.rule, o = 1 - i, me = duel.views[i], foe = duel.views[o], t = duel.trackers[i], dt = 0.1; let sum = 0;
        this.wall -= dt; this.clean -= dt;
        for (const h of r.hits) {
            const deal = h.damage[o] * 100, take = h.damage[i] * 100;
            if (deal) { sum += deal * R.deal * (h.by === i ? KIND[h.type] : 1); if (h.by === i) this.landed++; }
            sum -= take * R.take;
            if (this.style === 'Matador' && h.by === i && h.type !== 'headOn' && this.clean > 0) { sum += 10; this.clean = 0; }
            this.charge = null;
        }
        if (r.bumps[i] > 4 && this.wall <= 0) { sum -= clamp(r.bumps[i] / 3, 5, 10); this.wall = 1; }
        if (r.died[o] === 'crash') {
            sum += R.kill;
            if (this.style === 'Vulture') sum += [0, 20, 16, 12, 9, 5, 2][this.landed] ?? 0;
        }
        if (r.died[i]) sum -= r.died[i] === 'crash' ? R.dead : Math.max(100, R.dead);
        if (r.over) return sum;

        const dx = foe.x - me.x, dz = foe.z - me.z, d = Math.hypot(dx, dz) || 1, seen = t.state === 'VISIBLE';
        const closing = -(foe.vx * dx + foe.vz * dz) / d, behind = (dx * foe.fx + dz * foe.fz) / d;          // 1: I am exactly behind it
        if (this.style === 'Berserker' && !seen) sum -= 0.005 * TICKS;
        if (this.style === 'Survivor') {
            this.hunted = closing > 4 ? 3 : (this.hunted ?? 0) - dt;
            if (seen && this.hunted > 0 && behind > 0 && d >= 17) sum += 0.005 * TICKS * behind;
            sum += 0.005 * TICKS * (duel.health[i] >= 0.999 ? 1 : 0.5);
        }
        if (this.style === 'Matador') sum += this._dodge(me, foe, dx, dz, d, closing);
        return sum;
    }

    /** A charge that would have hit me if I had stayed, and did not: the bullfighter's pass. */
    _dodge(me, foe, dx, dz, d, closing) {
        const speed = Math.hypot(foe.vx, foe.vz);
        if (!this.charge && speed > 8 && d < 34 && closing > 6) {
            const off = Math.abs(dx * foe.vz - dz * foe.vx) / speed;
            if (off < 2.2 && d / closing < 1.8) this.charge = { x: me.x, z: me.z, ux: foe.vx / speed, uz: foe.vz / speed, moved: null, time: 0 };
        }
        const c = this.charge;
        if (!c) return 0;
        c.time += 0.1;
        const aside = Math.abs((me.x - c.x) * c.uz - (me.z - c.z) * c.ux), pace = Math.hypot(me.vx, me.vz);
        if (c.moved === null && aside > 0.8) { c.moved = d / Math.max(4, closing); c.angle = pace > 1 ? Math.abs(me.vx * c.uz - me.vz * c.ux) / pace : 0; }
        const passed = (me.x - foe.x) * c.ux + (me.z - foe.z) * c.uz < -1;      // it has gone past me
        if (!passed && c.time < 3) return 0;
        this.charge = null;
        if (!passed || c.moved === null || aside < 1.5) return 0;
        const timing = clamp(1.6 - Math.abs(c.moved - 0.7) * 1.2), angle = clamp(c.angle * 1.1);
        this.clean = 3; this.dodges = (this.dodges ?? 0) + 1;
        return 20 * timing * angle + (timing >= 0.9 && angle >= 0.9 ? 10 : 0);
    }
}
