// ---- Roches scannées (les mêmes que la liane des plantes) --------------------
// Blocs et pierres photoscannés de Poly Haven (CC0) : boulder_01,
// namaqualand_boulder_03/06, rock_07, rock_09. Ils viennent de
// public/assets/rock/ s'ils y sont (npm run fetch-scans), sinon directement
// de Poly Haven. La liste et le choix de la source sont partagés avec la
// liane : plants/src/vines/scans.js.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { modelSource } from '../plants/src/vines/scans.js';
import { MeshoptSimplifier } from 'meshoptimizer';

// Les scans font 65 000 à 110 000 triangles chacun, copiés des dizaines de
// fois sur les îles : plus de dix millions de triangles par image, redessinés
// dans chaque passe. Simplifiés au chargement (meshoptimizer) à quelques
// milliers de triangles : la photo (texture et relief normal) porte le détail,
// la silhouette reste la même à la distance où on les voit.
const ROCK_TRIS = 5000, FAR_TRIS = 1200;
async function simplify(geometry) {
  if (!geometry.index) return geometry;
  await MeshoptSimplifier.ready;
  const p = geometry.attributes.position, pos = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { pos[i * 3] = p.getX(i); pos[i * 3 + 1] = p.getY(i); pos[i * 3 + 2] = p.getZ(i); }
  const idx = new Uint32Array(geometry.index.array);
  if (idx.length / 3 <= ROCK_TRIS) return geometry;
  let [out] = MeshoptSimplifier.simplify(idx, pos, 3, ROCK_TRIS * 3, 0.02);
  // Un scan découpé en beaucoup de morceaux de texture résiste : on accepte
  // un écart un peu plus grand (toujours à l'échelle d'un bloc de 1 m).
  for (const err of [0.05, 0.1]) if (out.length > ROCK_TRIS * 6) [out] = MeshoptSimplifier.simplify(idx, pos, 3, ROCK_TRIS * 3, err);
  geometry.setIndex(new THREE.BufferAttribute(out, 1));
  // Toujours trop lourd (scan en triangles tous séparés) : les îles en
  // prendront un autre (voir placeScanRocks).
  if (out.length > ROCK_TRIS * 6) geometry.userData.heavy = true;
  // Version lointaine (îles à plus de ~110 m : un bloc y fait quelques
  // dizaines de pixels) : mêmes sommets, ~1 200 triangles.
  let [far] = MeshoptSimplifier.simplify(out, pos, 3, FAR_TRIS * 3, 0.04);
  if (far.length > FAR_TRIS * 6) [far] = MeshoptSimplifier.simplify(out, pos, 3, FAR_TRIS * 3, 0.1);
  if (far.length < out.length * 0.8) {
    const g = new THREE.BufferGeometry();
    for (const k in geometry.attributes) g.setAttribute(k, geometry.attributes[k]);
    g.setIndex(new THREE.BufferAttribute(far, 1));
    geometry.userData.far = g;
  }
  return geometry;
}

// Du plus léger au plus lourd ; les îles lointaines et le mode LÉGER ne
// prennent que les premiers.
export const SCAN_ROCKS = ['rock_09', 'rock_07', 'namaqualand_boulder_03', 'boulder_01', 'namaqualand_boulder_06'];
export const LIGHT_ROCKS = 2;

const cache = new Map();
// { geometry (centrée, base à y = 0, taille max 1), material }
export function loadScanRock(name) {
  if (!cache.has(name)) {
    cache.set(name, (async () => {
      const src = await modelSource(name);
      const manager = new THREE.LoadingManager();
      if (src.files) manager.setURLModifier((u) => src.files[Object.keys(src.files).find((rel) => u.endsWith(rel))] ?? u);
      const scene = (await new GLTFLoader(manager).loadAsync(src.url)).scene;
      let mesh = null;
      scene.traverse((o) => { if (o.isMesh && !mesh) mesh = o; });
      scene.updateMatrixWorld(true);
      const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      geometry.computeBoundingBox();
      const b = geometry.boundingBox, c = b.getCenter(new THREE.Vector3());
      const size = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
      geometry.translate(-c.x, -b.min.y, -c.z).scale(1 / size, 1 / size, 1 / size);
      try { await simplify(geometry); } catch (e) { console.warn('simplification impossible :', name, e); }
      geometry.computeBoundingSphere();
      if (geometry.userData.far) geometry.userData.far.boundingSphere = geometry.boundingSphere.clone();
      const material = mesh.material;
      material.side = THREE.FrontSide; // un bloc fermé : ses faces arrière ne se voient jamais
      for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) if (material[k]) material[k].anisotropy = 8;
      return { geometry, material };
    })().catch((e) => { console.warn('roche scannée indisponible :', name, e.message || e); return null; }));
  }
  return cache.get(name);
}

// Pose `list` = [{ rock (indice dans SCAN_ROCKS), matrix }] dans `group`, un
// InstancedMesh par modèle, dès que les modèles sont arrivés.
export function placeScanRocks(group, list, { shadow = false, far = false } = {}) {
  const by = new Map();
  for (const it of list) (by.get(it.rock) ?? by.set(it.rock, []).get(it.rock)).push(it.matrix);
  for (const [i, mats] of by) {
    loadScanRock(SCAN_ROCKS[i]).then((m) => m?.geometry.userData.heavy ? loadScanRock(SCAN_ROCKS[i === 2 ? 4 : 2]) : m).then((m) => {
      if (!m) return;
      const im = new THREE.InstancedMesh((far && m.geometry.userData.far) || m.geometry, m.material, mats.length);
      mats.forEach((mt, k) => im.setMatrixAt(k, mt));
      im.castShadow = im.receiveShadow = shadow;
      im.computeBoundingSphere();
      im.name = 'roches scannées';
      group.add(im);
    });
  }
}

// Un modèle scanné quelconque (ex. la mousse de Poly Haven, 246 000
// triangles) : chargé, réuni en une géométrie, simplifié à `tris` triangles.
export async function loadSimplified(url, tris) {
  const scene = (await new GLTFLoader().loadAsync(url)).scene;
  let mesh = null;
  scene.traverse((o) => { if (o.isMesh && !mesh) mesh = o; });
  scene.updateMatrixWorld(true);
  const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
  if (geometry.index && geometry.index.count / 3 > tris * 1.2) {
    await MeshoptSimplifier.ready;
    const p = geometry.attributes.position, pos = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { pos[i * 3] = p.getX(i); pos[i * 3 + 1] = p.getY(i); pos[i * 3 + 2] = p.getZ(i); }
    let [out] = MeshoptSimplifier.simplify(new Uint32Array(geometry.index.array), pos, 3, tris * 3, 0.03);
    if (out.length > tris * 6) [out] = MeshoptSimplifier.simplify(new Uint32Array(geometry.index.array), pos, 3, tris * 3, 0.1);
    geometry.setIndex(new THREE.BufferAttribute(out, 1));
  }
  geometry.computeBoundingBox();
  const b = geometry.boundingBox, c = b.getCenter(new THREE.Vector3());
  geometry.translate(-c.x, -b.min.y, -c.z);
  geometry.computeBoundingSphere();
  return { geometry, material: mesh.material, size: b.getSize(new THREE.Vector3()) };
}
