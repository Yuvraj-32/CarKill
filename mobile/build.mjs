// Puts the game into the Android app: copies it to www/, points it at the online server and,
// with --apk, builds the file to install. SERVER=https://… picks another server.
import { existsSync, mkdirSync, rmSync, writeFileSync, copyFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { appBundle } from '../server/appBundle.mjs';
import { SHELL } from '../shared/version.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), GAME = path.join(HERE, '..'), WWW = path.join(HERE, 'www');
const SERVER = (process.env.SERVER || 'https://carkill-1.onrender.com').replace(/\/$/, '');

const { version, files, list } = appBundle(GAME);
rmSync(WWW, { recursive: true, force: true });
for (const [name, f] of files) { const t = path.join(WWW, name); mkdirSync(path.dirname(t), { recursive: true }); if (f.body) writeFileSync(t, f.body); else copyFileSync(f.file, t); }
writeFileSync(path.join(WWW, 'bundle.json'), JSON.stringify({ version }));              // which game files these are
writeFileSync(path.join(WWW, 'app-config.js'), `window.WRECKONING_APP = ${JSON.stringify({ server: SERVER, shell: SHELL })};\n`);
console.log(`Game ${version} copied (${list.length} files), playing on ${SERVER}`);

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
