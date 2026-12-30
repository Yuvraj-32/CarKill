// ============================================================================
// vehicles.mjs — One table of vehicle data for the server, the physics and the
// browser. Metres, kilograms, seconds.
// ============================================================================

// Optional: ram   — how hard it hits compared with others of its weight (1)
//           tail  — grip left to the rear tyres on the handbrake, compared with the others (1)
//           clear — height of the underside, nose — how far the ram sticks out in front (m)
export const VEHICLES = {
    //        health  price   kg          m/s          m/s²       m/s²        tyre grip
    car:    { name: 'CAR', about: 'Quick, light and free', maxHealth: 80, price: 0, mass: 1100, maxSpeed: 45, accel: 15, brake: 24, grip: 1.55,
              bodyW: 1.8, bodyH: 0.6,  bodyL: 4.0, cabinH: 0.45, wheelR: 0.52, wheelW: 0.30, comY: 0.42, stiffness: 42, travel: 0.30 },
    super:  { name: 'SUPERCAR', about: 'The fastest of all, but fragile', maxHealth: 60, price: 40, mass: 1050, maxSpeed: 56, accel: 19, brake: 30, grip: 1.75, ram: 0.9,
              bodyW: 1.5, bodyH: 0.5,  bodyL: 4.6, cabinH: 0.35, wheelR: 0.44, wheelW: 0.38, comY: 0.34, stiffness: 54, travel: 0.20 },
    hotrod: { name: 'HOT ROD', about: 'Very fast, and it loves to drift', maxHealth: 90, price: 20, mass: 1250, maxSpeed: 50, accel: 17, brake: 23, grip: 1.45, tail: 0.75,
              bodyW: 1.7, bodyH: 0.6,  bodyL: 4.4, cabinH: 0.45, wheelR: 0.54, wheelW: 0.34, comY: 0.42, stiffness: 42, travel: 0.28 },
    buggy:  { name: 'BUGGY', about: 'Quickest off the line, tiny target', maxHealth: 65, price: 8, mass: 780, maxSpeed: 43, accel: 20, brake: 25, grip: 1.55,
              bodyW: 1.5, bodyH: 0.5,  bodyL: 3.5, cabinH: 0.70, wheelR: 0.50, wheelW: 0.36, comY: 0.40, stiffness: 36, travel: 0.36 },
    pickup: { name: 'PICKUP', about: 'A tough all-rounder', maxHealth: 120, price: 10, mass: 1700, maxSpeed: 40, accel: 12.5, brake: 22, grip: 1.45,
              bodyW: 2.0, bodyH: 0.7,  bodyL: 4.5, cabinH: 0.5,  wheelR: 0.52, wheelW: 0.30, comY: 0.48, stiffness: 36, travel: 0.34 },
    monster:{ name: 'MONSTER', about: 'Huge wheels, soft springs, big hits', maxHealth: 160, price: 35, mass: 2700, maxSpeed: 38, accel: 12.5, brake: 21, grip: 1.40, ram: 1.1, clear: 0.62,
              bodyW: 1.9, bodyH: 0.9,  bodyL: 4.4, cabinH: 0.6,  wheelR: 0.84, wheelW: 0.58, comY: 0.72, stiffness: 28, travel: 0.48 },
    van:    { name: 'VAN', about: 'Armoured and steady', maxHealth: 180, price: 25, mass: 2400, maxSpeed: 34, accel: 10.5, brake: 20, grip: 1.35,
              bodyW: 2.3, bodyH: 1.0,  bodyL: 5.0, cabinH: 0.65, wheelR: 0.52, wheelW: 0.30, comY: 0.55, stiffness: 34, travel: 0.32 },
    fire:   { name: 'FIRE ENGINE', about: 'Heavy, long, still quite quick', maxHealth: 210, price: 30, mass: 3400, maxSpeed: 34, accel: 10.5, brake: 19, grip: 1.36, ram: 1.05,
              bodyW: 2.2, bodyH: 0.95, bodyL: 6.0, cabinH: 0.6,  wheelR: 0.56, wheelW: 0.32, comY: 0.54, stiffness: 38, travel: 0.28 },
    tank:   { name: 'TANK', about: 'A rolling fortress', maxHealth: 280, price: 50, mass: 4500, maxSpeed: 27, accel: 9, brake: 18, grip: 1.40, tail: 0.6,
              bodyW: 2.8, bodyH: 0.85, bodyL: 5.5, cabinH: 0.5,  wheelR: 0.55, wheelW: 0.42, comY: 0.50, stiffness: 46, travel: 0.24 },
    plough: { name: 'SNOW PLOUGH', about: 'Nothing hits harder', maxHealth: 230, price: 55, mass: 5400, maxSpeed: 28, accel: 9.5, brake: 18, grip: 1.40, ram: 1.35, nose: 0.95,
              bodyW: 2.4, bodyH: 1.0,  bodyL: 5.4, cabinH: 0.8,  wheelR: 0.62, wheelW: 0.42, comY: 0.56, stiffness: 44, travel: 0.26 },
    bus:    { name: 'BATTLE BUS', about: 'Very long and the hardest to kill', maxHealth: 320, price: 60, mass: 5200, maxSpeed: 27, accel: 8.8, brake: 17, grip: 1.36, ram: 1.05, tail: 0.5,
              bodyW: 2.4, bodyH: 1.0,  bodyL: 7.0, cabinH: 0.9,  wheelR: 0.56, wheelW: 0.34, comY: 0.58, stiffness: 42, travel: 0.26 }
};
export const VEHICLE_IDS = Object.keys(VEHICLES);
/** Everybody begins a round in this one; the others are bought with coins after a wreck. */
export const START_VEHICLE = 'car';

/** How hard a ram by `attacker` hurts `victim`, 1 = two equal cars. */
export function ramWeight(attacker, victim) {
    return Math.max(0.75, Math.min(1.5, Math.sqrt(attacker.mass / victim.mass))) * (attacker.ram ?? 1);
}

/** 0…1 bars for the menus. */
export function vehicleStats(id) {
    const s = VEHICLES[id], all = Object.values(VEHICLES), hit = (v) => Math.sqrt(v.mass) * (v.ram ?? 1);
    const part = (f) => f(s) / Math.max(...all.map(f));
    return { speed: part(v => v.maxSpeed), launch: part(v => v.accel), health: part(v => v.maxHealth), ram: part(hit) };
}

export const vehicleSpec = (type) => VEHICLES[type] || VEHICLES.car;
export const validVehicle = (type) => (Object.hasOwn(VEHICLES, type) ? type : 'car');

/** Wheel centres at rest, relative to the ground point under the car: FL, FR, RL, RR. (+z = forward) */
export function wheelLayout(spec) {
    const x = spec.bodyW / 2 + spec.wheelW / 2 + 0.05, z = spec.bodyL * 0.35;
    return [
        { x: -x, z,     front: true },  { x, z,     front: true },
        { x: -x, z: -z, front: false }, { x, z: -z, front: false }
    ];
}
