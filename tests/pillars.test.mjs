// L'archipel façon Pandora (pillarsDoc) : colonnes hautes au sommet en dôme
// de jungle, sans pics, variées, sans feuilles sur les parois ni autour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pillarsDoc } from '../src/skyIsles.js';

const SEEDS = [7, 1, 42, 123, 999];
const isles = (seed) => pillarsDoc(seed).islands.filter((i) => i.kind !== 'gallery');
const bigs = (seed) => isles(seed).filter((i) => i.radius >= 5);
const sd = (a) => { const m = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };

for (const seed of SEEDS) {
  test(`graine ${seed} : aucun pic`, () => {
    for (const i of isles(seed)) assert.equal(i.peaks ?? 0, 0, `${i.id} peaks ${i.peaks}`);
  });
  test(`graine ${seed} : des colonnes (depth ≥ 1,4 × radius pour 80 % des grandes îles)`, () => {
    const b = bigs(seed), ok = b.filter((i) => i.depth >= 1.4 * i.radius).length;
    assert.ok(ok >= 0.8 * b.length, `${ok}/${b.length}`);
  });
  test(`graine ${seed} : sommet en dôme (0,12 à 0,35)`, () => {
    for (const i of isles(seed)) assert.ok(i.dome >= 0.12 && i.dome <= 0.35, `${i.id} dome ${i.dome}`);
  });
  test(`graine ${seed} : plus de feuilles sur les parois ni dans le vide`, () => {
    for (const i of isles(seed)) { assert.equal(i.cliffClumps ?? 0, 0, i.id); assert.equal(i.overhang ?? 0, 0, i.id); }
  });
  test(`graine ${seed} : des îles variées`, () => {
    const b = bigs(seed), r = b.map((i) => i.radius), k = b.map((i) => i.depth / i.radius), j = b.map((i) => i.jungle), l = b.map((i) => i.lean ?? 0);
    assert.ok(Math.min(...r) <= 7 && Math.max(...r) >= 25 && sd(r) >= 5, `rayons ${Math.min(...r)}–${Math.max(...r)}, écart-type ${sd(r).toFixed(1)}`);
    assert.ok(Math.max(...k) - Math.min(...k) >= 1.5, `élancement ${Math.min(...k).toFixed(2)}–${Math.max(...k).toFixed(2)}`);
    const bins = new Set(j.map((v) => Math.min(2, Math.floor((v - 0.6) / (1.0 / 3)))));
    assert.ok(Math.min(...j) <= 0.85 && Math.max(...j) >= 1.4 && bins.size >= 3, `jungle ${Math.min(...j)}–${Math.max(...j)}`);
    assert.ok(l.every((v) => v >= 0 && v <= 0.12) && l.some((v) => v > 0.06), 'inclinaison');
    const falls = b.filter((i) => i.fall).length / b.length;
    assert.ok(falls >= 0.3 && falls <= 0.5, `cascades ${(falls * 100).toFixed(0)} %`);
  });
}
