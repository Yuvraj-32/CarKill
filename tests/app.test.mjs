// The Android app's updates: the file list, what the server offers, and the Java part that fetches it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync as readFile, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appBundle } from '../server/appBundle.mjs';
import { PROTOCOL, SHELL } from '../shared/version.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), PORT = 3391, URL_ = `http://127.0.0.1:${PORT}`;
const bundle = appBundle(ROOT);
let server;
test.before(async () => {
    server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, PORT, LEARN: '0' }, stdio: 'ignore' });
    for (let i = 0; i < 100; i++) { try { await fetch(`${URL_}/arena`); return; } catch { await new Promise(r => setTimeout(r, 100)); } }
    throw new Error('The server did not start');
});
test.after(() => server.kill());

test('the list has the game and its libraries, and the same files give the same version', () => {
    for (const f of ['index.html', 'src/main.js', 'shared/version.mjs', 'vendor/rapier/rapier.mjs', 'assets/models/car.glb']) assert.ok(bundle.files.has(f), f);
    assert.ok(!bundle.files.has('app-config.js'), 'belongs to the APK'); assert.equal(appBundle(ROOT).version, bundle.version);
});

test('the server offers every file exactly as listed', async () => {
    const a = await (await fetch(`${URL_}/arena`)).json(); assert.deepEqual([a.app, a.shell, a.protocol], [bundle.version, SHELL, PROTOCOL]);
    const m = await (await fetch(`${URL_}/app/manifest.json`)).json(); assert.equal(m.version, bundle.version);
    await Promise.all(m.files.map(async ([name, sha, size]) => {
        const b = Buffer.from(await (await fetch(`${URL_}/app/files/${name}?v=${sha}`)).arrayBuffer());
        assert.equal(b.length, size, name); assert.equal(createHash('sha256').update(b).digest('hex'), sha, name);
    }));
    for (const bad of ['server/index.js', '..%2f..%2fpackage.json', 'app-config.js']) assert.equal((await fetch(`${URL_}/app/files/${bad}`)).status, 404, bad);
});

const JAVA = [process.env.JAVA_HOME, 'C:/Program Files/Android/Android Studio/jbr'].find(d => d && existsSync(path.join(d, 'bin')));
test("the app's updater: fetches, checks, reuses, continues", { skip: !JAVA && 'no Java here' }, () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wreck-app-')), www = path.join(dir, 'www');
    try {
        for (const [name, f] of bundle.files) { const t = path.join(www, name); mkdirSync(path.dirname(t), { recursive: true }); writeFileSync(t, f.body ?? readFile(f.file)); }
        writeFileSync(path.join(www, 'app-config.js'), '//'); writeFileSync(path.join(dir, 'list.txt'), bundle.list.map(l => l.join(' ')).join('\n'));
        const java = (exe, ...a) => { const r = spawnSync(path.join(JAVA, 'bin', exe), a, { encoding: 'utf8' }); assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout; };
        java('javac', '-encoding', 'UTF-8', '-d', path.join(dir, 'c'), path.join(ROOT, 'mobile/android/app/src/main/java/com/wreckoning/game/GameFiles.java'), path.join(ROOT, 'mobile/test/GameFilesTest.java'));
        const out = java('java', '-cp', path.join(dir, 'c'), 'com.wreckoning.game.GameFilesTest', URL_, path.join(dir, 'root'), bundle.version, path.join(dir, 'list.txt'), www);
        assert.equal(out.match(/^ok /gm).length, 7, out);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
