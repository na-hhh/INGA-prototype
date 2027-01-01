// ---- Scan d'une toile par photométrie (le calcul, sans interface) ----
// Même cadrage, appareil fixe, une lampe rasante déplacée autour de la toile
// d'une photo à l'autre : chaque point de la peinture est plus ou moins
// éclairé selon qu'il regarde la lampe ou s'en détourne. Avec au moins trois
// lampes (six à huit en pratique), on en déduit l'orientation de la surface
// en chaque point (sa normale), puis, en intégrant ces pentes, sa hauteur —
// le vrai relief de la matière, et pas une hauteur devinée d'après les
// couleurs.
//
// Repère : x vers la droite, y vers le HAUT, z vers l'appareil. Les images
// sont des tableaux Float32 de luminance (linéaire), ligne par ligne, du haut
// vers le bas. Utilisé par l’atelier (app/) et par tests/photometrie.test.mjs.

// Direction d'une lampe : azimut en degrés (0 = à droite, 90 = en haut, 180 =
// à gauche, 270 = en bas) et hauteur au-dessus du plan de la toile (0 =
// parfaitement rasante, 90 = face à la toile).
export function lightFromAzEl(azDeg, elDeg) {
  const a = azDeg * Math.PI / 180, e = elDeg * Math.PI / 180;
  return [Math.cos(a) * Math.cos(e), Math.sin(a) * Math.cos(e), Math.sin(e)];
}

// Flou (trois passes de boîte ≈ gaussienne), bords prolongés.
export function blur(src, w, h, r) {
  if (r < 0.5) return Float32Array.from(src);
  let a = Float32Array.from(src);
  const b = new Float32Array(w * h), R = Math.max(1, Math.round(r));
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      let s = 0; const o = y * w;
      for (let x = -R; x <= R; x++) s += a[o + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) { b[o + x] = s / (2 * R + 1); s += a[o + Math.min(w - 1, x + R + 1)] - a[o + Math.max(0, x - R)]; }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -R; y <= R; y++) s += b[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) { a[y * w + x] = s / (2 * R + 1); s += b[Math.min(h - 1, y + R + 1) * w + x] - b[Math.max(0, y - R) * w + x]; }
    }
  }
  return a;
}

// De quel côté était la lampe : une lampe proche éclaire plus fort le côté
// de la toile qui est près d'elle. On ajuste un plan sur la luminance
// (I ≈ a·x + b·y + c) ; la pente du plan pointe vers la lampe.
export function estimateAzimuth(img, w, h) {
  const step = Math.max(1, Math.round(Math.sqrt(w * h / 40000)));
  // moyennes d'abord (vrai ajustement avec terme constant, bien centré)
  let mx = 0, my = 0, mi = 0, n = 0;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) { mx += (x - w / 2) / w; my += (h / 2 - y) / h; mi += img[y * w + x]; n++; }
  mx /= n; my /= n; mi /= n;
  let sxx = 0, syy = 0, sxy = 0, sxi = 0, syi = 0;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    const X = (x - w / 2) / w - mx, Y = (h / 2 - y) / h - my, I = img[y * w + x] - mi;
    sxx += X * X; syy += Y * Y; sxy += X * Y; sxi += X * I; syi += Y * I;
  }
  const det = sxx * syy - sxy * sxy || 1e-12;
  const a = (sxi * syy - syi * sxy) / det, b = (syi * sxx - sxi * sxy) / det;
  return ((Math.atan2(b, a) * 180 / Math.PI) + 360) % 360;
}

// Chaque photo divisée par sa propre version très floue : on retire la chute
// de lumière d'une lampe proche (plus claire près d'elle), le vignettage de
// l'objectif et les grandes variations de couleur — il reste, en chaque
// point, combien il est éclairé par rapport à ses voisins. (Voir
// solveNormals : la toile est plane à grande échelle.)
export function flatField(img, w, h, radius) {
  const B = blur(img, w, h, radius), out = new Float32Array(w * h);
  let mean = 0; for (let i = 0; i < w * h; i++) mean += B[i]; mean /= w * h;
  const eps = Math.max(1e-6, mean * 1e-3);
  for (let i = 0; i < w * h; i++) out[i] = img[i] / Math.max(B[i], eps);
  return out;
}

// Les normales. Pour chaque photo k, après flatField : J_k ≈ c·(n·l_k)/l_kz
// (c : couleur relative de la peinture, la même sur toutes les photos), d'où
// un système linéaire en g = c·n : l_k · g = J_k · l_kz. Moindres carrés sur
// toutes les photos ; en mode robuste (6 photos ou plus), on écarte en chaque
// point la plus sombre (ombre portée) et la plus claire (reflet).
export function solveNormals(imgs, lights, w, h, { robust = false } = {}) {
  const N = imgs.length, n = w * h;
  const nx = new Float32Array(n), ny = new Float32Array(n), nz = new Float32Array(n), albedo = new Float32Array(n);
  const drop = robust && N >= 6;
  const L = lights.map((l) => { const s = Math.hypot(l[0], l[1], l[2]); return [l[0] / s, l[1] / s, l[2] / s]; });
  // ATA complet (le même partout) ; en robuste, on retire les lignes écartées
  let A0 = [0, 0, 0, 0, 0, 0]; // xx xy xz yy yz zz
  for (const l of L) { A0[0] += l[0] * l[0]; A0[1] += l[0] * l[1]; A0[2] += l[0] * l[2]; A0[3] += l[1] * l[1]; A0[4] += l[1] * l[2]; A0[5] += l[2] * l[2]; }
  const solve3 = (a, bx, by, bz, out, i) => {
    const [xx, xy, xz, yy, yz, zz] = a;
    const c00 = yy * zz - yz * yz, c01 = xz * yz - xy * zz, c02 = xy * yz - xz * yy;
    const det = xx * c00 + xy * c01 + xz * c02;
    if (Math.abs(det) < 1e-12) { out.nx[i] = 0; out.ny[i] = 0; out.nz[i] = 1; out.albedo[i] = 0; return; }
    const c11 = xx * zz - xz * xz, c12 = xy * xz - xx * yz, c22 = xx * yy - xy * xy;
    const gx = (c00 * bx + c01 * by + c02 * bz) / det, gy = (c01 * bx + c11 * by + c12 * bz) / det, gz = (c02 * bx + c12 * by + c22 * bz) / det;
    const g = Math.hypot(gx, gy, gz);
    if (g < 1e-9 || gz <= 0) { out.nx[i] = 0; out.ny[i] = 0; out.nz[i] = 1; out.albedo[i] = g; return; }
    out.nx[i] = gx / g; out.ny[i] = gy / g; out.nz[i] = gz / g; out.albedo[i] = g;
  };
  const out = { nx, ny, nz, albedo }, a = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    let bx = 0, by = 0, bz = 0, kmin = -1, kmax = -1, vmin = Infinity, vmax = -Infinity;
    for (let k = 0; k < N; k++) {
      const J = imgs[k][i], l = L[k], b = J * l[2];
      bx += l[0] * b; by += l[1] * b; bz += l[2] * b;
      if (drop) { if (J < vmin) { vmin = J; kmin = k; } if (J > vmax) { vmax = J; kmax = k; } }
    }
    if (drop && kmin !== kmax) {
      for (let j = 0; j < 6; j++) a[j] = A0[j];
      for (const k of [kmin, kmax]) {
        const l = L[k], b = imgs[k][i] * l[2];
        a[0] -= l[0] * l[0]; a[1] -= l[0] * l[1]; a[2] -= l[0] * l[2]; a[3] -= l[1] * l[1]; a[4] -= l[1] * l[2]; a[5] -= l[2] * l[2];
        bx -= l[0] * b; by -= l[1] * b; bz -= l[2] * b;
      }
      solve3(a, bx, by, bz, out, i);
    } else solve3(A0, bx, by, bz, out, i);
  }
  return out;
}

// La toile est plane à grande échelle : on retire des pentes leur part très
// lente (toile un peu bombée, hauteur de lampe approximative, reste de
// chute de lumière) et on ne garde que le relief de la matière.
export function detilt(nx, ny, nz, w, h, radius) {
  const n = w * h, sx = new Float32Array(n), sy = new Float32Array(n);
  for (let i = 0; i < n; i++) { const z = Math.max(nz[i], 0.05); sx[i] = nx[i] / z; sy[i] = ny[i] / z; }
  const bx = blur(sx, w, h, radius), by = blur(sy, w, h, radius);
  const ox = new Float32Array(n), oy = new Float32Array(n), oz = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = sx[i] - bx[i], y = sy[i] - by[i], l = Math.hypot(x, y, 1);
    ox[i] = x / l; oy[i] = y / l; oz[i] = 1 / l;
  }
  return { nx: ox, ny: oy, nz: oz };
}

// ---- Des pentes à la hauteur (Frankot et Chellappa) ----
// On cherche la surface dont les pentes sont les plus proches de celles
// mesurées, d'un coup, dans l'espace des fréquences (FFT). Le champ est
// recopié en miroir (pas de marche aux bords) sur une grille de taille
// puissance de deux. Hauteur en pixels de l'image d'entrée.
function fft(re, im, inv) {
  const N = re.length;
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (inv ? 2 : -2) * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  if (inv) for (let i = 0; i < N; i++) { re[i] /= N; im[i] /= N; }
}
function fft2(re, im, W, H, inv) {
  const rr = new Float64Array(W), ri = new Float64Array(W);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) { rr[x] = re[y * W + x]; ri[x] = im[y * W + x]; }
    fft(rr, ri, inv);
    for (let x = 0; x < W; x++) { re[y * W + x] = rr[x]; im[y * W + x] = ri[x]; }
  }
  const cr = new Float64Array(H), ci = new Float64Array(H);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) { cr[y] = re[y * W + x]; ci[y] = im[y * W + x]; }
    fft(cr, ci, inv);
    for (let y = 0; y < H; y++) { re[y * W + x] = cr[y]; im[y * W + x] = ci[y]; }
  }
}
const pow2 = (v) => { let p = 1; while (p < v) p <<= 1; return p; };
// Rééchantillonnage bilinéaire (centres de pixels alignés).
export function resample(src, w, h, ow, oh) {
  const out = new Float32Array(ow * oh);
  for (let j = 0; j < oh; j++) {
    const y = Math.min(h - 1, Math.max(0, (j + 0.5) * h / oh - 0.5)), y0 = Math.floor(y), y1 = Math.min(h - 1, y0 + 1), fy = y - y0;
    for (let i = 0; i < ow; i++) {
      const x = Math.min(w - 1, Math.max(0, (i + 0.5) * w / ow - 0.5)), x0 = Math.floor(x), x1 = Math.min(w - 1, x0 + 1), fx = x - x0;
      out[j * ow + i] = (src[y0 * w + x0] * (1 - fx) + src[y0 * w + x1] * fx) * (1 - fy) + (src[y1 * w + x0] * (1 - fx) + src[y1 * w + x1] * fx) * fy;
    }
  }
  return out;
}
export function integrate(nx, ny, nz, w, h) {
  const n = w * h, p = new Float32Array(n), q = new Float32Array(n);
  // p = dH/dx (vers la droite), q = dH/dligne (vers le bas) : n ∝ (−p, q, 1)
  for (let i = 0; i < n; i++) { const z = Math.max(nz[i], 0.05); p[i] = -nx[i] / z; q[i] = ny[i] / z; }
  const Wp = pow2(w), Hp = pow2(h);
  const pr = resample(p, w, h, Wp, Hp), qr = resample(q, w, h, Wp, Hp);
  // (pentes exprimées par pixel de la nouvelle grille)
  const kx = w / Wp, ky = h / Hp;
  const W2 = Wp * 2, H2 = Hp * 2, N2 = W2 * H2;
  const Pr = new Float64Array(N2), Pi = new Float64Array(N2), Qr = new Float64Array(N2), Qi = new Float64Array(N2);
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
    const mx = x < Wp ? x : W2 - 1 - x, my = y < Hp ? y : H2 - 1 - y;
    const sx = x < Wp ? 1 : -1, sy = y < Hp ? 1 : -1, s = my * Wp + mx;
    Pr[y * W2 + x] = pr[s] * kx * sx; Qr[y * W2 + x] = qr[s] * ky * sy;
  }
  fft2(Pr, Pi, W2, H2, false); fft2(Qr, Qi, W2, H2, false);
  const Zr = new Float64Array(N2), Zi = new Float64Array(N2);
  for (let v = 0; v < H2; v++) for (let u = 0; u < W2; u++) {
    const i = v * W2 + u;
    const wx = 2 * Math.PI * (u < W2 / 2 ? u : u - W2) / W2, wy = 2 * Math.PI * (v < H2 / 2 ? v : v - H2) / H2;
    const d = wx * wx + wy * wy;
    if (d < 1e-12) continue;
    // Ẑ = (−i·wx·P̂ − i·wy·Q̂) / (wx² + wy²)
    Zr[i] = (wx * Pi[i] + wy * Qi[i]) / d;
    Zi[i] = (-wx * Pr[i] - wy * Qr[i]) / d;
  }
  fft2(Zr, Zi, W2, H2, true);
  const Hw = new Float32Array(Wp * Hp);
  for (let y = 0; y < Hp; y++) for (let x = 0; x < Wp; x++) Hw[y * Wp + x] = Zr[y * W2 + x];
  return resample(Hw, Wp, Hp, w, h);
}

// Le côté de la lampe pour toute la série. Une photo seule trompe : une
// peinture plus claire d'un côté ressemble à une lampe de ce côté. Mais la
// peinture est la même sur toutes les photos : divisée par la moyenne de la
// série, chaque photo ne garde que sa lumière (la chute de la lampe proche
// et l'éclairage rasant), et la pente pointe vers la lampe.
export function estimateAzimuths(imgs, w, h) {
  const n = w * h, mean = new Float32Array(n);
  for (const im of imgs) for (let i = 0; i < n; i++) mean[i] += im[i] / imgs.length;
  let m0 = 0; for (let i = 0; i < n; i++) m0 += mean[i]; m0 /= n;
  const eps = Math.max(1e-6, m0 * 0.02);
  return imgs.map((im) => {
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) r[i] = im[i] / Math.max(mean[i], eps);
    return estimateAzimuth(r, w, h);
  });
}
