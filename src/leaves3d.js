// Végétation en VOLUME (plus de cartes plates) : chaque feuille est une petite
// grille pliée en V le long de sa nervure, arquée, la pointe qui retombe ;
// elles sont groupées en touffes, frondes, couronnes et bouquets, portées par
// de vraies tiges et de vrais troncs (cylindres). La texture reste l'atlas de
// feuilles des îles (public/assets/iles/feuillage_*.jpg) : la découpe vient
// de son canal alpha, le volume de la géométrie.
// Repère d'une feuille : base à l'origine, longueur selon +y, largeur selon x,
// face selon +z.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Cases de l'atlas (coin bas-gauche de chaque quart) — mêmes que CELL dans skyIsles.js.
export const ATLAS = { FROND: [0, 0.5], ROSETTE: [0.5, 0.5], CURTAIN: [0, 0], TUFT: [0.5, 0] };
const BARK_UV = 0.008; // la pastille d'écorce opaque, en bas à gauche de l'atlas

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function leaf3D({ length = 1, width = 0.4, fold = 0.6, arch = 0.15, droop = 0.1, segs = 3, cell = 'FROND' }) {
  const [u0, v0] = ATLAS[cell] || ATLAS.FROND;
  const rows = segs + 1, pos = [], uv = [], col = [], idx = [];
  const cf = Math.cos(fold / 2), sf = Math.sin(fold / 2);
  for (let r = 0; r < rows; r++) {
    const t = r / segs;
    // la feuille s'élargit au milieu (forme d'amande), jamais nulle à la base
    const w = width * (0.25 + 0.75 * Math.sin(Math.min(1, t * 1.08) * Math.PI));
    const y = length * t;
    const z = arch * Math.sin(Math.PI * t) - droop * t * t; // arquée, la pointe qui retombe
    for (let c = 0; c < 3; c++) {
      const s = c - 1; // −1 bord gauche, 0 nervure, +1 bord droit
      // le pli en V : les deux moitiés relevées autour de la nervure (moins à la pointe)
      const k = 1 - 0.5 * t;
      pos.push(s * (w / 2) * (k * cf + (1 - k)), y, z + Math.abs(s) * (w / 2) * sf * k);
      uv.push(u0 + 0.25 * (s + 1), v0 + 0.5 * t);
      const b = 0.72 + 0.28 * t; // plus sombre à la base (dans l'ombre du feuillage)
      col.push(b, b, b);
    }
    if (r < segs) for (const c of [0, 1]) { const a = r * 3 + c, d = a + 3; idx.push(a, a + 1, d, a + 1, d + 1, d); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Une feuille posée : sa base en p, sa longueur vers (azimut, élévation), sa
// face tournée vers le haut autant que possible (et un peu vrillée).
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _m = new THREE.Matrix4();
function placed(g, p, az, el, twist = 0) {
  _y.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).normalize();
  _z.copy(_up).addScaledVector(_y, -_up.dot(_y));
  if (_z.lengthSq() < 1e-6) _z.set(Math.cos(az), 0, Math.sin(az));
  _z.normalize().applyAxisAngle(_y, twist);
  _x.crossVectors(_y, _z).normalize();
  _m.makeBasis(_x, _y, _z).setPosition(p[0], p[1], p[2]);
  return g.applyMatrix4(_m);
}
// Une tige ou un tronc : un cylindre de a à b (UV sur la pastille d'écorce).
function stem(a, b, r0, r1, sides, shade = 0.5) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const g = new THREE.CylinderGeometry(r1, r0, len, sides, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(_up, new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize()));
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2).fill(BARK_UV), 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(shade), 3));
  return g;
}

// kind : 'bush' (larges feuilles en touffe), 'fern' (frondes en couronne),
// 'palm' (stipe courbe et couronne), 'tree' (tronc, branches, bouquets).
// lod 0 : proche ; lod 1 : moyen (moins de feuilles, d'un seul pan, sans tiges fines).
export function clump3D(kind, seed = 1, lod = 0) {
  const rnd = mulberry32(seed * 9973 + (kind.length * 131)), parts = [], dirs = [];
  let stems = 0;
  const sides = lod ? 4 : 6, segs = lod ? 1 : 3;
  const leaf = (p, az, el, o) => { dirs.push(az); parts.push(placed(leaf3D({ segs, ...o }), p, az, el, (rnd() - 0.5) * 0.6)); };
  const addStem = (a, b, r0, r1, shade) => { stems++; parts.push(stem(a, b, r0, r1, sides, shade)); };
  if (kind === 'bush') {
    const n = lod ? 5 : 11;
    for (let i = 0; i < n; i++) {
      const az = (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.8, el = 0.35 + rnd() * 0.75, r = 0.05 + rnd() * 0.12, h = 0.06 + rnd() * 0.22;
      const tip = [Math.cos(az) * r, h, Math.sin(az) * r];
      if (!lod) addStem([0, 0, 0], tip, 0.012, 0.008, 0.42);
      leaf(tip, az, el, { length: 0.42 + rnd() * 0.18, width: 0.34 + rnd() * 0.08, fold: 0.7, arch: 0.08, droop: 0.12 + rnd() * 0.08, cell: 'TUFT' });
    }
  } else if (kind === 'fern') {
    const n = lod ? 6 : 12;
    addStem([0, 0, 0], [0, 0.12, 0], 0.03, 0.02, 0.4); // le cœur de la fougère
    for (let i = 0; i < n; i++) {
      const az = (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.5, el = 0.2 + rnd() * 0.75;
      leaf([0, 0.1, 0], az, el, { length: 0.6 + rnd() * 0.3, width: 0.28, fold: 0.35, arch: 0.22, droop: 0.3 + rnd() * 0.15, cell: 'FROND' });
    }
  } else if (kind === 'palm') {
    let p = [0, 0, 0], lean = 0.12 + rnd() * 0.1;
    const dA = rnd() * 6.28;
    for (let k = 0; k < 4; k++) {
      const q = [p[0] + Math.cos(dA) * lean * 0.18, p[1] + 0.18, p[2] + Math.sin(dA) * lean * 0.18];
      addStem(p, q, 0.028 - k * 0.003, 0.025 - k * 0.003, 0.36);
      p = q; lean *= 1.25;
    }
    const n = lod ? 6 : 14;
    for (let i = 0; i < n; i++) {
      const az = (i / n) * Math.PI * 2 + rnd() * 0.4, el = -0.15 + rnd() * 0.85;
      leaf(p, az, el, { length: 0.48 + rnd() * 0.16, width: 0.26, fold: 0.45, arch: 0.14, droop: 0.24 + rnd() * 0.12, cell: 'FROND' });
    }
  } else { // tree
    let p = [0, 0, 0], lean = 0.15;
    let dA = rnd() * 6.28;
    for (let k = 0; k < 4; k++) {
      const q = [p[0] + Math.cos(dA) * lean * 0.15, p[1] + 0.15, p[2] + Math.sin(dA) * lean * 0.15];
      addStem(p, q, 0.05 * (1 - k * 0.15), 0.045 * (1 - k * 0.15), 0.3);
      p = q; dA += (rnd() - 0.5) * 0.8;
    }
    const nb = lod ? 3 : 5;
    for (let b = 0; b < nb; b++) {
      const a = (b / nb) * Math.PI * 2 + rnd() * 0.6, r = 0.16 + rnd() * 0.1, h = 0.06 + rnd() * 0.14;
      const tip = [p[0] + Math.cos(a) * r, p[1] + h, p[2] + Math.sin(a) * r];
      addStem([p[0], p[1] - 0.04, p[2]], tip, 0.018, 0.012, 0.28);
      const nl = lod ? 3 : 10;
      for (let i = 0; i < nl; i++) {
        const az = a + (rnd() - 0.5) * 2.8, el = -0.1 + rnd() * 0.9;
        leaf(tip, az, el, { length: 0.3 + rnd() * 0.14, width: 0.26 + rnd() * 0.06, fold: 0.6, arch: 0.06, droop: 0.08, cell: rnd() < 0.6 ? 'TUFT' : 'FROND' });
      }
    }
    // le sommet : un bouquet dressé qui ferme la couronne
    for (let i = 0, nt = lod ? 2 : 8; i < nt; i++) {
      const az = rnd() * 6.28, el = 0.5 + rnd() * 0.6;
      leaf([p[0], p[1] + 0.12, p[2]], az, el, { length: 0.3 + rnd() * 0.12, width: 0.26, fold: 0.6, arch: 0.05, droop: 0.06, cell: 'TUFT' });
    }
  }
  const g = mergeGeometries(parts);
  g.computeBoundingSphere();
  g.userData = { stems, stemSides: sides, leafDirs: dirs };
  return g;
}

// La canopée des îles lointaines : un volume posé sur le dessus, fait de
// couronnes d'arbres (demi-dômes de 3 à 7 m qui se chevauchent), plus sombre
// dans les creux, dont le bord retombe un peu sur la falaise. De loin, il se
// lit comme un moutonnement de forêt — jamais comme des plans de feuilles.
// samples(x, z) : hauteur du dessus de l'île, ou null hors de l'île.
export function canopyGeometry({ samples, radius, seed = 1, bump = 1 }) {
  const rnd = mulberry32(seed * 7919 + 17);
  const crowns = [], n = Math.max(3, Math.round(radius * radius / 14));
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * radius * 0.96;
    crowns.push([Math.cos(a) * d, Math.sin(a) * d, (3 + rnd() * 4) * bump, 0.72 + rnd() * 0.45]); // (et sa nuance)
  }
  let shade = 1;
  const lift = (x, z) => {
    let h = 0; shade = 0.8;
    for (const [cx, cz, rc, sh] of crowns) { const q = rc * rc - ((x - cx) ** 2 + (z - cz) ** 2); if (q > 0) { const v = Math.sqrt(q) * 0.72; if (v > h) { h = v; shade = sh; } } }
    return 0.8 + h;
  };
  const step = Math.max(0.8, radius / 24), N = Math.ceil(radius * 1.06 / step), R1 = radius * 1.05;
  const pos = [], col = [], idx = [], ok = [];
  const maxH = 0.8 + 7 * 0.72 * bump;
  for (let j = -N; j <= N; j++) for (let i = -N; i <= N; i++) {
    // (hors du cercle, le point est ramené sur le bord : un contour lisse, sans dents)
    const d0 = Math.hypot(i * step, j * step), kk = d0 > R1 ? R1 / d0 : 1;
    const x = i * step * kk, z = j * step * kk, d = Math.min(d0, R1);
    let y = 0, h = 0;
    const inside = true;
    if (inside) {
      let s = samples(x, z);
      if (s === null) { const k = (radius * 0.97) / Math.max(d, 1e-6); s = samples(x * k, z * k); if (s === null) s = 0; }
      h = lift(x, z);
      const over = Math.max(0, d - radius * 0.97);
      y = s + h - over * 1.5; // le bord retombe un peu sur la falaise
    }
    pos.push(x, y, z); ok.push(inside);
    const c = (0.28 + 0.72 * Math.min(1, (h - 0.8) / (maxH - 0.8))) * shade; // creux sombres, chaque couronne sa nuance
    col.push(c, c, c);
  }
  const W = 2 * N + 1;
  for (let j = 0; j < W - 1; j++) for (let i = 0; i < W - 1; i++) {
    const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
    if (ok[a] && ok[b] && ok[c] && ok[d]) idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
