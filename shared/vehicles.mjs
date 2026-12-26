// ============================================================================
// vehicles.mjs — One table of vehicle data for the server, the physics and the
// browser. Metres, kilograms, seconds.
// ============================================================================

export const VEHICLES = {
    //        health  price   kg          m/s          m/s²       m/s²        tyre grip
    car:    { maxHealth:  80, price:  0, mass: 1100, maxSpeed: 45, accel: 15,   brake: 24, grip: 1.55,
              bodyW: 1.8, bodyH: 0.6,  bodyL: 4.0, cabinH: 0.45, wheelR: 0.52, wheelW: 0.30, comY: 0.42, stiffness: 42, travel: 0.30 },
    pickup: { maxHealth: 120, price: 10, mass: 1700, maxSpeed: 40, accel: 12.5, brake: 22, grip: 1.45,
              bodyW: 2.0, bodyH: 0.7,  bodyL: 4.5, cabinH: 0.5,  wheelR: 0.52, wheelW: 0.30, comY: 0.48, stiffness: 36, travel: 0.34 },
    van:    { maxHealth: 180, price: 25, mass: 2400, maxSpeed: 34, accel: 10.5, brake: 20, grip: 1.35,
              bodyW: 2.3, bodyH: 1.0,  bodyL: 5.0, cabinH: 0.65, wheelR: 0.52, wheelW: 0.30, comY: 0.55, stiffness: 34, travel: 0.32 },
    tank:   { maxHealth: 280, price: 50, mass: 4500, maxSpeed: 27, accel: 9,    brake: 18, grip: 1.40,
              bodyW: 2.8, bodyH: 0.85, bodyL: 5.5, cabinH: 0.5,  wheelR: 0.55, wheelW: 0.42, comY: 0.50, stiffness: 46, travel: 0.24 }
};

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
