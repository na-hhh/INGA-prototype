// La fumée des ruisseaux, des piscines et des chutes (galerie).
//
// Dans l'esprit du domaine FUMÉE (smoke3d.js) — une fumée LOURDE, qui tombe
// sous la gravité, s'étale au sol et coule le long des parois — mais sans
// simulation : tout est calculé à l'écran, assez léger pour un téléphone.
//
// - Nappes : plusieurs couches empilées dans le creux d'un ruisseau ou d'une
//   piscine ; chaque sommet porte la direction et la vitesse du courant
//   (attribut aFlow, m/s). La fumée est plus dense en bas, plus effilochée
//   en haut, et le bruit est emporté par le courant (deux échelles qui ne
//   vont pas à la même vitesse : la nappe semble rouler sur elle-même).
// - Chutes : une nappe verticale. Une parcelle de fumée qui tombe parcourt
//   y = ½·g·t² : on lit donc le bruit en t = √(2y/g), ce qui l'étire et
//   l'accélère vers le bas comme une vraie chute. Au pied, elle s'élargit
//   (elle touche la nappe et s'étale).
// Les matériaux sont éclairés comme le béton (MeshStandard) : le jour, la
// nuit et les néons les colorent comme le reste de la galerie.
import * as THREE from 'three';

const NOISE = `
  // bruit de gradient (formes rondes, pas de carrés)
  vec2 sfGrad(vec2 p) { p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return -1.0 + 2.0 * fract(sin(p) * 43758.5453); }
  float sfNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
    return 0.5 + 0.5 * mix(mix(dot(sfGrad(i), f), dot(sfGrad(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
                           mix(dot(sfGrad(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), dot(sfGrad(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x), u.y) * 1.4;
  }
  float sfFbm(vec2 p) {
    float s = 0.0, a = 0.55;
    const mat2 RT = mat2(0.8, -0.6, 0.6, 0.8); // (chaque octave tournée : pas de grille visible)
    for (int i = 0; i < 3; i++) { s += a * sfNoise(p); p = RT * p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
    return s / 0.9625;
  }
`;
const SMOKE_COLOR = '#d6d1c6';
const SMOKE_GLOW = '#2e2c27'; // un rien de lumière propre : jamais un trou noir

export function createSmokeFlow({ time, layers = 4 }) {
  const cache = new Map();
  // Matériau d'une couche : h = hauteur relative (0 au fond, 1 en surface).
  function layerMat(h, dens) {
    const key = h.toFixed(3) + '|' + dens.toFixed(3);
    if (cache.has(key)) return cache.get(key);
    const m = new THREE.MeshStandardMaterial({ color: SMOKE_COLOR, emissive: SMOKE_GLOW, roughness: 1, metalness: 0, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uSfT = time; sh.uniforms.uSfH = { value: h }; sh.uniforms.uSfD = { value: dens };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aFlow; varying vec2 vSfFlow; varying vec3 vSfWP;')
        .replace('#include <project_vertex>', 'vSfFlow = aFlow; vSfWP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\n#include <project_vertex>');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uSfT, uSfH, uSfD; varying vec2 vSfFlow; varying vec3 vSfWP;\n${NOISE}`)
        .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
        {
          vec2 fl = vSfFlow, p = vSfWP.xz * 1.35 + vec2(uSfH * 5.3, uSfH * 2.1);
          float n1 = sfFbm(p - fl * uSfT * 1.25);
          float n2 = sfFbm(p * 2.2 + 3.7 - fl * uSfT * 2.1 + vec2(uSfT * 0.04, -uSfT * 0.03));
          float d = n1 * 0.68 + n2 * 0.42;
          float a = smoothstep(0.3 + 0.26 * uSfH, 0.95, d);
          diffuseColor.a *= a * uSfD;
        }`);
    };
    m.customProgramCacheKey = () => 'inga-smoke-flow';
    cache.set(key, m);
    return m;
  }
  // Une nappe : geo plate (plan XZ, à y = 0, centrée en x, z), couches de y0
  // à y1. flow(xMonde, zMonde) → [fx, fz] en m/s.
  function sheet(geo, { x = 0, z = 0, y0, y1, flow, dens = 1, n = layers }) {
    const g = geo.index ? geo : geo;
    const P = g.attributes.position, F = new Float32Array(P.count * 2);
    for (let i = 0; i < P.count; i++) { const f = flow(P.getX(i) + x, P.getZ(i) + z); F[i * 2] = f[0]; F[i * 2 + 1] = f[1]; }
    g.setAttribute('aFlow', new THREE.BufferAttribute(F, 2));
    const grp = new THREE.Group();
    for (let k = 0; k < n; k++) {
      const h = n === 1 ? 0.5 : k / (n - 1);
      // plus dense au fond, plus léger et plus effiloché en surface
      const m = new THREE.Mesh(g, layerMat(h, Math.min(1, dens * (0.85 - 0.35 * h) * Math.sqrt(4 / n))));
      m.position.set(x, y0 + (y1 - y0) * h, z);
      m.renderOrder = 1 + k * 0.01;
      grp.add(m);
    }
    return grp;
  }
  // Matériau d'une chute (uv.y : 1 en haut, 0 en bas).
  let fallMat = null;
  function fallMaterial() {
    if (fallMat) return fallMat;
    fallMat = new THREE.MeshStandardMaterial({ color: SMOKE_COLOR, emissive: SMOKE_GLOW, roughness: 1, metalness: 0, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    fallMat.onBeforeCompile = (sh) => {
      sh.uniforms.uSfT = time;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aFall; attribute vec2 aFallUv; varying vec3 vSfFall; varying vec2 vSfFUv;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvSfFall = aFall; vSfFUv = aFallUv;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uSfT; varying vec3 vSfFall; varying vec2 vSfFUv;\n${NOISE}`)
        .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
        {
          // vSfFall : x = position en travers (m), y = chute parcourue (m), z = graine
          float s = max(vSfFall.y, 0.0), tf = sqrt(2.0 * s / 9.8);
          vec2 q = vec2(vSfFall.x * 2.6 + vSfFall.z, tf * 5.5 - uSfT * 1.6);
          float n = sfFbm(q) * 0.7 + sfFbm(q * 2.3 + vec2(4.1, -uSfT * 0.9)) * 0.4;
          float a = smoothstep(0.26, 0.82, n);
          diffuseColor.a *= a * 0.9 * smoothstep(0.0, 0.3, vSfFUv.x) * smoothstep(1.0, 0.7, vSfFUv.x) * smoothstep(0.0, 0.07, vSfFUv.y) * smoothstep(1.0, 0.88, vSfFUv.y);
        }`);
    };
    fallMat.customProgramCacheKey = () => 'inga-smoke-fall';
    return fallMat;
  }
  // Une chute : la nappe passe la lèvre et tombe (parabole) de top à bottom.
  // dir : sens horizontal de sortie (+1 / −1 le long de z).
  function spillFall({ x, z, dir, width, top, bottom, v0 = 0.25 }) {
    const drop = top - bottom, T = Math.sqrt(2 * drop / 9.8), nu = 6, nv = 12;
    const g = new THREE.PlaneGeometry(1, 1, nu, nv), P = g.attributes.position, U = g.attributes.uv;
    const A = new Float32Array(P.count * 3);
    for (let i = 0; i < P.count; i++) {
      const v = 1 - U.getY(i), t = v * T, y = -0.5 * 9.8 * t * t;
      const w = width * (1 + 0.7 * v * v); // elle s'étale en tombant
      const xx = (U.getX(i) - 0.5) * w;
      P.setXYZ(i, xx, y, dir * (v0 * t + 0.05 * v * v));
      A[i * 3] = xx; A[i * 3 + 1] = -y; A[i * 3 + 2] = x * 0.37;
    }
    g.setAttribute('aFall', new THREE.BufferAttribute(A, 3));
    g.setAttribute('aFallUv', fallUv(U));
    const m = new THREE.Mesh(g, fallMaterial());
    m.position.set(x, top, z); m.renderOrder = 2;
    return m;
  }
  // Une colonne qui tombe du plafond (salle) : deux nappes tournées vers le
  // regard (autour de l'axe vertical), qui s'amincissent en accélérant puis
  // s'évasent en touchant la piscine.
  function ceilingFall({ x, z, top, bottom, width = 0.6 }) {
    const drop = top - bottom, grp = new THREE.Group();
    for (const [seed, off] of [[0.0, 0], [7.3, 0.06]]) {
      const g = new THREE.PlaneGeometry(1, 1, 6, 24), P = g.attributes.position, U = g.attributes.uv;
      const A = new Float32Array(P.count * 3);
      for (let i = 0; i < P.count; i++) {
        const v = 1 - U.getY(i), s = v * drop;
        // s'amincit en accélérant, s'évase au pied (impact)
        const w = width * (1 - 0.35 * Math.sqrt(v)) + Math.max(0, (v - 0.82) / 0.18) ** 2 * 1.4;
        const xx = (U.getX(i) - 0.5) * w;
        P.setXYZ(i, xx, -s, off);
        A[i * 3] = xx; A[i * 3 + 1] = s; A[i * 3 + 2] = seed;
      }
      g.setAttribute('aFall', new THREE.BufferAttribute(A, 3));
      g.setAttribute('aFallUv', fallUv(U));
      const m = new THREE.Mesh(g, fallMaterial());
      m.renderOrder = 2;
      grp.add(m);
    }
    grp.position.set(x, top, z);
    grp.userData.face = (camPos) => { grp.rotation.y = Math.atan2(camPos.x - x, camPos.z - z); };
    return grp;
  }
  // (en travers 0..1, et de haut en bas : 1 en haut, 0 en bas)
  const fallUv = (U) => { const a = new Float32Array(U.count * 2); for (let i = 0; i < U.count; i++) { a[i * 2] = U.getX(i); a[i * 2 + 1] = U.getY(i); } return new THREE.BufferAttribute(a, 2); };
  return { sheet, spillFall, ceilingFall, layerMat };
}
