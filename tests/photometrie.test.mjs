// Scan par photométrie (outils/oeuvres/photometrie-core.js) : on fabrique une
// fausse toile dont on connaît le relief exact, on la « photographie » sous
// plusieurs lampes rasantes (avec la chute de lumière d'une lampe proche et
// des couleurs qui varient), puis on vérifie que l'outil retrouve les
// normales, la hauteur et le côté de la lampe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lightFromAzEl, estimateAzimuth, estimateAzimuths, flatField, solveNormals, detilt, integrate } from '../outils/oeuvres/photometrie-core.js';

const W = 160, H = 128;
// Relief : des empâtements (bosses gaussiennes) de 2 à 4 px de haut.
function heightField() {
  const h = new Float32Array(W * H);
  const bumps = [[40, 30, 3, 7], [100, 40, 4, 9], [70, 90, 2.5, 6], [130, 95, 3.5, 8], [25, 100, 2, 5]];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = 0;
    for (const [bx, by, a, s] of bumps) v += a * Math.exp(-((x - bx) ** 2 + (y - by) ** 2) / (2 * s * s));
    h[y * W + x] = v;
  }
  return h;
}
// Normales exactes (x à droite, y vers le HAUT, z vers l'appareil).
function normalsOf(h) {
  const nx = new Float32Array(W * H), ny = new Float32Array(W * H), nz = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    const hx = (h[y * W + Math.min(W - 1, x + 1)] - h[y * W + Math.max(0, x - 1)]) / 2;
    const hrow = (h[Math.min(H - 1, y + 1) * W + x] - h[Math.max(0, y - 1) * W + x]) / 2; // vers le bas
    const l = Math.hypot(hx, hrow, 1);
    nx[i] = -hx / l; ny[i] = hrow / l; nz[i] = 1 / l;
  }
  return { nx, ny, nz };
}
// Photos : Lambert × couleur de la peinture × chute de lumière de la lampe.
function shoot(n, lights) {
  return lights.map((L, k) => {
    const az = Math.atan2(L[1], L[0]), img = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const albedo = 0.35 + 0.5 * (0.5 + 0.5 * Math.sin(x * 0.07 + k * 0) * Math.cos(y * 0.05));
      const fall = 1 + 0.35 * ((x - W / 2) / W * Math.cos(az) + (H / 2 - y) / H * Math.sin(az));
      img[i] = albedo * fall * Math.max(0, n.nx[i] * L[0] + n.ny[i] * L[1] + n.nz[i] * L[2]);
    }
    return img;
  });
}
const angErr = (a, b, i) => Math.acos(Math.min(1, a.nx[i] * b.nx[i] + a.ny[i] * b.ny[i] + a.nz[i] * b.nz[i])) * 180 / Math.PI;
const LIGHTS = [0, 60, 120, 180, 240, 300].map((az) => lightFromAzEl(az, 30));

test('lightFromAzEl : 0° = droite, 90° = haut, élévation 90° = face à la toile', () => {
  const r = lightFromAzEl(0, 0), u = lightFromAzEl(90, 0), f = lightFromAzEl(123, 90);
  assert.ok(Math.abs(r[0] - 1) < 1e-9 && Math.abs(r[1]) < 1e-9 && Math.abs(r[2]) < 1e-9);
  assert.ok(Math.abs(u[1] - 1) < 1e-9);
  assert.ok(Math.abs(f[2] - 1) < 1e-9);
});

test('estimateAzimuth : retrouve le côté de la lampe (le côté le plus éclairé)', () => {
  const n = normalsOf(new Float32Array(W * H));
  for (const az of [0, 90, 180, 270, 45]) {
    const [img] = shoot(n, [lightFromAzEl(az, 30)]);
    const est = estimateAzimuth(img, W, H);
    const d = Math.abs(((est - az + 540) % 360) - 180);
    assert.ok(d < 15, `lampe à ${az}° : estimée à ${est.toFixed(1)}°`);
  }
});

test('estimateAzimuths : une peinture très contrastée ne trompe pas (on compare les photos entre elles)', () => {
  const n = normalsOf(heightField()), AZ = [0, 45, 90, 135, 180, 225, 270, 315];
  // des couleurs qui varient beaucoup, surtout d'un côté de la toile
  const imgs = shoot(n, AZ.map((az) => lightFromAzEl(az, 25))).map((im) => {
    const o = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) o[y * W + x] = im[y * W + x] * (0.5 + 1.6 * (x / W) ** 2 + 0.4 * Math.sin(y * 0.2));
    return o;
  });
  const est = estimateAzimuths(imgs, W, H);
  AZ.forEach((az, k) => {
    const d = Math.abs(((est[k] - az + 540) % 360) - 180);
    assert.ok(d < 15, `lampe à ${az}° : estimée à ${est[k].toFixed(1)}°`);
  });
});

test('solveNormals : normales retrouvées malgré la chute de lumière et les couleurs', () => {
  const h = heightField(), n = normalsOf(h);
  const imgs = shoot(n, LIGHTS).map((im) => flatField(im, W, H, 24));
  const s = solveNormals(imgs, LIGHTS, W, H);
  const d = detilt(s.nx, s.ny, s.nz, W, H, 24);
  let sum = 0, c = 0;
  for (let y = 10; y < H - 10; y++) for (let x = 10; x < W - 10; x++) { sum += angErr(d, n, y * W + x); c++; }
  const mean = sum / c;
  assert.ok(mean < 3, `erreur moyenne ${mean.toFixed(2)}°`);
});

test('solveNormals robuste : une ombre portée sur une photo ne fausse pas le résultat', () => {
  const h = heightField(), n = normalsOf(h);
  const lights = [0, 45, 90, 135, 180, 225, 270, 315].map((az) => lightFromAzEl(az, 30));
  const imgs = shoot(n, lights).map((im) => flatField(im, W, H, 24));
  // une ombre noire sur une zone de la 3e photo
  for (let y = 40; y < 80; y++) for (let x = 50; x < 110; x++) imgs[2][y * W + x] *= 0.05;
  const s = detilt(...Object.values(solveNormals(imgs, lights, W, H, { robust: true })).slice(0, 3), W, H, 24);
  let sum = 0, c = 0;
  for (let y = 45; y < 75; y++) for (let x = 55; x < 105; x++) { sum += angErr(s, n, y * W + x); c++; }
  assert.ok(sum / c < 4, `erreur dans l'ombre ${(sum / c).toFixed(2)}°`);
});

test('integrate : la hauteur retrouvée suit le vrai relief (corrélation > 0,98)', () => {
  const h = heightField(), n = normalsOf(h);
  const hr = integrate(n.nx, n.ny, n.nz, W, H);
  let ma = 0, mb = 0; for (let i = 0; i < W * H; i++) { ma += h[i]; mb += hr[i]; }
  ma /= W * H; mb /= W * H;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < W * H; i++) { const a = h[i] - ma, b = hr[i] - mb; sab += a * b; saa += a * a; sbb += b * b; }
  const r = sab / Math.sqrt(saa * sbb);
  assert.ok(r > 0.98, `corrélation ${r.toFixed(4)}`);
  // et à la bonne échelle (en pixels) : l'écart-type est le même à 15 % près
  const k = Math.sqrt(sbb / saa);
  assert.ok(k > 0.85 && k < 1.15, `échelle ${k.toFixed(3)}`);
});
