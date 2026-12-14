// La petite cascade d'un bec : nappe en parabole du haut (eau des rigoles)
// au bas (eau du bassin), écume et bulles au pied.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createFall } from '../src/waterFall.js';

const opts = { x: 2, z: 5, dir: 1, width: 0.5, top: -0.09, bottom: -0.34, time: { value: 0 } };
const box = (o) => new THREE.Box3().setFromObject(o);

test('la nappe va du haut au bas, sur la largeur du bec', () => {
  const f = createFall(opts), b = box(f.userData.sheet);
  assert.ok(Math.abs(b.max.y - opts.top) < 0.02, `haut ${b.max.y}`);
  assert.ok(Math.abs(b.min.y - opts.bottom) < 0.02, `bas ${b.min.y}`);
  assert.ok(Math.abs(b.max.x - b.min.x - opts.width) < 0.02);
});
test('la nappe part du bord et tombe vers le bassin (sens dir)', () => {
  for (const dir of [1, -1]) {
    const b = box(createFall({ ...opts, dir }).userData.sheet), near = dir > 0 ? b.min.z : b.max.z, far = dir > 0 ? b.max.z : b.min.z;
    assert.ok(Math.abs(near - opts.z) < 0.03, 'part du bord');
    assert.ok((far - opts.z) * dir > 0.05 && (far - opts.z) * dir < 0.3, 'tombe un peu en avant');
  }
});
test('l\'écume est posée sur l\'eau du bassin, au pied de la chute', () => {
  const f = createFall(opts), b = box(f.userData.foam);
  assert.ok(Math.abs(b.min.y - opts.bottom) < 0.02);
  assert.ok((b.max.z - opts.z) > 0.1);
});
test('update(dt) fait vivre les bulles (elles bougent)', () => {
  const f = createFall(opts), m = new THREE.Matrix4(), p0 = new THREE.Vector3(), p1 = new THREE.Vector3();
  f.userData.update(0.016); f.userData.bubbles.getMatrixAt(0, m); p0.setFromMatrixPosition(m);
  for (let i = 0; i < 20; i++) f.userData.update(0.016);
  f.userData.bubbles.getMatrixAt(0, m); p1.setFromMatrixPosition(m);
  assert.ok(p0.distanceTo(p1) > 1e-3);
  assert.ok(f.userData.bubbles.count <= 12);
});
