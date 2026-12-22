// Le ruisseau dans une salle (voir docs/superpowers/specs/2026-12-14-ruisseau-bassins-design.md).
// Les DEUX ruisseaux du couloir (un contre chaque mur) entrent dans la salle
// et continuent EN LONGEANT LES MURS : chacun tourne le long du mur d'entrée
// jusqu'à l'angle, longe le mur latéral (gauche ou droite) jusqu'à hauteur du
// bassin, puis traverse vers lui et y plonge par son côté (un bec). Une
// dalle-pont enjambe chaque traversée. Tout est en rectangles alignés sur les
// axes [x0, x1, z0, z1], sans recouvrement : sol, lit, parois, fumée.

export const GAP = 0.9; // écart entre l'eau et le bord du bassin
export const GAP_MAX = 1.6;
export const BRIDGE_W = 1.2; // largeur d'une dalle-pont (le long de l'eau)
export const BRIDGE_OVER = 0.15; // débord de la dalle de chaque côté de l'eau
export const POOL_WATER_Y = -0.34; // eau des bassins (rigoles : -0,09)
export const POOL_BED_Y = -0.79; // fond des bassins (~45 cm d'eau)

const rect = (a, b, c, d) => [Math.min(a, b), Math.max(a, b), Math.min(c, d), Math.max(c, d)];
const hits = (a, b) => Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > 1e-6 && Math.min(a[3], b[3]) - Math.max(a[2], b[2]) > 1e-6;

// zIns : le milieu (en z) de chaque ruisseau du couloir ; Z0, Z1 : murs
// latéraux de la salle (faces intérieures).
export function roomStreamLayout({ sx, near, zIns, zW, pool, Z0, Z1, keepOut = [] }) {
  const [px0, px1, pz0, pz1] = pool;
  const pcx = (px0 + px1) / 2, pcz = (pz0 + pz1) / 2;
  const blocked = (r) => keepOut.some((k) => hits(r, k));
  const channels = [], spouts = [], bridges = [];
  for (const zIn of zIns) {
    const s = zIn < pcz ? -1 : 1, wall = s < 0 ? Z0 : Z1;
    const zIn0 = wall - s * zW; // bord intérieur de la rigole du mur latéral
    // la traversée : le plus près possible du milieu du bassin, en évitant les obstacles
    const lim = (px1 - px0) / 2 - 0.4 - zW / 2, cands = [];
    for (let d = 0; d <= lim + 1e-9; d += 0.1) cands.push(pcx + d, pcx - d);
    let pick = null;
    for (const xc of cands) {
      const along = rect(near, xc + sx * zW / 2, wall, zIn0); // le long du mur latéral (angle compris)
      const cross = rect(xc - zW / 2, xc + zW / 2, zIn0, s < 0 ? pz0 : pz1); // vers le bassin
      if (blocked(along) || blocked(cross)) continue;
      // le pont, à mi-traversée (décalé s'il gêne)
      const za = Math.min(zIn0, s < 0 ? pz0 : pz1), zb = Math.max(zIn0, s < 0 ? pz0 : pz1), zm = (za + zb) / 2;
      let br = null;
      for (let k = 0; k <= 10 && !br; k++) for (const sg of k ? [1, -1] : [1]) {
        const c = zm + sg * k * 0.2;
        if (c - BRIDGE_W / 2 < za + 0.3 || c + BRIDGE_W / 2 > zb - 0.3) continue;
        const r = rect(xc - zW / 2 - BRIDGE_OVER, xc + zW / 2 + BRIDGE_OVER, c - BRIDGE_W / 2, c + BRIDGE_W / 2);
        if (!blocked(r)) { br = r; break; }
      }
      if (!br) continue;
      pick = { along, cross, br, xc };
      break;
    }
    if (!pick) throw new Error('roomStreamLayout : la traversée vers le bassin est coupée par un obstacle');
    // le long du mur d'entrée : de l'embouchure du couloir (son bord côté
    // passage) jusqu'à la rigole du mur latéral
    const runA = rect(near, near + sx * zW, zIn0, zIn - s * zW / 2);
    if (blocked(runA)) throw new Error('roomStreamLayout : la rigole du mur d\'entrée est coupée par un obstacle');
    channels.push(runA, pick.along, pick.cross);
    spouts.push({ x: pick.xc, z: s < 0 ? pz0 : pz1, dir: -s, axis: 'z' });
    bridges.push(pick.br);
  }
  return { channels, spouts, bridges };
}
