// ---- Installer un paquet d'œuvre dans la galerie INGA ----
// Le paquet (<id>.oeuvre.zip, fait par l'atelier) contient :
//   oeuvre.json          la fiche de l'œuvre pour src/oeuvres.json
//   images/…             couleur, hauteur, relief, ombre, brillance (+ -m),
//                        meta.json (taille, point le plus riche), scan.json
//   LISEZ-MOI.txt        (facultatif)
// Les images vont dans <galerie>/public/assets/oeuvres/<id>/ ; la fiche est
// ajoutée au catalogue, ou remplace celle de l'œuvre si elle y est déjà
// (en gardant, au choix, son accrochage : mur, z, centre, hauteur affichée).
import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { readZip } from './zip.mjs';

export const FICHIERS_IMAGES = ['couleur.jpg', 'couleur-m.jpg', 'hauteur.jpg', 'hauteur-m.jpg', 'relief.jpg', 'relief-m.jpg', 'ombre.jpg', 'brillance.jpg', 'meta.json'];
const FACULTATIFS = ['scan.json'];
const ACCROCHAGE = ['mur', 'z', 'centre', 'hauteur_m'];
export const ID_OK = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function lirePaquet(zip) {
  const files = readZip(zip, { inflateRaw: inflateRawSync });
  const fiche = files.find((f) => f.name === 'oeuvre.json');
  if (!fiche) throw new Error('paquet incomplet : pas de fiche (oeuvre.json)');
  const o = JSON.parse(new TextDecoder().decode(fiche.data));
  if (typeof o.id !== 'string' || !ID_OK.test(o.id)) throw new Error(`identifiant d'œuvre invalide : « ${o.id} » (minuscules, chiffres et tirets)`);
  const images = new Map();
  for (const f of files) {
    if (f.name === 'oeuvre.json' || f.name === 'LISEZ-MOI.txt' || f.name.endsWith('/')) continue;
    const n = f.name.startsWith('images/') ? f.name.slice(7) : null;
    if (!n || !(FICHIERS_IMAGES.includes(n) || FACULTATIFS.includes(n))) throw new Error(`fichier inattendu dans le paquet : « ${f.name} »`);
    images.set(n, f.data);
  }
  const manque = FICHIERS_IMAGES.filter((n) => !images.has(n));
  if (manque.length) throw new Error('paquet incomplet : ' + manque.join(', '));
  return { fiche: o, images };
}

export function installerPaquet(zip, galerie, { garderAccrochage = true } = {}) {
  const cat = path.join(galerie, 'src', 'oeuvres.json'), assets = path.join(galerie, 'public', 'assets', 'oeuvres');
  if (!fs.existsSync(cat) || !fs.existsSync(assets)) throw new Error(`« ${galerie} » n'est pas une galerie INGA (src/oeuvres.json et public/assets/oeuvres/ introuvables)`);
  const { fiche, images } = lirePaquet(zip);
  const catalogue = JSON.parse(fs.readFileSync(cat, 'utf8'));
  const list = catalogue.oeuvres || (catalogue.oeuvres = []);
  const i = list.findIndex((o) => o.id === fiche.id), nouvelle = i < 0;
  // images d'abord (un dossier neuf, remplacé d'un coup)
  const dir = path.join(assets, fiche.id), tmp = dir + '.installation';
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  for (const [n, data] of images) fs.writeFileSync(path.join(tmp, n), data);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(tmp, dir);
  // puis la fiche
  if (nouvelle) list.push(fiche);
  else {
    const ancien = list[i], f = { ...ancien, ...fiche };
    if (garderAccrochage) for (const k of ACCROCHAGE) if (k in ancien) f[k] = ancien[k];
    list[i] = f;
  }
  fs.writeFileSync(cat, JSON.stringify(catalogue, null, 2) + '\n');
  return { id: fiche.id, nouvelle, dossier: dir, fichiers: [...images.keys()] };
}
