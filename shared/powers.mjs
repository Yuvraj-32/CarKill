// ============================================================================
// powers.mjs — Power-ups: what each one does, for the server, the physics and the
// browser. Only maps whose layout has `crates` use them (Toy Land).
// A player carries one at a time and chooses when to use it.
// ============================================================================

export const POWERS = {
    nitro:  { name: 'NITRO',     icon: '🚀', color: '#ff7a1a', about: 'A burst of speed',
              seconds: 3, accel: 1.7, speed: 1.3 },           // times the car's own acceleration and top speed
    repair: { name: 'REPAIR',    icon: '🔧', color: '#35c94a', about: 'Fixes part of the damage',
              heal: 0.4 },                                    // share of full health
    shield: { name: 'SHIELD',    icon: '🛡️', color: '#2b9bff', about: 'Blocks the next hit',
              seconds: 10 },
    shock:  { name: 'SHOCKWAVE', icon: '💥', color: '#b04dff', about: 'Damages nearby cars and throws them away',
              radius: 12, push: 22, lift: 3.5,                // m, m/s given to a middle-weight car right beside it
              damage: 20,                                     // right beside it; half of that at the edge
              claim: 5 }                                      // s: who falls into the river or a pit this soon after was pushed in
};
export const POWER_IDS = Object.keys(POWERS);
export const CRATE = { range: 3.2, backAfter: 12 };            // m to pick one up; seconds until the next one lies there

/** Damage a shockwave does to a car `d` metres away. */
export const shockDamage = (d) => POWERS.shock.damage * (1 - 0.5 * Math.min(1, d / POWERS.shock.radius));

/** Speed (m/s: x, z) a shockwave at `from` gives a car of `mass` kg at `to`, or null when it is too far away. */
export function shockPush(from, to, mass) {
    const dx = to.x - from.x, dz = to.z - from.z, d = Math.hypot(dx, dz), { radius, push } = POWERS.shock;
    if (d > radius) return null;
    const k = push * (1 - 0.55 * d / radius) * Math.max(0.6, Math.min(1.25, Math.sqrt(1700 / mass))) / (d || 1);
    return { x: d ? dx * k : 0, z: d ? dz * k : push };
}
