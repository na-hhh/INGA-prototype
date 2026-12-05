// ---- Édition : PROTOTYPE (tout) ou PUBLIC (la galerie seule) ----------------
// PUBLIC par défaut : TOUTE compilation (vite build, npm run build — ce que
// construit le NAS depuis main —, quelle que soit la commande) donne la
// galerie seule, et `npm run dev:public` aussi. Le PROTOTYPE (domaines,
// outils, éditeur, menu, tout) n'existe que sur le serveur de travail local
// (`npm run dev`) ou en le demandant exprès (`npm run build:proto`).
// Importé en PREMIER par main.js : le stockage est isolé avant que le moindre
// module ne lise un réglage.
export const PUBLIC = import.meta.env.MODE !== 'development' && import.meta.env.MODE !== 'proto';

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
