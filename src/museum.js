// ---- MUSÉE : une architecture organique ----------------------------------------
// Le plan du musée n'est pas dessiné : une moisissure le fait pousser
// (slime.js). On pose de la nourriture au centre (l'atrium) et là où seront
// les salles ; les agents relient ces points par un réseau de veines. Les
// veines deviennent les couloirs, le reste la masse de béton : des murs
// courbes extrudés le long du contour, à hauteur variable. Une seconde
// culture, plus fine, donne la résille du toit ; un oculus s'ouvre au-dessus
// de chaque salle.
//
// Chaque salle a sa raison : une PORTE vers un autre niveau, ou des TABLEAUX
// encadrés — on s'approche, on les ouvre, on les met en plein écran, on joue.
//
// opts: THREE, scene, at (Vector3), seed, lite, wallMat, floorMat, roofMat, box(w,h,d),
//       doors: [{ id, name }], paintings: [{ title, sub, src?, slime? }],
//       onDoor(id), onOpen(), onClose()
import { createSlime, blurField, mulberry } from './slime.js';

const SIZE = 96;        // côté du plan (m)
const N = 256;          // cellules par côté
const CELL = SIZE / N;
const DISC = 43.5;      // rayon du bâtiment (m)
const RING = 29;        // rayon du cercle des salles
const ROOF_Y = 7.7;

export function createMuseum(opts) {
  const { THREE, scene, at } = opts;
  const root = new THREE.Group();      // tout le musée
  const walkRoot = new THREE.Group();  // ce sur quoi l'on marche et bute
  root.add(walkRoot);
  root.visible = false;
  scene.add(root);
  const M = { root, walkRoot, built: false, spawn: new THREE.Vector3(at.x, at.y + 1.58, at.z + 4.5), ensure, update, near: () => near, use, isFocused: () => focused, closePainting, plan: null, debugSpots: () => spots.map((s) => ({ type: s.type, name: s.name, x: s.pos.x, z: s.pos.z })) };
  const spots = []; // ce avec quoi l'on interagit : portes et tableaux
  let near = null, focused = false;

  // Grille → monde.
  const wx = (i) => at.x + (i / N - 0.5) * SIZE;
  const wz = (j) => at.z + (j / N - 0.5) * SIZE;
  const gi = (x) => (x / SIZE + 0.5) * N; // mètres (locaux) → cellules
  // Hauteur du haut des murs : de longues ondulations.
  const topY = (x, z) => 5.5 + 1.25 * Math.sin(x * 0.085 + 1.1) * Math.cos(z * 0.07 - 0.4) + 0.55 * Math.sin((x + z) * 0.19);

  // ---- Contour d'un champ (carrés marchants) ----
  // poly(points) pour la partie « dedans » de chaque cellule, seg(a, b) pour
  // le bord. Points en cellules (fractionnaires).
  function contour(F, thr, poly, seg, keep) {
    const pts = [], cross = [];
    const CX = [0, 1, 1, 0], CY = [0, 0, 1, 1];
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      if (keep && !keep(i, j)) continue;
      const v = [F[j * N + i], F[j * N + i + 1], F[(j + 1) * N + i + 1], F[(j + 1) * N + i]];
      const inside = (v[0] >= thr) + (v[1] >= thr) + (v[2] >= thr) + (v[3] >= thr);
      if (!inside) continue;
      if (inside === 4) { poly([[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]]); continue; }
      pts.length = 0; cross.length = 0;
      for (let c = 0; c < 4; c++) {
        const d = (c + 1) & 3;
        const a = v[c], b = v[d];
        if (a >= thr) pts.push([i + CX[c], j + CY[c]]);
        if ((a >= thr) !== (b >= thr)) {
          const t = (thr - a) / (b - a);
          const p = [i + CX[c] + (CX[d] - CX[c]) * t, j + CY[c] + (CY[d] - CY[c]) * t];
          pts.push(p); cross.push(p);
        }
      }
      if (pts.length >= 3) poly(pts.slice());
      for (let k = 0; k + 1 < cross.length; k += 2) seg(cross[k], cross[k + 1]);
    }
  }
  const sample = (F, x, y) => F[Math.min(N - 1, Math.max(0, Math.round(y))) * N + Math.min(N - 1, Math.max(0, Math.round(x)))];
  const grad = (F, x, y, out) => { out[0] = sample(F, x + 1, y) - sample(F, x - 1, y); out[1] = sample(F, x, y + 1) - sample(F, x, y - 1); return out; };

  function mesh(pos, nor, uv, mat, cast = true) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const m = new THREE.Mesh(g, mat);
    m.castShadow = cast; m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    return m;
  }
  const UVK = 0.4;

  // ---- Le plan : la culture de moisissure ----
  function growPlan(rooms) {
    const rnd = mulberry(opts.seed * 31 + 7);
    const mask = new Uint8Array(N * N);
    const rc = DISC / CELL, c0 = N / 2;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) mask[j * N + i] = Math.hypot(i - c0, j - c0) < rc ? 1 : 0;
    const sim = createSlime({
      w: N, h: N, agents: opts.lite ? 16000 : 26000, seed: opts.seed, mask,
      sensorAngle: 0.5, sensorDist: 11, turn: 0.5, deposit: 0.5, decay: 0.9, diffuse: 0.7,
      spawn: (i, r) => { const a = r() * 6.2832, d = Math.sqrt(r()) * rc * 0.97; return [c0 + Math.cos(a) * d, c0 + Math.sin(a) * d, r() * 6.2832]; },
    });
    // Nourriture : l'atrium et les salles. Un premier filet de trace les relie
    // (un chemin qui serpente), et les salles voisines entre elles : la
    // moisissure le renforce, le déplace, y ajoute ses propres veines.
    sim.feed(c0, c0, 9, 0.35);
    const paths = [];
    rooms.forEach((r, k) => {
      sim.feed(gi(r.x), gi(r.z), 7, 0.35);
      const path = [];
      const len = Math.hypot(r.x, r.z), px = -r.z / len, pz = r.x / len;
      const amp = 2.2 + rnd() * 2.6, ph = rnd() * 6.2832, waves = 1 + Math.floor(rnd() * 2);
      for (let s = 0; s <= 60; s++) {
        const t = s / 60, off = Math.sin(t * Math.PI) * Math.sin(t * Math.PI * waves + ph) * amp;
        path.push([r.x * t + px * off, r.z * t + pz * off]);
      }
      paths.push(path);
      for (const [x, z] of path) sim.deposit(gi(x), gi(z), 4, 1.2);
      const nx = rooms[(k + 1) % rooms.length];
      for (let s = 0; s <= 40; s++) {
        const t = s / 40, bulge = 1 + Math.sin(t * Math.PI) * 0.16;
        sim.deposit(gi((r.x + (nx.x - r.x) * t) * bulge), gi((r.z + (nx.z - r.z) * t) * bulge), 3, 0.9);
      }
    });
    for (let s = 0; s < (opts.lite ? 190 : 260); s++) sim.step();
    const T = blurField(Float32Array.from(sim.trail), N, N, 3, 2);
    // Seuil : les veines les plus fortes occupent environ un quart du disque.
    const inDisc = [];
    for (let k = 0; k < N * N; k += 3) if (mask[k]) inDisc.push(T[k]);
    inDisc.sort((a, b) => a - b);
    const thr = inDisc[Math.floor(inDisc.length * 0.76)] || 1;
    // V : le vide. V ≥ 1 : on marche ; V < 1 : béton.
    const V = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i, x = (i / N - 0.5) * SIZE, z = (j / N - 0.5) * SIZE;
      let v = T[k] / thr;
      const veins = v;
      const room = (cx, cz, R) => { const d = Math.hypot(x - cx, z - cz); if (d < R + 3) v = Math.max(v, 1 + (R - d) / 2.4 + 0.3 * (veins - 0.7)); };
      room(0, 0, 8.2);
      for (const r of rooms) room(r.x, r.z, r.R);
      const d = Math.hypot(x, z);
      v = Math.min(v, (DISC - 1.5 - d) / 1.6 + 1); // le mur d'enceinte
      V[k] = v;
    }
    // Les chemins garantis : un couloir d'au moins 2,6 m de l'atrium à chaque salle.
    for (const path of paths) for (const [x, z] of path) {
      const ci = gi(x), cj = gi(z), R = 1.3 / CELL;
      for (let j = Math.floor(cj - R - 2); j <= cj + R + 2; j++) for (let i = Math.floor(ci - R - 2); i <= ci + R + 2; i++) {
        if (i < 0 || j < 0 || i >= N || j >= N) continue;
        const dd = Math.hypot(i - ci, j - cj) / R;
        V[j * N + i] = Math.max(V[j * N + i], 1 + (1 - dd) * 0.9);
      }
    }
    // On ne garde que le vide que l'on peut atteindre depuis l'atrium.
    const seen = new Uint8Array(N * N), stack = [Math.floor(c0) * N + Math.floor(c0)];
    seen[stack[0]] = 1;
    while (stack.length) {
      const k = stack.pop(), i = k % N, j = (k - i) / N;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue;
        const kk = jj * N + ii;
        if (!seen[kk] && V[kk] >= 1) { seen[kk] = 1; stack.push(kk); }
      }
    }
    for (let k = 0; k < N * N; k++) { if (V[k] >= 1 && !seen[k]) V[k] = 0.6; V[k] = Math.min(2, Math.max(0, V[k])); }
    blurField(V, N, N, 1, 1); // arrondit les angles du contour
    return { V, T, thr };
  }

  // ---- Le toit : une résille, seconde culture plus fine ----
  function growRoof(rooms) {
    const c0 = N / 2, rc = (DISC + 1.5) / CELL;
    const sim = createSlime({
      w: N, h: N, agents: opts.lite ? 14000 : 24000, seed: opts.seed + 101,
      sensorAngle: 0.6, sensorDist: 10, turn: 0.55, deposit: 0.5, decay: 0.88, diffuse: 0.55,
      spawn: (i, r) => { const a = r() * 6.2832, d = Math.sqrt(r()) * rc; return [c0 + Math.cos(a) * d, c0 + Math.sin(a) * d, a + Math.PI]; },
    });
    for (let s = 0; s < (opts.lite ? 120 : 170); s++) sim.step();
    const R = blurField(Float32Array.from(sim.trail), N, N, 2, 1);
    const vals = []; // dans le disque seulement : dehors, il n'y a pas de trace
    for (let k = 0; k < N * N; k += 3) if (Math.hypot((k % N) - c0, Math.floor(k / N) - c0) < rc * 0.95) vals.push(R[k]);
    vals.sort((a, b) => a - b);
    const thr = vals[Math.floor(vals.length * 0.62)] || 1;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i, x = (i / N - 0.5) * SIZE, z = (j / N - 0.5) * SIZE;
      let v = R[k] / thr;
      // Un oculus au-dessus de l'atrium et de chaque salle ; rien hors du bâtiment.
      const hole = (cx, cz, r) => { const d = Math.hypot(x - cx, z - cz); if (d < r + 1.5) v *= Math.min(1, Math.max(0, (d - r) / 1.5)); };
      hole(0, 0, 4.2);
      for (const r of rooms) hole(r.x, r.z, r.R * 0.5);
      const d = Math.hypot(x, z);
      if (d > DISC) v *= Math.max(0, 1 - (d - DISC) / 1.5);
      R[k] = v;
    }
    return R;
  }

  function buildStructure(V, roof) {
    const g2 = [0, 0];
    // Sol : une seule dalle.
    {
      const h = SIZE / 2, y = at.y;
      const pos = [at.x - h, y, at.z - h, at.x - h, y, at.z + h, at.x + h, y, at.z + h, at.x - h, y, at.z - h, at.x + h, y, at.z + h, at.x + h, y, at.z - h];
      const uv = [];
      for (let k = 0; k < 6; k++) uv.push(pos[k * 3] * UVK, pos[k * 3 + 2] * UVK);
      walkRoot.add(mesh(pos, [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], uv, opts.floorMat, false));
    }
    // Béton : F = 1 − V ; dedans = masse. Dessus des murs et parements.
    const F = new Float32Array(N * N);
    for (let k = 0; k < N * N; k++) F[k] = 1 - V[k];
    const cp = [], cn = [], cu = [], wp = [], wn = [], wu = [];
    const rc = (DISC + 1.2) / CELL, c0 = N / 2;
    const keep = (i, j) => Math.hypot(i + 0.5 - c0, j + 0.5 - c0) < rc;
    contour(F, 0, (p) => {
      for (let k = 1; k + 1 < p.length; k++) for (const q of [p[0], p[k + 1], p[k]]) {
        const x = wx(q[0]), z = wz(q[1]);
        cp.push(x, at.y + topY(x - at.x, z - at.z), z); cn.push(0, 1, 0); cu.push(x * UVK, z * UVK);
      }
    }, (a, b) => {
      // Le parement regarde le vide (là où V grandit).
      grad(V, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, g2);
      if (-(b[1] - a[1]) * g2[0] + (b[0] - a[0]) * g2[1] < 0) { const t = a; a = b; b = t; }
      const A = [wx(a[0]), wz(a[1])], B = [wx(b[0]), wz(b[1])];
      const na = grad(V, a[0], a[1], [0, 0]), nb = grad(V, b[0], b[1], [0, 0]);
      const la = Math.hypot(na[0], na[1]) || 1, lb = Math.hypot(nb[0], nb[1]) || 1;
      const ya = at.y + topY(A[0] - at.x, A[1] - at.z), yb = at.y + topY(B[0] - at.x, B[1] - at.z);
      const alongX = Math.abs(na[1]) > Math.abs(na[0]);
      const ua = (alongX ? A[0] : A[1]) * UVK, ub = (alongX ? B[0] : B[1]) * UVK;
      const put = (P, y, n, l, u) => { wp.push(P[0], y, P[1]); wn.push(n[0] / l, 0, n[1] / l); wu.push(u, y * UVK); };
      put(A, at.y, na, la, ua); put(B, at.y, nb, lb, ub); put(B, yb, nb, lb, ub);
      put(A, at.y, na, la, ua); put(B, yb, nb, lb, ub); put(A, ya, na, la, ua);
    }, keep);
    walkRoot.add(mesh(wp, wn, wu, opts.wallMat));
    root.add(mesh(cp, cn, cu, opts.wallMat, false)); // les dessus : vus de loin seulement, on n'y marche pas
    // Résille du toit : dessous et joues (le dessus ne se voit jamais).
    const rp = [], rn = [], ru = [];
    const TH = 0.55;
    contour(roof, 1, (p) => {
      for (let k = 1; k + 1 < p.length; k++) for (const q of [p[0], p[k], p[k + 1]]) {
        const x = wx(q[0]), z = wz(q[1]);
        rp.push(x, at.y + ROOF_Y, z); rn.push(0, -1, 0); ru.push(x * UVK, z * UVK);
      }
    }, (a, b) => {
      grad(roof, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, g2);
      if (-(b[1] - a[1]) * -g2[0] + (b[0] - a[0]) * -g2[1] < 0) { const t = a; a = b; b = t; }
      const A = [wx(a[0]), wz(a[1])], B = [wx(b[0]), wz(b[1])];
      const l = Math.hypot(g2[0], g2[1]) || 1, nx = -g2[0] / l, nz = -g2[1] / l;
      const y0 = at.y + ROOF_Y, y1 = y0 + TH;
      const put = (P, y) => { rp.push(P[0], y, P[1]); rn.push(nx, 0, nz); ru.push((P[0] + P[1]) * UVK, y * UVK); };
      put(A, y0); put(B, y0); put(B, y1); put(A, y0); put(B, y1); put(A, y1);
    }, keep);
    const roofMesh = mesh(rp, rn, ru, opts.roofMat);
    roofMesh.material.shadowSide = THREE.DoubleSide;
    root.add(roofMesh);
  }

  // ---- Portes et tableaux ----
  const inkTex = (draw, w = 1024, h = 256) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  const FONT = 'Inter, "DM Sans", sans-serif';
  const part = (grp, w, h, d, x, y, z, mat = opts.wallMat) => {
    const m = new THREE.Mesh(opts.box(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    grp.add(m);
    return m;
  };
  const freeze = (grp, walk = true) => {
    grp.updateMatrixWorld(true);
    grp.traverse((o) => { o.matrixAutoUpdate = false; });
    (walk ? walkRoot : root).add(grp);
  };
  // Une porte : un portique de béton pris dans le mur, une fente de lumière,
  // le nom du niveau dans le linteau. +z local regarde la salle.
  function addDoor(r, s, idx) {
    const len = Math.hypot(r.x, r.z), ux = r.x / len, uz = r.z / len;
    const grp = new THREE.Group();
    const px = r.x + ux * (r.R - 0.3), pz = r.z + uz * (r.R - 0.3); // l'avant du portique dépasse du mur
    grp.position.set(at.x + px, at.y, at.z + pz);
    grp.rotation.y = Math.atan2(-ux, -uz);
    const PW = 3.2, PH = 5.2, PD = 2.2, OW = 1.5, OH = 3.4, jw = (PW - OW) / 2;
    part(grp, jw, PH, PD, -(OW + jw) / 2, PH / 2, 0);
    part(grp, jw, PH, PD, (OW + jw) / 2, PH / 2, 0);
    part(grp, OW, PH - OH, PD, 0, OH + (PH - OH) / 2, 0);
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(OW, OH), new THREE.MeshBasicMaterial({ color: '#fff1d6', fog: false }));
    glow.position.set(0, OH / 2, PD / 2 - 0.4); // en retrait de 40 cm, devant le mur courbe
    grp.add(glow);
    const label = new THREE.Mesh(new THREE.PlaneGeometry(PW - 0.3, (PW - 0.3) / 4), new THREE.MeshStandardMaterial({
      transparent: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2,
      map: inkTex((g) => {
        g.fillStyle = '#2b302d';
        g.textBaseline = 'middle';
        let px = 150;
        g.font = `800 ${px}px ${FONT}`;
        const w = g.measureText(s.name).width;
        if (w > 940) { px = Math.floor(px * 940 / w); g.font = `800 ${px}px ${FONT}`; }
        g.fillText(s.name, 40, 150);
        g.font = `500 44px ${FONT}`;
        g.fillText(String(idx + 1).padStart(2, '0'), 44, 42);
        g.fillRect(120, 38, 860, 6);
      }),
    }));
    label.position.set(0, OH + 0.6, PD / 2 + 0.004);
    grp.add(label);
    freeze(grp);
    spots.push({ type: 'door', id: s.id, name: s.name, pos: new THREE.Vector3(at.x + px - ux * 1.6, at.y, at.z + pz - uz * 1.6), reach: 2.4 });
  }
  // Une stèle : un voile de béton libre, un tableau encadré sur chaque face.
  const frameMat = new THREE.MeshStandardMaterial({ color: '#2a211b', roughness: 0.55 });
  function addStele(x, z, rotY, front, back) {
    const grp = new THREE.Group();
    grp.position.set(at.x + x, at.y, at.z + z);
    grp.rotation.y = rotY;
    part(grp, 3.6, 3.7, 0.45, 0, 1.85, 0);
    [front, back].forEach((p, side) => {
      if (!p) return;
      const sgn = side ? -1 : 1;
      const fr = part(grp, 2.86, 1.96, 0.09, 0, 1.95, sgn * 0.27, frameMat);
      fr.castShadow = false;
      const pic = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.7), new THREE.MeshStandardMaterial({ map: p.tex, roughness: 0.85 }));
      pic.position.set(0, 1.95, sgn * 0.318);
      if (side) pic.rotation.y = Math.PI;
      grp.add(pic);
      const cartel = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.2), new THREE.MeshStandardMaterial({
        transparent: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2,
        map: inkTex((g) => { g.fillStyle = '#2b302d'; g.textBaseline = 'middle'; g.font = `800 60px ${FONT}`; g.fillText(p.title.toUpperCase(), 8, 44); g.font = `500 38px ${FONT}`; g.fillText(p.sub || '', 8, 112); }, 1024, 160),
      }));
      cartel.position.set(-0.65, 0.72, sgn * 0.229);
      if (side) { cartel.rotation.y = Math.PI; cartel.position.x = 0.65; }
      grp.add(cartel);
      const c = Math.cos(rotY), sn = Math.sin(rotY);
      spots.push({ type: 'painting', name: p.title, painting: p, pos: new THREE.Vector3(at.x + x + sn * sgn * 1.7, at.y, at.z + z + c * sgn * 1.7), reach: 2.1 });
    });
    freeze(grp);
  }
  // L'affiche d'un tableau de plante : une plante tracée à la tortue.
  function plantPoster(p, k) {
    return inkTex((g, w, h) => {
      const rnd = mulberry(k * 977 + 13);
      g.fillStyle = '#e9e6dc'; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#353b37'; g.lineCap = 'round';
      const branch = (x, y, a, len, depth) => {
        if (depth <= 0 || len < 3) { g.fillStyle = '#8ea566'; g.beginPath(); g.ellipse(x, y, 7, 3.2, a, 0, 6.3); g.fill(); return; }
        const bend = (rnd() - 0.5) * 0.3;
        const x2 = x + Math.cos(a + bend) * len, y2 = y + Math.sin(a + bend) * len;
        g.lineWidth = Math.max(1, depth * 1.5);
        g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
        const spread = [0.42, 0.9, 0.28, 0.6][k % 4];
        branch(x2, y2, a - spread * (0.6 + rnd() * 0.6), len * (0.66 + rnd() * 0.12), depth - 1);
        branch(x2, y2, a + spread * (0.6 + rnd() * 0.6), len * (0.66 + rnd() * 0.12), depth - 1);
        if (k % 2 === 0 && rnd() < 0.5) branch(x2, y2, a + (rnd() - 0.5) * 0.2, len * 0.7, depth - 2);
      };
      branch(w * 0.62, h * 0.93, -Math.PI / 2, h * 0.24, 7);
      g.fillStyle = '#353b37';
      g.font = `800 ${Math.floor(h * 0.1)}px ${FONT}`;
      g.fillText(p.title.toUpperCase(), w * 0.05, h * 0.16);
      g.fillRect(w * 0.05, h * 0.2, w * 0.2, h * 0.018);
      g.font = `500 ${Math.floor(h * 0.045)}px ${FONT}`;
      g.fillStyle = '#76604f';
      g.fillText(p.sub || '', w * 0.05, h * 0.28);
    }, 1024, 670);
  }
  // Le tableau de la moisissure : le plan même du musée, tel qu'elle l'a tracé.
  function planPoster(T, thr) {
    return inkTex((g, w, h) => {
      const img = g.createImageData(w, h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = Math.floor((x - (w - h) / 2) / h * N), j = Math.floor(y / h * N);
        const v = i < 0 || i >= N ? 0 : Math.min(1, T[j * N + i] / (thr * 1.6));
        const o = (y * w + x) * 4;
        img.data[o] = 24 + v * v * 220; img.data[o + 1] = 28 + v * 205; img.data[o + 2] = 26 + v * v * 150; img.data[o + 3] = 255;
      }
      g.putImageData(img, 0, 0);
    }, 1024, 670);
  }

  function ensure() {
    if (M.built) return;
    M.built = true;
    const rnd = mulberry(opts.seed);
    const hasPaintRoom = opts.paintings.some((p) => !p.slime);
    const K = opts.doors.length + (hasPaintRoom ? 1 : 0);
    const rooms = [];
    for (let k = 0; k < K; k++) {
      const a = -Math.PI / 2 + (k / K) * Math.PI * 2 + (rnd() - 0.5) * 0.22;
      const d = RING + (rnd() - 0.5) * 5;
      rooms.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, R: k < opts.doors.length ? 6.2 + rnd() * 1.2 : 9 });
    }
    const plan = growPlan(rooms);
    M.plan = plan;
    buildStructure(plan.V, growRoof(rooms));
    opts.doors.forEach((s, k) => addDoor(rooms[k], s, k));
    // L'atrium : le tableau de la moisissure, face à l'arrivée.
    const slimeP = opts.paintings.find((p) => p.slime);
    if (slimeP) { slimeP.tex = planPoster(plan.T, plan.thr); addStele(0, -3.2, 0, slimeP, null); }
    // La salle des tableaux : deux stèles, un tableau par face.
    const others = opts.paintings.filter((p) => !p.slime);
    others.forEach((p, k) => { p.tex = plantPoster(p, k); });
    if (hasPaintRoom) {
      const r = rooms[K - 1], len = Math.hypot(r.x, r.z), tx = -r.z / len, tz = r.x / len;
      const rot = Math.atan2(-r.x, -r.z); // la face avant regarde l'atrium
      for (let s = 0; s * 2 < others.length; s++) {
        const off = (s - (Math.ceil(others.length / 2) - 1) / 2) * 5.4;
        addStele(r.x + tx * off, r.z + tz * off, rot, others[s * 2], others[s * 2 + 1]);
      }
    }
    root.updateMatrixWorld(true);
  }

  function update(pos) {
    near = null;
    if (!M.built || focused) return;
    let bd = Infinity;
    for (const s of spots) {
      const d = Math.hypot(pos.x - s.pos.x, pos.z - s.pos.z);
      if (d < s.reach && d < bd) { bd = d; near = s; }
    }
  }
  function use() {
    if (!near) return false;
    if (near.type === 'door') opts.onDoor(near.id);
    else openPainting(near.painting);
    return true;
  }

  // ---- Le tableau ouvert : cadre, plein écran, on joue ----
  const pf = document.createElement('div');
  pf.className = 'pf';
  pf.innerHTML = `<div class="pf-frame"><div class="pf-bar"><b></b><span></span><div class="pf-tools"></div><button type="button" class="pf-full">PLEIN ÉCRAN</button><button type="button" class="pf-x">FERMER <kbd>Échap</kbd></button></div><div class="pf-canvas"></div></div>`;
  document.body.append(pf);
  const frame = pf.firstChild, [titleEl, subEl, tools, fullBtn, closeBtn] = frame.firstChild.children, stage = frame.lastChild;
  let stop = null;
  function openPainting(p) {
    if (focused) return;
    focused = true; near = null;
    titleEl.textContent = p.title.toUpperCase();
    subEl.textContent = p.sub || '';
    tools.innerHTML = ''; stage.innerHTML = '';
    if (p.slime) stop = slimePainting(stage, tools);
    else {
      const f = document.createElement('iframe');
      f.src = p.src; f.title = p.title; f.allow = 'fullscreen';
      stage.append(f);
      stop = null;
    }
    pf.classList.add('open');
    opts.onOpen?.();
  }
  function closePainting() {
    if (!focused) return;
    if (document.fullscreenElement) document.exitFullscreen?.();
    stop?.(); stop = null;
    stage.innerHTML = '';
    pf.classList.remove('open');
    focused = false;
    opts.onClose?.();
  }
  closeBtn.addEventListener('click', closePainting);
  pf.addEventListener('pointerdown', (e) => { if (e.target === pf) closePainting(); });
  fullBtn.addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen?.(); else frame.requestFullscreen?.().catch(() => {}); });
  document.addEventListener('fullscreenchange', () => { fullBtn.textContent = document.fullscreenElement === frame ? 'QUITTER LE PLEIN ÉCRAN' : 'PLEIN ÉCRAN'; });
  for (const ev of ['mousedown', 'click', 'wheel', 'contextmenu']) pf.addEventListener(ev, (e) => e.stopPropagation());
  window.addEventListener('keydown', (e) => {
    if (!focused) return;
    e.stopImmediatePropagation(); // le jeu ne reçoit rien tant qu'un tableau est ouvert
    if (e.code === 'Escape' && !document.fullscreenElement) closePainting();
    else if (e.code === 'KeyF' && !e.repeat) fullBtn.click();
  }, true);

  // La moisissure vivante : la souris l'attire, un clic la disperse.
  function slimePainting(host, toolbar) {
    const W = 384, H = 240;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    host.append(cv);
    const g = cv.getContext('2d'), img = g.createImageData(W, H);
    let seed = 1 + Math.floor(Math.random() * 9999), sim;
    const start = () => {
      sim = createSlime({
        w: W, h: H, agents: 24000, seed, sensorAngle: 0.52, sensorDist: 9, turn: 0.5, deposit: 0.45, decay: 0.9, diffuse: 0.65,
        spawn: (i, r) => { const a = r() * 6.2832, d = Math.sqrt(r()) * H * 0.42; return [W / 2 + Math.cos(a) * d, H / 2 + Math.sin(a) * d, a + Math.PI]; },
      });
    };
    start();
    const btn = (label, on) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.addEventListener('click', on); toolbar.append(b); return b; };
    btn('NOUVELLE CULTURE', () => { seed++; start(); });
    const modes = [['RÉSEAU', { sensorAngle: 0.52, sensorDist: 9, turn: 0.5 }], ['FILAMENTS', { sensorAngle: 0.3, sensorDist: 16, turn: 0.3 }], ['CELLULES', { sensorAngle: 1.1, sensorDist: 5, turn: 0.9 }]];
    let mode = 0;
    const modeBtn = btn('FORME : RÉSEAU', () => { mode = (mode + 1) % modes.length; Object.assign(sim.P, modes[mode][1]); modeBtn.textContent = 'FORME : ' + modes[mode][0]; });
    const hint = document.createElement('i');
    hint.textContent = 'Bougez : la moisissure suit · cliquez : elle se disperse';
    toolbar.append(hint);
    let mx = -1, my = -1;
    const where = (e) => { const r = cv.getBoundingClientRect(); mx = (e.clientX - r.left) / r.width * W; my = (e.clientY - r.top) / r.height * H; };
    cv.addEventListener('pointermove', where);
    cv.addEventListener('pointerleave', () => { mx = -1; });
    cv.addEventListener('pointerdown', (e) => { where(e); sim.scatter(mx, my, 46); });
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (mx >= 0) sim.deposit(mx, my, 9, 1.4);
      Object.assign(sim.P, modes[mode][1]);
      sim.step();
      const t = sim.trail, d = img.data;
      for (let k = 0, o = 0; k < W * H; k++, o += 4) {
        const v = Math.min(1, t[k] * 0.42), v2 = v * v;
        d[o] = 22 + v2 * 225; d[o + 1] = 26 + v * 212; d[o + 2] = 24 + v2 * 165; d[o + 3] = 255;
      }
      g.putImageData(img, 0, 0);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }
  return M;
}
