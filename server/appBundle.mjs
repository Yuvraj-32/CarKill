// ============================================================================
// appBundle.mjs — The game files as the Android app needs them: a list with a
// fingerprint (sha-256) of each. mobile/build.mjs packs exactly this list into the
// APK, and the server offers it, so an installed app can fetch what has changed.
// ============================================================================
import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';

const TEXT = /\.(js|mjs|css|html|json|svg)$/, NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*(\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/;
/** Same bytes from a Windows and a Linux checkout. */
const text = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

/** Map: path in the app → { file } or { body }, with { sha, size }. And the version: a fingerprint of all of it. */
export function appBundle(root) {
    const files = new Map(), lib = (...p) => path.join(root, 'node_modules', ...p);
    for (const [dir, to] of [['client', ''], ['shared', 'shared/']])
        for (const f of globSync('**/*.*', { cwd: path.join(root, dir) })) { const file = path.join(root, dir, f); files.set(to + f.replaceAll('\\', '/'), TEXT.test(f) ? { body: Buffer.from(text(file)) } : { file }); }

    // Libraries: only the files the game really loads.
    files.set('vendor/three/build/three.module.min.js', { file: lib('three/build/three.module.min.js') });
    files.set('vendor/three/build/three.core.min.js', { file: lib('three/build/three.core.min.js') });
    files.set('vendor/rapier/rapier.mjs', { file: lib('@dimforge/rapier3d-compat/dist/rapier.mjs') });
    files.set('vendor/socket.io.min.js', { file: lib('socket.io/client-dist/socket.io.min.js') });
    const addon = (f) => {                       // path inside three/examples/jsm
        const to = 'vendor/three/examples/jsm/' + f;
        if (files.has(to)) return;
        files.set(to, { file: lib('three/examples/jsm', f) });
        for (const [, next] of readFileSync(lib('three/examples/jsm', f), 'utf8').matchAll(/from\s+'(\.[^']+)'/g)) addon(path.posix.join(path.posix.dirname(f), next));
    };
    for (const [name, { body }] of [...files]) if (/^src\/.*\.js$/.test(name)) for (const [, a] of body.toString().matchAll(/from\s+'three\/addons\/([^']+)'/g)) addon(a);

    // The page: app-config.js belongs to the APK (which server, how old the app itself is) and is never replaced.
    const tag = '<script src="/socket.io/socket.io.js"></script>', page = files.get('index.html').body.toString();
    if (!page.includes(tag)) throw new Error('index.html no longer loads socket.io the way the app expects');
    files.set('index.html', { body: Buffer.from(page.replace(tag, '<script src="/app-config.js"></script>\n  <script src="/vendor/socket.io.min.js"></script>')) });

    for (const [name, f] of files) {
        if (!NAME.test(name)) throw new Error(`The app cannot store a file called "${name}"`);
        const data = f.body ?? readFileSync(f.file); f.size = data.length; f.sha = createHash('sha256').update(data).digest('hex');
    }
    const list = [...files].map(([name, { sha, size }]) => [name, sha, size]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    return { files, list, version: createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0, 16) };
}
