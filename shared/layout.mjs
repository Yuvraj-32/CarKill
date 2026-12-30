// ============================================================================
// layout.mjs — Where everything in the arena stands. Pure data, no rendering.
// Used by the server (physics) and the browser (physics + visuals), so both
// always agree. Units are metres: x/z in [0, 300], y up, ground at y = 0.
// ============================================================================

import { MAPS } from './maps.mjs';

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

/** The city's street grid: avenues run along z over the bridges, streets along x. */
export const CITY = { avenues: [80, 220], streets: [50, 250], roadW: 14, lampEvery: 27 };

/** Toy Land uses the same grid for its smooth roads. Crates lie where roads and open ground meet. */
export const CRATES = [[80, 95], [220, 95], [80, 205], [220, 205], [150, 50], [150, 250], [32, 78], [268, 222], [268, 78], [32, 222]].map(([x, z]) => ({ x, z }));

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
 * buildLayout(seed, theme) → { grip, boulders, trees, pits, sand, mountains, crates? }
 * In the city these are drawn as kiosks and tanks, street lamps, holes in the
 * pavement and puddles; the physics treats them the same. Every item gets its own `seed` so visuals can vary per item without
 * disturbing where anything stands.
 */
export function buildLayout(seed, theme = 'wasteland') {
    const rng = createSeededRng((seed ^ 0x3c6ef372) >>> 0);
    const pick = (margin) => ({ x: margin + rng() * (ARENA_SIZE - margin * 2), z: margin + rng() * (ARENA_SIZE - margin * 2) });
    const itemSeed = () => Math.floor(rng() * 0xffffffff);
    const out = { grip: MAPS[theme]?.grip ?? 1, boulders: [], trees: [], pits: [], sand: [], mountains: [] };

    const place = (list, count, margin, riverPad, ok, make) => {
        for (let tries = 0; tries < count * 12 && list.length < count; tries++) {
            const p = pick(margin), extra = make();
            if (Math.abs(p.z - HALF) < riverPad || !ok(p, extra)) continue;
            list.push({ ...p, ...extra, seed: itemSeed() });
        }
    };

    if (theme === 'city') return buildCity(out, place, rng, itemSeed);
    if (theme === 'toy') return buildToy(out, place, rng);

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

function buildCity(out, place, rng, itemSeed) {
    const { avenues, streets, roadW, lampEvery } = CITY, kerb = roadW / 2 + 1.1;
    const offRoad = (p, pad) => avenues.every(x => Math.abs(p.x - x) > roadW / 2 + pad) && streets.every(z => Math.abs(p.z - z) > roadW / 2 + pad);

    // Lamps stand on the kerb, on alternating sides, with their arm over the road.
    const lamp = (x, z, rotY) => { if (!onRamp(x, z, 3)) out.trees.push({ x, z, height: 6.5, trunkRadius: 0.17, rotY, seed: itemSeed() }); };
    for (let i = 0, d = 14; d < ARENA_SIZE - 10; d += lampEvery, i++) {
        const side = i % 2 ? 1 : -1;
        if (Math.abs(d - HALF) > 20 && streets.every(s => Math.abs(d - s) > roadW / 2 + 2))
            for (const x of avenues) lamp(x + side * kerb, d, side > 0 ? -Math.PI / 2 : Math.PI / 2);
        if (avenues.every(a => Math.abs(d - a) > roadW / 2 + 2))
            for (const z of streets) lamp(d, z + side * kerb, side > 0 ? Math.PI : 0);
    }

    place(out.boulders, 13, 26, 22,
        (p, e) => offRoad(p, e.radius + 2.5) && !onRamp(p.x, p.z, 4) && !out.boulders.some(b => near(b, p.x, p.z, b.radius + e.radius + 9)),
        () => ({ radius: 1.7 + rng() * 1.7, rotX: 0, rotY: rng() * Math.PI }));
    place(out.pits, 5, 32, 24,
        (p, e) => offRoad(p, e.radius + 2) && !onRamp(p.x, p.z, 8) && !out.boulders.some(o => near(o, p.x, p.z, o.radius + e.radius + 6)) &&
            !out.pits.some(o => near(o, p.x, p.z, 30)),
        () => ({ radius: 3 + rng() * 2 }));
    place(out.sand, 26, 10, 17, p => !onRamp(p.x, p.z, 1), () => ({ radius: 2.5 + rng() * 6.5 }));
    return out;
}

/** Round brick towers, brick trees, pits of loose lava bricks. Everything stands on whole studs (1 m). */
function buildToy(out, place, rng) {
    const { avenues, streets, roadW } = CITY, whole = (list) => list.forEach(o => { o.x = Math.round(o.x); o.z = Math.round(o.z); });
    const clear = (p, pad) => avenues.every(x => Math.abs(p.x - x) > roadW / 2 + pad) && streets.every(z => Math.abs(p.z - z) > roadW / 2 + pad) &&
        !CRATES.some(c => near(c, p.x, p.z, pad + 7)) && !onRamp(p.x, p.z, pad + 1);
    place(out.boulders, 14, 26, 23,
        (p, e) => clear(p, e.radius + 2) && !out.boulders.some(b => near(b, p.x, p.z, b.radius + e.radius + 9)),
        () => ({ radius: 1.8 + rng() * 2, rotX: 0, rotY: Math.floor(rng() * 4) * Math.PI / 2 }));
    place(out.trees, 26, 14, 19,
        p => clear(p, 2.5) && !out.boulders.some(b => near(b, p.x, p.z, b.radius + 5)) && !out.trees.some(t => near(t, p.x, p.z, 7)),
        () => ({ height: 4 + rng() * 2.5, trunkRadius: 0.42, rotY: Math.floor(rng() * 4) * Math.PI / 2 }));
    place(out.pits, 5, 32, 25,
        (p, e) => clear(p, e.radius + 2) && ![...out.boulders, ...out.trees].some(o => near(o, p.x, p.z, (o.radius || 1) + e.radius + 5)) &&
            !out.pits.some(o => near(o, p.x, p.z, 30)),
        () => ({ radius: 3 + rng() * 2 }));
    whole(out.boulders); whole(out.trees); whole(out.pits);
    out.crates = CRATES;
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

/** Which way to face there: towards the middle, or the nearest direction with an open road ahead. */
export function openHeading(layout, x, z, ahead = 45) {
    const middle = Math.atan2(HALF - x, HALF - z);
    const blocked = (yaw) => {
        const s = Math.sin(yaw), c = Math.cos(yaw);
        const hits = (o, r) => { const dx = o.x - x, dz = o.z - z, t = dx * s + dz * c; return t > 0 && t < ahead + r && Math.abs(dx * c - dz * s) < r + 2.5; };
        return layout.boulders.some(b => hits(b, b.radius)) || layout.trees.some(t => hits(t, 0.5)) || layout.pits.some(p => hits(p, p.radius));
    };
    for (let i = 0; i < 24; i++) {                          // 0, +15°, −15°, +30°, …
        const yaw = middle + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 12;
        if (!blocked(yaw)) return yaw;
    }
    return middle;
}
