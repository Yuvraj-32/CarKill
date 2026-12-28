// ============================================================================
// fit.mjs — Match the 2D cars to the 3D ones: run this after any change to the
// handling in shared/physics.mjs or shared/vehicles.mjs.
//   node training/fit.mjs       measures the 3D game and writes training/fit2d.mjs
// Flat cars have no springs or body roll; three small corrections per vehicle
// (front tyres, rear tyres, how lazily it turns) make up for that.
// ============================================================================
import fs from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { VEHICLE_IDS } from '../shared/vehicles.mjs';
import { ArenaPhysics } from '../shared/physics.mjs';

const file = new URL('./fit2d.mjs', import.meta.url);
if (!fs.existsSync(file)) fs.writeFileSync(file, 'export const FIT = {};\n');
const { Arena2D } = await import('./arena2d.mjs'), { handling } = await import('./compare.mjs');
await RAPIER.init();

const EMPTY = { boulders: [], trees: [], pits: [], grip: 1 }, off = (a, b) => Math.abs(a / b - 1), table = {};
for (const type of VEHICLE_IDS) {
    const real = handling(new ArenaPhysics(RAPIER, EMPTY), type); let best = null;
    for (let front = 0.8; front <= 1.05; front += 0.025) for (let rear = 0.7; rear <= 1.25; rear += 0.05) for (const inertia of [1, 1.15, 1.3]) {
        const sim = new Arena2D(EMPTY); sim.fit = { [type]: { front, rear, inertia } };
        const got = handling(sim, type), error = off(got.turn, real.turn) * 2 + off(got.drift, real.drift) + off(got.driftSpeed, real.driftSpeed) + off(got.turnSpeed, real.turnSpeed)
            + (Math.abs(front - 1) + Math.abs(rear - 1) + inertia - 1) * 0.03;     // no bigger corrections than needed
        if (!best || error < best.error) best = { error, front, rear, inertia };
    }
    table[type] = { front: +best.front.toFixed(3), rear: +best.rear.toFixed(2), inertia: best.inertia };
}
fs.writeFileSync(file, `// Written by training/fit.mjs — do not edit by hand.\nexport const FIT = {\n${Object.entries(table).map(([t, f]) => `    ${t}: ${JSON.stringify(f).replace(/"/g, '').replace(/([:,])/g, '$1 ')}`).join(',\n')}\n};\n`);
console.log(fs.readFileSync(file, 'utf8'));
