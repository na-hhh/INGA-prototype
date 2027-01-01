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

// ---- Fumée EN VOLUME (lancer de rayons) ----------------------------------
// Chaque ruisseau, piscine ou colonne est une boîte : on y avance le long du
// rayon de l'œil (8 à 16 pas), on lit un bruit 3D emporté par le courant, et
// on accumule la fumée — une seule couche à l'écran (pas d'empilement), donc
// légère. Lourde : dense au fond, effilochée en surface, éclairée par-dessus.
// Le bruit vient d'une petite texture 3D (32³, répétable) calculée une fois.
let _noise3 = null;
function noiseTexture3D() {
  if (_noise3) return _noise3;
  const N = 32, data = new Uint8Array(N * N * N);
  const lattice = (P, seed) => { const a = new Float32Array(P * P * P); let s = seed; for (let i = 0; i < a.length; i++) { s = (s * 16807) % 2147483647; a[i] = s / 2147483647; } return a; };
  const octs = [[4, lattice(4, 7), 0.5], [8, lattice(8, 1234), 0.3], [16, lattice(16, 98765), 0.2]];
  const sm = (t) => t * t * (3 - 2 * t);
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = 0;
    for (const [P, L, w] of octs) {
      const fx = x / N * P, fy = y / N * P, fz = z / N * P;
      const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz), tx = sm(fx - ix), ty = sm(fy - iy), tz = sm(fz - iz);
      const g = (i, j, k) => L[((i % P) * P + (j % P)) * P + (k % P)];
      const l = (a, b, t) => a + (b - a) * t;
      v += w * l(l(l(g(ix, iy, iz), g(ix + 1, iy, iz), tx), l(g(ix, iy + 1, iz), g(ix + 1, iy + 1, iz), tx), ty),
                 l(l(g(ix, iy, iz + 1), g(ix + 1, iy, iz + 1), tx), l(g(ix, iy + 1, iz + 1), g(ix + 1, iy + 1, iz + 1), tx), ty), tz);
    }
    data[(z * N + y) * N + x] = Math.round(v * 255);
  }
  const t = new THREE.Data3DTexture(data, N, N, N);
  t.format = THREE.RedFormat; t.type = THREE.UnsignedByteType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.needsUpdate = true;
  _noise3 = t;
  return t;
}
const VOL_VERT = `
  varying vec3 vWP;
  void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const WK = 12;
const volFrag = (steps, column) => `
  precision highp float; precision highp sampler3D;
  #define WK ${WK}
  uniform sampler3D uN; uniform float uT, uDens, uLum;
  uniform vec3 uMin, uMax; uniform vec2 uFlow; uniform vec3 uSwirl; // (centre x, centre z, vitesse angulaire)
  uniform vec3 uCol;
  // Le visiteur (comme le corps du domaine FUMÉE) : pieds (x, y, z) et
  // vitesse (x, z), intensité ; et son sillage : 6 tourbillons laissés en
  // marchant (x, z, force, angle de rotation, qui décroît avec l'âge).
  uniform vec4 uBody; uniform vec2 uBodyV; uniform vec4 uWk[WK];
  // Bacs : la fumée chassée par le visiteur déborde. uPool : emprise du bac
  // (x0, z0, x1, z1) ; uFlr : (sol autour, haut de la margelle) ; uSpill :
  // 0…1, combien déborde en ce moment ; uIMin/uIMax : la boîte du bac seul
  // (uMin/uMax l'entourent d'une marge où la fumée se dépose au sol).
  uniform vec4 uPool; uniform vec2 uFlr; uniform float uSpill, uSpM; uniform vec3 uIMin, uIMax;
  varying vec3 vWP;
    void main() {
    vec3 ro = cameraPosition, rd = normalize(vWP - ro), inv = 1.0 / rd;
    // (personne dans le bac : on ne parcourt que le bac, pas sa marge)
    vec3 bmn = uSpill < 0.005 ? uIMin : uMin, bmx = uSpill < 0.005 ? uIMax : uMax;
    vec3 a = (bmn - ro) * inv, b = (bmx - ro) * inv;
    float t0 = max(max(min(a.x, b.x), min(a.y, b.y)), min(a.z, b.z));
    float t1 = min(min(max(a.x, b.x), max(a.y, b.y)), max(a.z, b.z));
    t0 = max(t0, 0.0);
    if (t1 <= t0) discard;
    const int N = ${steps};
    float dt = (t1 - t0) / float(N), j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float T = 1.0; vec3 col = vec3(0.0);
    vec3 sz = uIMax - uIMin;
    vec2 pc = ( uPool.xy + uPool.zw ) * 0.5;
    // Sous le sol, on ne voit le bac que par son ouverture : un rayon qui
    // passe le niveau du sol hors de l'emprise du bac est dans le béton.
    float tF = ro.y > uFlr.x && rd.y < 0.0 ? (uFlr.x - ro.y) / rd.y : -1.0;
    vec2 xF = ro.xz + rd.xz * tF;
    bool under = tF > 0.0 && (xF.x < uPool.x || xF.x > uPool.z || xF.y < uPool.y || xF.y > uPool.w);
    for (int i = 0; i < N; i++) {
      vec3 p = ro + rd * (t0 + (float(i) + j) * dt);
      if (under && p.y < uFlr.x) break;
      float h = clamp((p.y - uIMin.y) / sz.y, 0.0, 1.0);
      vec3 q = p;
      float d, sh = 1.0; // (sh : lumière reçue d'en haut, 1 = pleine)
      ${column ? `
      // colonne qui tombe : la fumée parcourt s = ½·g·t² ; le bruit est lu en
      // t = √(2s/g) (il s'étire et accélère vers le bas), la colonne
      // s'amincit puis s'évase au pied.
      float s = uMax.y - p.y, v = s / sz.y, tf = sqrt(2.0 * max(s, 0.0) / 9.8);
      vec2 c = vec2(uSwirl.x, uSwirl.y), r2 = p.xz - c;
      float R = uSwirl.z * (1.0 - 0.35 * sqrt(v)) + pow(max(0.0, (v - 0.8) / 0.2), 2.0) * 0.9;
      vec3 qn = vec3(r2.x * 1.8, tf * 4.5 - uT * 1.3, r2.y * 1.8);
      float n = texture(uN, qn * 0.25).r * 0.65 + texture(uN, qn * 0.6 + 0.37).r * 0.35;
      d = smoothstep(R, R * 0.3, length(r2) * (0.75 + 0.5 * n)) * smoothstep(0.25, 0.6, n);
      ` : `
      vec2 dd = max(max(uPool.xy - p.xz, p.xz - uPool.zw), 0.0);
      float e = length(dd);
      if (e > 0.0) {
        // HORS DU BAC : la fumée chassée par-dessus la margelle se dépose au
        // sol en nappe basse, s'écoule vers l'extérieur — surtout du côté
        // opposé au visiteur — et s'efface en s'éloignant.
        float hh = p.y - uFlr.x;
        if (hh < 0.0 || uSpill < 0.005) { d = 0.0; }
        else {
          vec2 od = normalize(p.xz - pc + 1e-4);
          float thick = mix(max(uFlr.y - uFlr.x, 0.0) + 0.14, 0.04, smoothstep(0.0, uSpM, e));
          vec3 qs = vec3(p.x, hh * 2.5, p.z) - vec3(od.x, 0.0, od.y) * uT * 0.32;
          float ns = texture(uN, qs * 0.8 + vec3(0.0, -uT * 0.06, 0.0)).r * 0.6 + texture(uN, qs * 2.1 + 0.5).r * 0.4;
          float sd = 0.5 + 0.5 * dot(normalize(p.xz - uBody.xz + 1e-4), od);
          // (épaisseur qui varie d'un endroit à l'autre : pas de dessus droit)
          float th = thick * (0.45 + 1.1 * ns);
          d = uSpill * (0.35 + 0.65 * sd) * exp(-e / (0.35 * uSpM)) * smoothstep(th, 0.0, hh) * smoothstep(0.3, 0.62, ns + 0.12);
          d *= 1.0 - smoothstep(0.7, 1.0, e / uSpM);
          h = clamp(hh / 0.4, 0.0, 1.0) * 0.5;
          sh = mix(0.55, 1.0, clamp(hh / max(th, 1e-3), 0.0, 1.0)); // dessous dans l'ombre, dessus clair
        }
      } else {
      // courant : rotation rigide (piscine) ou translation (ruisseau)
      if (uSwirl.z != 0.0) { vec2 r = p.xz - uSwirl.xy; float an = -uSwirl.z * uT; q.xz = uSwirl.xy + mat2(cos(an), -sin(an), sin(an), cos(an)) * r; }
      else q.xz -= uFlow * uT;
      // Le visiteur dans la fumée : elle s'écarte autour des jambes (un creux
      // qui remonte en bourrelet sur les bords), est entraînée dans le sens
      // de la marche, et tourne en tourbillons alternés dans le sillage, qui
      // se referment en deux ou trois secondes.
      float carve = 0.0, lift = 0.0;
      if (uBody.w > 0.0) {
        float legs = smoothstep(uBody.y - 0.2, uBody.y + 0.02, p.y);
        vec2 r = p.xz - uBody.xz; float r2 = dot(r, r);
        // Le creux s'élargit avec la vitesse et quand on plonge dans un bac ;
        // la fumée est repoussée franchement et monte en bourrelet autour.
        float spd = clamp(length(uBodyV) / 1.6, 0.0, 1.0), R0 = 0.26 + 0.22 * spd + 0.2 * uSpill;
        float rl = sqrt(r2), g = (1.0 - smoothstep(R0, R0 + 0.42, rl)) * uBody.w * legs;
        q.xz -= uBodyV * (0.45 + 0.35 * spd) * exp(-r2 / 0.6) * legs;
        q.xz -= r * 1.25 * g;
        q.y -= g * 0.5 * (1.0 + uSpill); // (le creux aspire la fumée vers le haut : elle bouillonne)
        carve = g;
        lift = smoothstep(R0, R0 + 0.35, rl) * (1.0 - smoothstep(R0 + 0.4, R0 + 1.0, rl)) * uBody.w * legs * (1.0 + 0.9 * uSpill);
        if (legs > 0.0) for (int k = 0; k < WK; k++) {
          vec4 w = uWk[k];
          if (w.z <= 0.0) continue;
          vec2 rr = p.xz - w.xy; float e = exp(-dot(rr, rr) / 0.4) * w.z * legs;
          float an = w.w * e, c = cos(an), sn = sin(an);
          q.xz += mat2(c, -sn, sn, c) * rr - rr;
          carve = max(carve, e * 0.85);
          lift = max(lift, e * 0.6);
        }
      }
      // la fumée se transforme en coulant (au lieu de glisser comme une
      // texture) : la grande forme roule lentement sur elle-même, le détail
      // est déformé par elle et monte/descend à sa propre vitesse
      vec3 qn = q * vec3(0.55, 0.9, 0.55);
      float n0 = texture(uN, qn + vec3(uT * 0.018, -uT * 0.045, -uT * 0.013)).r;
      vec3 qd = qn * 2.3 + vec3(0.31, 0.0, 0.17) + (n0 - 0.5) * 0.75 + vec3(-uT * 0.032, uT * 0.07, uT * 0.027);
      float n1 = texture(uN, qd).r;
      // (un troisième niveau de détail, fin et rapide : des volutes qui se défont)
      float n = n0 * 0.55 + n1 * 0.3 + texture(uN, qd * 2.6 + (n1 - 0.5) * 0.5 + vec3(uT * 0.05, uT * 0.09, -uT * 0.04)).r * 0.15;
      // lourde : pleine au fond, déchirée en surface
      // (le bourrelet ne monte pas jusqu'au plafond de la boîte)
      lift *= 1.0 - smoothstep(0.3, 0.75, h);
      // Le dessus de la nappe n'est pas plat : de grands dômes gonflent et
      // retombent lentement (un bruit à grande échelle qui évolue), la fumée
      // monte en tas ici, se creuse là.
      float heap = texture(uN, vec3(q.x * 0.16 + uT * 0.006, uT * 0.018, q.z * 0.16 - uT * 0.004)).r;
      // (et des dômes plus petits, plus rapides, sur les grands)
      float heap2 = texture(uN, vec3(q.x * 0.45 - uT * 0.012, uT * 0.035 + 0.5, q.z * 0.45 + uT * 0.01)).r;
      float top = clamp(0.36 + 0.46 * smoothstep(0.3, 0.75, heap) + 0.36 * (heap2 - 0.5), 0.2, 0.95);
      d = smoothstep(0.36, 0.7, n + (top - h + 0.6 * lift) * 0.9) * (1.0 - carve);
      // Du volume : chaque point regarde la fumée juste au-dessus de lui (un
      // peu vers la lumière) ; s'il y en a, il est dans son ombre — cœurs et
      // creux gris bleuté, dessus clairs.
      // (lumière un peu de biais : les flancs des dômes tournés vers elle s'éclairent)
      vec3 qs = (q + vec3(0.14, 0.13, 0.08)) * vec3(0.55, 0.9, 0.55) + vec3(uT * 0.018, -uT * 0.045, -uT * 0.013);
      float ds = smoothstep(0.36, 0.7, texture(uN, qs).r + (top - h - 0.13 / sz.y) * 0.9);
      sh = exp(-ds * 2.6);
      // Jamais de boîte visible : le dessus s'effiloche (pas de plafond plat),
      // et au-dessus du sol (bassins qui débordent) les bords s'estompent en
      // arrondi. Sous le sol, pas de fondu sur les côtés : là où deux boîtes
      // se touchent (entrée et canal, rigoles et bassin), il laissait une
      // bande transparente — et les parois de béton les cachent.
      d *= 1.0 - smoothstep(0.85, 1.0, h);
      vec2 eb = min(p.xz - uIMin.xz, uIMax.xz - p.xz);
      float ab = smoothstep(-0.02, 0.12, p.y) * (1.0 - 0.8 * uSpill); // (qui déborde : plus de fondu au bord)
      // (au-dessus du sol, un dôme arrondi : plus on monte, plus il rentre)
      d *= mix(1.0, smoothstep(0.0, 0.6, min(eb.x, eb.y) - 1.4 * max(p.y, 0.0)), ab);
      }
      `}
      d *= uDens;
      float al = 1.0 - exp(-d * dt * 6.6);
      // éclairée par-dessus : la lumière du ciel partout, celle d'en haut
      // seulement là où rien ne lui fait d'ombre ; l'ombre est froide, la
      // lumière tiède ; un rien de lumière propre
      float li = uLum * (0.3 + 0.8 * sh) * (0.72 + 0.42 * h) + 0.06;
      vec3 tint = mix(vec3(0.72, 0.77, 0.86), vec3(1.0, 0.98, 0.95), sh);
      col += T * al * li * uCol * tint;
      T *= 1.0 - al;
      if (T < 0.03) break;
    }
    if (T > 0.995) discard;
    gl_FragColor = vec4(col, 1.0 - T);
  }`;
export function createSmokeFlow({ time, layers = 4, steps = 12 }) {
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
  // axis 'x' : la nappe sort le long de x (dir = ±1) au lieu de z.
  function spillFall({ x, z, dir, width, top, bottom, v0 = 0.25, axis = 'z' }) {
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
    if (axis === 'x') m.rotation.y = Math.PI / 2; // (z local → x monde)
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
  // Boîte de fumée [x0,x1] × [y0,y1] × [z0,z1] (monde, alignée sur les axes).
  const lum = { value: 1 };
  // ---- Le visiteur et son sillage (partagés par toutes les boîtes) ----
  const bodyU = { value: new THREE.Vector4(0, -99, 0, 0) }, bodyVU = { value: new THREE.Vector2() };
  const wakeU = { value: Array.from({ length: WK }, () => new THREE.Vector4(0, 0, 0, 0)) };
  const wake = Array.from({ length: WK }, () => ({ x: 0, z: 0, k: 0, age: 99, spin: 1 }));
  const last = new THREE.Vector3(), lastDrop = new THREE.Vector3(), vel = new THREE.Vector2();
  let has = false, flip = 1;
  // feet : position des pieds (monde) ; on = le visiteur marche (pas en vol libre).
  function body(feet, dt, on = true) {
    if (!has || feet.distanceToSquared(last) > 4) { last.copy(feet); lastDrop.copy(feet); has = true; vel.set(0, 0); }
    const idt = 1 / Math.max(dt, 1e-3), a = 1 - Math.exp(-dt * 4);
    vel.x += ((feet.x - last.x) * idt - vel.x) * a; vel.y += ((feet.z - last.z) * idt - vel.y) * a;
    last.copy(feet);
    const sp = vel.length();
    bodyU.value.set(feet.x, feet.y, feet.z, on ? 1 : 0); bodyVU.value.copy(vel);
    // un tourbillon tous les 45 cm (12 places : un tourbillon est éteint avant
    // d'être réutilisé, plus de « pop »), de sens alterné (allée de von Kármán)
    if (on && Math.hypot(feet.x - lastDrop.x, feet.z - lastDrop.z) > 0.45) {
      const w = wake.reduce((o, c) => (c.age > o.age ? c : o));
      w.x = feet.x - vel.x * 0.12; w.z = feet.z - vel.y * 0.12; w.k = Math.min(1, sp / 1.4); w.age = 0; w.spin = (flip = -flip);
      lastDrop.copy(feet);
    }
    // Dans un bac : la fumée déborde (vite quand on plonge ou qu'on y bouge,
    // puis elle retombe et s'efface en quelques secondes quand on en sort).
    for (const S of spills) {
      const [x0, z0, x1, z1] = S.pool;
      const inside = on && feet.x > x0 - 0.05 && feet.x < x1 + 0.05 && feet.z > z0 - 0.05 && feet.z < z1 + 0.05 && feet.y < S.rim + 0.15;
      const want = inside ? 0.55 + 0.45 * Math.min(1, sp / 1.2) : 0;
      S.v += (want - S.v) * (1 - Math.exp(-dt / (want > S.v ? 0.35 : 2.2)));
      S.m.material.uniforms.uSpill.value = S.v < 0.004 ? 0 : S.v;
    }
    for (let i = 0; i < WK; i++) {
      const w = wake[i]; w.age += dt;
      // naît en douceur (0,25 s), s'éteint en 2 à 3 s
      const k = w.k * Math.exp(-w.age / 1.3) * (1 - Math.exp(-w.age * 12));
      // l'angle monte vite puis se fige : la fumée tourne, ralentit et se referme
      wakeU.value[i].set(w.x, w.z, k < 0.01 ? 0 : k, w.spin * 3.0 * (1 - Math.exp(-w.age * 2.5)));
    }
  }
  const volMat = (o, column) => {
    const m = new THREE.ShaderMaterial({
      uniforms: {
        uN: { value: noiseTexture3D() }, uT: time, uDens: { value: o.dens ?? 1 }, uLum: lum,
        uMin: { value: new THREE.Vector3(o.x0, o.y0, o.z0) }, uMax: { value: new THREE.Vector3(o.x1, o.y1, o.z1) },
        uFlow: { value: new THREE.Vector2(...(o.flow || [0, 0])) }, uSwirl: { value: new THREE.Vector3(...(o.swirl || [0, 0, 0])) },
        uCol: { value: new THREE.Color(SMOKE_COLOR) },
        uBody: bodyU, uBodyV: bodyVU, uWk: wakeU,
        uPool: { value: new THREE.Vector4(...(o.pool || [o.x0, o.z0, o.x1, o.z1])) },
        uFlr: { value: new THREE.Vector2(o.floor ?? -1e4, o.rim ?? -1e4) }, uSpill: { value: 0 }, uSpM: { value: o.margin || 1 },
        uIMin: { value: new THREE.Vector3(...(o.inner ? o.inner[0] : [o.x0, o.y0, o.z0])) }, uIMax: { value: new THREE.Vector3(...(o.inner ? o.inner[1] : [o.x1, o.y1, o.z1])) },
      },
      vertexShader: VOL_VERT, fragmentShader: volFrag(steps, column),
      transparent: true, depthWrite: false, side: THREE.FrontSide, premultipliedAlpha: true, fog: false,
    });
    return m;
  };
  // Les bacs où l'on peut plonger (o.spill = { floor, rim, margin }) : leur
  // boîte s'étend d'une marge autour, où la fumée chassée se dépose.
  const spills = [];
  function volume(o) {
    if (o.spill) {
      const M = o.spill.margin ?? 1, fl = o.spill.floor ?? 0, rim = o.spill.rim ?? fl;
      const inner = [[o.x0, o.y0, o.z0], [o.x1, o.y1, o.z1]];
      o = { ...o, pool: [o.x0, o.z0, o.x1, o.z1], inner, floor: fl, rim, margin: M,
        x0: o.x0 - M, x1: o.x1 + M, z0: o.z0 - M, z1: o.z1 + M, y1: Math.max(o.y1, rim + 0.35) };
      const g = new THREE.BoxGeometry(o.x1 - o.x0, o.y1 - o.y0, o.z1 - o.z0).translate((o.x0 + o.x1) / 2, (o.y0 + o.y1) / 2, (o.z0 + o.z1) / 2);
      const m = new THREE.Mesh(g, volMat(o, false)); m.renderOrder = 1; m.frustumCulled = true;
      spills.push({ m, pool: o.pool, rim, v: 0 });
      return m;
    }
    const g = new THREE.BoxGeometry(o.x1 - o.x0, o.y1 - o.y0, o.z1 - o.z0).translate((o.x0 + o.x1) / 2, (o.y0 + o.y1) / 2, (o.z0 + o.z1) / 2);
    const m = new THREE.Mesh(g, volMat(o, false)); m.renderOrder = 1; m.frustumCulled = true;
    return m;
  }
  function column({ x, z, top, bottom, width = 0.6, dens = 1.6 }) {
    const R = width + 1.0;
    const g = new THREE.BoxGeometry(2 * R, top - bottom, 2 * R).translate(x, (top + bottom) / 2, z);
    const m = new THREE.Mesh(g, volMat({ x0: x - R, x1: x + R, y0: bottom, y1: top, z0: z - R, z1: z + R, swirl: [x, z, width], dens }, true));
    m.renderOrder = 2;
    return m;
  }
  return { sheet, spillFall, ceilingFall, layerMat, volume, column, lum, body };
}
