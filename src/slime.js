// ---- Moisissure (Physarum) ----------------------------------------------------
// La simulation de Sebastian Lague (« Ant and Slime Simulations »), d'après
// Jeff Jones, « Characteristics of pattern formation and evolution in
// approximations of Physarum transport networks » (2010) : des agents avancent,
// déposent une trace, et tournent vers l'endroit où la trace est la plus forte
// parmi trois capteurs (devant, gauche, droite). La trace se diffuse et
// s'évapore. Des réseaux de veines en sortent seuls.
//
// Ici sur processeur, dans une grille : elle dessine le plan du musée
// (museum.js) et vit dans un tableau avec lequel on joue.
export function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// opts: w, h, agents, seed, sensorAngle (rad), sensorDist (cellules), turn (rad/pas),
//       speed (cellules/pas), deposit, decay (0–1 gardé par pas), diffuse (0–1),
//       spawn(i, rnd) → [x, y, cap], mask? (Uint8Array : 0 = interdit)
export function createSlime(opts) {
  const w = opts.w, h = opts.h, n = opts.agents;
  const P = {
    sensorAngle: 0.52, sensorDist: 9, turn: 0.45, speed: 1, deposit: 0.6, decay: 0.92, diffuse: 0.6, wobble: 0.12,
    ...opts,
  };
  const rnd = mulberry(opts.seed || 1);
  const trail = new Float32Array(w * h);
  const tmp = new Float32Array(w * h);
  const food = new Float32Array(w * h); // nourriture : trace entretenue à chaque pas
  const ax = new Float32Array(n), ay = new Float32Array(n), ah = new Float32Array(n);
  const mask = opts.mask || null;
  function respawn() {
    for (let i = 0; i < n; i++) {
      const s = opts.spawn ? opts.spawn(i, rnd) : [rnd() * w, rnd() * h, rnd() * 6.2832];
      ax[i] = s[0]; ay[i] = s[1]; ah[i] = s[2];
    }
  }
  respawn();
  const at = (x, y) => {
    const xi = x | 0, yi = y | 0;
    if (xi < 0 || yi < 0 || xi >= w || yi >= h) return -1;
    if (mask && !mask[yi * w + xi]) return -1;
    return trail[yi * w + xi];
  };
  function step() {
    const { sensorAngle: sa, sensorDist: sd, turn, speed, deposit, wobble } = P;
    for (let i = 0; i < n; i++) {
      const x = ax[i], y = ay[i];
      let a = ah[i];
      const f = at(x + Math.cos(a) * sd, y + Math.sin(a) * sd);
      const l = at(x + Math.cos(a - sa) * sd, y + Math.sin(a - sa) * sd);
      const r = at(x + Math.cos(a + sa) * sd, y + Math.sin(a + sa) * sd);
      const k = rnd();
      if (f >= l && f >= r) a += (k - 0.5) * wobble;        // tout droit
      else if (f < l && f < r) a += (k - 0.5) * 2 * turn;    // indécis : au hasard
      else if (l > r) a -= k * turn;
      else a += k * turn;
      let nx = x + Math.cos(a) * speed, ny = y + Math.sin(a) * speed;
      const xi = nx | 0, yi = ny | 0;
      if (nx < 0 || ny < 0 || xi >= w || yi >= h || (mask && !mask[yi * w + xi])) {
        // Un bord : on repart ailleurs, au hasard.
        a = rnd() * 6.2832;
        nx = x; ny = y;
      } else trail[yi * w + xi] += deposit;
      ax[i] = nx; ay[i] = ny; ah[i] = a;
    }
    // Diffusion (moyenne 3×3, séparée) et évaporation.
    const { decay, diffuse } = P;
    for (let y = 0; y < h; y++) {
      const o = y * w;
      for (let x = 0; x < w; x++) {
        const a = trail[o + (x > 0 ? x - 1 : x)], b = trail[o + x], c = trail[o + (x < w - 1 ? x + 1 : x)];
        tmp[o + x] = (a + b + c) / 3;
      }
    }
    for (let y = 0; y < h; y++) {
      const o = y * w, up = (y > 0 ? y - 1 : y) * w, dn = (y < h - 1 ? y + 1 : y) * w;
      for (let x = 0; x < w; x++) {
        const blur = (tmp[up + x] + tmp[o + x] + tmp[dn + x]) / 3;
        const v = (trail[o + x] + (blur - trail[o + x]) * diffuse) * decay + food[o + x];
        trail[o + x] = v > 8 ? 8 : v;
      }
    }
  }
  // Une tache de trace (ou de nourriture) autour de (x, y).
  function splat(arr, x, y, r, amount) {
    const x0 = Math.max(0, Math.floor(x - r)), x1 = Math.min(w - 1, Math.ceil(x + r));
    const y0 = Math.max(0, Math.floor(y - r)), y1 = Math.min(h - 1, Math.ceil(y + r));
    for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
      const d = Math.hypot(xx - x, yy - y) / r;
      if (d < 1) arr[yy * w + xx] += amount * (1 - d * d);
    }
  }
  return {
    w, h, n, P, trail, food, ax, ay, ah, step, respawn,
    deposit: (x, y, r, amount) => splat(trail, x, y, r, amount),
    feed: (x, y, r, amount) => splat(food, x, y, r, amount),
    // Souffle : les agents proches repartent en étoile.
    scatter(x, y, r) {
      for (let i = 0; i < n; i++) {
        const dx = ax[i] - x, dy = ay[i] - y;
        if (dx * dx + dy * dy < r * r) ah[i] = Math.atan2(dy, dx) + (rnd() - 0.5) * 0.6;
      }
    },
  };
}

// Flou en boîte répété (≈ gaussien), en place.
export function blurField(f, w, h, r, passes = 2) {
  const t = new Float32Array(f.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      let s = 0;
      const o = y * w;
      for (let x = -r; x <= r; x++) s += f[o + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        t[o + x] = s / (2 * r + 1);
        s += f[o + Math.min(w - 1, x + r + 1)] - f[o + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += t[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        f[y * w + x] = s / (2 * r + 1);
        s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x];
      }
    }
  }
  return f;
}
