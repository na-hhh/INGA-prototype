// Le ruisseau dans une salle (voir docs/superpowers/specs/2026-12-14-ruisseau-bassins-design.md).
// Depuis la porte, la rigole avance dans l'axe, puis se divise en T à GAP du
// bassin. Les deux bras longent ses côtés latéraux (z0 et z1), à distance,
// jusqu'au milieu du bassin, et se retournent vers lui : l'eau y tombe en
// cascade par-dessus la paroi (les becs). Des dalles-ponts couvrent la barre
// du T (passage central vers le bassin) et chaque bras.
// Tout est en rectangles alignés sur les axes [x0, x1, z0, z1], sans
// recouvrement : le sol, le lit, les parois et l'eau en sont tirés.

export const GAP = 0.9; // écart entre l'eau et le bord du bassin
export const GAP_MAX = 1.6;
export const BRIDGE_W = 1.2; // largeur d'une dalle-pont (le long de l'eau)
export const BRIDGE_OVER = 0.15; // débord de la dalle de chaque côté de l'eau
export const POOL_WATER_Y = -0.34; // eau des bassins (rigoles : -0,09)
export const POOL_BED_Y = -0.79; // fond des bassins (~45 cm d'eau)

const rect = (a, b, c, d) => [Math.min(a, b), Math.max(a, b), Math.min(c, d), Math.max(c, d)];
const hits = (a, b) => Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > 1e-6 && Math.min(a[3], b[3]) - Math.max(a[2], b[2]) > 1e-6;

export function roomStreamLayout({ sx, near, zIn, zW, pool, keepOut = [] }) {
  const [px0, px1, pz0, pz1] = pool;
  const xNear = sx > 0 ? px0 : px1, xm = (px0 + px1) / 2, zc = (pz0 + pz1) / 2;
  const blocked = (r) => keepOut.some((k) => hits(r, k));
  const fail = (what) => { throw new Error(`roomStreamLayout : ${what} coupé par un obstacle`); };
  // Les bras : côté sud (z < z0) et côté nord (z > z1), écart réglé à part.
  const side = (s, g) => {
    const zInner = s < 0 ? pz0 - g : pz1 + g, zOuter = zInner + s * zW;
    const arm = rect(xNear - sx * GAP, xm + sx * zW / 2, zInner, zOuter);
    const back = rect(xm - zW / 2, xm + zW / 2, s < 0 ? pz0 : pz1, zInner); // retour vers le bassin
    const bx = (xNear - sx * GAP + xm) / 2;
    const bridge = rect(bx - BRIDGE_W / 2, bx + BRIDGE_W / 2, zInner - s * BRIDGE_OVER, zOuter + s * BRIDGE_OVER);
    return { arm, back, bridge, zOuter, spout: { x: xm, z: s < 0 ? pz0 : pz1, dir: s < 0 ? 1 : -1 } };
  };
  const pick = (s) => {
    for (let g = GAP; g <= GAP_MAX + 1e-9; g += 0.1) {
      const r = side(s, g);
      if (![r.arm, r.back, r.bridge].some(blocked)) return r;
    }
    return fail(s < 0 ? 'le bras sud' : 'le bras nord');
  };
  const S = pick(-1), N = pick(1);
  const barX = [xNear - sx * (GAP + zW), xNear - sx * GAP];
  const bar = rect(barX[0], barX[1], Math.min(S.zOuter, zIn - zW / 2), Math.max(N.zOuter, zIn + zW / 2));
  const axis = rect(near, barX[0], zIn - zW / 2, zIn + zW / 2);
  if (blocked(axis)) fail('la rigole d\'axe');
  if (blocked(bar)) fail('la barre du T');
  const barBridge = rect(barX[0] - sx * BRIDGE_OVER, barX[1] + sx * BRIDGE_OVER, zc - BRIDGE_W / 2, zc + BRIDGE_W / 2);
  if (blocked(barBridge)) fail('le pont de la barre');
  return {
    channels: [axis, bar, S.arm, N.arm, S.back, N.back],
    spouts: [S.spout, N.spout],
    bridges: [barBridge, S.bridge, N.bridge],
  };
}
