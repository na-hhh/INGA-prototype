// ---- Ciel : jour, crépuscule, nuit étoilée, lune, géante gazeuse ------------
// Le dôme (sphère qui suit la caméra) est peint dans un shader : dégradé du
// zénith à l'horizon selon l'heure, halo et disque du soleil, puis la nuit :
// la Voie lactée (photo Solar System Scope, CC BY 4.0) et des étoiles
// procédurales nettes, de couleurs et d'éclats variés, qui scintillent et
// s'éteignent près de l'horizon. Tout tourne lentement autour d'un axe
// incliné. La lune (texture réelle) et la géante gazeuse sont de vraies
// sphère éclairée par le soleil (ses phases viennent d'elle-même) ; la géante
// gazeuse est calculée dans le shader du ciel, à l'infini.
import * as THREE from 'three';

const BASE = import.meta.env.BASE_URL + 'assets/ciel/';

const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  gl_Position.z = gl_Position.w; // toujours au fond
}`;
const SKY_FRAG = `
uniform vec3 uGiantRingN;
uniform vec3 uSun2, uSun2Col; // le second soleil (Tatooine) : plus petit, orangé
// Anneaux de la géante : des bandes nettes séparées par des vides (anneau
// intérieur ténu, anneau large et dense strié, grande division sombre, anneau
// extérieur coupé d'une fine division, puis un anneau mince et brillant).
// w : taille d'un pixel en x (les stries fines s'effacent au loin).
float ringBand( float x, float a, float b, float w ) { return smoothstep( a - w, a + w, x ) * ( 1.0 - smoothstep( b - w, b + w, x ) ); }
// Détail des anneaux : un bruit 1D en x, sur plusieurs octaves (des
// centaines d'annelets), chacun effacé quand il devient plus fin qu'un pixel.
float rH( float n ) { return fract( sin( n * 127.1 ) * 43758.5453 ); }
float rN( float x ) { float i = floor( x ), f = fract( x ); f = f * f * ( 3.0 - 2.0 * f ); return mix( rH( i ), rH( i + 1.0 ), f ); }
// (SKY_LITE — téléphones, LÉGER : 4 octaves au lieu de 8)
#ifdef SKY_LITE
#define RING_OCT 4
#else
#define RING_OCT 8
#endif
float ringFine( float x, float w, float seed ) {
  float s = 0.0, a = 0.5, f = 16.0, tot = 0.0;
  for ( int k = 0; k < RING_OCT; k ++ ) {
    float fade = 1.0 - smoothstep( 0.12, 0.45, w * f );
    s += a * fade * ( rN( x * f + seed + float( k ) * 7.31 ) - 0.5 );
    tot += a; f *= 2.2; a *= 0.66;
  }
  return s / tot * 2.4; // à peu près −1…1
}
// Annelets à bords francs (les fines lignes nettes des photos des anneaux).
float ringSharp( float x, float f, float w, float seed ) {
  float aa = clamp( w * f * 0.8, 0.02, 0.5 );
  float r = smoothstep( 0.5 - aa, 0.5 + aa, rN( x * f + seed ) );
  return mix( r, 0.5, smoothstep( 0.25, 0.6, w * f ) );
}
float ringAlpha( float x, float w ) {
  if ( x < -0.02 || x > 1.02 ) return 0.0;
  w = max( w * 0.7, 1e-5 );
  float fine = clamp( 0.5 + 0.5 * ringFine( x, w, 0.0 ), 0.0, 1.0 );
  float a = 0.24 * ringBand( x, 0.0, 0.17, w ) * ( 0.45 + 0.9 * fine ) * ( 0.6 + 0.8 * ringSharp( x, 90.0, w, 3.0 ) );
  a += 0.95 * ringBand( x, 0.17, 0.52, w ) * ( 0.6 + 0.4 * fine ) * ( 0.72 + 0.28 * ringSharp( x, 160.0, w, 11.0 ) );
  a += 0.05 * ringBand( x, 0.52, 0.575, w ) * ( 0.5 + fine );
  a += 0.8 * ringBand( x, 0.575, 0.82, w ) * ( 1.0 - 0.92 * ringBand( x, 0.752, 0.768, w ) ) * ( 1.0 - 0.6 * ringBand( x, 0.655, 0.66, w ) ) * ( 0.7 + 0.3 * fine ) * ( 0.82 + 0.18 * ringSharp( x, 240.0, w, 5.0 ) );
  a += 0.9 * ringBand( x, 0.9, 0.93, w ) * ( 0.75 + 0.25 * ringSharp( x, 400.0, w, 8.0 ) );
  a += 0.08 * ringBand( x, 0.93, 1.0, w ) * ( 0.5 + fine );
  return clamp( a, 0.0, 1.0 );
}
// Couleur des anneaux : crème, beige, un peu de rouille et de gris selon
// l'annelet, comme la planète (jamais d'un seul ton).
vec3 ringColor( float x, float w, float ang ) {
  float c1 = rN( x * 6.0 + 3.0 ), c2 = rN( x * 21.0 + 9.0 ), c3 = rN( x * 63.0 + 1.0 );
  vec3 col = mix( vec3( 0.78, 0.66, 0.5 ), vec3( 0.99, 0.93, 0.8 ), c1 );
  col = mix( col, vec3( 0.74, 0.52, 0.36 ), smoothstep( 0.55, 0.9, c2 ) * 0.55 ); // annelets rouille
  col = mix( col, vec3( 0.66, 0.66, 0.68 ), smoothstep( 0.6, 0.95, c3 ) * 0.3 * ( 1.0 - smoothstep( 0.0, 0.01, w ) ) );
  col = mix( col, vec3( 0.62, 0.62, 0.66 ), ( 1.0 - smoothstep( 0.15, 0.2, x ) ) * 0.45 ); // anneau intérieur, gris
  col *= 0.82 + 0.36 * clamp( 0.5 + 0.5 * ringFine( x + 0.37, max( w * 0.7, 1e-5 ), 19.0 ), 0.0, 1.0 );
  // « Rayons » sombres qui tournent dans l'anneau dense, et grain.
  float sp = smoothstep( 0.62, 0.92, rN( ang * 26.0 + x * 4.0 ) ) * ringBand( x, 0.25, 0.5, w );
  col *= 1.0 - 0.18 * sp;
  return col;
}
uniform vec3 uSun, uMoon, uZenith, uHorizon, uGlow, uSunCol;
uniform float uNight, uTime, uStars, uMilkyGain, uMoonOn;
uniform mat3 uStarRot;
uniform sampler2D uMilky;
// Géante gazeuse (Jupiter) à l'infini : direction, rayon apparent (sinus), repère.
uniform vec3 uPlanet, uRingN; uniform float uPlanetR, uPlanetOn, uDay;
// Seconde planète, bleue (façon Neptune), plus proche et plus petite.
uniform vec3 uNep; uniform float uNepR, uNepD, uNepOn; uniform mat3 uNepRot;
uniform sampler2D uNepMap; uniform vec3 uBelt1, uBelt2; // normales des deux ceintures d'astéroïdes
uniform mat3 uPlanetRot; uniform sampler2D uPlanetMap, uRingMap;
// Troisième planète : une géante pâle, immense (4 à 5 fois Jupiter), posée
// sur l'horizon devant le balcon : on n'en voit qu'à peu près la moitié.
uniform vec3 uGiant; uniform float uGiantR, uGiantOn; uniform mat3 uGiantRot;
// Chaque nuit a son ciel : teinte des nébuleuses, et deux étoiles filantes
// possibles (tête, queue, éclat).
uniform vec3 uNightTint; uniform vec3 uMetH0, uMetT0, uMetH1, uMetT1; uniform vec2 uMetI;
varying vec3 vDir;
float h1( vec3 p ) { return fract( sin( dot( p, vec3( 127.1, 311.7, 74.7 ) ) ) * 43758.5453 ); }
float n3( vec3 p ) {
  vec3 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( h1( i ), h1( i + vec3( 1, 0, 0 ) ), f.x ), mix( h1( i + vec3( 0, 1, 0 ) ), h1( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
              mix( mix( h1( i + vec3( 0, 0, 1 ) ), h1( i + vec3( 1, 0, 1 ) ), f.x ), mix( h1( i + vec3( 0, 1, 1 ) ), h1( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}
// Lecture d'une carte sphérique sans couture : à la jointure (atan), les
// dérivées sautent d'un tour entier, ce qui dessinait une ligne verticale.
vec4 sphTex( sampler2D m, vec2 uv ) {
  vec2 dx = dFdx( uv ), dy = dFdy( uv );
  dx.x -= floor( dx.x + 0.5 ); dy.x -= floor( dy.x + 0.5 );
  return textureGrad( m, uv, dx, dy );
}
float fbm3( vec3 p ) { float s = 0.0, a = 0.5; for ( int i = 0; i < 5; i ++ ) { s += a * n3( p ); p = p * 2.03 + vec3( 1.7, 9.2, 3.1 ); a *= 0.5; } return s; }
// L'atmosphère de la planète bleue : des courants. Chaque latitude tourne à
// sa vitesse (vents zonaux), les nuages sont étirés en longitude et tordus
// par un second bruit (tourbillons), des cirrus blancs filent par-dessus, et
// une grande tache sombre dérive avec son nuage blanc compagnon.
vec3 neptuneSurface( vec3 ln ) {
  float lat = ln.y;
  float w = uTime * ( 0.03 + 0.028 * cos( lat * 6.0 ) );
  float cw = cos( w ), sw = sin( w );
  vec3 q = vec3( cw * ln.x - sw * ln.z, ln.y, sw * ln.x + cw * ln.z );
  vec3 p = vec3( q.x * 2.2, q.y * 7.5, q.z * 2.2 );
  float warp = fbm3( p * 0.85 + vec3( 0.0, uTime * 0.012, 0.0 ) );
  float f = fbm3( p + vec3( warp * 2.4, warp * 0.5, -warp * 1.8 ) );
  float bands = 0.5 + 0.5 * sin( lat * 15.0 + f * 4.5 );
  vec3 col = mix( vec3( 0.015, 0.06, 0.22 ), vec3( 0.06, 0.25, 0.7 ), smoothstep( 0.25, 0.72, f ) );
  col = mix( col, vec3( 0.32, 0.64, 0.98 ), bands * 0.38 * smoothstep( 0.4, 0.8, f ) );
  // La vraie Neptune (texture) entraînée par les mêmes vents, mêlée aux courants.
  vec2 tuv = vec2( atan( q.z, q.x ) / 6.2831853 + 0.5 + warp * 0.02, asin( clamp( q.y, -1.0, 1.0 ) ) / 3.14159265 + 0.5 );
  col = mix( col, sphTex( uNepMap, tuv ).rgb * 0.9, 0.5 );
  float cirrus = smoothstep( 0.6, 0.82, fbm3( vec3( p.x * 2.4, p.y * 1.4, p.z * 2.4 ) + vec3( warp * 3.0 ) ) );
  col = mix( col, vec3( 0.88, 0.95, 1.0 ), cirrus * 0.72 );
  float sa = uTime * 0.02;
  vec3 spotC = normalize( vec3( cos( sa ), -0.36, sin( sa ) ) );
  float ds = length( ln - spotC );
  col *= 1.0 - 0.6 * exp( -ds * ds * 70.0 );
  vec3 compC = normalize( spotC + vec3( 0.0, -0.08, 0.0 ) + 0.12 * normalize( cross( spotC, vec3( 0, 1, 0 ) ) ) );
  col = mix( col, vec3( 0.92, 0.97, 1.0 ), 0.75 * exp( -pow( length( ln - compC ), 2.0 ) * 400.0 ) );
  // Un peu moins bleue : désaturée et tirée vers un cyan grisé.
  float lum = dot( col, vec3( 0.3, 0.55, 0.15 ) );
  col = mix( vec3( lum ), col, 0.32 ) * vec3( 0.97, 1.0, 0.98 ) * 1.08; // à peine teintée : gris-bleu pâle
  return col;
}
// Une ceinture d'astéroïdes : des milliers de grains dans un anneau autour
// de la planète bleue, qui tournent ; très légère. Renvoie l'éclat, et la
// distance au point d'impact dans t.
float beltDots( vec3 v, vec3 C, float R, vec3 N, float a, float b, float speed, float seed, out float t ) {
  t = 1e9;
  float dn = dot( v, N );
  if ( abs( dn ) < 1e-4 ) return 0.0;
  float tt = dot( C, N ) / dn;
  if ( tt <= 0.0 ) return 0.0;
  vec3 hp = v * tt - C;
  float r = length( hp ) / R;
  if ( r < a || r > b ) return 0.0;
  vec3 u = normalize( cross( N, abs( N.y ) < 0.9 ? vec3( 0, 1, 0 ) : vec3( 1, 0, 0 ) ) ), w = cross( N, u );
  float ang = atan( dot( hp, w ), dot( hp, u ) ) + uTime * speed;
  vec2 g = vec2( ang / 6.2831853 * 900.0, ( r - a ) / ( b - a ) * 7.0 );
  vec2 id = floor( g ), f = fract( g ) - 0.5;
  float h = h1( vec3( id, seed ) );
  if ( h < 0.72 ) return 0.0;
  vec2 o = ( vec2( h1( vec3( id, seed + 1.0 ) ), h1( vec3( id, seed + 2.0 ) ) ) - 0.5 ) * 0.5;
  float px = max( fwidth( g.x ), 1e-4 );
  float d = length( ( f - o ) * vec2( 1.0, 0.45 ) );
  t = tt;
  float edge = smoothstep( 0.0, 0.18, r - a ) * smoothstep( 0.0, 0.18, b - r );
  return ( 1.0 - smoothstep( 0.08, 0.08 + px * 1.5, d ) ) * ( 0.4 + 0.6 * h ) * edge;
}
// La géante (références : la géante bleue vue de Pandora) : des courants
// tourbillonnants, plusieurs cyclones, des bandes blanches et cyan, et une
// bande violet-rose. Les cyclones tordent les coordonnées autour de leur
// centre (plus fort au cœur) ; puis un bruit replié sur lui-même (domain
// warping) dessine les volutes, étirées le long des latitudes.
vec3 rotAround( vec3 p, vec3 ax, float a ) {
  return p * cos( a ) + cross( ax, p ) * sin( a ) + ax * dot( ax, p ) * ( 1.0 - cos( a ) );
}
vec3 giantSurface( vec3 ln ) {
  // Géante BLEUE (demande de Léandre) : bandes glace, azur, bleu profond et
  // sarcelle qui coulent chacune à sa vitesse, et des cyclones qui tournent et
  // dérivent le long de leur latitude — un vrai mouvement, visible.
  vec3 p = ln;
  vec4 cy[ 4 ];
  float t = uTime;
  cy[ 0 ] = vec4( normalize( vec3( cos( 0.4 + t * 0.010 ), 0.14, sin( 0.4 + t * 0.010 ) ) ), 0.17 );
  cy[ 1 ] = vec4( normalize( vec3( cos( 2.1 - t * 0.014 ), -0.30, sin( 2.1 - t * 0.014 ) ) ), 0.10 );
  cy[ 2 ] = vec4( normalize( vec3( cos( 4.0 + t * 0.018 ), -0.44, sin( 4.0 + t * 0.018 ) ) ), 0.075 );
  cy[ 3 ] = vec4( normalize( vec3( cos( 5.2 - t * 0.008 ), 0.46, sin( 5.2 - t * 0.008 ) ) ), 0.065 );
  float eye = 0.0;
  for ( int i = 0; i < 4; i ++ ) {
    float d = length( p - cy[ i ].xyz );
    float k = exp( -d * d / ( cy[ i ].w * cy[ i ].w ) );
    p = rotAround( p, cy[ i ].xyz, k * ( 6.0 + float( i ) ) + t * ( 0.12 + 0.05 * float( i ) ) * k );
    eye = max( eye, exp( -d * d / ( cy[ i ].w * cy[ i ].w * 0.06 ) ) );
  }
  float lat = p.y;
  // Vents zonaux : chaque latitude tourne à sa vitesse.
  float wz = t * ( 0.010 + 0.008 * sin( lat * 9.0 ) );
  vec3 q0 = rotAround( p, vec3( 0.0, 1.0, 0.0 ), wz );
  vec3 q = vec3( q0.x * 2.6, q0.y * 9.0, q0.z * 2.6 );
  float w1 = fbm3( q * 0.7 + vec3( t * 0.006, 0.0, 0.0 ) );
  float w2 = fbm3( q * 1.4 + vec3( w1 * 2.2, w1, -w1 * 1.6 ) );
  float f = fbm3( q * 1.1 + vec3( w2 * 3.0, w2 * 0.6, -w2 * 2.4 ) );
  float bands = 0.5 + 0.5 * sin( lat * 13.0 + f * 5.0 );
  // (noms d'origine gardés : crème → glace, or → azur, ocre → bleu profond,
  // ambre → sarcelle, terre d'ombre → bleu nuit)
  vec3 cream = vec3( 0.86, 0.94, 0.99 ), gold = vec3( 0.36, 0.62, 0.92 ), ochre = vec3( 0.16, 0.32, 0.66 ), amber = vec3( 0.2, 0.6, 0.7 ), umber = vec3( 0.08, 0.13, 0.32 );
  vec3 col = mix( ochre, gold, smoothstep( 0.3, 0.72, f ) );
  col = mix( col, cream, smoothstep( 0.55, 0.9, f * 0.7 + bands * 0.4 ) * 0.7 );
  col = mix( col, umber, smoothstep( 0.62, 0.95, 1.0 - bands ) * 0.35 * smoothstep( 0.3, 0.7, w2 ) );
  // Une large bande sarcelle vers le haut, qui ondule.
  float vb = smoothstep( 0.18, 0.02, abs( lat - 0.42 + ( f - 0.5 ) * 0.14 ) );
  col = mix( col, amber, vb * 0.6 );
  // Volutes claires et yeux des cyclones (orages blancs bleutés).
  col += cream * smoothstep( 0.74, 0.92, fbm3( q * 3.5 + w2 * 4.0 ) ) * 0.2;
  col = mix( col, vec3( 0.9, 0.97, 1.0 ), eye * 0.5 );
  // Plus de contraste : bandes et cyclones lisibles, pas un disque crème uni.
  float m = dot( col, vec3( 0.3, 0.55, 0.15 ) );
  col = max( vec3( 0.0 ), mix( vec3( m ), col, 1.35 ) );
  col = mix( col * 0.72, col, smoothstep( 0.2, 0.8, f ) );
  return col;
}
// Un calque d'étoiles : au plus une par cellule, éclat en loi de puissance
// (beaucoup de faibles, quelques brillantes), anticrénelée à l'écran.
vec3 starLayer( vec3 d, float scale, float density ) {
  vec3 p = d * scale; vec3 id = floor( p ); vec3 f = fract( p );
  float h = h1( id );
  if ( h > density ) return vec3( 0.0 );
  vec3 c = vec3( h1( id + 1.3 ), h1( id + 2.7 ), h1( id + 5.1 ) ) * 0.6 + 0.2;
  float px = max( fwidth( p.x ), 1e-4 );
  float r = px * 1.3;
  float s = 1.0 - smoothstep( 0.0, r, length( f - c ) );
  float mag = pow( h1( id + 9.1 ), 7.0 ) * 2.2 + 0.06;
  // Scintillement plus vivant (l'air bouge) : deux fréquences mêlées.
  float tw = 0.55 + 0.3 * sin( uTime * ( 1.2 + h1( id + 4.0 ) * 3.0 ) + h * 70.0 ) + 0.15 * sin( uTime * ( 5.0 + h1( id + 6.0 ) * 6.0 ) + h * 31.0 );
  float t = h1( id + 7.7 );
  vec3 col = t < 0.18 ? vec3( 0.68, 0.78, 1.0 ) : t < 0.75 ? vec3( 1.0, 0.97, 0.92 ) : vec3( 1.0, 0.8, 0.58 );
  return col * s * mag * tw;
}
// Quelques étoiles brillantes, bleues ou orangées, avec leurs aigrettes (la
// croix de diffraction des photos de référence).
vec3 brightStars( vec3 d ) {
  vec3 p = d * 26.0; vec3 id = floor( p ); vec3 f = fract( p );
  float h = h1( id + 31.0 );
  if ( h > 0.012 ) return vec3( 0.0 );
  h /= 0.012;
  vec3 c = vec3( h1( id + 4.3 ), h1( id + 8.1 ), h1( id + 2.2 ) ) * 0.5 + 0.25;
  vec3 r = f - c;
  float px = max( fwidth( p.x ), 1e-4 );
  float core = exp( -dot( r, r ) / ( px * px * 1.6 ) );
  // Aigrettes : deux traits fins en croix, qui s'effacent vite.
  vec3 ar = abs( r );
  float sp = exp( -ar.x / ( px * 0.45 ) ) * exp( -( ar.y + ar.z ) / ( px * 4.5 ) ) + exp( -ar.y / ( px * 0.45 ) ) * exp( -( ar.x + ar.z ) / ( px * 4.5 ) );
  float t = h1( id + 17.0 );
  vec3 col = t < 0.45 ? vec3( 0.65, 0.78, 1.0 ) : t < 0.75 ? vec3( 1.0, 0.95, 0.88 ) : vec3( 1.0, 0.78, 0.5 );
  float tw = 0.8 + 0.2 * sin( uTime * ( 1.0 + h * 20.0 ) + h * 50.0 );
  return col * ( core * 1.4 + sp * 0.3 ) * tw * ( 0.35 + 0.65 * h );
}
// Une étoile filante : un trait fin de la queue T à la tête H (directions
// unitaires proches), qui s'éclaire vers la tête.
float meteor( vec3 v, vec3 H, vec3 T ) {
  vec3 ab = H - T; float L2 = dot( ab, ab );
  if ( L2 < 1e-8 ) return 0.0;
  float u = clamp( dot( v - T, ab ) / L2, 0.0, 1.0 );
  float d = length( v - ( T + ab * u ) );
  float w = 0.0009 + 0.0011 * u;
  return smoothstep( w, 0.0, d ) * u * u;
}
void main() {
  vec3 v = normalize( vDir );
  float up = max( v.y, 0.0 );
  vec3 col = mix( uHorizon, uZenith, pow( up, 0.45 ) );
  float sd = max( dot( v, uSun ), 0.0 );
  col += uGlow * ( pow( sd, 5.0 ) * 0.45 + pow( sd, 42.0 ) * 0.55 );
  // (les disques des deux soleils sont ajoutés après la géante : ils brillent à
  // travers ses anneaux, à peine voilés, mais disparaissent derrière elle)
  vec3 sunAdd = uSunCol * smoothstep( 0.99962, 0.99975, sd ) * 8.0 * step( -0.02, uSun.y );
  // Le second soleil : un disque plus petit, orangé, avec son propre halo.
  float sd2 = max( dot( v, uSun2 ), 0.0 );
  col += uSun2Col * ( pow( sd2, 7.0 ) * 0.22 + pow( sd2, 70.0 ) * 0.45 );
  // (son disque est peint de sa couleur, pas ajouté : sur un ciel ou des
  // anneaux clairs, il resterait pâle au lieu d'orangé)
  float sun2K = smoothstep( 0.9998, 0.99989, sd2 ) * step( -0.02, uSun2.y ) * min( 1.0, length( uSun2Col ) * 1.2 );
  col = mix( col, uHorizon, exp( -abs( v.y ) * 16.0 ) * 0.45 );
  if ( v.y < 0.0 ) col = mix( uHorizon, uHorizon * 0.5, min( 1.0, -v.y * 3.0 ) );
  if ( uNight > 0.001 ) {
    vec3 s = uStarRot * v;
    vec2 uv = vec2( atan( s.z, s.x ) / 6.2831853 + 0.5, asin( clamp( s.y, -1.0, 1.0 ) ) / 3.14159265 + 0.5 );
    vec3 mw = texture2D( uMilky, uv ).rgb;
    float ext = smoothstep( -0.02, 0.3, v.y ); // absorption près de l'horizon
    // Voie lactée en couleur (références) : bleutée dans ses parties
    // faibles, chaude (orangée, crème) là où elle est dense ; les poussières
    // restent sombres.
    float ml = dot( mw * mw, vec3( 0.3, 0.55, 0.15 ) );
    vec3 mwc = mix( vec3( 0.6, 0.7, 0.85 ), vec3( 1.0, 0.76, 0.5 ), smoothstep( 0.05, 0.3, ml ) ) * ml * 2.5;
    // Le fond du ciel n'est pas uni : de grandes nappes bleu nuit, violettes
    // et un peu sarcelle.
    float c1 = fbm3( s * 1.6 + 3.0 ), c2 = fbm3( s * 2.3 + 11.0 );
    // Bleu marine et un peu de sarcelle (pas de violet).
    vec3 tint = ( vec3( 0.006, 0.012, 0.032 ) * smoothstep( 0.35, 0.75, c1 ) + vec3( 0.0, 0.012, 0.018 ) * smoothstep( 0.45, 0.8, c2 ) ) * uNightTint;
    // Lentes nappes qui dérivent (la nuit n'est jamais figée).
    tint += uNightTint * 0.006 * smoothstep( 0.55, 0.85, fbm3( s * 3.1 + vec3( uTime * 0.01, 0.0, uTime * 0.007 ) ) );
    vec3 night = mwc * uMilkyGain + tint + ( starLayer( s, 80.0, 0.05 ) + starLayer( s, 190.0, 0.045 ) * 0.65
#ifndef SKY_LITE
      + starLayer( s, 340.0, 0.04 ) * 0.4
#endif
      + brightStars( s ) ) * uStars;
    col += night * uNight * ext;
    col += vec3( 0.9, 0.95, 1.0 ) * ( meteor( v, uMetH0, uMetT0 ) * uMetI.x + meteor( v, uMetH1, uMetT1 ) * uMetI.y ) * 2.2 * uNight * ext;
    float md = max( dot( v, uMoon ), 0.0 );
    col += vec3( 0.5, 0.62, 0.85 ) * ( pow( md, 30.0 ) * 0.18 + pow( md, 300.0 ) * 0.3 ) * uNight * uMoonOn * step( -0.05, uMoon.y );
  }
  // La géante aux anneaux, face au balcon (référence : Subnautica 2) : une
  // planète immense posée sur l'horizon, et des anneaux très nets — bandes
  // séparées par des vides — vus presque par la tranche. Le balcon est juste
  // SOUS leur plan : le bord proche de l'anneau passe haut dans le ciel, au-
  // dessus de la planète, en arche — un pont d'un bout à l'autre du ciel.
  // Le vrai soleil les éclaire ; l'anneau jette son ombre sur la planète et la
  // planète la sienne sur l'anneau.
  if ( uGiantOn > 0.5 ) {
    vec3 C = uGiant; float R = uGiantR;
    vec3 Lp = normalize( uSun );
    float b = dot( v, C ), disc = b * b - ( dot( C, C ) - R * R );
    float tP = disc > 0.0 ? b - sqrt( disc ) : 1e9;
    // L'anneau : où le rayon de vue coupe son plan, et à quelle distance du centre.
    float dn = dot( v, uGiantRingN );
    float tR = abs( dn ) > 1e-5 ? dot( C, uGiantRingN ) / dn : -1.0;
    float rr = tR > 0.0 ? length( v * tR - C ) / R : 0.0;
    // (anneaux de 1,15 à 1,82 rayon : le bord extérieur reste devant le visiteur)
    float x = ( rr - 1.15 ) / 0.67, wx = fwidth( x );
    float ra = tR > 0.0 ? min( 1.0, ringAlpha( x, wx ) * mix( 1.0, 1.3, uDay ) ) : 0.0;
    vec3 rc = vec3( 0.0 );
    if ( ra > 0.001 ) {
      vec3 Q = v * tR;
      // Ombre de la planète sur l'anneau (derrière elle, côté nuit).
      vec3 oc = Q - C; float b2 = dot( oc, Lp ), c2 = dot( oc, oc ) - R * R;
      float sh = ( b2 < 0.0 && b2 * b2 - c2 > 0.0 ) ? 0.12 : 1.0;
      // Face éclairée vue, ou lumière qui traverse (plus faible là où l'anneau
      // est dense) ; un peu de diffusion vers l'avant, face au soleil.
      float same = step( 0.0, dot( Lp, uGiantRingN ) * dot( -C, uGiantRingN ) );
      // (de jour, le ciel éclaire aussi leur face à l'ombre)
      float back = mix( 0.42 + 0.45 * ( 1.0 - ra ), 0.85, uDay * 0.6 );
      float lit = mix( back, 1.0, same ) + 0.5 * ( 1.0 - 0.75 * uDay ) * pow( max( dot( v, Lp ), 0.0 ), 6.0 );
      vec3 Dq = Q - C; vec3 e1 = normalize( cross( uGiantRingN, C ) ), e2 = cross( uGiantRingN, e1 );
      vec3 rcol = ringColor( x, wx, atan( dot( Dq, e2 ), dot( Dq, e1 ) ) );
      // De jour, sur un ciel clair : plus d'éclat et des tons plus chauds,
      // pour qu'ils tranchent sur le bleu.
      float lum = dot( rcol, vec3( 0.3, 0.55, 0.15 ) );
      rcol = max( vec3( 0.0 ), mix( vec3( lum ), rcol, mix( 1.0, 1.5, uDay ) ) );
      lit *= mix( 1.0, 1.05, uDay );
      rcol *= mix( vec3( 1.0 ), vec3( 0.95, 0.86, 0.74 ), uDay ); // tons chauds sur le bleu du ciel
      rc = rcol * lit * sh * 1.05;
      rc *= mix( 0.16, 1.0, uDay );
      rc = mix( rc, col, 0.06 * uDay );
    }
    vec3 pc = vec3( 0.0 ); float pa = 0.0;
    if ( disc > 0.0 ) {
      vec3 n = normalize( v * tP - C );
      vec3 sc = giantSurface( uGiantRot * n );
      // Le VRAI soleil l'éclaire : un côté nuit, un terminateur doux ; le bord
      // s'assombrit (limb darkening) ; un fin liseré d'atmosphère côté éclairé.
      float lit = smoothstep( -0.1, 0.3, dot( n, Lp ) );
      // Ombre de l'anneau sur la planète : une bande sombre, rayée comme lui.
      vec3 P = v * tP; float dl = dot( Lp, uGiantRingN );
      if ( abs( dl ) > 1e-4 ) {
        float sR = dot( C - P, uGiantRingN ) / dl;
        if ( sR > 0.0 ) { float xs = ( length( P + Lp * sR - C ) / R - 1.15 ) / 0.67; 
#ifdef SKY_LITE
          lit *= 1.0 - 0.85 * ringAlpha( xs, 0.05 ); }
#else
          lit *= 1.0 - 0.85 * ringAlpha( xs, 0.004 ); }
#endif
      }
      float limb = pow( max( dot( n, -v ), 0.0 ), 0.35 );
      float rim = pow( 1.0 - max( dot( n, -v ), 0.0 ), 3.0 );
      // (de jour, sa face nocturne reçoit la lumière du ciel : ses bandes restent
      // lisibles même quand le soleil est derrière elle)
      pc = sc * ( lit * 1.2 * limb + 0.035 + ( 0.38 * uDay + 0.1 * ( 1.0 - uDay ) ) * limb ) + vec3( 0.6, 0.82, 1.0 ) * rim * 0.45 * lit; // liseré d'atmosphère bleu
      // La nuit aussi elle éclaire le ciel (comme sur les références) : un
      // peu moins tamisée que les autres.
      // Le second soleil l'éclaire aussi : un second croissant, orangé.
      pc += sc * smoothstep( -0.1, 0.3, dot( n, uSun2 ) ) * limb * uSun2Col * 0.45;
      pc *= mix( 0.2, 0.85, uDay );
      pc = mix( pc, col, ( 0.06 + 0.22 * ( 1.0 - smoothstep( 0.0, 0.45, v.y ) ) ) * uDay ); // de jour, l'air devant elle (plus épais vers l'horizon)
      pa = smoothstep( 0.0, max( fwidth( disc ) * 1.5, 1e-6 ), disc );
    }
    // Sous l'horizon, tout se fond dans la brume.
    float haze = mix( 0.98, 0.93, uDay ) * smoothstep( -0.22, 0.06, v.y );
    if ( tR > tP ) col = mix( col, rc, ra * haze );          // anneau derrière
    col = mix( col, pc, pa * haze );
    if ( tR > 0.0 && tR <= tP ) col = mix( col, rc, ra * haze ); // anneau devant
    float sOcc = ( 1.0 - pa * haze ) * ( 1.0 - 0.45 * ra * haze );
    col += sunAdd * sOcc;
    col = mix( col, uSun2Col * 4.5, sun2K * sOcc );
  } else { col += sunAdd; col = mix( col, uSun2Col * 4.5, sun2K ); }
  // La géante gazeuse, si loin qu'elle est à l'infini, si grande qu'elle
  // semble toute proche : sphère et anneau calculés pour chaque rayon de vue.
  if ( uPlanetOn > 0.5 ) {
    vec3 C = uPlanet; float R = uPlanetR;
    float b = dot( v, C ), disc = b * b - ( dot( C, C ) - R * R );
    float tP = 1e9; vec3 pc = vec3( 0.0 ); float pa = 0.0;
    if ( disc > 0.0 ) {
      tP = b - sqrt( disc );
      vec3 n = normalize( v * tP - C );
      vec3 ln = uPlanetRot * n;
      // Les bandes coulent (chaque latitude à sa vitesse, avec de lents
      // remous), et une grande tempête jaune-orangé tourne sur elle-même.
      float jl = asin( clamp( ln.y, -1.0, 1.0 ) );
      vec2 uv = vec2( atan( ln.z, ln.x ) / 6.2831853 + 0.5 + uTime * ( 0.004 + 0.003 * sin( jl * 14.0 ) ), jl / 3.14159265 + 0.5 );
      uv += 0.006 * vec2( fbm3( vec3( uv * vec2( 18.0, 40.0 ), uTime * 0.05 ) ) - 0.5, 0.0 );
      vec3 band = pow( sphTex( uPlanetMap, uv ).rgb, vec3( 1.12 ) ) * 1.08;
      vec3 sc0 = normalize( vec3( cos( uTime * 0.02 + 1.0 ), -0.36, sin( uTime * 0.02 + 1.0 ) ) );
      float sd0 = length( ln - sc0 );
      float sk = exp( -sd0 * sd0 / 0.012 );
      float sw = fbm3( rotAround( ln, sc0, sk * 6.0 + uTime * 0.25 * sk ) * 9.0 );
      band = mix( band, mix( vec3( 0.95, 0.62, 0.25 ), vec3( 1.0, 0.86, 0.5 ), sw ), sk * 0.75 );
      // Éclairage de mise en scène, fixe : la planète est toujours vue aux
      // trois quarts éclairée (jamais sa face nocturne noire sur le ciel noir).
      // Presque de face : un croissant d'ombre fin sur le bord seulement (sinon
      // la planète paraissait coupée en deux).
      // (le vrai soleil, comme pour la géante)
      vec3 Lp = normalize( uSun );
      float ndl = dot( n, Lp );
      float lit = smoothstep( -0.1, 0.3, ndl );
      float limb = pow( max( dot( n, -v ), 0.0 ), 0.35 );
      float rim = pow( 1.0 - max( dot( n, -v ), 0.0 ), 2.5 );
      pc = band * ( lit * 1.3 * limb + 0.035 ) + vec3( 0.95, 0.78, 0.55 ) * rim * 0.32 * lit;
      // La nuit, l'œil s'adapte (exposition plus forte) : on la tamise pour
      // garder ses bandes ocre et brunes au lieu d'un disque blanc.
      pc *= mix( 0.22, 1.0, uDay );
      // Palette commune des trois planètes : voilées par le ciel qui est
      // devant elles (un peu de sa couleur), tons ocre adoucis.
      pc = mix( pc, mix( vec3( dot( pc, vec3( 0.3, 0.55, 0.15 ) ) ), pc, 0.8 ), 0.6 );
      pc = mix( pc, col, 0.22 + 0.3 * ( 1.0 - smoothstep( 0.0, 0.45, v.y ) ) * uDay );
      pa = smoothstep( 0.0, max( fwidth( disc ) * 1.5, 1e-6 ), disc );
    }
    // Anneau dans le plan équatorial ; devant ou derrière la planète.
    vec3 rc = vec3( 0.0 ); float ra = 0.0; float tR = 1e9;
    float dn = dot( v, uRingN );
    if ( abs( dn ) > 1e-4 ) {
      tR = dot( C, uRingN ) / dn;
      if ( tR > 0.0 ) {
        float r = length( v * tR - C ) / R;
        if ( r > 1.35 && r < 2.25 ) {
          vec4 t = texture2D( uRingMap, vec2( ( r - 1.35 ) / 0.9, 0.5 ) );
          rc = mix( vec3( 0.62, 0.57, 0.5 ), vec3( 0.95, 0.9, 0.8 ), t.r ) * 0.95;
          rc *= mix( 0.2, 1.0, uDay );
          rc = mix( rc, col, 0.18 );
          ra = t.a * mix( 0.4, 0.6, uDay );
        }
      }
    }
    // Le jour, l'atmosphère pâlit la planète (comme la lune) ; près de
    // l'horizon, la brume l'avale.
    float haze = mix( 1.0, 0.72, uDay ) * smoothstep( -0.3, 0.12, v.y );
    if ( tR > tP ) col = mix( col, rc, ra * haze );          // anneau derrière
    col = mix( col, pc, pa * haze );
    if ( tR <= tP ) col = mix( col, rc, ra * haze );         // anneau devant
  }
  // La planète bleue, plus proche : par-dessus Jupiter si elles se croisent.
  if ( uNepOn > 0.5 ) {
    vec3 C = uNep * uNepD; float R = uNepR;
    vec3 Cn = normalize( C );
    float b = dot( v, C ), disc = b * b - ( dot( C, C ) - R * R );
    vec3 Lp = normalize( uSun ); // le vrai soleil
    float haze = mix( 1.0, 0.72, uDay ) * smoothstep( -0.3, 0.12, v.y );
    // Halo d'atmosphère autour du disque (lumière diffusée sur le bord).
    float ang = acos( clamp( dot( v, Cn ), -1.0, 1.0 ) ), rad = asin( R / uNepD );
    float halo = exp( -max( ang - rad, 0.0 ) * 55.0 ) * smoothstep( rad * 1.6, rad, ang );
    col += vec3( 0.5, 0.68, 0.85 ) * halo * 0.3 * mix( 0.5, 1.0, uDay ) * haze * ( disc > 0.0 ? 0.0 : 1.0 );
    float tP = disc > 0.0 ? b - sqrt( disc ) : 1e9;
    float t1, t2;
    float d1 = beltDots( v, C, R, uBelt1, 1.6, 1.78, 0.018, 3.0, t1 );
    float d2 = beltDots( v, C, R, uBelt2, 2.05, 2.2, -0.011, 7.0, t2 );
    vec3 beltCol = vec3( 0.78, 0.8, 0.82 ) * mix( 0.5, 1.0, uDay );
    if ( t1 > tP ) col = mix( col, beltCol, d1 * 0.45 * haze );
    if ( t2 > tP ) col = mix( col, beltCol, d2 * 0.4 * haze );
    if ( disc > 0.0 ) {
      float t = tP;
      vec3 n = normalize( v * t - C );
      vec3 sc = neptuneSurface( uNepRot * n );
      float ndl = dot( n, Lp );
      float lit = smoothstep( -0.1, 0.3, ndl );
      float limb = pow( max( dot( n, -v ), 0.0 ), 0.35 );
      float rim = pow( 1.0 - max( dot( n, -v ), 0.0 ), 2.2 );
      vec3 pc = sc * ( lit * 1.4 * limb + 0.035 ) + vec3( 0.55, 0.72, 0.85 ) * rim * 0.4 * lit;
      pc *= mix( 0.25, 1.0, uDay );
      pc = mix( pc, col, 0.22 );
      float pa = smoothstep( 0.0, max( fwidth( disc ) * 1.5, 1e-6 ), disc );
      col = mix( col, pc, pa * haze );
    }
    if ( t1 <= tP ) col = mix( col, beltCol, d1 * 0.45 * haze );
    if ( t2 <= tP ) col = mix( col, beltCol, d2 * 0.4 * haze );
  }
  gl_FragColor = vec4( col, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Lune : texture réelle, éclairée par le soleil (phase), un peu de lumière
// cendrée, pâlie en plein jour.
const BODY_VERT = `
varying vec3 vN; varying vec2 vUv; varying vec3 vV;
void main() {
  vUv = uv;
  vN = normalize( mat3( modelMatrix ) * normal );
  vec4 wp = modelMatrix * vec4( position, 1.0 );
  vV = normalize( cameraPosition - wp.xyz );
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const MOON_FRAG = `
uniform sampler2D uMap; uniform vec3 uSun; uniform float uDay;
varying vec3 vN; varying vec2 vUv;
void main() {
  vec3 tex = texture2D( uMap, vUv ).rgb;
  float lit = smoothstep( -0.05, 0.25, dot( vN, uSun ) );
  vec3 col = tex * ( lit * 1.7 + 0.025 ) * vec3( 1.0, 0.98, 0.95 );
  gl_FragColor = vec4( col, mix( 1.0, 0.35, uDay ) );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
// ---- Le second soleil (comme sur Tatooine) ----
// Il suit le premier à quelques degrés (SUN2_AZ en azimut, SUN2_EL plus bas) :
// il se lève un peu après lui et se couche un peu après.
export const SUN2_AZ = 0.2, SUN2_EL = 0.07, SUN2_COL = new THREE.Color(1.0, 0.4, 0.16);
const _s2q = new THREE.Quaternion(), _s2y = new THREE.Vector3(0, 1, 0);
export function sun2Dir(sunDir, out) {
  out.copy(sunDir).applyQuaternion(_s2q.setFromAxisAngle(_s2y, SUN2_AZ));
  out.y -= SUN2_EL;
  return out.normalize();
}
// light : ciel allégé (téléphones, LÉGER) — moins de détail dans les anneaux
// et une couche d'étoiles en moins ; le reste est identique.
export function createCelestialSky({ dome, lite, light = false }) {
  const loader = new THREE.TextureLoader();
  const tex = (f) => { const t = loader.load(BASE + f); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
  const U = {
    uSun: { value: new THREE.Vector3(0, 1, 0) }, uMoon: { value: new THREE.Vector3(0, -1, 0) },
    uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() }, uSunCol: { value: new THREE.Color() },
    uSun2: { value: new THREE.Vector3(0, -1, 0) }, uSun2Col: { value: new THREE.Color() },
    uNight: { value: 0 }, uTime: { value: 0 }, uStars: { value: 1 }, uMilkyGain: { value: 1 }, uMoonOn: { value: 1 },
    uStarRot: { value: new THREE.Matrix3() },
    uMilky: { value: tex(lite ? '2k_stars_milky_way.jpg' : '4k_stars_milky_way.jpg') },
    uPlanet: { value: new THREE.Vector3(0, 0.4, 0.9) }, uRingN: { value: new THREE.Vector3(0, 1, 0) },
    uPlanetR: { value: Math.sin(THREE.MathUtils.degToRad(8)) }, uPlanetOn: { value: 1 }, uDay: { value: 1 },
    uPlanetRot: { value: new THREE.Matrix3() },
    uNepMap: { value: tex('2k_neptune.jpg') },
    uBelt1: { value: new THREE.Vector3(0.18, 0.95, 0.25).normalize() }, uBelt2: { value: new THREE.Vector3(-0.3, 0.9, -0.12).normalize() },
    uNep: { value: new THREE.Vector3() }, uNepD: { value: 0.85 }, uNepR: { value: 0.85 * Math.sin(THREE.MathUtils.degToRad(3.2)) }, uNepOn: { value: 1 },
    uNepRot: { value: new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.25, 0.4, 0.18))) },
    uGiant: { value: new THREE.Vector3() }, uGiantR: { value: Math.sin(THREE.MathUtils.degToRad(31)) }, uGiantOn: { value: 1 }, uGiantRingN: { value: new THREE.Vector3(0, 1, 0) },
    uGiantRot: { value: new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.22, 0.0, -0.18))) },
    uNightTint: { value: new THREE.Vector3(1, 1, 1) },
    uMetH0: { value: new THREE.Vector3(0, 1, 0) }, uMetT0: { value: new THREE.Vector3(0, 1, 0) }, uMetH1: { value: new THREE.Vector3(0, 1, 0) }, uMetT1: { value: new THREE.Vector3(0, 1, 0) }, uMetI: { value: new THREE.Vector2() },
    uPlanetMap: { value: tex('2k_jupiter.jpg') }, uRingMap: { value: new THREE.TextureLoader().load(BASE + '2k_saturn_ring_alpha.png') },
  };
  dome.material = new THREE.ShaderMaterial({ uniforms: U, vertexShader: SKY_VERT, fragmentShader: (light ? '#define SKY_LITE\n' : '') + SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false });
  for (const c of dome.children) c.visible = false; // l'ancien disque du soleil

  const R = 360;
  const moonU = { uMap: { value: tex('2k_moon.jpg') }, uSun: U.uSun, uDay: { value: 0 } };
  const moon = new THREE.Mesh(new THREE.SphereGeometry(11, 64, 32), new THREE.ShaderMaterial({ uniforms: moonU, vertexShader: BODY_VERT, fragmentShader: MOON_FRAG, transparent: true, depthWrite: false, fog: false }));
  moon.renderOrder = -9;
  dome.add(moon);

  // Repère de la planète : axe incliné ; l'anneau suit son équateur.
  const planetQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.42, 0, 0.36));
  const _ax = new THREE.Vector3();
  U.uPlanetRot.value.setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(planetQ.clone().invert()));
  U.uRingN.value.copy(_ax.set(0, 1, 0).applyQuaternion(planetQ));

  const axis = new THREE.Vector3(0.25, 0.92, 0.3).normalize(); // axe du ciel nocturne
  const _q = new THREE.Quaternion(), _m4 = new THREE.Matrix4();
  const flags = { moon: true, planet: true };
  // Direction d'après l'azimut (depuis +z, vers +x) et la hauteur, en degrés.
  const dirAt = (out, az, el) => {
    const a = THREE.MathUtils.degToRad(az), e = THREE.MathUtils.degToRad(el);
    return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
  };
  // ---- Chaque nuit son ciel ----
  // Un nombre par jour (le compteur de l'horloge) : orientation du ciel
  // étoilé, éclat de la Voie lactée, teinte des nébuleuses, place des
  // planètes, et le nombre d'étoiles filantes (certaines nuits, une pluie).
  const hashN = (n, k) => { const x = Math.sin(n * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
  let nightIdx = -1;
  const night = { rot: 0, tilt: 0, milky: 1, az: [0, 0, 0], el: [0, 0, 0], meteorRate: 0.02 };
  const setNight = (n) => {
    nightIdx = n;
    night.rot = hashN(n, 1) * Math.PI * 2;
    night.tilt = (hashN(n, 2) - 0.5) * 0.5;
    night.milky = 0.75 + hashN(n, 3) * 0.6;
    const hue = hashN(n, 4);
    U.uNightTint.value.set(hue < 0.33 ? 1.4 : hue < 0.66 ? 0.8 : 1.1, hue < 0.33 ? 0.9 : hue < 0.66 ? 1.3 : 0.9, hue < 0.33 ? 1.3 : hue < 0.66 ? 1.1 : 0.7);
    for (let k = 0; k < 3; k++) { night.az[k] = (hashN(n, 5 + k) - 0.5) * 18; night.el[k] = (hashN(n, 8 + k) - 0.5) * 7; }
    night.meteorRate = hashN(n, 11) < 0.2 ? 0.9 : 0.14 + hashN(n, 12) * 0.16; // une nuit sur cinq : pluie d'étoiles filantes
  };
  const tiltAx = new THREE.Vector3(1, 0, 0), _qt = new THREE.Quaternion();
  // Plan des anneaux de la géante : vus sous RING_OPEN° (le balcon juste
  // dessous, d'où l'arche), un peu penchés (RING_ROLL°) pour que le pont
  // traverse le ciel en biais.
  const RING_OPEN = 13, RING_ROLL = 12;
  const _gF = new THREE.Vector3(), _gU = new THREE.Vector3(), _gS = new THREE.Vector3();
  const giantRing = (C) => {
    _gF.copy(C).normalize();
    _gS.set(0, 1, 0).cross(_gF).normalize();
    _gU.copy(_gF).cross(_gS).normalize();
    if (_gU.y < 0) _gU.negate();
    _gU.applyAxisAngle(_gF, THREE.MathUtils.degToRad(RING_ROLL));
    const o = THREE.MathUtils.degToRad(RING_OPEN);
    U.uGiantRingN.value.copy(_gU).multiplyScalar(Math.cos(o)).addScaledVector(_gF, Math.sin(o)).normalize();
  };
  // Étoiles filantes : deux à la fois au plus.
  const met = [{ life: 0, dur: 0, a: new THREE.Vector3(), b: new THREE.Vector3() }, { life: 0, dur: 0, a: new THREE.Vector3(), b: new THREE.Vector3() }];
  const _mh = new THREE.Vector3(), _mt = new THREE.Vector3();
  let lastT = 0;
  return {
    uniforms: U, flags,
    setPlanetSize(deg) { U.uPlanetR.value = Math.sin(THREE.MathUtils.degToRad(deg)); },
    update(st, t, dayIdx = 0) {
      const dt = Math.min(0.1, Math.max(0, t - lastT)); lastT = t;
      // La nuit change au coucher du soleil (le jour d'après garde son ciel).
      const nIdx = st.night > 0.5 ? dayIdx : dayIdx; if (nIdx !== nightIdx && st.night < 0.05) setNight(nIdx); else if (nightIdx < 0) setNight(nIdx);
      U.uSun.value.copy(st.sunDir); U.uMoon.value.copy(st.moonDir);
      sun2Dir(st.sunDir, U.uSun2.value);
      // (orangé, il s'éteint quand il passe sous l'horizon)
      const e2 = U.uSun2.value.y;
      U.uSun2Col.value.copy(SUN2_COL).multiplyScalar(THREE.MathUtils.smoothstep(e2, -0.04, 0.12));
      U.uZenith.value.copy(st.zenith); U.uHorizon.value.copy(st.horizon); U.uGlow.value.copy(st.glow); U.uSunCol.value.copy(st.sunCol);
      U.uNight.value = st.night; U.uTime.value = t;
      U.uMoonOn.value = flags.moon ? 1 : 0;
      // (le ciel étoilé tourne au fil de l'heure, et dérive aussi en continu :
      // on le voit tourner si on le regarde une minute)
      _q.setFromAxisAngle(axis, st.starAngle + night.rot + t * 0.004);
      _qt.setFromAxisAngle(tiltAx, night.tilt);
      _q.premultiply(_qt);
      U.uStarRot.value.setFromMatrix4(_m4.makeRotationFromQuaternion(_q));
      U.uMilkyGain.value = night.milky * (flags.milkyGain ?? 1);
      // Étoiles filantes, la nuit seulement.
      for (let k = 0; k < 2; k++) {
        const m = met[k];
        if (m.life <= 0) {
          if (st.night > 0.4 && Math.random() < night.meteorRate * dt * (k === 0 ? 1 : 0.4)) {
            const az = Math.random() * Math.PI * 2, el = 0.35 + Math.random() * 0.8;
            m.a.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
            const dAz = (Math.random() < 0.5 ? -1 : 1) * (0.25 + Math.random() * 0.3), dEl = -(0.12 + Math.random() * 0.25);
            m.b.set(Math.sin(az + dAz) * Math.cos(el + dEl), Math.sin(el + dEl), Math.cos(az + dAz) * Math.cos(el + dEl));
            m.dur = 0.5 + Math.random() * 0.7; m.life = m.dur;
          }
          U.uMetI.value.setComponent(k, 0);
          continue;
        }
        m.life -= dt;
        const prog = 1 - Math.max(0, m.life) / m.dur;
        _mh.copy(m.a).lerp(m.b, prog).normalize();
        _mt.copy(m.a).lerp(m.b, Math.max(0, prog - 0.28)).normalize();
        (k === 0 ? U.uMetH0 : U.uMetH1).value.copy(_mh);
        (k === 0 ? U.uMetT0 : U.uMetT1).value.copy(_mt);
        U.uMetI.value.setComponent(k, Math.sin(Math.PI * prog));
      }
      moon.visible = flags.moon && st.moonDir.y > -0.08;
      moon.position.copy(st.moonDir).multiplyScalar(R);
      moonU.uDay.value = st.day;
      U.uPlanetOn.value = flags.planet ? 1 : 0;
      // Trois planètes (balcon vers +z ; +x à gauche) : la géante aux anneaux
      // droit devant le balcon, posée sur l'horizon, son anneau en pont au-dessus ;
      // Jupiter, plus petite, haut sur le côté droit ; la bleue, petite et
      // discrète, loin sur le côté gauche. Elles dérivent à peine au fil du jour.
      const drift = Math.sin(st.starAngle) * 0.06;
      // (chaque nuit, les planètes ne sont pas tout à fait au même endroit)
      dirAt(U.uPlanet.value, -95 + drift * 20 + night.az[0], 32 + night.el[0]);
      dirAt(U.uNep.value, 115 + drift * 30 + night.az[1], 14 + night.el[1]);
      // La géante aux anneaux, droit devant le balcon (+z), posée sur l'horizon.
      dirAt(U.uGiant.value, drift * 8 + night.az[2] * 0.15, 9 + night.el[2] * 0.15);
      giantRing(U.uGiant.value);
      U.uNepOn.value = U.uGiantOn.value = flags.planet ? 1 : 0;
      U.uDay.value = st.day;
    },
  };
}
