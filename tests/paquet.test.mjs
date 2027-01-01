// Le fichier fini (<id>.oeuvre.zip) : écrit dans le navigateur, relu et
// installé dans la galerie par lib/installer.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inflateRawSync, deflateRawSync } from 'node:zlib';
import { writeZip, readZip } from '../lib/zip.mjs';
import { installerPaquet, FICHIERS_IMAGES } from '../lib/installer.mjs';

const enc = (s) => new TextEncoder().encode(s);

test('zip : ce qui est écrit se relit à l’identique (noms accentués compris)', () => {
  const files = [{ name: 'oeuvre.json', data: enc('{"id":"été"}') }, { name: 'images/couleur.jpg', data: Uint8Array.from({ length: 5000 }, (_, i) => (i * 37) & 255) }, { name: 'vide.txt', data: new Uint8Array(0) }];
  const z = writeZip(files);
  const back = readZip(z);
  assert.deepEqual(back.map((f) => f.name), files.map((f) => f.name));
  files.forEach((f, i) => assert.deepEqual([...back[i].data], [...f.data]));
});

test('zip : refuse un fichier abîmé (somme de contrôle)', () => {
  const z = writeZip([{ name: 'a.txt', data: enc('bonjour') }]);
  const bad = Uint8Array.from(z); bad[30 + 5 + 2] ^= 0xff; // un octet des données de a.txt
  assert.throws(() => readZip(bad), /contrôle/);
});

test('zip : relit aussi un zip compressé (fait par un autre logiciel)', () => {
  // un zip « deflate » minimal fabriqué à la main
  const data = enc('le relief de la matière '.repeat(40)), comp = deflateRawSync(data);
  const z = writeZip([{ name: 'x.txt', data }]);
  // on remplace les données stockées par leur version compressée (méthode 8)
  const stored = readZip(z)[0];
  assert.equal(new TextDecoder().decode(stored.data), new TextDecoder().decode(data));
  const rebuilt = writeZip([{ name: 'x.txt', data: comp, method: 8, crcOf: data, rawSize: data.length }]);
  const back = readZip(rebuilt, { inflateRaw: inflateRawSync });
  assert.equal(new TextDecoder().decode(back[0].data), new TextDecoder().decode(data));
});

// Une fausse galerie : le catalogue et le dossier des images.
function fausseGalerie() {
  const g = fs.mkdtempSync(path.join(os.tmpdir(), 'galerie-'));
  fs.mkdirSync(path.join(g, 'src'), { recursive: true });
  fs.mkdirSync(path.join(g, 'public/assets/oeuvres'), { recursive: true });
  fs.writeFileSync(path.join(g, 'src/oeuvres.json'), JSON.stringify({ _lisez_moi: 'catalogue', echelle: 3.2, oeuvres: [
    { id: 'n117', titre: 'N°117', largeur_cm: 80, hauteur_cm: 80, mur: 'ouest', z: 7.5, centre: 2.6, relief: 1, hauteur_m: 2.7 },
  ] }, null, 2) + '\n');
  return g;
}
function paquet(fiche, extra = []) {
  const files = [{ name: 'oeuvre.json', data: enc(JSON.stringify(fiche)) }];
  for (const n of FICHIERS_IMAGES) files.push({ name: 'images/' + n, data: enc('image ' + n) });
  return writeZip([...files, ...extra]);
}

test('installer : une nouvelle œuvre — images rangées, fiche ajoutée au catalogue', () => {
  const g = fausseGalerie();
  const r = installerPaquet(paquet({ id: 'gris-bleu', titre: 'Gris bleu', largeur_cm: 50, hauteur_cm: 65, relief: 2.3, scan: true, mur: 'est', z: 9, hauteur_m: 2.7 }), g);
  assert.equal(r.id, 'gris-bleu'); assert.equal(r.nouvelle, true);
  for (const n of FICHIERS_IMAGES) assert.ok(fs.existsSync(path.join(g, 'public/assets/oeuvres/gris-bleu', n)), n);
  const cat = JSON.parse(fs.readFileSync(path.join(g, 'src/oeuvres.json'), 'utf8'));
  assert.equal(cat.oeuvres.length, 2);
  const e = cat.oeuvres.find((o) => o.id === 'gris-bleu');
  assert.equal(e.scan, true); assert.equal(e.relief, 2.3); assert.equal(e.mur, 'est');
  assert.equal(cat._lisez_moi, 'catalogue'); // le reste du catalogue est intact
});

test('installer : une œuvre déjà accrochée — scan mis à jour, accrochage gardé', () => {
  const g = fausseGalerie();
  const r = installerPaquet(paquet({ id: 'n117', titre: 'N°117', largeur_cm: 80, hauteur_cm: 80, relief: 1.7, scan: true, mur: 'est', z: 1 }), g, { garderAccrochage: true });
  assert.equal(r.nouvelle, false);
  const e = JSON.parse(fs.readFileSync(path.join(g, 'src/oeuvres.json'), 'utf8')).oeuvres.find((o) => o.id === 'n117');
  assert.equal(e.relief, 1.7); assert.equal(e.scan, true);
  assert.equal(e.mur, 'ouest'); assert.equal(e.z, 7.5); assert.equal(e.hauteur_m, 2.7);
});

test('installer : refuse un paquet qui voudrait écrire ailleurs', () => {
  const g = fausseGalerie();
  assert.throws(() => installerPaquet(paquet({ id: '../../etc', titre: 'x' }), g), /identifiant/);
  assert.throws(() => installerPaquet(paquet({ id: 'ok', titre: 'x' }, [{ name: 'images/../../src/main.js', data: enc('x') }]), g), /inattendu/);
  assert.ok(!fs.existsSync(path.join(g, 'public/assets/oeuvres/ok')));
});

test('installer : refuse un dossier qui n’est pas une galerie INGA', () => {
  const vide = fs.mkdtempSync(path.join(os.tmpdir(), 'pasgalerie-'));
  assert.throws(() => installerPaquet(paquet({ id: 'ok', titre: 'x' }), vide), /galerie/);
});
