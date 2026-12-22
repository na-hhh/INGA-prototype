// Tracé du ruisseau dans une salle : les deux ruisseaux du couloir longent
// le mur d'entrée, puis le mur latéral, puis traversent vers le bassin et y
// plongent par son côté ; une dalle-pont sur chaque traversée.
// Lancer : node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roomStreamLayout } from '../src/roomStream.js';

const EAST = { sx: 1, near: 28.26, zIns: [-3.42, -0.92], zW: 0.5, pool: [36.16, 39.56, -3.87, -0.47], Z0: -10.17, Z1: 5.83, keepOut: [] };
const PAPER = { sx: -1, near: -28.26, zIns: [-3.42, -0.92], zW: 0.5, pool: [-40.96, -36.76, -4.27, -0.07], Z0: -12.17, Z1: 7.83, keepOut: [] };

const inter = (a, b) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[2], b[2]));
const touch = (a, b, e = 0.011) => a[0] <= b[1] + e && b[0] <= a[1] + e && a[2] <= b[3] + e && b[2] <= a[3] + e;

for (const [name, R] of [['est', EAST], ['papier', PAPER]]) {
  const L = roomStreamLayout(R);
  test(`${name} : six rigoles sans recouvrement, hors du bassin`, () => {
    assert.equal(L.channels.length, 6);
    for (let i = 0; i < 6; i++) { assert.ok(inter(L.channels[i], R.pool) < 1e-6); for (let j = i + 1; j < 6; j++) assert.ok(inter(L.channels[i], L.channels[j]) < 1e-6, `${i}/${j}`); }
  });
  test(`${name} : chaque ruisseau part de l'embouchure, longe le mur d'entrée puis le mur latéral`, () => {
    for (let k = 0; k < 2; k++) {
      const [a, b, c] = L.channels.slice(k * 3, k * 3 + 3), zIn = R.zIns[k];
      assert.ok(Math.abs((R.sx > 0 ? a[0] : a[1]) - R.near) < 0.011, 'contre le mur d\'entrée');
      assert.ok(zIn - R.zW / 2 >= a[2] - 0.011 && zIn + R.zW / 2 <= a[3] + 0.011 || touch(a, [R.near - 0.1, R.near, zIn - R.zW / 2, zIn + R.zW / 2]), 'reçoit le ruisseau du couloir');
      assert.ok(Math.abs(b[2] - R.Z0) < 0.011 || Math.abs(b[3] - R.Z1) < 0.011, 'contre le mur latéral');
      assert.ok(touch(a, b) && touch(b, c), 'chaîne continue');
      assert.ok(Math.abs(c[2] - R.pool[3]) < 0.011 || Math.abs(c[3] - R.pool[2]) < 0.011, 'arrive au bassin');
    }
  });
  test(`${name} : un bec par ruisseau sur un côté du bassin, une dalle-pont sur chaque traversée`, () => {
    assert.equal(L.spouts.length, 2);
    const zs = L.spouts.map((s) => s.z).sort((a, b) => a - b);
    assert.ok(Math.abs(zs[0] - R.pool[2]) < 1e-6 && Math.abs(zs[1] - R.pool[3]) < 1e-6);
    for (const s of L.spouts) assert.ok(s.x > R.pool[0] + 0.3 && s.x < R.pool[1] - 0.3);
    for (const c of [L.channels[2], L.channels[5]]) assert.ok(L.bridges.some((b) => b[0] <= c[0] - 0.15 + 1e-6 && b[1] >= c[1] + 0.15 - 1e-6 && b[2] >= c[2] - 1e-6 && b[3] <= c[3] + 1e-6));
  });
}
test('la traversée évite un obstacle', () => {
  const rock = [37.6, 38.1, -7.0, -6.0];
  const L = roomStreamLayout({ ...EAST, keepOut: [rock] });
  for (const r of [...L.channels, ...L.bridges]) assert.ok(inter(r, rock) < 1e-6);
});
