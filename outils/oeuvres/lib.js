// Outils de préparation des œuvres (dans le navigateur) : coins de la toile,
// redressement, effacement d'une main, cartes de hauteur / relief / ombre /
// brillance. Les résultats partent au serveur local (POST /?n=nom).
window.A = (() => {
  const load = (url) => new Promise((ok, ko) => { const im = new Image(); im.onload = () => ok(im); im.onerror = ko; im.src = url; });
  const imgData = (im) => { const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d'); g.drawImage(im, 0, 0); return g.getImageData(0, 0, im.width, im.height); };
  async function save(name, w, h, fill, type = 'image/jpeg', q = 0.92) {
    const c = new OffscreenCanvas(w, h), g = c.getContext('2d'), id = g.createImageData(w, h);
    fill(id.data); g.putImageData(id, 0, 0);
    const b = await c.convertToBlob({ type, quality: q });
    await fetch('/?n=' + encodeURIComponent(name), { method: 'POST', body: b });
    return b.size;
  }
  async function saveCanvas(name, c, q = 0.92) { const b = await c.convertToBlob({ type: 'image/jpeg', quality: q }); await fetch('/?n=' + encodeURIComponent(name), { method: 'POST', body: b }); return b.size; }

  // --- coins : droites robustes sur les 4 bords du masque alpha ---
  function fitLine(pts) { // x = a*t + b (t = coordonnée le long du bord), RANSAC puis moindres carrés
    let best = null, bestN = 0;
    for (let it = 0; it < 400; it++) {
      const p = pts[(Math.random() * pts.length) | 0], q = pts[(Math.random() * pts.length) | 0];
      if (Math.abs(p[0] - q[0]) < 20) continue;
      const a = (p[1] - q[1]) / (p[0] - q[0]), b = p[1] - a * p[0];
      let n = 0; for (const r of pts) if (Math.abs(a * r[0] + b - r[1]) < 3) n++;
      if (n > bestN) { bestN = n; best = [a, b]; }
    }
    const inl = pts.filter((r) => Math.abs(best[0] * r[0] + best[1] - r[1]) < 3);
    let st = 0, sv = 0, stt = 0, stv = 0; for (const [t, v] of inl) { st += t; sv += v; stt += t * t; stv += t * v; }
    const n = inl.length, a = (n * stv - st * sv) / (n * stt - st * st), b = (sv - a * st) / n;
    return { a, b, inl: n / pts.length };
  }
  function corners(id) {
    const { width: W, height: H, data } = id, al = (x, y) => data[(y * W + x) * 4 + 3] > 128;
    // lignes de la toile : largeur occupée > 70 % du maximum
    const rowW = new Int32Array(H); for (let y = 0; y < H; y++) { let n = 0; for (let x = 0; x < W; x++) if (al(x, y)) n++; rowW[y] = n; }
    const mx = Math.max(...rowW); let top = 0, bot = H - 1;
    while (rowW[top] < mx * 0.7) top++; while (rowW[bot] < mx * 0.7) bot--;
    const colH = new Int32Array(W); for (let x = 0; x < W; x++) { let n = 0; for (let y = top; y <= bot; y++) if (al(x, y)) n++; colH[x] = n; }
    const mh = Math.max(...colH); let lf = 0, rt = W - 1; while (colH[lf] < mh * 0.7) lf++; while (colH[rt] < mh * 0.7) rt--;
    const L = [], R = [], T = [], B = [];
    for (let y = top + ((bot - top) * 0.06) | 0; y < bot - (bot - top) * 0.06; y += 2) {
      let x = 0; while (x < W && !al(x, y)) x++; L.push([y, x]);
      x = W - 1; while (x > 0 && !al(x, y)) x--; R.push([y, x]);
    }
    for (let x = lf + ((rt - lf) * 0.06) | 0; x < rt - (rt - lf) * 0.06; x += 2) {
      let y = 0; while (y < H && !al(x, y)) y++; T.push([x, y]);
      // bas : le premier « trou » en descendant depuis le milieu de la toile
      // (sous la toile : main, robe… parfois collées) → on prend la dernière
      // ligne avant que la largeur occupée chute
      y = bot + 40 < H ? bot + 40 : H - 1; while (y > top && !al(x, y)) y--; B.push([x, Math.min(y, bot + 6)]);
    }
    const fl = fitLine(L), fr = fitLine(R), ft = fitLine(T), fb = fitLine(B);
    // intersections : bord vertical x = a*y + b ; bord horizontal y = c*x + d
    const X = (v, h) => { const y = (h.a * v.b + h.b) / (1 - h.a * v.a); return [v.a * y + v.b, y]; };
    return { tl: X(fl, ft), tr: X(fr, ft), br: X(fr, fb), bl: X(fl, fb), inl: [fl.inl, fr.inl, ft.inl, fb.inl].map((v) => +v.toFixed(2)), top, bot };
  }
  // --- homographie : carré unité → quadrilatère ---
  function homog(q) { // q = [tl, tr, br, bl], (u,v) ∈ [0,1]²
    const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
    const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
    const den = dx1 * dy2 - dx2 * dy1, g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
    const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, c = x0, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3, f = y0;
    return (u, v) => { const w = g * u + h * v + 1; return [(a * u + b * v + c) / w, (d * u + e * v + f) / w]; };
  }
  function rectify(id, q, ow, oh) {
    const { width: W, height: H, data } = id, M = homog(q), out = new Uint8ClampedArray(ow * oh * 4);
    for (let j = 0; j < oh; j++) for (let i = 0; i < ow; i++) {
      const [x, y] = M((i + 0.5) / ow, (j + 0.5) / oh), xi = Math.min(W - 2, Math.max(0, Math.floor(x - 0.5))), yi = Math.min(H - 2, Math.max(0, Math.floor(y - 0.5))), fx = Math.min(1, Math.max(0, x - 0.5 - xi)), fy = Math.min(1, Math.max(0, y - 0.5 - yi));
      const o = (j * ow + i) * 4;
      for (let k = 0; k < 4; k++) {
        const p = (yi * W + xi) * 4 + k;
        out[o + k] = (data[p] * (1 - fx) + data[p + 4] * fx) * (1 - fy) + (data[p + W * 4] * (1 - fx) + data[p + W * 4 + 4] * fx) * fy;
      }
    }
    return { width: ow, height: oh, data: out };
  }
  // --- effacer une main : masque (teinte peau dans une boîte), puis
  // remplissage par pyramide (moyenne des bords) + grain recopié d'à côté ---
  function eraseHand(id, box, test) {
    const { width: W, height: H, data } = id, m = new Uint8Array(W * H);
    const [bx0, by0, bx1, by1] = box.map(Math.round);
    for (let y = Math.max(0, by0); y < Math.min(H, by1); y++) for (let x = Math.max(0, bx0); x < Math.min(W, bx1); x++) {
      const o = (y * W + x) * 4, r = data[o], g = data[o + 1], b = data[o + 2];
      if (test(r, g, b, x, y)) m[y * W + x] = 1;
    }
    // dilatation (6 px) pour prendre les bords flous
    for (let pass = 0; pass < 6; pass++) { const c = m.slice(); for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (!c[y * W + x] && (c[y * W + x - 1] || c[y * W + x + 1] || c[(y - 1) * W + x] || c[(y + 1) * W + x])) m[y * W + x] = 1; }
    // remplissage par diffusion multi-échelle (push-pull)
    const lv = [{ w: W, h: H, c: new Float32Array(W * H * 3), a: new Float32Array(W * H) }];
    for (let i = 0; i < W * H; i++) if (!m[i]) { lv[0].c[i * 3] = data[i * 4]; lv[0].c[i * 3 + 1] = data[i * 4 + 1]; lv[0].c[i * 3 + 2] = data[i * 4 + 2]; lv[0].a[i] = 1; }
    while (lv[lv.length - 1].w > 4) {
      const p = lv[lv.length - 1], w = Math.ceil(p.w / 2), h = Math.ceil(p.h / 2), c = new Float32Array(w * h * 3), a = new Float32Array(w * h);
      for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) { const s = y * p.w + x, d = (y >> 1) * w + (x >> 1), aa = p.a[s]; a[d] += aa; c[d * 3] += p.c[s * 3] * aa; c[d * 3 + 1] += p.c[s * 3 + 1] * aa; c[d * 3 + 2] += p.c[s * 3 + 2] * aa; }
      for (let i = 0; i < w * h; i++) if (a[i] > 0) { c[i * 3] /= a[i]; c[i * 3 + 1] /= a[i]; c[i * 3 + 2] /= a[i]; a[i] = Math.min(1, a[i]); }
      lv.push({ w, h, c, a });
    }
    for (let l = lv.length - 2; l >= 0; l--) {
      const p = lv[l], q = lv[l + 1];
      for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) { const s = y * p.w + x; if (p.a[s] >= 1) continue; const d = (y >> 1) * q.w + (x >> 1), k = 1 - p.a[s]; for (let j = 0; j < 3; j++) p.c[s * 3 + j] = p.c[s * 3 + j] * p.a[s] + q.c[d * 3 + j] * k; p.a[s] = 1; }
    }
    // grain : on ajoute le détail fin d'une bande voisine (au-dessus)
    const hh = by1 - by0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x; if (!m[i]) continue;
      const sy = Math.max(0, y - hh - 8), si = sy * W + x, si2 = Math.max(0, sy - 3) * W + x;
      for (let j = 0; j < 3; j++) { const det = data[si * 4 + j] - (data[si2 * 4 + j] + data[si * 4 + j]) / 2; data[i * 4 + j] = Math.max(0, Math.min(255, lv[0].c[i * 3 + j] + det * 0.9)); }
    }
    let n = 0; for (const v of m) n += v; return n;
  }
  // --- cartes : hauteur, relief (normales), ombre, brillance ---
  function blur(src, w, h, r) { // 3 passes de boîte ≈ gaussienne
    if (r < 0.5) return src.slice();
    let a = src.slice(), b = new Float32Array(w * h); const R = Math.max(1, Math.round(r));
    for (let pass = 0; pass < 3; pass++) {
      for (let y = 0; y < h; y++) { let s = 0; const o = y * w; for (let x = -R; x <= R; x++) s += a[o + Math.min(w - 1, Math.max(0, x))]; for (let x = 0; x < w; x++) { b[o + x] = s / (2 * R + 1); s += a[o + Math.min(w - 1, x + R + 1)] - a[o + Math.max(0, x - R)]; } }
      for (let x = 0; x < w; x++) { let s = 0; for (let y = -R; y <= R; y++) s += b[Math.min(h - 1, Math.max(0, y)) * w + x]; for (let y = 0; y < h; y++) { a[y * w + x] = s / (2 * R + 1); s += b[Math.min(h - 1, y + R + 1) * w + x] - b[Math.max(0, y - R) * w + x]; } }
    }
    return a;
  }
  const pct = (arr, p) => { const s = Float32Array.from(arr.filter((_, i) => i % 7 === 0)).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const norm = (arr) => { const lo = pct(arr, 0.01), hi = pct(arr, 0.99), o = new Float32Array(arr.length); for (let i = 0; i < arr.length; i++) o[i] = Math.min(1, Math.max(0, (arr[i] - lo) / (hi - lo || 1))); return o; };
  // La hauteur d'une peinture, d'après la photo : les empâtements et les
  // zones grattées (texture fine, forte) montent ; les aplats lisses restent
  // bas ; les bords de touche font de petites crêtes ; et un relief moyen
  // suit les masses (couches successives), comme une carte en relief.
  function heightFrom(id) {
    const { width: w, height: h, data } = id, n = w * h, L = new Float32Array(n), C = new Float32Array(n);
    for (let i = 0; i < n; i++) { const r = data[i * 4] / 255, g = data[i * 4 + 1] / 255, b = data[i * 4 + 2] / 255; L[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b; C[i] = Math.max(r, g, b) - Math.min(r, g, b); }
    const s = w / 2048; // les rayons sont pensés pour 2 048 px de large
    const b1 = blur(L, w, h, 1.2 * s), b3 = blur(L, w, h, 4 * s), b16 = blur(L, w, h, 18 * s), b60 = blur(L, w, h, 60 * s);
    const fine = new Float32Array(n), mid = new Float32Array(n), big = new Float32Array(n), en = new Float32Array(n), ed = new Float32Array(n);
    for (let i = 0; i < n; i++) { fine[i] = b1[i] - b3[i]; mid[i] = b3[i] - b16[i]; big[i] = b16[i] - b60[i]; en[i] = Math.abs(L[i] - b3[i]) + 0.5 * Math.abs(C[i] - 0.5 * C[i]) * 0; }
    // bords de touche : gradient de couleur
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; ed[i] = Math.hypot(b1[i + 1] - b1[i - 1], b1[i + w] - b1[i - w]) + 0.6 * Math.hypot(C[i + 1] - C[i - 1], C[i + w] - C[i - w]); }
    const tex = norm(blur(en, w, h, 7 * s)), edg = norm(blur(ed, w, h, 1.5 * s)), fN = norm(fine), mN = norm(mid), gN = norm(big);
    const H = new Float32Array(n);
    for (let i = 0; i < n; i++) H[i] = 0.42 * tex[i] + 0.18 * edg[i] + 0.16 * (fN[i] - 0.5) + 0.26 * (mN[i] - 0.5) + 0.22 * (gN[i] - 0.5);
    const out = norm(blur(H, w, h, 0.7 * s));
    // bords de la toile : la hauteur retombe à zéro (pas de jour avec la tranche)
    const m = Math.round(Math.min(w, h) * 0.012);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const d = Math.min(x, y, w - 1 - x, h - 1 - y); if (d < m) { const t = d / m; out[y * w + x] *= t * t * (3 - 2 * t); } }
    return out;
  }
  const resizeF = (src, w, h, ow, oh) => { // moyenne de boîte
    const o = new Float32Array(ow * oh), fx = w / ow, fy = h / oh;
    for (let j = 0; j < oh; j++) for (let i = 0; i < ow; i++) { let s = 0, c = 0; for (let y = Math.floor(j * fy); y < Math.min(h, Math.floor((j + 1) * fy) || 1); y++) for (let x = Math.floor(i * fx); x < Math.min(w, Math.floor((i + 1) * fx) || 1); x++) { s += src[y * w + x]; c++; } o[j * ow + i] = c ? s / c : src[Math.floor(j * fy) * w + Math.floor(i * fx)]; }
    return o;
  };
  async function maps(id, dir) {
    const { width: w, height: h } = id;
    const H = heightFrom(id), sizes = {};
    const gray = (name, arr, aw, ah, q) => save(name, aw, ah, (d) => { for (let i = 0; i < aw * ah; i++) { const v = Math.round(arr[i] * 255); d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; } }, 'image/jpeg', q);
    const sz = (lng) => { const k = lng / Math.max(w, h); return [Math.round(w * k), Math.round(h * k)]; };
    // hauteur (déplacement) : 1 024 et 512 px
    for (const [nm, L] of [['hauteur', 1024], ['hauteur-m', 512]]) { const [aw, ah] = sz(L); sizes[nm] = await gray(dir + nm + '.jpg', resizeF(H, w, h, aw, ah), aw, ah, 0.95); }
    // relief (normales) : la pente correspond au déplacement réel (amplitude
    // = 1,2 % de la hauteur de l'œuvre), plus un peu de détail fin
    for (const [nm, L] of [['relief', Math.min(2560, Math.max(w, h))], ['relief-m', 1024]]) {
      const [aw, ah] = sz(L), hh = resizeF(H, w, h, aw, ah), k = 0.012 * ah * 1.6;
      sizes[nm] = await save(dir + nm + '.jpg', aw, ah, (d) => {
        for (let y = 0; y < ah; y++) for (let x = 0; x < aw; x++) {
          const i = y * aw + x, dx = (hh[y * aw + Math.min(aw - 1, x + 1)] - hh[y * aw + Math.max(0, x - 1)]) * 0.5 * k, dy = (hh[Math.min(ah - 1, y + 1) * aw + x] - hh[Math.max(0, y - 1) * aw + x]) * 0.5 * k;
          const l = Math.hypot(dx, dy, 1); d[i * 4] = (-dx / l * 0.5 + 0.5) * 255; d[i * 4 + 1] = (dy / l * 0.5 + 0.5) * 255; d[i * 4 + 2] = (1 / l * 0.5 + 0.5) * 255; d[i * 4 + 3] = 255;
        }
      }, 'image/jpeg', 0.93);
    }
    // ombre (creux) et brillance (crêtes satinées) : 1 024 px
    { const [aw, ah] = sz(1024), hh = resizeF(H, w, h, aw, ah), bl = blur(hh, aw, ah, 6), ao = new Float32Array(aw * ah), ro = new Float32Array(aw * ah);
      for (let i = 0; i < aw * ah; i++) { const c = bl[i] - hh[i]; ao[i] = Math.min(1, Math.max(0.35, 1 - Math.max(0, c) * 3.2 - (1 - hh[i]) * 0.18)); ro[i] = Math.min(1, Math.max(0.3, 0.82 - Math.max(0, -c) * 2.6 - hh[i] * 0.12)); }
      sizes.ombre = await gray(dir + 'ombre.jpg', ao, aw, ah, 0.92); sizes.brillance = await gray(dir + 'brillance.jpg', ro, aw, ah, 0.92); }
    return sizes;
  }
  return { load, imgData, save, saveCanvas, corners, rectify, eraseHand, heightFrom, maps, blur };
})();
// Remplir un rectangle par la peinture voisine recopiée en miroir (au-dessus :
// dir 'up', à droite : 'right', à gauche : 'left'), teinte ajustée sur le
// pourtour, bords fondus.
A.mirrorFill = (id, x0, y0, x1, y1, dir, feather = 28) => {
  const { width: W, height: H, data } = id;
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0)); x1 = Math.min(W, Math.round(x1)); y1 = Math.min(H, Math.round(y1));
  const src = (x, y) => dir === 'up' ? [x, Math.max(0, 2 * y0 - y - 1)] : dir === 'right' ? [Math.min(W - 1, 2 * x1 - x - 1), y] : [Math.max(0, 2 * x0 - x - 1), y];
  // moyennes : pourtour (cible) et source
  const mT = [0, 0, 0], mS = [0, 0, 0]; let nT = 0, nS = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const [sx, sy] = src(x, y), o = (sy * W + sx) * 4; for (let k = 0; k < 3; k++) mS[k] += data[o + k]; nS++; }
  const ring = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const o = (y * W + x) * 4; for (let k = 0; k < 3; k++) mT[k] += data[o + k]; nT++; };
  for (let x = x0; x < x1; x++) { ring(x, y0 - 6); if (dir !== 'up') ring(x, y1 + 6); }
  for (let y = y0; y < y1; y++) { if (dir !== 'right') ring(x1 + 6, y); if (dir !== 'left') ring(x0 - 6, y); }
  const off = [0, 1, 2].map((k) => (mT[k] / nT - mS[k] / nS) * 0.8);
  const copy = new Uint8ClampedArray(data);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const [sx, sy] = src(x, y), o = (y * W + x) * 4, s = (sy * W + sx) * 4;
    // fondu : vers les côtés « ouverts » du rectangle (pas le bord de la toile)
    const dl = x0 > 0 ? x - x0 : 1e9, dr = x1 < W ? x1 - 1 - x : 1e9, dt = y0 > 0 ? y - y0 : 1e9, db = y1 < H ? y1 - 1 - y : 1e9;
    const dd = Math.min(dir === 'left' ? 1e9 : dl, dir === 'right' ? 1e9 : dr, dir === 'up' ? 1e9 : dt, db);
    const a = Math.min(1, dd / feather), t = a * a * (3 - 2 * a);
    for (let k = 0; k < 3; k++) data[o + k] = copy[o + k] * (1 - t) + Math.min(255, Math.max(0, copy[s + k] + off[k])) * t;
  }
};
// Remplir un rectangle par la bande juste au-dessus, décalée (pas de miroir).
A.shiftFill = (id, x0, y0, x1, y1, feather = 30, dx = 0) => {
  const { width: W, height: H, data } = id;
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0)); x1 = Math.min(W, Math.round(x1)); y1 = Math.min(H, Math.round(y1));
  const sh = (y1 - y0) + 12, src = (x, y) => [Math.min(W - 1, Math.max(0, x + dx)), Math.max(0, y - sh)];
  const mT = [0, 0, 0], mS = [0, 0, 0]; let nT = 0, nS = 0;
  for (let x = x0; x < x1; x++) for (const yy of [y0 - 4, y0 - 8]) { const o = (yy * W + x) * 4; for (let k = 0; k < 3; k++) mT[k] += data[o + k]; nT++; const [sx, sy] = src(x, y0), s = (sy * W + sx) * 4; for (let k = 0; k < 3; k++) mS[k] += data[s + k]; nS++; }
  const off = [0, 1, 2].map((k) => (mT[k] / nT - mS[k] / nS) * 0.7), copy = new Uint8ClampedArray(data);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const [sx, sy] = src(x, y), o = (y * W + x) * 4, s = (sy * W + sx) * 4;
    const dd = Math.min(x0 > 0 ? x - x0 : 1e9, x1 < W ? x1 - 1 - x : 1e9, y - y0, y1 < H ? y1 - 1 - y : 1e9);
    const a = Math.min(1, dd / feather), t = a * a * (3 - 2 * a);
    for (let k = 0; k < 3; k++) data[o + k] = copy[o + k] * (1 - t) + Math.min(255, Math.max(0, copy[s + k] + off[k])) * t;
  }
};
// Remplir un rectangle par la peinture décalée de (dx, dy), teinte ajustée
// sur le pourtour, bords fondus (sauf contre le bord de la toile).
A.offsetFill = (id, x0, y0, x1, y1, dx, dy, feather = 36) => {
  const { width: W, height: H, data } = id;
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0)); x1 = Math.min(W, Math.round(x1)); y1 = Math.min(H, Math.round(y1));
  const src = (x, y) => [Math.min(W - 1, Math.max(0, x + dx)), Math.min(H - 1, Math.max(0, y + dy))];
  const mT = [0, 0, 0], mS = [0, 0, 0]; let n = 0;
  const acc = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const o = (y * W + x) * 4, [sx, sy] = src(x, y), s = (sy * W + sx) * 4; for (let k = 0; k < 3; k++) { mT[k] += data[o + k]; mS[k] += data[s + k]; } n++; };
  for (let x = x0; x < x1; x++) { if (y0 > 0) acc(x, y0 - 5); if (y1 < H) acc(x, y1 + 5); }
  for (let y = y0; y < y1; y++) { if (x0 > 0) acc(x0 - 5, y); if (x1 < W) acc(x1 + 5, y); }
  const off = [0, 1, 2].map((k) => n ? (mT[k] - mS[k]) / n * 0.8 : 0), copy = new Uint8ClampedArray(data);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const [sx, sy] = src(x, y), o = (y * W + x) * 4, s = (sy * W + sx) * 4;
    const dd = Math.min(x0 > 0 ? x - x0 : 1e9, x1 < W ? x1 - 1 - x : 1e9, y0 > 0 ? y - y0 : 1e9, y1 < H ? y1 - 1 - y : 1e9);
    const a = Math.min(1, dd / feather), t = a * a * (3 - 2 * a);
    for (let k = 0; k < 3; k++) data[o + k] = copy[o + k] * (1 - t) + Math.min(255, Math.max(0, copy[s + k] + off[k])) * t;
  }
};
// ---- Les corps (mains, buste, jambes) qui tiennent la toile, en 3D ----
// Dans le repère de la toile redressée (u, v ∈ [0,1] sur la toile, au-delà :
// autour), on découpe tout ce qui n'est pas la toile (et la main posée
// dessus), puis on le « gonfle » : chaque partie prend un volume arrondi
// selon sa largeur (distance au bord → profil circulaire), un peu de détail
// des plis en plus. Hauteur en unités de hauteur de toile / HS.
A.HS = 0.12;
A.body = async (name, q, handTest, { pxu = 1100, legs = 0, skinOnly = false, skinTest = null, depth = null } = {}) => {
  const id = A.imgData(await A.load('/in/' + name + '.png')), { width: W, height: H, data } = id;
  // homographie u,v → photo
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1, g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3;
  const M = (u, v) => { const w = g * u + h * v + 1; return [(a * u + b * v + x0) / w, (d * u + e * v + y0) / w]; };
  const al = (x, y) => { x = Math.round(x); y = Math.round(y); return x >= 0 && y >= 0 && x < W && y < H ? data[(y * W + x) * 4 + 3] : 0; };
  // étendue des corps (grille grossière)
  let u0 = 0, u1 = 1, v0 = 0, v1 = 1;
  for (let v = -0.6; v <= 1.8; v += 0.004) for (let u = -0.6; u <= 1.6; u += 0.004) { const [x, y] = M(u, v); if (al(x, y) > 128) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); } }
  u0 -= 0.01; u1 += 0.01; v0 -= 0.01; v1 += 0.01;
  const ow = Math.round((u1 - u0) * pxu), oh = Math.round((v1 - v0) * pxu), n = ow * oh;
  const rgba = new Uint8ClampedArray(n * 4), mask = new Uint8Array(n), onCanvas = new Uint8Array(n);
  const PX = new Float32Array(n), PY = new Float32Array(n), DP = new Float32Array(n).fill(-1), DB = new Int8Array(n).fill(-1);
  for (let j = 0; j < oh; j++) for (let i = 0; i < ow; i++) {
    const u = u0 + (i + 0.5) / pxu, v = v0 + (j + 0.5) / pxu, [x, y] = M(u, v), k = j * ow + i; PX[k] = x; PY[k] = y; if (depth) for (let zb = 0; zb < depth.length; zb++) { const [bx0, by0, bx1, by1] = depth[zb].box; if (x >= bx0 && x < bx1 && y >= by0 && y < by1) { DP[k] = A.depthAt([depth[zb]], x, y); DB[k] = zb; break; } }
    const xi = Math.min(W - 2, Math.max(0, Math.floor(x))), yi = Math.min(H - 2, Math.max(0, Math.floor(y))), fx = x - xi, fy = y - yi;
    for (let c = 0; c < 4; c++) { const p = (yi * W + xi) * 4 + c; rgba[k * 4 + c] = (data[p] * (1 - fx) + data[p + 4] * fx) * (1 - fy) + (data[p + W * 4] * (1 - fx) + data[p + W * 4 + 4] * fx) * fy; }
    const inside = u > -0.014 && u < 1.014 && v > -0.014 && v < 1.014; // (avec le liseré du bord de la toile)
    let m = rgba[k * 4 + 3] > 128 && !inside;
    if (inside && handTest) { const r = rgba[k * 4], gg = rgba[k * 4 + 1], bb = rgba[k * 4 + 2]; if (handTest(r, gg, bb, x, y)) { m = true; onCanvas[k] = 1; } }
    mask[k] = m ? 1 : 0;
  }
  // SUR LA TOILE : avec la profondeur, la main posée dessus est ce qui dépasse
  // la surface de la toile (plus fiable que la couleur de peau : peinture rose)
  if (depth) {
    const INS = new Uint8Array(n), Dv = new Float32Array(n), Wt = new Float32Array(n);
    for (let j = 0; j < oh; j++) for (let i = 0; i < ow; i++) { const k = j * ow + i, u = u0 + (i + 0.5) / pxu, v = v0 + (j + 0.5) / pxu; if (u > 0.004 && u < 0.996 && v > 0.004 && v < 0.996 && DP[k] >= 0) { INS[k] = 1; Dv[k] = DP[k]; Wt[k] = 1; } }
    // surface de la toile : moyenne large, la main exclue au 2e passage
    let ref = null;
    for (let pass = 0; pass < 2; pass++) {
      const bD = A.blur(Dv, ow, oh, pxu * 0.06), bW = A.blur(Wt, ow, oh, pxu * 0.06); ref = new Float32Array(n);
      for (let k = 0; k < n; k++) ref[k] = bW[k] > 0.01 ? bD[k] / bW[k] : 0;
      if (pass === 0) for (let k = 0; k < n; k++) if (INS[k] && DP[k] - ref[k] > 0.05) { Dv[k] = 0; Wt[k] = 0; }
    }
    for (let k = 0; k < n; k++) if (INS[k]) { const on = DP[k] - ref[k] > 0.07; mask[k] = on ? 1 : 0; onCanvas[k] = on ? 1 : 0; }
  }

  const morph = (src, grow) => { const o = src.slice(); for (let j = 1; j < oh - 1; j++) for (let i = 1; i < ow - 1; i++) { const k = j * ow + i, s = src[k - 1] + src[k + 1] + src[k - ow] + src[k + ow]; o[k] = grow ? (s > 0 ? 1 : src[k]) : (s < 4 ? 0 : src[k]); } return o; };
  let mk = mask; for (let t = 0; t < 2; t++) mk = morph(mk, false); for (let t = 0; t < 2; t++) mk = morph(mk, true);
  // MAINS SEULEMENT : on ne garde que la peau (mains, avant-bras) — plus de
  // robe ni de short — et les bijoux pris entre deux doigts (fermeture).
  if (skinOnly) {
    // la silhouette d'origine, seulement dans les zones des mains / avant-bras
    // (skinTest(r, g, b, x, y) : zone de la photo + teinte), sans éroder les
    // doigts ; une fermeture légère recolle bagues et bracelet
    let sk = new Uint8Array(n);
    for (let k = 0; k < n; k++) if (mk[k] && skinTest(rgba[k * 4], rgba[k * 4 + 1], rgba[k * 4 + 2], PX[k], PY[k])) sk[k] = 1;
    for (let t = 0; t < 3; t++) sk = morph(sk, true);
    for (let t = 0; t < 3; t++) sk = morph(sk, false);
    for (let k = 0; k < n; k++) mk[k] = mk[k] && sk[k] ? 1 : 0;
    const lab = new Int32Array(n), sizes = [0]; let L0 = 0;
    for (let k = 0; k < n; k++) if (mk[k] && !lab[k]) { L0++; let cnt = 0; const st = [k]; lab[k] = L0; while (st.length) { const c0 = st.pop(); cnt++; const x = c0 % ow, y = (c0 / ow) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= ow || yy >= oh) continue; const c1 = yy * ow + xx; if (mk[c1] && !lab[c1]) { lab[c1] = L0; st.push(c1); } } } sizes.push(cnt); }
    for (let k = 0; k < n; k++) if (mk[k] && sizes[lab[k]] < n * 0.00015) mk[k] = 0;
  }
  // derrière la toile : ce qui touche son bas (robe, main, bras) est prolongé
  // vers le haut de 4 % (caché par la toile) — pas de jour entre les deux
  const behind = new Uint8Array(n);
  if (!skinOnly) { const jb = Math.round((1.016 - v0) * pxu), jt = Math.round((0.96 - v0) * pxu);
    for (let i = 0; i < ow; i++) { const ks = jb * ow + i; if (jb >= oh || !mk[ks]) continue;
      for (let j = jt; j < jb; j++) { const k = j * ow + i; if (mk[k]) continue; mk[k] = 1; behind[k] = 1; for (let c = 0; c < 4; c++) rgba[k * 4 + c] = rgba[ks * 4 + c]; } } }
  // distance au bord (chanfrein 3-4, deux passes)
  const D = new Float32Array(n); for (let k = 0; k < n; k++) D[k] = mk[k] ? 1e9 : 0;
  for (let j = 0; j < oh; j++) for (let i = 0; i < ow; i++) { const k = j * ow + i; if (!D[k]) continue; let m = D[k]; if (i > 0) m = Math.min(m, D[k - 1] + 1); if (j > 0) { m = Math.min(m, D[k - ow] + 1); if (i > 0) m = Math.min(m, D[k - ow - 1] + 1.414); if (i < ow - 1) m = Math.min(m, D[k - ow + 1] + 1.414); } D[k] = j === 0 || i === 0 || i === ow - 1 ? Math.min(m, 1) : m; }
  for (let j = oh - 1; j >= 0; j--) for (let i = ow - 1; i >= 0; i--) { const k = j * ow + i; if (!D[k]) continue; let m = D[k]; if (i < ow - 1) m = Math.min(m, D[k + 1] + 1); if (j < oh - 1) { m = Math.min(m, D[k + ow] + 1); if (i < ow - 1) m = Math.min(m, D[k + ow + 1] + 1.414); if (i > 0) m = Math.min(m, D[k + ow - 1] + 1.414); } D[k] = m; }
  // (le bas de la photo coupe la robe : on ne gonfle pas contre ce bord)
  for (let i = 0; i < ow; i++) for (let j = oh - 1, s = 0; j >= 0 && mk[j * ow + i]; j--, s++) D[j * ow + i] = Math.max(D[j * ow + i], Math.min(D[j * ow + i] + 0, 1e9));
  // rayon local : maximum voisin de D (lissé)
  const R0 = new Float32Array(n), rr = Math.round(pxu * 0.05);
  { const tmp = new Float32Array(n); for (let j = 0; j < oh; j++) { for (let i = 0; i < ow; i++) { let m = 0; for (let t = Math.max(0, i - rr); t <= Math.min(ow - 1, i + rr); t += 2) m = Math.max(m, D[j * ow + t]); tmp[j * ow + i] = m; } }
    for (let i = 0; i < ow; i++) for (let j = 0; j < oh; j++) { let m = 0; for (let t = Math.max(0, j - rr); t <= Math.min(oh - 1, j + rr); t += 2) m = Math.max(m, tmp[t * ow + i]); R0[j * ow + i] = m; } }
  const R = A.blur(R0, ow, oh, rr * 0.5);

  // ---- SCULPTURE : silhouette lissée, jambes sculptées sous le short ----
  // (le bas de la photo coupe le short : on y ajoute deux jambes jusqu'au sol,
  // proportions humaines — cuisse, genou, mollet, cheville, pied)
  let OW = ow, OH = oh, M2 = mk;
  if (legs > 0) {
    // la dernière ligne où le short est vraiment là (la marge du bas est vide)
    const runAt = (jj) => { let b = [0, 0], a1 = -1; for (let i = 0; i <= ow; i++) { const on = i < ow && mk[jj * ow + i]; if (on && a1 < 0) a1 = i; if (!on && a1 >= 0) { if (i - a1 > b[1] - b[0]) b = [a1, i]; a1 = -1; } } return b; };
    let jb = oh - 1; while (jb > 0 && runAt(jb)[1] - runAt(jb)[0] < ow * 0.12) jb--;
    const best = runAt(jb);
    const gw = best[1] - best[0], gc = (best[0] + best[1]) / 2, lp = Math.round(legs * pxu);
    OH = jb + lp + Math.round(0.01 * pxu); M2 = new Uint8Array(ow * OH); M2.set(mk.subarray(0, Math.min(mk.length, ow * OH)));
    const W = (t) => t < 0.45 ? 0.43 - (0.43 - 0.27) * (t / 0.45) : t < 0.6 ? 0.27 + 0.03 * Math.sin((t - 0.45) / 0.15 * Math.PI / 2) : t < 0.92 ? 0.30 - (0.30 - 0.17) * ((t - 0.6) / 0.32) : 0.17 + 0.09 * Math.sin(Math.min(1, (t - 0.92) / 0.06) * Math.PI / 2);
    for (const sd of [-1, 1]) for (let j = -Math.round(0.03 * pxu); j < lp; j++) {
      const t = Math.max(0, j / lp), hw = W(t) * gw * 0.5 * 0.98, cx = gc + sd * gw * (0.235 - 0.05 * Math.sin(Math.min(1, t / 0.5) * Math.PI / 2));
      const y = jb + j; if (y < 0 || y >= OH) continue;
      for (let i = Math.max(0, Math.floor(cx - hw)); i <= Math.min(ow - 1, Math.ceil(cx + hw)); i++) M2[y * ow + i] = 1;
    }
  }
  // lissage de la silhouette (contours de sculpture, pas de pixels)
  { const f = new Float32Array(ow * OH); for (let k2 = 0; k2 < ow * OH; k2++) f[k2] = M2[k2]; const b2 = A.blur(f, ow, OH, pxu * 0.004); for (let k2 = 0; k2 < ow * OH; k2++) M2[k2] = b2[k2] > 0.5 ? 1 : 0; }
  const N2 = ow * OH, OC = new Uint8Array(N2), BH = new Uint8Array(N2);
  for (let k2 = 0; k2 < n; k2++) { OC[k2] = onCanvas[k2]; BH[k2] = behind[k2]; }
  // distance au bord + rayon local → profil circulaire (volume rond)
  const D2 = new Float32Array(N2); for (let k2 = 0; k2 < N2; k2++) D2[k2] = M2[k2] ? 1e9 : 0;
  for (let j = 0; j < OH; j++) for (let i = 0; i < ow; i++) { const k2 = j * ow + i; if (!D2[k2]) continue; let m = D2[k2]; if (i > 0) m = Math.min(m, D2[k2 - 1] + 1); if (j > 0) { m = Math.min(m, D2[k2 - ow] + 1); if (i > 0) m = Math.min(m, D2[k2 - ow - 1] + 1.414); if (i < ow - 1) m = Math.min(m, D2[k2 - ow + 1] + 1.414); } D2[k2] = (j === 0 || i === 0 || i === ow - 1) ? Math.min(m, 1) : m; }
  for (let j = OH - 1; j >= 0; j--) for (let i = ow - 1; i >= 0; i--) { const k2 = j * ow + i; if (!D2[k2]) continue; let m = D2[k2]; if (i < ow - 1) m = Math.min(m, D2[k2 + 1] + 1); if (j < OH - 1) { m = Math.min(m, D2[k2 + ow] + 1); if (i < ow - 1) m = Math.min(m, D2[k2 + ow + 1] + 1.414); if (i > 0) m = Math.min(m, D2[k2 + ow - 1] + 1.414); } D2[k2] = m; }
  const rr2 = Math.round(pxu * 0.05), T2 = new Float32Array(N2), R2 = new Float32Array(N2);
  for (let j = 0; j < OH; j++) for (let i = 0; i < ow; i++) { let m = 0; for (let t = Math.max(0, i - rr2); t <= Math.min(ow - 1, i + rr2); t += 2) m = Math.max(m, D2[j * ow + t]); T2[j * ow + i] = m; }
  for (let i = 0; i < ow; i++) for (let j = 0; j < OH; j++) { let m = 0; for (let t = Math.max(0, j - rr2); t <= Math.min(OH - 1, j + rr2); t += 2) m = Math.max(m, T2[t * ow + i]); R2[j * ow + i] = m; }
  const RB = A.blur(R2, ow, OH, rr2 * 0.5), H2 = new Float32Array(N2); let hmax = 0;
  // PROFONDEUR ESTIMÉE (Depth Anything) : normalisée main par main (5e–95e
  // centile dans la silhouette), plus son détail fin (phalanges, articulations)
  let DN = null, DD = null;
  if (depth) {
    DN = new Float32Array(N2).fill(-1); DD = new Float32Array(N2);
    for (let zb = 0; zb < depth.length; zb++) {
      const vals = []; for (let k2 = 0; k2 < n; k2++) if (M2[k2] && DB[k2] === zb && DP[k2] >= 0) vals.push(DP[k2]);
      if (vals.length < 50) continue; vals.sort((a1, b1) => a1 - b1);
      const lo2 = vals[(vals.length * 0.05) | 0], hi2 = vals[(vals.length * 0.97) | 0];
      for (let k2 = 0; k2 < n; k2++) if (M2[k2] && DB[k2] === zb && DP[k2] >= 0) DN[k2] = Math.min(1, Math.max(0, (DP[k2] - lo2) / (hi2 - lo2 || 1)));
    }
    const Dm = new Float32Array(N2); for (let k2 = 0; k2 < N2; k2++) Dm[k2] = DN[k2] >= 0 ? DN[k2] : 0;
    const Db = A.blur(Dm, ow, OH, pxu * 0.008); for (let k2 = 0; k2 < N2; k2++) DD[k2] = DN[k2] >= 0 ? DN[k2] - Db[k2] : 0;
  }
  // détail des mains (articulations, plis, ongles) tiré des ombres de la photo
  let LD = null;
  if (skinOnly) { const Lm = new Float32Array(N2); for (let k2 = 0; k2 < n; k2++) Lm[k2] = (rgba[k2 * 4] * 0.3 + rgba[k2 * 4 + 1] * 0.59 + rgba[k2 * 4 + 2] * 0.11) / 255; const a1 = A.blur(Lm, ow, OH, pxu * 0.002), a2b = A.blur(Lm, ow, OH, pxu * 0.012); LD = new Float32Array(N2); for (let k2 = 0; k2 < N2; k2++) LD[k2] = (a1[k2] - a2b[k2]) * 0.035; }
  for (let k2 = 0; k2 < N2; k2++) {
    if (!M2[k2]) continue;
    const r = Math.max(RB[k2], D2[k2], 1), dd = Math.min(D2[k2], r);
    let hu = Math.sqrt(Math.max(0, dd * (2 * r - dd))) / pxu;
    hu = 0.15 * Math.tanh(hu / 0.15);
    if (DN && DN[k2] >= 0) {
      // le gonflement garde les bords au mur ; la profondeur fait avancer ce qui
      // est devant (doigts, pouce, dos de la main) ; son détail creuse les plis
      const edge = Math.min(1, dd / (pxu * 0.004));
      hu = hu * (0.45 + 0.95 * DN[k2]) + DD[k2] * 0.022 * edge;
    } else if (skinOnly && LD) hu += LD[k2] * Math.min(1, dd / (pxu * 0.006));
    if (OC[k2]) hu += 0.017; // (× 1,6 dans la galerie : juste devant la toile)
    if (BH[k2]) hu = Math.min(hu, 0.008);
    H2[k2] = hu; hmax = Math.max(hmax, hu);
  }
  const HS = A.HS, Hs = A.blur(H2, ow, OH, pxu * 0.0025);
  // béton : marbrures douces (comme le sol), granulats, pores (cavités)
  let seed = 1234; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const n1 = new Float32Array(N2), n2 = new Float32Array(N2), PO = new Float32Array(N2);
  for (let k2 = 0; k2 < N2; k2++) { n1[k2] = rnd(); n2[k2] = rnd(); }
  const m1 = A.blur(n1, ow, OH, pxu * 0.05), m2 = A.blur(n2, ow, OH, pxu * 0.012), m3 = A.blur(n2, ow, OH, pxu * 0.0015);
  const np = Math.round(N2 / (pxu * pxu) * 1500); // (pores plus rares et plus fins : sur une main, de grosses taches)
  for (let t = 0; t < np; t++) { const x = rnd() * ow, y = rnd() * OH, r = (0.5 + rnd() * rnd() * 2.0) * pxu * 0.0009; for (let j = Math.floor(y - r - 1); j <= y + r + 1; j++) for (let i = Math.floor(x - r - 1); i <= x + r + 1; i++) { if (i < 0 || j < 0 || i >= ow || j >= OH) continue; const d0 = Math.hypot(i - x, j - y) / r; if (d0 < 1) PO[j * ow + i] = Math.max(PO[j * ow + i], Math.sqrt(1 - d0 * d0)); } }
  const lo = (a) => { let mn = 1, mx = 0; for (let k2 = 0; k2 < N2; k2 += 7) { mn = Math.min(mn, a[k2]); mx = Math.max(mx, a[k2]); } return (v) => (v - mn) / (mx - mn || 1); };
  const f1 = lo(m1), f2 = lo(m2), f3 = lo(m3);
  const out = {};
  for (const [sfx, sc] of [['', 1], ['-m', 0.5]]) {
    const aw = Math.round(ow * sc), ah = Math.round(OH * sc), at = (arr, i, j) => arr[Math.min(OH - 1, Math.floor(j / sc)) * ow + Math.min(ow - 1, Math.floor(i / sc))];
    out['corps-a' + sfx] = await A.save(name + '/corps-a' + sfx + '.jpg', aw, ah, (d) => { for (let j = 0; j < ah; j++) for (let i = 0; i < aw; i++) { const k2 = j * aw + i, v = at(M2, i, j) ? 255 : 0; d[k2 * 4] = d[k2 * 4 + 1] = d[k2 * 4 + 2] = v; d[k2 * 4 + 3] = 255; } }, 'image/jpeg', 0.95);
    out['corps-h' + sfx] = await A.save(name + '/corps-h' + sfx + '.jpg', aw, ah, (d) => { for (let j = 0; j < ah; j++) for (let i = 0; i < aw; i++) { const k2 = j * aw + i, v = Math.round(Math.min(1, at(Hs, i, j) / (HS * 1.4)) * 255); d[k2 * 4] = d[k2 * 4 + 1] = d[k2 * 4 + 2] = v; d[k2 * 4 + 3] = 255; } }, 'image/jpeg', 0.95);
    out['corps-c' + sfx] = await A.save(name + '/corps-c' + sfx + '.jpg', aw, ah, (d) => { for (let j = 0; j < ah; j++) for (let i = 0; i < aw; i++) { const k2 = j * aw + i; const a = f1(at(m1, i, j)), b = f2(at(m2, i, j)), c = f3(at(m3, i, j)), po = at(PO, i, j); let v = 0.62 + 0.10 * (a - 0.5) + 0.06 * (b - 0.5) + 0.05 * (c - 0.5) - 0.16 * po; const wa = 0.01 * (a - 0.5); d[k2 * 4] = Math.max(0, Math.min(255, (v + wa) * 188)); d[k2 * 4 + 1] = Math.max(0, Math.min(255, v * 192)); d[k2 * 4 + 2] = Math.max(0, Math.min(255, (v - wa) * 198)); d[k2 * 4 + 3] = 255; } }, 'image/jpeg', 0.92);
    const kk = pxu * sc;
    out['corps-n' + sfx] = await A.save(name + '/corps-n' + sfx + '.jpg', aw, ah, (d) => { const hh = (i, j) => at(Hs, Math.min(aw - 1, Math.max(0, i)), Math.min(ah - 1, Math.max(0, j))) - 0.0006 * at(PO, Math.min(aw - 1, Math.max(0, i)), Math.min(ah - 1, Math.max(0, j))) - 0.0003 * f3(at(m3, Math.min(aw - 1, Math.max(0, i)), Math.min(ah - 1, Math.max(0, j)))); for (let j = 0; j < ah; j++) for (let i = 0; i < aw; i++) { const k2 = j * aw + i, gx = (hh(i + 1, j) - hh(i - 1, j)) * 0.5 * kk, gy = (hh(i, j + 1) - hh(i, j - 1)) * 0.5 * kk, l = Math.hypot(gx, gy, 1); d[k2 * 4] = (-gx / l * 0.5 + 0.5) * 255; d[k2 * 4 + 1] = (gy / l * 0.5 + 0.5) * 255; d[k2 * 4 + 2] = (1 / l * 0.5 + 0.5) * 255; d[k2 * 4 + 3] = 255; } }, 'image/jpeg', 0.92);
  }
  const v1n = v0 + OH / pxu;
  // MORCEAUX : un rectangle par main (composantes proches fusionnées), pour un
  // maillage dense là où il y a de la matière (u, v en unités de toile)
  const pieces = [];
  { const g = 8, gw2 = Math.ceil(ow / g), gh2 = Math.ceil(OH / g), occ = new Uint8Array(gw2 * gh2);
    for (let k2 = 0; k2 < N2; k2++) if (M2[k2] && !BH[k2]) occ[((k2 / ow / g) | 0) * gw2 + (((k2 % ow) / g) | 0)] = 1;
    const seen = new Uint8Array(gw2 * gh2);
    for (let c0 = 0; c0 < gw2 * gh2; c0++) if (occ[c0] && !seen[c0]) { let bx0 = 1e9, by0 = 1e9, bx1 = -1, by1 = -1; const st = [c0]; seen[c0] = 1; while (st.length) { const c1 = st.pop(), x = c1 % gw2, y = (c1 / gw2) | 0; bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= gw2 || yy >= gh2) continue; const c2 = yy * gw2 + xx; if (occ[c2] && !seen[c2]) { seen[c2] = 1; st.push(c2); } } } pieces.push([bx0 * g, by0 * g, (bx1 + 1) * g, (by1 + 1) * g]); }
  }
  const mg = pxu * 0.02, piecesU = pieces.filter((r) => (r[2] - r[0]) * (r[3] - r[1]) > 60 * 60).map(([x0p, y0p, x1p, y1p]) => [u0 + Math.max(0, x0p - mg) / pxu, u0 + Math.min(ow, x1p + mg) / pxu, v0 + Math.max(0, y0p - mg) / pxu, v0 + Math.min(OH, y1p + mg) / pxu].map((v) => +v.toFixed(4)));
  let jmax = 0; for (let k2 = 0; k2 < N2; k2++) if (M2[k2] && !BH[k2]) jmax = Math.max(jmax, (k2 / ow) | 0);
  const vb = v0 + (jmax + 1) / pxu; // le vrai bas de la sculpture
  return { u0: +u0.toFixed(4), u1: +u1.toFixed(4), v0: +v0.toFixed(4), v1: +v1n.toFixed(4), vb: +vb.toFixed(4), pieces: piecesU, hmax: +hmax.toFixed(4), ow, oh: OH, ...out };
};
// ---- Profondeur estimée (Depth Anything V2 small, Apache-2.0, Transformers.js) ----
// Pour un rectangle de la photo : une carte de profondeur relative (plus grand =
// plus proche). Sert à sculpter les mains avec leur vrai relief (doigts,
// articulations, creux de la paume) au lieu d'un simple gonflement.
A.depthPipe = null;
A.depth = async (name, box) => {
  if (!A.depthPipe) {
    const T = await import('/node_modules/@huggingface/transformers/dist/transformers.min.js');
    T.env.allowLocalModels = false;
    let dev = 'webgpu'; try { if (!navigator.gpu || !(await navigator.gpu.requestAdapter())) dev = 'wasm'; } catch { dev = 'wasm'; }
    A.depthPipe = await T.pipeline('depth-estimation', 'onnx-community/depth-anything-v2-small', { device: dev, dtype: 'fp32' });
    A.depthDev = dev; A.T = T;
  }
  const im = await A.load('/in/' + name + '.png');
  const [x0, y0, x1, y1] = box.map(Math.round), w = x1 - x0, h = y1 - y0;
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  g.fillStyle = '#7a7670'; g.fillRect(0, 0, w, h); g.drawImage(im, -x0, -y0);
  const blob = await c.convertToBlob({ type: 'image/png' }), url = URL.createObjectURL(blob);
  const out = await A.depthPipe(url);
  const d = out.depth; // RawImage niveaux de gris, à la taille de l'entrée
  const data = new Float32Array(d.width * d.height), ch = d.channels || 1;
  for (let i = 0; i < d.width * d.height; i++) data[i] = d.data[i * ch] / 255;
  return { box: [x0, y0, x1, y1], w: d.width, h: d.height, data, dev: A.depthDev };
};
A.depthAt = (D, x, y) => { if (!D) return null; for (const z of D) { const [x0, y0, x1, y1] = z.box; if (x >= x0 && x < x1 && y >= y0 && y < y1) { const i = Math.min(z.w - 1, Math.floor((x - x0) / (x1 - x0) * z.w)), j = Math.min(z.h - 1, Math.floor((y - y0) / (y1 - y0) * z.h)); return z.data[j * z.w + i]; } } return null; };
