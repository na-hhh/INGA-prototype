#!/usr/bin/env node
// Installer un paquet d'œuvre dans la galerie, sans l'atelier :
//   node outils/installer.mjs sorties/<id>.oeuvre.zip [/chemin/de/la/galerie] [--nouvel-accrochage]
// (par défaut : la galerie à côté, ../INGA-prototype ; l'accrochage d'une
// œuvre déjà dans la galerie est gardé, sauf --nouvel-accrochage)
import fs from 'node:fs';
import path from 'node:path';
import { installerPaquet } from '../lib/installer.mjs';

const args = process.argv.slice(2), opts = args.filter((a) => a.startsWith('--')), pos = args.filter((a) => !a.startsWith('--'));
if (!pos[0]) { console.log('usage : node outils/installer.mjs <paquet.oeuvre.zip> [galerie] [--nouvel-accrochage]'); process.exit(1); }
const ici = path.dirname(new URL(import.meta.url).pathname);
const galerie = path.resolve(pos[1] || path.join(ici, '..', '..', 'INGA-prototype'));
try {
  const r = installerPaquet(new Uint8Array(fs.readFileSync(pos[0])), galerie, { garderAccrochage: !opts.includes('--nouvel-accrochage') });
  console.log(`${r.nouvelle ? 'Nouvelle œuvre' : 'Œuvre mise à jour'} : ${r.id}\n  images → ${r.dossier}\n  catalogue → ${path.join(galerie, 'src', 'oeuvres.json')}`);
} catch (e) { console.error('Erreur : ' + e.message); process.exit(1); }
