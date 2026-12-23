// Les mains de béton qui tiennent les toiles (Léandre).
//
// Une vraie main 3D (le modèle « generic-hand » de WebXR, licence MIT — voir
// public/assets/galerie/mains/LICENCE.txt), posée phalange par phalange
// (agripper un bord, soutenir par-dessous), figée, puis lissée par
// subdivision (Loop) : une sculpture sans facettes. Un avant-bras qui sort du
// mur. Matière : béton coulé, poreux (texture générée, projection triplanaire).
import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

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
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(out, 3)); g.setIndex(mesh.geometry.index.clone());
  return { geo: g, frame: { wrist, F, Pn, S } };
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
  // avant-bras : un fût ovale qui part du poignet et file vers −Y
  if (arm > 0) {
    const P = g.attributes.position; let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < P.count; i++) { const y = P.getY(i); if (y > CUT && y < CUT + 0.012) { minX = Math.min(minX, P.getX(i)); maxX = Math.max(maxX, P.getX(i)); minZ = Math.min(minZ, P.getZ(i)); maxZ = Math.max(maxZ, P.getZ(i)); } }
    const rx = Math.max(0.018, (maxX - minX) / 2), rz = Math.max(0.012, (maxZ - minZ) / 2), cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    // L'avant-bras : un fût ovale le long d'un chemin (repère de la main),
    // qui démarre DANS la main (pas de couture au poignet) — droit vers −Y,
    // ou courbé (armPath : points) pour rentrer dans le mur comme un coude.
    const pts = (armPath || [[0, 0.03, 0], [0, -arm * 0.5, 0], [0, -arm, 0]]).map((p, k) => k === 0 ? [p[0], CUT + 0.016, p[2]] : p).map((p) => new THREE.Vector3(cx + p[0], p[1], cz + p[2]));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const NS = 48, NR = 36, fr = curve.computeFrenetFrames(NS, false), lp = [], li = [];
    for (let k = 0; k <= NS; k++) {
      const t = k / NS, c0 = curve.getPointAt(t), Nn = fr.normals[k], Bn = fr.binormals[k];
      // (au poignet, un peu plus large que la coupe de la main : il la recouvre)
      const sc = (t < 0.06 ? 0.97 + 0.11 * (t / 0.06) : t < 0.14 ? 1.06 - 0.06 * ((t - 0.06) / 0.08) : 1) * (1 + 0.14 * t);
      for (let r = 0; r <= NR; r++) { const a = r / NR * Math.PI * 2; lp.push(c0.x + (Math.cos(a) * Nn.x * rx + Math.sin(a) * Bn.x * rz) * sc, c0.y + (Math.cos(a) * Nn.y * rx + Math.sin(a) * Bn.y * rz) * sc, c0.z + (Math.cos(a) * Nn.z * rx + Math.sin(a) * Bn.z * rz) * sc); }
    }
    for (let k = 0; k < NS; k++) for (let r = 0; r < NR; r++) { const a = k * (NR + 1) + r, b = a + NR + 1; li.push(a, b, a + 1, a + 1, b, b + 1); }
    const lathe = new THREE.BufferGeometry(); lathe.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3)); lathe.setIndex(li);
    const gi = g.index ? g : g;
    g = mergeGeometries([gi.index ? gi.toNonIndexed() : gi, lathe.toNonIndexed()]);
  }
  if (mirror) { g.applyMatrix4(new THREE.Matrix4().makeScale(-1, 1, 1)); const p = g.attributes.position; for (let i = 0; i < p.count; i += 3) { for (let c = 0; c < 3; c++) { const a = p.getComponent(i + 1, c); p.setComponent(i + 1, c, p.getComponent(i + 2, c)); p.setComponent(i + 2, c, a); } } }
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
  // soutenir par-dessous : la paume ouverte vers le haut, les doigts à peine relevés
  support: { curl: [[0.2, 0.3, 0.18], [0.22, 0.32, 0.18], [0.24, 0.32, 0.18], [0.28, 0.34, 0.18]], thumb: [0.35, 0.2, 0.12], spread: 0.05 },
};
