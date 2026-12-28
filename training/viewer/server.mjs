// The 2D arena viewer, only on this computer:  node training/viewer/server.mjs  →  http://localhost:3100
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), app = express();
for (const dir of ['shared', 'training', 'server/bots']) app.use('/' + dir, express.static(path.join(ROOT, dir)));
app.use('/vendor/rapier', express.static(path.join(ROOT, 'node_modules/@dimforge/rapier3d-compat/dist')));
app.get('/', (_req, res) => res.redirect('/training/viewer/index.html'));
app.listen(3100, '127.0.0.1', () => console.log('2D arena viewer: http://localhost:3100'));
