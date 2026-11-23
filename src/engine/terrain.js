import * as THREE from 'three';

// Heightmap terrain: a square grid of heights (0..1, times the terrain's
// height), either generated from noise, read from a picture, or sculpted.
// Sculpted or imported heights are kept in the level as base64.

const hash = (x, y, s) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const smooth = (t) => t * t * (3 - 2 * t);
function noise(x, y, s) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = smooth(x - ix), fy = smooth(y - iy);
  const a = hash(ix, iy, s), b = hash(ix + 1, iy, s), c = hash(ix, iy + 1, s), d = hash(ix + 1, iy + 1, s);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

export function generateHeights(el) {
  const n = el.resolution, out = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1), v = j / (n - 1);
      let f = el.frequency, amp = 1, sum = 0, total = 0;
      for (let o = 0; o < el.octaves; o++) {
        const v0 = noise(u * f + 31.7, v * f + 17.3, el.seed + o * 101);
        const ridge = 1 - Math.abs(v0 * 2 - 1);
        sum += amp * (v0 + (ridge * ridge - v0) * el.ridged);
        total += amp;
        amp *= el.gain;
        f *= 2;
      }
      let h = sum / total;
      // Flat towards the edges, so the terrain meets the ground around it.
      const e = Math.min(u, v, 1 - u, 1 - v) * 2;
      if (el.falloff > 0) h *= smooth(Math.min(1, e / el.falloff));
      out[j * n + i] = h;
    }
  }
  return out;
}

export function encodeHeights(a) {
  const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}
export function decodeHeights(s) {
  const bin = atob(s), b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return new Float32Array(b.buffer);
}

// The same relief at another resolution.
export function resample(h, n) {
  const m = Math.round(Math.sqrt(h.length)), out = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * (m - 1), y = (j / (n - 1)) * (m - 1);
      const x0 = Math.min(m - 2, Math.floor(x)), y0 = Math.min(m - 2, Math.floor(y)), fx = x - x0, fy = y - y0;
      const a = h[y0 * m + x0], b = h[y0 * m + x0 + 1], c = h[(y0 + 1) * m + x0], d = h[(y0 + 1) * m + x0 + 1];
      out[j * n + i] = a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
    }
  }
  return out;
}

// The heights of a terrain element, from its saved relief or its noise.
export function heightsOf(el) {
  if (el.heights) {
    try {
      const h = decodeHeights(el.heights);
      if (h.length === el.resolution * el.resolution) return h;
      if (Number.isInteger(Math.sqrt(h.length))) return resample(h, el.resolution);
    } catch { /* fall back on the noise */ }
  }
  return generateHeights(el);
}

// Heights from a greyscale picture.
export async function heightsFromImage(file, n) {
  const img = await createImageBitmap(file);
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, n, n);
  const d = g.getImageData(0, 0, n, n).data, out = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) out[i] = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) / 255;
  return out;
}

const low = new THREE.Color(), high = new THREE.Color(), steep = new THREE.Color(), tmp = new THREE.Color();

// Colours by height and slope; called again whenever the relief changes.
export function paint(geometry, el, heights) {
  const col = geometry.attributes.color, nor = geometry.attributes.normal;
  low.set(el.colorLow); high.set(el.colorHigh); steep.set(el.colorSteep);
  let min = Infinity, max = -Infinity;
  for (const h of heights) { if (h < min) min = h; if (h > max) max = h; }
  const span = Math.max(1e-5, max - min);
  for (let i = 0; i < heights.length; i++) {
    const t = smooth((heights[i] - min) / span);
    const s = Math.min(1, Math.max(0, (1 - nor.getY(i) - 0.18) / 0.3));
    tmp.copy(low).lerp(high, t).lerp(steep, smooth(s));
    col.setXYZ(i, tmp.r, tmp.g, tmp.b);
  }
  col.needsUpdate = true;
}

export function terrainGeometry(el, heights) {
  const n = el.resolution;
  const g = new THREE.PlaneGeometry(el.width, el.depth, n - 1, n - 1);
  g.rotateX(-Math.PI / 2);
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * n * 3), 3));
  setHeights(g, el, heights);
  return g;
}

export function setHeights(g, el, heights) {
  const pos = g.attributes.position;
  for (let i = 0; i < heights.length; i++) pos.setY(i, heights[i] * el.heightScale);
  pos.needsUpdate = true;
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  paint(g, el, heights);
}

// One touch of the brush at a point in the terrain's own space.
// `amount` is metres for raise / lower, a 0..1 blend for smooth / level.
export function sculpt(el, heights, x, z, tool, radius, amount) {
  const n = el.resolution, sx = el.width / (n - 1), sz = el.depth / (n - 1);
  const ci = (x + el.width / 2) / sx, cj = (z + el.depth / 2) / sz;
  const ri = Math.ceil(radius / sx), rj = Math.ceil(radius / sz);
  const i0 = Math.max(0, Math.floor(ci - ri)), i1 = Math.min(n - 1, Math.ceil(ci + ri));
  const j0 = Math.max(0, Math.floor(cj - rj)), j1 = Math.min(n - 1, Math.ceil(cj + rj));
  const k = el.heightScale || 1;
  const at = (i, j) => heights[Math.min(n - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i))];
  const centre = at(Math.round(ci), Math.round(cj));
  const src = tool === 'smooth' ? heights.slice() : null;
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const d = Math.hypot((i - ci) * sx, (j - cj) * sz) / radius;
      if (d >= 1) continue;
      const w = smooth(1 - d), q = j * n + i;
      if (tool === 'raise') heights[q] += (amount * w) / k;
      else if (tool === 'lower') heights[q] -= (amount * w) / k;
      else if (tool === 'flatten') heights[q] += (centre - heights[q]) * Math.min(1, amount * w);
      else {
        const s = (i, j) => src[Math.min(n - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i))];
        const mean = (s(i - 1, j) + s(i + 1, j) + s(i, j - 1) + s(i, j + 1) + s(i, j)) / 5;
        heights[q] += (mean - heights[q]) * Math.min(1, amount * w);
      }
    }
  }
}
