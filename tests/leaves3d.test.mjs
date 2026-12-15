// Végétation en volume : feuille pliée et arquée, touffes, couronnes, tiges.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { leaf3D, clump3D, ATLAS } from '../src/leaves3d.js';

const tris = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
const box = (g) => { g.computeBoundingBox(); return g.boundingBox; };

test('leaf3D est en volume : vue de profil, son épaisseur dépasse 12 % de sa largeur', () => {
  const g = leaf3D({ length: 1, width: 0.4, fold: 0.6, arch: 0.15, droop: 0.1, segs: 4, cell: 'FROND' });
  const b = box(g); // largeur en x, longueur en y, épaisseur en z
  assert.ok((b.max.z - b.min.z) > 0.12 * (b.max.x - b.min.x), `épaisseur ${(b.max.z - b.min.z).toFixed(3)} / largeur ${(b.max.x - b.min.x).toFixed(3)}`);
});
test('leaf3D plate (fold 0, arch 0, droop 0) : épaisseur < 1 % — le pli fait bien le volume', () => {
  const b = box(leaf3D({ length: 1, width: 0.4, fold: 0, arch: 0, droop: 0, segs: 4, cell: 'FROND' }));
  assert.ok((b.max.z - b.min.z) < 0.01 * (b.max.x - b.min.x));
});
test('les normales d\'une feuille pliée varient de plus de 40°', () => {
  const g = leaf3D({ length: 1, width: 0.4, fold: 0.8, arch: 0.15, droop: 0.1, segs: 4, cell: 'FROND' }), N = g.attributes.normal;
  let min = 1; const a = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < N.count; i++) for (let j = i + 1; j < N.count; j++) { a.fromBufferAttribute(N, i); c.fromBufferAttribute(N, j); min = Math.min(min, a.dot(c)); }
  assert.ok(Math.acos(min) > THREE.MathUtils.degToRad(40), `écart ${THREE.MathUtils.radToDeg(Math.acos(min)).toFixed(0)}°`);
});
test('leaf3D : uv dans la case demandée de l\'atlas', () => {
  const U = leaf3D({ length: 1, width: 0.4, fold: 0.6, arch: 0.1, droop: 0.1, segs: 3, cell: 'ROSETTE' }).attributes.uv, [u0, v0] = ATLAS.ROSETTE;
  for (let i = 0; i < U.count; i++) { assert.ok(U.getX(i) >= u0 - 1e-6 && U.getX(i) <= u0 + 0.5 + 1e-6); assert.ok(U.getY(i) >= v0 - 1e-6 && U.getY(i) <= v0 + 0.5 + 1e-6); }
});
const BUDGET = { bush: 520, fern: 600, palm: 700, tree: 1400 };
for (const kind of Object.keys(BUDGET)) {
  test(`clump3D(${kind}) : de vraies tiges (cylindres d'au moins 5 pans)`, () => {
    const g = clump3D(kind, 1, 0);
    assert.ok(g.userData.stemSides >= 5 && g.userData.stems >= 1, `tiges ${g.userData.stems}, pans ${g.userData.stemSides}`);
  });
  test(`clump3D(${kind}) : feuilles orientées dans plus de 4 directions sur 8`, () => {
    const dirs = clump3D(kind, 1, 0).userData.leafDirs, sect = new Set(dirs.map((a) => Math.floor((((a % 6.2832) + 6.2832) % 6.2832) / (6.2832 / 8))));
    assert.ok(sect.size > 4, `${sect.size} secteurs`);
  });
  test(`clump3D(${kind}) : budget de triangles (≤ ${BUDGET[kind]} ; lod 1 ≤ 40 %)`, () => {
    const t0 = tris(clump3D(kind, 1, 0)), t1 = tris(clump3D(kind, 1, 1));
    assert.ok(t0 <= BUDGET[kind], `lod 0 : ${t0}`);
    assert.ok(t1 <= 0.4 * t0, `lod 1 : ${t1} / ${t0}`);
  });
  test(`clump3D(${kind}) : de hauteur unité, base au sol`, () => {
    const b = box(clump3D(kind, 1, 0));
    assert.ok(b.min.y > -0.15 && b.max.y > 0.6 && b.max.y < 1.4, `y ${b.min.y.toFixed(2)}…${b.max.y.toFixed(2)}`);
  });
}

// La canopée des îles lointaines : un volume bosselé posé sur le dessus.
import { canopyGeometry } from '../src/leaves3d.js';
const top = (x, z) => (Math.hypot(x, z) < 20 ? 2 + 0.05 * x : null); // un dessus en pente douce, rayon 20
test('canopyGeometry suit le dessus (de 0,5 à 8 m au-dessus, à l\'intérieur)', () => {
  const P = canopyGeometry({ samples: top, radius: 20, seed: 3 }).attributes.position;
  assert.ok(P.count > 100);
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), z = P.getZ(i);
    if (Math.hypot(x, z) > 18) continue; // (le bord retombe sur la falaise)
    const d = P.getY(i) - top(x, z);
    assert.ok(d >= 0.5 && d <= 8, `sommet ${i} : ${d.toFixed(2)} m`);
  }
});
test('canopyGeometry est bosselée (écart-type des hauteurs > 1 m)', () => {
  const P = canopyGeometry({ samples: top, radius: 20, seed: 3 }).attributes.position, h = [];
  for (let i = 0; i < P.count; i++) { const s = top(P.getX(i), P.getZ(i)); if (s !== null) h.push(P.getY(i) - s); }
  const m = h.reduce((a, b) => a + b, 0) / h.length, sd = Math.sqrt(h.reduce((a, b) => a + (b - m) ** 2, 0) / h.length);
  assert.ok(sd > 1, `écart-type ${sd.toFixed(2)}`);
});
