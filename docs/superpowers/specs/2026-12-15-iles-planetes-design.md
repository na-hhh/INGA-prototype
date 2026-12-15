# Îles flottantes et planètes : refonte

Date : 15 décembre 2026 · Branche : `inga-proto-boost`

## Intention

Les îles flottantes qu'on voit par la baie et depuis le balcon cassent
l'immersion :

- des cartes de feuilles sont semées partout, jusque sur les parois
  verticales ;
- de loin, elles se lisent comme de grands carrés et triangles pâles ;
- les textures de sol et de roche manquent de caractère.

Léandre aime l'ambiance de la galerie et veut la retrouver sur les îles : la
mousse en relief, la jungle tropicale de l'île de la galerie, les lianes
entre les îles. Les planètes du ciel doivent être plus réalistes et mieux
placées.

## Référence : les montagnes flottantes de Pandora (Avatar)

Léandre l'a précisé après une première proposition (« prends des exemples de
Avatar et Pandora ») : les monts Alléluia. On en reprend l'esprit, pas des
formes copiées :

- **la silhouette** (choix de Léandre) : des colonnes de roche plus hautes
  que larges, aux parois verticales striées, au **sommet en dôme de jungle**
  et jamais en pointe, dont le dessous s'effile en blocs irréguliers ;
- **la jungle sur le dessus seulement** : dense, les arbres jusqu'au bord ;
- **des parois presque nues** : traînées de mousse, quelques plantes sur les
  vires, rien d'autre ;
- **des lianes et racines** qui pendent du bord et du dessous, et des lianes
  entre les îles ;
- **des cascades** qui tombent du dessus et se perdent en brume ;
- **de la brume** au pied, de petits rochers satellites.

Retours de Léandre sur l'état actuel : « des montagnes beaucoup trop
pointues » sur le dessus, et « autour des îles il y a des feuilles partout,
cela ne fait aucun sens ».

## Objectifs

### Îles (src/skyIsles.js)

0. **La silhouette de Pandora** : des colonnes hautes (la profondeur sous
   le dessus vaut au moins 1,4 fois le rayon pour la plupart des îles), des
   parois verticales, le sommet en dôme doux. **Plus aucun pic ni aiguille**
   sur le dessus.
1. **Plus de feuilles sur les parois ni autour des îles** : les touffes
   collées aux falaises et les buissons poussés dans le vide au bord sont
   retirés. La végétation ne pousse que sur le dessus (les arbres vont
   jusqu'au bord, sans dépasser dans le vide). Barbes de mousse : au bord
   du dessus, plus courtes. Racines : sous le dessous, qui pendent. Les
   parois ne portent que des traînées de mousse, dans la texture.
2. **Le dessus, une forêt tropicale** comme celle de l'île de la galerie :
   - les mêmes buissons à larges feuilles et les mêmes arbres en version
     proche ;
   - un sol de mousse en relief, celui de la galerie : bosses, tons
     profonds et clairs ;
   - des lianes (on garde celles entre les îles).
3. **Les textures refaites** :
   - **la roche** : strates, veines et nuances plus marquées, plus foncée en
     bas, humide et moussue près du dessus, sans répétition visible de loin ;
   - **le sol du dessus** : la mousse de la galerie mêlée au sol de forêt.
4. **De loin, ultra propre depuis le balcon** : plus aucune carte vue de
   loin. Au-delà d'une distance, la forêt devient une **canopée** : un
   volume bosselé posé sur le dessus de l'île, ombré et texturé comme un
   moutonnement d'arbres, au bord découpé. On ne voit plus de plans de
   feuilles isolés.

5bis. **Une végétation en volume, pas en 2D** (exigence de Léandre : « c'est
   en full 2D partout, j'aime pas ») :
   - **de près**, c'est-à-dire tout ce qui se voit nettement depuis la galerie
     et le balcon, dont l'île de la galerie : chaque feuille est un petit
     volume, pliée en V le long de sa nervure, arquée, la pointe qui
     retombe ;
   - les feuilles sont groupées en couronnes et en touffes orientées dans
     toutes les directions, avec de vraies tiges et de vrais troncs
     (cylindres) ;
   - l'éclairage : dessus satiné, dessous plus sombre, translucidité au
     contre-jour ;
   - **de loin**, la 2D est admise tant qu'elle ne se voit pas depuis le
     balcon : on y met la canopée du point 4.

### Planètes (src/sky.js)

5. **Plus réalistes**, avec un éclairage physique :
   - un terminateur doux du côté opposé au soleil ;
   - un assombrissement du bord (limb darkening) ;
   - un fin liseré d'atmosphère éclairé ;
   - de jour, elles pâlissent à travers l'air (plus vers l'horizon) ;
   - les couleurs sont moins saturées.
6. **Mieux placées** : plus aucune planète pile dans l'axe du balcon.
   - la géante sort de l'horizon de biais, à gauche, en partie derrière les
     îles lointaines ;
   - Jupiter est plus petite, plus haute, vers la droite ;
   - la planète bleue est petite et discrète, plus loin.

## Hors sujet

L'île de la galerie (elle reste telle quelle), la galerie, les salles.

## À éviter

- Des cartes de feuilles visibles comme des plans depuis le balcon.
- Une baisse de fluidité sur téléphone : on mesure au balcon, avant et
  après (simulation iPhone).
- Des îles chauves : de près, le dessus doit rester luxuriant.

## Approches pour le lointain (point 4)

- **A (retenue) : la canopée.** Un maillage bosselé, déplacé par du bruit,
  ombré en volume, avec une texture de feuillage en triplanaire et un bord
  irrégulier. Il ne coûte presque rien et se lit comme une forêt de loin.
  Les cartes restent de près, avec un fondu entre les deux.
- B : des imposteurs (des vues d'arbres pré-rendues) : plus réalistes de
  près, mais lourds à produire, et ils scintillent quand on se déplace.
- C : des cartes plus petites et plus nombreuses : on retombe sur le coût
  et l'effet de papier.

## Décisions de Léandre

- La base à transposer : mousse du sol, jungle de l'île de la galerie,
  lianes.
- Végétation proche en vrai volume (feuilles pliées, arquées, tiges) ; la 2D
  seulement au loin, invisible depuis le balcon.
- Les planètes : plus réalistes, mieux placées.

## À l'appréciation du constructeur

Les distances de passage proche → canopée, les densités, et les positions
exactes des planètes : réglées en captures depuis le balcon, de jour et de
nuit.
