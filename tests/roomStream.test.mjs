// Tracé du ruisseau dans une salle : rigole d'axe, T, deux bras, deux becs de
// chute sur les côtés latéraux du bassin, dalles-ponts sur les bras.
// Lancer : node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roomStreamLayout } from '../src/roomStream.js';

const EAST = { sx: 1, near: 28.26, zIn: -0.92, zW: 0.5, pool: [36.16, 39.56, -3.87, -0.47], keepOut: [] };
const PAPER = { sx: -1, near: -28.26, zIn: -0.92, zW: 0.5, pool: [-40.96, -36.76, -4.27, -0.07], keepOut: [] };
const ROCK = [36.6, 37.4, 0.3, 0.8]; // coupe le bras nord à son écart par défaut

const inter = (a, b) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[2], b[2]));
const touch = (a, b, e = 0.011) => a[0] <= b[1] + e && b[0] <= a[1] + e && a[2] <= b[3] + e && b[2] <= a[3] + e;
const grow = (r, m) => [r[0] - m, r[1] + m, r[2] - m, r[3] + m];

for (const [name, R] of [['est', EAST], ['papier', PAPER]]) {
  test(`${name} : canaux non vides, sans recouvrement`, () => {
    const { channels } = roomStreamLayout(R);
    assert.ok(channels.length >= 4);
    for (let i = 0; i < channels.length; i++) for (let j = i + 1; j < channels.length; j++) assert.ok(inter(channels[i], channels[j]) < 1e-6, `${i}/${j} se recouvrent`);
  });
  test(`${name} : le premier canal part du mur d'entrée, à la hauteur de la rigole du couloir`, () => {
    const c = roomStreamLayout(R).channels[0];
    assert.ok(Math.abs((R.sx > 0 ? c[0] : c[1]) - R.near) < 0.011);
    assert.ok(Math.abs((c[2] + c[3]) / 2 - R.zIn) < 0.011 && Math.abs(c[3] - c[2] - R.zW) < 0.011);
  });
  test(`${name} : les canaux forment une seule chaîne connexe`, () => {
    const { channels } = roomStreamLayout(R);
    const seen = new Set([0]), stack = [0];
    while (stack.length) { const i = stack.pop(); channels.forEach((c, j) => { if (!seen.has(j) && touch(channels[i], c)) { seen.add(j); stack.push(j); } }); }
    assert.equal(seen.size, channels.length);
  });
  test(`${name} : aucun canal dans le bassin ; seuls les becs en touchent le bord`, () => {
    const { channels } = roomStreamLayout(R);
    for (const c of channels) assert.ok(inter(c, R.pool) < 1e-6);
    assert.equal(channels.filter((c) => inter(c, grow(R.pool, 0.3)) > 1e-6).length, 2, 'seulement les deux retours vers les becs');
  });
  test(`${name} : une dalle-pont garde le passage central libre entre la porte et le bassin`, () => {
    const { channels, bridges } = roomStreamLayout(R), [x0, x1, z0, z1] = R.pool, zc = (z0 + z1) / 2;
    const bar = channels.find((c) => c[3] - c[2] > c[1] - c[0] && c[2] < zc && c[3] > zc); // la barre du T, qui croise l'axe du bassin
    assert.ok(bar, 'barre du T');
    assert.ok(bridges.some((b) => b[0] <= bar[0] - 0.15 + 1e-6 && b[1] >= bar[1] + 0.15 - 1e-6 && b[2] <= zc && b[3] >= zc));
  });
  test(`${name} : deux becs, un sur chaque côté latéral, tournés vers le bassin`, () => {
    const { spouts } = roomStreamLayout(R), [x0, x1, z0, z1] = R.pool;
    assert.equal(spouts.length, 2);
    const s0 = spouts.find((s) => Math.abs(s.z - z0) < 0.05), s1 = spouts.find((s) => Math.abs(s.z - z1) < 0.05);
    assert.ok(s0 && s1, 'un bec sur z0 et un sur z1');
    assert.equal(s0.dir, 1); assert.equal(s1.dir, -1);
    for (const s of spouts) assert.ok(s.x >= x0 + 0.4 && s.x <= x1 - 0.4);
  });
  test(`${name} : chaque bec est au bout d'un canal`, () => {
    const { channels, spouts } = roomStreamLayout(R);
    for (const s of spouts) assert.ok(channels.some((c) => s.x >= c[0] - 0.01 && s.x <= c[1] + 0.01 && (Math.abs(c[2] - s.z) < 0.011 || Math.abs(c[3] - s.z) < 0.011)), `bec ${s.x},${s.z}`);
  });
  test(`${name} : chaque bras est couvert par une dalle-pont qui déborde de 0,15 m`, () => {
    const { channels, bridges } = roomStreamLayout(R), [, , z0, z1] = R.pool;
    const arms = channels.filter((c) => c[3] <= z0 + 1e-6 || c[2] >= z1 - 1e-6).filter((c) => c[1] - c[0] > c[3] - c[2]); // parallèles à x, de part et d'autre du bassin
    assert.equal(arms.length, 2);
    for (const a of arms) assert.ok(bridges.some((b) => b[0] >= a[0] - 1e-6 && b[1] <= a[1] + 1e-6 && b[2] <= a[2] - 0.15 + 1e-6 && b[3] >= a[3] + 0.15 - 1e-6), 'pont sur le bras');
  });
}
test('les canaux et les ponts évitent un obstacle (keepOut) en écartant le bras', () => {
  const { channels, bridges } = roomStreamLayout({ ...EAST, keepOut: [ROCK] });
  for (const r of [...channels, ...bridges]) assert.ok(inter(r, ROCK) < 1e-6);
});
test('un obstacle sur la rigole d\'axe : erreur explicite, pas de tracé faux', () => {
  assert.throws(() => roomStreamLayout({ ...EAST, keepOut: [[31, 33, -1.4, -0.4]] }), /roomStreamLayout/);
});
