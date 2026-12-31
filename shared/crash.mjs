// ============================================================================
// crash.mjs — What kind of crash it was and how much it hurts. Shared by the 3D
// game and the 2D training arena, so a bot learns exactly the rules it will meet.
// ============================================================================
import { ramWeight } from './vehicles.mjs';

export const CRASH = {
    pushSpeed: 0.5,                        // m/s towards the other car from which touching it is a push
    pushClaim: 3,                          // s: who falls into the river or a pit this soon after a push was pushed in
    minHitSpeed: 3,                        // m/s closing speed below which a bump is harmless
    minDamage: 10,
    headOn: 0.6, rear: 1, side: 1.4,       // damage by crash type; a head-on hurts both cars
    charge: 0.5,                           // 0 … 1: how much of a head-on's damage moves from the slower car to the faster one
    cooldownMs: 300                        // per pair of cars
};

/** How far in front of a car's middle a point is (m), or how much of a direction points forwards. */
const forwards = (car, x, z) => x * car.fx + z * car.fz;
const noseOf = (car, at) => forwards(car, at.x - car.x, at.z - car.z);
const atEnd = (car, at) => Math.abs(noseOf(car, at)) > car.bodyL / 2 - 0.9;

/** Which part of a car was touched, given the level direction towards the other car. */
function struckPart(car, x, z, at) {
    const along = forwards(car, x, z);
    // The ram sticks out in front, so its corners still count as the front.
    if (along > 0.7 || (along > 0.35 && noseOf(car, at) > car.bodyL / 2)) return 'front';
    return along < -0.7 ? 'rear' : 'side';
}

/**
 * Two cars met. a, b: { x, z, fx, fz (level forward direction), vx, vz (before the crash), bodyL };
 * nx, nz: level direction of the push from a to b; at: { x, z } where they touched.
 * speedA/speedB = how fast each was moving towards the other; partA/partB = 'front' | 'rear' | 'side'.
 */
export function describeCrash(a, b, nx, nz, at) {
    const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1;
    const speedA = (a.vx * dx + a.vz * dz) / len, speedB = -(b.vx * dx + b.vz * dz) / len;
    let partA = struckPart(a, nx, nz, at), partB = struckPart(b, -nx, -nz, at);
    if (partA === 'side' && partB === 'side') {     // corner on corner pushes sideways: go by how they came together
        const vx = a.vx - b.vx, vz = a.vz - b.vz, v = Math.hypot(vx, vz) || 1;
        if (atEnd(a, at)) partA = struckPart(a, vx / v, vz / v, at);
        if (atEnd(b, at)) partB = struckPart(b, -vx / v, -vz / v, at);
    }
    return { speedA, speedB, closing: speedA + speedB, partA, partB };
}

/**
 * Who is hurt depends on the crash: two noses meeting hurt both cars; otherwise the car
 * that was hit in the side or rear. If no nose was involved, the faster one hit.
 * @returns {{ type, aHits, toA, toB, force }} damage to each car in health points
 */
export function crashDamage({ speedA, speedB, closing, partA, partB }, specA, specB) {
    const noseA = partA === 'front', noseB = partB === 'front';
    const aHits = noseA === noseB ? speedA >= speedB : noseA;
    const type = noseA && noseB ? 'headOn' : (aHits ? partB : partA) === 'side' ? 'side' : 'rear';
    const force = (from, to) => Math.min(closing * 1.2, 50) * ramWeight(from, to);      // heavier rams hurt more
    const hurt = (from, to) => Math.max(force(from, to) * 0.4, CRASH.minDamage) * CRASH[type];
    const lean = type === 'headOn' ? CRASH.charge * Math.max(-1, Math.min(1, (speedA - speedB) / Math.max(1, Math.abs(speedA) + Math.abs(speedB)))) : 0;      // + = a was faster
    return { type, aHits, force: aHits ? force(specA, specB) : force(specB, specA),
             toA: !aHits || type === 'headOn' ? hurt(specB, specA) * (1 + lean) : 0,
             toB: aHits || type === 'headOn' ? hurt(specA, specB) * (1 - lean) : 0 };
}
