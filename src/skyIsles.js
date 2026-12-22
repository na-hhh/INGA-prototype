// ---- Îles flottantes ----------------------------------------------------------
// Rock islands hanging in a blue sky (after the user's references): layered
// sandstone/limestone walls, a dark columnar pendant underside, a dense
// cauliflower jungle spilling over the rim, beards of moss, falls, mist,
// satellites tied by vine cables, clouds above and a sea of cloud below.
//
// Data-driven: a world is a document { islands, links, env } of plain
// parameter objects (schemas below drive the editor's inspector). Each island
// lives in its own group, so moving one is free and changing its parameters
// rebuilds only that island (and its lianas). Deterministic: same document,
// same sky.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SCAN_ROCKS, LIGHT_ROCKS, placeScanRocks } from './scanRocks.js';
import { surfaceMapUrl } from '../plants/src/vines/scans.js';

// ---- Bruit -------------------------------------------------------------------
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Improved Perlin noise, 3D, roughly in [-1, 1].
function perlin3(seed) {
  const rnd = mulberry32(seed);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  const P = new Uint8Array(512);
  for (let i = 0; i < 512; i++) P[i] = p[i & 255];
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a, b, t) => a + (b - a) * t;
  const grad = (h, x, y, z) => {
    h &= 15;
    const u = h < 8 ? x : y, v = h < 4 ? y : h === 12 || h === 14 ? x : z;
    return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
  };
  return (x, y, z) => {
    let X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    x -= X; y -= Y; z -= Z; X &= 255; Y &= 255; Z &= 255;
    const u = fade(x), v = fade(y), w = fade(z);
    const A = P[X] + Y, AA = P[A] + Z, AB = P[A + 1] + Z, B = P[X + 1] + Y, BA = P[B] + Z, BB = P[B + 1] + Z;
    return lerp(
      lerp(lerp(grad(P[AA], x, y, z), grad(P[BA], x - 1, y, z), u), lerp(grad(P[AB], x, y - 1, z), grad(P[BB], x - 1, y - 1, z), u), v),
      lerp(lerp(grad(P[AA + 1], x, y, z - 1), grad(P[BA + 1], x - 1, y, z - 1), u), lerp(grad(P[AB + 1], x, y - 1, z - 1), grad(P[BB + 1], x - 1, y - 1, z - 1), u), v),
      w);
  };
}
const N1 = perlin3(1731), N2 = perlin3(9157), N3 = perlin3(4421);
function fbm(n, x, y, z, oct = 4) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { s += a * n(x * f, y * f, z * f); f *= 2.03; a *= 0.5; }
  return s;
}
const ridged = (n, x, y, z, oct = 3) => {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { s += a * (1 - Math.abs(n(x * f, y * f, z * f))); f *= 2.1; a *= 0.5; }
  return s;
};
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---- Textures procédurales (toutes raccordables) -----------------------------
// Periodic value-noise field in [0, 1]: cx × cy cells at the first octave.
function periodicField(S, cx, cy, oct, seed) {
  const rnd = mulberry32(seed);
  const out = new Float32Array(S * S);
  let amp = 0.5, tot = 0;
  for (let o = 0; o < oct; o++) {
    const gx = cx << o, gy = cy << o;
    const g = new Float32Array(gx * gy);
    for (let i = 0; i < g.length; i++) g[i] = rnd();
    for (let y = 0; y < S; y++) {
      const fy = (y / S) * gy, iy = Math.floor(fy), y1 = (iy + 1) % gy;
      let ty = fy - iy; ty = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < S; x++) {
        const fx = (x / S) * gx, ix = Math.floor(fx), x1 = (ix + 1) % gx;
        let tx = fx - ix; tx = tx * tx * (3 - 2 * tx);
        const a = g[iy * gx + ix], b = g[iy * gx + x1], c = g[y1 * gx + ix], d = g[y1 * gx + x1];
        out[y * S + x] += amp * (a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty);
      }
    }
    tot += amp; amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}
function dataTex(data, S, srgb) {
  const t = new THREE.DataTexture(data, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
// Tangent-space normal map from a periodic height field (Sobel).
function normalTex(h, S, strength) {
  const d = new Uint8Array(S * S * 4);
  const at = (x, y) => h[((y + S) % S) * S + ((x + S) % S)];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
    const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
    let nx = -dx * strength, ny = -dy * strength, nz = 1;
    const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const k = (y * S + x) * 4;
    d[k] = (nx * 0.5 + 0.5) * 255; d[k + 1] = (ny * 0.5 + 0.5) * 255; d[k + 2] = (nz * 0.5 + 0.5) * 255; d[k + 3] = 255;
  }
  return dataTex(d, S, false);
}
// Rock wall: horizontal strata of uneven thickness, each its own colour
// (cream, tan, ochre, rust, grey), dark seams between them, vertical cracks,
// pitting and fine grain. u runs across the wall, v up it.
function rockTextures(S = 512) {
  const warp = periodicField(S, 3, 3, 3, 11);
  const fine = periodicField(S, 48, 48, 3, 12);
  const crack = periodicField(S, 22, 2, 3, 13);
  const blotch = periodicField(S, 5, 5, 4, 14);
  const pits = periodicField(S, 30, 30, 2, 15);
  const rnd = mulberry32(16);
  const L = 9; // layers per tile
  const bounds = [];
  for (let k = 0; k < L; k++) bounds.push((k + (rnd() - 0.5) * 0.55) / L);
  bounds.sort((a, b) => a - b);
  const palette = [[0.80, 0.75, 0.66], [0.72, 0.62, 0.48], [0.66, 0.52, 0.36], [0.58, 0.56, 0.52], [0.62, 0.47, 0.33], [0.76, 0.69, 0.57], [0.50, 0.48, 0.45], [0.70, 0.66, 0.60]];
  const layerCol = bounds.map(() => palette[Math.floor(rnd() * palette.length)]);
  const layerDepth = bounds.map(() => 0.35 + rnd() * 0.65);
  const h = new Float32Array(S * S);
  const col = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    let v = y / S + (warp[i] - 0.5) * 0.16;
    v -= Math.floor(v);
    let k = L - 1;
    for (let j = 0; j < L; j++) if (v < bounds[j]) { k = (j + L - 1) % L; break; }
    const b0 = bounds[k], b1 = k === L - 1 ? bounds[0] + 1 : bounds[k + 1];
    let vv = v; if (vv < b0) vv += 1;
    const local = (vv - b0) / (b1 - b0); // 0 at the layer's base, 1 at its top
    const seam = smooth(0, 0.07, local) * smooth(1, 0.9, local);
    const c = Math.pow(1 - Math.abs(crack[i] * 2 - 1), 10);
    const pit = smooth(0.62, 0.8, pits[i]);
    let hh = layerDepth[k] * (0.75 + 0.25 * local) * seam;
    hh += (fine[i] - 0.5) * 0.22 - c * 0.5 - pit * 0.12;
    h[i] = hh;
    const kn = (k + 1) % L, mixUp = smooth(0.75, 1, local) * 0.5;
    const pc = layerCol[k].map((c, q) => c + (layerCol[kn][q] - c) * mixUp);
    const shade = (0.72 + 0.42 * blotch[i]) * (0.55 + 0.45 * seam) * (1 - 0.55 * c) * (1 - 0.25 * pit) * (0.88 + 0.24 * fine[i]);
    // Rust stains running down from the cracks.
    const stain = smooth(0.5, 0.9, crack[(i + S * 7) % (S * S)]) * 0.25;
    col[i * 4] = Math.min(255, 255 * (pc[0] + stain * 0.15) * shade);
    col[i * 4 + 1] = Math.min(255, 255 * (pc[1] + stain * 0.02) * shade);
    col[i * 4 + 2] = Math.min(255, 255 * (pc[2] - stain * 0.08) * shade);
    col[i * 4 + 3] = 255;
  }
  return { map: dataTex(col, S, true), normal: normalTex(h, S, 3.2) };
}
// Ground: moss and short grass in clumps, a few bare earthy patches.
function grassTextures(S = 512) {
  const clump = periodicField(S, 10, 10, 4, 21);
  const blades = periodicField(S, 96, 96, 2, 22);
  const bare = periodicField(S, 4, 4, 3, 23);
  const h = new Float32Array(S * S), col = new Uint8Array(S * S * 4);
  const dark = [0.16, 0.24, 0.09], light = [0.42, 0.55, 0.18], earth = [0.33, 0.27, 0.18];
  for (let i = 0; i < S * S; i++) {
    const c = clump[i], b = blades[i];
    const e = smooth(0.62, 0.78, bare[i]) * 0.6;
    const t = smooth(0.25, 0.8, c * 0.7 + b * 0.3);
    h[i] = c * 0.6 + b * 0.4;
    for (let k = 0; k < 3; k++) col[i * 4 + k] = 255 * ((dark[k] + (light[k] - dark[k]) * t) * (1 - e) + earth[k] * e) * (0.8 + 0.35 * b);
    col[i * 4 + 3] = 255;
  }
  return { map: dataTex(col, S, true), normal: normalTex(h, S, 2.5) };
}
// Tileable grey noise for falls, clouds and mist breakup.
function noiseTex(S, cells, oct, seed) {
  const f = periodicField(S, cells, cells, oct, seed);
  const d = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = f[i] * 255; d[i * 4 + 3] = 255; }
  return dataTex(d, S, false);
}

// ---- Paramètres ------------------------------------------------------------------
// Every island is a plain object of parameters (its "def"); the editor builds
// its inspector from these schemas. Only values that differ from the defaults
// are saved, so tuning a default later reaches every island that kept it.
// Field: k (key), label, min/max/step (range), type 'color' | 'bool' | 'button',
// gallery: false hides a field on the gallery's own island (its outline is
// fixed by the building).
export const ISLE_SCHEMA = [
  { title: 'Forme', fields: [
    { k: 'radius', label: 'Rayon (m)', min: 2, max: 90, step: 0.5, gallery: false },
    { k: 'depth', label: 'Profondeur sous le bord (m)', min: 4, max: 260, step: 1 },
    { k: 'ellipse', label: 'Allongement', min: 0.4, max: 2.5, step: 0.01, gallery: false },
    { k: 'outline', label: 'Contour irrégulier', min: 0, max: 1, step: 0.01, gallery: false },
    { k: 'taper', label: 'Effilement du dessous', min: 1.1, max: 5, step: 0.05 },
    { k: 'belly', label: 'Ventre (rond ↔ pointu)', min: 0.3, max: 1.6, step: 0.01 },
    { k: 'tipShift', label: 'Décalage de la pointe', min: 0, max: 1, step: 0.01, gallery: false },
    { k: 'pendants', label: 'Blocs pendants', min: 0, max: 3, step: 0.05 },
    { k: 'dome', label: 'Bombement du dessus', min: 0, max: 0.5, step: 0.005, gallery: false },
    { k: 'peaks', label: 'Montagne : pics et crêtes (× rayon)', min: 0, max: 3, step: 0.05, gallery: false },
    { k: 'steps', label: 'Ressauts (blocs empilés)', min: 0, max: 2, step: 0.02, gallery: false },
    { k: 'hills', label: 'Relief du dessus', min: 0, max: 0.5, step: 0.005, gallery: false },
    { k: 'seed', label: 'Graine (forme aléatoire)', min: 1, max: 9999, step: 1, dice: true },
  ] },
  { title: 'Relief des parois', fields: [
    { k: 'buttress', label: 'Contreforts', min: 0, max: 2.5, step: 0.02 },
    { k: 'flutes', label: 'Cannelures verticales', min: 0, max: 3, step: 0.02 },
    { k: 'ledges', label: 'Corniches (strates en relief)', min: 0, max: 4, step: 0.02 },
    { k: 'ledgeSpacing', label: 'Espacement des corniches (m)', min: 1.5, max: 20, step: 0.1 },
    { k: 'columns', label: 'Colonnes du dessous', min: 0, max: 3, step: 0.02 },
    { k: 'detail', label: 'Finesse du maillage', min: 0.4, max: 2, step: 0.05 },
  ] },
  { title: 'Roche', fields: [
    { k: 'strataScale', label: 'Hauteur des strates (m)', min: 6, max: 80, step: 0.5 },
    { k: 'strataTilt', label: 'Inclinaison des strates', min: -0.4, max: 0.4, step: 0.005 },
    { k: 'rockTint', label: 'Teinte de la roche', type: 'color' },
    { k: 'rockBright', label: 'Luminosité', min: 0.3, max: 1.8, step: 0.01 },
    { k: 'relief', label: 'Relief fin (normal map)', min: 0, max: 3, step: 0.05 },
    { k: 'greyFrom', label: 'Début du gris (dessous)', min: 0, max: 1, step: 0.01 },
    { k: 'greyAmount', label: 'Intensité du gris', min: 0, max: 1, step: 0.01 },
    { k: 'moss', label: 'Mousse sur les corniches', min: 0, max: 2, step: 0.02 },
    { k: 'mossRuns', label: 'Coulures de mousse', min: 0, max: 2, step: 0.02 },
  ] },
  { title: 'Végétation', fields: [
    { k: 'jungle', label: 'Densité de la jungle', min: 0, max: 3, step: 0.02 },
    { k: 'bushSize', label: 'Taille des buissons', min: 0.3, max: 3, step: 0.02 },
    { k: 'overhang', label: 'Débord sur le bord', min: 0, max: 3, step: 0.02 },
    { k: 'trees', label: 'Grands arbres (part)', min: 0, max: 0.6, step: 0.005 },
    { k: 'treeSize', label: 'Taille des arbres', min: 0.3, max: 3, step: 0.02 },
    { k: 'leafHue', label: 'Feuillage · teinte', min: 0.1, max: 0.45, step: 0.002 },
    { k: 'leafSat', label: 'Feuillage · saturation', min: 0, max: 1, step: 0.01 },
    { k: 'leafLight', label: 'Feuillage · clarté', min: 0.1, max: 0.8, step: 0.01 },
    { k: 'leafVar', label: 'Feuillage · variation', min: 0, max: 3, step: 0.02 },
    { k: 'cliffClumps', label: 'Touffes sur les parois', min: 0, max: 5, step: 0.05 },
    { k: 'beards', label: 'Barbes de mousse (bord)', min: 0, max: 5, step: 0.05 },
    { k: 'beardLength', label: 'Longueur des barbes', min: 0.2, max: 4, step: 0.05 },
    { k: 'roots', label: 'Racines (dessous)', min: 0, max: 5, step: 0.05 },
    { k: 'rootLength', label: 'Longueur des racines', min: 0.2, max: 4, step: 0.05 },
  ] },
  { title: 'Roches scannées', fields: [
    { k: 'scans', label: 'Nombre de roches', min: 0, max: 40, step: 1 },
    { k: 'scanSize', label: 'Taille des roches', min: 0.2, max: 4, step: 0.02 },
    { k: 'scanBig', label: 'Part de gros blocs', min: 0, max: 1, step: 0.01 },
    { k: 'scanRim', label: 'Vers le bord', min: 0, max: 1, step: 0.01 },
    { k: 'scanSink', label: 'Enfoncement', min: 0, max: 0.7, step: 0.01 },
    { k: 'scanSeed', label: 'Graine', min: 1, max: 9999, step: 1, dice: true },
  ] },
  { title: 'Eau, brume, mouvement', fields: [
    { k: 'fall', label: 'Cascade', type: 'bool' },
    { k: 'fallAngle', label: 'Cascade · direction (°)', min: 0, max: 360, step: 1 },
    { k: 'fallWidth', label: 'Cascade · largeur (m)', min: 0.5, max: 20, step: 0.1 },
    { k: 'fallLength', label: 'Cascade · hauteur (m)', min: 10, max: 300, step: 1 },
    { k: 'mist', label: 'Voiles de brume', min: 0, max: 3, step: 0.05 },
    { k: 'bob', label: 'Flottement (m)', min: 0, max: 4, step: 0.05 },
    { k: 'bobSpeed', label: 'Flottement · vitesse', min: 0.02, max: 1, step: 0.01 },
  ] },
];
export const ISLE_DEFAULTS = {
  name: 'Île', x: 0, y: 0, z: 0, rotY: 0,
  radius: 20, depth: 60, ellipse: 1, outline: 0.5, taper: 2.1, belly: 0.78, tipShift: 0.3, pendants: 1, dome: 0.14, hills: 0.12, peaks: 0, steps: 0, seed: 1,
  buttress: 1, flutes: 1, ledges: 1, ledgeSpacing: 6, columns: 1, detail: 1,
  strataScale: 26, strataTilt: 0.05, rockTint: '#ffffff', rockBright: 1, relief: 1, greyFrom: 0.3, greyAmount: 0.85, moss: 1, mossRuns: 1,
  jungle: 1, bushSize: 1, bushTall: 1, overhang: 1, trees: 0.06, treeSize: 1, leafHue: 0.25, leafSat: 0.32, leafLight: 0.43, leafVar: 1,
  cliffClumps: 1, beards: 1, beardLength: 1, roots: 1, rootLength: 1,
  scans: 5, scanSize: 1, scanBig: 0.4, scanRim: 0.35, scanSink: 0.22, scanSeed: 1,
  fall: false, fallAngle: 0, fallWidth: 4, fallLength: 110, mist: 0, bob: 0, bobSpeed: 0.15,
};
export const LINK_SCHEMA = [
  { title: 'Lianes', fields: [
    { k: 'count', label: 'Nombre de lianes', min: 1, max: 12, step: 1 },
    { k: 'sag', label: 'Affaissement', min: 0, max: 0.8, step: 0.01 },
    { k: 'thickness', label: 'Épaisseur (m)', min: 0.04, max: 1, step: 0.01 },
    { k: 'spread', label: 'Écart des ancrages', min: 0, max: 1, step: 0.01 },
    { k: 'anchorDepth', label: 'Profondeur des ancrages', min: 0, max: 0.6, step: 0.01 },
    { k: 'moss', label: 'Touffes de mousse', min: 0, max: 3, step: 0.05 },
    { k: 'strands', label: 'Filaments pendants', min: 0, max: 3, step: 0.05 },
    { k: 'color', label: 'Couleur', type: 'color' },
    { k: 'seed', label: 'Graine', min: 1, max: 9999, step: 1, dice: true },
  ] },
];
export const LINK_DEFAULTS = { a: '', b: '', count: 4, sag: 0.25, thickness: 0.22, spread: 1, anchorDepth: 0.25, moss: 1, strands: 1, color: '#59603c', seed: 1 };
export const ENV_SCHEMA = [
  { title: 'Ciel et nuages', fields: [
    { k: 'cloudCover', label: 'Nuages dans le ciel', min: 0, max: 1, step: 0.01 },
    { k: 'cloudSea', label: 'Mer de nuages', type: 'bool' },
    { k: 'cloudSeaY', label: 'Altitude de la mer de nuages', min: -400, max: -20, step: 1 },
    { k: 'ambSky', label: 'Lumière du ciel (îles)', type: 'color' },
    { k: 'ambGround', label: 'Lumière renvoyée (îles)', type: 'color' },
  ] },
  { title: 'Fragments flottants', fields: [
    { k: 'fragCount', label: 'Nombre', min: 0, max: 200, step: 1 },
    { k: 'fragSize', label: 'Taille', min: 0.2, max: 4, step: 0.05 },
    { k: 'fragSpread', label: 'Étendue (m)', min: 40, max: 400, step: 5 },
    { k: 'fragHeight', label: 'Étendue verticale (m)', min: 10, max: 300, step: 5 },
    { k: 'fragSeed', label: 'Graine', min: 1, max: 9999, step: 1, dice: true },
  ] },
];
export const ENV_DEFAULTS = { cloudCover: 0.5, cloudSea: true, cloudSeaY: -105, ambSky: '#9fb3c9', ambGround: '#6a5a44', fragCount: 34, fragSize: 1, fragSpread: 220, fragHeight: 160, fragSeed: 4242 };

// Only what differs from the defaults (and always the identity fields).
export function compactDef(def, defaults, keep = ['id', 'name', 'kind', 'a', 'b']) {
  const o = {};
  for (const [k, v] of Object.entries(def)) if (keep.includes(k) || defaults[k] !== v) o[k] = v;
  return o;
}

// ---- Kit partagé (textures, matériaux, géométries) -----------------------------
// Built once per page, shared by every world (gallery and island workshop).
let KIT = null;
// Au-delà (distance au centre de la galerie, en mètres) : végétation et
// roches scannées en version légère (voir getKit et scanRocks.js).
const FAR_VEG = 110;
function getKit(lite) {
  if (KIT) return KIT;
  const time = { value: 0 };
  const detailTex = noiseTex(256, 8, 5, 77);
  const ROCK = rockTextures(lite ? 512 : 1024);
  const GRASS = grassTextures(512);
  const ambU = { uAmbSky: { value: new THREE.Color('#9fb3c9') }, uAmbGround: { value: new THREE.Color('#6a5a44') }, ...ATMO };
  const ambientChunk = (scale = 1) => [
    '{',
    '  vec3 ambN = inverseTransformDirection( normal, viewMatrix );',
    `  outgoingLight += diffuseColor.rgb * mix( uAmbGround, uAmbSky, ambN.y * 0.5 + 0.5 ) * ${scale.toFixed(2)};`,
    // Contre-jour : le bord des îles s'allume quand on regarde vers le soleil.
    '  vec3 vdW = inverseTransformDirection( normalize( -vViewPosition ), viewMatrix );',
    '  float toward = pow( max( dot( vdW, uAtmoSun ), 0.0 ), 3.0 );',
    '  float rimK = pow( 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 ), 3.0 );',
    '  outgoingLight += uAtmoGlow * rimK * toward * 0.55;',
    // Perspective aérienne : au loin, l'île se fond dans l'air (lavande à
    // l'ombre, dorée vers le soleil) ; les plans se détachent les uns des autres.
    '  float aer = ( 1.0 - exp( -length( vViewPosition ) * uAtmo.x ) ) * uAtmo.y;',
    '  outgoingLight = mix( outgoingLight, mix( uAtmoShade, uAtmoGlow, toward ), aer );',
    '}',
    '#include <opaque_fragment>',
  ].join('\n');
  // Whiteout-blended triplanar normal mapping.
  const TRIPLANAR_NORMAL = [
    '  nX = vec3( nX.xy + wn.zy, abs( nX.z ) * wn.x );',
    '  nY = vec3( nY.xy + wn.xz, abs( nY.z ) * wn.y );',
    '  nZ = vec3( nZ.xy + wn.xy, abs( nZ.z ) * wn.z );',
    '  vec3 wn2 = normalize( nX.zyx * bw.x + nY.xzy * bw.y + nZ.xyz * bw.z );',
    '  normal = normalize( ( viewMatrix * vec4( wn2, 0.0 ) ).xyz );',
  ].join('\n');
  // Rock: one material per island (its own colour / strata uniforms), one
  // shared shader program. Coordinates are the island's own (local) space,
  // so the texture stays put when the island is moved or turned.
  const rockTexU = {
    uRockMap: { value: ROCK.map }, uRockNrm: { value: ROCK.normal },
    uGrassMap: { value: GRASS.map }, uGrassNrm: { value: GRASS.normal }, uDetail: { value: detailTex },
    uForest: { value: GRASS.map }, uForestNrm: { value: GRASS.normal }, // sol de forêt tropicale (chargé plus bas)
  };
  // La vraie roche : la paroi photoscannée du domaine PLANTES (Poly Haven,
  // rock_face_03, CC0), chargée comme là-bas (en local si les scans sont
  // là, sinon depuis Poly Haven). En attendant, ou si elle manque, la roche
  // dessinée reste en place.
  (async () => {
    try {
      const ld = new THREE.TextureLoader();
      const [cu, nu] = await Promise.all([surfaceMapUrl('rock_face_03', 'Diffuse'), surfaceMapUrl('rock_face_03', 'nor_gl')]);
      const [cm, nm] = await Promise.all([ld.loadAsync(cu), ld.loadAsync(nu)]);
      for (const t of [cm, nm]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; }
      cm.colorSpace = THREE.SRGBColorSpace;
      rockTexU.uRockMap.value = cm; rockTexU.uRockNrm.value = nm;
    } catch (e) { console.warn('roche photoscannée indisponible :', e.message || e); }
  })();
  {
    const ld = new THREE.TextureLoader(), base = (import.meta.env?.BASE_URL || '/') + 'assets/iles/';
    ld.load(base + 'sol_foret_couleur.jpg', (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace; rockTexU.uForest.value = t; });
    ld.load(base + 'sol_foret_normal.jpg', (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; rockTexU.uForestNrm.value = t; });
  }
  function makeRockMat() {
    const U = {
      uStrata: { value: new THREE.Vector3(26, 0.05, 1) }, // height, tilt, relief
      uTint: { value: new THREE.Color(1, 1, 1) },
      uGrey: { value: new THREE.Vector2(0.3, 0.85) },
      uMossK: { value: new THREE.Vector2(1, 1) },
    };
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, ambU, rockTexU, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vIsleLP;\nattribute vec2 aIsle;\nvarying vec2 vIsle;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvIsle = aIsle;\nvIsleLP = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', [
          '#include <common>',
          'varying vec3 vIsleLP; varying vec2 vIsle;',
          'uniform sampler2D uRockMap, uRockNrm, uGrassMap, uGrassNrm, uDetail, uForest, uForestNrm;',
          'uniform vec3 uAmbSky, uAmbGround, uStrata, uTint;',
          ATMO_GLSL,
          'uniform vec2 uGrey, uMossK;',
        ].join('\n'))
        .replace('#include <normal_fragment_begin>', [
          '#include <normal_fragment_begin>',
          '{',
          '  vec3 wn = inverseTransformDirection( normal, viewMatrix );',
          '  vec3 bw = pow( abs( wn ), vec3( 5.0 ) ); bw /= bw.x + bw.y + bw.z;',
          '  vec3 p = vIsleLP;',
          '  vec2 uvX = vec2( p.z, p.y + p.z * uStrata.y ) / uStrata.x, uvZ = vec2( p.x, p.y - p.x * uStrata.y ) / uStrata.x, uvY = p.xz / 7.0;',
          '  float macro = texture2D( uDetail, p.xz * 0.004 + p.y * 0.002 ).r;',
          '  vec3 cX = mix( texture2D( uRockMap, uvX ).rgb, texture2D( uRockMap, uvX * 0.31 + 0.17 ).rgb, 0.35 );',
          '  vec3 cZ = mix( texture2D( uRockMap, uvZ ).rgb, texture2D( uRockMap, uvZ * 0.31 + 0.53 ).rgb, 0.35 );',
          '  vec3 cY = texture2D( uGrassMap, uvY ).rgb * mix( 0.8, 1.15, texture2D( uDetail, p.xz * 0.03 ).r );',
          // Sol de forêt tropicale (mousse, litière, brindilles : Poly Haven forest_leaves_02) par grandes plaques sous la mousse.
          '  float fm = smoothstep( 0.4, 0.62, texture2D( uDetail, p.xz * 0.009 + 0.37 ).r ) * 0.85;',
          '  cY = mix( cY, texture2D( uForest, uvY * 0.6 ).rgb * vec3( 0.82, 1.0, 0.68 ) * 1.1, fm );',
          '  vec3 rock = ( cX * bw.x + cZ * bw.z ) / max( bw.x + bw.z, 1e-3 );',
          // Columnar grey underside (photo 3), from uGrey.x down.
          '  float lum = dot( rock, vec3( 0.3, 0.59, 0.11 ) );',
          '  float grey = smoothstep( uGrey.x, uGrey.x + 0.3, vIsle.x ) * uGrey.y;',
          '  rock = mix( rock, vec3( lum ) * vec3( 0.86, 0.87, 0.9 ) * 0.85, grey );',
          '  rock *= uTint * ( 0.8 + 0.4 * macro );',
          '  float n1 = texture2D( uDetail, vec2( ( p.x + p.z ) * 0.05, p.y * 0.006 ) ).r;',
          '  float runs = smoothstep( 0.6, 0.78, n1 ) * ( 1.0 - grey ) * smoothstep( 0.9, 0.3, abs( wn.y ) ) * uMossK.y;',
          '  float ledge = smoothstep( 0.42, 0.78, wn.y + ( texture2D( uDetail, p.xz * 0.11 + p.y * 0.05 ).r - 0.5 ) * 0.8 ) * min( uMossK.x, 1.0 );',
          '  ledge = max( ledge, smoothstep( 0.2, 0.6, wn.y ) * max( uMossK.x - 1.0, 0.0 ) );',
          '  float g = clamp( max( max( ledge, vIsle.y ), runs * 0.9 ), 0.0, 1.0 );',
          '  diffuseColor.rgb *= mix( rock, cY, g );',
          '  vec3 nX = texture2D( uRockNrm, uvX ).xyz * 2.0 - 1.0; nX.xy *= uStrata.z;',
          '  vec3 nZ = texture2D( uRockNrm, uvZ ).xyz * 2.0 - 1.0; nZ.xy *= uStrata.z;',
          '  vec3 nY = mix( texture2D( uGrassNrm, uvY ).xyz, texture2D( uForestNrm, uvY * 0.6 ).xyz, fm ) * 2.0 - 1.0;',
          TRIPLANAR_NORMAL,
          '}',
        ].join('\n'))
        .replace('#include <opaque_fragment>', ambientChunk(1));
    };
    m.customProgramCacheKey = () => 'inga-isle-rock-v4-atmo';
    m.userData.U = U;
    return m;
  }
  // Feuillage tropical (cartes de vraies feuilles, voir tropBushGeometry) :
  // découpe alpha, double face, normales bombées, une légère ondulation au
  // vent, et la lumière qui TRAVERSE les feuilles à contre-jour.
  const blank = () => { const t = new THREE.DataTexture(new Uint8Array(4), 1, 1); t.needsUpdate = true; return t; };
  const cardMat = new THREE.MeshStandardMaterial({ map: blank(), alphaMap: blank(), alphaTest: 0.5, side: THREE.DoubleSide, vertexColors: true, roughness: 0.7 });
  {
    const ld = new THREE.TextureLoader(), base = (import.meta.env?.BASE_URL || '/') + 'assets/iles/';
    ld.load(base + 'feuillage_couleur.jpg', (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; cardMat.map = t; });
    ld.load(base + 'feuillage_alpha.jpg', (t) => { t.anisotropy = 4; cardMat.alphaMap = t; });
  }
  cardMat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, ambU, { uTime: time });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', [
        '#include <begin_vertex>',
        '{',
        '  #ifdef USE_INSTANCING',
        '  vec3 ip = instanceMatrix[3].xyz;',
        '  #else',
        '  vec3 ip = vec3( 0.0 );',
        '  #endif',
        '  float sw = sin( uTime * 1.1 + ip.x * 0.37 + ip.z * 0.23 ) + 0.5 * sin( uTime * 2.3 + ip.x * 0.9 + position.y * 3.0 + position.x * 4.0 );',
        '  transformed.xz += vec2( 0.6, 0.4 ) * sw * 0.022 * max( position.y, 0.0 );',
        '}',
      ].join('\n'));
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uAmbSky, uAmbGround;\n' + ATMO_GLSL)
      // Au loin, les mipmaps moyennent l'alpha et les feuilles fines
      // s'évaporent : on le rehausse selon le niveau de mip (Ben Golus,
      // « Anti-aliased alpha test »).
      // des verts plus profonds, plus saturés (forêt humide)
      .replace('#include <color_fragment>', '#include <color_fragment>\n{ float l = dot( diffuseColor.rgb, vec3( 0.3, 0.59, 0.11 ) ); diffuseColor.rgb = max( mix( vec3( l ), diffuseColor.rgb, 1.3 ), 0.0 ) * 0.95; }')
      .replace('#include <alphamap_fragment>', [
        '{',
        '  vec2 dx = dFdx( vAlphaMapUv * 1024.0 ), dy = dFdy( vAlphaMapUv * 1024.0 );',
        '  float mip = max( 0.0, 0.5 * log2( max( dot( dx, dx ), dot( dy, dy ) ) ) );',
        '  diffuseColor.a *= texture2D( alphaMap, vAlphaMapUv ).g * ( 1.0 + mip * 0.28 );',
        '}',
      ].join('\n'))
      // pas d'inversion de la normale au dos : la plante s'éclaire comme un volume
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize( vNormal ); nonPerturbedNormal = normal;')
      .replace('#include <opaque_fragment>', [
        '{',
        '  vec3 vdS = inverseTransformDirection( normalize( -vViewPosition ), viewMatrix );',
        '  float back = pow( max( dot( vdS, uAtmoSun ), 0.0 ), 3.0 );',
        '  outgoingLight += diffuseColor.rgb * vec3( 0.8, 1.1, 0.4 ) * uAtmoGlow * back * 0.45;',
        '}',
        ambientChunk(1.1),
      ].join('\n'));
  };
  cardMat.customProgramCacheKey = () => 'inga-isle-card-v1';
  // Hanging roots and moss beards: thin tapered strands that sway.
  const strandGeo = new THREE.CylinderGeometry(0.06, 0.018, 1, 4, 8, true).translate(0, -0.5, 0);
  strandGeo.deleteAttribute('uv');
  const strandMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, side: THREE.DoubleSide });
  strandMat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, ambU, { uTime: time });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', [
        '#include <begin_vertex>',
        '{',
        '  float ph = instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.07 + instanceMatrix[3].y * 0.05;',
        '  float h = -position.y; float k = h * h * 0.035 * length( instanceMatrix[1].xyz );',
        '  transformed.x += sin( uTime * 0.6 + ph ) * k;',
        '  transformed.z += cos( uTime * 0.47 + ph * 1.3 ) * k;',
        '}',
      ].join('\n'));
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uAmbSky, uAmbGround;\n' + ATMO_GLSL)
      .replace('#include <opaque_fragment>', ambientChunk(0.9));
  };
  strandMat.customProgramCacheKey = () => 'inga-isle-strand-v3';
  const makeCableMat = (color) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.95 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, ambU);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uAmbSky, uAmbGround;\n' + ATMO_GLSL)
        .replace('#include <opaque_fragment>', ambientChunk(0.9));
    };
    m.customProgramCacheKey = () => 'inga-isle-cable';
    return m;
  };
  // Falls: ribbons of water thinning into spray.
  const fallMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uNoise: { value: null } }]),
    vertexShader: `
      #include <fog_pars_vertex>
      attribute vec2 aFallM; // largeur et hauteur de la chute (m)
      varying vec2 vUv; varying vec2 vFallM;
      void main() {
        vUv = uv; vFallM = aFallM;
        vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <common>
      #include <fog_pars_fragment>
      uniform float uTime;
      uniform sampler2D uNoise;
      varying vec2 vUv; varying vec2 vFallM;
      void main() {
        // De la FUMÉE (plus d'eau dans le monde d'INGA) : lourde, elle se
        // déverse du bord de l'île et tombe. Une parcelle parcourt s = ½·g·t² :
        // le bruit est lu en t ∝ √s, il s'étire et accélère vers le bas ; la
        // nappe s'élargit, se déchire en volutes et se défait en nuage.
        // (en mètres : des volutes rondes, pas des filets étirés sur 100 m)
        float fall = vUv.y, tf = sqrt( fall );
        vec2 M = vec2( max( vFallM.x, 0.5 ), max( vFallM.y, 2.0 ) );
        float xm = ( vUv.x - 0.5 ) * M.x * ( 1.0 + 3.2 * fall );
        float ym = sqrt( fall * M.y ) * 2.2; // t ∝ √(chute) : la fumée accélère
        float n1 = texture2D( uNoise, vec2( xm * 0.07, ym * 0.07 - uTime * 0.05 ) ).r;
        float n2 = texture2D( uNoise, vec2( xm * 0.16 + 0.37, ym * 0.16 - uTime * 0.09 + n1 * 0.3 ) ).r;
        float n3 = texture2D( uNoise, vec2( xm * 0.4 + 0.11, ym * 0.4 - uTime * 0.16 ) ).r;
        float body = n1 * 0.55 + n2 * 0.35 + n3 * 0.2;
        float wob = texture2D( uNoise, vec2( tf * 1.5 - uTime * 0.08, 0.5 ) ).r;
        float w = 0.22 + 0.2 * wob + 0.15 * fall;
        float edge = smoothstep( 0.0, w, vUv.x ) * smoothstep( 1.0, 1.0 - w, vUv.x );
        // dense au départ, puis de plus en plus déchirée en descendant
        float dens = smoothstep( 0.32 + 0.25 * fall, 0.78, body );
        float a = dens * edge * smoothstep( 0.0, 0.04, fall ) * ( 1.0 - smoothstep( 0.55, 1.0, fall ) );
        // le bourrelet au bord, là où elle bascule
        a += smoothstep( 0.1, 0.0, fall ) * edge * 0.5 * n2;
        a *= 0.85;
        // éclairée par-dessus, cœur plus sombre ; gris chaud du béton enfumé
        vec3 col = mix( vec3( 0.52, 0.5, 0.47 ), vec3( 0.88, 0.86, 0.82 ), smoothstep( 0.3, 0.85, n1 ) * ( 1.0 - 0.35 * fall ) );
        gl_FragColor = vec4( col, a * 0.9 );
        #include <fog_fragment>
      }`,
  });
  fallMat.uniforms.uTime = time;
  fallMat.uniforms.uNoise.value = detailTex;
  // Mist veil texture.
  const mistTex = (() => {
    const s = 128;
    const f = periodicField(s, 6, 6, 4, 31);
    const d = new Uint8Array(s * s * 4);
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
      const u = i / s - 0.5, v = j / s - 0.5;
      const r = Math.hypot(u, v * 1.7) * 2;
      const a = Math.max(0, 1 - r) ** 1.6 * (0.45 + 0.9 * f[j * s + i]);
      const k = (j * s + i) * 4;
      d[k] = d[k + 1] = d[k + 2] = 255;
      d[k + 3] = Math.max(0, Math.min(255, a * 255));
    }
    const t = new THREE.DataTexture(d, s, s);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  })();
  // Végétation proche et moyenne : cartes de vraies feuilles (deux variantes
  // de chaque, alternées d'une plante à l'autre). Îles lointaines (au-delà
  // de FAR_VEG mètres) : les anciennes mottes de 20 triangles — une plante y
  // fait une dizaine de pixels, mais il y en a des dizaines de milliers.
  // (téléphones : les versions allégées dès la distance moyenne)
  const bushFar = tropBushGeometry(5, 0, true), bushFar2 = tropBushGeometry(11, 1, true), treeFar = tropTreeGeometry(8, 0, true), treeFar2 = tropTreeGeometry(13, 1, true);
  const bush = lite ? bushFar : tropBushGeometry(5, 0), bush2 = lite ? bushFar2 : tropBushGeometry(11, 1), nearBush = tropBushGeometry(3, 0), nearBush2 = tropBushGeometry(7, 1);
  const tree = lite ? treeFar : tropTreeGeometry(8, 0), tree2 = lite ? treeFar2 : tropTreeGeometry(13, 1);
  nightTint(fallMat, 'gl_FragColor = vec4( col, a * 0.9 );', 'gl_FragColor = vec4( col * uDayTint, a * 0.9 );');
  KIT = { time, detailTex, ambU, makeRockMat, cardMat, strandGeo, strandMat, makeCableMat, fallMat, mistTex, bush, bush2, nearBush, nearBush2, tree, tree2, bushFar, bushFar2, treeFar, treeFar2 };
  return KIT;
}

// ---- Végétation tropicale : cartes de feuilles ----
// Plus de boules : de VRAIES feuilles (Poly Haven island_tree_02, CC0),
// recomposées hors ligne en un atlas de quatre cartes (feuillage_*.jpg) :
//   FROND  (haut gauche)  fronde pennée — bananier sauvage, fougère arborescente
//   ROSETTE (haut droite) couronne de feuilles larges vue de dessus
//   CURTAIN (bas gauche)  rideau de feuilles qui pendent d'un rameau
//   TUFT   (bas droite)   touffe de sous-bois en éventail
// Chaque plante est un petit bouquet de cartes courbées (découpe alpha) :
// une silhouette déchiquetée, des feuilles qui retombent, ~20 à 40
// triangles — moins que les anciennes boules.
const CELL = { FROND: [0, 0.5], ROSETTE: [0.5, 0.5], CURTAIN: [0, 0], TUFT: [0.5, 0] };
const _cv = new THREE.Vector3(), _cs = new THREE.Vector3();
// Une carte : base (b), axe de la longueur (ax, normalisé), côté (sd,
// normalisé), longueur L, largeur W, retombée (droop, vers le bas, au carré
// de la longueur). Normales « bombées » depuis le centre de la plante (cen) :
// l'ensemble s'éclaire comme un volume et non comme des plans.
function leafCard(cell, b, ax, sd, L, W, droop, cen, segs = 3, hang = false) {
  const [u0, v0] = CELL[cell];
  const n = (segs + 1) * 2, pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    // la fronde s'élargit au milieu (les folioles y sont plus longues)
    const w = W * (cell === 'FROND' ? 0.55 + 0.45 * Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.95) : 1);
    for (let s = 0; s < 2; s++) {
      const k = i * 2 + s, sg = s ? 0.5 : -0.5;
      _cv.set(b[0] + ax[0] * L * t + sd[0] * w * sg, b[1] + ax[1] * L * t + sd[1] * w * sg - droop * t * t, b[2] + ax[2] * L * t + sd[2] * w * sg);
      pos.set([_cv.x, _cv.y, _cv.z], k * 3);
      uv.set([u0 + (s ? 0.5 : 0), hang ? v0 + 0.5 - t * 0.5 : v0 + t * 0.5], k * 2);
      _cs.set(_cv.x - cen[0], (_cv.y - cen[1]) * 0.7, _cv.z - cen[2]).normalize();
      _cs.y += 0.75; _cs.normalize();
      nor.set([_cs.x, _cs.y, _cs.z], k * 3);
      const c = 0.5 + 0.55 * Math.min(1, Math.max(0, (_cv.y - cen[1] + 0.35) / 0.8));
      col.set([c, c, c], k * 3);
    }
    if (i < segs) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}
const dirA = (a, up) => { const c = Math.cos(up); return [Math.cos(a) * c, Math.sin(up), Math.sin(a) * c]; };
const sideA = (a) => [-Math.sin(a), 0, Math.cos(a)];
// Buisson tropical (unité : ~0,6 de haut, ~0,7 de rayon). kind 0 : touffe
// de larges feuilles ; kind 1 : fougère (frondes en couronne qui retombent).
function tropBushGeometry(seed, kind = 0, lod = false) {
  const rnd = mulberry32(seed), parts = [], cen = [0, 0.12, 0];
  // Au cœur : deux touffes de larges feuilles (kind 0) ou une seule (fougère).
  const nT = kind ? 1 : 2;
  for (let i = 0; i < nT; i++) {
    const a = (i / nT) * Math.PI + rnd() * 0.5 + Math.PI / 2;
    parts.push(leafCard('TUFT', [0, -0.05, 0], dirA(a, 1.3 + (rnd() - 0.5) * 0.25), sideA(a + Math.PI / 2), 0.5 + rnd() * 0.15, 0.8, 0, cen, 1));
  }
  // En éventail : des frondes de longueurs inégales, dressées ou couchées,
  // qui retombent — une silhouette déchiquetée, jamais ronde.
  const nF = lod ? 5 : kind ? 9 : 7;
  for (let i = 0; i < nF; i++) {
    const a = (i / nF) * Math.PI * 2 + (rnd() - 0.5) * 0.7, up = 0.25 + rnd() * (kind ? 0.75 : 0.9);
    const L = ((kind ? 0.6 : 0.5) + rnd() * 0.45) * 1.2;
    parts.push(leafCard('FROND', [Math.cos(a) * 0.05, 0.0, Math.sin(a) * 0.05], dirA(a, up), sideA(a), L, (kind ? 0.42 : 0.55) * (lod ? 1.6 : 1), L * (0.25 + rnd() * 0.3), cen, lod ? 1 : 3));
  }
  // Le chapeau : deux couronnes de feuilles (case ROSETTE, presque pleine)
  // croisées et franchement dressées (40–52°) — de loin, le buisson se
  // remplit au lieu de montrer des frondes isolées ; jamais à plat, sinon de
  // profil elles se lisent comme des assiettes (4 triangles).
  for (let i = 0; i < 2; i++) {
    const a = rnd() * 6.28 + i * Math.PI / 2, ax = dirA(a, 0.7 + rnd() * 0.2), S = (kind ? 0.8 : 0.95) * (lod ? 1.15 : 1);
    const b = [-ax[0] * S * 0.5, 0.12 + i * 0.1 - ax[1] * S * 0.5, -ax[2] * S * 0.5];
    parts.push(leafCard('ROSETTE', b, ax, sideA(a), S, S, 0.08, cen, 1));
  }
  // quelques feuilles qui pendent (au bord d'une falaise, elles débordent)
  for (let i = 0; i < (lod ? 1 : 2); i++) {
    const a = rnd() * 6.28;
    parts.push(leafCard('CURTAIN', [Math.cos(a) * 0.3, 0.12, Math.sin(a) * 0.3], [0, -1, 0], sideA(a), 0.35 + rnd() * 0.15, 0.45, 0, cen, 1, true));
  }
  const g = mergeGeometries(parts);
  g.computeBoundingSphere();
  return g;
}
// Arbre tropical (unité : 1 de haut). kind 0 : grand arbre de canopée —
// branches qui s'écartent en haut du tronc, au bout de chacune un bouquet de
// frondes qui s'étalent et retombent, des rideaux de feuilles qui pendent ;
// kind 1 : palmier-fougère (stipe fin et courbe, couronne de frondes).
function tropTreeGeometry(seed, kind = 0, lod = false) {
  const rnd = mulberry32(seed), parts = [];
  const col = (g, v) => g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(v), 3));
  const limb = (a, b, r0, r1, c = 0.3) => {
    const cy = new THREE.CylinderGeometry(r0, r1, Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), 5, 1);
    cy.deleteAttribute('uv');
    cy.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize()));
    cy.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    cy.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(cy.attributes.position.count * 2).fill(0.008), 2)); // (coin bas-gauche de l'atlas : la pastille d'écorce, opaque)
    col(cy, c); parts.push(cy);
  };
  // Tronc : 4 segments qui se courbent (le stipe du palmier plus fin, plus haut).
  let px = 0, py = 0, pz = 0, lean = kind ? 0.35 : 0.16, dA = rnd() * 6.28;
  const pts = [[0, 0, 0]], top = kind ? 0.82 : 0.62;
  for (let k = 0; k < 4; k++) {
    const l = top / 4;
    px += Math.cos(dA) * lean * l; pz += Math.sin(dA) * lean * l; py += l;
    dA += (rnd() - 0.5) * 0.9; lean *= kind ? 1.15 : 0.85;
    pts.push([px, py, pz]);
  }
  for (let k = 0; k < 4; k++) limb(pts[k], pts[k + 1], (kind ? 0.022 : 0.038) * (1 - k * 0.18), (kind ? 0.026 : 0.05) * (1 - k * 0.18) * (k ? 1 : 1.6));
  const [cx, cy, cz] = pts[4];
  if (kind) {
    const cen = [cx, cy - 0.05, cz];
    // couronne de frondes : quelques-unes dressées, la plupart arquées vers le bas
    for (let i = 0; i < (lod ? 6 : 10); i++) {
      const a = (i / 10) * Math.PI * 2 + rnd() * 0.4, up = 0.1 + rnd() * 0.7;
      parts.push(leafCard('FROND', [cx, cy, cz], dirA(a, up), sideA(a), 0.38 + rnd() * 0.12, lod ? 0.32 : 0.24, 0.14 + rnd() * 0.1, cen, lod ? 1 : 3));
    }
  } else {
    const cen = [cx, cy + 0.06, cz];
    // 4 à 5 branches qui s'écartent ; au bout, un bouquet qui s'étale
    const nb = lod ? 4 : 5 + (rnd() < 0.5 ? 1 : 0);
    for (let b = 0; b < nb; b++) {
      const a = (b / nb) * Math.PI * 2 + rnd() * 0.5, r = 0.16 + rnd() * 0.1, h = 0.08 + rnd() * 0.12;
      const tip = [cx + Math.cos(a) * r, cy + h, cz + Math.sin(a) * r];
      limb([cx, cy - 0.04, cz], tip, 0.012, 0.02, 0.28);
      for (let i = 0; i < (lod ? 3 : 5); i++) {
        const aa = a + (rnd() - 0.5) * 2.2, up = -0.05 + rnd() * 0.55, L = 0.2 + rnd() * 0.14;
        parts.push(leafCard(rnd() < 0.7 ? 'FROND' : 'TUFT', tip, dirA(aa, up), sideA(aa), L * (lod ? 1.35 : 1.1), (0.26 + rnd() * 0.08) * (lod ? 1.45 : 1), L * 0.35, cen, lod ? 1 : 2));
      }
      // au bout de la branche, une couronne pleine qui ferme la canopée
      { const ra = a + (rnd() - 0.5) * 0.8, rx = dirA(ra, 0.75), S = 0.34 * (lod ? 1.2 : 1);
        parts.push(leafCard('ROSETTE', [tip[0] - rx[0] * S * 0.5, tip[1] + 0.03 - rx[1] * S * 0.5, tip[2] - rx[2] * S * 0.5], rx, sideA(ra), S, S, 0.04, cen, 1)); }
      if (!lod && rnd() < 0.75) parts.push(leafCard('CURTAIN', [tip[0] + Math.cos(a) * 0.06, tip[1], tip[2] + Math.sin(a) * 0.06], [0, -1, 0], sideA(a), 0.2 + rnd() * 0.14, 0.24, 0, cen, 1, true));
    }
    // le sommet : un bouquet dressé
    for (let i = 0; i < (lod ? 0 : 4); i++) {
      const a = rnd() * 6.28;
      parts.push(leafCard('FROND', [cx, cy + 0.1, cz], dirA(a, 0.6 + rnd() * 0.5), sideA(a), 0.2 + rnd() * 0.08, 0.18, 0.05, cen, 2));
    }
  }
  const g = mergeGeometries(parts);
  g.computeBoundingSphere();
  return g;
}

// ---- Générateur d'une île ----
// Polar grid: a centre vertex, cap rings out to the rim, side rows down the
// cliff to a pendant tip. Indexed and closed (the seam wraps), so normals are
// smooth everywhere. P = the island's parameters (see ISLE_SCHEMA).
// opt: cx, cz, y (rim height), R(θ) rim radius, Rmean, cap(x, z, s), tip,
//      seg, rings, rows, dispMul(θ, t).
export function islandGeometry(opt, P) {
  const { cx, cz, y: rimY, R, cap, seg, rings, rows } = opt;
  const H = P.depth;
  const tip = opt.tip || [0, 0];
  const sd = P.seed * 13.7;
  const sz = opt.Rmean / 30; // scale of the features
  const verts = 1 + rings * seg + rows * seg + 1;
  const pos = new Float32Array(verts * 3);
  const tArr = new Float32Array(verts);
  const capArr = new Uint8Array(verts);
  const ang = Array.from({ length: seg }, (_, i) => (i / seg) * Math.PI * 2);
  const rimR = ang.map((a) => R(a));
  const mul = opt.dispMul || (() => 1);
  const lsp = P.ledgeSpacing * Math.max(0.35, Math.min(1.6, sz));
  // Horizontal (outward) displacement: buttresses, vertical fluting, strata
  // ledges and, lower down, sharp vertical columns.
  const dispRaw = (x, y, z, t) => {
    const f = 0.075 / sz, g = 0.018 / sz;
    const flutes = fbm(N1, x * f + sd, y * f * 0.16, z * f, 4) + 0.45 * (ridged(N3, x * f * 2.6, y * f * 0.25 + sd, z * f * 2.6, 2) - 0.6);
    const bulge = fbm(N2, x * g, y * g * 0.7 + sd, z * g, 3);
    const ph = ((y / lsp + 0.5 * N3(x * 0.04, sd, z * 0.04)) % 1 + 1) % 1;
    const strata = smooth(0.7, 0.95, ph) - 0.35 * smooth(0, 0.3, ph) * (1 - t);
    const cols = t > 0.25 ? Math.pow(ridged(N2, x * f * 3.4 + sd, y * f * 0.03, z * f * 3.4, 1), 3) * smooth(0.25, 0.6, t) : 0;
    // Ressauts : la paroi avance ou recule par grands blocs empilés (3 à 6
    // bandes sur la hauteur), avec une marche nette entre deux blocs.
    let step = 0;
    if (P.steps > 0.01) {
      const band = H / (3 + (P.seed % 4)), q = (rimY - y) / band, i = Math.floor(q), fq = q - i;
      const hv = (k) => { const v = Math.sin((k + 1) * 127.1 + P.seed * 31.7) * 43758.5453; return v - Math.floor(v); };
      step = ((hv(i) - 0.5) * (1 - smooth(0.85, 1, fq)) + (hv(i + 1) - 0.5) * smooth(0.85, 1, fq)) * 2 * opt.Rmean * 0.25 * P.steps;
    }
    // PLUS DE RELIEF : cannelures et colonnes plus marquées, et de profondes
    // fissures verticales (les piliers karstiques sont fendus de haut en bas).
    const crack = Math.pow(Math.max(0, ridged(N3, x * f * 1.3 + sd * 0.7, y * f * 0.018, z * f * 1.3, 2) - 0.5) * 2, 1.6);
    return (flutes * 5.2 * P.flutes + bulge * 10 * P.buttress + strata * 1.1 * P.ledges * (1 - 0.6 * t) + cols * 6.5 * P.columns - crack * 5.5 * (0.4 + 0.6 * P.flutes)) * sz * (1 + 1.2 * t * t) + step;
  };
  const disp = (x, y, z, t, a) => mul(a, t) * dispRaw(x, y, z, t);
  const prof = (t) => Math.pow(Math.max(0, 1 - Math.pow(t, P.taper)), P.belly);
  let k = 0;
  const put = (x, y, z, t, c) => { pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z; tArr[k] = t; capArr[k] = c; k++; };
  put(cx, rimY + cap(cx, cz, 0), cz, 0, 1);
  for (let r = 1; r <= rings; r++) {
    const s = r / rings;
    const w = smooth(0.8, 1, s);
    for (let i = 0; i < seg; i++) {
      const c = Math.cos(ang[i]), sn = Math.sin(ang[i]);
      let x = cx + c * rimR[i] * s, z = cz + sn * rimR[i] * s;
      const y = rimY + cap(x, z, s);
      const dd = w * disp(x, rimY, z, 0, ang[i]) - w * w * 0.6 * sz * mul(ang[i], 0);
      x += c * dd; z += sn * dd;
      put(x, y, z, 0, s < 0.97 ? 1 : 0);
    }
  }
  for (let j = 1; j <= rows; j++) {
    const t = j / (rows + 1);
    const tt = t * t;
    for (let i = 0; i < seg; i++) {
      const c = Math.cos(ang[i]), sn = Math.sin(ang[i]);
      const r0 = rimR[i] * prof(t);
      let x = cx + c * r0 + tip[0] * tt, z = cz + sn * r0 + tip[1] * tt;
      let y = rimY - t * H;
      y -= tt * t * H * 0.35 * P.pendants * Math.max(0, ridged(N2, (x - cx) * 0.05 / sz, sd, (z - cz) * 0.05 / sz) - 0.45);
      const dd = Math.max(-r0 + 0.4 * sz, disp(x, y, z, t, ang[i]));
      x += c * dd; z += sn * dd;
      put(x, y, z, t, 0);
    }
  }
  put(cx + tip[0], rimY - H * 1.12, cz + tip[1], 1, 0);
  const idx = [];
  for (let i = 0; i < seg; i++) idx.push(0, 1 + ((i + 1) % seg), 1 + i);
  const ringStart = (r) => 1 + (r - 1) * seg;
  for (let r = 1; r < rings + rows; r++) {
    const a0 = ringStart(r), b0 = ringStart(r + 1);
    for (let i = 0; i < seg; i++) {
      const i1 = (i + 1) % seg;
      idx.push(a0 + i, a0 + i1, b0 + i, a0 + i1, b0 + i1, b0 + i);
    }
  }
  const last = verts - 1, l0 = ringStart(rings + rows);
  for (let i = 0; i < seg; i++) idx.push(l0 + i, l0 + ((i + 1) % seg), last);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // Vertex colour = large-scale light (runoff streaks, darker belly);
  // aIsle = (depth down the side with noise, cap) for the shader.
  const col = new Float32Array(verts * 3);
  const isle = new Float32Array(verts * 2);
  // Occlusion (une lumière qui « voit » le relief) : un creux — où les
  // voisins s'avancent devant la surface — reçoit moins de ciel ; un dessous
  // (corniche, ventre) aussi. Calculé une fois, dans les couleurs de sommet.
  const nb = new Float32Array(verts * 3), nc = new Uint16Array(verts);
  for (let i = 0; i < idx.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const a = idx[i + e], b = idx[i + (e + 1) % 3];
      nb[a * 3] += pos[b * 3]; nb[a * 3 + 1] += pos[b * 3 + 1]; nb[a * 3 + 2] += pos[b * 3 + 2]; nc[a]++;
      nb[b * 3] += pos[a * 3]; nb[b * 3 + 1] += pos[a * 3 + 1]; nb[b * 3 + 2] += pos[a * 3 + 2]; nc[b]++;
    }
  }
  const nrm = geo.attributes.normal.array;
  const occl = (v) => {
    const c = Math.max(1, nc[v]);
    const dx = nb[v * 3] / c - pos[v * 3], dy = nb[v * 3 + 1] / c - pos[v * 3 + 1], dz = nb[v * 3 + 2] / c - pos[v * 3 + 2];
    const len = Math.hypot(dx, dy, dz) + 1e-4;
    const concave = Math.max(0, (dx * nrm[v * 3] + dy * nrm[v * 3 + 1] + dz * nrm[v * 3 + 2]) / len);
    const under = Math.max(0, -nrm[v * 3 + 1]);
    return (1 - 0.55 * Math.min(1, concave * 1.6)) * (1 - 0.3 * under);
  };
  for (let v = 0; v < verts; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2], t = tArr[v];
    const streak = smooth(0.15, 0.55, fbm(N1, x * 0.11 / sz, y * 0.006 + sd, z * 0.11 / sz, 3)) * (0.3 + 0.7 * Math.exp(-t * 3));
    const b = (0.92 + 0.2 * fbm(N3, x * 0.02, y * 0.02, z * 0.02, 3)) * (1 - 0.35 * streak) * (1 - 0.3 * smooth(0.4, 1, t)) * occl(v);
    col[v * 3] = b; col[v * 3 + 1] = b; col[v * 3 + 2] = b;
    isle[v * 2] = t + 0.12 * N2(x * 0.03, y * 0.03, z * 0.03);
    isle[v * 2 + 1] = capArr[v] * smooth(0.45, 0.8, geo.attributes.normal.getY(v)); // pentes raides : la roche
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aIsle', new THREE.BufferAttribute(isle, 2));
  geo.userData = { tArr, rimY, cx, cz, seg, rings, rows, rimR };
  geo.computeBoundingSphere();
  return geo;
}

// ---- Monde d'îles ------------------------------------------------------------------
// doc = { islands: [def…], links: [def…], env: {…} }. Each island lives in its
// own group (position / turn applied to the group, so moving never rebuilds);
// parameter changes rebuild just that island and its lianas.
// gallery (optional): the building's footprint; the island of kind 'gallery'
// is shaped around it and stays put.
// ---- Jour et nuit (temps du monde de la galerie) ----
// k = 1 en plein jour, ~0 la nuit : l'ambiance propre des îles (qui ne
// dépend pas des lampes de la scène) baisse, nuages et cascades s'assombrissent
// et bleuissent. Partagé par toutes les îles.
const DAY_TINT = { value: new THREE.Color(1, 1, 1) };
const NIGHT_TINT = new THREE.Color(0.05, 0.07, 0.12);
let dayK = 1, ambBase = null;
// (bouffées de fumée des chutes : suivent le jour et la nuit)
const SMOKE_PUFF = new THREE.Color(0.86, 0.84, 0.8);
const SMOKE_PUFFS = [];
export function setIslesDaylight(k) {
  dayK = k;
  DAY_TINT.value.copy(NIGHT_TINT).lerp(new THREE.Color(1, 1, 1), k);
  for (const m of SMOKE_PUFFS) m.color.copy(SMOKE_PUFF).multiply(DAY_TINT.value);
  if (KIT && ambBase) {
    const f = 0.05 + 0.95 * k;
    KIT.ambU.uAmbSky.value.copy(ambBase.sky).multiplyScalar(f);
    KIT.ambU.uAmbGround.value.copy(ambBase.ground).multiplyScalar(f);
  }
}
// ---- Atmosphère (référence : îles flottantes au coucher, mer de nuages) ----
// Un état partagé, mis à jour à chaque image par la galerie : direction et
// couleur du soleil, lueur du ciel autour de lui, couleur de l'ombre (le
// ciel lavande), et les îles (pour leurs ombres portées sur les nuages).
// - Îles : perspective aérienne (au loin, elles se fondent dans l'air :
//   lavande à l'ombre, dorée vers le soleil) et liseré de contre-jour.
// - Mer de nuages : relief éclairé par le soleil rasant, ombres des îles
//   portées dessus, bords fins lumineux à contre-jour.
// - Nuages du ciel : cœurs sombres lavande, bords embrasés au couchant.
// Qualité : LÉGER (0) relief approché, pas d'ombres d'îles ; MOYEN (1)
// relief, ombres des 10 plus grandes îles ; ÉLEVÉ (2) 24 îles.
const MAX_ISL = 24;
export const ATMO = {
  uAtmoSun: { value: new THREE.Vector3(0, 1, 0) }, uAtmoSunCol: { value: new THREE.Color(1, 1, 1) },
  uAtmoGlow: { value: new THREE.Color(1, 0.8, 0.6) }, uAtmoShade: { value: new THREE.Color(0.6, 0.6, 0.75) },
  uAtmo: { value: new THREE.Vector2(0.0027, 0.85) }, uAtmoDay: { value: 1 },
  uAtmoIsl: { value: Array.from({ length: MAX_ISL }, () => new THREE.Vector4()) }, uAtmoIslN: { value: 0 }, uAtmoQ: { value: 1 },
};
// Qualité de l'atmosphère : 0 LÉGER, 1 MOYEN, 2 ÉLEVÉ (voir plus haut).
export function setAtmoQuality(q) { atmoQ = q; ATMO.uAtmoQ.value = q; }
const MIST = new THREE.Color('#c9d8dd'), _ac = new THREE.Color();
let atmoQ = 1;
// look : état du ciel (worldTime.skyState) ; islands : [{ x, y, z, radius, depth }].
export function setIslesAtmosphere(look, islands) {
  const U = ATMO;
  U.uAtmoSun.value.copy(look.sunDir);
  if (U.uAtmoSun.value.y < -0.05) U.uAtmoSun.value.y = -0.05;
  U.uAtmoSun.value.normalize();
  U.uAtmoDay.value = look.day;
  U.uAtmoSunCol.value.copy(look.sunCol).multiplyScalar(0.25 + 0.85 * look.sunI);
  U.uAtmoGlow.value.copy(look.glow).lerp(look.sunCol, 0.3).multiplyScalar(0.35 + 0.75 * look.day);
  // L'ombre : le ciel lui-même (zénith et horizon), tiré le jour vers une
  // brume blanc bleuté (références : piliers dans la brume), jamais violette.
  // Au couchant, l'ombre reste froide (le zénith bleu), seule la lumière
  // est chaude : le contraste chaud / froid des références.
  const low = 1 - THREE.MathUtils.smoothstep(look.sunElev, 0.05, 0.4);
  _ac.copy(look.zenith).lerp(look.horizon, 0.55 - 0.3 * low);
  U.uAtmoShade.value.copy(_ac).lerp(MIST, 0.7 * look.day * (1 - 0.5 * low));
  if (islands) {
    const n = Math.min(islands.length, atmoQ >= 2 ? MAX_ISL : atmoQ === 1 ? 10 : 0);
    const big = [...islands].sort((a, b) => b.radius - a.radius).slice(0, n);
    big.forEach((I, i) => U.uAtmoIsl.value[i].set(I.x, I.y - I.depth * 0.25, I.z, I.radius * 0.95));
    U.uAtmoIslN.value = n;
  }
}
const ATMO_GLSL = `
uniform vec3 uAtmoSun, uAtmoSunCol, uAtmoGlow, uAtmoShade; uniform vec2 uAtmo; uniform float uAtmoDay;
uniform vec4 uAtmoIsl[ ${MAX_ISL} ]; uniform float uAtmoIslN, uAtmoQ;
// Ombre des îles sur un point : le rayon vers le soleil traverse-t-il une île ?
float atmoIsleShadow( vec3 P ) {
  float sh = 1.0;
  for ( int i = 0; i < ${MAX_ISL}; i ++ ) {
    if ( float( i ) >= uAtmoIslN ) break;
    vec4 I = uAtmoIsl[ i ];
    vec3 c = I.xyz - P; float t = dot( c, uAtmoSun );
    if ( t > 0.0 ) sh *= mix( 0.3, 1.0, smoothstep( I.w * 0.55, I.w * 1.3, length( c - uAtmoSun * t ) ) );
  }
  return sh;
}
`;
function nightTint(mat, from, to) {
  mat.uniforms.uDayTint = DAY_TINT;
  mat.fragmentShader = 'uniform vec3 uDayTint;\n' + mat.fragmentShader.replace(from, to);
}

export function createSkyIsles({ lite = false, sunDir, gallery = null, doc = null, lodCenter = true }) {
  const kit = getKit(lite);
  const root = new THREE.Group();
  root.name = 'îles flottantes';
  const items = new Map(); // id → { def, group, rock, mats, bob }
  const links = new Map(); // id → { def, group }
  let env = { ...ENV_DEFAULTS };
  const G = gallery;

  // ---- L'île de la galerie : contour et sol ----
  const outside = (x, z) => {
    let d = Infinity;
    for (const [x0, x1, z0, z1] of G.rects) {
      const dx = Math.max(x0 - x, 0, x - x1), dz = Math.max(z0 - z, 0, z - z1);
      d = Math.min(d, Math.hypot(dx, dz));
    }
    return d;
  };
  const GI = G ? { cx: 0, cz: G.northEdge - 26, ax: 41, az: 26, y: G.bedY } : null;
  const galleryR = (a) => {
    const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const r = Math.pow(Math.pow(c / GI.ax, 4) + Math.pow(s / GI.az, 4), -0.25);
    const north = Math.sin(a) > 0 ? smooth(0.55, 0.85, Math.sin(a)) : 0;
    const rough = (0.5 + 0.5 * N2(Math.cos(a) * 3.1, 7, Math.sin(a) * 3.1)) * 5 * (1 - north) + north * 0.3 * (0.5 + 0.5 * N1(a * 9, 1, 2));
    return r + rough;
  };
  const galleryCapH = (x, z) => {
    const d = outside(x, z);
    if (d <= 0) return 0;
    const hills = 0.6 + 3.2 * (0.5 + 0.5 * fbm(N1, x * 0.035, 3.3, z * 0.035, 4));
    return smooth(0.8, 16, d) * hills * (1 - 0.75 * smooth(G.northEdge - 18, G.northEdge - 2, z));
  };
  function groundAt(x, z) {
    if (!GI) return null;
    const r = Math.hypot(x - GI.cx, z - GI.cz);
    const rr = galleryR(Math.atan2(z - GI.cz, x - GI.cx));
    if (r > rr) return null;
    return GI.y + galleryCapH(x, z) * (1 - smooth(0.82, 1, r / rr));
  }

  // Rim radius of an ordinary island (local frame, before the group's turn).
  const rimFn = (P) => {
    const ph = (P.seed * 0.618) % 10;
    return (a) => {
      const c = Math.cos(a), s = Math.sin(a);
      const base = P.radius / Math.sqrt(c * c * P.ellipse + (s * s) / P.ellipse);
      const n = 0.5 + 0.5 * fbm(N2, Math.cos(a) * 1.6 + ph, P.seed, Math.sin(a) * 1.6, 3);
      return base * (1 - 0.18 * P.outline + 0.6 * P.outline * n * 0.6);
    };
  };

  // ---- Construction d'une île ----
  function buildIsland(def) {
    const P = { ...ISLE_DEFAULTS, ...def };
    const isGallery = P.kind === 'gallery';
    const group = new THREE.Group();
    group.name = P.name;
    const rnd = mulberry32(P.seed * 7919 + 13);
    const mat = kit.makeRockMat();
    applyRockUniforms(mat, P);
    let geo, Rof, Rm;
    const dist = lodCenter ? Math.hypot(P.x, P.z) : 60;
    const fine = Math.max(0.35, Math.min(1, 140 / Math.max(1, dist))) * (lite ? 0.8 : 1) * P.detail;
    if (isGallery) {
      Rm = 40; Rof = galleryR;
      geo = islandGeometry({
        cx: GI.cx, cz: GI.cz, y: GI.y, R: galleryR, Rmean: 32,
        cap: (x, z, s) => galleryCapH(x, z) * (1 - smooth(0.82, 1, s)),
        // Straight, quiet cliff right under the terrace; ragged further down.
        dispMul: (a, t) => { const n = Math.sin(a) > 0 ? smooth(0.5, 0.85, Math.sin(a)) : 0; return 1 - n * (1 - 0.12 - 0.88 * smooth(0.04, 0.35, t)); },
        tip: [7, -12], seg: Math.round((lite ? 220 : 320) * P.detail), rings: Math.round((lite ? 30 : 44) * P.detail), rows: Math.round((lite ? 70 : 96) * P.detail),
      }, P);
    } else {
      Rm = P.radius; Rof = rimFn(P);
      const seg = Math.round(Math.max(24, Math.min(260, Rm * 4.4 * fine + 16)));
      const ta = rnd() * Math.PI * 2;
      // Montagne volante (références) : au-dessus de l'épaulement, des
      // aiguilles et des crêtes déchiquetées — quelques pics (cônes effilés,
      // de hauteurs inégales) noyés dans un bruit en crêtes. P.peaks : hauteur
      // du plus haut pic, en rayons.
      const spires = [];
      if (P.peaks > 0.01) {
        const ns = 4 + Math.floor(rnd() * 5);
        for (let k = 0; k < ns; k++) {
          const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * Rm * 0.85;
          spires.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, h: k === 0 ? 1 : 0.25 + rnd() * 0.6, w: Rm * (0.14 + rnd() * 0.22) });
        }
      }
      const mountain = (px, pz, s) => {
        if (!spires.length) return 0;
        const f = 2.2 / Rm;
        let h = Math.pow(ridged(N2, px * f, P.seed * 0.37, pz * f, 4), 2.0) * 0.55;
        for (const S of spires) {
          const d = Math.hypot(px - S.x, pz - S.z) / S.w;
          h = Math.max(h, S.h * Math.exp(-Math.pow(d, 1.35)) * (0.85 + 0.3 * ridged(N3, px * f * 2.5, S.h * 9, pz * f * 2.5, 2)));
        }
        // Le bord lui-même est déchiqueté (pas d'épaulement plat) : la
        // montagne monte d'un seul tenant depuis ses flancs.
        const a = Math.atan2(pz, px);
        const rim = Math.pow(ridged(N1, Math.cos(a) * 2.2 + P.seed, Math.sin(a) * 2.2, s * 0.5, 3), 1.6) * 0.4;
        return Rm * P.peaks * (h * (1 - Math.pow(s, 10)) + rim * smooth(0.55, 1, s));
      };
      geo = islandGeometry({
        cx: 0, cz: 0, y: 0, R: Rof, Rmean: Rm,
        cap: (px, pz, s) => Rm * (P.dome + P.hills * fbm(N1, px * 0.04 + P.seed, 1, pz * 0.04, 3)) * (1 - s * s) + Rm * 0.3 * P.hills * fbm(N3, px * 0.2, P.seed, pz * 0.2, 2) * (1 - s) + mountain(px, pz, s),
        tip: [Math.cos(ta) * Rm * 0.6 * P.tipShift, Math.sin(ta) * Rm * 0.6 * P.tipShift],
        seg, rings: Math.max(4, Math.round(seg / (P.peaks > 0.01 ? 4 : 9))), rows: Math.round(Math.max(12, Math.min(140, P.depth * 0.8 * fine))),
      }, P);
      group.position.set(P.x, P.y, P.z);
      group.rotation.y = P.rotY;
    }
    const rock = new THREE.Mesh(geo, mat);
    rock.receiveShadow = isGallery;
    rock.userData.ed = { kind: 'island', id: P.id };
    group.add(rock);
    const farK = isGallery || !lodCenter ? 1 : 1 + Math.max(0, dist - 120) / 220;
    const far = !isGallery && lodCenter && dist > FAR_VEG;
    buildVegetation(group, rock, P, { isGallery, Rof, Rm, farK, rnd, far });
    if (P.scans > 0) addScanRocks(group, rock, P, { isGallery, Rof, Rm, farK, far });
    if (P.fall) addFall(group, rock, P);
    if (P.mist > 0) addMist(group, P, Rm, rnd);
    return { group, rock, mat, P, Rof, Rm };
  }
  function applyRockUniforms(mat, P) {
    const U = mat.userData.U;
    U.uStrata.value.set(P.strataScale, P.strataTilt, P.relief);
    U.uTint.value.set(P.rockTint).multiplyScalar(P.rockBright);
    U.uGrey.value.set(P.greyFrom, P.greyAmount);
    U.uMossK.value.set(P.moss, P.mossRuns);
  }

  // ---- Végétation d'une île ----
  const M = new THREE.Matrix4(), Qn = new THREE.Quaternion(), S = new THREE.Vector3(), Pv = new THREE.Vector3(), E = new THREE.Euler();
  const hue = new THREE.Color();
  function buildVegetation(group, rock, P, { isGallery, Rof, Rm, farK, rnd, far }) {
    const g = rock.geometry, ud = g.userData;
    const pos = g.attributes.position, nor = g.attributes.normal;
    const bushes = [], near = [], trees = [], strands = [];
    const leafTint = (b = 1) => hue.setHSL(P.leafHue + (rnd() - 0.5) * 0.1 * P.leafVar, Math.min(1, P.leafSat + (rnd() - 0.4) * 0.2 * P.leafVar), P.leafLight + (rnd() - 0.4) * 0.14 * P.leafVar).multiplyScalar(b * 1.25).clone();
    const push = (list, x, y, z, h, w, tint, tilt = 0.12) => {
      E.set((rnd() - 0.5) * tilt, rnd() * 6.28, (rnd() - 0.5) * tilt);
      M.compose(Pv.set(x, y, z), Qn.setFromEuler(E), S.set(w, h, w));
      list.push([M.clone(), tint]);
    };
    const scale = isGallery ? 1 : Math.max(0.5, Math.min(1.5, Rm / 40 * 1.4));
    const tmpN = new THREE.Vector3();
    // Jungle over the top, on a jittered grid, with a few emergent trees.
    if (P.jungle > 0.01) {
      const sp = (isGallery ? 3.2 : Math.max(2.4, Rm * 0.15) * farK) * (lite ? 1.1 : 1) / Math.sqrt(P.jungle);
      for (let gx = -Rm * 1.4; gx <= Rm * 1.4; gx += sp) {
        for (let gz = -Rm * 1.4; gz <= Rm * 1.4; gz += sp) {
          const x = ud.cx + gx + (rnd() - 0.5) * sp, z = ud.cz + gz + (rnd() - 0.5) * sp;
          const a = Math.atan2(z - ud.cz, x - ud.cx);
          const s = Math.hypot(x - ud.cx, z - ud.cz) / Rof(a);
          if (s > 0.97) continue;
          if (isGallery) {
            const d = outside(x, z);
            if (d < 1.6) continue;
            const y = groundAt(x, z);
            if (y == null) continue;
            const tall = d > 4 && rnd() < P.trees * 3;
            const h = tall ? (5 + rnd() * 6) * P.treeSize : (1.2 + rnd() * 2.2) * Math.min(1, 0.45 + d * 0.12) * P.bushSize;
            if (tall) push(trees, x, y - 0.1, z, h, h * (0.9 + rnd() * 0.5), leafTint());
            else push(near, x, y - 0.2, z, h, h * (1.3 + rnd() * 0.7), leafTint());
            continue;
          }
          const ring = Math.max(1, Math.min(ud.rings, Math.round(s * ud.rings)));
          const vi = 1 + (ring - 1) * ud.seg + ((Math.round((a / (Math.PI * 2)) * ud.seg) % ud.seg) + ud.seg) % ud.seg;
          const y = pos.getY(vi);
          // Sur une montagne, pas de buissons sur les pentes raides.
          if (P.peaks > 0.01 && rock.geometry.attributes.normal.getY(vi) < 0.55 && rnd() < 0.85) continue;
          if (rnd() < P.trees) {
            const h = (6 + rnd() * 8) * Math.min(1.3, scale) * Math.sqrt(farK) * P.treeSize;
            push(trees, x, y - 0.3, z, h, h * (0.9 + rnd() * 0.6), leafTint());
          }
          const h = sp * (0.9 + rnd() * 0.8) * P.bushSize * Math.sqrt(P.jungle) * P.bushTall;
          push(bushes, x, y - h * 0.15, z, h, sp * (1.2 + rnd() * 0.6) * P.bushSize * Math.sqrt(P.jungle), leafTint());
        }
      }
      // Overhang: bushes on the rim, pushed out and down so the jungle spills.
      if (P.overhang > 0.01) {
        const step = Math.max(1, Math.round(ud.seg / (Rm * 2 * Math.PI / (sp * 1.1) * Math.min(2, P.overhang))));
        const rimStart = 1 + (ud.rings - 1) * ud.seg;
        for (let i = 0; i < ud.seg; i += step) {
          const v = rimStart + i;
          const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
          if (isGallery && (outside(x, z) < 2 || (z > G.northEdge - 4 && Math.abs(x) < G.terraceHalfW + 3))) continue;
          tmpN.set(x - ud.cx, 0, z - ud.cz).normalize();
          const h = sp * (0.9 + rnd() * 0.7) * P.bushSize * P.bushTall;
          const out = 0.25 * P.overhang;
          push(isGallery ? near : bushes, x + tmpN.x * h * out, y - h * 0.35 * Math.min(1.5, P.overhang), z + tmpN.z * h * out, h, sp * (1.3 + rnd() * 0.6) * P.bushSize, leafTint(0.95), 0.5);
        }
      }
    }
    // Cliffs: clumps on ledges; rim and belly: moss beards and roots.
    const n0 = 1 + ud.rings * ud.seg;
    const sideCount = pos.count - n0;
    // (×1,5 depuis les cartes de feuilles : une touffe couvre moins qu'une motte)
    const clumps = Math.round(sideCount * (isGallery ? 0.02 : 0.018 / farK) * (lite ? 0.7 : 1) * P.cliffClumps);
    for (let n = 0; n < clumps; n++) {
      const v = n0 + Math.floor(rnd() * sideCount);
      const t = ud.tArr[v];
      // Montagnes : la végétation s'accroche aussi aux parois presque
      // verticales, plus bas, en grappes qui suivent les fissures.
      const mtn = P.peaks > 0.01;
      if (t > (mtn ? 0.8 : 0.55) || nor.getY(v) < (mtn ? -0.25 : 0.05)) continue;
      tmpN.set(nor.getX(v), 0, nor.getZ(v)).normalize();
      const k = mtn ? 1 + Math.floor(rnd() * 3) : 1;
      for (let c = 0; c < k; c++) {
        const h = (1.4 + rnd() * 2.9) * Math.max(scale, mtn ? 0.8 : 0) * P.bushSize * (mtn ? P.bushTall * 0.8 : 1);
        push(bushes, pos.getX(v) + tmpN.x * 0.5, pos.getY(v) - h * 0.3 - c * h * 0.8, pos.getZ(v) + tmpN.z * 0.5, h, h * 1.45, leafTint(0.85), 0.4);
      }
    }
    const mossC = new THREE.Color('#5d7a33'), rootC = new THREE.Color('#5a4c38');
    const tries = Math.round(sideCount * (isGallery ? 0.03 : 0.025 / farK) * (lite ? 0.75 : 1) * Math.max(P.beards, P.roots));
    for (let n = 0; n < tries; n++) {
      const v = n0 + Math.floor(rnd() * sideCount);
      const t = ud.tArr[v];
      const ny = nor.getY(v);
      const rim = t < 0.06;
      if (!rim && ny > -0.15) continue;
      const isBeard = rim || t < 0.35;
      if (rnd() * Math.max(P.beards, P.roots) > (isBeard ? P.beards : P.roots)) continue;
      if (isGallery && pos.getZ(v) > G.northEdge - 3 && Math.abs(pos.getX(v)) < G.terraceHalfW + 2 && pos.getY(v) > GI.y - 6) continue; // terrace view stays clear
      const L = (rim ? 2 + rnd() * 9 : 2 + Math.pow(rnd(), 1.5) * 18) * Math.max(0.6, scale) * (isBeard ? P.beardLength : P.rootLength);
      const w = (0.8 + rnd() * 1.4) * (isGallery ? 1 : 1.5);
      M.compose(Pv.set(pos.getX(v), pos.getY(v) + 0.3, pos.getZ(v)), Qn.identity(), S.set(w, L, w));
      strands.push([M.clone(), (isBeard ? mossC : rootC).clone().multiplyScalar(0.8 + rnd() * 0.5)]);
    }
    // (proche : vraies feuilles en deux variantes alternées ; lointain : mottes)
    plants(group, kit.nearBush, kit.nearBush2, near, true);
    if (far) plants(group, kit.bushFar, kit.bushFar2, bushes, false); else plants(group, kit.bush, kit.bush2, bushes, false);
    if (far) plants(group, kit.treeFar, kit.treeFar2, trees, false); else plants(group, kit.tree, kit.tree2, trees, false);
    instGroup(group, kit.strandGeo, kit.strandMat, strands, false);
  }
  // ---- Roches scannées sur le dessus ----
  // Posées sur le dessus de l'île (au sol de la galerie, loin des murs), un
  // peu enfoncées, plus nombreuses vers le bord si scanRim est haut. Les îles
  // lointaines et le mode LÉGER n'ont que les pierres légères.
  function addScanRocks(group, rock, P, { isGallery, Rof, Rm, farK, far }) {
    const ud = rock.geometry.userData, pos = rock.geometry.attributes.position;
    const rnd = mulberry32(P.scanSeed * 104729 + P.seed * 31 + 7);
    const few = lite || farK > 1.6;
    const kinds = few ? LIGHT_ROCKS : SCAN_ROCKS.length;
    const count = Math.round(P.scans * (farK > 2.2 ? 0.5 : 1));
    const list = [];
    for (let n = 0, tries = 0; n < count && tries < count * 20; tries++) {
      const a = rnd() * Math.PI * 2;
      // Rayon relatif : uniforme sur la surface, tiré vers le bord par scanRim.
      const s = Math.min(0.9, Math.pow(rnd(), 0.5 * (1 - 0.8 * P.scanRim)));
      const x = ud.cx + Math.cos(a) * s * Rof(a), z = ud.cz + Math.sin(a) * s * Rof(a);
      let y;
      if (isGallery) {
        if (outside(x, z) < 6 || (z > G.northEdge - 6 && Math.abs(x) < G.terraceHalfW + 4)) continue;
        y = groundAt(x, z);
        if (y == null) continue;
      } else {
        const ring = Math.max(1, Math.min(ud.rings, Math.round(s * ud.rings)));
        const vi = 1 + (ring - 1) * ud.seg + ((Math.round((a / (Math.PI * 2)) * ud.seg) % ud.seg) + ud.seg) % ud.seg;
        y = pos.getY(vi);
      }
      const big = !few && rnd() < P.scanBig;
      const k = big ? 2 + Math.floor(rnd() * (kinds - 2)) : Math.floor(rnd() * Math.min(kinds, 2));
      const base = isGallery ? 1.4 : Math.max(1.2, Math.min(4, Rm * 0.09));
      const size = base * (big ? 1.6 + rnd() * 1.8 : 0.5 + rnd() * 0.9) * P.scanSize;
      E.set((rnd() - 0.5) * 0.35, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.35);
      M.compose(Pv.set(x, y - size * P.scanSink * 0.6, z), Qn.setFromEuler(E), S.setScalar(size));
      list.push({ rock: k, matrix: M.clone() });
      n++;
    }
    placeScanRocks(group, list, { shadow: isGallery, far });
  }
  // Deux variantes alternées d'une plante à l'autre, en cartes de feuilles.
  function plants(parent, geoA, geoB, list, shadow) {
    instGroup(parent, geoA, kit.cardMat, list.filter((_, i) => i % 2 === 0), shadow);
    instGroup(parent, geoB, kit.cardMat, list.filter((_, i) => i % 2 === 1), shadow);
  }
  function instGroup(parent, geo, mat, list, shadow) {
    if (!list.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach(([m, tint], i) => { im.setMatrixAt(i, m); im.setColorAt(i, tint); });
    im.castShadow = shadow;
    im.receiveShadow = shadow;
    im.computeBoundingSphere();
    parent.add(im);
    return im;
  }
  function addFall(group, rock, P) {
    const ud = rock.geometry.userData, pos = rock.geometry.attributes.position;
    const angle = ((P.fallAngle * Math.PI / 180) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    const i = Math.round((angle / (Math.PI * 2)) * ud.seg) % ud.seg;
    const v = 1 + (ud.rings - 1) * ud.seg + i;
    const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
    const len = P.fallLength, wid = P.fallWidth;
    const g = new THREE.PlaneGeometry(wid, len, 1, 24);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const f = (len / 2 - p.getY(k)) / len;
      p.setXYZ(k, p.getX(k) * (1 + f * 3.2), -f * len, 1.5 + Math.sqrt(f) * len * 0.07); // (la fumée s'élargit en tombant)
    }
    g.computeBoundingSphere();
    const uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setY(k, 1 - uv.getY(k));
    g.setAttribute('aFallM', new THREE.BufferAttribute(new Float32Array(uv.count * 2).map((_, i) => (i % 2 ? len : wid)), 2));
    const mesh = new THREE.Mesh(g, kit.fallMat);
    mesh.position.set(x, y + 0.4, z);
    mesh.rotation.y = Math.atan2(Math.cos(angle), Math.sin(angle));
    mesh.renderOrder = 3;
    // (toujours dessinée en direct, même quand l'île passe dans le panorama
    // lointain : sinon elle ne s'anime qu'à ~3 images par seconde)
    mesh.userData.farLive = true;
    group.add(mesh);
    // Du volume : des bouffées tournées vers le regard le long de la chute,
    // de plus en plus larges, et un nuage là où la fumée se défait.
    const out = new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle));
    for (const [f, k] of [[0.08, 0.9], [0.3, 1.5], [0.55, 2.3], [0.8, 3.4]]) {
      const sm = new THREE.SpriteMaterial({ map: kit.mistTex, color: SMOKE_PUFF.clone().multiply(DAY_TINT.value), transparent: true, opacity: 0.5 - f * 0.25, depthWrite: false, fog: true });
      SMOKE_PUFFS.push(sm);
      const sp = new THREE.Sprite(sm);
      const ww = wid * (1 + f * 3.2) * k * 0.6;
      sp.position.set(x, y + 0.4 - f * len, z).addScaledVector(out, 1.5 + Math.sqrt(f) * len * 0.07);
      sp.scale.set(ww, ww * 0.75, 1);
      sp.renderOrder = 3;
      sp.userData.mist = { base: sp.position.clone(), ph: f * 9, sp: 0.04 };
      sp.userData.farLive = true;
      group.add(sp);
    }
  }
  function addMist(group, P, Rm, rnd) {
    const n = Math.round(2 + P.mist * 3);
    for (let k = 0; k < n; k++) {
      const a = rnd() * Math.PI * 2;
      const w = Rm * (2 + rnd() * 2.5);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: kit.mistTex, color: '#f1f3f4', transparent: true, opacity: Math.min(0.8, (0.18 + rnd() * 0.22) * P.mist), depthWrite: false, fog: true }));
      sp.position.set(Math.cos(a) * Rm * 0.9, -P.depth * (0.05 + rnd() * 0.6), Math.sin(a) * Rm * 0.9);
      sp.scale.set(w, w * 0.3, 1);
      sp.renderOrder = 2;
      sp.userData.mist = { base: sp.position.clone(), ph: rnd() * 6.28, sp: 0.03 + rnd() * 0.05 };
      group.add(sp);
    }
  }
  function disposeGroup(g) {
    g.traverse((o) => {
      if (o.isSprite) o.material.dispose();
      if (o.isMesh && !o.isInstancedMesh && o.geometry && !sharedGeo.has(o.geometry)) o.geometry.dispose();
      if (o.isInstancedMesh) o.dispose();
    });
    const rockMesh = g.children.find((c) => c.userData.ed);
    if (rockMesh) rockMesh.material.dispose();
  }
  const sharedGeo = new Set([kit.bush, kit.bush2, kit.nearBush, kit.nearBush2, kit.tree, kit.tree2, kit.bushFar, kit.bushFar2, kit.treeFar, kit.treeFar2, kit.strandGeo]);

  // ---- Lianes entre deux îles ----
  // Anchors are picked on the facing sides near the top of each island; each
  // cable is a tube along a sagging curve, dressed with moss and strands.
  const _wp = new THREE.Vector3();
  function anchorPoints(it, toward, n, L, rnd) {
    const g = it.rock.geometry, ud = g.userData, pos = g.attributes.position;
    it.group.updateMatrixWorld(true);
    const n0 = 1 + ud.rings * ud.seg;
    const r0 = Math.round(ud.rows * L.anchorDepth * 0.6), r1 = Math.max(r0 + 1, Math.round(ud.rows * (L.anchorDepth * 0.6 + 0.25)));
    const cand = [];
    const thr = 1 - 0.14 * (0.3 + L.spread);
    const cx = it.group.matrixWorld.elements[12], cz = it.group.matrixWorld.elements[14];
    for (let j = r0; j < r1; j++) for (let i = 0; i < ud.seg; i++) {
      const v = n0 + j * ud.seg + i;
      _wp.set(pos.getX(v), pos.getY(v), pos.getZ(v)).applyMatrix4(it.rock.matrixWorld);
      _wp.y -= it.bobY || 0;
      const dx = _wp.x - cx, dz = _wp.z - cz, l = Math.hypot(dx, dz) || 1;
      if ((dx * toward.x + dz * toward.z) / l > thr) cand.push(_wp.clone());
    }
    const out = [];
    for (let k = 0; k < n && cand.length; k++) out.push(cand[Math.floor(rnd() * cand.length)]);
    return out;
  }
  function buildLink(def) {
    const L = { ...LINK_DEFAULTS, ...def };
    const A = items.get(L.a), B = items.get(L.b);
    const group = new THREE.Group();
    group.name = 'Liane';
    if (!A || !B || A === B) return { group, L };
    const rnd = mulberry32(L.seed * 977 + 5);
    root.updateMatrixWorld(true);
    const ca = new THREE.Vector3().setFromMatrixPosition(A.group.matrixWorld);
    const cb = new THREE.Vector3().setFromMatrixPosition(B.group.matrixWorld);
    if (A.P.kind === 'gallery') ca.set(GI.cx, GI.y, GI.cz);
    if (B.P.kind === 'gallery') cb.set(GI.cx, GI.y, GI.cz);
    const dir = new THREE.Vector3(cb.x - ca.x, 0, cb.z - ca.z).normalize();
    const pa = anchorPoints(A, dir, L.count, L, rnd), pb = anchorPoints(B, dir.clone().negate(), L.count, L, rnd);
    const tubes = [], bush = [], strands = [];
    for (let k = 0; k < Math.min(pa.length, pb.length); k++) {
      const a = pa[k], b = pb[k];
      if (G && A.P.kind === 'gallery' && a.z > G.northEdge - 4 && Math.abs(a.x) < G.terraceHalfW + 3) continue;
      const span = a.distanceTo(b);
      const sag = span * L.sag * (0.6 + rnd() * 0.8);
      const pts = [];
      for (let s = 0; s <= 20; s++) {
        const u = s / 20;
        const p = a.clone().lerp(b, u);
        p.y -= sag * 4 * u * (1 - u) * (1 + 0.15 * Math.sin(u * 9 + k));
        pts.push(p);
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const r = L.thickness * (0.7 + rnd() * 0.6);
      // Une vraie liane : deux brins torsadés l'un autour de l'autre.
      const turns = 2 + span / 14, ph0 = rnd() * 6.28, side = new THREE.Vector3(), up = new THREE.Vector3(), tg = new THREE.Vector3();
      for (const off of [0, Math.PI]) {
        const tw = [];
        for (let s2 = 0; s2 <= 60; s2++) {
          const u = s2 / 60, c = curve.getPoint(u);
          curve.getTangent(u, tg); side.set(-tg.z, 0, tg.x).normalize(); up.crossVectors(side, tg).normalize();
          const ang = ph0 + off + u * turns * 6.28, rr = r * 1.1;
          tw.push(c.clone().addScaledVector(side, Math.cos(ang) * rr).addScaledVector(up, Math.sin(ang) * rr));
        }
        tubes.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(tw), 80, r * 0.62, 5, false));
      }
      const tufts = Math.round(span / (lite ? 4 : 2.2));
      for (let q = 0; q < tufts; q++) {
        const u = 0.04 + rnd() * 0.92, p = curve.getPoint(u);
        if (rnd() < 0.55 * L.moss) {
          E.set(rnd(), rnd() * 6.28, rnd());
          M.compose(Pv.set(p.x, p.y - r, p.z), Qn.setFromEuler(E), S.setScalar(0.5 + rnd() * 0.8 * Math.max(0.5, L.moss)));
          bush.push([M.clone(), hue.setHSL(0.25 + (rnd() - 0.5) * 0.08, 0.32, 0.4).multiplyScalar(1.15).clone()]);
        }
        if (rnd() < L.strands) {
          const len = 0.5 + Math.pow(rnd(), 1.6) * 5;
          M.compose(Pv.set(p.x, p.y, p.z), Qn.identity(), S.set(0.7, len, 0.7));
          strands.push([M.clone(), new THREE.Color('#5d7a33').multiplyScalar(0.8 + rnd() * 0.4)]);
        }
      }
    }
    if (tubes.length) {
      const cm = new THREE.Mesh(mergeGeometries(tubes), kit.makeCableMat(L.color));
      cm.userData.ed = { kind: 'link', id: L.id };
      group.add(cm);
    }
    // Liane loin de la galerie (milieu de la portée) : touffes légères.
    const farLink = lodCenter && Math.hypot((ca.x + cb.x) / 2, (ca.z + cb.z) / 2) > FAR_VEG;
    if (farLink) plants(group, kit.bushFar, kit.bushFar2, bush, false); else plants(group, kit.bush, kit.bush2, bush, false);
    instGroup(group, kit.strandGeo, kit.strandMat, strands, false);
    return { group, L };
  }

  // ---- Fragments ----
  let fragMesh = null;
  function buildFragments() {
    if (fragMesh) { root.remove(fragMesh); fragMesh.geometry.dispose(); fragMesh.material.dispose(); fragMesh = null; }
    if (env.fragCount < 1) return;
    const rnd = mulberry32(env.fragSeed);
    const geos = [];
    const isl = [...items.values()].map((it) => ({ x: it.P.x, y: it.P.y, z: it.P.z, R: it.Rm, H: it.P.depth }));
    for (let n = 0, tries = 0; n < env.fragCount && tries < env.fragCount * 60; tries++) {
      const a = rnd() * Math.PI * 2, d = 60 + Math.pow(rnd(), 0.8) * env.fragSpread;
      const x = Math.cos(a) * d, z = Math.sin(a) * d * (rnd() < 0.6 ? 1 : -1) + 30, y = -env.fragHeight / 2 + rnd() * env.fragHeight;
      const Rm = (1 + Math.pow(rnd(), 2) * 3.5) * env.fragSize;
      if (isl.some((I) => Math.hypot(x - I.x, z - I.z) < I.R * 1.2 + Rm + 6 && y < I.y + 12 && y > I.y - I.H * 1.15 - 8)) continue;
      const ph = rnd() * 9;
      const P = { ...ISLE_DEFAULTS, depth: Rm * (1.4 + rnd() * 2), seed: 100 + n };
      geos.push(islandGeometry({
        cx: x, cz: z, y, Rmean: Rm,
        R: (aa) => Rm * (0.75 + 0.4 * (0.5 + 0.5 * N2(Math.cos(aa) * 1.4 + ph, P.seed, Math.sin(aa) * 1.4))),
        cap: (px, pz, s) => Rm * 0.22 * (1 - s * s),
        tip: [(rnd() - 0.5) * Rm, (rnd() - 0.5) * Rm], seg: 18, rings: 3, rows: 9,
      }, P));
      n++;
    }
    if (!geos.length) return;
    const mat = kit.makeRockMat();
    applyRockUniforms(mat, ISLE_DEFAULTS);
    fragMesh = new THREE.Mesh(mergeGeometries(geos), mat);
    fragMesh.userData.ed = { kind: 'env', id: 'env' };
    root.add(fragMesh);
  }

  // ---- Ciel nuageux et mer de nuages ----
  const cloudDomeMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.BackSide,
    uniforms: { uTime: kit.time, uNoise: { value: kit.detailTex }, uCover: { value: 0.5 }, ...ATMO },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      }`,
    fragmentShader: ATMO_GLSL + `
      uniform float uTime, uCover;
      uniform sampler2D uNoise;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize( vDir );
        if ( d.y < 0.0 ) discard;
        vec2 uv = d.xz / ( d.y + 0.12 );
        float n = texture2D( uNoise, uv * 0.11 + vec2( uTime * 0.0015, 0.0 ) ).r * 0.6
                + texture2D( uNoise, uv * 0.31 - vec2( 0.0, uTime * 0.002 ) ).r * 0.3
                + texture2D( uNoise, uv * 0.9 + uTime * 0.003 ).r * 0.1;
        float th = mix( 0.78, 0.3, uCover );
        float cover = smoothstep( th, th + 0.26, n );
        // Épaisseur : le cœur du nuage est sombre, ses bords prennent la lumière.
        float core = smoothstep( th + 0.1, th + 0.42, n );
        float toward = pow( max( 0.0, dot( d, uAtmoSun ) ), 3.0 );
        float low = 1.0 - smoothstep( 0.06, 0.5, uAtmoSun.y );
        vec3 dayCol = vec3( 0.97, 0.97, 0.98 ) * ( 0.82 + 0.25 * smoothstep( 0.5, 0.85, n ) ) * mix( 1.0, 0.8, core * 0.5 );
        // Au couchant : cœurs lavande sombre, bords et dessous embrasés, plus
        // encore du côté du soleil.
        vec3 dusk = mix( uAtmoGlow * 1.25 + uAtmoSunCol * 0.35 * toward, uAtmoShade * 0.7, core * ( 1.0 - 0.5 * toward ) );
        vec3 col = mix( dayCol * mix( vec3( 1.0 ), uAtmoShade * 1.15, 0.25 ), dusk, low );
        col += uAtmoGlow * toward * ( 1.0 - core ) * 0.6;
        gl_FragColor = vec4( col, cover * smoothstep( 0.02, 0.22, d.y ) * 0.92 );
      }`,
  });
  const cloudDome = new THREE.Mesh(new THREE.SphereGeometry(395, 40, 16), cloudDomeMat);
  cloudDome.renderOrder = -8;
  cloudDome.frustumCulled = false;
  root.add(cloudDome);
  const cloudMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uNoise: { value: null } }]),
    vertexShader: `
      #include <fog_pars_vertex>
      varying vec3 vWP;
      void main() {
        vec4 wp = modelMatrix * vec4( position, 1.0 );
        vWP = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <common>
      #include <fog_pars_fragment>
      ` + ATMO_GLSL + `
      uniform float uTime;
      uniform sampler2D uNoise;
      varying vec3 vWP;
      float dens( vec2 p ) {
        float a = texture2D( uNoise, p * 0.0016 + vec2( uTime * 0.0012, 0.0 ) ).r;
        float b = texture2D( uNoise, p * 0.0047 - vec2( 0.0, uTime * 0.002 ) ).r;
        float c = texture2D( uNoise, p * 0.013 + vec2( uTime * 0.003 ) ).r;
        return a * 0.55 + b * 0.3 + c * 0.15;
      }
      void main() {
        vec2 p = vWP.xz;
        float d = dens( p );
        float cover = smoothstep( 0.26, 0.56, d ); // mer de nuages dense
        if ( cover < 0.004 ) discard;
        float thick = smoothstep( 0.38, 0.85, d );
        // Relief de la mer de nuages : des dômes là où elle est épaisse,
        // éclairés par le soleil rasant (l'ombre de chaque dôme sur l'autre).
        vec3 N = vec3( 0.0, 1.0, 0.0 );
        if ( uAtmoQ > 0.5 ) {
          float e = 7.0;
          N = normalize( vec3( -( dens( p + vec2( e, 0.0 ) ) - d ) * 70.0, 1.0, -( dens( p + vec2( 0.0, e ) ) - d ) * 70.0 ) );
        } else {
          N = normalize( vec3( -dFdx( d ) / max( abs( dFdx( p.x ) ) + abs( dFdx( p.y ) ), 1e-3 ) * 70.0, 1.0, -dFdy( d ) / max( abs( dFdy( p.x ) ) + abs( dFdy( p.y ) ), 1e-3 ) * 70.0 ) );
        }
        float lam = clamp( dot( N, uAtmoSun ) * 0.85 + 0.15, 0.0, 1.0 );
        vec3 P = vWP + vec3( 0.0, d * 45.0, 0.0 );
        float sh = uAtmoQ > 0.5 ? atmoIsleShadow( P ) : 1.0;
        vec3 V = normalize( vWP - cameraPosition );
        float fwd = pow( max( dot( V, uAtmoSun ), 0.0 ), 5.0 );
        vec3 col = uAtmoShade * ( 0.72 + 0.4 * thick );
        col = mix( col, uAtmoSunCol * 1.05 + uAtmoGlow * 0.25, lam * sh * ( 0.4 + 0.6 * thick ) );
        // Bords fins, à contre-jour : la lumière les traverse.
        col += uAtmoGlow * fwd * ( 1.0 - thick ) * 1.1 * sh;
        col = mix( col, uAtmoGlow, fwd * 0.2 );
        gl_FragColor = vec4( uDayTint * col, cover * 0.95 );
        #include <fog_fragment>
      }`,
  });
  Object.assign(cloudMat.uniforms, ATMO);
  cloudMat.uniforms.uDayTint = DAY_TINT;
  cloudMat.uniforms.uTime = kit.time;
  cloudMat.uniforms.uNoise.value = kit.detailTex;
  const seaGeo = new THREE.PlaneGeometry(1100, 1100, 1, 1).rotateX(-Math.PI / 2);
  nightTint(cloudDomeMat, 'gl_FragColor = vec4( col, cover', 'gl_FragColor = vec4( col * uDayTint, cover');
  cloudMat.fragmentShader = 'uniform vec3 uDayTint;\n' + cloudMat.fragmentShader;
  const cloudSea = new THREE.Mesh(seaGeo, cloudMat);
  cloudSea.renderOrder = -5;
  cloudSea.frustumCulled = false;
  const cloudSea2 = new THREE.Mesh(seaGeo, cloudMat);
  cloudSea2.scale.setScalar(0.8);
  cloudSea2.rotation.y = 1.3;
  cloudSea2.renderOrder = -4;
  cloudSea2.frustumCulled = false;
  root.add(cloudSea, cloudSea2);
  function applyEnv() {
    cloudDomeMat.uniforms.uCover.value = env.cloudCover;
    cloudSea.visible = cloudSea2.visible = !!env.cloudSea;
    cloudSea.position.y = env.cloudSeaY;
    cloudSea2.position.y = env.cloudSeaY + 35;
    ambBase = { sky: new THREE.Color(env.ambSky), ground: new THREE.Color(env.ambGround) };
    setIslesDaylight(dayK);
  }

  // ---- Flottement : les îles reliées flottent ensemble ----
  let bobGroups = [];
  function computeBob() {
    const parent = new Map();
    const find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
    for (const id of items.keys()) parent.set(id, id);
    for (const { L } of links.values()) if (items.has(L.a) && items.has(L.b)) parent.set(find(L.a), find(L.b));
    const groups = new Map();
    for (const id of items.keys()) {
      const r = find(id);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(id);
    }
    bobGroups = [...groups.values()].map((ids) => {
      // The group bobs like its biggest island; never the gallery's.
      const its = ids.map((i) => items.get(i));
      const lead = its.reduce((a, b) => (b.Rm > a.Rm ? b : a));
      const still = its.some((it) => it.P.kind === 'gallery');
      return { ids, linkIds: [...links.values()].filter(({ L }) => ids.includes(L.a)).map(({ L }) => L.id), amp: still ? 0 : lead.P.bob, speed: lead.P.bobSpeed, ph: (lead.P.seed * 1.37) % 6.28 };
    });
  }

  // ---- API ----
  function setIsland(id, def) {
    const old = items.get(id);
    if (old) { root.remove(old.group); disposeGroup(old.group); items.delete(id); }
    if (def) {
      const it = buildIsland({ ...def, id });
      it.def = { ...def, id };
      items.set(id, it);
      root.add(it.group);
    }
    // Lianas touching this island follow it.
    for (const [lid, l] of [...links]) if (l.L.a === id || l.L.b === id) setLink(lid, l.def, true);
    computeBob();
  }
  // After a gizmo move: read the group's transform back into the def.
  function syncTransform(id) {
    const it = items.get(id);
    if (!it || it.P.kind === 'gallery') return;
    const p = it.group.position;
    Object.assign(it.def, { x: +p.x.toFixed(2), y: +(p.y - (it.bobY || 0)).toFixed(2), z: +p.z.toFixed(2), rotY: +it.group.rotation.y.toFixed(4) });
    Object.assign(it.P, it.def);
    for (const [lid, l] of [...links]) if (l.L.a === id || l.L.b === id) setLink(lid, l.def, true);
  }
  function setLink(id, def, quiet = false) {
    const old = links.get(id);
    if (old) { root.remove(old.group); disposeGroup(old.group); links.delete(id); }
    if (def) {
      const l = buildLink({ ...def, id });
      l.def = { ...def, id };
      links.set(id, l);
      root.add(l.group);
    }
    if (!quiet) computeBob();
  }
  function setEnv(patch, rebuildFrags = true) {
    env = { ...env, ...patch };
    applyEnv();
    if (rebuildFrags) buildFragments();
  }
  function load(d) {
    for (const id of [...links.keys()]) setLink(id, null, true);
    for (const id of [...items.keys()]) { const it = items.get(id); root.remove(it.group); disposeGroup(it.group); items.delete(id); }
    env = { ...ENV_DEFAULTS, ...(d.env || {}) };
    for (const def of d.islands || []) {
      const it = buildIsland(def);
      it.def = { ...def };
      items.set(def.id, it);
      root.add(it.group);
    }
    for (const def of d.links || []) {
      const l = buildLink(def);
      l.def = { ...def };
      links.set(def.id, l);
      root.add(l.group);
    }
    computeBob();
    applyEnv();
    buildFragments();
  }
  function getDoc() {
    return {
      islands: [...items.values()].map((it) => compactDef(it.def, ISLE_DEFAULTS)),
      links: [...links.values()].map((l) => compactDef(l.def, LINK_DEFAULTS)),
      env: compactDef(env, ENV_DEFAULTS, []),
    };
  }
  function update(t, camera) {
    kit.time.value = t;
    cloudDome.position.copy(camera.position);
    cloudSea.position.x = cloudSea2.position.x = camera.position.x;
    cloudSea.position.z = cloudSea2.position.z = camera.position.z;
    for (const bg of bobGroups) {
      const w = t * bg.speed * 2 * Math.PI * 0.25 + bg.ph;
      const dy = bg.amp ? Math.sin(w) * bg.amp : 0;
      // Et un très léger balancement de côté (lent, en ellipse).
      const dx = bg.amp ? Math.sin(w * 0.63 + 1.7) * bg.amp * 0.45 : 0, dz = bg.amp ? Math.cos(w * 0.51 + 0.4) * bg.amp * 0.35 : 0;
      for (const id of bg.ids) {
        const it = items.get(id);
        if (!it || it.P.kind === 'gallery' || it.dragging) continue;
        it.bobY = dy;
        it.group.position.set(it.P.x + dx, it.P.y + dy, it.P.z + dz);
      }
      for (const lid of bg.linkIds) { const l = links.get(lid); if (l) l.group.position.set(dx, dy, dz); }
    }
    for (const it of items.values()) for (const c of it.group.children) {
      const m = c.userData.mist;
      if (!m) continue;
      c.position.x = m.base.x + Math.sin(t * m.sp + m.ph) * 6;
      c.position.z = m.base.z + Math.cos(t * m.sp * 0.8 + m.ph) * 4;
    }
  }
  // Même chose que load, une île à la fois, en rendant la main entre deux
  // (pause : fonction async) — le démarrage de la page reste fluide.
  async function loadAsync(d, pause) {
    for (const id of [...links.keys()]) setLink(id, null, true);
    for (const id of [...items.keys()]) { const it = items.get(id); root.remove(it.group); disposeGroup(it.group); items.delete(id); }
    env = { ...ENV_DEFAULTS, ...(d.env || {}) };
    for (const def of d.islands || []) {
      const it = buildIsland(def);
      it.def = { ...def };
      items.set(def.id, it);
      root.add(it.group);
      await pause();
    }
    for (const def of d.links || []) {
      const l = buildLink(def);
      l.def = { ...def };
      links.set(def.id, l);
      root.add(l.group);
      await pause();
    }
    computeBob();
    applyEnv();
    buildFragments();
  }
  if (doc) load(doc);
  return {
    root, groundAt, update, load, loadAsync, getDoc, setIsland, setLink, setEnv, syncTransform,
    get env() { return env; },
    items, links, kit,
    // Island ids reached by lianas from a given island.
    linksOf: (id) => [...links.values()].filter(({ L }) => L.a === id || L.b === id).map(({ L }) => L.id),
  };
}

// ---- Monde par défaut (la galerie) ---------------------------------------------
// The archipelago around the gallery, as hand-tuned before the editor existed.
// ---- Archipel aléatoire ----------------------------------------------------
// Des grandes îles réparties autour de la galerie (quatre, grandes, devant le
// balcon), et contre chacune de petits îlots
// « adossés » — tout près, plus bas ou à mi-hauteur — reliés à elle par de
// belles lianes ; parfois un minuscule îlot pend à un îlot. La végétation
// varie d'une île à l'autre (densité, taille, teinte, barbes, racines), pour
// un paysage moins uniforme. Une graine donne toujours le même archipel.
export function archipelagoDoc(seed = 7) {
  const rnd = mulberry32(seed * 104729 + 17);
  const R = (a, b) => +(a + (b - a) * rnd()).toFixed(3);
  const veg = (k = 1) => ({
    jungle: R(0.55, 1.35) * k, bushSize: R(0.75, 1.35), trees: R(0.02, 0.11), treeSize: R(0.75, 1.45),
    leafHue: R(0.2, 0.31), leafSat: R(0.22, 0.4), leafLight: R(0.34, 0.48), leafVar: R(0.8, 1.6),
    overhang: R(0.6, 1.4), beards: R(0.4, 1.6), beardLength: R(0.7, 1.5), roots: R(0.5, 1.5),
    cliffClumps: R(0.6, 1.5), moss: R(0.7, 1.3), hills: R(0.06, 0.22), dome: R(0.08, 0.2),
  });
  const islands = [{ id: 'galerie', kind: 'gallery', name: 'Île de la galerie', depth: 118, fall: true, fallAngle: 18, fallWidth: 2.6, fallLength: 95 }];
  const links = [];
  const placed = [{ id: 'galerie', x: 0, z: 0.76, y: -1.62, r: 30 }];
  const free = (x, z, r, pad = 22) => placed.every((p) => Math.hypot(p.x - x, p.z - z) > p.r + r + pad);
  const bigs = [];
  for (let tries = 0; bigs.length < 15 && tries < 700; tries++) {
    // Les quatre premières remplissent la vue du balcon (devant la baie, +z) ;
    // les îles peuvent cacher un peu les planètes, le ciel en est plus vivant.
    const FRONT = [-0.8, -0.28, 0.28, 0.8];
    const front = bigs.length < FRONT.length;
    const a = front ? Math.PI / 2 + FRONT[bigs.length] + R(-0.12, 0.12) : rnd() * Math.PI * 2;
    const dist = front ? R(90, 175) : R(90, 310);
    const x = Math.cos(a) * dist, z = Math.sin(a) * dist;
    const r = front ? R(30, 48) : R(16, 46) * (dist < 140 ? 0.75 : 1), y = front ? R(-42, 12) : R(-60, 70);
    if (!free(x, z, r)) continue;
    const n = bigs.length + 1;
    const def = { id: 'i' + n, name: 'Île ' + n, x: +x.toFixed(2), y: +y.toFixed(2), z: +z.toFixed(2), radius: +r.toFixed(1), depth: +(r * R(2.2, 3.2)).toFixed(1), seed: 10 + n + seed * 31, ellipse: R(0.7, 1.25), rotY: R(0, Math.PI), ...veg() };
    if (rnd() < 0.4) Object.assign(def, { fall: true, fallAngle: Math.round(R(0, 360)), fallWidth: R(3, 6), fallLength: Math.round(R(80, 130)) });
    bigs.push(def); islands.push(def); placed.push({ id: def.id, x, z, y, r });
  }
  // Îlots adossés et leurs lianes.
  let s = 0;
  // Pas d'îlots autour de la galerie : ils flotteraient devant le balcon sans
  // île visible pour les porter. Chaque îlot s'adosse à une grande île.
  const parents = bigs;
  for (const P of parents) {
    const count = P.radius > 30 ? 3 + Math.floor(rnd() * 3) : 2 + Math.floor(rnd() * 2);
    let a = rnd() * Math.PI * 2;
    for (let k = 0; k < count; k++) {
      a += R(0.9, 2.1);
      const Rs = R(3, Math.min(11, P.radius * 0.38));
      const d = P.radius * R(0.82, 1.0) + Rs + R(0.6, 4);
      const x = P.x + Math.cos(a) * d, z = P.z + Math.sin(a) * d;
      const y = P.y + R(-P.radius * 0.9, P.radius * 0.25);
      // Pas de chevauchement, sauf avec sa propre île (contre laquelle il s'adosse).
      if (!placed.every((q) => q.id === P.id || Math.hypot(q.x - x, q.z - z) > Rs + q.r * 0.7)) continue;
      const id = 's' + (++s);
      islands.push({ id, name: 'Îlot ' + s, x: +x.toFixed(2), y: +y.toFixed(2), z: +z.toFixed(2), radius: +Rs.toFixed(1), depth: +(Rs * R(2, 3.2)).toFixed(1), seed: 60 + s + seed * 13, taper: R(1.5, 2.2), ellipse: R(0.75, 1.2), rotY: R(0, Math.PI), ...veg(0.9) });
      placed.push({ id, x, z, y, r: Rs });
      links.push({ id: 'l' + s, a: P.id, b: id, count: 2 + Math.floor(rnd() * 4), sag: R(0.18, 0.45), thickness: R(0.1, 0.28), spread: R(0.5, 1), moss: R(0.6, 1.8), strands: R(0.8, 2), seed: 1 + s });
      // Parfois un minuscule îlot pend à l'îlot.
      if (rnd() < 0.45) {
        const rt = R(1.5, 3.2), at = a + R(-0.8, 0.8), dt = Rs + rt + R(2, 6);
        const tid = 't' + s;
        islands.push({ id: tid, name: 'Minuscule îlot ' + s, x: +(x + Math.cos(at) * dt).toFixed(2), y: +(y - R(3, 10)).toFixed(2), z: +(z + Math.sin(at) * dt).toFixed(2), radius: +rt.toFixed(1), depth: +(rt * R(2, 3)).toFixed(1), seed: 400 + s + seed, taper: R(1.6, 2.3), ...veg(0.8) });
        links.push({ id: 'lt' + s, a: id, b: tid, count: 1 + Math.floor(rnd() * 3), sag: R(0.25, 0.55), thickness: R(0.06, 0.14), moss: R(0.4, 1.4), strands: R(1, 2.2), seed: 200 + s });
      }
    }
  }
  return { islands, links, env: {} };
}
// ---- Archipel de piliers (référence : îles flottantes au couchant) ----
// De hauts piliers de roche, étroits, aux flancs presque droits, strates et
// colonnes marquées, une couronne d'arbres et des lianes qui pendent ; leur
// pied s'effile et plonge dans la mer de nuages. Deux grands piliers cadrent
// la vue du balcon, puis tout un champ s'enfonce dans la brume, de plus en
// plus petit ; quelques blocs flottent plus haut dans le ciel.
export function pillarsDoc(seed = 7) {
  const rnd = mulberry32(seed * 7919 + 3);
  const R = (a, b) => +(a + (b - a) * rnd()).toFixed(3);
  // Végétation des références : pas de grands parasols, mais une jungle de
  // petits arbres et d'arbustes partout, sur le dessus, les corniches et les
  // flancs ; mousse dans les fissures ; lianes et racines qui pendent.
  const crown = () => ({
    jungle: R(1.3, 1.9), bushSize: R(0.55, 0.85), bushTall: R(1.5, 2.1), trees: R(0.04, 0.1), treeSize: R(0.6, 0.95),
    leafHue: R(0.23, 0.3), leafSat: R(0.3, 0.42), leafLight: R(0.32, 0.42), leafVar: R(1.0, 1.8),
    overhang: R(1.5, 2.0), beards: R(3, 4.5), beardLength: R(2.4, 3.4), roots: R(2.4, 3.4), rootLength: R(2, 3),
    cliffClumps: R(4, 6), moss: R(2.2, 2.8), mossRuns: R(2.2, 3), hills: R(0.03, 0.08), dome: R(0.03, 0.08),
  });
  // Roche : calcaire pâle gris-rosé, fendu à la verticale (colonnes,
  // cannelures), à peine strié à l'horizontale.
  const pillar = (r, k = 1) => ({
    radius: +r.toFixed(1), depth: +Math.min(170, r * R(4.5, 7.5) * k).toFixed(1),
    taper: R(3.6, 5), belly: R(0.4, 0.6), tipShift: R(0.1, 0.5), outline: R(0.6, 0.9), ellipse: R(0.75, 1.25),
    ledges: R(0.5, 1.0), ledgeSpacing: R(6, 10), columns: R(2, 3), flutes: R(2, 2.8), buttress: R(0.8, 1.4),
    strataScale: R(7, 11), strataTilt: 0.02, greyFrom: 0, greyAmount: R(0.7, 0.9), rockTint: '#f1ece6', rockBright: R(1.05, 1.2), ...crown(),
    peaks: R(1.0, 2.1), hills: R(0.15, 0.35), steps: R(0.6, 1.1), pendants: R(1.5, 2.5), // une montagne, pas un plateau ; pointe déchiquetée
    bob: R(0.5, 1.3), bobSpeed: R(0.07, 0.14), // flotte : monte, descend, se balance un peu
  });
  const islands = [{ id: 'galerie', kind: 'gallery', name: 'Île de la galerie', depth: 118, fall: true, fallAngle: 18, fallWidth: 2.6, fallLength: 95 }];
  const links = [];
  const placed = [{ id: 'galerie', x: 0, z: 0.76, y: -1.62, r: 30 }];
  const free = (x, z, r, pad) => placed.every((p) => Math.hypot(p.x - x, p.z - z) > p.r + r + pad);
  let n = 0;
  const add = (x, y, z, def, idp = 'p') => {
    n++;
    const it = { id: idp + n, name: (idp === 'p' ? 'Pilier ' : 'Bloc ') + n, x: +x.toFixed(2), y: +y.toFixed(2), z: +z.toFixed(2), seed: 10 + n + seed * 31, rotY: R(0, Math.PI), ...def };
    islands.push(it);
    placed.push({ id: it.id, x, z, y, r: def.radius, def: it });
    return it;
  };
  // De l'eau : une cascade qui tombe du bord, tournée vers le balcon (−z)
  // pour celles qu'on voit de la galerie.
  const fall = (it) => {
    // Angle dans le repère de l'île (tournée de rotY) : vers la galerie.
    const wa = Math.atan2(-it.z, -it.x) + it.rotY + R(-0.5, 0.5);
    const deg = ((wa * 180 / Math.PI) % 360 + 360) % 360;
    return Object.assign(it, { fall: true, fallAngle: Math.round(deg), fallWidth: R(2.5, 5), fallLength: Math.round(R(90, 150)) });
  };
  // Deux grands piliers qui cadrent la vue du balcon (gauche et droite).
  const L = fall(add(R(-75, -55), R(10, 30), R(85, 110), pillar(R(20, 26), 1.1)));
  const Rt = fall(add(R(55, 80), R(15, 40), R(110, 140), pillar(R(22, 28), 1.1)));
  // Le champ : surtout devant (vers +z), de plus en plus loin et petit.
  for (let tries = 0; n < 30 && tries < 900; tries++) {
    const front = rnd() < 0.72;
    const a = front ? Math.PI / 2 + R(-1.15, 1.15) : rnd() * Math.PI * 2;
    const dist = R(110, 520);
    const x = Math.cos(a) * dist, z = Math.sin(a) * dist;
    const r = R(7, 20) * (1.15 - 0.45 * (dist - 110) / 410);
    if (!free(x, z, r, 10)) continue;
    const it = add(x, R(-35, 45), z, pillar(r));
    if (front && dist < 300 && rnd() < 0.45) fall(it);
  }
  // Lianes entre piliers voisins (pendantes, chargées de mousse et de
  // filaments), comme des ponts de racines.
  const P = placed.filter((p) => p.def && p.id !== 'galerie');
  let li = 0;
  for (let i = 0; i < P.length; i++) {
    const near = P.filter((q, j) => j > i && Math.hypot(q.x - P[i].x, q.z - P[i].z) < (P[i].r + q.r) * 2.4 + 30).slice(0, 2);
    for (const q of near) links.push({ id: 'l' + (++li), a: P[i].id, b: q.id, count: 2 + Math.floor(rnd() * 4), sag: R(0.2, 0.42), thickness: R(0.25, 0.6), spread: R(0.5, 1), anchorDepth: R(0.05, 0.35), moss: R(1.2, 2.6), strands: R(1.5, 3), seed: 1 + li });
  }
  // Petites montagnes suspendues : contre les grandes, un peu plus bas,
  // tenues par des faisceaux de lianes (et parfois reliées à une seconde
  // grande voisine) — la toile de lianes des références.
  let sm = 0;
  for (const B of P.filter((p) => p.r > 9 && Math.hypot(p.x, p.z) < 380)) {
    const k = 1 + Math.floor(rnd() * 3);
    for (let j = 0; j < k && sm < 28; j++) {
      const rs = R(2.5, Math.min(7, B.r * 0.4)), a = rnd() * Math.PI * 2, d = B.r + rs + R(5, 14);
      const x = B.x + Math.cos(a) * d, z = B.z + Math.sin(a) * d;
      if (!free(x, z, rs, 3)) continue;
      sm++;
      const it = add(x, B.y - R(8, 45), z, { ...pillar(rs, 0.5), peaks: R(0.6, 1.4), trees: R(0.12, 0.3), treeSize: R(0.45, 0.75) }, 's');
      links.push({ id: 'h' + n, a: B.id, b: it.id, count: 3 + Math.floor(rnd() * 3), sag: R(0.12, 0.32), thickness: R(0.18, 0.42), spread: R(0.4, 0.9), anchorDepth: R(0.0, 0.25), moss: R(1.4, 2.8), strands: R(2, 3), seed: 900 + n });
      // Une seconde grande voisine, si elle est assez proche.
      const other = P.find((q) => q !== B && Math.hypot(q.x - x, q.z - z) < q.r + 45);
      if (other) links.push({ id: 'g' + n, a: other.id, b: it.id, count: 2 + Math.floor(rnd() * 3), sag: R(0.2, 0.4), thickness: R(0.15, 0.35), spread: R(0.4, 0.9), anchorDepth: R(0.0, 0.3), moss: R(1.2, 2.4), strands: R(1.8, 3), seed: 1300 + n });
    }
  }
  // Blocs empilés reliés par des racines (référence : la colonne de blocs
  // qui monte en spirale, des racines d'un bloc à l'autre), contre les deux
  // grands piliers.
  for (const [B, side] of [[L, 1], [Rt, -1]]) {
    let prev = B, a = Math.PI / 2 + side * 1.2;
    let x = B.x + Math.cos(a) * (B.radius + 6), z = B.z + Math.sin(a) * (B.radius + 6), y = B.y - R(10, 25);
    for (let k = 0; k < 6; k++) {
      const r = R(2.2, 4.2) * (1 - k * 0.08);
      const it = add(x, y, z, { ...pillar(r, 0.3), depth: +(r * R(1.4, 2.0)).toFixed(1), taper: R(1.6, 2.2), belly: R(0.8, 1.1), trees: R(0.15, 0.35), treeSize: R(0.45, 0.7), jungle: R(1.2, 1.8), peaks: R(0.3, 0.7) }, 'b');
      links.push({ id: 'r' + n, a: prev.id, b: it.id, count: 3 + Math.floor(rnd() * 3), sag: R(0.05, 0.18), thickness: R(0.25, 0.55), spread: R(0.3, 0.8), anchorDepth: R(0.2, 0.6), moss: R(1.5, 2.8), strands: R(2, 3), seed: 500 + n });
      prev = it;
      a += side * R(0.35, 0.6);
      x += Math.cos(a) * R(6, 9); z += Math.sin(a) * R(6, 9); y += R(5, 9);
    }
  }
  // Quelques blocs flottent plus haut, isolés dans le ciel.
  for (let tries = 0, k = 0; k < 7 && tries < 300; tries++) {
    const a = Math.PI / 2 + R(-1.3, 1.3), dist = R(90, 300);
    const x = Math.cos(a) * dist, z = Math.sin(a) * dist, r = R(4, 9);
    if (!free(x, z, r, 6)) continue;
    k++;
    add(x, R(55, 120), z, { ...pillar(r, 0.55), trees: R(0.15, 0.3), peaks: R(0.6, 1.3) });
  }
  return { islands, links, env: { cloudSeaY: -90, cloudCover: 0.62 } };
}
// L'ancien archipel, fait main (gardé pour mémoire).
export function classicHallDoc() {
  const islands = [{ id: 'galerie', kind: 'gallery', name: 'Île de la galerie', depth: 118, fall: true, fallAngle: 18, fallWidth: 2.6, fallLength: 95 }];
  const LAYOUT = [
    ['Grande île de la baie', 78, 16, 96, 34, 100, -0.35], ['Haute île ouest', -62, 42, 128, 22, 62], ['Île basse', -18, -38, 162, 27, 84, 0.3], ['Île haute lointaine', 34, 66, 214, 18, 56],
    ['Île ouest lointaine', -132, 6, 205, 38, 112, -0.2], ['Île est basse', 142, -58, 188, 30, 92], ['Île du fond', 8, 28, 305, 46, 125], ['Petite île basse', -46, -82, 86, 14, 44],
    ['Île haute est', 112, 72, 124, 12, 36], ['Île très haute', -92, 96, 92, 10, 30],
    ['Île est', 124, 10, -12, 40, 112], ['Île ouest', -118, -16, 22, 36, 102, 0.4], ['Île sud-ouest', -62, 30, -124, 30, 84], ['Île sud-est', 92, -42, -112, 34, 92],
    ['Île sud', 0, 52, -205, 50, 132], ['Île est lointaine', 206, 22, 64, 40, 104], ['Île ouest très lointaine', -214, 40, 92, 45, 112], ['Île sud-est lointaine', 180, 60, -150, 32, 90],
    ['Île sud-ouest lointaine', -190, -30, -60, 40, 108], ['Petite île haute', 60, 90, -60, 14, 40],
  ];
  LAYOUT.forEach(([name, x, y, z, radius, depth, fall], i) => {
    const seed = 10 + i;
    const rnd = mulberry32(seed * 7919);
    const def = { id: 'i' + (i + 1), name, x, y, z, radius, depth, seed, ellipse: +(0.75 + rnd() * 0.5).toFixed(2), rotY: +(rnd() * Math.PI).toFixed(3) };
    if (fall !== undefined) Object.assign(def, { fall: true, fallAngle: Math.round(((Math.atan2(-z, -x) + fall + def.rotY) * 180 / Math.PI + 720) % 360), fallWidth: 4 + (i % 2), fallLength: 100 + (i % 3) * 20 });
    islands.push(def);
  });
  const SATS = [
    [0, 0.42, 11, 3, 7], [0, Math.PI - 0.35, 9, -5, 6], [0, 0.95, 20, 12, 4.5],
    [1, Math.PI + 0.25, 9, 9, 8], [1, -Math.PI / 2 - 0.3, 11, -11, 5],
    [2, -0.1, 8, -6, 6], [2, -1.3, 13, 7, 4],
    [3, -1.7, 9, 12, 7], [5, Math.PI - 0.3, 10, 8, 6],
    [11, Math.PI - 0.45, 11, 6, 9], [12, -0.25, 9, 8, 8], [12, 0.9, 14, -9, 5],
    [14, 0.6, 10, -7, 7],
  ];
  const links = [];
  SATS.forEach(([pi, a, gap, dy, Rs], i) => {
    const par = islands[pi];
    const pr = pi === 0 ? 30 : par.radius;
    const px = pi === 0 ? 0 : par.x, pz = pi === 0 ? 0.76 : par.z, py = pi === 0 ? -1.62 : par.y;
    const d = pr + gap + Rs;
    const id = 's' + (i + 1);
    islands.push({ id, name: 'Satellite ' + (i + 1), x: +(px + Math.cos(a) * d).toFixed(2), y: py + dy, z: +(pz + Math.sin(a) * d).toFixed(2), radius: Rs, depth: +(Rs * (2.2 + (i % 3) * 0.5)).toFixed(1), seed: 60 + i, taper: 1.7 });
    links.push({ id: 'l' + (i + 1), a: par.id, b: id, count: 3 + (i % 3), seed: 1 + i, thickness: pi === 0 ? 0.22 : 0.3 });
  });
  return { islands, links, env: {} };
}
export const defaultHallDoc = () => pillarsDoc(7);
// The island workshop: one island and a satellite tied to it, centred.
export function defaultLabDoc() {
  return {
    islands: [
      { id: 'modele', name: 'Modèle', x: 0, y: 0, z: 0, radius: 26, depth: 80, seed: 7, fall: true, fallAngle: 200, mist: 1 },
      { id: 'satellite', name: 'Satellite', x: 44, y: 6, z: 10, radius: 6, depth: 15, seed: 61, taper: 1.7 },
    ],
    links: [{ id: 'lien', a: 'modele', b: 'satellite', count: 4, seed: 3 }],
    env: { fragCount: 6, fragSpread: 160, fragHeight: 120 },
  };
}
