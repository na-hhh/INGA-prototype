# Ruisseau et bassins des salles : refonte

Date : 14 décembre 2026 · Branche : `inga-proto-boost`

## Intention

Le ruisseau qui part du canal de la galerie, longe les couloirs et finit dans
les bassins des deux salles a plusieurs défauts visibles. Il arrive aussi de
façon plate dans le bassin : tout droit, face à la porte, au même niveau. Léandre veut :

1. corriger les endroits buggés sur tout le parcours ;
2. qu'en entrant dans une salle, le ruisseau se divise et **tombe en cascade
   dans le bassin par ses deux côtés** (gauche et droit vu depuis la porte),
   au lieu d'arriver tout droit (« vertical » à l'écran) ;
3. **pouvoir entrer dans les bassins** : on y marche, l'eau aux genoux.

## Objectifs

- Salles papier (ouest) et seconde salle (est) : même principe.
  - Après la porte, la rigole avance dans l'axe, puis se divise en **T**.
    Deux bras contournent le bassin à distance et se retournent vers lui.
    Chacun tombe en **petite cascade** dans un côté latéral, avec écume et
    remous au pied de la chute.
  - Le passage central entre la porte et le bassin reste libre pour marcher ;
    on franchit les bras sur des **dalles-ponts** de béton (choix de Léandre).
- Bassins :
  - l'eau est abaissée sous celle des rigoles (chute d'environ 25 cm) ;
  - le fond est à environ 45 cm sous la surface ;
  - on y descend en marchant, les pieds sur les galets, avec le son des pas
    dans l'eau ;
  - on en ressort en remontant sur la margelle ;
  - les carpes s'écartent du visiteur.
- Bugs à corriger, relevés en captures (11 h) :
  - jonction couloir / canal **sous le mur de la galerie** : une boîte d'eau
    traverse le mur, on voit l'eau à travers le béton, de la mousse flotte
    au-dessus du vide ;
  - **parois des bassins** qui paraissent transparentes par endroits ;
  - **reflets en bâtonnets blancs** dans la rigole ;
  - **encoche mal raccordée** dans la margelle, là où la rigole entre ;
  - rigole **décentrée** par rapport au bassin (elle arrive dans un coin).
- Un tour complet en captures, avant et après, sur tout le parcours : canal,
  jonction, couloirs, portes, salles, bassins, de jour et de nuit.

## Hors sujet

Le grand canal de la galerie, les poissons du canal, les îles.

## À éviter (même si « ça marche »)

- Des boîtes d'eau qui se chevauchent ou traversent un mur : c'est la cause
  des bugs actuels.
- Une cascade en simple plan qui se lit comme une vitre.
- Un bassin où l'on reste coincé, ou dont on ne peut pas ressortir.
- Une baisse de fluidité sur téléphone : on mesure avant et après en
  simulation iPhone.

## Approches envisagées

- **A (retenue)** : reconstruire la rigole des salles comme un vrai tracé (une
  suite de segments : droit, T, bras, retours, becs de chute), avec le lit, les
  parois, l'eau et les trous dans le sol tirés du même tracé. Le niveau d'eau
  des bassins est abaissé pour que les chutes soient réelles.
- B : ajouter deux bras à la rigole actuelle. Rejetée : on garderait les
  raccords bricolés qui causent les bugs.
- C : un ruisseau dessiné dans un shader au sol. Rejetée : il faut un vrai lit
  creusé, puisqu'on veut marcher dans l'eau.

## Décisions

- Forme : deux bras, cascades latérales (choix de Léandre).
- Bassins : on y marche, l'eau aux genoux, sans marches (choix de Léandre).
- Franchir les bras : dalles-ponts (choix de Léandre).
- La technique est laissée à Claude : approche A.

## À l'appréciation du constructeur

- Les dimensions exactes du T et des bras, et la place des dalles-ponts, à
  régler en captures avec les bancs et l'anneau de mousse.
- Le matériau des cascades : réutiliser l'eau et l'écume existantes (canal,
  cascade du balcon) si elles conviennent.
- Le son de l'eau qui tombe, s'il existe déjà une source à réutiliser.
