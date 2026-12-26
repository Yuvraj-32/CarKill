// Checks a running game server from outside: files are served, and a player can
// join and drive. Usage: node tests/smoke.mjs http://localhost:3000
import { io } from 'socket.io-client';
import { unpackCar } from '../shared/prediction.mjs';

const url = process.argv[2] || 'http://localhost:3000';
const fail = (why) => { console.error('FAILED:', why); process.exit(1); };
setTimeout(() => fail('timed out'), 60000).unref();

for (let i = 0; ; i++) {                                    // the server may still be starting
    try { if ((await fetch(url)).ok) break; } catch { /* not up yet */ }
    if (i >= 30) fail('the server never answered');
    await new Promise(r => setTimeout(r, 1000));
}
for (const file of ['src/main.js', 'style.css', 'menu.css', 'assets/thumbs/super.webp', 'assets/models/super.glb', 'shared/physics.mjs', 'assets/models/car.glb', 'vendor/rapier/rapier.mjs', 'vendor/three/build/three.module.js']) {
    const r = await fetch(`${url}/${file}`);
    if (!r.ok) fail(`${file} → ${r.status}`);
}
console.log('files: ok');

const socket = io(url);
let seq = 1, start = null, far = 0;
socket.on('connect', () => socket.emit('playerJoin', { name: 'Smoke', vehicleType: 'car' }));
socket.on('init', () => setInterval(() => { socket.emit('input', seq, [[1, 0], [1, 0], [1, 0]]); seq += 3; }, 50));
socket.on('snap', (tick, cars) => {
    const me = cars.map(unpackCar).find(c => c.id === socket.id);
    if (!me) return;
    start ??= me.state.p;
    far = Math.max(far, Math.hypot(me.state.p[0] - start[0], me.state.p[2] - start[2]));
    if (far > 5) { console.log(`driving: ok (the server moved the car ${far.toFixed(1)} m)`); process.exit(0); }
});
setTimeout(() => fail(`the car moved only ${far.toFixed(1)} m`), 15000).unref();
