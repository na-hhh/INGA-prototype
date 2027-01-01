// Les mains de béton qui tiennent les toiles (Léandre).
//
// Une vraie main 3D (le modèle « generic-hand » de WebXR, licence MIT — voir
// public/assets/galerie/mains/LICENCE.txt), posée phalange par phalange
// (agripper un bord, soutenir par-dessous), figée, puis lissée par
// subdivision (Loop) : une sculpture sans facettes. Un avant-bras qui sort du
// mur. Matière : béton coulé, poreux (texture générée, projection triplanaire).
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const FINGERS = ['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
const PHAL = ['phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal'];

// ---- Subdivision de Loop (positions seulement ; normales recalculées) ----
function loopSubdivide(geo) {
  const g = mergeVertices(geo.index ? geo : geo, 1e-5);
  const P = g.attributes.position, I = g.index.array, nV = P.count;
  const edgeKey = (a, b) => (a < b ? a * nV + b : b * nV + a);
  const edgeMid = new Map(), edgeOpp = new Map(), nbr = Array.from({ length: nV }, () => new Set());
  for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) {
    const a = I[t + e], b = I[t + (e + 1) % 3], c = I[t + (e + 2) % 3], k = edgeKey(a, b);
    nbr[a].add(b); nbr[b].add(a);
    if (!edgeOpp.has(k)) edgeOpp.set(k, []);
    edgeOpp.get(k).push(c);
  }
  const pos = [], v = (i) => [P.getX(i), P.getY(i), P.getZ(i)];
  // anciens sommets, repositionnés
  for (let i = 0; i < nV; i++) {
    const n = nbr[i].size, p = v(i);
    if (n < 3) { pos.push(...p); continue; }
    const beta = n === 3 ? 3 / 16 : 3 / (8 * n);
    let s = [0, 0, 0]; for (const j of nbr[i]) { const q = v(j); s[0] += q[0]; s[1] += q[1]; s[2] += q[2]; }
    pos.push(p[0] * (1 - n * beta) + s[0] * beta, p[1] * (1 - n * beta) + s[1] * beta, p[2] * (1 - n * beta) + s[2] * beta);
  }
  // nouveaux sommets d'arête
  let next = nV;
  for (const [k, opp] of edgeOpp) {
    const a = Math.floor(k / nV), b = k % nV, pa = v(a), pb = v(b);
    if (opp.length === 2) { const c = v(opp[0]), d = v(opp[1]); pos.push(...[0, 1, 2].map((x) => 0.375 * (pa[x] + pb[x]) + 0.125 * (c[x] + d[x]))); }
    else pos.push(...[0, 1, 2].map((x) => 0.5 * (pa[x] + pb[x])));
    edgeMid.set(k, next++);
  }
  const idx = [];
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t], b = I[t + 1], c = I[t + 2], ab = edgeMid.get(edgeKey(a, b)), bc = edgeMid.get(edgeKey(b, c)), ca = edgeMid.get(edgeKey(c, a));
    idx.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setIndex(idx);
  return out;
}

// ---- Béton (texture couleur + relief des pores), généré une fois ----
let _concrete = null;
function concreteMaps() {
  if (_concrete) return _concrete;
  const N = 512, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d'), img = g.createImageData(N, N), d = img.data;
  const b = document.createElement('canvas'); b.width = b.height = N; const gb = b.getContext('2d'), bi = gb.createImageData(N, N), bd = bi.data;
  // bruit de valeur répétable, quelques octaves
  const R = (x, y, s) => { const h = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return h - Math.floor(h); };
  const vn = (x, y, f, s) => { x *= f; y *= f; const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), w = fy * fy * (3 - 2 * fy), m = (a) => ((a % f) + f) % f;
    const a00 = R(m(i), m(j), s), a10 = R(m(i + 1), m(j), s), a01 = R(m(i), m(j + 1), s), a11 = R(m(i + 1), m(j + 1), s);
    return a00 + (a10 - a00) * u + (a01 - a00) * w + (a00 - a10 - a01 + a11) * u * w; };
  const pores = new Float32Array(N * N);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let t = 0; t < 900; t++) { const x = rnd() * N, y = rnd() * N, r = 0.6 + rnd() * rnd() * 3.2; for (let j = Math.floor(y - r - 1); j <= y + r + 1; j++) for (let i = Math.floor(x - r - 1); i <= x + r + 1; i++) { const ii = ((i % N) + N) % N, jj = ((j % N) + N) % N, q = Math.hypot(i - x, j - y) / r; if (q < 1) pores[jj * N + ii] = Math.max(pores[jj * N + ii], Math.sqrt(1 - q * q)); } }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, w = y / N, k = (y * N + x) * 4;
    const m = 0.55 * vn(u, w, 4, 1) + 0.3 * vn(u, w, 11, 2) + 0.15 * vn(u, w, 37, 3), gr = vn(u, w, 96, 4), po = pores[y * N + x];
    const v = 0.8 + 0.14 * (m - 0.5) + 0.06 * (gr - 0.5) - 0.24 * po;
    d[k] = v * 196; d[k + 1] = v * 197; d[k + 2] = v * 199; d[k + 3] = 255;
    const h = 0.5 + 0.18 * (m - 0.5) + 0.1 * (gr - 0.5) - 0.45 * po;
    bd[k] = bd[k + 1] = bd[k + 2] = Math.max(0, Math.min(255, h * 255)); bd[k + 3] = 255;
  }
  g.putImageData(img, 0, 0); gb.putImageData(bi, 0, 0);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 8;
  const bump = new THREE.CanvasTexture(b); bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  _concrete = { map, bump };
  return _concrete;
}
export function concreteMaterial() {
  const { map, bump } = concreteMaps();
  // (un peu de lumière propre : lisibles même à l'ombre sous les toiles)
  return new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 1.2, roughness: 0.9, metalness: 0, color: '#ffffff', emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.1 });
}
// UV triplanaires (axe dominant de la normale), en mètres × échelle
function triplanarUV(geo, scale) {
  const P = geo.attributes.position, N = geo.attributes.normal, uv = new Float32Array(P.count * 2);
  for (let i = 0; i < P.count; i++) {
    const ax = Math.abs(N.getX(i)), ay = Math.abs(N.getY(i)), az = Math.abs(N.getZ(i)), x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    const [a, b] = ax >= ay && ax >= az ? [z, y] : ay >= az ? [x, z] : [x, y];
    uv[i * 2] = a * scale; uv[i * 2 + 1] = b * scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

// ---- La main posée ----
// pose : { curl: [index, majeur, annulaire, auriculaire] en [prox, inter, dist] (rad),
//          thumb: [méta, prox, dist], spread (rad, écart des doigts) }
let _src = null;
export async function loadHandModel(loader, url) {
  if (_src) return _src;
  const gltf = await loader.loadAsync(url);
  let skinned = null; gltf.scene.traverse((o) => { if (o.isSkinnedMesh) skinned = o; });
  gltf.scene.updateMatrixWorld(true);
  _src = { scene: gltf.scene, mesh: skinned, bones: Object.fromEntries(skinned.skeleton.bones.map((b) => [b.name, b])), rest: new Map(skinned.skeleton.bones.map((b) => [b, b.quaternion.clone()])) };
  return _src;
}
// Axe de flexion d'un doigt (dans le repère local de l'os) : perpendiculaire
// au doigt et à l'écart (indexe→auriculaire), sens choisi pour que la
// pointe aille vers la paume.
function bakePose(src, pose) {
  const { mesh, bones, rest } = src;
  for (const [b, q] of rest) b.quaternion.copy(q);
  src.scene.updateMatrixWorld(true);
  const W = (n) => new THREE.Vector3().setFromMatrixPosition(bones[n].matrixWorld);
  // repère de la main au repos
  const wrist = W('wrist'), midTip = W('middle-finger-tip'), midMcp = W('middle-finger-metacarpal');
  const F = midTip.clone().sub(midMcp).normalize();                       // direction des doigts
  const S = W('index-finger-phalanx-proximal').sub(W('pinky-finger-phalanx-proximal')).normalize(); // vers le pouce
  let Pn = new THREE.Vector3().crossVectors(F, S).normalize();             // normale de la paume (à vérifier)
  // la paume est du côté où se trouve le pouce replié… test : le bout du pouce
  // au repos est un peu « devant » la paume
  if (W('thumb-tip').sub(wrist).dot(Pn) < 0) Pn.negate();
  // Les articulations du modèle WebXR ne sont PAS chaînées (toutes filles de
  // l'armature) : on fait notre propre cinématique. Plier une phalange = faire
  // tourner cette articulation ET toutes les suivantes autour de son centre,
  // autour de la charnière du doigt (perpendiculaire au doigt et à la paume).
  const chainOf = (f) => f === 'thumb' ? ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'] : [f + '-metacarpal', f + '-phalanx-proximal', f + '-phalanx-intermediate', f + '-phalanx-distal', f + '-tip'];
  const M = new Map(); // matrices monde de travail
  for (const b of Object.values(bones)) M.set(b, b.matrixWorld.clone());
  const turn = (names, k, axis, ang) => {
    if (!ang) return;
    const pivot = new THREE.Vector3().setFromMatrixPosition(M.get(bones[names[k]]));
    const R = new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z).multiply(new THREE.Matrix4().makeRotationAxis(axis, ang)).multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
    for (let q = k; q < names.length; q++) { const b = bones[names[q]]; M.set(b, R.clone().multiply(M.get(b))); }
  };
  const P0 = (n) => new THREE.Vector3().setFromMatrixPosition(M.get(bones[n]));
  FINGERS.forEach((f, i) => {
    const ch = chainOf(f), c = pose.curl[i] || [0, 0, 0];
    const dir = P0(ch[4]).sub(P0(ch[1])).normalize();
    const hinge = new THREE.Vector3().crossVectors(dir, Pn).normalize();
    if (pose.spread) turn(ch, 1, Pn, (i - 1.5) * pose.spread * (pose.thumbRight ? -1 : 1));
    // (chaque phalange : la charnière suit le doigt déjà plié)
    for (let k = 0; k < 3; k++) { const h2 = hinge.clone(); turn(ch, k + 1, h2, c[k]); }
  });
  {
    const ch = chainOf('thumb'), t = pose.thumb || [0, 0, 0];
    const dir = P0(ch[3]).sub(P0(ch[0])).normalize();
    const hinge = new THREE.Vector3().crossVectors(dir, Pn).normalize();
    if (pose.thumbIn) turn(ch, 0, F, pose.thumbIn);
    for (let k = 0; k < 3; k++) turn(ch, k, hinge, t[k]);
  }
  // matrices monde → transformations locales (sous l'armature)
  for (const [b, mw] of M) {
    const inv = new THREE.Matrix4().copy(b.parent.matrixWorld).invert();
    new THREE.Matrix4().multiplyMatrices(inv, mw).decompose(b.position, b.quaternion, b.scale);
  }
  src.scene.updateMatrixWorld(true);
  mesh.skeleton.update();
  // sommets « peau » appliquée, dans le repère du monde de la scène source
  const P = mesh.geometry.attributes.position, out = new Float32Array(P.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < P.count; i++) { mesh.getVertexPosition(i, v); v.applyMatrix4(mesh.matrixWorld); out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z; }
  if (pose.slim !== 0) slimFingers(out, bones, pose.slim ?? 0.78);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(out, 3)); g.setIndex(mesh.geometry.index.clone());
  return { geo: g, frame: { wrist, F, Pn, S } };
}

// Des doigts plus fins, effilés : chaque sommet d'un doigt est ramené vers
// l'axe de sa phalange (le segment d'os le plus proche), d'autant plus qu'on
// va vers le bout ; près des jointures, à peine (la paume reste entière).
function slimFingers(out, bones, k) {
  const at = (n) => new THREE.Vector3().setFromMatrixPosition(bones[n].matrixWorld);
  const segs = [];
  for (const f of FINGERS) {
    const ch = [f + '-phalanx-proximal', f + '-phalanx-intermediate', f + '-phalanx-distal', f + '-tip'].map(at);
    for (let s = 0; s < 3; s++) segs.push({ a: ch[s], b: ch[s + 1], s, thumb: false });
  }
  { const ch = ['thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'].map(at); for (let s = 0; s < 2; s++) segs.push({ a: ch[s], b: ch[s + 1], s: s + 1, thumb: true }); }
  // (le métacarpe : un segment « paume » pour que la paume reste la plus proche de ses sommets)
  const palm = [];
  for (const f of FINGERS) palm.push({ a: at(f + '-metacarpal'), b: at(f + '-phalanx-proximal') });
  palm.push({ a: at('thumb-metacarpal'), b: at('thumb-phalanx-proximal') });
  const v = new THREE.Vector3(), c = new THREE.Vector3(), ab = new THREE.Vector3();
  const near = (sg) => { ab.subVectors(sg.b, sg.a); const L2 = ab.lengthSq(); const t = Math.max(0, Math.min(1, c.subVectors(v, sg.a).dot(ab) / L2)); c.copy(sg.a).addScaledVector(ab, t); return [v.distanceToSquared(c), t]; };
  for (let i = 0; i < out.length; i += 3) {
    v.set(out[i], out[i + 1], out[i + 2]);
    let best = 1e9, bs = null, bt = 0;
    for (const sg of segs) { const [d2, t] = near(sg); if (d2 < best) { best = d2; bs = sg; bt = t; } }
    let pb = 1e9; for (const sg of palm) pb = Math.min(pb, near(sg)[0]);
    if (pb <= best) continue;
    // fondu : nul à la jointure de la phalange proximale, plein au-delà ;
    // effilé vers le bout (k plus fort sur la dernière phalange)
    const along = bs.s + bt; // 0 (jointure) .. 3 (bout)
    const w = Math.min(1, along / 0.6), kk = 1 - (1 - k * (1 - 0.04 * along)) * w * w * (3 - 2 * w);
    near(bs); // c = point de l'axe
    out[i] = c.x + (v.x - c.x) * kk; out[i + 1] = c.y + (v.y - c.y) * kk; out[i + 2] = c.z + (v.z - c.z) * kk;
  }
}

function addForearm(g, arm, armPath) {
  g = g.index ? g : mergeVertices(g, 1e-5);
  const P = g.attributes.position, I = g.index.array;
  // arêtes de bord (une seule face) : la boucle du poignet
  const key = (a, b) => a + ',' + b, half = new Set();
  for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) half.add(key(I[t + e], I[t + (e + 1) % 3]));
  const nextOf = new Map();
  for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) { const a = I[t + e], b = I[t + (e + 1) % 3]; if (!half.has(key(b, a))) nextOf.set(a, b); }
  // la plus longue boucle (le poignet)
  let loop = [], seen = new Set();
  for (const s0 of nextOf.keys()) {
    if (seen.has(s0)) continue;
    const L = []; let v = s0;
    while (v !== undefined && !seen.has(v)) { seen.add(v); L.push(v); v = nextOf.get(v); }
    if (L.length > loop.length) loop = L;
  }
  const M = loop.length, ring0 = loop.map((i) => new THREE.Vector3(P.getX(i), P.getY(i), P.getZ(i)));
  const c0 = ring0.reduce((a, v) => a.add(v), new THREE.Vector3()).multiplyScalar(1 / M);
  let rx = 0, rz = 0; for (const v of ring0) { rx = Math.max(rx, Math.abs(v.x - c0.x)); rz = Math.max(rz, Math.abs(v.z - c0.z)); }
  rx *= 0.96; rz *= 0.96;
  const pts = (armPath || [[0, 0, 0], [0, -arm * 0.5, 0], [0, -arm, 0]]).map((p, k) => k === 0 ? c0.clone() : new THREE.Vector3(c0.x + p[0], c0.y + p[1], c0.z + p[2]));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const NS = 40, down = new THREE.Vector3(0, -1, 0), q = new THREE.Quaternion(), o = new THREE.Vector3();
  const pos = Array.from(P.array), idx = Array.from(I), base = P.count;
  for (let k = 1; k <= NS; k++) {
    const t = k / NS, C = curve.getPointAt(t), T = curve.getTangentAt(t).normalize();
    q.setFromUnitVectors(down, T);
    const b = Math.min(1, t / 0.14), bl = b * b * (3 - 2 * b), sc = 1 + 0.22 * t;
    for (let r = 0; r < M; r++) {
      const v = ring0[r], dx = v.x - c0.x, dz = v.z - c0.z, a = Math.atan2(dz / rz, dx / rx);
      const ex = Math.cos(a) * rx * sc, ez = Math.sin(a) * rz * sc;
      o.set(dx + (ex - dx) * bl, 0, dz + (ez - dz) * bl).applyQuaternion(q).add(C);
      pos.push(o.x, o.y, o.z);
    }
  }
  // faces : le bord a→b de la main (sens de la main) donne le sens du fût
  const id = (k, r) => (k === 0 ? loop[r % M] : base + (k - 1) * M + (r % M));
  for (let k = 0; k < NS; k++) for (let r = 0; r < M; r++) {
    const a = id(k, r), b = id(k, r + 1), c = id(k + 1, r), d = id(k + 1, r + 1);
    idx.push(b, a, c, b, c, d);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setIndex(idx);
  return out;
}

// Une main de béton, prête à poser. Repère de sortie : poignet à l'origine,
// +Y = direction des doigts, +Z = normale de la paume (côté paume), +X = vers
// le pouce pour une main droite. mirror : main gauche. arm : longueur de
// l'avant-bras (vers −Y), en mètres du modèle.
export function sculptHand(src, pose, { mirror = false, subdiv = 2, arm = 0.2, armPath = null } = {}) {
  const { geo, frame } = bakePose(src, pose);
  // vers le repère de sortie
  const X = frame.S.clone(), Y = frame.F.clone(), Z = frame.Pn.clone();
  X.crossVectors(Y, Z).normalize();
  const m = new THREE.Matrix4().makeBasis(X, Y, Z).transpose().multiply(new THREE.Matrix4().makeTranslation(-frame.wrist.x, -frame.wrist.y, -frame.wrist.z));
  geo.applyMatrix4(m);
  // une main plus fine, féminine : plus étroite et moins épaisse
  geo.applyMatrix4(new THREE.Matrix4().makeScale(0.9, 1, 0.88));
  // coupe nette juste au-dessus du poignet (le bas du modèle déborderait de
  // l'avant-bras) : on retire les triangles dont un sommet est sous la coupe
  const CUT = -0.006;
  if (arm > 0) {
    const P0 = geo.attributes.position, I0 = geo.index.array, keep = [];
    for (let t = 0; t < I0.length; t += 3) if (P0.getY(I0[t]) > CUT && P0.getY(I0[t + 1]) > CUT && P0.getY(I0[t + 2]) > CUT) keep.push(I0[t], I0[t + 1], I0[t + 2]);
    geo.setIndex(keep);
  }
  let g = geo;
  for (let s = 0; s < subdiv; s++) g = loopSubdivide(g);
  // avant-bras : un fût qui part EXACTEMENT du bord coupé du poignet (les
  // mêmes sommets : aucune couture), s'arrondit en ovale et file le long d'un
  // chemin — droit, ou courbé (armPath) pour rentrer dans le mur.
  if (arm > 0) g = addForearm(g, arm, armPath);
  if (mirror) {
    g.applyMatrix4(new THREE.Matrix4().makeScale(-1, 1, 1));
    if (!g.index) g = mergeVertices(g, 1e-5);
    const I = g.index.array; for (let t = 0; t < I.length; t += 3) { const a = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = a; }
    g.index.needsUpdate = true;
  }
  g = g.index ? g : mergeVertices(g, 1e-5);
  g.computeVertexNormals();
  triplanarUV(g, 7);
  return g;
}

// Poses
export const POSES = {
  // agripper un bord : les doigts en crochet par-dessus, le pouce rentré
  grip: { curl: [[1.0, 1.2, 0.55], [1.05, 1.25, 0.55], [1.05, 1.2, 0.5], [1.0, 1.15, 0.5]], thumb: [0.85, 0.7, 0.45], thumbIn: 0.75, spread: 0.03 },
  // soutenir : la main debout contre le bas de la toile, paume contre la peinture,
  // les doigts un peu repliés (le bout appuie)
  lift: { curl: [[0.12, 0.25, 0.32], [0.1, 0.24, 0.3], [0.12, 0.25, 0.3], [0.16, 0.28, 0.3]], thumb: [0.15, 0.1, 0.1], thumbIn: -0.35, spread: 0.07 },
  // porter : la paume ouverte vers le haut, la toile posée dedans, les doigts
  // qui se relèvent doucement devant elle (comme on porte un plateau, un livre)
  cradle: { curl: [[0.18, 0.32, 0.3], [0.16, 0.34, 0.3], [0.2, 0.36, 0.3], [0.26, 0.4, 0.32]], thumb: [0.05, 0.12, 0.14], thumbIn: -0.15, spread: 0.06 },
  // soutenir par-dessous : la paume ouverte vers le haut, les doigts à peine relevés
  support: { curl: [[0.2, 0.3, 0.18], [0.22, 0.32, 0.18], [0.24, 0.32, 0.18], [0.28, 0.34, 0.18]], thumb: [0.35, 0.2, 0.12], spread: 0.05 },
};
