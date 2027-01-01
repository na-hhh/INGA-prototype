// ---- Redresser une toile photographiée de biais ----
// Les 4 coins cliqués (haut gauche, haut droit, bas droit, bas gauche) :
// une homographie envoie le carré unité sur ce quadrilatère ; on lit la photo
// en chaque point de l'image redressée (bilinéaire).

export function homographie(q) { // q = [hg, hd, bd, bg], (u, v) ∈ [0,1]² → photo
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1, g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, c = x0, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3, f = y0;
  return (u, v) => { const w = g * u + h * v + 1; return [(a * u + b * v + c) / w, (d * u + e * v + f) / w]; };
}

// id : ImageData de la photo ; renvoie { width, height, data } (RGBA) redressé.
export function redresser(id, q, ow, oh) {
  const { width: W, height: H, data } = id, M = homographie(q), out = new Uint8ClampedArray(ow * oh * 4);
  for (let j = 0; j < oh; j++) for (let i = 0; i < ow; i++) {
    const [x, y] = M((i + 0.5) / ow, (j + 0.5) / oh);
    const xi = Math.min(W - 2, Math.max(0, Math.floor(x - 0.5))), yi = Math.min(H - 2, Math.max(0, Math.floor(y - 0.5)));
    const fx = Math.min(1, Math.max(0, x - 0.5 - xi)), fy = Math.min(1, Math.max(0, y - 0.5 - yi)), o = (j * ow + i) * 4;
    for (let k = 0; k < 4; k++) {
      const p = (yi * W + xi) * 4 + k;
      out[o + k] = (data[p] * (1 - fx) + data[p + 4] * fx) * (1 - fy) + (data[p + W * 4] * (1 - fx) + data[p + W * 4 + 4] * fx) * fy;
    }
  }
  return { width: ow, height: oh, data: out };
}
