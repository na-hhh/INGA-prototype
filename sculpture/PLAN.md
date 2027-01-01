# Sculptures et volumes — le plan

Même principe que pour les toiles : des photos → **un fichier fini**
(`<id>.oeuvre.zip`, avec `"type": "sculpture"`) → installé dans la galerie.
Mais une sculpture se voit de tous les côtés : il faut sa forme entière, pas
seulement le relief d'une surface.

## La prise de vue (photogrammétrie)

- 40 à 80 photos **en tournant autour** de l'objet (trois tours : à
  hauteur, un peu au-dessus, un peu en dessous), chaque photo recouvrant la
  précédente aux deux tiers.
- Lumière **douce et égale** (ciel couvert, ou pièce éclairée de partout) :
  pas d'ombres dures, qui se retrouveraient « peintes » sur l'objet.
- Fond neutre et immobile ; c'est le photographe qui tourne (ou un plateau
  tournant, avec un fond uni).
- Sur iPhone récent : le mode « Object Capture » (appli Reality Composer ou
  équivalent) fait tout le calcul et donne directement un modèle `.usdz`.

## Le calcul

Deux chemins, au choix :

1. **Sur l'iPhone** (Object Capture) → `.usdz` ou `.obj` importé dans
   l'atelier.
2. **Sur le PC** : COLMAP ou Meshroom (libres) → maillage texturé `.obj`.

L'atelier s'occupera ensuite de ce qui fait un bon objet de galerie :

- mise à l'échelle (hauteur réelle en cm), orientation (le haut en haut),
  pose sur le sol ou sur un socle ;
- allègement du maillage (deux niveaux : de près, de loin) et des textures
  (couleur, normales, rugosité ; versions téléphone) ;
- export glTF binaire (`.glb`) — ce que la galerie (Three.js) charge
  nativement ;
- aperçu 3D tournant dans l'atelier avant de fabriquer le paquet.

## Dans la galerie

Une nouvelle sorte d'entrée dans `src/oeuvres.json` (`"type": "sculpture"`,
`modele`, `hauteur_cm`, `socle`, position dans la salle) et son chargement
dans `main.js` (socle de béton, éclairage des spots, ombre portée).

## À faire, dans l'ordre

1. Importer un `.obj` / `.glb` / `.usdz` dans l'atelier, l'afficher (aperçu 3D).
2. Échelle, orientation, pose ; allègement ; export `.glb`.
3. Paquet `type: sculpture` et son installateur (mêmes garde-fous).
4. Dans la galerie : lire `type: sculpture` (branche de travail, pas `main`).
