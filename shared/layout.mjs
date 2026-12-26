// ============================================================================
// layout.mjs — Where everything in the arena stands. Pure data, no rendering.
// Used by the server (physics) and the browser (physics + visuals), so both
// always agree. Units are metres: x/z in [0, 300], y up, ground at y = 0.
// ============================================================================

export const ARENA_SIZE = 300;
export const HALF = ARENA_SIZE / 2;
export const ARENA_MARGIN = 4;          // invisible wall distance from the edge

export const RIVER = { z1: HALF - 12, z2: HALF + 12, bedY: -3.0, waterY: -0.85 };
export const BRIDGES = [{ x: 80, w: 10, len: 30 }, { x: 220, w: 10, len: 30 }];
export const RAMPS = [
    { x: 40,  z: 132, rotY: 0,       w: 10, d: 12, height: 4 },
    { x: 150, z: 168, rotY: Math.PI, w: 10, d: 12, height: 4 },
    { x: 260, z: 132, rotY: 0,       w: 10, d: 12, height: 4 }
];

/** Mulberry32 — small deterministic random generator returning [0, 1). */
export function createSeededRng(seed) {
    let s = seed >>> 0;
    return function () {
        s += 0x6D2B79F5;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const near = (a, x, z, d) => Math.hypot(a.x - x, a.z - z) < d;
const onRamp = (x, z, pad) => RAMPS.some(r => Math.abs(x - r.x) < r.w / 2 + pad && Math.abs(z - r.z) < r.d / 2 + pad + 14);

/**
 * buildLayout(seed) → { boulders, trees, pits, sand, mountains }
 * Every item gets its own `seed` so visuals can vary per item without
 * disturbing where anything stands.
 */
export function buildLayout(seed) {
    const rng = createSeededRng((seed ^ 0x3c6ef372) >>> 0);
    const pick = (margin) => ({ x: margin + rng() * (ARENA_SIZE - margin * 2), z: margin + rng() * (ARENA_SIZE - margin * 2) });
    const itemSeed = () => Math.floor(rng() * 0xffffffff);
    const out = { boulders: [], trees: [], pits: [], sand: [], mountains: [] };

    const place = (list, count, margin, riverPad, ok, make) => {
        for (let tries = 0; tries < count * 12 && list.length < count; tries++) {
            const p = pick(margin), extra = make();
            if (Math.abs(p.z - HALF) < riverPad || !ok(p, extra)) continue;
            list.push({ ...p, ...extra, seed: itemSeed() });
        }
    };

    place(out.boulders, 13, 30, 20,
        (p, e) => !onRamp(p.x, p.z, 4) && !out.boulders.some(b => near(b, p.x, p.z, b.radius + e.radius + 7)),
        () => ({ radius: 1.5 + rng() * 2.5, rotX: rng() * Math.PI, rotY: rng() * Math.PI }));

    place(out.trees, 28, 15, 18,
        p => !onRamp(p.x, p.z, 3) && !out.boulders.some(b => near(b, p.x, p.z, 8)) && !out.trees.some(t => near(t, p.x, p.z, 6)),
        () => ({ height: 3 + rng() * 3, trunkRadius: 0.25 + rng() * 0.15, rotY: rng() * Math.PI * 2 }));

    place(out.pits, 5, 35, 24,
        (p, e) => !onRamp(p.x, p.z, 8) && ![...out.boulders, ...out.trees].some(o => near(o, p.x, p.z, e.radius + 6)) &&
            !out.pits.some(o => near(o, p.x, p.z, 25)),
        () => ({ radius: 3 + rng() * 2.5 }));

    place(out.sand, 8, 25, 18, () => true, () => ({ radius: 8 + rng() * 18 }));

    // Mountains ring the arena. Their feet stay outside the invisible wall, so
    // cars can never drive into the rock.
    for (let i = 0; i < 170; i++) {
        const side = Math.floor(rng() * 4), along = -25 + rng() * (ARENA_SIZE + 50);
        const radius = 12 + rng() * 30, height = 25 + rng() * 50;
        const off = radius * 1.05 + rng() * 22 - 2;
        const [x, z] = side === 0 ? [along, -off] : side === 1 ? [along, ARENA_SIZE + off]
                     : side === 2 ? [-off, along] : [ARENA_SIZE + off, along];
        out.mountains.push({ x, z, radius, height, rotY: rng() * Math.PI, tint: 0.82 + rng() * 0.3, variant: rng() });
    }
    return out;
}

/** A clear spot to spawn a car: away from water, pits, rocks, trees and other cars. */
export function findSpawn(layout, others = [], rng = Math.random) {
    let best = null, bestScore = -1;
    for (let i = 0; i < 40; i++) {
        const x = 22 + rng() * (ARENA_SIZE - 44), z = 22 + rng() * (ARENA_SIZE - 44);
        if (Math.abs(z - HALF) < 30 || onRamp(x, z, 5)) continue;
        if (layout.pits.some(p => near(p, x, z, p.radius + 9))) continue;
        if (layout.boulders.some(b => near(b, x, z, b.radius + 6)) || layout.trees.some(t => near(t, x, z, 5))) continue;
        const score = others.length ? Math.min(...others.map(o => Math.hypot(o.x - x, o.z - z))) : 1;
        if (score > bestScore) { bestScore = score; best = { x, z }; }
        if (!others.length || bestScore > 60) break;
    }
    return best || { x: 60, z: 60 };
}
