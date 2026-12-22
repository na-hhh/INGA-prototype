// Le ruisseau dans une salle (voir docs/superpowers/specs/2026-12-14-ruisseau-bassins-design.md).
// Les DEUX ruisseaux du couloir (un contre chaque mur) entrent dans la salle
// et filent droit vers le bassin : chacun s'y jette par-dessus la paroi côté
// porte (un bec par ruisseau). Une dalle-pont enjambe chaque rigole à
// mi-chemin. Tout est en rectangles alignés sur les axes [x0, x1, z0, z1],
// sans recouvrement : le sol, le lit, les parois et la fumée en sont tirés.

export const GAP = 0.9; // écart entre l'eau et le bord du bassin
export const GAP_MAX = 1.6;
export const BRIDGE_W = 1.2; // largeur d'une dalle-pont (le long de l'eau)
export const BRIDGE_OVER = 0.15; // débord de la dalle de chaque côté de l'eau
export const POOL_WATER_Y = -0.34; // eau des bassins (rigoles : -0,09)
export const POOL_BED_Y = -0.79; // fond des bassins (~45 cm d'eau)

const rect = (a, b, c, d) => [Math.min(a, b), Math.max(a, b), Math.min(c, d), Math.max(c, d)];
const hits = (a, b) => Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > 1e-6 && Math.min(a[3], b[3]) - Math.max(a[2], b[2]) > 1e-6;

// zIns : le milieu (en z) de chaque ruisseau du couloir.
export function roomStreamLayout({ sx, near, zIns, zW, pool, keepOut = [] }) {
  const [px0, px1, pz0, pz1] = pool;
  const xNear = sx > 0 ? px0 : px1;
  const blocked = (r) => keepOut.some((k) => hits(r, k));
  const fail = (what) => { throw new Error(`roomStreamLayout : ${what} coupé par un obstacle`); };
  const channels = [], spouts = [], bridges = [];
  for (const zIn of zIns) {
    if (zIn - zW / 2 < pz0 + 0.15 || zIn + zW / 2 > pz1 - 0.15) throw new Error('roomStreamLayout : le ruisseau ne tombe pas en face du bassin');
    const ch = rect(near, xNear, zIn - zW / 2, zIn + zW / 2);
    if (blocked(ch)) fail('une rigole');
    channels.push(ch);
    spouts.push({ x: xNear, z: zIn, dir: sx, axis: 'x' });
    // le pont : à mi-chemin, décalé si un obstacle le gêne
    const span = Math.abs(xNear - near), mid = (near + xNear) / 2;
    let br = null;
    for (let k = 0; k <= 8 && !br; k++) for (const sg of k ? [1, -1] : [1]) {
      const bx = mid + sg * k * 0.25 * sx;
      if (Math.abs(bx - near) < BRIDGE_W / 2 + 0.6 || Math.abs(bx - xNear) < BRIDGE_W / 2 + 0.4) continue;
      const r = rect(bx - BRIDGE_W / 2, bx + BRIDGE_W / 2, zIn - zW / 2 - BRIDGE_OVER, zIn + zW / 2 + BRIDGE_OVER);
      if (!blocked(r)) { br = r; break; }
    }
    if (!br && span > BRIDGE_W + 1) fail('le pont');
    if (br) bridges.push(br);
  }
  return { channels, spouts, bridges };
}
