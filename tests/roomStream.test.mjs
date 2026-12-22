// Tracé du ruisseau dans une salle : deux rigoles droites, de la porte au
// bassin (une par ruisseau du couloir), un bec chacune sur la paroi côté
// porte, une dalle-pont sur chacune.
// Lancer : node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roomStreamLayout } from '../src/roomStream.js';

const EAST = { sx: 1, near: 28.26, zIns: [-3.42, -0.92], zW: 0.5, pool: [36.16, 39.56, -3.87, -0.47], keepOut: [] };
const PAPER = { sx: -1, near: -28.26, zIns: [-3.42, -0.92], zW: 0.5, pool: [-40.96, -36.76, -4.27, -0.07], keepOut: [] };

const inter = (a, b) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[2], b[2]));

for (const [name, R] of [['est', EAST], ['papier', PAPER]]) {
  test(`${name} : deux rigoles, de la porte au bord du bassin, sans recouvrement`, () => {
    const { channels } = roomStreamLayout(R), xNear = R.sx > 0 ? R.pool[0] : R.pool[1];
    assert.equal(channels.length, 2);
    assert.ok(inter(channels[0], channels[1]) < 1e-6);
    channels.forEach((c, i) => {
      assert.ok(Math.abs((R.sx > 0 ? c[0] : c[1]) - R.near) < 0.011, 'part du mur d\'entrée');
      assert.ok(Math.abs((R.sx > 0 ? c[1] : c[0]) - xNear) < 0.011, 'arrive au bassin');
      assert.ok(Math.abs((c[2] + c[3]) / 2 - R.zIns[i]) < 0.011 && Math.abs(c[3] - c[2] - R.zW) < 0.011);
      assert.ok(inter(c, R.pool) < 1e-6);
    });
  });
  test(`${name} : un bec par rigole, sur la paroi côté porte, tourné vers le bassin`, () => {
    const { spouts } = roomStreamLayout(R), xNear = R.sx > 0 ? R.pool[0] : R.pool[1];
    assert.equal(spouts.length, 2);
    for (const s of spouts) { assert.equal(s.dir, R.sx); assert.equal(s.axis, 'x'); assert.ok(Math.abs(s.x - xNear) < 1e-6); assert.ok(s.z > R.pool[2] && s.z < R.pool[3]); }
  });
  test(`${name} : chaque rigole a sa dalle-pont qui déborde de 0,15 m`, () => {
    const { channels, bridges } = roomStreamLayout(R);
    for (const c of channels) assert.ok(bridges.some((b) => b[0] >= c[0] - 1e-6 && b[1] <= c[1] + 1e-6 && b[2] <= c[2] - 0.15 + 1e-6 && b[3] >= c[3] + 0.15 - 1e-6));
  });
}
test('le pont évite un obstacle', () => {
  const rock = [31.9, 32.6, -1.6, -1.2];
  const { bridges } = roomStreamLayout({ ...EAST, keepOut: [rock] });
  for (const b of bridges) assert.ok(inter(b, rock) < 1e-6);
});
test('un obstacle sur une rigole : erreur explicite', () => {
  assert.throws(() => roomStreamLayout({ ...EAST, keepOut: [[31, 33, -1.4, -0.4]] }), /roomStreamLayout/);
});
