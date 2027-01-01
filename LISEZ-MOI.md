# INGA — atelier de scan

Une mini-application, à part de la galerie : elle mène des photos d'une œuvre
à **un seul fichier fini**, `<id>.oeuvre.zip`, que l'on installe dans la
galerie INGA. Pour l'usage de l'atelier (Léandre et nous) : ni sur `main` ni
sur le site.

- **Toiles, peintures, papiers** : le vrai relief de la matière, mesuré sur
  les ombres (photométrie) — c'est prêt.
- **Sculptures, volumes** : prévu, voir [sculpture/PLAN.md](sculpture/PLAN.md).

## Lancer

```sh
npm start          # puis ouvrir http://localhost:5198/
npm test           # les tests (node --test)
```

Aucune dépendance à installer : Node 20 ou plus et un navigateur (Firefox,
Chrome). Le serveur n'écoute que sur cette machine.

## Les étapes (une toile)

1. **L'œuvre** : titre, identifiant (le nom de son dossier dans la
   galerie), technique, année, dimensions en cm. Ou choisir une œuvre déjà
   dans la galerie pour la mettre à jour.
2. **Les photos** : 6 à 8 photos de la toile, téléphone **fixe**, pièce dans
   le noir, en ne déplaçant **qu'une lampe rasante** autour (à droite, en haut
   à droite, en haut… en bas à droite). iPhone : régler l'appareil sur JPEG
   (Réglages › Appareil photo › Formats › « Le plus compatible ») — le
   navigateur n'ouvre pas le HEIC.
3. **Les coins** : cliquer les 4 coins de la toile (une loupe aide à viser ;
   on peut faire glisser un coin).
4. **Les lampes** : le côté de chaque lampe est deviné en comparant les
   photos ; corriger au besoin. Hauteur de la lampe : 25° par défaut.
5. **Le relief** : calcul, aperçus (dont une lampe virtuelle à faire
   tourner), épaisseur de la matière en mm, et la force du relief dans la
   galerie (× 1 = l'épaisseur réelle, à l'échelle de la toile).
6. **La couleur** : moyenne des prises, une des prises, ou une autre photo
   (en lumière du jour, par exemple), redressée elle aussi.
7. **L'accrochage** : mur, position, hauteur affichée — ou garder ceux
   d'une œuvre déjà accrochée.
8. **Le fichier fini** : `<id>.oeuvre.zip`, gardé dans `sorties/` et
   téléchargeable ; bouton **Installer dans la galerie**.

## Le fichier fini

```
<id>.oeuvre.zip
├── oeuvre.json        la fiche pour src/oeuvres.json (dont "scan": true, "relief")
├── images/
│   ├── couleur.jpg, couleur-m.jpg     la photo redressée (2 048 / 1 536 px)
│   ├── hauteur.jpg, hauteur-m.jpg     la hauteur de la matière (1 024 / 512)
│   ├── relief.jpg, relief-m.jpg       les normales mesurées
│   ├── ombre.jpg, brillance.jpg       creux et crêtes
│   ├── meta.json                      taille, point le plus riche (zoom)
│   └── scan.json                      le compte rendu du scan
└── LISEZ-MOI.txt
```

Installer sans l'atelier :

```sh
node outils/installer.mjs sorties/<id>.oeuvre.zip /chemin/de/INGA-prototype
```

Les images vont dans `public/assets/oeuvres/<id>/` de la galerie ; la fiche
est ajoutée à `src/oeuvres.json`, ou remplace celle de l'œuvre si elle y est
déjà (son accrochage est gardé, sauf `--nouvel-accrochage`). L'installateur
refuse un paquet abîmé, un identifiant douteux ou un fichier inattendu.
La galerie lit `"scan": true` (normales à pleine force) depuis le 1er janvier
2027 (branche `inga-lele-dev`).

## Le calcul (app/toile/photometrie.js)

Chaque photo est divisée par sa version floue (chute de lumière de la lampe
proche, vignettage) ; les normales sont résolues par moindres carrés, en
écartant en chaque point la prise la plus sombre et la plus claire (ombres
portées, reflets) ; les pentes très lentes sont retirées (toile bombée) ; la
hauteur est intégrée d'un coup par FFT (Frankot–Chellappa). Testé sur une
fausse toile au relief connu (`tests/photometrie.test.mjs`).
