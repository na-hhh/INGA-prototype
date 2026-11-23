import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

// Éditeur INGA : « Enregistrer » écrit le monde édité dans src/data/<nom>.json,
// versionné avec le projet. Serveur de dev uniquement, requêtes locales
// seulement, et seulement depuis la page elle-même (en-tête + origine).
// Ces fichiers ne déclenchent pas de rechargement à chaud : la page en cours
// garde son état, la prochaine ouverture lit la version enregistrée.
const DATA = path.resolve('src/data');
function ingaEditorSave() {
  return {
    name: 'inga-editor-save',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__inga/save', (req, res) => {
        const ip = req.socket.remoteAddress || '';
        const origin = req.headers.origin || '';
        const local = /^(::1|127\.|::ffff:127\.)/.test(ip);
        const sameSite = !origin || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
        if (!local || !sameSite || req.headers['x-inga-editor'] !== '1') { res.statusCode = 403; res.end('refusé'); return; }
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
        const name = new URL(req.url, 'http://x').searchParams.get('file') || '';
        if (!/^[a-z0-9-]{1,40}$/.test(name)) { res.statusCode = 400; res.end('nom invalide'); return; }
        let body = '';
        req.on('data', (c) => { body += c; if (body.length > 8e6) req.destroy(); });
        req.on('end', () => {
          try {
            const obj = JSON.parse(body);
            fs.mkdirSync(DATA, { recursive: true });
            fs.writeFileSync(path.join(DATA, name + '.json'), JSON.stringify(obj, null, 2) + '\n');
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify({ ok: true, file: 'src/data/' + name + '.json' }));
          } catch (e) {
            res.statusCode = 400;
            res.end(String(e.message || e));
          }
        });
      });
    },
    handleHotUpdate({ file }) {
      if (file.startsWith(DATA + path.sep)) return [];
    },
  };
}

// Éditeur de niveaux (/level-editor.html, src/leveleditor/) : liste des
// modèles et des surfaces scannées sous public/, lecture et écriture des
// niveaux dans src/data/levels/<nom>.json. Mêmes gardes que ci-dessus.
function levelEditorApi() {
  const pub = path.resolve('public'), levels = path.join(DATA, 'levels');
  const walk = (dir, out = []) => {
    let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { /* absent */ }
    for (const e of list) {
      const p = path.join(dir, e.name);
      let dir2 = e.isDirectory();
      if (e.isSymbolicLink()) { try { dir2 = fs.statSync(p).isDirectory(); } catch { continue; } }
      if (dir2) walk(p, out);
      else out.push('/' + path.relative(pub, p).split(path.sep).join('/'));
    }
    return out;
  };
  return {
    name: 'inga-level-editor',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/editor', (req, res) => {
        const send = (code, body) => {
          res.statusCode = code;
          res.setHeader('content-type', 'application/json');
          res.end(typeof body === 'string' ? body : JSON.stringify(body));
        };
        const ip = req.socket.remoteAddress || '', origin = req.headers.origin || '';
        const local = /^(::1|127\.|::ffff:127\.)/.test(ip);
        const sameSite = !origin || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
        if (!local || !sameSite || req.headers['x-editor'] !== '1') return send(403, { error: 'refusé' });
        const url = new URL(req.url, 'http://x');
        try {
          if (url.pathname === '/assets') {
            const files = walk(pub);
            let saved = [];
            try { saved = fs.readdirSync(levels); } catch { /* aucun */ }
            return send(200, {
              models: files.filter((f) => /\.(glb|gltf)$/i.test(f) && !f.startsWith('/assets/dummy/')).sort(),
              surfaces: files.filter((f) => /^\/assets\/surface\/.*_Diffuse\.jpg$/.test(f)).map((f) => path.basename(f).replace('_Diffuse.jpg', '')).sort(),
              levels: saved.filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort(),
            });
          }
          if (url.pathname === '/level') {
            const name = url.searchParams.get('name') || '';
            if (!/^[a-z0-9_-]{1,64}$/.test(name)) return send(400, { error: 'nom invalide' });
            const file = path.join(levels, name + '.json');
            if (req.method === 'GET') return send(200, fs.readFileSync(file, 'utf8'));
            if (req.method === 'PUT') {
              let body = '';
              req.on('data', (c) => { body += c; if (body.length > 3e7) req.destroy(); });
              req.on('end', () => {
                try {
                  JSON.parse(body);
                  fs.mkdirSync(levels, { recursive: true });
                  fs.writeFileSync(file, body);
                  send(200, { ok: true });
                } catch (e) { send(400, { error: String(e.message || e) }); }
              });
              return;
            }
          }
          send(404, { error: 'introuvable' });
        } catch (e) { send(500, { error: String(e.message || e) }); }
      });
    },
  };
}

// Plusieurs pages : l'éditeur de niveaux (/level-editor.html) ;
// Plusieurs pages : la galerie à la racine, les plantes (L-systèmes, liane,
// feuille qui sèche, cellules) sous /plants/.
export default defineConfig({
  plugins: [ingaEditorSave(), levelEditorApi()],
  build: {
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: {
        main: 'index.html',
        plants: 'plants/index.html',
        vines: 'plants/vines.html',
        leaf: 'plants/leaf.html',
        cells: 'plants/cells.html',
        levelEditor: 'level-editor.html',
        game: 'game.html',
      },
    },
  },
});
