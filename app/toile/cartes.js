// ---- Du scan aux fichiers de la galerie ----
// Mêmes cartes, mêmes tailles, mêmes conventions que la galerie INGA :
//   couleur.jpg (2 048 px) / couleur-m.jpg (1 536 px)   la photo redressée
//   hauteur.jpg (1 024) / hauteur-m.jpg (512)           soulève la toile
//   relief.jpg (≤ 2 560) / relief-m.jpg (1 024)         normales : R = x
//     (droite), G = y (haut), B = z (vers nous), chacune 0,5 + 0,5·n
//   ombre.jpg, brillance.jpg (1 024)                    creux, crêtes
//   meta.json                                           taille, point riche
import { resample, blur } from './photometrie.js';

export const SRGB = (v) => { v = Math.min(1, Math.max(0, v)); return Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255); };
export const LIN = (() => { const t = new Float32Array(256); for (let i = 0; i < 256; i++) { const c = i / 255; t[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; } return t; })();

export async function jpeg(w, h, fill, q = 0.92) {
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d'), id = g.createImageData(w, h);
  fill(id.data); g.putImageData(id, 0, 0);
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: q })).arrayBuffer());
}
const tailles = (ow, oh) => (L) => { const k = L / Math.max(ow, oh); return [Math.round(ow * k), Math.round(oh * k)]; };

// s : { n: {nx,ny,nz} (ow×oh), Hn (iw×ih, 0…1), iw, ih, ow, oh,
//       rgb: [R, G, B] Float32 linéaires (ow×oh) } → [{ name, data }]
export async function cartesToile(s, progres = () => {}) {
  const { n, Hn, iw, ih, ow, oh, rgb } = s, sz = tailles(ow, oh), out = [];
  const gris = (arr, w, h, q) => jpeg(w, h, (d) => { for (let i = 0; i < w * h; i++) { const v = Math.round(arr[i] * 255); d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; } }, q);
  // couleur
  let cw = 0, ch = 0, wall = [0, 0, 0];
  for (const [nm, L] of [['couleur', 2048], ['couleur-m', 1536]]) {
    const [w, h] = sz(L), c = rgb.map((a) => resample(a, ow, oh, w, h));
    if (nm === 'couleur') { cw = w; ch = h; let r = 0, g = 0, b = 0; for (let i = 0; i < w * h; i++) { r += SRGB(c[0][i]); g += SRGB(c[1][i]); b += SRGB(c[2][i]); } wall = [r, g, b].map((v) => Math.round(v / (w * h))); }
    out.push({ name: nm + '.jpg', data: await jpeg(w, h, (d) => { for (let i = 0; i < w * h; i++) { d[i * 4] = SRGB(c[0][i]); d[i * 4 + 1] = SRGB(c[1][i]); d[i * 4 + 2] = SRGB(c[2][i]); d[i * 4 + 3] = 255; } }) });
    progres(nm);
  }
  for (const [nm, L] of [['hauteur', 1024], ['hauteur-m', 512]]) { const [w, h] = sz(L); out.push({ name: nm + '.jpg', data: await gris(resample(Hn, iw, ih, w, h), w, h, 0.95) }); progres(nm); }
  for (const [nm, L] of [['relief', Math.min(2560, Math.max(ow, oh))], ['relief-m', 1024]]) {
    const [w, h] = sz(L), x = resample(n.nx, ow, oh, w, h), y = resample(n.ny, ow, oh, w, h), z = resample(n.nz, ow, oh, w, h);
    out.push({ name: nm + '.jpg', data: await jpeg(w, h, (d) => { for (let i = 0; i < w * h; i++) { const l = Math.hypot(x[i], y[i], z[i]) || 1; d[i * 4] = (x[i] / l * 0.5 + 0.5) * 255; d[i * 4 + 1] = (y[i] / l * 0.5 + 0.5) * 255; d[i * 4 + 2] = (z[i] / l * 0.5 + 0.5) * 255; d[i * 4 + 3] = 255; } }, 0.93) });
    progres(nm);
  }
  // ombre (creux) et brillance (crêtes), d'après la hauteur ; le point le
  // plus riche (là où la matière bouge le plus) pour le zoom de la galerie
  const [w, h] = sz(1024), hh = resample(Hn, iw, ih, w, h), bl = blur(hh, w, h, 6), ao = new Float32Array(w * h), ro = new Float32Array(w * h), en = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { const c = bl[i] - hh[i]; ao[i] = Math.min(1, Math.max(0.35, 1 - Math.max(0, c) * 3.2 - (1 - hh[i]) * 0.18)); ro[i] = Math.min(1, Math.max(0.3, 0.82 - Math.max(0, -c) * 2.6 - hh[i] * 0.12)); en[i] = Math.abs(c); }
  out.push({ name: 'ombre.jpg', data: await gris(ao, w, h, 0.92) }, { name: 'brillance.jpg', data: await gris(ro, w, h, 0.92) });
  progres('ombre, brillance');
  const eb = blur(en, w, h, w / 16); let best = 0, bi = 0;
  for (let y = Math.round(h * 0.15); y < h * 0.85; y++) for (let x = Math.round(w * 0.15); x < w * 0.85; x++) if (eb[y * w + x] > best) { best = eb[y * w + x]; bi = y * w + x; }
  const meta = { px: [cw, ch], aspect: +(cw / ch).toFixed(4), detail: [+((bi % w) / w).toFixed(3), +(Math.floor(bi / w) / h).toFixed(3)], wall, gain: [1, 1, 1] };
  out.push({ name: 'meta.json', data: new TextEncoder().encode(JSON.stringify(meta)) });
  return out;
}
