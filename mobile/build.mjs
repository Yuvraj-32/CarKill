// Puts the game into the Android app: copies it to www/, points it at the online server and,
// with --apk, builds the file to install. SERVER=https://… picks another server.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url)), GAME = path.join(HERE, '..'), WWW = path.join(HERE, 'www');
const SERVER = (process.env.SERVER || 'https://carkill-1.onrender.com').replace(/\/$/, '');
const lib = (...p) => path.join(GAME, 'node_modules', ...p);
const put = (from, to) => { const t = path.join(WWW, to); mkdirSync(path.dirname(t), { recursive: true }); copyFileSync(from, t); };

rmSync(WWW, { recursive: true, force: true });
cpSync(path.join(GAME, 'client'), WWW, { recursive: true });
cpSync(path.join(GAME, 'shared'), path.join(WWW, 'shared'), { recursive: true });

// Libraries: only the files the game really loads.
put(lib('three/build/three.module.min.js'), 'vendor/three/build/three.module.min.js');
put(lib('three/build/three.core.min.js'), 'vendor/three/build/three.core.min.js');
put(lib('@dimforge/rapier3d-compat/dist/rapier.mjs'), 'vendor/rapier/rapier.mjs');
put(lib('socket.io/client-dist/socket.io.min.js'), 'vendor/socket.io.min.js');
const seen = new Set();
const addon = (file) => {                       // path inside three/examples/jsm
    if (seen.has(file)) return;
    seen.add(file); put(lib('three/examples/jsm', file), 'vendor/three/examples/jsm/' + file);
    for (const [, next] of readFileSync(lib('three/examples/jsm', file), 'utf8').matchAll(/from\s+'(\.[^']+)'/g)) addon(path.posix.join(path.posix.dirname(file), next));
};
const { globSync } = await import('node:fs');
for (const f of globSync('src/**/*.js', { cwd: WWW })) for (const [, a] of readFileSync(path.join(WWW, f), 'utf8').matchAll(/from\s+'three\/addons\/([^']+)'/g)) addon(a);

let page = readFileSync(path.join(WWW, 'index.html'), 'utf8');
const tag = '<script src="/socket.io/socket.io.js"></script>';
if (!page.includes(tag)) throw new Error('index.html no longer loads socket.io the way this script expects');
page = page.replace(tag, `<script>window.WRECKONING_APP = ${JSON.stringify({ server: SERVER })};</script>\n  <script src="/vendor/socket.io.min.js"></script>`);
writeFileSync(path.join(WWW, 'index.html'), page);
console.log(`Game copied, playing on ${SERVER}`);

const run = (cmd, args, cwd, env) => { const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: true, env: { ...process.env, ...env } }); if (r.status) process.exit(r.status); };
if (existsSync(path.join(HERE, 'android'))) run('npx', ['cap', 'copy', 'android'], HERE);
if (process.argv.includes('--apk')) {
    // Android Studio brings the right Java; one from elsewhere may be too new.
    const jbr = 'C:/Program Files/Android/Android Studio/jbr', sdk = path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
    const env = { ...(existsSync(jbr) && { JAVA_HOME: jbr }), ...(!process.env.ANDROID_HOME && existsSync(sdk) && { ANDROID_HOME: sdk }) };
    run(process.platform === 'win32' ? '.\\gradlew.bat' : './gradlew', ['assembleDebug', '--console=plain', '-q'], path.join(HERE, 'android'), env);
    const out = path.join(HERE, 'Wreckoning.apk');
    copyFileSync(path.join(HERE, 'android/app/build/outputs/apk/debug/app-debug.apk'), out);
    console.log(`Ready: ${out} (${(statSync(out).size / 1e6).toFixed(1)} MB)`);
}
