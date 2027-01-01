// ---- L'atelier de scan : le petit serveur local ----
// `npm start` (ou `node serveur.mjs`), puis http://localhost:5198/
// Sert l'application, garde les paquets finis dans sorties/, et installe un
// paquet dans la galerie (dossier réglable dans l'atelier ; par défaut, la
// galerie à côté : ../INGA-prototype). N'écoute que sur cette machine.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { installerPaquet, ID_OK } from './lib/installer.mjs';

const ICI = path.dirname(new URL(import.meta.url).pathname);
const PORT = +(process.env.PORT || 5198);
const CONFIG = path.join(ICI, 'atelier.config.json');
const SORTIES = path.join(ICI, 'sorties');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.zip': 'application/zip' };

const lireConfig = () => { try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { return { galerie: path.resolve(ICI, '..', 'INGA-prototype') }; } };
const estGalerie = (g) => fs.existsSync(path.join(g, 'src', 'oeuvres.json')) && fs.existsSync(path.join(g, 'public', 'assets', 'oeuvres'));
const catalogue = (g) => { try { return JSON.parse(fs.readFileSync(path.join(g, 'src', 'oeuvres.json'), 'utf8')).oeuvres || []; } catch { return []; } };
const corps = (q, max = 400 * 1024 * 1024) => new Promise((ok, ko) => { const ch = []; let n = 0; q.on('data', (c) => { n += c.length; if (n > max) { ko(new Error('trop gros')); q.destroy(); } else ch.push(c); }); q.on('end', () => ok(Buffer.concat(ch))); q.on('error', ko); });
const json = (r, code, o) => { r.writeHead(code, { 'content-type': TYPES['.json'] }); r.end(JSON.stringify(o)); };

http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://localhost');
  try {
    if (u.pathname === '/api/config' && q.method === 'GET') {
      const c = lireConfig(), ok = estGalerie(c.galerie);
      return json(r, 200, { galerie: c.galerie, galerieOk: ok, oeuvres: ok ? catalogue(c.galerie).map((o) => ({ id: o.id, titre: o.titre, mur: o.mur, z: o.z, hauteur_m: o.hauteur_m, centre: o.centre, largeur_cm: o.largeur_cm, hauteur_cm: o.hauteur_cm, technique: o.technique, annee: o.annee, texte: o.texte })) : [] });
    }
    if (u.pathname === '/api/config' && q.method === 'POST') {
      const { galerie } = JSON.parse(await corps(q, 1e5));
      const g = path.resolve(String(galerie || ''));
      if (!estGalerie(g)) return json(r, 400, { erreur: `« ${g} » n'est pas une galerie INGA (src/oeuvres.json introuvable)` });
      fs.writeFileSync(CONFIG, JSON.stringify({ galerie: g }, null, 2) + '\n');
      return json(r, 200, { galerie: g, galerieOk: true });
    }
    if (u.pathname === '/api/sortie' && q.method === 'POST') {
      const id = u.searchParams.get('id') || '';
      if (!ID_OK.test(id)) return json(r, 400, { erreur: 'identifiant invalide' });
      fs.mkdirSync(SORTIES, { recursive: true });
      const f = path.join(SORTIES, id + '.oeuvre.zip');
      fs.writeFileSync(f, await corps(q));
      return json(r, 200, { fichier: f });
    }
    if (u.pathname === '/api/installer' && q.method === 'POST') {
      const c = lireConfig();
      const res = installerPaquet(new Uint8Array(await corps(q)), c.galerie, { garderAccrochage: u.searchParams.get('garder') !== '0' });
      return json(r, 200, { ...res, galerie: c.galerie });
    }
    // fichiers de l'application (jamais hors du dossier de l'atelier)
    let p = decodeURIComponent(u.pathname);
    // (la page et ses fichiers vivent dans app/ : l'adresse racine y mène)
    if (p === '/' || p === '/app') { r.writeHead(302, { location: '/app/' }); return r.end(); }
    if (p.endsWith('/')) p += 'index.html';
    const f = path.resolve(ICI, '.' + p);
    if (!f.startsWith(ICI + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory() || f.startsWith(path.join(ICI, '.git'))) { r.statusCode = 404; return r.end('introuvable'); }
    r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(f).pipe(r);
  } catch (e) { json(r, 500, { erreur: e.message }); }
}).listen(PORT, '127.0.0.1', () => console.log(`Atelier de scan INGA : http://localhost:${PORT}/  (galerie : ${lireConfig().galerie})`));
