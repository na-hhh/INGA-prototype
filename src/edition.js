// ---- Édition : PROTOTYPE (tout) ou PUBLIC (la galerie seule) ----------------
// `npm run dev` → prototype : domaines, outils, éditeur, menu, tout.
// `npm run build` (ce que construit le NAS depuis main) et `npm run dev:public`
// → édition publique : on visite la galerie, on ne la modifie pas.
// Importé en PREMIER par main.js : le stockage est isolé avant que le moindre
// module ne lise un réglage.
export const PUBLIC = import.meta.env.MODE === 'public';

// Le stockage du navigateur de l'édition publique vit à part (préfixe) : un
// visiteur ne récupère jamais un brouillon, un réglage ou un domaine du
// prototype (même machine, même adresse), et le prototype ne voit rien de
// ce que l'édition publique retient (qualité automatique, etc.).
if (PUBLIC && typeof Storage !== 'undefined') {
  const P = 'inga-public:';
  const S = Storage.prototype;
  const get = S.getItem, set = S.setItem, del = S.removeItem;
  S.getItem = function (k) { return get.call(this, P + k); };
  S.setItem = function (k, v) { return set.call(this, P + k, v); };
  S.removeItem = function (k) { return del.call(this, P + k); };
}
