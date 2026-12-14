import { PUBLIC } from './edition.js';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { SSRPass } from 'three/examples/jsm/postprocessing/SSRPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { createSmoke2D } from './smoke2d.js';
import { createSmoke3D } from './smoke3d.js';
import { createBuilder } from './builder.js';
import { createDummy } from './dummy.js';
import { createPaintDecals } from './paintDecals.js';
import { setIslesDaylight, createSkyIsles, defaultHallDoc, defaultLabDoc, pillarsDoc, setIslesAtmosphere, setAtmoQuality } from './skyIsles.js';
import { createBirds } from './birds.js';
import { createIslandFog } from './islandFog.js';
import { createHangingPlants } from './hangingPlants.js';
import { createProps } from './props.js';
import { createEditor } from './editor.js';
import { loadBeton, applyFloor, applyWall, installPanels, installFloor, createBetonPanel, initBetonQuality, betonQuality, projectPieces, crackAt, betonDomain, setGalleryMoss } from './beton.js';
import { createCraft } from './craft.js';
import { createClock, skyState, newSkyState, hourLabel, DAWN_HOUR } from './worldTime.js';
import { createCelestialSky } from './sky.js';
import { computeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { makeWorld, createPresetStore } from './worlds.js';
import './style.css';
import oeuvresData from './oeuvres.json';
// CHARGEMENT : chaque texture qui arrive après la préparation des shaders
// change le matériau (USE_MAP, USE_NORMALMAP…) et le fait recompiler — une
// trentaine de programmes compilés deux fois à la première visite. On suit
// toutes les textures en cours : la préparation attend qu'elles soient là.
const TEX_PENDING = new Set();
{
  const load = THREE.TextureLoader.prototype.load;
  THREE.TextureLoader.prototype.load = function (url, onLoad, onProgress, onError) {
    let done; const p = new Promise((r) => { done = r; });
    TEX_PENDING.add(p);
    const fin = () => { TEX_PENDING.delete(p); done(); };
    return load.call(this, url, (t) => { try { onLoad?.(t); } finally { fin(); } }, onProgress, (e) => { try { onError?.(e); } finally { fin(); } });
  };
}

// (?touch, en développement seulement : simuler un téléphone pour les tests)
const isCoarse = matchMedia('(pointer:coarse)').matches || (!PUBLIC && new URLSearchParams(location.search).has('touch'));

// ---- Qualité graphique ----------------------------------------------------
// 'low'    : machines modestes (puces Intel intégrées, mobiles). Pas de SSR,
//            GTAO, brouillard raymarché ni bloom ; géométrie allégée ;
//            résolution interne réduite et ajustée en continu.
// 'medium' : même géométrie légère, bloom + antialiasing, résolution 1x.
// 'high'   : la version complète (SSR, GTAO, god rays raymarchés…).
// Forçable avec ?q=low|medium|high dans l'URL ; mémorisé dans le navigateur.
const QUALITIES = ['low', 'medium', 'high'];
// Rendu logiciel : le navigateur n'a pas accès à la carte graphique (aperçu
// intégré d'un éditeur, accélération désactivée…) et calcule la 3D avec le
// processeur. Tout l'ordinateur rame alors. On le détecte (le navigateur
// refuse un contexte « sans pénalité de performance », ou le nom du rendu le
// dit) et on passe d'office en LÉGER, à petite résolution, quoi qu'il soit
// mémorisé.
const SOFTWARE_GL = (() => {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: true }) || c.getContext('webgl', { failIfMajorPerformanceCaveat: true });
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gpu);
  } catch { return false; }
})();
const QUALITY = (() => {
  // Édition publique : aucun réglage, pas même dans l'adresse — la qualité
  // est choisie automatiquement (machine, puis délestage si ça rame).
  const fromUrl = PUBLIC ? null : new URLSearchParams(location.search).get('q');
  if (QUALITIES.includes(fromUrl)) {
    try { localStorage.setItem('inga-quality', fromUrl); } catch (e) { /* stockage indisponible */ }
    return fromUrl;
  }
  if (SOFTWARE_GL) return 'low';
  try {
    const saved = localStorage.getItem('inga-quality');
    if (QUALITIES.includes(saved)) return saved;
    // Choisi automatiquement lors d'une visite précédente trop lente (voir
    // le délestage dans adaptResolution).
    const auto = localStorage.getItem("inga-quality-auto");
    if (QUALITIES.includes(auto)) return auto;
  } catch (e) { /* stockage indisponible */ }
  if (isCoarse) return 'low';
  // Détection du GPU : les puces intégrées (Intel Iris/UHD, rendu logiciel)
  // partent en 'low', le reste en 'medium'.
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
    if (/intel|iris|uhd|hd graphics|swiftshader|llvmpipe|software|mali|adreno/i.test(gpu)) return 'low';
  } catch (e) { /* pas d'info GPU */ }
  if ((navigator.hardwareConcurrency || 8) <= 4) return 'low';
  // Site public : on démarre en MOYEN, fluide sur la plupart des ordinateurs.
  // ÉLEVÉ (reflets SSR, occlusion ambiante, brouillard raymarché) se choisit
  // dans le menu ; il est mémorisé.
  return 'medium';
})();
const LITE = QUALITY !== 'high';
const Q = {
  low:    { minScale: 0.45, maxScale: 0.8,  shadowMap: 1024, softShadows: false, bloom: false, smaa: false, shadowEvery: 3 },
  medium: { minScale: 0.6,  maxScale: 1.0,  shadowMap: 2048, softShadows: true,  bloom: true,  smaa: true,  shadowEvery: 2 },
  high:   { minScale: 0.75, maxScale: 2.0,  shadowMap: 4096, softShadows: true,  bloom: true,  smaa: true,  shadowEvery: 2 },
}[QUALITY];
// Mode secours : rendu logiciel détecté, ou machine trop lente même en LÉGER
// (retenu par calibrate) — petite résolution, ombres espacées.
const SAFE_MODE = SOFTWARE_GL || (() => { try { return localStorage.getItem('inga-safe') === '1'; } catch { return false; } })();
if (SAFE_MODE) { Q.minScale = 0.3; Q.maxScale = 0.5; Q.shadowEvery = 6; }
// TÉLÉPHONES : même rendu LÉGER, mais une résolution bien plus haute. À 0,8
// pixel interne par pixel CSS, un écran ×3 (iPhone) affichait ~4 fois moins
// de détail qu'il n'en peut : les toiles semblaient sans résolution. Les
// téléphones récents tiennent 1,2–1,35 ; la résolution adaptative redescend
// (jusqu'à 0,7) si ça rame.
else if (isCoarse) { Q.minScale = 0.7; Q.maxScale = 1.35; }
// ---- Ombres du soleil à pénombre variable (PCSS) ------------------------------
// Une vraie ombre de soleil est nette au pied de l'objet et s'adoucit en
// s'éloignant : la pénombre grandit avec la distance entre l'objet qui fait
// ombre et la surface qui la reçoit (le soleil n'est pas un point). Pour chaque
// pixel : on cherche les bloqueurs dans la carte d'ombre, on mesure leur
// distance, puis on floute d'autant (Percentage-Closer Soft Shadows, d'après
// l'exemple three.js webgl_shadowmap_pcss, adapté à la projection
// orthographique de la lumière directionnelle : profondeurs linéaires).
// MOYEN et ÉLEVÉ seulement ; LÉGER garde le filtrage PCF, plus rapide.
// Réglage : PCSS_SOFT ci-dessous (taille apparente du soleil).
if (QUALITY !== 'low') {
  const N = 12; // (20 en ÉLEVÉ : programmes bien plus longs à compiler, pour un gain à peine visible)
  const pcss = `
  #define PCSS_N ${N}
  #define PCSS_DEPTH_M 99.0      // far - near de la caméra d'ombre (m)
  #define PCSS_FRUSTUM_M 46.0    // largeur moyenne de la caméra d'ombre (m)
  #define PCSS_SOFT 0.014        // ~1,3° : soleil un peu voilé, ombres douces au loin
  #define PCSS_SEARCH 0.007      // rayon de recherche des bloqueurs (uv)
  vec2 pcssDisk[ PCSS_N ];
  void pcssInit( const in vec2 seed ) {
    float a = rand( seed ) * PI2, r = 1.0 / float( PCSS_N );
    float turn = PI2 * 11.0 / float( PCSS_N );
    for ( int i = 0; i < PCSS_N; i ++ ) {
      pcssDisk[ i ] = vec2( cos( a ), sin( a ) ) * pow( r, 0.75 );
      r += 1.0 / float( PCSS_N ); a += turn;
    }
  }
  float pcssDepth( sampler2D m, vec2 uv ) { return unpackRGBAToDepth( texture2D( m, uv ) ); }
  float PCSS( sampler2D shadowMap, vec2 mapSize, vec4 c ) {
    vec2 uv = c.xy; float zr = c.z;
    pcssInit( uv );
    // 1. Bloqueurs : profondeur moyenne de ce qui est entre le soleil et nous.
    float sum = 0.0, n = 0.0;
    for ( int i = 0; i < PCSS_N; i ++ ) {
      float d = pcssDepth( shadowMap, uv + pcssDisk[ i ] * PCSS_SEARCH );
      if ( d < zr ) { sum += d; n += 1.0; }
    }
    if ( n < 0.5 ) return 1.0;
    // 2. Pénombre proportionnelle à la distance bloqueur → surface (m).
    float pen = ( zr - sum / n ) * PCSS_DEPTH_M * PCSS_SOFT / PCSS_FRUSTUM_M;
    float texel = 1.0 / mapSize.x;
    // (flou plafonné : la lumière des fentes et des puits suit l'ouverture au
    // lieu de baver en larges taches dans les angles)
    float rad = clamp( pen, texel * 1.2, 0.0045 );
    // 3. Filtrage à ce rayon (deux disques croisés).
    float lit = 0.0;
    for ( int i = 0; i < PCSS_N; i ++ ) {
      lit += step( zr, pcssDepth( shadowMap, uv + pcssDisk[ i ] * rad ) );
      lit += step( zr, pcssDepth( shadowMap, uv - pcssDisk[ i ].yx * rad ) );
    }
    return lit / ( 2.0 * float( PCSS_N ) );
  }
`;
  let chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  chunk = chunk.replace('#ifdef USE_SHADOWMAP', '#ifdef USE_SHADOWMAP\n' + pcss);
  chunk = chunk.replace('#if defined( SHADOWMAP_TYPE_PCF )', 'return mix( 1.0, PCSS( shadowMap, shadowMapSize, shadowCoord ), shadowIntensity );\n\t\t#if defined( SHADOWMAP_TYPE_PCF )');
  THREE.ShaderChunk.shadowmap_pars_fragment = chunk;
}
// ---- Lumières : ne calculer que celles qui éclairent ce pixel ---------------
// three.js écrit l'ombre en « condition ? ombre : 1 » : le pilote évalue
// souvent les deux côtés, donc l'ombre douce de CHAQUE projecteur (13 néons,
// des dizaines de lectures chacun) était calculée sur tous les pixels — hors
// du faisceau, hors de portée, et même néons éteints (couleur nulle). Idem
// pour les rubans de lumière (RectAreaLight) éteints. Ici, de vrais
// branchements : une lumière qui n'atteint pas le pixel est sautée. Le
// résultat est identique (sa contribution valait zéro), sans recompilation
// quand les néons s'allument ou s'éteignent.
{
  // Tout ou rien : si la version de three.js change et qu'un motif manque,
  // on garde le morceau d'origine (correct, juste plus lent).
  let c = THREE.ShaderChunk.lights_fragment_begin, ok = true;
  const sub = (re, to) => { const n = c.replace(re, to); if (n === c) ok = false; c = n; };
  // Ombre des projecteurs (néons) : le filtre PCSS est réglé pour le soleil
  // (projection orthographique) ; sur un projecteur il retombait presque
  // toujours à son rayon minimal (~1,2 texel) pour 40 à 60 lectures. Ici le
  // même rayon, 8 lectures tournées au hasard par pixel : même ombre, ~6×
  // moins de travail, multiplié par 13 projecteurs.
  const sp = THREE.ShaderChunk.shadowmap_pars_fragment;
  const spotFn = `
  const vec2 SPOT_TAPS[ 8 ] = vec2[ 8 ]( vec2( 0.53, 0.19 ), vec2( -0.21, 0.61 ), vec2( -0.66, -0.12 ), vec2( 0.14, -0.71 ), vec2( 0.96, -0.24 ), vec2( 0.31, 0.95 ), vec2( -0.93, 0.47 ), vec2( -0.42, -0.9 ) );
  float spotShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
    shadowCoord.xyz /= shadowCoord.w;
    shadowCoord.z += shadowBias;
    if ( shadowCoord.x < 0.0 || shadowCoord.x > 1.0 || shadowCoord.y < 0.0 || shadowCoord.y > 1.0 || shadowCoord.z > 1.0 ) return 1.0;
    float a = rand( shadowCoord.xy ) * PI2;
    vec2 cs = vec2( cos( a ), sin( a ) ) * ( 1.3 / shadowMapSize.x );
    float lit = 0.0;
    for ( int i = 0; i < 8; i ++ ) {
      vec2 o = SPOT_TAPS[ i ];
      lit += step( shadowCoord.z, unpackRGBAToDepth( texture2D( shadowMap, shadowCoord.xy + vec2( o.x * cs.x - o.y * cs.y, o.x * cs.y + o.y * cs.x ) ) ) );
    }
    return mix( 1.0, lit / 8.0, shadowIntensity );
  }
`;
  const spotOk = sp.includes('#ifdef USE_SHADOWMAP');
  // Projecteurs : tout le corps de la boucle sous « la lumière atteint ce point ».
  sub(/(getSpotLightInfo\( spotLight, geometryPosition, directLight \);)([\s\S]*?RE_Direct\( directLight,[^\n]*\n)(\s*\})/, '$1\n\t\tif ( directLight.visible ) {$2\t\t}\n$3');
  sub(/directLight\.color \*= \( directLight\.visible && receiveShadow \) \? getShadow(\( spotShadowMap[^;]*?) : 1\.0;/, 'if ( receiveShadow ) directLight.color *= ' + (spotOk ? 'spotShadow' : 'getShadow') + '$1;');
  // Soleil et lune : pas d'ombre (PCSS) quand la lumière est éteinte (nuit).
  sub(/directLight\.color \*= \( directLight\.visible && receiveShadow \) \? (getShadow\( directionalShadowMap[^;]*?) : 1\.0;/, 'if ( receiveShadow && directLight.visible && any( greaterThan( directLight.color, vec3( 0.0 ) ) ) ) directLight.color *= $1;');
  // Rubans de lumière éteints : sautés. (Allumés, ils restent calculés
  // partout : la lueur chaude du plafond vient de leur somme, même à 15 m.)
  sub(/(rectAreaLight = rectAreaLights\[ i \];\s*)RE_Direct_RectArea\(/, '$1if ( any( greaterThan( rectAreaLight.color, vec3( 0.0 ) ) ) ) RE_Direct_RectArea(');
  // Programmes plus petits (compilation bien plus rapide, surtout à la
  // première visite, quand rien n'est encore en cache) : three.js recopie
  // tout le calcul d'éclairage une fois PAR LUMIÈRE dans chaque matériau
  // (une vingtaine de projecteurs, onze rubans). Ici, seules les lectures
  // d'ombre restent recopiées (obligatoire : une carte d'ombre ne se choisit
  // pas par une variable) ; l'éclairage lui-même est une vraie boucle, écrit
  // une seule fois. Même résultat.
  {
    const sa = c.indexOf('#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )'), sb = c.indexOf('#if ( NUM_DIR_LIGHTS > 0 )', sa);
    if (sa >= 0 && sb > sa) {
      const block = c.slice(sa, sb), inner = block.slice(block.indexOf('\n') + 1, block.lastIndexOf('#endif'));
      const SH = spotOk ? 'spotShadow' : 'getShadow';
      const fast = `
	SpotLight spotLight;
	float ingaSpotK[ NUM_SPOT_LIGHTS ];
	for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) ingaSpotK[ i ] = 1.0;
	#if defined( USE_SHADOWMAP ) && NUM_SPOT_LIGHT_SHADOWS > 0
	SpotLightShadow spotLightShadow;
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_SPOT_LIGHT_SHADOWS; i ++ ) {
		spotLight = spotLights[ i ];
		getSpotLightInfo( spotLight, geometryPosition, directLight );
		if ( directLight.visible && receiveShadow ) {
			spotLightShadow = spotLightShadows[ i ];
			ingaSpotK[ i ] = ${SH}( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowIntensity, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ] );
		}
	}
	#pragma unroll_loop_end
	#endif
	for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) {
		spotLight = spotLights[ i ];
		getSpotLightInfo( spotLight, geometryPosition, directLight );
		if ( directLight.visible ) {
			directLight.color *= ingaSpotK[ i ];
			RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		}
	}
`;
      c = c.slice(0, sa) + '#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )\n#if NUM_SPOT_LIGHT_MAPS == 0\n' + fast + '\n#else\n' + inner + '\n#endif\n#endif\n' + c.slice(sb);
    } else ok = false;
    const ra = c.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )'), rb = c.indexOf('#endif', ra);
    if (ra >= 0 && rb > ra) c = c.slice(0, ra) + c.slice(ra, rb).replace('#pragma unroll_loop_start', '').replace('#pragma unroll_loop_end', '') + c.slice(rb);
    else ok = false;
  }
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('nolightopt')) ok = false; // dev : comparer avec/sans
  if (ok) {
    THREE.ShaderChunk.lights_fragment_begin = c;
    if (spotOk) THREE.ShaderChunk.shadowmap_pars_fragment = sp.replace('#ifdef USE_SHADOWMAP', '#ifdef USE_SHADOWMAP\n' + spotFn);
  } else console.warn('INGA : lumières non optimisées (three.js a changé)');
}
// Résolution interne = taille CSS × renderScale (≤ devicePixelRatio).
let renderScale = Math.min(devicePixelRatio, Q.maxScale);
// (la résolution trouvée par l'analyse d'une visite précédente)
try { const v = parseFloat(localStorage.getItem('inga-calib-scale-' + QUALITY)); if (v >= Q.minScale && v <= Q.maxScale) renderScale = Math.min(renderScale, v); } catch { /* stockage indisponible */ }

const app = document.querySelector('#app');
app.innerHTML = `<div id="hud"><div id="brand">INGA</div><div id="subtitle">LÉANDRE · A LIVING SPACE</div><div id="hudNav"><button id="station" type="button" title="Changer de domaine (Tab)"></button><button id="creaBtn" type="button"></button></div><button id="menuBtn" type="button" title="Menu (Échap)">MENU <kbd>Échap</kbd></button><div id="help"></div><div id="hint"></div><div id="mobile"><div id="joystick"><div id="knob"></div></div><button id="jump">↑</button><div id="looknote">Glissez le pouce pour marcher · touchez pour sauter</div></div></div><div id="intro"><div class="intro-top"><span></span><span>Galerie d'art</span></div><div class="intro-center"><div id="wordmark"><span class="word">I<span id="nLetter">N</span>GA</span><div id="strike"><div id="track"></div><div id="strikeBar"></div><button id="unlock" type="button" aria-label="Glisser vers la gauche pour entrer dans la galerie"><svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden="true"><path d="M14.5 6.5 9 12l5.5 5.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="square"/></svg></button></div></div><div class="intro-name">LÉANDRE</div><svg id="cracks" aria-hidden="true"></svg></div><div class="intro-bottom"><span></span><span class="discreet">Son non facultatif</span></div></div><div id="artPanel"><button id="close">FERMER ×</button><div class="eyebrow">INGA / COLLECTION 01</div><h2 id="artTitle"></h2><p id="artText"></p><p id="artMeta" style="font-size:11px;opacity:.6"></p></div>`;
if (SOFTWARE_GL) {
  const note = document.createElement('div');
  note.textContent = 'Ce navigateur n\u2019utilise pas la carte graphique : INGA tourne au ralenti. Pour la version fluide, ouvrez-le dans Firefox, Chrome ou Safari.';
  note.style.cssText = 'position:fixed;left:50%;bottom:calc(14px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:20;max-width:min(92vw,520px);padding:9px 16px;border-radius:20px;background:#1a1d1bcc;color:#f4f1ea;font:11px/1.45 Inter,"DM Sans",sans-serif;letter-spacing:.04em;text-align:center;pointer-events:none';
  document.body.appendChild(note);
}
// Édition publique : la visite seulement (marcher, regarder, sauter, E pour
// s'asseoir, ouvrir la porte, voir les œuvres, tenir la boule du temps).
// Les touches de travail (domaines, menu, outils, éditeur, vol libre,
// troisième personne, aide…) n'atteignent jamais le jeu ; celles du
// navigateur (F5, F11, Ctrl+…) gardent leur effet. Enregistré avant tous les
// autres écouteurs : il passe en premier.
if (PUBLIC) {
  document.body.classList.add('public');
  const VISIT_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyZ', 'KeyQ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyE', 'Escape']);
  const introEl = document.querySelector('#intro');
  const gate = (e) => {
    if (VISIT_KEYS.has(e.code) || (e.target instanceof Node && introEl.contains(e.target))) return;
    e.stopImmediatePropagation();
  };
  window.addEventListener('keydown', gate, true);
  window.addEventListener('keyup', gate, true);
}

// ---- Démarrage par étapes ----------------------------------------------------
// Tout le monde (galerie, îles, montagnes, plantes…) se construisait d'un seul
// bloc : le navigateur ne pouvait rien afficher avant la fin (écran blanc de
// plusieurs secondes, bien plus sur téléphone). Maintenant la page d'accueil
// s'affiche et répond tout de suite, et la construction avance par tranches
// de ~35 ms entre lesquelles le navigateur respire (bootYield, aux en-têtes de
// section). Si l'on glisse la flèche avant la fin, l'ouverture attend (enter).
let bootDone = false, bootLast = performance.now(), loopOn = false, warmed = false;

const bootWaiters = [];
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
// Rendre la main sans attendre une image entière : le navigateur dessine
// l'accueil et traite le pointeur s'il en a besoin, puis on reprend aussitôt.
const bootCh = new MessageChannel(), bootQ = [];
bootCh.port1.onmessage = () => bootQ.shift()?.();
const yieldTask = () => new Promise((r) => { bootQ.push(r); bootCh.port2.postMessage(0); });
let bootFrameAt = performance.now();
requestAnimationFrame(function bootTick(t) { bootFrameAt = performance.now(); if (!bootDone) requestAnimationFrame(bootTick); });
let bootSteps = 0;
let BOOT_TOTAL = 1500;
try { BOOT_TOTAL = +localStorage.getItem('inga-boot-steps') || BOOT_TOTAL; } catch { /* stockage indisponible */ }
async function bootYield() {
  bootSteps++;
  if (performance.now() - bootLast < 10) return;
  setLoad(0.04 + 0.68 * Math.min(1, bootSteps / BOOT_TOTAL));
  // Une image n'a pas pu être dessinée depuis longtemps : on lui laisse sa place.
  if (performance.now() - bootFrameAt > 40) await nextFrame(); else await yieldTask();
  bootLast = performance.now();
}
// Pendant la construction, les sons de l'accueil peuvent ne pas exister encore.
function bootSafe(f) { try { f(); } catch (e) { if (bootDone) throw e; } }

// ---- Chargement de la galerie (après la barre) -------------------------------
// L'accueil ne fait RIEN d'autre que s'afficher : il reste parfaitement
// fluide. La galerie ne se construit qu'une fois la barre glissée, sous un
// écran de chargement dont la barre avance vraiment (construction, puis
// préparation des shaders, puis un essai de quelques images qui règle la
// qualité sur la machine du visiteur — voir calibrate()).
let resolveUnlock;
const introUnlocked = new Promise((r) => { resolveUnlock = r; });
const loaderEl = document.createElement('div');
loaderEl.id = 'loader';
loaderEl.innerHTML = '<div class="ld-bar"><i></i></div><div class="ld-txt"><span>Préparation de la galerie</span><b>0 %</b></div>';
document.querySelector('#intro .intro-center').append(loaderEl);
const ldBar = loaderEl.querySelector('i'), ldTxt = loaderEl.querySelector('span'), ldPct = loaderEl.querySelector('b');
let ldShown = false, ldP = 0, ldPctShown = -1;
function showLoader() {
  if (ldShown) return;
  ldShown = true;
  document.querySelector('#intro').classList.add('loading');
}
function setLoad(p, txt) {
  if (import.meta.env.DEV) (window.__ldLog ||= []).push([Math.round(performance.now()), +p.toFixed(3), bootSteps, txt || '']);
  ldP = Math.max(ldP, Math.min(1, p));
  if (txt) ldTxt.textContent = txt;
  if (!ldShown) return;
  if (!ldBar.style.transition) ldBar.style.transform = `scaleX(${ldP.toFixed(3)})`;
  const pc = Math.floor(ldP * 100);
  if (pc !== ldPctShown) { ldPctShown = pc; ldPct.textContent = pc + ' %'; }
}

// ---- Slide to unlock (page d'accueil) ----
// The handle sits at the left end of the bar striking through INGA. Drag
// it to the LEFT, into empty space (no visible track: only the arrow says
// which way); the bar stretches with it, the word stays struck through.
// Far enough → a soft click and the gallery opens; otherwise it springs back.
{
  const handle = document.querySelector('#unlock');
  const strike = document.querySelector('#strike');
  let dragging = false, startX = 0, dx = 0, done = false, maxDrag = 200, base = 0, maxRight = 200;
  let crackReady = false; // the crack is (re)built once everything below exists
  // The handle rests in the middle of the N, so there is room to slide left.
  const measure = () => {
    const r = strike.getBoundingClientRect();
    const n = document.querySelector('#nLetter').getBoundingClientRect();
    base = n.left + n.width / 2 - r.left;
    strike.style.setProperty('--base', `${base}px`);
    maxDrag = Math.max(70, Math.min(r.width * 0.42, r.left + base - 14));
    strike.style.setProperty('--max', `${maxDrag}px`);
    maxRight = Math.max(0, r.width - base - 4); // free play to the right, along the whole bar
    if (crackReady) buildCrack();
  };
  measure();
  document.fonts?.ready.then(measure);
  addEventListener('resize', () => { if (!done) measure(); });
  const setOffset = (v, animate) => {
    // Left unlocks; right just slides along the bar and does nothing.
    dx = Math.max(-maxDrag, Math.min(maxRight, v));
    strike.classList.toggle('springing', !!animate);
    strike.style.setProperty('--pull', `${-dx}px`);
    // The bar only exists where the arrow has been: no preview of the track.
  };
  // ---- The crack ----
  // One long, fine, natural fissure through INGA, grown by the slide: it
  // starts past a small threshold and lengthens with the pull; let go
  // early and it closes up again. Built once (fractal jagged polyline from
  // a point on the N, out to both ends, plus two hairline branches) and
  // drawn in three layers: soft shadow, faint luminous halo, bright core.
  const CRACK_START = 0.12;  // fraction of the travel before it starts
  const UNLOCK_AT = 0.72;    // fraction of the travel that opens the gallery
  const crackSvg = document.querySelector('#cracks');
  let crackParts = [];
  let lastCrackle = 0;
  // Brutalist fracture: long straight runs, a few sharp angled breaks and
  // small stepped offsets — like a crack through a poured concrete slab,
  // not an organic zigzag.
  function brutal(x0, y0, x1, y1, W, H) {
    // Pure geometry: long perfectly level runs, crisp right-angle steps,
    // and only rarely a 45° cut.
    const pts = [[x0, y0]];
    const dir = Math.sign(x1 - x0) || 1;
    let x = x0, y = y0;
    const band = H * 0.08;
    while ((x1 - x) * dir > W * 0.03) {
      x += dir * W * (0.08 + Math.random() * 0.12);
      if ((x1 - x) * dir < 0) x = x1;
      pts.push([x, y]);
      if ((x1 - x) * dir <= W * 0.03) break;
      const up = (y > y0 + band * 0.5) ? -1 : (y < y0 - band * 0.5) ? 1 : (Math.random() < 0.5 ? -1 : 1);
      const rise = H * (0.015 + Math.random() * 0.03);
      if (Math.random() < 0.75) {
        y += up * rise;                    // right-angle step
      } else {
        x += dir * rise; y += up * rise;   // 45° cut
      }
      y = Math.max(y0 - band, Math.min(y0 + band, y));
      pts.push([x, y]);
    }
    pts.push([x1, y]);
    return pts;
  }
  // Branches: small clean L-shapes (a drop, then a short level run).
  const branch = (o, W, H, up, dir) => {
    const drop = H * (0.06 + Math.random() * 0.05) * (up ? -1 : 1);
    const p1 = [o[0], o[1] + drop];
    return [o, p1, [p1[0] + dir * W * (0.025 + Math.random() * 0.035), p1[1]]];
  };
  const toD = (pts) => 'M' + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L');
  function buildCrack() {
    if (done) return;
    const wm = document.querySelector('#wordmark').getBoundingClientRect();
    const ir = intro.getBoundingClientRect();
    crackSvg.setAttribute('viewBox', `0 0 ${ir.width} ${ir.height}`);
    const sr = strike.getBoundingClientRect();
    const ox = sr.left - ir.left + base, oy = wm.top - ir.top + wm.height * (0.5 + (Math.random() - 0.5) * 0.12);
    const H = wm.height, x0 = wm.left - ir.left + wm.width * 0.06, x1 = wm.right - ir.left - wm.width * 0.08;
    const Wd = wm.width;
    // A fissure that nearly splits the whole page: born at the arrow, it
    // runs right almost to the edge and, a little behind, left too;
    // branches climb and drop far into the page.
    const PW = ir.width, PH = ir.height;
    const right = brutal(ox, oy, PW * 0.97, oy, PW, PH * 0.9);
    const left = brutal(ox, oy, PW * 0.03, oy, PW, PH * 0.9);
    const at = (pts, f) => pts[Math.max(1, Math.floor(pts.length * f))] || pts[pts.length - 1];
    const bigBranch = (o, up, dir) => {
      const drop = PH * (0.08 + Math.random() * 0.1) * (up ? -1 : 1);
      const p1 = [o[0], o[1] + drop];
      const p2 = [p1[0] + dir * PW * (0.04 + Math.random() * 0.06), p1[1]];
      const p3 = [p2[0], p2[1] + drop * (0.3 + Math.random() * 0.4)];
      return [o, p1, p2, p3];
    };
    const brA = bigBranch(at(right, 0.3), true, 1);
    const brB = bigBranch(at(right, 0.62), false, 1);
    const brC = bigBranch(at(right, 0.85), true, 1);
    const brD = bigBranch(at(left, 0.55), false, -1);
    // [path, starts at progress, ends at progress, width scale]
    const defs = [[right, 0, 1, 1.3], [left, 0.12, 1, 1.15], [brA, 0.3, 0.75, 0.75], [brB, 0.5, 0.95, 0.7], [brC, 0.7, 1, 0.6], [brD, 0.45, 1, 0.65]];
    crackSvg.innerHTML = `<defs>
      <filter id="crackBlur" x="-5%" y="-50%" width="110%" height="200%"><feGaussianBlur stdDeviation="1.1"/></filter>
      <filter id="crackGlow" x="-5%" y="-50%" width="110%" height="200%"><feGaussianBlur stdDeviation="2.6"/></filter></defs>` +
      defs.map(([pts, , , w], i) => `<g data-i="${i}">
        <path class="cs" d="${toD(pts)}" pathLength="1" stroke-width="${(2.2 * w).toFixed(2)}" filter="url(#crackBlur)" transform="translate(0.6 1.4)"/>
        <path class="cg" d="${toD(pts)}" pathLength="1" stroke-width="${(4 * w).toFixed(2)}" filter="url(#crackGlow)"/>
        <path class="cc" d="${toD(pts)}" pathLength="1" stroke-width="${(1.05 * w).toFixed(2)}"/></g>`).join('');
    crackParts = defs.map(([, a0, a1], i) => ({ a0, a1, paths: crackSvg.querySelectorAll(`g[data-i="${i}"] path`) }));
    setCrack(0, false);
  }
  function setCrack(p, animate) {
    crackSvg.classList.toggle('healing', !!animate);
    for (const c of crackParts) {
      const k = Math.min(1, Math.max(0, (p - c.a0) / (c.a1 - c.a0)));
      for (const el of c.paths) el.style.strokeDashoffset = (1 - k).toFixed(4);
    }
    crackSvg.style.opacity = p > 0 ? 1 : 0;
  }
  // Crack progress from the current pull (0 before the threshold, 1 at unlock).
  const crackProgress = () => Math.min(1, Math.max(0, (-dx / maxDrag - CRACK_START) / (UNLOCK_AT - CRACK_START)));
  const unlock = () => {
    if (done) return;
    done = true;
    dragging = false;
    handle.classList.remove('held');
    setCrack(1, false);
    bootSafe(() => windRush.exhale());
    // Le geste d'entrée sert aussi à prendre la souris : on arrive dans la
    // galerie en contrôlant déjà la caméra (sans clic de plus).
    if (matchMedia('(pointer:fine)').matches) { try { document.querySelector('#app canvas, canvas')?.requestPointerLock?.()?.catch?.(() => {}); } catch { /* geste trop ancien */ } }
    resolveUnlock();
    enter(750);
  };
  // Push the arrow past the right end of the bar and it FALLS: gravity,
  // a little spin, bounces, then rests at the bottom of the page. Grab it,
  // carry it back onto the bar (it snaps on when dropped close enough) and
  // slide left. Dropped anywhere else, it falls again — it can be thrown.
  const intro = document.querySelector('#intro');
  let mode = 'bar';     // 'bar' (on the strike) | 'free' (off the bar)
  let carried = false;
  const P = { x: 0, y: 0, vx: 0, vy: 0, a: 0, va: 0, size: 30, resting: false };
  let raf = 0, lastT = 0, grabX = 0, grabY = 0;
  const trail = [];
  const GRAVITY = 2600;
  const place = () => {
    handle.style.left = `${P.x}px`;
    handle.style.top = `${P.y}px`;
    handle.style.transform = `translate(-50%,-50%) rotate(${P.a}rad) scale(${carried ? 1.1 : 1})`;
  };
  const nearBar = () => {
    const r = strike.getBoundingClientRect();
    const cy = r.top + r.height / 2;
    return Math.abs(P.y - cy) < Math.max(30, P.size * 0.9) && P.x > r.left - maxDrag && P.x < r.right + 8;
  };
  const step = (now) => {
    raf = 0;
    const dt = Math.min(0.033, (now - lastT) / 1000 || 0.016);
    lastT = now;
    if (mode !== 'free' || carried) return;
    const W = intro.clientWidth, H = intro.clientHeight, h = P.size / 2;
    const floor = H - 30 - h;
    P.vy += GRAVITY * dt;
    P.x += P.vx * dt;
    P.y += P.vy * dt;
    P.a += P.va * dt;
    if (P.x < h) { P.x = h; P.vx = Math.abs(P.vx) * 0.45; P.va *= -0.6; }
    if (P.x > W - h) { P.x = W - h; P.vx = -Math.abs(P.vx) * 0.45; P.va *= -0.6; }
    let onFloor = false;
    if (P.y >= floor) {
      P.y = floor;
      onFloor = true;
      if (P.vy > 140) {
        bootSafe(() => uiClick(Math.min(0.9, P.vy / 1500)));
        P.vy = -P.vy * 0.32;
        P.va = P.va * 0.5 + P.vx * 0.004;
      } else P.vy = 0;
      P.vx *= Math.max(0, 1 - 5 * dt);
      // Settle flat on one of its sides.
      const q = Math.PI / 2, target = Math.round(P.a / q) * q;
      P.a += (target - P.a) * Math.min(1, dt * 9);
      P.va *= Math.max(0, 1 - 8 * dt);
    }
    place();
    if (onFloor && P.vy === 0 && Math.abs(P.vx) < 4 && Math.abs(P.va) < 0.05) { P.resting = true; return; }
    raf = requestAnimationFrame(step);
  };
  const run = () => { P.resting = false; if (!raf) { lastT = performance.now(); raf = requestAnimationFrame(step); } };
  const detach = (vx) => {
    const r = handle.getBoundingClientRect();
    P.size = handle.offsetWidth;
    P.x = r.left + r.width / 2;
    P.y = r.top + r.height / 2;
    P.vx = Math.max(160, Math.min(900, vx));
    P.vy = -180;
    P.a = 0;
    P.va = 6 + Math.random() * 4;
    mode = 'free';
    dragging = false;
    bootSafe(() => windRush.stop());
    setCrack(0, true);
    handle.classList.remove('held');
    handle.classList.add('loose');
    handle.style.width = handle.style.height = `${P.size}px`;
    intro.appendChild(handle);
    strike.style.setProperty('--pull', '0px');
    strike.style.setProperty('--reveal', '0');
    bootSafe(() => uiClick(0.5));
    place();
    run();
  };
  const snapToBar = () => {
    mode = 'bar';
    handle.classList.remove('loose', 'held');
    handle.removeAttribute('style');
    strike.appendChild(handle);
    strike.classList.remove('near');
    measure();
    const r = strike.getBoundingClientRect();
    setOffset(P.x - (r.left + base), false);
    bootSafe(() => uiClick(0.8));
  };
  handle.addEventListener('pointerdown', (e) => {
    if (done) return;
    e.preventDefault();
    bootSafe(() => ensureAudio());
    handle.setPointerCapture(e.pointerId);
    bootSafe(() => uiClick(0.35));
    if (mode === 'free') {
      carried = true;
      grabX = e.clientX - P.x;
      grabY = e.clientY - P.y;
      trail.length = 0;
      handle.classList.add('held');
      place();
      return;
    }
    measure();
    dragging = true;
    startX = e.clientX - dx;
    handle.classList.add('held');
    bootSafe(() => windRush.start());
  });
  handle.addEventListener('pointermove', (e) => {
    if (mode === 'free') {
      if (!carried) return;
      P.x = e.clientX - grabX;
      P.y = e.clientY - grabY;
      P.a *= 0.85;
      trail.push([e.clientX, e.clientY, performance.now()]);
      if (trail.length > 6) trail.shift();
      strike.classList.toggle('near', nearBar());
      place();
      return;
    }
    if (!dragging) return;
    const raw = e.clientX - startX;
    // Past the right end of the bar: it tips off and falls.
    if (raw > maxRight + 28) {
      const tr = trail.length > 1 ? trail : null;
      handle.releasePointerCapture?.(e.pointerId);
      detach(tr ? 0 : 320);
      return;
    }
    setOffset(raw, false);
    const cp = crackProgress();
    setCrack(cp, false);
    // Air rushing through the opening crack.
    bootSafe(() => windRush.set(Math.max(0, -dx) / maxDrag, cp));
    if (cp >= 1) unlock();
  });
  const release = (e) => {
    if (mode === 'free') {
      if (!carried) return;
      carried = false;
      handle.classList.remove('held');
      strike.classList.remove('near');
      if (nearBar()) { snapToBar(); return; }
      // Thrown: velocity from the last pointer samples.
      if (trail.length > 1) {
        const [x0, y0, t0] = trail[0], [x1, y1, t1] = trail[trail.length - 1];
        const dtt = Math.max(0.016, (t1 - t0) / 1000);
        P.vx = Math.max(-1800, Math.min(1800, (x1 - x0) / dtt));
        P.vy = Math.max(-1800, Math.min(1800, (y1 - y0) / dtt));
      } else { P.vx = 0; P.vy = 0; }
      P.va = P.vx * 0.006;
      run();
      return;
    }
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('held');
    if (crackProgress() >= 1) unlock();
    else { setOffset(0, true); setCrack(0, true); lastCrackle = 0; bootSafe(() => windRush.stop()); }
  };
  handle.addEventListener('pointerup', release);
  handle.addEventListener('pointercancel', release);
  addEventListener('resize', () => {
    if (mode === 'free') { P.x = Math.min(P.x, intro.clientWidth - P.size / 2); run(); }
  });
  crackReady = true;
  measure();
  handle.addEventListener('keydown', (e) => {
    if (['ArrowLeft', 'Enter', ' '].includes(e.key)) { e.preventDefault(); bootSafe(() => ensureAudio()); measure(); unlock(); }
  });
}
await nextFrame(); // l'accueil s'affiche avant la suite
// Entrée directe (prototype : /?station) ou rechargement décidé par le
// réglage automatique (calibrate) : pas d'accueil à glisser.
const DIRECT_ENTRY = !PUBLIC && new URLSearchParams(location.search).get('station') !== null;
const RELOAD_ENTRY = (() => { try { const v = sessionStorage.getItem('inga-enter'); sessionStorage.removeItem('inga-enter'); return v === '1'; } catch { return false; } })();
// Pendant l'accueil : on télécharge déjà (réseau seulement, sans rien
// décoder ni calculer : l'accueil reste fluide) les fichiers lourds de la
// galerie, les œuvres d'abord. Une fois la barre glissée, ils sont déjà là.
{
  const B = import.meta.env.BASE_URL + 'assets/';
  const urls = [];
  for (const o of oeuvresData.oeuvres || []) for (const f of QUALITY === 'low' ? ['couleur-m', 'relief-m'] : ['couleur', 'relief', 'brillance', 'ombre']) urls.push(`${B}oeuvres/${o.id}/${f}.jpg`);
  for (const id of ['concrete034', 'concrete016']) for (const k of ['color', 'normal', 'rough']) urls.push(`${B}beton/${id}/${k}.jpg`);
  for (const f of ['rock_albedo', 'rock_normal', 'rock_disp']) urls.push(`${B}megascans/${f}.jpg`);
  for (const f of ['2k_stars_milky_way.jpg', '2k_moon.jpg', '2k_jupiter.jpg', '2k_neptune.jpg', '2k_saturn_ring_alpha.png']) urls.push(`${B}ciel/${f}`);
  for (const r of ['rock_07', 'rock_09']) urls.push(`${B}galerie/rock/${r}/${r}.gltf`, `${B}galerie/rock/${r}/${r}.bin`, ...['diff', 'nor_gl', 'arm'].map((k) => `${B}galerie/rock/${r}/textures/${r}_${k}_2k.jpg`));
  urls.push(`${B}galerie/surface/rock_face_03_Diffuse.jpg`, `${B}galerie/surface/rock_face_03_nor_gl.jpg`);
  let next = 0;
  const lane = async () => { while (next < urls.length) { const u = urls[next++]; try { const r = await fetch(u, { priority: 'low' }); if (r.ok) await r.blob(); } catch { /* sera chargé plus tard */ } } };
  // Deux téléchargements à la fois, une fois l'accueil affiché.
  setTimeout(() => { lane(); lane(); }, 400);
}
if (!DIRECT_ENTRY && !RELOAD_ENTRY) await introUnlocked;
showLoader();
await nextFrame(); // l'écran de chargement s'affiche avant la construction
bootLast = performance.now();

await bootYield();
const scene = new THREE.Scene();
await bootYield();
// ---- Instances découpées par zones (optimisation sans perte) ----------------
// Un InstancedMesh est dessiné en entier (toutes ses copies) dès qu'une seule
// copie est dans le champ. Découpé en morceaux par zone au sol, Three.js
// ignore les morceaux hors champ, pour la caméra comme pour les ombres.
// Rendu identique (vérifié au pixel près) ; ~7 à 17 % de temps d'image en
// moins sur Intel Iris. Seulement pour des instances qui ne bougent plus
// après leur création. `pad` : marge pour ce qui ondule dans le shader.
function cullByZone(mesh, cell, pad = 0) {
  const n = mesh.count, m = new THREE.Matrix4(), p = new THREE.Vector3(), col = new THREE.Color();
  const zones = new Map();
  for (let i = 0; i < n; i++) {
    mesh.getMatrixAt(i, m); p.setFromMatrixPosition(m);
    const k = Math.floor(p.x / cell) + ',' + Math.floor(p.z / cell);
    if (!zones.has(k)) zones.set(k, []);
    zones.get(k).push(i);
  }
  const parent = mesh.parent;
  if (zones.size < 2 || !parent) return mesh;
  const group = new THREE.Group();
  group.name = mesh.name;
  group.position.copy(mesh.position); group.quaternion.copy(mesh.quaternion); group.scale.copy(mesh.scale);
  const g0 = mesh.geometry;
  if (!g0.boundingSphere) g0.computeBoundingSphere();
  const perInstance = Object.entries(g0.attributes).filter(([, a]) => a.isInstancedBufferAttribute);
  for (const ids of zones.values()) {
    let geo = g0;
    if (perInstance.length) { // attributs par copie (ex. aVine) : découpés aussi
      geo = new THREE.BufferGeometry();
      geo.index = g0.index;
      for (const [k, a] of Object.entries(g0.attributes)) if (!a.isInstancedBufferAttribute) geo.setAttribute(k, a);
      for (const [k, a] of perInstance) {
        const sz = a.itemSize, arr = new a.array.constructor(ids.length * sz);
        ids.forEach((i, j) => { for (let c = 0; c < sz; c++) arr[j * sz + c] = a.array[i * sz + c]; });
        geo.setAttribute(k, new THREE.InstancedBufferAttribute(arr, sz, a.normalized));
      }
      geo.boundingSphere = g0.boundingSphere;
    }
    const part = new THREE.InstancedMesh(geo, mesh.material, ids.length);
    ids.forEach((i, j) => {
      mesh.getMatrixAt(i, m); part.setMatrixAt(j, m);
      if (mesh.instanceColor) { mesh.getColorAt(i, col); part.setColorAt(j, col); }
    });
    part.castShadow = mesh.castShadow; part.receiveShadow = mesh.receiveShadow;
    part.renderOrder = mesh.renderOrder; part.layers.mask = mesh.layers.mask;
    part.customDepthMaterial = mesh.customDepthMaterial; part.customDistanceMaterial = mesh.customDistanceMaterial;
    part.computeBoundingSphere();
    part.boundingSphere.radius += pad;
    group.add(part);
  }
  parent.add(group);
  parent.remove(mesh);
  mesh.dispose();
  return group;
}

scene.background = new THREE.Color('#dde6ec');
scene.fog = new THREE.FogExp2('#393834', LITE ? 0.0075 : 0.0042);

await bootYield();
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(renderScale);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = Q.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
// Shadows are rendered once per frame (flagged in animate), not once per
// internal pass — SSR/GTAO re-render the scene several times.
renderer.shadowMap.autoUpdate = false;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.22;
app.prepend(renderer.domElement);

await bootYield();
const camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, 0.08, 450);
// Vue POV : 100° de champ horizontal (comme dans les jeux). Three.js règle le
// champ vertical, recalculé ici selon le format de la fenêtre et plafonné à
// 100° (téléphone en portrait : sinon effet fisheye). Le bac à fumée garde 68°.
await bootYield();
// Première personne : champ large par défaut (108° en paysage), réglable de
// 90° à 124° (glissière discrète « Champ », retenue par le navigateur).
// Téléphone en portrait : l'écran est étroit, on ouvre en HAUTEUR (jusqu'à
// 104°) — au-delà, les bords s'étirent comme un fisheye.
const FOV_STEPS = [90, 100, 108, 116, 124];
let POV_HFOV = 108;
try { const v = parseFloat(localStorage.getItem('inga-fov')); if (v >= 80 && v <= 130) POV_HFOV = v; } catch { /* stockage indisponible */ }
function updateCamFov(lv = 'hall') {
  const aspect = innerWidth / innerHeight;
  const vfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(POV_HFOV / 2)) / aspect);
  camera.fov = lv === 'smoke' ? 68 : Math.min(aspect < 1 ? POV_HFOV * 0.96 : 100, THREE.MathUtils.radToDeg(vfov));
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
}
updateCamFov();
camera.position.set(-0.4, 1.58, -16.3); // in the threshold (ENTRY.z0 + 1.3)
camera.rotation.order = 'YXZ';

await bootYield();
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  await bootYield();
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  await bootYield();
  scene.environmentIntensity = 0.08;
  await bootYield();
  pmrem.dispose();
}

await bootYield();
const composer = new EffectComposer(renderer);
// SSR = screen-space ray tracing of reflections; replaces the plain RenderPass
// on desktop. The reflective meshes are registered in ssrSelects after creation.
await bootYield();
const ssrSelects = [];
await bootYield();
let ssrPass = null;
if (!LITE) {
  ssrPass = new SSRPass({
    renderer,
    scene,
    camera,
    width: innerWidth,
    height: innerHeight,
    groundReflector: null,
    selects: ssrSelects,
  });
  ssrPass.maxDistance = 14;
  ssrPass.thickness = 0.02;
  ssrPass.opacity = 0.12; // réglé ensuite par le domaine BÉTON (reflets du sol)
  // Reflets calculés à demi-résolution (4× moins de pixels, 2× moins de pas
  // par rayon), puis flous et agrandis en douceur : ils sont discrets (12 %)
  // et le béton est mat, la différence ne se voit pas ; le coût passe de
  // ~5-12 ms à ~1-3 ms en ÉLEVÉ.
  for (const rt of [ssrPass.ssrRenderTarget, ssrPass.blurRenderTarget, ssrPass.blurRenderTarget2]) rt.texture.minFilter = rt.texture.magFilter = THREE.LinearFilter;
  if (!(import.meta.env.DEV && new URLSearchParams(location.search).has('nohalfssr'))) ssrPass.resolutionScale = 0.5;
  // SSRPass alloue un tampon de profondeur 16 bits ; avec near = 8 cm il ne
  // résout plus que ~8 cm à 20 m et ~50 cm à 50 m : toute la scène (rendue
  // dans cette cible), les reflets et le brouillard qui relisent la
  // profondeur se couvrent de franges concentriques à distance. 24 bits.
  ssrPass.beautyRenderTarget.depthTexture.type = THREE.UnsignedIntType;
  // Passe « métal » (quels pixels reflètent) : à l'origine SSRPass redessine
  // TOUTE la scène, chaque objet en noir sauf le sol en blanc — un rendu
  // complet de plus par image, pour un seul objet. Ici on ne dessine que les
  // objets réfléchissants, testés contre la profondeur déjà calculée par le
  // rendu principal (partagée) : ce qui les cache reste noir.
  {
    const SSR_LAYER = 7;
    const mt = ssrPass.metalnessRenderTarget;
    mt.depthTexture = ssrPass.beautyRenderTarget.depthTexture;
    mt.depthBuffer = true;
    const on = new THREE.MeshBasicMaterial({ color: "white", depthWrite: false, depthFunc: THREE.LessEqualDepth, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4, fog: false });
    const _cc = new THREE.Color();
    ssrPass._renderMetalness = function (r) {
      const cc = r.getClearColor(_cc).clone(), ca = r.getClearAlpha(), ac = r.autoClear, bg = this.scene.background, fg = this.scene.fog, mask = this.camera.layers.mask;
      r.setRenderTarget(mt);
      r.autoClear = false;
      r.setClearColor(0x000000, 0);
      r.clear(true, false, false);
      for (const o of this._selects) o.layers.enable(SSR_LAYER);
      this.scene.background = null; this.scene.fog = null;
      this.scene.overrideMaterial = on;
      this.camera.layers.set(SSR_LAYER);
      r.render(this.scene, this.camera);
      this.camera.layers.mask = mask;
      this.scene.overrideMaterial = null;
      this.scene.background = bg; this.scene.fog = fg;
      r.autoClear = ac; r.setClearColor(cc, ca);
    };
  }
  // Passe « normales » supprimée : SSRPass redessinait TOUTE la scène une
  // fois de plus (≈ 4,5 ms en ÉLEVÉ) pour connaître l'orientation de chaque
  // pixel. Or seul le sol reflète, et il est horizontal : au départ du rayon
  // la normale vaut « vers le haut » (exacte — la passe d'origine ignorait
  // déjà le relief des textures). Au point touché, elle ne sert qu'à écarter
  // les faces vues de dos : reconstruite depuis la profondeur. L'occlusion
  // ambiante (GTAO) reconstruit aussi ses normales depuis la profondeur (plus
  // juste pour les feuilles découpées, que la passe dessinait en carrés).
  const NORMALS_FROM_DEPTH = !(import.meta.env.DEV && new URLSearchParams(location.search).has('nonormopt'));
  if (NORMALS_FROM_DEPTH) {
    const m = ssrPass.ssrMaterial;
    let fs = m.fragmentShader;
    const a = 'vec3 viewNormal=getViewNormal( vUv );', b = 'vec3 vN=getViewNormal( uv );', at = 'void main(){';
    if (fs.includes(a) && fs.includes(b) && fs.includes(at)) {
      fs = fs.replace(at, `uniform vec3 uUpView;
		vec3 ingaViewPos( const in vec2 uv ) {
			float d = getDepth( uv );
			float vz = getViewZ( d );
			return getViewPosition( uv, d, cameraProjectionMatrix[2][3] * vz + cameraProjectionMatrix[3][3] );
		}
		vec3 ingaNormalFromDepth( const in vec2 uv ) {
			vec2 px = 1.0 / resolution;
			vec3 c = ingaViewPos( uv );
			vec3 l = ingaViewPos( uv - vec2( px.x, 0.0 ) ), r = ingaViewPos( uv + vec2( px.x, 0.0 ) );
			vec3 b = ingaViewPos( uv - vec2( 0.0, px.y ) ), t = ingaViewPos( uv + vec2( 0.0, px.y ) );
			vec3 dx = abs( c.z - l.z ) < abs( r.z - c.z ) ? c - l : r - c;
			vec3 dy = abs( c.z - b.z ) < abs( t.z - c.z ) ? c - b : t - c;
			return normalize( cross( dx, dy ) );
		}
		${at}`)
        .replace(a, 'vec3 viewNormal=uUpView;')
        .replace(b, 'vec3 vN=ingaNormalFromDepth( uv );');
      // Pas de 2 pixels (de la demi-résolution) le long du rayon, épaisseur de
      // tolérance élargie d'autant : moitié moins de lectures de profondeur.
      // Rayon plafonné à SSR_MAX_PX pixels (de la demi-résolution) : au-delà,
      // reflets rasants et lointains, presque effacés par l'atténuation.
      const stepA = 'for(float i=0.;i<float(MAX_STEP);i++){', stepB = 'minThickness*=3.;';
      m.defines.SSR_MAX_PX = '400.';
      if (fs.includes(stepA) && fs.includes(stepB)) fs = fs.replace(stepA, 'for(float i=0.;i<min(float(MAX_STEP), SSR_MAX_PX);i+=2.){').replace(stepB, 'minThickness*=6.;');
      m.fragmentShader = fs;
      m.uniforms.uUpView = { value: new THREE.Vector3(0, 1, 0) };
      m.needsUpdate = true;
      const renderOverride = ssrPass._renderOverride.bind(ssrPass);
      ssrPass._renderOverride = function (r, mat, ...rest) { if (mat !== this.normalMaterial) renderOverride(r, mat, ...rest); };
      const render = ssrPass.render.bind(ssrPass);
      ssrPass.render = function (...args) {
        camera.updateMatrixWorld(); // la vue de CETTE image (balancement compris)
        m.uniforms.uUpView.value.set(0, 1, 0).transformDirection(camera.matrixWorldInverse);
        return render(...args);
      };
      ssrPass.normalsFromDepth = true;
    }
  }
  composer.addPass(ssrPass);
} else {
  composer.addPass(new RenderPass(scene, camera));
}
// Peinture projetée sur la géométrie (voir paintDecals.js) : juste après le
// rendu de la scène, avant l'occlusion ambiante qui l'assombrira comme le reste.
await bootYield();
const paintDecals = ssrPass ? createPaintDecals({ camera, depthTexture: () => ssrPass.beautyRenderTarget.depthTexture }) : null;
if (paintDecals) composer.addPass(paintDecals.pass);
await bootYield();
let gtaoPass = null;
if (!LITE) {
  // Profondeur et normales : celles que le SSR vient de calculer (sinon le
  // GTAO redessine toute la scène une fois de plus pour les mêmes normales).
  // (Passées après la construction : le constructeur de GTAOPass plante si
  // on les lui donne directement, three r180.)
  gtaoPass = new GTAOPass(scene, camera, innerWidth, innerHeight);
  if (ssrPass) gtaoPass.setGBuffer(ssrPass.beautyRenderTarget.depthTexture, ssrPass.normalsFromDepth ? undefined : ssrPass.normalRenderTarget.texture);
  // Réglages d'origine d'inga-lele-dev (rendu plus doux, plus léger sur Intel).
  gtaoPass.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.6, thickness: 0.6, scale: 1.1 });
  gtaoPass.blendIntensity = 0.85;
  composer.addPass(gtaoPass);
}
await bootYield();
// ---- Lumière d'aube en montagne ----
// An early-morning sun (~43° high) over the void, i.e. from the
// glass-bay side (+z), slightly from the west. It rakes in through the bay
// down the centre of the gallery and through the ceiling slots. Everything
// that follows the sun (shadows, god rays, dust, light blades) reads this.
await bootYield();
const SUN_DIR = new THREE.Vector3(-0.16, 0.68, 0.72).normalize(); // ~43° high
const SUN_COLOR = '#ffd6a8';
// Pentes des rayons (poussière, lames de lumière) : suivent le soleil.
await bootYield();
let SUN_SLOPE_X = SUN_DIR.x / SUN_DIR.y;
await bootYield();
let SUN_SLOPE_Z = SUN_DIR.z / SUN_DIR.y;
// Paintable fog density: a coarse 3D volume over the whole walkable world.
// The brush is the only source of fog: 0 (default) = clear air,
// 128 = the reference procedural density, 255 = double.
// Painted with the in-game brush (F), persisted in localStorage.
await bootYield();
const FOG_VOL = {
  nx: 192, ny: 48, nz: 192,
  min: new THREE.Vector3(-170, -26, -100),
  max: new THREE.Vector3(170, 74, 210),
};
await bootYield();
const fogVolData = new Uint8Array(FOG_VOL.nx * FOG_VOL.ny * FOG_VOL.nz);
try {
  const sv = localStorage.getItem('ingaFogVol2');
  if (sv) {
    const b = atob(sv);
    if (b.length === fogVolData.length) for (let i = 0; i < b.length; i++) fogVolData[i] = b.charCodeAt(i);
  }
} catch { /* quota/corrupt: keep neutral */ }
await bootYield();
const fogVolTex = new THREE.Data3DTexture(fogVolData, FOG_VOL.nx, FOG_VOL.ny, FOG_VOL.nz);
fogVolTex.format = THREE.RedFormat;
fogVolTex.minFilter = THREE.LinearFilter;
fogVolTex.magFilter = THREE.LinearFilter;
fogVolTex.unpackAlignment = 1;
fogVolTex.needsUpdate = true;
function paintFog(c, radius, amount) {
  const { nx, ny, nz, min, max } = FOG_VOL;
  const sx = nx / (max.x - min.x), sy = ny / (max.y - min.y), sz = nz / (max.z - min.z);
  const x0 = Math.max(0, Math.floor((c.x - radius - min.x) * sx)), x1 = Math.min(nx - 1, Math.ceil((c.x + radius - min.x) * sx));
  const y0 = Math.max(0, Math.floor((c.y - radius - min.y) * sy)), y1 = Math.min(ny - 1, Math.ceil((c.y + radius - min.y) * sy));
  const z0 = Math.max(0, Math.floor((c.z - radius - min.z) * sz)), z1 = Math.min(nz - 1, Math.ceil((c.z + radius - min.z) * sz));
  for (let iz = z0; iz <= z1; iz++) {
    const wz = min.z + (iz + 0.5) / sz;
    for (let iy = y0; iy <= y1; iy++) {
      const wy = min.y + (iy + 0.5) / sy;
      for (let ix = x0; ix <= x1; ix++) {
        const wx = min.x + (ix + 0.5) / sx;
        const d = Math.hypot(wx - c.x, wy - c.y, wz - c.z) / radius;
        if (d >= 1) continue;
        const fall = (1 - d) * (1 - d) * (3 - 2 * (1 - d)); // smooth edge
        const i = ix + nx * (iy + ny * iz);
        fogVolData[i] = Math.max(0, Math.min(255, fogVolData[i] + amount * 255 * fall));
      }
    }
  }
  fogVolTex.needsUpdate = true;
}
await bootYield();
// ---- Fog smoke simulation ----
// The fog behaves like heavy smoke: it falls under gravity, and where the
// fall is blocked (terrain, or a saturated cell below) it spreads sideways —
// draining downhill and flattening into pools over local minima.
await bootYield();
const FOG_SIM = { gravity: 0.4, spread: 0.35, decay: 0 };
await bootYield();
let fogGround = null; // per xz-column: first air voxel above the terrain
let fogSimSlice = 0;
function fogGroundInit() {
  const { nx, ny, nz, min, max } = FOG_VOL;
  const cw = (max.x - min.x) / nx, cd = (max.z - min.z) / nz, ch = (max.y - min.y) / ny;
  fogGround = new Uint8Array(nx * nz);
  for (let iz = 0; iz < nz; iz++) {
    const wz = min.z + (iz + 0.5) * cd;
    for (let ix = 0; ix < nx; ix++) {
      const wx = min.x + (ix + 0.5) * cw;
      let gy;
      if (level === 'smoke') {
        // Flat slab at y = 0; the tank walls become terrain so the smoke
        // pools inside instead of leaking through them.
        const dx = Math.abs(wx - BAC.cx), dz = Math.abs(wz - BAC.cz);
        const inWall = dx <= BAC.half + BAC.wallT && dz <= BAC.half + BAC.wallT && (dx > BAC.half || dz > BAC.half);
        gy = inWall ? BAC.wallH : 0;
      } else {
        const inHall = Math.abs(wx) <= HALL.x && wz >= HALL.doorZ && wz <= HALL.north;
        gy = inHall ? 0 : (isles.groundAt(wx, wz) ?? min.y); // le vide sous les îles
      }
      fogGround[ix + nx * iz] = Math.max(0, Math.min(ny, Math.ceil((gy - min.y) / ch)));
    }
  }
}
function fogSimTick() {
  if (FOG_SIM.gravity <= 0 && FOG_SIM.spread <= 0 && FOG_SIM.decay <= 0) return;
  if (!fogGround) fogGroundInit();
  const { nx, ny, nz } = FOG_VOL;
  const grav = Math.min(1, FOG_SIM.gravity * 0.6), sp = Math.min(0.24, FOG_SIM.spread * 0.2), dec = FOG_SIM.decay * 0.03;
  let changed = false;
  // 18 slices/frame: full-volume settle pass ~6x/second at 60 fps, which
  // keeps the apparent fall speed similar to the old half-res grid.
  for (let s = 0; s < 18; s++) {
    const iz = fogSimSlice = (fogSimSlice + 1) % nz;
    const zBase = nx * ny * iz;
    for (let ix = 0; ix < nx; ix++) {
      const g0 = fogGround[ix + nx * iz];
      for (let iy = g0; iy < ny; iy++) {
        const i = ix + nx * iy + zBase;
        let v = fogVolData[i];
        if (v < 2) continue;
        if (dec > 0) {
          v = Math.max(0, v - Math.max(1, v * dec | 0));
          fogVolData[i] = v;
          changed = true;
          if (v < 2) continue;
        }
        // Gravity: pour into the air cell below until it saturates.
        if (iy > g0 && grav > 0) {
          const ib = i - nx;
          const t = Math.min(v, 255 - fogVolData[ib]) * grav | 0;
          if (t > 0) { v -= t; fogVolData[i] = v; fogVolData[ib] += t; changed = true; }
        }
        // Blocked below (ground or a near-full cell): flow sideways. If the
        // neighbour column has free air BELOW this level, pour diagonally
        // down into it — without this, slopes drain one whole layer at a
        // time and the fog reads as terraced plateaus.
        if (sp > 0 && v > 4 && (iy === g0 || fogVolData[i - nx] > 230)) {
          for (let k = 0; k < 4; k++) {
            const jx = ix + (k === 0 ? 1 : k === 1 ? -1 : 0);
            const jz = iz + (k === 2 ? 1 : k === 3 ? -1 : 0);
            if (jx < 0 || jx >= nx || jz < 0 || jz >= nz) continue;
            const jg = fogGround[jx + nx * jz];
            if (iy < jg) continue; // hillside: no flow into terrain
            if (iy > jg && fogVolData[jx + nx * (iy - 1 + ny * jz)] < 230) {
              const j = jx + nx * (iy - 1 + ny * jz);
              const t = Math.min(v, 255 - fogVolData[j]) * Math.min(0.9, sp * 3) | 0;
              if (t > 0) { v -= t; fogVolData[i] = v; fogVolData[j] += t; changed = true; }
            } else {
              const j = jx + nx * (iy + ny * jz);
              const d = v - fogVolData[j];
              if (d > 2) {
                const t = d * sp | 0;
                if (t > 0) { v -= t; fogVolData[i] = v; fogVolData[j] += t; changed = true; }
              }
            }
          }
        }
      }
      // Ghost cell: copy the first air value into the terrain voxel below
      // it, so trilinear filtering doesn't fade to black at every terrain
      // stair-step (the striping seen on hillsides).
      if (g0 > 0 && g0 < ny) {
        const gi = ix + nx * (g0 - 1) + zBase;
        const src = fogVolData[ix + nx * g0 + zBase];
        if (fogVolData[gi] !== src) { fogVolData[gi] = src; changed = true; }
      }
    }
  }
  if (changed) fogVolTex.needsUpdate = true;
}
// Raymarched volumetric fog: height fog + animated 3D noise + real god rays
// shadow-mapped against the actual geometry, lit with a Henyey-Greenstein phase.
await bootYield();
let fogPass = null;
if (!LITE) {
  const VolumetricFogShader = {
    uniforms: {
      tDiffuse: { value: null },
      tDepth: { value: null },
      tShadow: { value: null },
      uShadowMatrix: { value: new THREE.Matrix4() },
      uFogVol: { value: fogVolTex },
      uFogMin: { value: FOG_VOL.min },
      uFogInv: { value: new THREE.Vector3(
        1 / (FOG_VOL.max.x - FOG_VOL.min.x),
        1 / (FOG_VOL.max.y - FOG_VOL.min.y),
        1 / (FOG_VOL.max.z - FOG_VOL.min.z)) },
      uProjInv: { value: new THREE.Matrix4() },
      uViewInv: { value: new THREE.Matrix4() },
      uCamPos: { value: new THREE.Vector3() },
      uSunDir: { value: SUN_DIR.clone() },
      uSunCol: { value: new THREE.Vector3(1.0, 0.92, 0.78).multiplyScalar(2.6) },
      uTime: { value: 0 },
      // Fumée des sources (galerie) : second volume, celui du fluide FFT,
      // ajouté au brouillard peint. uSmokeGain = 0 coupe la lecture.
      uSmokeVol: { value: null },
      uSmokeMin: { value: new THREE.Vector3() },
      uSmokeInv: { value: new THREE.Vector3(1, 1, 1) },
      uSmokeGain: { value: 0 },
      uSmokeLum: { value: 0.6 },
      // 0 = densité brute, 1 = bruit procédural fixe, 2 = bruit advecté.
      uSmokeMode: { value: 1 },
      uSmokeScale: { value: 1 },
      uSmokeStep: { value: 0.15 },
      uDet0: { value: null },
      uDet1: { value: null },
      uDetW: { value: new THREE.Vector2(1, 0) },
      uDetAmp: { value: 1 },
      uNoise: { value: null },
    },
    vertexShader: `varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      #include <packing>
      uniform sampler2D tDiffuse;
      uniform sampler2D tDepth;
      uniform sampler2D tShadow;
      uniform mat4 uShadowMatrix;
      uniform highp sampler3D uFogVol;
      uniform vec3 uFogMin;
      uniform vec3 uFogInv;
      uniform mat4 uProjInv;
      uniform mat4 uViewInv;
      uniform vec3 uCamPos;
      uniform vec3 uSunDir;
      uniform vec3 uSunCol;
      uniform float uTime;
      uniform highp sampler3D uSmokeVol;
      uniform vec3 uSmokeMin;
      uniform vec3 uSmokeInv;
      uniform float uSmokeGain;
      uniform float uSmokeLum;
      uniform float uSmokeMode;
      uniform float uSmokeScale;
      uniform float uSmokeStep;
      uniform highp sampler3D uDet0;
      uniform highp sampler3D uDet1;
      uniform vec2 uDetW;
      uniform float uDetAmp;
      uniform highp sampler3D uNoise;
      varying vec2 vUv;

      float hash13(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float noise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash13(i), hash13(i + vec3(1,0,0)), f.x),
              mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x),
              mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y),
          f.z);
      }
      // Sample the sun's real shadow map: fog is lit exactly where actual
      // geometry (ceiling holes, roof overhangs, boulders) lets the sun
      // through, so the beams are cast physically rather than programmed.
      // Outside the shadow camera's footprint there is only open sky.
      float sunVis(vec3 p) {
        vec4 sc = uShadowMatrix * vec4(p, 1.0);
        if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0 || sc.z < 0.0) return 0.7;
        float d = unpackRGBAToDepth(texture2D(tShadow, sc.xy));
        return sc.z - 0.002 < d ? 1.0 : 0.0;
      }
      void main() {
        vec4 sceneCol = texture2D(tDiffuse, vUv);
        float depth = texture2D(tDepth, vUv).x;
        vec4 ndc = vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        vec4 view = uProjInv * ndc;
        view /= view.w;
        vec3 world = (uViewInv * vec4(view.xyz, 1.0)).xyz;
        vec3 ro = uCamPos;
        vec3 rd = world - ro;
        // March the full map: fog must never visibly pop in at a range cap.
        float dist = min(length(rd), 460.0);
        rd = normalize(rd);
        const int STEPS = 64;
        // Exponential marching: ~1.3 m steps near the camera growing ~4.5%
        // per step (to ~22 m at the 460 m tail). Steps sized from total ray
        // length made beams coarse whenever open sky lay behind them.
        float t = 0.0;
        float sl = 1.32;
        // Stable per-pixel jitter (no time term, no IGN): animated noise read
        // as static, IGN's diagonal structure read as zebra stripes.
        float jl = hash13(vec3(gl_FragCoord.xy, 7.0)) * 0.25;
        vec3 trans = vec3(1.0);
        vec3 inscatter = vec3(0.0);
        float cosT = dot(rd, uSunDir);
        float g = 0.45;
        // Dual-lobe phase: fog diffuses light in every direction (isotropic
        // 1/4pi) with a forward bias toward the sun, instead of only glowing
        // when the camera faces the light.
        float hg = (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * cosT, 1.5));
        float phase = mix(0.0796, hg, 0.55);
        vec3 fogCol = vec3(0.115, 0.112, 0.102);
        vec3 sunCol = uSunCol;
        // Chromatic extinction: blue dies first, so light crossing enough fog
        // comes out warmed and stained by the medium.
        vec3 sigma = vec3(0.8, 1.0, 1.45);
        for (int i = 0; i < STEPS; i++) {
          float t1 = min(t + sl, dist);
          float seg = t1 - t;
          if (seg <= 0.0) break;
          // Quarter-step stratified offset only: full-segment jitter reads as
          // film grain in dense fog.
          vec3 p = ro + rd * (t + seg * (0.375 + jl));
          float n = noise3(p * 0.33 + vec3(uTime * 0.045, uTime * 0.012, uTime * 0.02));
          // No built-in altitude falloff: the painted volume alone decides
          // where fog lives (the smoke sim already pulls it downhill).
          float density = 0.016 * (0.55 + 0.9 * n);
          // Painted volume is the only fog source: 0 = clear air,
          // 128/255 = the reference density, 255 = double.
          // Vertical domain warp before the volume lookup: the settle sim
          // builds flat saturated layers, and sampled straight they read as
          // stacked planes. Warping the sample height ±~2.5 m by drifting
          // noise erodes the iso-surfaces into wisps.
          float wy = (noise3(p * vec3(0.16, 0.09, 0.16) + vec3(uTime * 0.03, 0.0, uTime * 0.022)) - 0.5) * 5.0;
          density *= texture(uFogVol, clamp((p + vec3(0.0, wy, 0.0) - uFogMin) * uFogInv, 0.0, 1.0)).r * 2.0;
          // Stratified beam sampling: 4 taps per segment, each pixel shifted
          // by a stable sub-step offset. Identical offsets for all pixels
          // made concentric shells that swept radially when moving;
          // full-step jitter made white speckle. A quarter stratum: neither.
          float lit = 0.25 * (
            sunVis(ro + rd * (t + seg * (jl + 0.0))) +
            sunVis(ro + rd * (t + seg * (jl + 0.25))) +
            sunVis(ro + rd * (t + seg * (jl + 0.5))) +
            sunVis(ro + rd * (t + seg * (jl + 0.75))));
          // Beams only add in-scatter; boosting extinction inside them put
          // jitter grain on every surface seen through a beam.
          vec3 absorb = exp(-density * sigma * seg);
          // Ambient skylight scattered by the fog, visible from any angle,
          // plus the sun term shaped by the dual-lobe phase above.
          vec3 S = fogCol * 2.2 + sunCol * phase * (lit * 3.6 + 0.012);
          inscatter += trans * (1.0 - absorb) * S;
          trans *= absorb;
          if (trans.g < 0.004) break; // opaque fog: nothing behind contributes
          t = t1;
          sl *= 1.045;
        }
        vec3 col = sceneCol.rgb * trans + inscatter;
        // Fumée des sources : marche séparée, bornée à la boîte du fluide, à
        // pas fins (0,15 m près de la caméra, +2 %/pas) — la marche du
        // brouillard ci-dessus garde ses pas d'origine. Décalage d'un pas
        // entier par pixel : aucune coquille concentrique possible.
        if (uSmokeGain > 0.0) {
          vec3 rdi = 1.0 / (rd + vec3(equal(rd, vec3(0.0))) * 1e-6);
          vec3 ta = (uSmokeMin - ro) * rdi;
          vec3 tb = (uSmokeMin + 1.0 / uSmokeInv - ro) * rdi;
          vec3 tmn = min(ta, tb);
          vec3 tmx = max(ta, tb);
          float tn = max(max(tmn.x, tmn.y), max(tmn.z, 0.0));
          float tf = min(min(tmx.x, tmx.y), min(tmx.z, dist));
          if (tf > tn) {
            vec3 sTrans = vec3(1.0);
            vec3 sIn = vec3(0.0);
            float st = tn;
            float ss = uSmokeStep;
            float sj = hash13(vec3(gl_FragCoord.xy, 3.0));
            vec3 drift = vec3(uTime * 0.05, -uTime * 0.16, uTime * 0.04);
            for (int i = 0; i < 96; i++) {
              float s1 = min(st + ss, tf);
              float seg = s1 - st;
              if (seg <= 0.0) break;
              vec3 p = ro + rd * (st + seg * sj);
              vec3 sp = (p - uSmokeMin) * uSmokeInv;
              float raw0 = texture(uSmokeVol, sp).r;
              if (raw0 > 0.003) {
                float d = raw0;
                if (uSmokeMode > 1.5) {
                  // Bruit advecté (esprit « wavelet turbulence ») : deux jeux
                  // de coordonnées transportés par l'écoulement, régénérés en
                  // alternance. Le bruit est lu dans une texture 3D répétée :
                  // les détails sont étirés en filaments par le fluide.
                  vec3 q0 = p + texture(uDet0, sp).xyz;
                  vec3 q1 = p + texture(uDet1, sp).xyz + 13.7;
                  vec3 dsp = (texture(uNoise, q0 * 0.085).rgb - 0.5) * uDetW.x + (texture(uNoise, q1 * 0.085).rgb - 0.5) * uDetW.y;
                  float raw = texture(uSmokeVol, (p + dsp * uDetAmp * 4.0 - uSmokeMin) * uSmokeInv).r;
                  float nz = ((texture(uNoise, q0 * 0.31).a - 0.5) * uDetW.x + (texture(uNoise, q1 * 0.31).a - 0.5) * uDetW.y) / length(uDetW);
                  d = max(0.0, raw * (1.15 + 3.4 * uDetAmp * nz) - 0.06 * uDetAmp * (0.5 + 2.0 * nz) * (1.0 - raw));
                } else if (uSmokeMode > 0.5) {
                  // Déformation du domaine puis érosion par deux octaves de
                  // bruit fixe : du détail sous la maille, mais qui ne suit
                  // pas l'écoulement.
                  vec3 q = p * 1.25 * uSmokeScale + drift;
                  vec3 w = vec3(noise3(q), noise3(q.yzx + 7.3), noise3(q.zxy + 3.1)) - 0.5;
                  float raw = texture(uSmokeVol, (p + w * 0.4 / uSmokeScale - uSmokeMin) * uSmokeInv).r;
                  float nz = noise3(p * 2.6 * uSmokeScale + drift * 2.0) * 0.65 + noise3(p * 6.5 * uSmokeScale + drift * 3.0) * 0.35;
                  d = max(0.0, raw * (0.45 + 1.1 * nz) - 0.05 * nz);
                }
                d *= 0.032 * uSmokeGain;
                if (d > 0.0) {
                  vec3 absorb = exp(-d * sigma * seg);
                  vec3 S = vec3(uSmokeLum) + sunCol * phase * (sunVis(p) * 3.6 + 0.012);
                  sIn += sTrans * (1.0 - absorb) * S;
                  sTrans *= absorb;
                  if (sTrans.g < 0.01) break;
                }
              }
              st = s1;
              ss *= 1.02;
            }
            col = col * sTrans + sIn;
          }
        }
        // Garde-fou : un pixel invalide (NaN) ou démesuré ne doit jamais
        // passer au halo (il s'y étale en tache blanche d'une image).
        if (col.r != col.r || col.g != col.g || col.b != col.b) col = vec3(0.0);
        gl_FragColor = vec4(min(col, vec3(48.0)), sceneCol.a);
      }`,
  };
  fogPass = new ShaderPass(VolumetricFogShader);
  // Reuse the depth buffer SSRPass already renders — no extra scene pass.
  fogPass.uniforms.tDepth.value = ssrPass.beautyRenderTarget.depthTexture;
  // ShaderPass clones uniform textures; rebind the live volume or the GPU
  // keeps a frozen snapshot and brush edits never show.
  fogPass.uniforms.uFogVol.value = fogVolTex;
  composer.addPass(fogPass);
}
composer.setPixelRatio(renderScale);
composer.setSize(innerWidth, innerHeight);
await bootYield();
let bloomPass = null;
if (Q.bloom) {
  bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.22, 0.55, 0.82);
  // FLASHS BLANCS : un seul pixel aberrant (reflet spéculaire extrême du sol
  // verni ou de l'eau, NaN d'un effet) était étalé par le halo sur une large
  // tache blanche, le temps d'une image. Le filtre d'entrée du halo écarte les
  // NaN et plafonne l'intensité.
  { const m = bloomPass.materialHighPassFilter;
    m.fragmentShader = m.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );', 'vec4 texel = texture2D( tDiffuse, vUv );\n\t\t\tif ( texel.r != texel.r || texel.g != texel.g || texel.b != texel.b ) texel = vec4( 0.0 );\n\t\t\ttexel.rgb = clamp( texel.rgb, 0.0, 8.0 );');
    m.needsUpdate = true; }
  composer.addPass(bloomPass);
}
composer.addPass(new OutputPass());
await bootYield();
let smaaPass = null;
if (Q.smaa) { smaaPass = new SMAAPass(); composer.addPass(smaaPass); }

await bootYield();
// ---- Fog brush (F): paint fog density with a sphere, god mode (G) to fly ----
await bootYield();
const fogBrush = { open: false, radius: 12, strength: 4, dist: 18, btn: -1, dirty: false };
// Panneau des sources de fumée (V) — déclaré ici pour les gardes du menu dev.
await bootYield();
const smokeSrcUI = { open: false };
await bootYield();
const fogBrushGizmo = new THREE.Mesh(
  new THREE.SphereGeometry(1, 28, 18),
  new THREE.MeshBasicMaterial({ color: 0x55c8ff, transparent: true, opacity: 0.16, depthWrite: false }));
fogBrushGizmo.visible = false;
await bootYield();
scene.add(fogBrushGizmo);
// Tout ce qui appartient à « la pièce » (galerie ou atelier) : repères, balles,
// aspirateurs, constructions. Jamais masqué par le changement de niveau.
await bootYield();
const roomRoot = new THREE.Group();
await bootYield();
scene.add(roomRoot);
await bootYield();
const _fbDir = new THREE.Vector3();
// Programmatic pointer-lock exits (panels) must not open the Échap dev menu.
await bootYield();
let devMenuSuppress = 0;
function saveFogVol() {
  if (level === 'smoke') return; // bac experiments are ephemeral
  let s = '';
  for (let i = 0; i < fogVolData.length; i += 0x8000) s += String.fromCharCode(...fogVolData.subarray(i, i + 0x8000));
  try { localStorage.setItem('ingaFogVol2', btoa(s)); } catch { /* quota */ }
}
function fillFogVol(v) {
  fogVolData.fill(v);
  fogVolTex.needsUpdate = true;
  saveFogVol();
}
await bootYield();
{
  const fp = document.createElement('div');
  await bootYield();
  fp.style.cssText = 'position:fixed;top:118px;left:18px;width:250px;background:#10151299;color:#e4e8de;font:11px "DM Sans",sans-serif;padding:14px 16px;border:1px solid #ffffff2a;border-radius:10px;z-index:9;display:none;backdrop-filter:blur(12px)';
  await bootYield();
  fp.innerHTML = '<div style="letter-spacing:.16em;font-size:10px;margin-bottom:4px">PINCEAU BROUILLARD</div>'
    + '<div style="opacity:.6;margin-bottom:10px">F pour fermer · G : vol libre (Espace/C : monter/descendre)<br>Clic gauche : ajouter · Clic droit : effacer<br>Échap libère la souris pour les réglages</div>';
  await bootYield();
  document.body.appendChild(fp);
  await bootYield();
  const addSlider = (label, min, max, step, value, on) => {
    const w = document.createElement('div');
    w.style.cssText = 'margin:8px 0 2px';
    const lab = document.createElement('div');
    lab.style.cssText = 'display:flex;justify-content:space-between;letter-spacing:.05em';
    const nameEl = document.createElement('span');
    nameEl.textContent = label;
    const valEl = document.createElement('span');
    valEl.style.opacity = '.7';
    valEl.textContent = (+value).toFixed(2);
    const inp = document.createElement('input');
    inp.type = 'range';
    inp.min = min; inp.max = max; inp.step = step; inp.value = value;
    inp.style.cssText = 'width:100%;accent-color:#6fb8c5';
    inp.addEventListener('input', () => { valEl.textContent = (+inp.value).toFixed(2); on(+inp.value); });
    lab.append(nameEl, valEl);
    w.append(lab, inp);
    fp.append(w);
  };
  await bootYield();
  const addButton = (label, on) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'margin:10px 8px 0 0;background:#f5f0e916;border:1px solid #ffffff44;color:#e4e8de;padding:7px 11px;border-radius:5px;cursor:pointer;font:11px "DM Sans",sans-serif';
    b.addEventListener('click', on);
    fp.append(b);
  };
  await bootYield();
  addSlider('Rayon', 1.5, 50, 0.5, fogBrush.radius, (v) => { fogBrush.radius = v; });
  await bootYield();
  addSlider('Force', 0.1, 15, 0.1, fogBrush.strength, (v) => { fogBrush.strength = v; });
  await bootYield();
  addSlider('Distance du pinceau', 2, 120, 1, fogBrush.dist, (v) => { fogBrush.dist = v; });
  await bootYield();
  addSlider('Gravité (fumée)', 0, 3, 0.05, FOG_SIM.gravity, (v) => { FOG_SIM.gravity = v; });
  await bootYield();
  addSlider('Étalement (fumée)', 0, 3, 0.05, FOG_SIM.spread, (v) => { FOG_SIM.spread = v; });
  await bootYield();
  addSlider('Dissipation', 0, 1, 0.01, FOG_SIM.decay, (v) => { FOG_SIM.decay = v; });
  await bootYield();
  addButton('Tout vider', () => fillFogVol(0));
  await bootYield();
  addButton('Brouillard partout', () => fillFogVol(128));
  await bootYield();
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyF' || e.repeat || e.target instanceof HTMLInputElement) return;
    if (smokeSrcUI.open || builder.ui.open) return; // un seul outil au clic à la fois
    fogBrush.open = !fogBrush.open;
    fp.style.display = fogBrush.open ? 'block' : 'none';
    fogBrushGizmo.visible = fogBrush.open;
    if (fogBrush.open) { devMenuSuppress = performance.now(); document.exitPointerLock?.(); }
  });
  await bootYield();
  window.addEventListener('mousedown', (e) => { if (fogBrush.open && e.target === renderer.domElement) fogBrush.btn = e.button; });
  await bootYield();
  window.addEventListener('mouseup', () => {
    if (fogBrush.btn !== -1 && fogBrush.dirty) { saveFogVol(); fogBrush.dirty = false; }
    fogBrush.btn = -1;
  });
  await bootYield();
  window.addEventListener('contextmenu', (e) => { if (fogBrush.open || smokeSrcUI.open || builder.ui.open || level === 'smoke' || level === 'beton') e.preventDefault(); });
}

// The only daylight enters through the ceiling holes: a faint sky remainder,
// one hard sun blocked by the real ceiling/wall geometry, a whisper of bounce.
await bootYield();
const hemiFill = new THREE.HemisphereLight('#dfe8f2', '#4e4a44', 0.14);
// (CHARGEMENT : n'est plus ajoutée à la scène — sa lumière est versée dans
// skyHemi, une seule lumière d'hémisphère pour tous les matériaux.)
await bootYield();
const sun = new THREE.DirectionalLight(SUN_COLOR, 3.6);
// Son ombre est refaite au rythme choisi dans la boucle (Q.shadowEvery), pas
// à chaque rendu de carte d'ombre (voir « Ombres : le travail réparti »).
sun.shadow.autoUpdate = false;
sun.target.position.set(0, 2, 9);
sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 45);
await bootYield();
scene.add(sun.target);
sun.castShadow = true;
sun.shadow.mapSize.set(Q.shadowMap, Q.shadowMap);
sun.shadow.camera.left = -30;
sun.shadow.camera.right = 30;
sun.shadow.camera.top = 33;
sun.shadow.camera.bottom = -33;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 100;
sun.shadow.bias = -0.00035;
sun.shadow.normalBias = 0.045;
sun.shadow.camera.updateProjectionMatrix();
await bootYield();
scene.add(sun);
// Live reference: three updates this matrix whenever the shadow renders.
if (fogPass) fogPass.uniforms.uShadowMatrix.value = sun.shadow.matrix;
await bootYield();
const bounce = new THREE.DirectionalLight('#e1eaf4', 0.09);
bounce.position.set(5, 8, 9);
// (idem : le rebond, très faible, est versé dans skyHemi.)
// Soft daylight spilling in through the glass bay: a cool-warm fill from the
// valley side, no shadows (the bay is open to the whole sky).
await bootYield();
const bayFill = new THREE.DirectionalLight('#efe6da', 0.42);
bayFill.position.set(0, 14, 40);
bayFill.target.position.set(0, 1, 6);
await bootYield();
scene.add(bayFill, bayFill.target);

function hash2(ix, iy, period) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function valueNoise(u, v, freq) {
  const x = u * freq;
  const y = v * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, freq);
  const b = hash2(ix + 1, iy, freq);
  const c2 = hash2(ix, iy + 1, freq);
  const d2 = hash2(ix + 1, iy + 1, freq);
  return a + (b - a) * fx + (c2 - a) * fy + (a - b - c2 + d2) * fx * fy;
}
function fbmField(seed, size) {
  const field = new Float32Array(size * size);
  const octaves = size > 256 ? 5 : 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const u = px / size + seed;
      const v = py / size + seed * 1.7;
      let n = 0, amp = 1, freq = 6, tot = 0;
      for (let o = 0; o < octaves; o++) {
        n += amp * valueNoise(u, v, freq);
        tot += amp;
        amp *= 0.55;
        freq *= 2;
      }
      field[py * size + px] = n / tot;
    }
  }
  return field;
}
await bootYield();
let surfaceSeed = 0;
function surface(base = '#bdbab1', variation = 16, bump = 1, NOISE_SIZE = 256) {
  const field = fbmField(surfaceSeed += 3, NOISE_SIZE);
  const c = document.createElement('canvas');
  c.width = c.height = NOISE_SIZE;
  const x = c.getContext('2d');
  x.fillStyle = base;
  x.fillRect(0, 0, NOISE_SIZE, NOISE_SIZE);
  const d = x.getImageData(0, 0, NOISE_SIZE, NOISE_SIZE);
  for (let i = 0, p = 0; i < d.data.length; i += 4, p++) {
    const n = (field[p] - 0.5) * 2 * variation;
    // Cavity bake: recessed grain reads darker, so relief shows even without AO.
    const cavity = 0.82 + 0.18 * Math.min(1, field[p] * 1.6);
    d.data[i] = (d.data[i] + n) * cavity;
    d.data[i + 1] = (d.data[i + 1] + n) * cavity;
    d.data[i + 2] = (d.data[i + 2] + n) * cavity;
  }
  x.putImageData(d, 0, 0);
  for (let i = 0; i < 18; i++) {
    x.strokeStyle = 'rgba(70,68,64,.03)';
    x.lineWidth = Math.random() * 1.4;
    x.beginPath();
    x.moveTo(Math.random() * NOISE_SIZE, Math.random() * NOISE_SIZE);
    x.lineTo(Math.random() * NOISE_SIZE, Math.random() * NOISE_SIZE);
    x.stroke();
  }
  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = renderer.capabilities.getMaxAnisotropy();

  const nc = document.createElement('canvas');
  nc.width = nc.height = NOISE_SIZE;
  const nx = nc.getContext('2d');
  const nd = nx.createImageData(NOISE_SIZE, NOISE_SIZE);
  const S = NOISE_SIZE;
  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const l = field[py * S + ((px - 1 + S) % S)];
      const r = field[py * S + ((px + 1) % S)];
      const u2 = field[((py - 1 + S) % S) * S + px];
      const d3 = field[((py + 1) % S) * S + px];
      let dx = (l - r) * bump * 2.4;
      let dy = (u2 - d3) * bump * 2.4;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const o = (py * S + px) * 4;
      nd.data[o] = (dx * inv * 0.5 + 0.5) * 255;
      nd.data[o + 1] = (dy * inv * 0.5 + 0.5) * 255;
      nd.data[o + 2] = (inv * 0.5 + 0.5) * 255;
      nd.data[o + 3] = 255;
    }
  }
  nx.putImageData(nd, 0, 0);
  const normalMap = new THREE.CanvasTexture(nc);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.anisotropy = renderer.capabilities.getMaxAnisotropy();

  // Roughness map from the same height field: crevices stay matte, high grain
  // catches the light with a slight sheen.
  const rc = document.createElement('canvas');
  rc.width = rc.height = NOISE_SIZE;
  const rx = rc.getContext('2d');
  const rd2 = rx.createImageData(NOISE_SIZE, NOISE_SIZE);
  for (let p = 0; p < field.length; p++) {
    const v = (1 - field[p] * 0.45) * 255;
    const o = p * 4;
    rd2.data[o] = v;
    rd2.data[o + 1] = v;
    rd2.data[o + 2] = v;
    rd2.data[o + 3] = 255;
  }
  rx.putImageData(rd2, 0, 0);
  const roughnessMap = new THREE.CanvasTexture(rc);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return { map, normalMap, roughnessMap };
}
function noiseTexture(base, variation) {
  return surface(base, variation).map;
}

await bootYield();
const concreteSurf = surface('#b5b3ac', 26, 1.4);
await bootYield();
const concrete = new THREE.MeshStandardMaterial({
  map: concreteSurf.map,
  normalMap: concreteSurf.normalMap,
  normalScale: new THREE.Vector2(0.85, 0.85),
  roughnessMap: concreteSurf.roughnessMap,
  roughness: 1,
});
await bootYield();
const wood = new THREE.MeshStandardMaterial({ color: '#655044', roughness: 0.86 });
await bootYield();
const linen = new THREE.MeshStandardMaterial({ color: '#bcb4a5', roughness: 1, side: THREE.DoubleSide });
await bootYield();
const moss = new THREE.MeshStandardMaterial({ color: '#51643b', roughness: 1 });
await bootYield();
const black = new THREE.MeshStandardMaterial({ color: '#292b29', roughness: 0.9 });

// Polished marble floor: veined, glossy, reflective (SSR picks it up).
// Sol et murs du hall : béton réglé dans le domaine BÉTON (src/beton.js) —
// sol lisse à pores, murs en grandes plaques avec trous de banche.
initBetonQuality(QUALITY); // LÉGER / MOYEN / COMPLET (réglable dans le domaine)
const BETON = loadBeton();
await bootYield();
const hallFloorMat = new THREE.MeshPhysicalMaterial({
  normalScale: new THREE.Vector2(0.5, 0.5),
  roughness: 0.6,
  metalness: 0,
  // En 'low', pas de vernis (clearcoat) : une passe d'éclairage en moins sur tout le sol.
  clearcoat: QUALITY === 'low' ? 0 : 0.15,
  clearcoatRoughness: 0.22,
  envMapIntensity: 0.9,
});
// 1024 px over a 1.25 m repeat (world UVs x2): the grain holds up close-to.
await bootYield();
const hallConcrete = new THREE.MeshStandardMaterial({ normalScale: new THREE.Vector2(0.7, 0.7), roughness: 1 });
applyFloor(hallFloorMat, BETON.floor, renderer);
applyWall([hallConcrete], BETON.wall, renderer);
installFloor(hallFloorMat); // une seule coulée : marbrures, pores, ciré usé
const bedTex = noiseTexture('#4b4c47', 26);
bedTex.repeat.set(14, 14);
await bootYield();
const bedMat = new THREE.MeshStandardMaterial({ map: bedTex, color: '#6e675b', roughness: 1, side: THREE.DoubleSide });
await bootYield();
// ---- Ruisseau intérieur ----
await bootYield();
const CANAL_BED_Y = -0.6; // ~50 cm of water
const CANAL_WATER_Y = -0.09;
await bootYield();
const DOOR_HALF_GUESS = 2.4; // centre bay half-width (the door is built later)
// Light caustics dancing on anything under the water (bed, pebbles, walls'
// feet): thin bright filaments from layered, warped sines — cheap, no maps.
const causticUniforms = { uCausticTime: { value: 0 } };
function addCaustics(mat, strength = 0.45) {
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey.bind(mat) : () => '';
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(mat, sh, r);
    sh.uniforms.uCausticTime = causticUniforms.uCausticTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCauWP;')
      .replace('#include <project_vertex>', ['vec4 cauWP = vec4( transformed, 1.0 );', '#ifdef USE_INSTANCING', 'cauWP = instanceMatrix * cauWP;', '#endif', 'vCauWP = ( modelMatrix * cauWP ).xyz;', '#include <project_vertex>'].join('\n'));
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', ['#include <common>', 'varying vec3 vCauWP;', 'uniform float uCausticTime;',
        'float ingaCaustic( vec2 p, float t ) {',
        '  vec2 q = p * 4.6;',
        '  float c = sin( q.x * 1.7 + sin( q.y * 1.3 + t * 0.9 ) * 1.3 + t * 0.6 );',
        '  c += sin( q.y * 1.9 + sin( q.x * 1.1 - t * 0.7 ) * 1.5 - t * 0.5 );',
        '  c += 0.6 * sin( ( q.x + q.y ) * 2.3 + t * 0.8 );',
        // (plus doux qu'avant : des voiles de lumière, pas des fils blancs ;
        // un lent battement à grande échelle casse le réseau trop régulier)
        '  float patchy = 0.45 + 0.55 * smoothstep( -0.6, 0.9, sin( p.x * 0.55 + t * 0.12 ) * sin( p.y * 0.7 - t * 0.09 ) );',
        '  return pow( 1.0 - clamp( abs( c ) * 0.5, 0.0, 1.0 ), 7.0 ) * patchy;',
        '}'].join('\n'))
      .replace('#include <emissivemap_fragment>', ['#include <emissivemap_fragment>',
        `{ float under = smoothstep( ${(CANAL_WATER_Y - 0.03).toFixed(2)}, ${(CANAL_WATER_Y - 0.12).toFixed(2)}, vCauWP.y );`,
        `  totalEmissiveRadiance += vec3( 1.0, 0.95, 0.84 ) * ingaCaustic( vCauWP.xz, uCausticTime ) * under * ${strength.toFixed(2)}; }`].join('\n'));
  };
  mat.customProgramCacheKey = () => prevKey() + '|caustic';
}
addCaustics(bedMat, 0.12);
// Le lit des ruisseaux : de vrais galets de rivière (texture CC0 Poly Haven,
// « ganges_river_pebbles »), un peu assombris sous l'eau. Deux variantes
// d'échelle : les bandes du canal (UV 0,08/m) et les boîtes (UV 0,4/m).
const riverBedMat = (() => {
  const TLr = new THREE.TextureLoader(), base = import.meta.env.BASE_URL + 'assets/galerie/surface/ganges_river_pebbles_';
  const mk = (uvPerM) => {
    const rep = 1 / (uvPerM * 1.1); // une dalle de texture ≈ 1,1 m
    const d = TLr.load(base + 'Diffuse.jpg'), n = TLr.load(base + 'nor_gl.jpg');
    for (const t of [d, n]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.anisotropy = 4; }
    d.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.MeshStandardMaterial({ map: d, normalMap: n, normalScale: new THREE.Vector2(1.1, 1.1), color: '#8f8b84', roughness: 0.62 });
    addCaustics(m, 0.045);
    return m;
  };
  return { strip: mk(0.08), box: mk(0.4) }; // (0,4 = TEX_DENSITY, déclaré plus loin)
})();
// Light bounced off the canal surface, wavering on the foot of the walls.
await bootYield();
{
  const prev = hallConcrete.onBeforeCompile;
  await bootYield();
  hallConcrete.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(hallConcrete, sh, r);
    sh.uniforms.uShimmerTime = causticUniforms.uCausticTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vShWP;')
      .replace('#include <project_vertex>', 'vShWP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\n#include <project_vertex>');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vShWP;\nuniform float uShimmerTime;')
      // Weathering: concrete darkens and greys toward the floor and water.
      .replace('#include <map_fragment>', [
        '#include <map_fragment>',
        'diffuseColor.rgb *= mix( 0.78, 1.0, smoothstep( -0.3, 0.8, vShWP.y ) );',
        // Concrete colonised by moss where it meets the water: irregular
        // damp green that climbs a little up the foot of the hall walls.
        '{',
        `  bool wetWall = ( ( abs( vShWP.x ) > ${(HALL.x - 0.15).toFixed(2)} && abs( vShWP.x ) < ${(HALL.x + 0.3).toFixed(2)} ) || ( vShWP.z < ${(HALL.doorZ + 0.2).toFixed(2)} && vShWP.z > ${(HALL.doorZ - 0.3).toFixed(2)} ) ) && !( vShWP.z > ${(HALL.doorZ + HALL.channel + 0.3 - 0.05).toFixed(2)} && vShWP.z < ${(HALL.doorZ + HALL.channel + 0.3 + 3.0 + 0.05).toFixed(2)} && abs( vShWP.x ) > ${(HALL.x - 0.3).toFixed(2)} && vShWP.y > -0.02 ); // (pas dans la bouche des couloirs : pas d'eau dessous)`,
        '  if ( wetWall && vShWP.y < 1.4 ) {',
        '    float along = abs( vShWP.x ) > 13.0 ? vShWP.z : vShWP.x;',
        '    float n = 0.5 + 0.25 * sin( along * 1.7 + sin( along * 0.43 ) * 2.0 ) + 0.25 * sin( along * 4.9 + vShWP.y * 3.0 );',
        '    float reach = -0.05 + 0.9 * n * n;',
        '    float moss = 1.0 - smoothstep( reach - 0.25, reach, vShWP.y );',
        '    float speck = step( 0.55, fract( sin( dot( floor( vec2( along, vShWP.y ) * 26.0 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) );',
        '    moss *= 0.65 + 0.35 * speck;',
        '    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.25, 0.32, 0.15 ), clamp( moss, 0.0, 1.0 ) * 0.75 );',
        '  }',
        '}',
      ].join('\n'))
      .replace('#include <emissivemap_fragment>', [
        '#include <emissivemap_fragment>',
        '{',
        `  bool sideW = abs( vShWP.x ) > ${(HALL.x - 0.15).toFixed(2)} && abs( vShWP.x ) < ${(HALL.x + 0.3).toFixed(2)} && vShWP.z > ${HALL.doorZ.toFixed(2)} && vShWP.z < ${HALL.north.toFixed(2)} && !( vShWP.z > ${(HALL.doorZ + HALL.channel + 0.3 - 0.05).toFixed(2)} && vShWP.z < ${(HALL.doorZ + HALL.channel + 0.3 + 3.0 + 0.05).toFixed(2)} && vShWP.y > -0.02 );`,
        `  bool southW = vShWP.z < ${(HALL.doorZ + 0.2).toFixed(2)} && vShWP.z > ${(HALL.doorZ - 0.3).toFixed(2)} && abs( vShWP.x ) < ${HALL.x.toFixed(2)};`,
        '  if ( ( sideW || southW ) && vShWP.y > -0.1 && vShWP.y < 1.1 ) {',
        '    vec2 q = vec2( sideW ? vShWP.z : vShWP.x, vShWP.y * 2.2 ) * 3.0;',
        '    float t = uShimmerTime;',
        '    float c = sin( q.x * 1.3 + sin( q.y * 1.7 + t * 1.1 ) * 1.6 + t * 0.8 ) + sin( q.x * 0.9 - q.y * 0.6 - t * 0.9 );',
        '    float sh = pow( 1.0 - clamp( abs( c ) * 0.5, 0.0, 1.0 ), 9.0 );',
        '    float fade = pow( 1.0 - clamp( ( vShWP.y + 0.1 ) / 1.2, 0.0, 1.0 ), 2.0 );',
        '    totalEmissiveRadiance += vec3( 0.95, 0.93, 0.86 ) * sh * fade * 0.05;',
        '  }',
        '}',
      ].join('\n'));
  };
  await bootYield();
  hallConcrete.customProgramCacheKey = () => 'inga-hall-concrete-shimmer';
}
installPanels(hallConcrete, 'wall');
await bootYield();

function softWaterEnv() {
  const envScene = new THREE.Scene();
  envScene.add(new THREE.HemisphereLight('#f6f3ea', '#8a8478', 1.15));
  envScene.add(new THREE.Mesh(
    new THREE.SphereGeometry(6, 24, 16),
    new THREE.MeshBasicMaterial({ color: '#d4cfc4', side: THREE.BackSide })
  ));
  envScene.add(new THREE.Mesh(
    new THREE.SphereGeometry(5.2, 20, 12, 0, Math.PI * 2, 0, 0.52),
    new THREE.MeshBasicMaterial({ color: '#f8f5ee', side: THREE.BackSide })
  ));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(envScene, 0.14);
  pmrem.dispose();
  return target.texture;
}

function waterNormalTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d');
  const img = x.createImageData(S, S);
  const h = (px, py) => {
    const u = (px / S) * Math.PI * 2;
    const v = (py / S) * Math.PI * 2;
    return Math.sin(u * 3 + v) * 0.5 + Math.sin(v * 4 - u * 2) * 0.35 + Math.sin(u * 7 + v * 5) * 0.2;
  };
  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const dx = (h(px - 1, py) - h(px + 1, py)) * 1.5;
      const dy = (h(px, py - 1) - h(px, py + 1)) * 1.5;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const o = (py * S + px) * 4;
      img.data[o] = (dx * inv * 0.5 + 0.5) * 255;
      img.data[o + 1] = (dy * inv * 0.5 + 0.5) * 255;
      img.data[o + 2] = (inv * 0.5 + 0.5) * 255;
      img.data[o + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 14);
  return t;
}
await bootYield();
const waterNormal = waterNormalTexture();
await bootYield();
const waterMat = new THREE.MeshPhysicalMaterial({
  color: '#7e918b',
  metalness: 0.02,
  roughness: 0.1,
  transparent: true,
  opacity: 0.62,
  clearcoat: 0.85,
  clearcoatRoughness: 0.2,
  envMap: softWaterEnv(),
  envMapIntensity: 0.95,
  normalMap: waterNormal,
  normalScale: new THREE.Vector2(0.14, 0.14),
  side: THREE.DoubleSide,
  depthWrite: false,
});

// World-space UVs: every box tiles its textures at the same density (tiles/metre),
// so nothing stretches regardless of the box dimensions.
await bootYield();
const TEX_DENSITY = 0.4;
function worldUVs(geo, w, h, d) {
  const uv = geo.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, uv.getX(i) * dims[f][0] * TEX_DENSITY, uv.getY(i) * dims[f][1] * TEX_DENSITY);
    }
  }
  return geo;
}
function box(w, h, d, x, y, z, mat = concrete, shadow = true) {
  const m = new THREE.Mesh(worldUVs(new THREE.BoxGeometry(w, h, d), w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = true;
  scene.add(m);
  return m;
}
// ---- Objets scannés (Poly Haven, CC0), choisis pour la galerie ----------
// public/assets/galerie/objets/<id>/<id>_1k.gltf. Chargés à la demande
// (GLTFLoader importé seulement ici) ; l'écran de chargement les attend.
const PROP_LOADS = [];
const propCache = new Map();
let gltfLoaderP = null;
function propModel(id) {
  if (!propCache.has(id)) {
    gltfLoaderP ??= import('three/examples/jsm/loaders/GLTFLoader.js').then((m) => new m.GLTFLoader());
    propCache.set(id, gltfLoaderP
      .then((l) => l.loadAsync(`${import.meta.env.BASE_URL}assets/galerie/objets/${id}/${id}_1k.gltf`))
      .then((g) => { const meshes = []; g.scene.traverse((o) => { if (o.isMesh) meshes.push(o); }); return meshes; }));
  }
  return propCache.get(id);
}
// Pose le i-ème objet du fichier : centré en x/z, sa base à la hauteur y
// (sink : enfoncé d'autant, en mètres avant échelle — une roche qui sort de
// la mousse), tourné de rot, mis à l'échelle.
// La mousse sur les roches : sur les faces tournées vers le ciel, une mousse
// verte en taches, mate (calcul dans le shader : aucune géométrie en plus).
function addMossCap(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vMcN; varying vec3 vMcP;')
      .replace('#include <project_vertex>', 'vMcN = normalize( mat3( modelMatrix ) * objectNormal ); vMcP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\n#include <project_vertex>');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vMcN; varying vec3 vMcP;')
      .replace('#include <roughnessmap_fragment>', [
        '#include <roughnessmap_fragment>',
        '{ float up = smoothstep( 0.3, 0.85, normalize( vMcN ).y );',
        '  float nn = 0.5 + 0.5 * sin( vMcP.x * 3.1 + sin( vMcP.z * 2.3 ) * 1.7 ) * sin( vMcP.z * 2.7 + vMcP.y * 1.3 );',
        '  float sp = fract( sin( dot( floor( vMcP.xz * 22.0 + vMcP.y * 9.0 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );',
        '  float m = up * smoothstep( 0.22, 0.55, nn ) * ( 0.75 + 0.25 * sp );',
        '  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.19, 0.29, 0.08 ) * ( 0.8 + 0.4 * sp ), m * 0.85 );',
        '  roughnessFactor = mix( roughnessFactor, 1.0, m ); }',
      ].join('\n'));
  };
  mat.customProgramCacheKey = () => 'inga-moss-cap';
  return mat;
}
const _mossCapMats = new Map();
function placeProp(id, i, x, y, z, { rot = 0, scale = 1, sink = 0, hi = false, mossCap = false } = {}) {
  const p = propModel(id).then((meshes) => {
    const src = meshes[i % meshes.length];
    const g = src.geometry.clone(); g.computeBoundingBox();
    const b = g.boundingBox;
    g.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
    // (mousse sur le dessus, et textures 2k pour les grands objets vus de près, sauf en LÉGER)
    const key = id + (mossCap ? '|moss' : '') + (hi && !LITE ? '|2k' : '');
    let mat = src.material;
    if (mossCap || (hi && !LITE)) {
      if (!_mossCapMats.has(key)) {
        const mm = src.material.clone();
        if (hi && !LITE) {
          const base = `${import.meta.env.BASE_URL}assets/galerie/objets/${id}/textures/${id}_`, tl = new THREE.TextureLoader();
          const hiTex = (suffix, srgb, slot) => tl.load(base + suffix + '_2k.jpg', (t) => { t.flipY = false; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; mm[slot] = t; mm.needsUpdate = true; }, undefined, () => {});
          hiTex('diff', true, 'map'); hiTex('nor_gl', false, 'normalMap');
        }
        if (mossCap) addMossCap(mm);
        _mossCapMats.set(key, mm);
      }
      mat = _mossCapMats.get(key);
    }
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y - sink * scale, z); m.rotation.y = rot; m.scale.setScalar(scale);
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
    return m;
  }).catch(() => null);
  PROP_LOADS.push(p);
  return p;
}

// Hall: ~27 m wide, ~23 m deep, ceiling at 7.4 m.
// The narrow canal is a recess at the foot of the walls, following the whole
// perimeter. It never crosses the floor.
await bootYield();
const HALL = {
  x: 13.5,
  doorZ: -4.85,
  north: 18.4,
  channel: 0.88,
  wallT: 0.46,
  wallTop: 7.4,
  wallBottom: -0.8,
};
await bootYield();
const CHANNEL = {
  x0: -HALL.x,
  x1: HALL.x,
  z0: HALL.doorZ,
  z1: HALL.north,
  ix0: -HALL.x + HALL.channel,
  ix1: HALL.x - HALL.channel,
  iz0: HALL.doorZ + HALL.channel,
  iz1: HALL.north - HALL.channel,
};
// Two side corridors: narrow, very tall, leaving from the south-west and
// south-east corners of the hall straight west and east (rooms later).
await bootYield();
// Salle papier (au bout du couloir ouest) : intérieur X0..X1 (x), Z0..Z1 (z).
const PAPER_DOOR_H = 3.4;
const CORR_STREAMS = [];
const CORR = (() => {
  // Dans l'esprit de l'entrée : plus large (3 m), plafond bas percé de fentes
  // de lumière, un fin ruisseau le long du côté nord (STREAM m de large).
  const w = 3.0, zc = HALL.doorZ + HALL.channel + 0.3 + w / 2;
  return { w, zc, z0: zc - w / 2, z1: zc + w / 2, len: 14, height: 4.6, stream: 0.5 };
})();
// Les deux salles au bout des couloirs : sx = −1 (ouest, salle papier) ou
// +1 (est, seconde salle) ; W (profondeur depuis le couloir) × D, hauteur H.
function roomAt(sx, W, D, H) {
  const inner = HALL.x + HALL.wallT + CORR.len + 0.3;
  const X0 = sx < 0 ? -inner - W : inner, X1 = sx < 0 ? -inner : inner + W;
  const Z0 = CORR.zc - D / 2, Z1 = CORR.zc + D / 2;
  return { sx, X0, X1, Z0, Z1, H, T: 0.3, cx: (X0 + X1) / 2, cz: (Z0 + Z1) / 2, stands: [], mossH: null };
}
const PAPER = roomAt(-1, 22, 20, 6.8);
const ROOM_E = roomAt(1, 18, 16, 7.6);
const ROOMS = [PAPER, ROOM_E];
const roomOf = (x, z, m = 0) => ROOMS.find((r) => x > r.X0 - m && x < r.X1 + m && z > r.Z0 - m && z < r.Z1 + m) || null;
// Le canal transversal (au milieu du hall) est retiré : le sol est d'un seul
// tenant d'un mur à l'autre. CROSS reste défini, plat, au bord nord du sol
// (là où le canal du nord passe déjà), pour que tout ce qui s'y référait
// se replie sans rien construire au milieu.
const NO_CROSS = true;
const CROSS = { zc: HALL.north - HALL.channel, z0: HALL.north - HALL.channel, z1: HALL.north - HALL.channel };
await bootYield();
// ---- Le seuil (entry) ----
// A long, calm threshold before the hall: deposit (bench, linen, shoes),
// a walk along a thin stream under light slots, then stepping slabs over
// the canal through a curtain of vines.
await bootYield();
const ENTRY = { x0: -2.7, x1: 2.7, z0: -17.6, z1: HALL.doorZ - HALL.wallT, ceil: 4.2, chX0: 1.8, chX1: 2.55 };
// Bridge decks: walking out of the water you can't pass through them.
await bootYield();
const BRIDGE_DECKS = [];
// Coussins de mousse posés sur le béton (bords des canaux, pied de la baie) :
// [x0, x1, z0, z1] — on y marche en entendant la mousse.
const MOSS_PADS = [];
// The small brutalist bridge over it on the central path.
await bootYield();
const MIDBRIDGE = { half: 1.3, z0: CROSS.z0 - 0.32, z1: CROSS.z1 + 0.32, top: 0.07 };
await bootYield();
const inCross = (x, z) => z > CROSS.z0 && z < CROSS.z1 && Math.abs(x) <= CHANNEL.ix1;
// Covered terrace beyond the glass bay: depth, and how far its brutalist
// roof oversails it. (Used by the bay dust before the terrace is built.)
await bootYield();
const TERRACE = { depth: 9, roofOver: 0.7, roofT: 0.35, edgeBeam: 0.55 };
await bootYield();
const TERRACE_ROOF_EDGE_Z = HALL.north + HALL.wallT + TERRACE.depth + TERRACE.roofOver;
// Moss/rock islands either side of the central path. A marble walkway runs
// all around each island (between it and the canal, and at both ends), so
// visitors can circulate around the moss.
await bootYield();
const ISLAND_WALK = 1.8;
await bootYield();
// Le matériau de la mousse du sol (salon), partagé avec la mousse du pilier.
let hallMossMat = null;
const ISLAND = {
  x1: CHANNEL.ix1 - ISLAND_WALK,
  z0: CHANNEL.iz0 + 2.2,
  z1: CHANNEL.iz1 - 2.2,
};


waterMat.onBeforeCompile = (shader) => {
  shader.uniforms.uTime = { value: 0 };
  shader.vertexShader = `uniform float uTime;\n${shader.vertexShader.replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
     transformed.y += sin(position.x * 0.55 + uTime * 0.45) * 0.008
                    + sin(position.z * 0.37 + uTime * 0.32) * 0.006;`
  )}`;
  waterMat.userData.shader = shader;
};
waterMat.customProgramCacheKey = () => 'inga-still-water';

await bootYield();
// ---- Le seuil : architecture ----
await bootYield();
{
  const { x0, x1, z0, z1, ceil, chX0 } = ENTRY;
  await bootYield();
  const L = z1 - z0, zm = (z0 + z1) / 2;
  await bootYield();
  const wT = 0.3;
  // Floor (stops at the stream on the right).
  await bootYield();
  box(chX0 - x0, 0.25, L, (x0 + chX0) / 2, -0.165, zm, hallFloorMat); // même béton que le hall
  // Left wall, end wall.
  await bootYield();
  box(wT, ceil + 0.8, L + wT, x0 - wT / 2, (ceil - 0.8) / 2, zm - wT / 2, hallConcrete);
  await bootYield();
  box(x1 - x0 + wT * 2, ceil + 0.8, wT, 0, (ceil - 0.8) / 2, z0 - wT / 2, hallConcrete);
  // Right wall above the stream, with three niches (vase + dry branch).
  await bootYield();
  const niches = [-14.2, -11.0, -7.9];
  await bootYield();
  const nW = 0.95, nB = 0.95, nT = 1.95, nD = 0.24;
  await bootYield();
  let zc = z0;
  await bootYield();
  for (const nz of niches) {
    box(wT, ceil + 0.8, nz - nW / 2 - zc, x1 + wT / 2, (ceil - 0.8) / 2, (zc + nz - nW / 2) / 2, hallConcrete);
    box(wT, nB + 0.8, nW, x1 + wT / 2, (nB - 0.8) / 2, nz, hallConcrete);
    box(wT, ceil - nT, nW, x1 + wT / 2, (ceil + nT) / 2, nz, hallConcrete);
    box(0.08, nT - nB, nW, x1 + nD + 0.04, (nB + nT) / 2, nz, hallConcrete);
    zc = nz + nW / 2;
  }
  await bootYield();
  box(wT, ceil + 0.8, z1 - zc, x1 + wT / 2, (ceil - 0.8) / 2, (zc + z1) / 2, hallConcrete);
  // Dans les niches : trois vases de grès mat (scans Poly Haven, CC0), sans
  // rien dedans — le béton, la céramique et la lumière suffisent.
  await bootYield();
  niches.forEach((nz, i) => placeProp(['ceramic_vase_02', 'ceramic_vase_04', 'ceramic_vase_03'][i], 0, x1 + 0.1, nB, nz, { rot: 0.4 + i * 1.3, scale: 1.1 }));
  // Ceiling with fine transverse light slots (bands of dawn light).
  await bootYield();
  const slab = 0.28;
  await bootYield();
  let zs = z0;
  await bootYield();
  for (let k = 0; k < 9; k++) {
    const sz0 = z0 + 1.4 + k * 1.28, sz1 = sz0 + 0.2;
    if (sz1 > z1 - 0.8) break;
    box(x1 - x0, slab, sz0 - zs, 0, ceil + slab / 2, (zs + sz0) / 2, hallConcrete);
    // slot ends (the slot doesn't reach the walls)
    box(0.5, slab, 0.2, x0 + 0.25, ceil + slab / 2, (sz0 + sz1) / 2, hallConcrete);
    box(0.5, slab, 0.2, x1 - 0.25, ceil + slab / 2, (sz0 + sz1) / 2, hallConcrete);
    zs = sz1;
  }
  await bootYield();
  box(x1 - x0, slab, z1 - zs, 0, ceil + slab / 2, (zs + z1) / 2, hallConcrete);
  // ---- Le dépôt : on se met à l'aise avant d'entrer ----
  // Banc de pierre ; au-dessus, une étagère de chêne avec des serviettes
  // d'éponge pliées ; au bout du banc, des serviettes roulées sur un plateau ;
  // devant, un caillebotis de chêne et des chaussons fourrés (daim, col et
  // semelle intérieure en peau lainée), prêts à enfiler.
  await bootYield();
  const stoneMat = new THREE.MeshStandardMaterial({ map: noiseTexture('#d9d4c7', 12), color: '#ecebe2', roughness: 0.85 });
  await bootYield();
  box(0.55, 0.42, 3.6, x0 + 0.42, 0.21, -12.4, stoneMat);
  await bootYield();
  {
    const TL = new THREE.TextureLoader(), TX = `${import.meta.env.BASE_URL}assets/galerie/textiles/`;
    const tex = (n, srgb, rx, ry = rx) => {
      const t = TL.load(TX + n + '.jpg');
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 4;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const oakMat = new THREE.MeshStandardMaterial({ map: tex('oak_veneer_01_Diffuse', true, 1), normalMap: tex('oak_veneer_01_nor_gl', false, 1), roughness: 0.6, color: '#efe4d4' });
    const terryD = tex('terry_cloth_Diffuse', true, 1.4), terryN = tex('terry_cloth_nor_gl', false, 1.4);
    const towelMats = new Map();
    const towelMat = (c) => towelMats.get(c) || towelMats.set(c, new THREE.MeshStandardMaterial({ color: c, map: terryD, normalMap: terryN, normalScale: new THREE.Vector2(1.3, 1.3), roughness: 1 })).get(c);
    // L'étagère flottante (fixations cachées) au-dessus du banc.
    box(0.3, 0.045, 2.5, x0 + 0.15, 1.5, -12.4, oakMat);
    await bootYield();
    // Piles de serviettes pliées : bords arrondis, pli visible sur l'avant.
    const STACKS = [[-13.25, ['#f4e9d6', '#e2c9a5', '#f4e9d6']], [-12.4, ['#d2b28a', '#e9d8bc']], [-11.55, ['#b7b48c', '#f4e9d6', '#c6c29e']]];
    const towelGeo = new RoundedBoxGeometry(0.26, 0.05, 0.36, 3, 0.022);
    { // le pli : l'avant gonfle un peu, le dessus se creuse au milieu
      const p = towelGeo.attributes.position;
      for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); p.setY(i, y * (1 + 0.25 * Math.max(0, x / 0.13)) - 0.004 * (1 - (z / 0.18) ** 2) * (y > 0 ? 1 : 0)); }
      towelGeo.computeVertexNormals();
    }
    for (const [sz, cols] of STACKS) {
      let y = 1.5 + 0.0225;
      cols.forEach((c, k) => {
        const m = new THREE.Mesh(towelGeo, towelMat(c));
        const sc = 1 - k * 0.03;
        m.scale.set(sc, 1, sc);
        m.position.set(x0 + 0.165 + (Math.random() - 0.5) * 0.012, y + 0.025, sz + (Math.random() - 0.5) * 0.02);
        m.rotation.y = (Math.random() - 0.5) * 0.06;
        m.castShadow = true; m.receiveShadow = true;
        scene.add(m);
        y += 0.05;
      });
    }
    await bootYield();
    // Serviettes roulées (spirale sur la tranche) sur un plateau de chêne.
    box(0.4, 0.022, 0.52, x0 + 0.42, 0.431, -11.05, oakMat);
    const spiral = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
      g.strokeStyle = 'rgba(70,60,50,0.55)'; g.lineWidth = 2.2; g.beginPath();
      for (let a = 0; a < Math.PI * 2 * 4.2; a += 0.05) { const r = 6 + a * 2.15; g.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r); }
      g.stroke();
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
    })();
    const rollGeo = new THREE.CylinderGeometry(0.052, 0.052, 0.3, 28, 1).rotateZ(Math.PI / 2);
    const ROLLS = [[-1, 0, '#f4e9d6'], [0, 0, '#d2b28a'], [1, 0, '#f4e9d6'], [-0.5, 1, '#b7b48c'], [0.5, 1, '#f4e9d6']];
    for (const [k, row, c] of ROLLS) {
      const capM = new THREE.MeshStandardMaterial({ color: c, map: spiral, roughness: 1 });
      const m = new THREE.Mesh(rollGeo, [towelMat(c), capM, capM]);
      m.position.set(x0 + 0.42, 0.442 + 0.052 + row * 0.09, -11.05 + k * 0.106);
      m.rotation.x = Math.random() * 6;
      m.castShadow = true; m.receiveShadow = true;
      scene.add(m);
    }
    await bootYield();
    // Un bol de bois brut (scan Poly Haven, CC0) sur le banc : le vide-poche.
    placeProp('wooden_bowl_01', 0, x0 + 0.4, 0.42, -13.55, { rot: 0.7, scale: 0.7 });
    // Le caillebotis : lattes de chêne sur deux traverses.
    const RX = x0 + 1.06, RZ = -12.45, RL = 1.95;
    for (const dz of [-RL / 2 + 0.12, RL / 2 - 0.12]) box(0.3, 0.022, 0.05, RX, 0.011, RZ + dz, oakMat);
    for (let k = 0; k < 5; k++) box(0.052, 0.02, RL, RX - 0.15 + 0.026 + k * 0.0615, 0.032, RZ, oakMat);
    await bootYield();
    // Les chaussons.
    const suedeD = tex('scuba_suede_Diffuse', true, 2.5, 1.2), suedeN = tex('scuba_suede_nor_gl', false, 2.5, 1.2);
    const teddyD = tex('curly_teddy_natural_Diffuse', true, 3), teddyN = tex('curly_teddy_natural_nor_gl', false, 3);
    const teddyDT = teddyD.clone(), teddyNT = teddyN.clone(); teddyDT.repeat.set(9, 0.8); teddyNT.repeat.set(9, 0.8);
    const teddy = new THREE.MeshStandardMaterial({ color: '#f3e9da', map: teddyD, normalMap: teddyN, roughness: 1 });
    const teddyIn = new THREE.MeshStandardMaterial({ color: '#efe2cd', map: teddyD, normalMap: teddyN, roughness: 1, side: THREE.BackSide });
    const teddyTube = new THREE.MeshStandardMaterial({ color: '#f5ecdf', map: teddyDT, normalMap: teddyNT, normalScale: new THREE.Vector2(1.4, 1.4), roughness: 1 });
    const soleMat = new THREE.MeshStandardMaterial({ color: '#e3d6bf', roughness: 0.85 });
    const suedeMats = new Map();
    const suede = (c) => suedeMats.get(c) || suedeMats.set(c, new THREE.MeshPhysicalMaterial({ color: c, map: suedeD, normalMap: suedeN, normalScale: new THREE.Vector2(0.5, 0.5), roughness: 0.95, sheen: 0.7, sheenRoughness: 0.75, sheenColor: new THREE.Color(c).lerp(new THREE.Color('#ffffff'), 0.45) })).get(c);
    const SL = 0.275, SW = 0.112, SOLE = 0.034;
    const halfW = (x) => { const t = THREE.MathUtils.clamp((x / (SL / 2) + 1) / 2, 0, 1); return SW / 2 * (0.76 + 0.24 * Math.sin(Math.min(1, t * 1.3) * Math.PI * 0.6)); };
    const outline = (th, side, s = 1) => { const x = Math.cos(th) * SL / 2; return new THREE.Vector3(x * s, 0, (Math.sin(th) * halfW(x) + side * 0.01 * Math.max(0, Math.cos(th)) ** 3) * s); };
    const slipperParts = (side) => {
      // Semelle : le contour extrudé, bords arrondis.
      const shape = new THREE.Shape();
      for (let i = 0; i <= 64; i++) { const p = outline(i / 64 * Math.PI * 2, side); i ? shape.lineTo(p.x, -p.z) : shape.moveTo(p.x, -p.z); }
      const sole = new THREE.ExtrudeGeometry(shape, { depth: SOLE - 0.012, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 3, curveSegments: 4 }).rotateX(-Math.PI / 2).translate(0, 0.006, 0);
      const bed = new THREE.ShapeGeometry(shape, 4).rotateX(-Math.PI / 2).translate(0, SOLE + 0.002, 0);
      { const u = bed.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) * 4, u.getY(i) * 4); }
      bed.scale(0.94, 1, 0.9);
      // Dessus : de la semelle au bord de l'ouverture (talon) ou à la ligne du
      // cou-de-pied (avant, dôme bombé). Bézier quadratique par méridien.
      const N = 72, M = 16, pos = [], uv = [], idx = [], ring = [];
      const B = new THREE.Vector3(), C = new THREE.Vector3(), T = new THREE.Vector3(), P = new THREE.Vector3();
      for (let i = 0; i <= N; i++) {
        const th = i / N * Math.PI * 2;
        B.copy(outline(th, side)); B.y = SOLE;
        const hw = halfW(0), sx = Math.sin(th);
        let rim = 0.078 + 0.016 * THREE.MathUtils.smoothstep(-B.x, 0.04, 0.13);
        if (Math.cos(th) > 0) T.set(0.012, rim + 0.04 * (1 - sx * sx), hw * 0.88 * sx);
        else T.set(B.x * 0.95 + 0.004, rim, B.z * 0.9);
        const cf = 0.5 + 0.5 * THREE.MathUtils.smoothstep(B.x, -0.03, 0.05);
        // (avant : le bout se gonfle, rond et douillet)
        C.set(B.x * (1 + 0.07 * cf), SOLE + (T.y - SOLE) * (cf * 1.12 + 0.1), B.z * (1 + 0.1 * cf));
        if (i < N) ring.push(T.clone());
        for (let j = 0; j <= M; j++) {
          const v = j / M, a = (1 - v) * (1 - v), b = 2 * v * (1 - v), c = v * v;
          P.set(a * B.x + b * C.x + c * T.x, a * B.y + b * C.y + c * T.y, a * B.z + b * C.z + c * T.z);
          pos.push(P.x, P.y, P.z); uv.push(i / N, v);
        }
      }
      for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
        const a = i * (M + 1) + j, b = a + M + 1;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
      const upper = new THREE.BufferGeometry();
      upper.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      upper.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      upper.setIndex(idx); upper.computeVertexNormals();
      { // couture UV au bout : on moyenne les normales (pas de pli visible)
        const n = upper.attributes.normal;
        for (let j = 0; j <= M; j++) { const a = j, b = N * (M + 1) + j; const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(x, y, z) || 1; n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l); }
      }
      // Le col en peau lainée, ébouriffé, le long de l'ouverture.
      const curve = new THREE.CatmullRomCurve3(ring.map((p) => p.clone().setY(p.y + 0.003)), true, 'centripetal');
      const collar = new THREE.TubeGeometry(curve, 120, 0.016, 12, true);
      { const p = collar.attributes.position, n = collar.attributes.normal;
        for (let i = 0; i < p.count; i++) { const k = 0.005 * (Math.sin(p.getX(i) * 310) * Math.sin(p.getZ(i) * 270 + p.getY(i) * 190) * 0.5 + 0.5); p.setXYZ(i, p.getX(i) + n.getX(i) * k, p.getY(i) + n.getY(i) * k, p.getZ(i) + n.getZ(i) * k); }
        collar.computeVertexNormals(); }
      return { sole, bed, upper, collar };
    };
    const PARTS = { [-1]: slipperParts(-1), [1]: slipperParts(1) };
    // Trois paires, posées comme par un hôte (pas alignées au cordeau).
    const PAIRS = [['#9a5e2e', -13.1, 0.0, 0.0], ['#cf9f68', -12.45, 0.05, 0.12], ['#e6cfa8', -11.8, -0.03, -0.08]];
    for (const [col, pz, dx, dyaw] of PAIRS) {
      const yaw = dyaw + (Math.random() - 0.5) * 0.06;
      for (const side of [-1, 1]) {
        const P = PARTS[side], g = new THREE.Group();
        g.add(new THREE.Mesh(P.sole, soleMat), new THREE.Mesh(P.bed, teddy), new THREE.Mesh(P.upper, suede(col)), new THREE.Mesh(P.upper, teddyIn), new THREE.Mesh(P.collar, teddyTube));
        g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
        g.position.set(RX + 0.005 + dx + (side > 0 ? 0.012 : 0), 0.042, pz + side * 0.068);
        g.rotation.y = yaw + side * 0.05;
        scene.add(g);
      }
    }
  }
  // A warm glow at the foot of the walls (fake light: emissive line + soft
  // additive wash up the wall — no real lights, light on the GPU).
  await bootYield();
  const gc = document.createElement('canvas'); await bootYield(); gc.width = 8; await bootYield(); gc.height = 128;
  await bootYield();
  { const x = gc.getContext('2d'); const gr = x.createLinearGradient(0, 128, 0, 0); gr.addColorStop(0, 'rgba(255,214,160,0.9)'); gr.addColorStop(0.35, 'rgba(255,214,160,0.25)'); gr.addColorStop(1, 'rgba(255,214,160,0)'); x.fillStyle = gr; x.fillRect(0, 0, 8, 128); }
  await bootYield();
  const glowTex = new THREE.CanvasTexture(gc); await bootYield(); glowTex.colorSpace = THREE.SRGBColorSpace;
  await bootYield();
  const glowMat = new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  await bootYield();
  const lineMat = new THREE.MeshBasicMaterial({ color: '#ffe2bd' });
  await bootYield();
  const wash = (x, faceSign) => {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(L - 0.6, 1.3), glowMat);
    w.rotation.y = faceSign * Math.PI / 2;
    w.position.set(x, 0.65, zm);
    w.renderOrder = 2;
    scene.add(w);
  };
  await bootYield();
  wash(x0 + 0.02, 1);
  await bootYield();
  box(0.03, 0.02, L - 0.6, x0 + 0.03, 0.01, zm, lineMat, false);
}
await bootYield();
const wallH = HALL.wallTop - HALL.wallBottom;
await bootYield();
const wallY = (HALL.wallTop + HALL.wallBottom) / 2;
await bootYield();
const sideZ0 = HALL.doorZ - HALL.wallT;
await bootYield();
const sideZ1 = HALL.north + HALL.wallT;
await bootYield();
const sideLen = sideZ1 - sideZ0;
await bootYield();
const sideCenter = (sideZ0 + sideZ1) / 2;
await bootYield();
const outerX = HALL.x + HALL.wallT / 2;
// Side walls, opened near the south corners for the two corridors.
await bootYield();
for (const sx of [-1, 1]) {
  const za = sideZ0, zb = CORR.z0, zc2 = CORR.z1, zd = sideZ1;
  box(HALL.wallT, wallH, zb - za, sx * outerX, wallY, (za + zb) / 2, hallConcrete);
  box(HALL.wallT, wallH, zd - zc2, sx * outerX, wallY, (zc2 + zd) / 2, hallConcrete);
  // Sous l'ouverture du couloir, le mur reste plein jusqu'au sol : c'est la
  // paroi du canal (sans elle, on voyait le vide à travers l'eau, comme par
  // une plaque de verre).
  // UN SEUL RUISSEAU : sous la bouche du couloir, le mur s'ouvre sur la bande
  // du ruisseau (l'eau du couloir rejoint le canal) ; ailleurs il reste plein.
  const zs = zc2 - CORR.stream - 0.02;
  box(HALL.wallT, -0.03 - HALL.wallBottom, zs - zb, sx * outerX, (HALL.wallBottom - 0.03) / 2, (zb + zs) / 2, hallConcrete);
  box(HALL.wallT, -0.47 - HALL.wallBottom, zc2 - zs, sx * outerX, (HALL.wallBottom - 0.47) / 2, (zs + zc2) / 2, hallConcrete);
}
await bootYield();
// ---- Couloirs : étroits, très hauts, une fente de lumière zénithale ----
const corrGlow = {};
await bootYield();
for (const sx of [-1, 1]) {
  const xa = outerX + HALL.wallT / 2, xb = xa + CORR.len; // |x| from the hall's outer face to the end
  const xm = sx * (xa + xb) / 2, L = xb - xa, wt = 0.3, Hc = CORR.height;
  const ST = CORR.stream, walkW = CORR.w - ST - 0.12;
  box(L, 0.25, walkW, xm, -0.125, CORR.z0 + walkW / 2, hallFloorMat);
  box(L, 0.25, walkW, xm, -0.375, CORR.z0 + walkW / 2, hallConcrete, false); // sous le passage
  // Le seuil de la salle (le sol ne s'arrête plus 30 cm avant la porte).
  box(wt, 0.25, walkW, sx * (xb + wt / 2), -0.125, CORR.z0 + walkW / 2, hallFloorMat);
  // Le ruisseau, côté nord : la même eau que le canal (même niveau, même lit de
  // galets, ~35 cm d'eau). Il traverse le mur de la galerie pour rejoindre le
  // canal, et passe le seuil pour aller jusqu'au bassin de la salle.
  box(L + wt, 0.45, 0.12, xm + sx * wt / 2, -0.225, CORR.z0 + walkW + 0.06, hallConcrete); // margelle, jusqu'au lit
  const sxa = HALL.x - 0.05, sxb = xb + wt, sL = sxb - sxa, sxm = sx * (sxa + sxb) / 2;
  box(sL, 0.05, ST, sxm, -0.47, CORR.z1 - ST / 2, riverBedMat.box, false);
  CORR_STREAMS.push([sL, ST, sxm, CORR.z1 - ST / 2]); // l'eau, posée plus loin (matériau de l'eau)
  box(L + wt, Hc + 1.4, wt, xm + sx * wt / 2, (Hc - 1.4) / 2, CORR.z0 - wt / 2, hallConcrete);
  box(L + wt, Hc + 1.4, wt, xm + sx * wt / 2, (Hc - 1.4) / 2, CORR.z1 + wt / 2, hallConcrete);
  // Le couloir ouest débouche sur la salle papier : son mur de fond n'existe
  // plus qu'au-dessus de la porte de la salle.
  // (les deux couloirs débouchent sur une salle)
  box(wt, Hc - PAPER_DOOR_H + 0.3, CORR.w + wt * 2, sx * (xb + wt / 2), (PAPER_DOOR_H + Hc + 0.3) / 2, CORR.zc, hallConcrete);
  // Above the hall's wall top, the corridor's mouth is closed by a lintel.
  // Le couloir est plus bas que les murs du hall : au-dessus de sa bouche, le
  // mur du hall se referme (linteau jusqu'en haut).
  box(HALL.wallT, HALL.wallTop - Hc, CORR.w, sx * outerX, (Hc + HALL.wallTop) / 2, CORR.zc, hallConcrete);
  // Roof with one long thin skylight slit down the middle.
  // Toit percé de fentes transversales (comme l'entrée) : une bande de
  // lumière tous les 1,75 m.
  const rT = 0.3, slotW = 0.16, pitch = 1.75;
  for (let x0 = xa; x0 < xb - 0.01; x0 += pitch) {
    const seg = Math.min(pitch - slotW, xb - x0);
    box(seg + (x0 + pitch >= xb ? wt : 0), rT, CORR.w + wt * 2, sx * (x0 + seg / 2), Hc + rT / 2, CORR.zc, hallConcrete);
  }
  // Underside, bedded on the island's rock (sous le lit du ruisseau).
  box(L + wt, 1.3, CORR.w + wt * 2, xm + sx * wt / 2, -1.15, CORR.zc, hallConcrete, false);
  // Comme l'entrée : une lueur chaude au pied du mur sud (ligne émissive et
  // voile additif qui monte sur le béton), sans vraie lumière.
  {
    if (!corrGlow.mat) {
      const gc = document.createElement('canvas'); gc.width = 8; gc.height = 128;
      const x = gc.getContext('2d'), gr = x.createLinearGradient(0, 128, 0, 0);
      gr.addColorStop(0, 'rgba(255,214,160,0.9)'); gr.addColorStop(0.35, 'rgba(255,214,160,0.25)'); gr.addColorStop(1, 'rgba(255,214,160,0)');
      x.fillStyle = gr; x.fillRect(0, 0, 8, 128);
      const t = new THREE.CanvasTexture(gc); t.colorSpace = THREE.SRGBColorSpace;
      corrGlow.mat = new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      corrGlow.line = new THREE.MeshBasicMaterial({ color: '#ffe2bd' });
    }
    const w = new THREE.Mesh(new THREE.PlaneGeometry(L - 0.4, 1.3), corrGlow.mat);
    w.position.set(xm, 0.65, CORR.z0 + 0.02); w.renderOrder = 2; scene.add(w);
    const ln = new THREE.Mesh(new THREE.BoxGeometry(L - 0.4, 0.02, 0.03), corrGlow.line);
    ln.position.set(xm, 0.012, CORR.z0 + 0.04); scene.add(ln);
  }
  // Comme les niches de l'entrée : deux tablettes de béton qui sortent du
  // mur sud, un vase de grès sur chacune, un trait de lumière chaude dessous.
  for (const [f, vase] of [[0.3, sx < 0 ? 'ceramic_vase_04' : 'ceramic_vase_02'], [0.72, 'ceramic_vase_03']]) {
    const lx = sx * (xa + L * f), lz = CORR.z0 + 0.14;
    box(1.1, 0.07, 0.28, lx, 1.05, lz, hallConcrete);
    const under = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.012, 0.02), corrGlow.line);
    under.position.set(lx, 1.01, lz + 0.11); scene.add(under);
    placeProp(vase, 0, lx + 0.18, 1.085, lz, { rot: f * 7, scale: 1.05 });
  }
}

// North wall replaced by a floor-to-ceiling glass bay (see "Baie vitrée"):
// only the concrete sill below floor level remains.
box(HALL.x * 2 + HALL.wallT, -0.02 - HALL.wallBottom, HALL.wallT, 0, (HALL.wallBottom - 0.02) / 2, HALL.north + HALL.wallT / 2, hallConcrete);

await bootYield();
const opening = ENTRY.x1;
await bootYield();
const southCenterZ = HALL.doorZ - HALL.wallT / 2;
await bootYield();
const jambW = outerX - opening;
box(jambW, wallH, HALL.wallT, -(outerX + opening) / 2, wallY, southCenterZ, hallConcrete);
box(jambW, wallH, HALL.wallT, (outerX + opening) / 2, wallY, southCenterZ, hallConcrete);
await bootYield();
const soffitH = HALL.wallTop - 3.6;
box(opening * 2, soffitH, HALL.wallT, 0, 3.6 + soffitH / 2, southCenterZ, hallConcrete);

// Formwork tie holes follow construction rules: aligned rows at pour heights,
// a regular bay along each wall, identical on every panel.
await bootYield();
{
  const tieGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.05, 10);
  await bootYield();
  tieGeo.rotateZ(Math.PI / 2);
  await bootYield();
  const tieMat = new THREE.MeshStandardMaterial({ color: '#39362f', roughness: 0.95 });
  await bootYield();
  const tieRows = [0.86, 2.28, 3.7, 5.12, 6.54];
  await bootYield();
  const tieBay = 1.76;
  await bootYield();
  const tiePos = [];
  await bootYield();
  for (const y of tieRows) {
    for (let z = HALL.doorZ + 0.9; z < HALL.north - 0.45; z += tieBay) {
      if (z > CORR.z0 - 0.1 && z < CORR.z1 + 0.1 && y < HALL.wallTop) continue; // l'ouverture du couloir : pas de mur
      tiePos.push([-HALL.x + 0.004, y, z, 0], [HALL.x - 0.004, y, z, 0]);
    }
  }
  await bootYield();
  const tieMesh = new THREE.InstancedMesh(tieGeo, tieMat, tiePos.length);
  await bootYield();
  const td2 = new THREE.Object3D();
  await bootYield();
  let ti = 0;
  await bootYield();
  for (const [x, y, z, rot] of tiePos) {
    td2.position.set(x, y, z);
    td2.rotation.set(0, rot ? Math.PI / 2 : 0, 0);
    td2.updateMatrix();
    tieMesh.setMatrixAt(ti++, td2.matrix);
  }
  await bootYield();
  tieMesh.castShadow = false;
  await bootYield();
  tieMesh.receiveShadow = true;
  await bootYield();
  scene.add(tieMesh);
}

await bootYield();
const floorW = CHANNEL.ix1 - CHANNEL.ix0;
await bootYield();
const floorD = CHANNEL.iz1 - CHANNEL.iz0;
await bootYield();
const floorCenterZ = (CHANNEL.iz0 + CHANNEL.iz1) / 2;

// Marble tiles float over a river-stone gravel bed: dark substrate, tile grid
// with open joints, and instanced round stones filling the joints.
await bootYield();
const gravelBedMat = new THREE.MeshStandardMaterial({ map: noiseTexture('#4a4843', 14), roughness: 1 });
box(floorW, 0.1, CROSS.z0 - CHANNEL.iz0, 0, -0.17, (CHANNEL.iz0 + CROSS.z0) / 2, gravelBedMat, false);
if (!NO_CROSS) box(floorW, 0.1, CHANNEL.iz1 - CROSS.z1, 0, -0.17, (CROSS.z1 + CHANNEL.iz1) / 2, gravelBedMat, false);

// Sol de béton coulé d'un seul tenant : aucune dalle, aucun joint (une seule
// pièce de part et d'autre du canal transversal).
await bootYield();
const TILE = 1000;
await bootYield();
const TILE_GAP = 0;
await bootYield();
const nTx = Math.max(1, Math.round(floorW / TILE));
await bootYield();
const nTz = Math.max(1, Math.round(floorD / TILE));
await bootYield();
const tileW = floorW / nTx;
await bootYield();
const tileD = floorD / nTz;
await bootYield();
const tileGeos = [];
await bootYield();
for (let i = 0; i < nTx; i++) {
  for (let j = 0; j < nTz; j++) {
    const x0 = CHANNEL.ix0 + i * tileW + (i === 0 ? 0 : TILE_GAP / 2);
    const x1 = CHANNEL.ix0 + (i + 1) * tileW - (i === nTx - 1 ? 0 : TILE_GAP / 2);
    const tz0 = CHANNEL.iz0 + j * tileD + (j === 0 ? 0 : TILE_GAP / 2);
    const tz1 = CHANNEL.iz0 + (j + 1) * tileD - (j === nTz - 1 ? 0 : TILE_GAP / 2);
    // Tiles stop at the cross canal (a tile crossing it is cut in two).
    const pieces = [];
    if (tz1 <= CROSS.z0 || tz0 >= CROSS.z1) pieces.push([tz0, tz1]);
    else { if (tz0 < CROSS.z0) pieces.push([tz0, CROSS.z0]); if (tz1 > CROSS.z1) pieces.push([CROSS.z1, tz1]); }
    for (const [z0, z1] of pieces) {
    const g = worldUVs(new THREE.BoxGeometry(x1 - x0, 0.08, z1 - z0), x1 - x0, 0.08, z1 - z0);
    // Each tile is cut from a different part of the slab: shift UVs, keep grain direction.
    const uv = g.attributes.uv;
    const ou = Math.random() * 7;
    const ov = Math.random() * 7;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) + ou, uv.getY(k) + ov);
    g.translate((x0 + x1) / 2, -0.08, (z0 + z1) / 2);
    tileGeos.push(g);
    }
  }
}
await bootYield();
const tileMesh = new THREE.Mesh(mergeGeometries(tileGeos), hallFloorMat);
tileMesh.receiveShadow = true;
await bootYield();
scene.add(tileMesh);
ssrSelects.push(tileMesh);

// River stones: instanced squashed ellipsoids, dry + wet (clearcoat) variants.
await bootYield();
// Un galet de rivière : sphère lissée, bosselée en basse fréquence (formes
// usées par l'eau), normales lisses — plus de facettes « pierre précieuse ».
const stoneGeo = (() => {
  const g = mergeVertices(new THREE.IcosahedronGeometry(1, LITE ? 1 : 2));
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const k = 1 + 0.1 * Math.sin(v.x * 2.3 + 1.1) * Math.sin(v.y * 1.9 + 0.4) + 0.07 * Math.sin(v.z * 3.1 + v.x * 1.4) - 0.12 * Math.max(0, -v.y) ** 2;
    p.setXYZ(i, v.x * k, v.y * k, v.z * k);
  }
  g.computeVertexNormals();
  return g;
})();
await bootYield();
const stoneDryMat = new THREE.MeshStandardMaterial({ roughness: 0.8 });
await bootYield();
const stoneWetMat = new THREE.MeshPhysicalMaterial({
  roughness: 0.55,
  clearcoat: 0,
  envMapIntensity: 0.5,
});
await bootYield();
const stonePalette = [
  [0.63, 0.61, 0.58], [0.55, 0.52, 0.48], [0.69, 0.67, 0.61],
  [0.47, 0.46, 0.45], [0.61, 0.55, 0.47], [0.52, 0.55, 0.52], [0.72, 0.7, 0.66],
];
await bootYield();
const dryXf = [];
await bootYield();
const dryCol = [];
await bootYield();
const wetXf = [];
await bootYield();
const wetCol = [];
await bootYield();
const stoneP = new THREE.Vector3();
await bootYield();
const stoneQ = new THREE.Quaternion();
await bootYield();
const stoneE = new THREE.Euler();
await bootYield();
const stoneS = new THREE.Vector3();
function dropStone(x, groundY, z, rMin, rMax, wet) {
  const r = rMin + Math.random() * (rMax - rMin);
  stoneS.set(r * (0.85 + Math.random() * 0.5), r * 0.55, r * (0.95 + Math.random() * 0.6));
  stoneP.set(x, groundY + stoneS.y * (0.45 + Math.random() * 0.25), z);
  stoneE.set((Math.random() - 0.5) * 0.45, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.45);
  stoneQ.setFromEuler(stoneE);
  const m = new THREE.Matrix4().compose(stoneP, stoneQ, stoneS);
  const c = stonePalette[(Math.random() * stonePalette.length) | 0];
  if (wet) {
    wetXf.push(m);
    wetCol.push(c[0] * 0.52, c[1] * 0.52, c[2] * 0.56);
  } else {
    dryXf.push(m);
    dryCol.push(c[0], c[1], c[2]);
  }
}
// Gravel in the tile joints; stones near the canal stay wet from the splash.
await bootYield();
const wetChance = (x, z) => {
  const dEdge = Math.min(x - CHANNEL.ix0, CHANNEL.ix1 - x, z - CHANNEL.iz0, CHANNEL.iz1 - z);
  return 0.1 + 0.65 * Math.exp(-dEdge / 2.2);
};
await bootYield();
const GAP_STEP = LITE ? 0.13 : 0.06;
if (TILE_GAP > 0.02) for (let i = 1; i < nTx; i++) {
  const gx = CHANNEL.ix0 + i * tileW;
  for (let z = CHANNEL.iz0 + 0.06; z < CHANNEL.iz1 - 0.06; z += GAP_STEP * (0.7 + Math.random() * 0.6)) {
    const x = gx + (Math.random() - 0.5) * TILE_GAP * 0.6;
    if (z > CROSS.z0 - 0.05 && z < CROSS.z1 + 0.05) continue;
    dropStone(x, -0.12, z, 0.016, 0.034, Math.random() < wetChance(x, z));
  }
}
if (TILE_GAP > 0.02) for (let j = 1; j < nTz; j++) {
  const gz = CHANNEL.iz0 + j * tileD;
  if (gz > CROSS.z0 - 0.05 && gz < CROSS.z1 + 0.05) continue;
  for (let x = CHANNEL.ix0 + 0.06; x < CHANNEL.ix1 - 0.06; x += GAP_STEP * (0.7 + Math.random() * 0.6)) {
    const z = gz + (Math.random() - 0.5) * TILE_GAP * 0.6;
    dropStone(x, -0.12, z, 0.016, 0.034, Math.random() < wetChance(x, z));
  }
}
await bootYield();
const mossCapXf = [];
// Canal bed: scattered pebbles (some, not too many), varied shapes and
// sizes, colours from the gallery palette with slight variation.
await bootYield();
const BED_STEP = LITE ? 0.26 : 0.115;
await bootYield();
const bedStrips = [
  [CHANNEL.ix0, CHANNEL.ix1, CROSS.z0, CROSS.z1],
  [CHANNEL.x0, CHANNEL.ix0, CHANNEL.z0, CHANNEL.z1],
  [CHANNEL.ix1, CHANNEL.x1, CHANNEL.z0, CHANNEL.z1],
  [CHANNEL.ix0, CHANNEL.ix1, CHANNEL.z0, CHANNEL.iz0],
  [CHANNEL.ix0, CHANNEL.ix1, CHANNEL.iz1, CHANNEL.z1],
];
await bootYield();
{
  // Teintes de vrais galets de rivière (gris, ocres, ardoise), rien de blanc pur.
  const PEBBLE_TONES = ['#8f8a80', '#a39d92', '#6f6a62', '#7d725f', '#5b5650', '#9b8f7c', '#b3aca0', '#4a4743', '#867a68'];
  await bootYield();
  const area = bedStrips.reduce((a, [x0, x1, z0, z1]) => a + (x1 - x0) * (z1 - z0), 0);
  await bootYield();
  const count = LITE ? 520 : 1500;
  await bootYield();
  const c = new THREE.Color();
  await bootYield();
  for (let k = 0; k < count; k++) {
    let pick = Math.random() * area, st = bedStrips[0];
    for (const b of bedStrips) { const w = (b[1] - b[0]) * (b[3] - b[2]); if (pick <= w) { st = b; break; } pick -= w; }
    // Les galets s'amassent au pied des parois (le courant les y pousse) :
    // tirage biaisé vers les bords du lit, par petites grappes.
    const ed = (a, b) => { const u = Math.random(), e = Math.pow(u, 2.2) * 0.5; return Math.random() < 0.5 ? a + 0.06 + e * (b - a - 0.12) : b - 0.06 - e * (b - a - 0.12); };
    const wide = st[1] - st[0] > st[3] - st[2];
    const x = wide ? st[0] + 0.08 + Math.random() * (st[1] - st[0] - 0.16) : ed(st[0], st[1]);
    const z = wide ? ed(st[2], st[3]) : st[2] + 0.08 + Math.random() * (st[3] - st[2] - 0.16);
    const big = Math.random() < 0.1;
    const r = big ? 0.07 + Math.random() * 0.07 : 0.018 + Math.pow(Math.random(), 1.6) * 0.045;
    stoneS.set(r * (0.7 + Math.random() * 0.9), r * (0.35 + Math.random() * 0.3), r * (0.7 + Math.random() * 0.9));
    stoneP.set(x, CANAL_BED_Y + stoneS.y * 0.55, z);
    stoneE.set((Math.random() - 0.5) * 0.3, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.3);
    stoneQ.setFromEuler(stoneE);
    wetXf.push(new THREE.Matrix4().compose(stoneP, stoneQ, stoneS));
    c.set(PEBBLE_TONES[(Math.random() * PEBBLE_TONES.length) | 0]).offsetHSL(0, 0, (Math.random() - 0.5) * 0.08);
    // Under water: a touch darker and cooler.
    wetCol.push(c.r * 0.62, c.g * 0.63, c.b * 0.64);
    // Some big pebbles carry a cap of aquatic moss.
    if (big && Math.random() < 0.45) {
      const capS = stoneS.clone().multiply(new THREE.Vector3(0.82, 0.55, 0.82));
      const capP = stoneP.clone(); capP.y += stoneS.y * 0.42;
      mossCapXf.push(new THREE.Matrix4().compose(capP, stoneQ.clone(), capS));
    }
  }
}
function buildStones(xf, col, mat) {
  const im = new THREE.InstancedMesh(stoneGeo, mat, xf.length);
  const tmp = new THREE.Color();
  for (let i = 0; i < xf.length; i++) {
    im.setMatrixAt(i, xf[i]);
    im.setColorAt(i, tmp.setRGB(col[i * 3], col[i * 3 + 1], col[i * 3 + 2]));
  }
  im.castShadow = false;
  im.receiveShadow = true;
  scene.add(im);
  cullByZone(im, 4, 0.8);
}
buildStones(dryXf, dryCol, stoneDryMat);
addCaustics(stoneWetMat, 0.035);
buildStones(wetXf, wetCol, stoneWetMat);
if (mossCapXf.length) {
  const capMesh = new THREE.InstancedMesh(stoneGeo, new THREE.MeshStandardMaterial({ color: '#4f6a2c', roughness: 1 }), mossCapXf.length);
  mossCapXf.forEach((m, i) => capMesh.setMatrixAt(i, m));
  scene.add(capMesh);
  cullByZone(capMesh, 4, 0.8);
}

// Rock fields flanking the central path, Death-Stranding style (Decima terrain
// rules): domain-warped ridged fBm gives wind-polished basalt forms, subtle
// terracing suggests layered volcanic flows, and moss grows only where the
// surface is flat or concave — steep faces stay bare rock, with noise breaking
// the border so it never reads as painted on.
await bootYield();
const PATH_HALF = 3.85;
await bootYield();
const rockHash = (ix, iz) => {
  const s = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
function rockValueNoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = rockHash(ix, iz), b = rockHash(ix + 1, iz);
  const c = rockHash(ix, iz + 1), d = rockHash(ix + 1, iz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}
function rockFbm(x, z) {
  let v = 0, amp = 0.5, f = 1;
  for (let o = 0; o < 4; o++) {
    v += amp * rockValueNoise(x * f, z * f);
    amp *= 0.5;
    f *= 2.03;
  }
  return v;
}
// Moss cushions (reference: soft, fully green hummocks lining a concrete
// wall). The island outline wobbles so the edge along the path meanders
// organically; the edge profile is a quarter-sine so each cushion rises with
// a rounded, bulging lip instead of a linear ramp.
await bootYield();
// ---- Salon de mousse ----
// One long, flat moss floor on the west side of the gallery (replacing the
// west hummocks): slight undulations only. It runs the length of the hall,
// crosses the north canal on a thin slab, passes under the glass bay and
// carries on across the terrace around the big column.
await bootYield();
// x1 : la mousse gagne la galerie — sa lisière avance en langues
// irrégulières jusqu'à ~1 m de l'axe (voir loungeEdgeX).
const LOUNGE = { x0: -(13.5 - 0.88 - 1.8), x1: -0.7, z0: (-4.85 + 0.88) + 2.2, z1: 18.4 + 0.46 + 9 - 1.95 };
// La lisière est du tapis de mousse : de grandes langues qui avancent vers
// le centre (jusqu'à x ≈ −1), et des baies où le béton reprend (x ≈ −3,6).
function loungeEdgeX(z) {
  const a = rockFbm(z * 0.31 + 47, 1.3), b = rockFbm(z * 0.9 + 5, 2.7);
  const t = Math.min(1, Math.max(0, (a - 0.3) / 0.36));
  return -3.9 + 3.0 * t * t * (3 - 2 * t) + 0.25 * (b - 0.5);
}
function loungeFade(x, z) {
  const dW = x - (LOUNGE.x0 + 0.5 * Math.max(0, rockFbm(z * 0.27 + 61, 5.1) - 0.3));
  const dE = loungeEdgeX(z) - x;
  const dS = z - (LOUNGE.z0 + 0.8 * Math.max(0, rockFbm(x * 0.35 + 22, 9) - 0.3));
  const dN = LOUNGE.z1 - 0.6 * Math.max(0, rockFbm(x * 0.35 + 6, 7) - 0.3) - z;
  // (le canal du milieu n'existe plus : la mousse est d'un seul tenant)
  const dX = NO_CROSS ? 99 : Math.abs(z - ((-4.85 + 18.4) / 2)) - (0.44 + 0.05 + 0.35 * Math.max(0, rockFbm(x * 0.4 + 12, 3) - 0.4));
  // The north canal along the bay stays open water: the moss stops at its
  // lip and starts again on the terrace, beyond the glass.
  const dC = Math.max((18.4 - 0.88 - 0.05) - z, z - (18.4 + 0.46 + 0.08));
  const dX2 = Math.min(dX, dC);
  const d = Math.min(dW, dE, dS, dN, dX2);
  if (d <= 0) return 0;
  // Softer, rounder lip where the moss meets the middle stream.
  return Math.sin(Math.min(1, d / (d === dX2 ? 0.22 : 0.45)) * Math.PI / 2);
}
function loungeHeight(x, z) {
  if (x < LOUNGE.x0 - 0.1 || x > LOUNGE.x1 + 0.1 || z < LOUNGE.z0 - 0.1 || z > LOUNGE.z1 + 0.1) return 0;
  const f = loungeFade(x, z);
  if (f <= 0) return 0;
  const t = rockFbm(x * 0.45 + 3, z * 0.45);
  // Houle douce, coussins d'une trentaine de centimètres, grain fin.
  // Plus de relief : de vrais coussins (jusqu'à ~25 cm), des creux, un grain
  // serré de petites touffes.
  const t2 = rockFbm(x * 0.9 + 17, z * 0.9 - 4);
  return (0.04 + 0.13 * t * t * (3 - 2 * t) + 0.06 * t2 * t2 + 0.045 * (rockFbm(x * 1.8, z * 1.8 + 9) - 0.5) + 0.03 * (rockFbm(x * 3.4 + 5, z * 3.4 + 2) - 0.5) + 0.012 * (rockFbm(x * 9.0, z * 9.0) - 0.5)) * f;
}
// Les anciens îlots de roche moussue (de part et d'autre de l'allée) et leur
// érosion ont été retirés : seul le tapis de mousse du salon reste. Hauteur
// nulle partout (plus de grille de 78 000 points calculée au démarrage).
const rockHeight = () => 0;
await bootYield();
const ROCK_BASE_Y = -0.03;

// Dense clumpy moss texture: soft patches, thousands of tiny blobs, bright
// sporophyte tips and dark pores — the structure the vertex blend was missing.
function mossTexture(size = 512) {
  const cnv = document.createElement('canvas');
  cnv.width = cnv.height = size;
  const x = cnv.getContext('2d');
  x.fillStyle = '#2a401d';
  x.fillRect(0, 0, size, size);
  const tones = ['#1e3414', '#2f4a1e', '#3b5a22', '#273f16'];
  for (let i = 0; i < 260; i++) {
    const r = 14 + Math.random() * 40;
    const px = Math.random() * size;
    const py = Math.random() * size;
    const g = x.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, tones[i % 4] + 'cc');
    g.addColorStop(1, tones[i % 4] + '00');
    x.fillStyle = g;
    x.fillRect(px - r, py - r, r * 2, r * 2);
  }
  for (let i = 0; i < 9000; i++) {
    x.fillStyle = `rgba(${(40 + Math.random() * 55) | 0},${(70 + Math.random() * 70) | 0},${(22 + Math.random() * 40) | 0},${0.25 + Math.random() * 0.5})`;
    x.beginPath();
    x.arc(Math.random() * size, Math.random() * size, 0.7 + Math.random() * 2.2, 0, Math.PI * 2);
    x.fill();
  }
  for (let i = 0; i < 2600; i++) {
    x.fillStyle = `rgba(${(120 + Math.random() * 60) | 0},${(150 + Math.random() * 60) | 0},${(60 + Math.random() * 40) | 0},${0.2 + Math.random() * 0.35})`;
    x.fillRect(Math.random() * size, Math.random() * size, 1, 1 + Math.random() * 2);
  }
  for (let i = 0; i < 2400; i++) {
    x.fillStyle = `rgba(10,20,8,${0.15 + Math.random() * 0.3})`;
    x.beginPath();
    x.arc(Math.random() * size, Math.random() * size, 0.5 + Math.random() * 1.4, 0, Math.PI * 2);
    x.fill();
  }
  const t = new THREE.CanvasTexture(cnv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
}
await bootYield();
{
  const segX = LITE ? 70 : 180;
  await bootYield();
  const segZ = LITE ? 200 : 450;
  await bootYield();
  const stripW = ISLAND.x1 - PATH_HALF;
  await bootYield();
  const stripD = ISLAND.z1 - ISLAND.z0;
  await bootYield();
  const mossTex = mossTexture();
  await bootYield();
  const rockMat = hallMossMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: noiseTexture('#b9b6b2', 26),
    roughness: 0.94,
  });
  // Per-vertex moss amount picks between the rock map and the moss map in the
  // fragment shader. ingaTex() hides texture repetition: each texture is
  // sampled twice (second sample rotated/offset) and blended by low-frequency
  // noise, plus a macro luminance wash at ~60 m scale.
  await bootYield();
  const mossUniform = { value: mossTex };
  await bootYield();
  const rockScaleU = { value: 1.0 };
  await bootYield();
  const mossScaleU = { value: 3.5 };
  await bootYield();
  const dispUniform = { value: rockMat.map };
  await bootYield();
  const dispAmtU = { value: LITE ? 0 : 0.12 };
  await bootYield();
  rockMat.onBeforeCompile = (sh) => {
    sh.uniforms.mossMap = mossUniform;
    sh.uniforms.uRockScale = rockScaleU;
    sh.uniforms.uMossScale = mossScaleU;
    sh.uniforms.dispMap = dispUniform;
    sh.uniforms.uDispM = dispAmtU;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float moss;\nvarying float vMoss;\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMoss = moss;')
      .replace('#include <project_vertex>', [
        'vec4 ingaWP = vec4( transformed, 1.0 );',
        'vec3 ingaWN = objectNormal;',
        '#ifdef USE_INSTANCING',
        'ingaWP = instanceMatrix * ingaWP;',
        'ingaWN = mat3( instanceMatrix ) * ingaWN;',
        '#endif',
        'vWorldPos = ( modelMatrix * ingaWP ).xyz;',
        'vWorldNormal = normalize( ( modelMatrix * vec4( ingaWN, 0.0 ) ).xyz );',
        '#include <project_vertex>',
      ].join('\n'));
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', [
        '#include <common>',
        'uniform sampler2D mossMap;',
        'uniform float uRockScale;',
        'uniform float uMossScale;',
        'varying float vMoss;',
        'float ingaHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }',
        'float ingaNoise( vec2 p ) {',
        '  vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );',
        '  return mix( mix( ingaHash( i ), ingaHash( i + vec2( 1.0, 0.0 ) ), f.x ),',
        '              mix( ingaHash( i + vec2( 0.0, 1.0 ) ), ingaHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );',
        '}',
        // All colour lookups go through textureGrad with gradients taken from
        // the smooth pre-parallax UV: the offset UV is discontinuous at ray
        // hits, and implicit mip selection there renders as static noise.
        'vec4 ingaTex( sampler2D tex, vec2 uv, vec2 gx, vec2 gy ) {',
        '  float sel = smoothstep( 0.35, 0.65, ingaNoise( uv * 0.35 ) );',
        // Procedural noise cannot mipmap: once its period is sub-pixel it is
        // per-pixel random (static on far surfaces), so collapse the blend to
        // a constant as the screen-space footprint grows.
        '  float foot = ( length( gx ) + length( gy ) ) * 0.35;',
        '  sel = mix( sel, 0.5, smoothstep( 0.08, 0.3, foot ) );',
        '  mat2 ingaRot = mat2( -0.24, 0.31, -0.31, -0.24 );',
        '  vec4 a = textureGrad( tex, uv, gx, gy );',
        '  vec4 b = textureGrad( tex, uv * ingaRot + vec2( 5.3, 1.7 ), gx * ingaRot, gy * ingaRot );',
        '  return mix( a, b, sel );',
        '}',
        'uniform sampler2D dispMap;',
        'uniform float uDispM;',
        'varying vec3 vWorldPos;',
        'varying vec3 vWorldNormal;',
        // Explicit LOD here: implicit mip selection inside the divergent
        // raymarch loop is undefined behaviour and renders as static noise.
        'float ingaHeight( vec2 uv ) { return textureLod( dispMap, uv, 2.0 ).r; }',
        // Parallax occlusion: raymarch the height map so the ground has
        // real per-pixel relief, not just painted shading. Fades out with
        // distance — beyond ~35 m the texels are sub-pixel and only shimmer.
        'vec2 ingaPom( vec2 uv, float scl ) {',
        '  float att = clamp( vWorldNormal.y, 0.0, 1.0 ); att *= att;',
        '  float ingaDist = length( cameraPosition - vWorldPos );',
        '  att *= 1.0 - smoothstep( 16.0, 38.0, ingaDist );',
        '  float amt = uDispM * 0.85 * scl * att;',
        '  if ( amt < 0.0004 ) return uv;',
        '  vec3 v = normalize( cameraPosition - vWorldPos );',
        '  vec2 duv = ( v.xz / max( v.y, 0.35 ) ) * amt / 14.0;',
        '  float layer = 0.0;',
        '  float h = 1.0 - ingaHeight( uv );',
        '  for ( int i = 0; i < 14; i ++ ) {',
        '    if ( layer >= h ) break;',
        '    uv -= duv;',
        '    layer += 1.0 / 14.0;',
        '    h = 1.0 - ingaHeight( uv );',
        '  }',
        '  return uv;',
        '}',
      ].join('\n'))
      .replace('#include <map_fragment>', [
        'vec2 ingaUvR = ingaPom( vMapUv * uRockScale, uRockScale );',
        'vec2 ingaDeltaW = ingaUvR / max( uRockScale, 1e-5 ) - vMapUv;',
        'vec2 ingaGx = dFdx( vMapUv );',
        'vec2 ingaGy = dFdy( vMapUv );',
        'vec4 rockTexel = ingaTex( map, ingaUvR, ingaGx * uRockScale, ingaGy * uRockScale );',
        'vec4 mossTexel = ingaTex( mossMap, ( vMapUv + ingaDeltaW ) * uMossScale, ingaGx * uMossScale, ingaGy * uMossScale );',
        'float ingaMacro = 0.82 + 0.36 * ingaNoise( vMapUv * 0.016 );',
        'diffuseColor *= mix( rockTexel, mossTexel, vMoss );',
        'diffuseColor.rgb *= ingaMacro;',
      ].join('\n'));
  };
  await bootYield();
  rockMat.customProgramCacheKey = () => 'inga-rock-antitile';
  // Photogrammetry upgrade: prefer user-dropped Megascans exports in
  // public/assets/megascans/, else pull scanned CC0 sets from Polyhaven's CDN,
  // else keep the procedural canvases already in place.
  await bootYield();
  {
    const texLoader = new THREE.TextureLoader();
    const prep = (t, srgb) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = renderer.capabilities.getMaxAnisotropy();
      return t;
    };
    const phFiles = (name) =>
      fetch(`https://api.polyhaven.com/files/${name}`).then((r) => (r.ok ? r.json() : Promise.reject()));
    let dispLoaded = false;
    const applyRockDiffuse = (t) => {
      rockMat.map = prep(t, true);
      rockScaleU.value = 0.14;
      if (!dispLoaded) dispUniform.value = t;
      rockMat.needsUpdate = true;
    };
    const applyRockDisp = (t) => {
      dispLoaded = true;
      dispUniform.value = prep(t, false);
      if (!LITE) dispAmtU.value = 0.35;
    };
    const applyRockNormal = (t) => {
      rockMat.normalMap = prep(t, false);
      // Same scale as the rock colour map (0.14): unscaled it tiled every
      // ~1.2 m, a grid that the grazing dawn sun made plainly visible.
      rockMat.normalMap.repeat.set(0.14, 0.14);
      rockMat.normalScale.set(0.6, 0.6);
      rockMat.needsUpdate = true;
    };
    const applyMoss = (t) => {
      mossUniform.value = prep(t, true);
      mossScaleU.value = 0.45;
    };
    texLoader.load('/assets/megascans/rock_albedo.jpg', applyRockDiffuse, undefined, () => {
      phFiles('aerial_rocks_02')
        .then((f) => {
          const d = f.Diffuse?.['2k']?.jpg?.url;
          const n = f.nor_gl?.['2k']?.jpg?.url;
          const dp = f.Displacement?.['2k']?.jpg?.url || f.Displacement?.['2k']?.png?.url;
          if (d) texLoader.load(d, applyRockDiffuse);
          if (n) texLoader.load(n, applyRockNormal);
          if (dp) texLoader.load(dp, applyRockDisp);
        })
        .catch(() => {});
    });
    texLoader.load('/assets/megascans/rock_normal.jpg', applyRockNormal, undefined, () => {});
    texLoader.load('/assets/megascans/rock_disp.jpg', applyRockDisp, undefined, () => {});
    // Moss stays procedural (dense green) unless a real scan is dropped in:
    // Polyhaven's grass/rock scans read pale, almost white, at this scale.
    texLoader.load('/assets/megascans/moss_albedo.jpg', applyMoss, undefined, () => {});
  }
  await bootYield();
  const rockBase = new THREE.Color(0.4, 0.395, 0.4);
  await bootYield();
  const rockWarm = new THREE.Color(0.47, 0.44, 0.4);
  // The moss map carries the green; vertex color just modulates brightness.
  await bootYield();
  const mossCool = new THREE.Color(0.46, 0.68, 0.38);
  await bootYield();
  const mossWarm = new THREE.Color(0.78, 0.95, 0.46);
  // Hall moss cushions. The shared moss texture is dark (it also serves the
  // valley), so the hall brightens it through vertex colours (GAIN > 1).
  // Tuned toward the reference's olive / yellow-green, not lawn green.
  // Narrow range between the two tones: calm, even colour.
  await bootYield();
  const HALL_MOSS_DEEP = new THREE.Color(1.35, 0.82, 0.48);
  await bootYield();
  const HALL_MOSS_BRIGHT = new THREE.Color(2.2, 1.3, 0.75);
  await bootYield();
  const HALL_MOSS_GAIN = 3.6;
  await bootYield();
  const tmpA = new THREE.Color();
  await bootYield();
  const tmpB = new THREE.Color();
  await bootYield();
  for (const sideSign of [-1]) {
    const lounge = sideSign < 0;
    const hf = lounge ? loungeHeight : rockHeight;
    const dLen = lounge ? LOUNGE.z1 - LOUNGE.z0 : stripD;
    // (le tapis du salon s'étend jusqu'à x = LOUNGE.x1 : même densité de maille)
    const sw = lounge ? LOUNGE.x1 - LOUNGE.x0 + 0.2 : stripW;
    const geo = new THREE.PlaneGeometry(sw, dLen, Math.round(segX * sw / stripW), Math.round(segZ * dLen / stripD));
    geo.rotateX(-Math.PI / 2);
    const cx = lounge ? (LOUNGE.x0 - 0.1 + LOUNGE.x1 + 0.1) / 2 : sideSign * (PATH_HALF + stripW / 2);
    const czm = lounge ? (LOUNGE.z0 + LOUNGE.z1) / 2 : (ISLAND.z0 + ISLAND.z1) / 2;
    const pos = geo.attributes.position;
    const uvA = geo.attributes.uv;
    const preX = new Float32Array(pos.count);
    const preZ = new Float32Array(pos.count);
    const eG = 0.16;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + cx;
      const z = pos.getZ(i) + czm;
      preX[i] = x;
      preZ[i] = z;
      let h = hf(x, z);
      // Clumpy moss surface: small lumps on top (finer and lower on the lounge).
      if (h > 0.002) {
        const grow = Math.min(1, h / 0.1);
        h += grow * (lounge ? 0.012 : 0.04) * (rockValueNoise(x * 2.2 + 13, z * 2.2) - 0.5) + grow * 0.008 * (rockValueNoise(x * 7.3, z * 7.3 + 21) - 0.5);
      }
      // Outside the cushion outline the sheet dips under the marble, so the
      // moss edge is a clean organic line on the floor.
      // Next to the outline: just below the tile top (-0.04) so the crossing
      // interpolates smoothly instead of stair-stepping. Further out: well
      // under the gravel so no green shows through the tile joints.
      let y = ROCK_BASE_Y + h;
      if (h <= 0.002) {
        const r = 0.16;
        const nearEdge = hf(x + r, z) + hf(x - r, z) + hf(x, z + r) + hf(x, z - r) > 0;
        y = nearEdge ? -0.055 : -0.3;
        // Under a canal: tuck the sheet below the canal bed; on the terrace, into the slab.
        if (Math.abs(z - CROSS.zc) < HALL.channel / 2 + 0.03 || (z > CHANNEL.iz1 - 0.1 && z < HALL.north + 0.1)) y = CANAL_BED_Y - 0.15;
        else if (z > HALL.north) y = -0.06;
      }
      pos.setXYZ(i, x, y, z);
      uvA.setXY(i, x * 0.85, z * 0.85);
    }
    geo.computeVertexNormals();
    const nor = geo.attributes.normal;
    const colArr = new Float32Array(pos.count * 3);
    const mossArr = new Float32Array(pos.count);
    const e = 0.14;
    for (let i = 0; i < pos.count; i++) {
      const x = preX[i];
      const h = pos.getY(i) - ROCK_BASE_Y;
      const z = preZ[i];
      const slope = 1 - nor.getY(i);
      const around = (hf(x + e, z) + hf(x - e, z) + hf(x, z + e) + hf(x, z - e)) / 4;
      const cav = Math.min(1, Math.max(0, (around - h) * 7));
      // Fully moss-covered: no bare rock. Colour varies between a deeper
      // green and a bright yellow-green; creases between cushions darken,
      // tops catch more light.
      mossArr[i] = 1;
      tmpA.copy(HALL_MOSS_DEEP).lerp(HALL_MOSS_BRIGHT, rockFbm(x * 0.9, z * 0.9 + 17));
      tmpA.multiplyScalar(HALL_MOSS_GAIN * (1 - cav * 0.3 - slope * 0.15) * (0.92 + 0.15 * Math.min(1, h / 0.4)));
      colArr[i * 3] = tmpA.r;
      colArr[i * 3 + 1] = tmpA.g;
      colArr[i * 3 + 2] = tmpA.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    geo.setAttribute('moss', new THREE.BufferAttribute(mossArr, 1));
    const mesh = new THREE.Mesh(geo, rockMat);
    mesh.castShadow = !LITE;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // Wind-rounded boulders half sunk into the moss; yaw-only rotation keeps
  // the vertex-painted moss on their up-facing side.
  // Welded vertices → smooth normals (the raw icosahedron shades faceted).
  await bootYield();
  const bGeoRaw = new THREE.IcosahedronGeometry(1, LITE ? 3 : 4);
  await bootYield();
  bGeoRaw.deleteAttribute('normal');
  await bootYield();
  bGeoRaw.deleteAttribute('uv');
  await bootYield();
  const bGeo = mergeVertices(bGeoRaw);
  await bootYield();
  const bPos = bGeo.attributes.position;
  await bootYield();
  const bV = new THREE.Vector3();
  await bootYield();
  for (let i = 0; i < bPos.count; i++) {
    bV.set(bPos.getX(i), bPos.getY(i), bPos.getZ(i));
    bV.multiplyScalar(1 + (rockFbm(bV.x * 1.7 + 5, (bV.y + bV.z) * 1.7) - 0.5) * 0.52);
    bPos.setXYZ(i, bV.x, bV.y * 0.72, bV.z);
  }
  await bootYield();
  bGeo.computeVertexNormals();
  await bootYield();
  const bNor = bGeo.attributes.normal;
  await bootYield();
  const bCol = new Float32Array(bPos.count * 3);
  await bootYield();
  const bMoss = new Float32Array(bPos.count);
  // Small extra moss mounds sitting on the cushions (fully moss-covered).
  await bootYield();
  for (let i = 0; i < bPos.count; i++) {
    const up = Math.max(0, bNor.getY(i));
    bMoss[i] = 1;
    tmpA.copy(HALL_MOSS_DEEP).lerp(HALL_MOSS_BRIGHT, rockFbm(bPos.getX(i) * 2.4 + 9, bPos.getZ(i) * 2.4));
    tmpA.multiplyScalar(HALL_MOSS_GAIN * (0.9 + 0.35 * up));
    bCol[i * 3] = tmpA.r;
    bCol[i * 3 + 1] = tmpA.g;
    bCol[i * 3 + 2] = tmpA.b;
  }
  await bootYield();
  bGeo.setAttribute('color', new THREE.BufferAttribute(bCol, 3));
  await bootYield();
  bGeo.setAttribute('moss', new THREE.BufferAttribute(bMoss, 1));
  // Extra mounds removed: the flat moss bed reads calmer without them.
  await bootYield();
  const N_B = 0;
  await bootYield();
  const bMesh = new THREE.InstancedMesh(bGeo, rockMat, N_B);
  await bootYield();
  const bDummy = new THREE.Object3D();
  await bootYield();
  for (let i = 0; i < N_B; i++) {
    const sideSign = i % 2 ? 1 : -1;
    let x = 0, z = 0;
    for (let tries = 0; tries < 20; tries++) {
      x = sideSign * (PATH_HALF + 0.55 + Math.random() * (stripW - 1.1));
      z = ISLAND.z0 + 0.8 + Math.random() * (stripD - 1.6);
      if (rockHeight(x, z) > 0.35) break;
    }
    const s = 0.22 + Math.random() * 0.6;
    bDummy.position.set(x, ROCK_BASE_Y + rockHeight(x, z) - s * 0.15, z);
    bDummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
    bDummy.scale.set(s * (0.8 + Math.random() * 0.5), s, s * (0.8 + Math.random() * 0.5));
    bDummy.updateMatrix();
    bMesh.setMatrixAt(i, bDummy.matrix);
    bMesh.setColorAt(i, tmpA.setScalar(1.0 + Math.random() * 0.25));
  }
  await bootYield();
  bMesh.castShadow = !LITE;
  await bootYield();
  bMesh.receiveShadow = true;
  await bootYield();
  scene.add(bMesh);
  await bootYield();
  cullByZone(bMesh, 30);

  // Water flowing: rivulets traced by gradient descent over the eroded
  // field, widening as they drop, draining outward into the peripheral canal.
  // Off for now: water trickling over moss cushions read as wet rock.
  await bootYield();
  const HALL_RIVULETS = false;
  await bootYield();
  for (const sideSign of HALL_RIVULETS ? [-1, 1] : []) {
    for (let r = 0; r < 3; r++) {
      let sx = 0, sz = 0, sh = -1;
      for (let c = 0; c < 36; c++) {
        const x = sideSign * (PATH_HALF + 1.2 + Math.random() * (stripW - 2.4));
        const z = ISLAND.z0 + 2.5 + Math.random() * (stripD - 5);
        const h = rockHeight(x, z);
        if (h > sh) { sh = h; sx = x; sz = z; }
      }
      if (sh < 0.35) continue;
      const path = [[sx, sz, sh]];
      let px = sx, pz = sz;
      for (let stp = 0; stp < 90; stp++) {
        const eR = 0.12;
        const gx = (rockHeight(px + eR, pz) - rockHeight(px - eR, pz)) / (2 * eR);
        const gz = (rockHeight(px, pz + eR) - rockHeight(px, pz - eR)) / (2 * eR);
        const gm = Math.hypot(gx, gz);
        let dx = gm > 1e-4 ? -gx / gm : 0;
        let dz = gm > 1e-4 ? -gz / gm : 0;
        dx += sideSign * 0.4;
        const dm = Math.hypot(dx, dz) || 1;
        px += (dx / dm) * 0.22;
        pz += (dz / dm) * 0.22;
        const h = rockHeight(px, pz);
        path.push([px, pz, h]);
        if (Math.abs(px) >= ISLAND.x1 - 0.12 || h < 0.015) break;
      }
      if (path.length < 8) continue;
      const n = path.length;
      const vp = new Float32Array(n * 6);
      const vuv = new Float32Array(n * 4);
      const idx = [];
      let len = 0;
      for (let i = 0; i < n; i++) {
        const [x, z, h] = path[i];
        const nxt = path[Math.min(n - 1, i + 1)];
        const prv = path[Math.max(0, i - 1)];
        let tx = nxt[0] - prv[0], tz = nxt[1] - prv[1];
        const tm = Math.hypot(tx, tz) || 1;
        const half = 0.05 + 0.09 * (i / (n - 1));
        const ox = (-tz / tm) * half, oz = (tx / tm) * half;
        if (i) len += Math.hypot(x - prv[0], z - prv[1]);
        const y = ROCK_BASE_Y + h + 0.018;
        vp[i * 6] = x + ox; vp[i * 6 + 1] = y; vp[i * 6 + 2] = z + oz;
        vp[i * 6 + 3] = x - ox; vp[i * 6 + 4] = y; vp[i * 6 + 5] = z - oz;
        vuv[i * 4] = 0; vuv[i * 4 + 1] = len * 0.9;
        vuv[i * 4 + 2] = 0.3; vuv[i * 4 + 3] = len * 0.9;
        if (i < n - 1) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
      }
      const rg = new THREE.BufferGeometry();
      rg.setAttribute('position', new THREE.BufferAttribute(vp, 3));
      rg.setAttribute('uv', new THREE.BufferAttribute(vuv, 2));
      rg.setIndex(idx);
      rg.computeVertexNormals();
      if (rg.attributes.normal.getY(0) < 0) {
        const ia = rg.index.array;
        for (let q = 0; q < ia.length; q += 3) { const sw = ia[q + 1]; ia[q + 1] = ia[q + 2]; ia[q + 2] = sw; }
        rg.computeVertexNormals();
      }
      const riv = new THREE.Mesh(rg, waterMat);
      riv.renderOrder = 1;
      scene.add(riv);
    }
  }

}

// Ceiling: brutalist, orthographic sun holes — axis-aligned slots, a strict
// coffer grid and one large oculus, all cut into the slab with hard edges.
// Straight 90° reveals; a slimmer slab (22 cm) so the low dawn sun still
// gets through the slots.
await bootYield();
const ceilT = 0.22;
await bootYield();
const ceilZ0 = sideZ0;
await bootYield();
const ceilZ1 = sideZ1;
await bootYield();
const CH_NX = LITE ? 120 : 240;
await bootYield();
const CH_NZ = LITE ? 120 : 240;
// Parallel bars of sky, all running east-west (parallel to the end walls),
// with a little randomness in width, spacing and how far they reach.
// Parallel bars of sky, all running east-west (parallel to the end walls),
// with a little randomness in width, spacing and how far they reach — the
// original INGA ceiling, stretched to the widened hall.
await bootYield();
const sunBars = [];
await bootYield();
{
  let zBar = -2.2;
  await bootYield();
  while (zBar < 16.6) {
    const w = 0.5 + Math.random() * 0.5;
    // Kept 3.4 m+ off the side walls so the walls stay in shadow.
    const x0 = -(HALL.x - 3.4) + Math.random() * 1.6;
    const x1 = HALL.x - 3.4 - Math.random() * 1.6;
    sunBars.push([x0, zBar, x1, zBar + w]);
    zBar += w + 1.1 + Math.random() * 1.4;
  }
}
await bootYield();
const chField = (() => {
  const f = new Float32Array(CH_NX * CH_NZ).fill(1);
  const holes = sunBars;
  const cellW = (outerX * 2) / (CH_NX - 1);
  const cellD = (ceilZ1 - ceilZ0) / (CH_NZ - 1);
  for (let j = 0; j < CH_NZ; j++) {
    for (let i = 0; i < CH_NX; i++) {
      const x = -outerX + i * cellW;
      const z = ceilZ0 + j * cellD;
      for (const [x0, z0, x1, z1] of holes) {
        if (x >= x0 && x <= x1 && z >= z0 && z <= z1) {
          f[j * CH_NX + i] = -1;
          break;
        }
      }
    }
  }
  return f;
})();

// The Cahn-Hilliard field lives on as a small interactive window beside the
// entrance: a backlit phase pattern visitors can disturb.
await bootYield();
const WIN_NX = 120;
await bootYield();
const WIN_NZ = 84;
await bootYield();
const CH = (() => {
  const n = WIN_NX * WIN_NZ;
  const c = new Float32Array(n);
  const mu = new Float32Array(n);
  const dtCH = 0.02;
  const gammaCH = 1.0;
  const lap = (a, i, j) => {
    const ip = (i + 1) % WIN_NX;
    const im = (i + WIN_NX - 1) % WIN_NX;
    const jp = (j + 1) % WIN_NZ;
    const jm = (j + WIN_NZ - 1) % WIN_NZ;
    return a[j * WIN_NX + ip] + a[j * WIN_NX + im] + a[jp * WIN_NX + i] + a[jm * WIN_NX + i] - 4 * a[j * WIN_NX + i];
  };
  function init() {
    for (let i = 0; i < n; i++) c[i] = (Math.random() - 0.5) * 1.2;
  }
  function step(count) {
    for (let s = 0; s < count; s++) {
      for (let j = 0; j < WIN_NZ; j++) {
        for (let i = 0; i < WIN_NX; i++) {
          const id = j * WIN_NX + i;
          const v = c[id];
          mu[id] = v * v * v - v - gammaCH * lap(c, i, j);
        }
      }
      for (let j = 0; j < WIN_NZ; j++) {
        for (let i = 0; i < WIN_NX; i++) {
          c[j * WIN_NX + i] += dtCH * lap(mu, i, j);
        }
      }
      // Restore the balanced mean each step: material displaced by strokes is
      // redistributed, so any gap they carve always fills back in.
      let mean = 0;
      for (let i = 0; i < n; i++) mean += c[i];
      mean /= n;
      for (let i = 0; i < n; i++) c[i] -= mean;
    }
  }
  // Disturbance as strokes, not noise: slow Gaussian blobs wander across the
  // field dragging the mixture toward one phase; the equation heals the trail
  // behind them, so domains visibly reorganise instead of shaking.
  const strokes = [];
  function spawnStroke(boost) {
    const ang = Math.random() * Math.PI * 2;
    const speed = 0.5 + Math.random() * 0.7;
    strokes.push({
      x: Math.random() * WIN_NX,
      z: Math.random() * WIN_NZ,
      dx: Math.cos(ang) * speed,
      dz: Math.sin(ang) * speed,
      r: 3 + Math.random() * 5,
      amp: (Math.random() < 0.5 ? 1 : -1) * (0.08 + Math.random() * 0.08) * (boost || 1),
      life: 90 + Math.random() * 150,
    });
  }
  function poke() {
    spawnStroke(2.2);
    spawnStroke(2.2);
  }
  function disturb() {
    if (strokes.length < 3 && Math.random() < 0.02) spawnStroke(1);
    for (let s = strokes.length - 1; s >= 0; s--) {
      const st = strokes[s];
      st.x += st.dx;
      st.z += st.dz;
      st.life--;
      if (st.life <= 0 || st.x < -st.r || st.x > WIN_NX + st.r || st.z < -st.r || st.z > WIN_NZ + st.r) {
        strokes.splice(s, 1);
        continue;
      }
      const i0 = Math.max(0, Math.floor(st.x - st.r * 2));
      const i1 = Math.min(WIN_NX - 1, Math.ceil(st.x + st.r * 2));
      const j0 = Math.max(0, Math.floor(st.z - st.r * 2));
      const j1 = Math.min(WIN_NZ - 1, Math.ceil(st.z + st.r * 2));
      const inv2r2 = 1 / (2 * st.r * st.r);
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const dx = i - st.x;
          const dz = j - st.z;
          const id = j * WIN_NX + i;
          const v = c[id] + st.amp * Math.exp(-(dx * dx + dz * dz) * inv2r2);
          c[id] = Math.min(1.05, Math.max(-1.05, v));
        }
      }
    }
  }
  const disp = new Float32Array(n);
  function display() {
    disp.set(c);
    for (let j = 0; j < WIN_NZ; j++) {
      for (let i = 0; i < WIN_NX; i++) {
        const m = Math.min(i, WIN_NX - 1 - i, j, WIN_NZ - 1 - j);
        if (m < 3) {
          const w = m / 3;
          const id = j * WIN_NX + i;
          disp[id] = disp[id] * w + (1 - w);
        }
      }
    }
    return disp;
  }
  init();
  step(500);
  return { init, step, disturb, poke, display };
})();

// Extrude the phase boundary with per-cell marching squares: bottom, top and
// skirt walls between the interpolated contour points. Catmull-Rom upsampling
// of the field before contouring is what gives the smooth high-res edges —
// much cheaper than running the sim itself on a finer grid.
await bootYield();
const ceilingConcrete = hallConcrete.clone();
ceilingConcrete.side = THREE.DoubleSide;
installPanels(ceilingConcrete, 'ceil'); // plaques au plafond aussi
const ceilMesh = new THREE.Mesh(new THREE.BufferGeometry(), ceilingConcrete);
ceilMesh.castShadow = true;
ceilMesh.receiveShadow = true;
await bootYield();
scene.add(ceilMesh);
function rebuildCeiling(g) {
  const nx = CH_NX;
  const nz = CH_NZ;
  const cellW = (outerX * 2) / (nx - 1);
  const cellD = (ceilZ1 - ceilZ0) / (nz - 1);
  const yBot = HALL.wallTop;
  const yTop = HALL.wallTop + ceilT;
  const pos = [];
  const uvArr = [];
  const pushTri = (a, b, c3, y, flip) => {
    for (const p of flip ? [a, c3, b] : [a, b, c3]) {
      pos.push(p[0], y, p[1]);
      uvArr.push(p[0] * TEX_DENSITY, p[1] * TEX_DENSITY);
    }
  };
  const pushSkirt = (p1, p2) => {
    const v4 = [[p1[0], yTop, p1[1]], [p2[0], yTop, p2[1]], [p2[0], yBot, p2[1]], [p1[0], yBot, p1[1]]];
    for (const k of [0, 1, 2, 0, 2, 3]) {
      pos.push(v4[k][0], v4[k][1], v4[k][2]);
      uvArr.push((v4[k][0] + v4[k][2]) * TEX_DENSITY, v4[k][1] * TEX_DENSITY);
    }
  };
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const x0 = -outerX + i * cellW;
      const x1 = x0 + cellW;
      const z0 = ceilZ0 + j * cellD;
      const z1 = z0 + cellD;
      const corners = [
        [x0, z0, g[j * nx + i]],
        [x1, z0, g[j * nx + i + 1]],
        [x1, z1, g[(j + 1) * nx + i + 1]],
        [x0, z1, g[(j + 1) * nx + i]],
      ];
      const poly = [];
      const isCross = [];
      for (let k = 0; k < 4; k++) {
        const [ax, az, av] = corners[k];
        const [bx, bz, bv] = corners[(k + 1) % 4];
        if (av > 0) {
          poly.push([ax, az]);
          isCross.push(false);
        }
        if ((av > 0) !== (bv > 0)) {
          const tt = (0 - av) / (bv - av);
          poly.push([ax + (bx - ax) * tt, az + (bz - az) * tt]);
          isCross.push(true);
        }
      }
      if (poly.length < 3) continue;
      for (let k = 1; k < poly.length - 1; k++) {
        pushTri(poly[0], poly[k], poly[k + 1], yBot, false);
        pushTri(poly[0], poly[k], poly[k + 1], yTop, true);
      }
      for (let k = 0; k < poly.length; k++) {
        const k2 = (k + 1) % poly.length;
        if (isCross[k] && isCross[k2]) pushSkirt(poly[k], poly[k2]);
      }
    }
  }
  const ceilGeo = new THREE.BufferGeometry();
  ceilGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  ceilGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
  ceilGeo.computeVertexNormals();
  ceilMesh.geometry.dispose();
  ceilMesh.geometry = ceilGeo;
}
rebuildCeiling(chField);

await bootYield();
// ---- Plafond : plantes suspendues qui poussent (voir hangingPlants.js) ----
// Les touffes s'accrochent aux bords des fentes de lumière, au plafond du
// couloir d'entrée et au bord du toit du balcon ; quelques jardinières de
// béton pendent dans la galerie. Toutes sont construites en une fois, plus bas.
await bootYield();
const HANG_ANCHORS = [];
await bootYield();
for (const [x0, z0, x1, z1] of sunBars) {
  // Une touffe par long bord de fente (deux en ÉLEVÉ), placée au hasard.
  for (const z of [z0, z1]) {
    const n = QUALITY === 'high' ? 2 : 1;
    for (let k = 0; k < n; k++) {
      const w = 1.4 + Math.random() * 1.2, span = x1 - x0 - w;
      const x = x0 + w / 2 + (span > 0 ? ((k + Math.random()) / n) * span : (x1 - x0 - w) / 2);
      HANG_ANCHORS.push({ x, z, y: HALL.wallTop, width: w, len: 0.8 + Math.random() * 0.9, dens: 0.7 });
    }
  }
  // Et, comme à l'entrée, des rideaux de lianes déjà poussés qui descendent
  // des ouvertures (assez haut pour laisser les tableaux libres).
  for (const z of QUALITY === 'low' ? [z1] : [z0, z1]) {
    const w = Math.min(x1 - x0 - 0.4, 2.2 + Math.random() * 2.2), xc = x0 + w / 2 + 0.2 + Math.random() * Math.max(0, x1 - x0 - w - 0.4);
    HANG_ANCHORS.push({ curtain: true, x: xc, z, y: HALL.wallTop, width: w, len: 2.2 + Math.random() * 1.1, dens: QUALITY === 'low' ? 0.35 : 0.55, grown: true });
  }
}

// Interactive phase window beside the entrance: the Cahn-Hilliard field reads
// as light through a perforated pane; E injects strokes when standing close.
await bootYield();
const winCanvas = document.createElement('canvas');
winCanvas.width = WIN_NX;
winCanvas.height = WIN_NZ;
await bootYield();
const winCtx = winCanvas.getContext('2d');
await bootYield();
const winImg = winCtx.createImageData(WIN_NX, WIN_NZ);
await bootYield();
const winTex = new THREE.CanvasTexture(winCanvas);
winTex.colorSpace = THREE.SRGBColorSpace;
function drawWindow() {
  const f = CH.display();
  const d = winImg.data;
  for (let i = 0; i < f.length; i++) {
    const open = Math.min(1, Math.max(0, 0.5 - f[i] * 1.6));
    d[i * 4] = 34 + open * 221;
    d[i * 4 + 1] = 33 + open * 203;
    d[i * 4 + 2] = 30 + open * 150;
    d[i * 4 + 3] = 255;
  }
  winCtx.putImageData(winImg, 0, 0);
  winTex.needsUpdate = true;
}
drawWindow();
await bootYield();
const winMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(1.15, 0.8),
  new THREE.MeshBasicMaterial({ map: winTex })
);
winMesh.position.set(3.55, 1.52, HALL.doorZ + 0.012);
await bootYield();
scene.add(winMesh);
await bootYield();
{
  const winFrameMat = new THREE.MeshStandardMaterial({ color: '#3a3833', roughness: 0.9 });
  await bootYield();
  box(1.31, 0.07, 0.1, 3.55, 1.96, HALL.doorZ + 0.01, winFrameMat, false);
  await bootYield();
  box(1.31, 0.07, 0.1, 3.55, 1.08, HALL.doorZ + 0.01, winFrameMat, false);
  await bootYield();
  box(0.07, 0.82, 0.1, 2.94, 1.52, HALL.doorZ + 0.01, winFrameMat, false);
  await bootYield();
  box(0.07, 0.82, 0.1, 4.16, 1.52, HALL.doorZ + 0.01, winFrameMat, false);
}

// Volumetric-looking light blades under each ceiling slot (additive gradient planes).
function shaftTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, 'rgba(255,244,214,0.85)');
  g.addColorStop(0.7, 'rgba(255,244,214,0.22)');
  g.addColorStop(1, 'rgba(255,244,214,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 256);
  const e = x.createLinearGradient(0, 0, 64, 0);
  e.addColorStop(0, 'rgba(0,0,0,0)');
  e.addColorStop(0.2, 'rgba(0,0,0,1)');
  e.addColorStop(0.8, 'rgba(0,0,0,1)');
  e.addColorStop(1, 'rgba(0,0,0,0)');
  x.globalCompositeOperation = 'destination-in';
  x.fillStyle = e;
  x.fillRect(0, 0, 64, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// Mobile fallback only: on desktop the raymarched fog pass renders real god rays.
// Per-shaft opacity fades with distance so the additive blades never stack up.
await bootYield();
const shafts = [];
if (LITE) {
  const shaftTex = shaftTexture();
  const shaftLen = HALL.wallTop / SUN_DIR.y;
  const shaftGeo = new THREE.PlaneGeometry(2.4, shaftLen);
  const chCellW = (outerX * 2) / (CH_NX - 1);
  const chCellD = (ceilZ1 - ceilZ0) / (CH_NZ - 1);
  const BLK = 14;
  for (let bj = 0; bj < CH_NZ; bj += BLK) {
    for (let bi = 0; bi < CH_NX; bi += BLK) {
      let best = 1, bx = 0, bz = 0;
      for (let j = bj; j < Math.min(bj + BLK, CH_NZ); j++) {
        for (let i = bi; i < Math.min(bi + BLK, CH_NX); i++) {
          const v = chField[j * CH_NX + i];
          if (v < best) { best = v; bx = i; bz = j; }
        }
      }
      if (best > -0.5) continue;
      const wx = -outerX + bx * chCellW;
      const wz = ceilZ0 + bz * chCellD;
      if (Math.abs(wx) > HALL.x - 0.5 || wz < HALL.doorZ + 0.5 || wz > HALL.north - 0.5) continue;
      const mat = new THREE.MeshBasicMaterial({
        map: shaftTex,
        transparent: true,
        opacity: 0.11,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      const m = new THREE.Mesh(shaftGeo, mat);
      // Centred halfway down the slanted beam; local +y points at the sun.
      const half = HALL.wallTop / 2;
      m.position.set(wx - SUN_SLOPE_X * half, half, wz - SUN_SLOPE_Z * half);
      m.userData.slot = [wx, wz];
      m.userData.len0 = shaftLen;
      m.rotation.x = Math.atan2(SUN_DIR.z, SUN_DIR.y);
      m.rotation.z = -Math.asin(SUN_DIR.x);
      m.renderOrder = 2;
      scene.add(m);
      shafts.push(m);
    }
  }
}

// Air flow: a ~1 m³ pressure grid over the whole room, seeded with random
// noise and slowly relaxing toward a drifting noise target. Air moves from
// high to low pressure; walking injects pressure at the player's cell, so
// the wake of your own passage stirs the dust.
await bootYield();
const AIR = (() => {
  const nx = 18, ny = 8, nz = 24;
  const x0 = -HALL.x, y0 = 0, z0 = HALL.doorZ;
  const sx = (HALL.x * 2) / nx, sy = HALL.wallTop / ny, sz = (HALL.north - HALL.doorZ) / nz;
  const p = new Float32Array(nx * ny * nz);
  for (let i = 0; i < p.length; i++) p[i] = Math.random() - 0.5;
  function sampleP(x, y, z) {
    let gx = (x - x0) / sx - 0.5, gy = (y - y0) / sy - 0.5, gz = (z - z0) / sz - 0.5;
    gx = Math.min(nx - 1.001, Math.max(0, gx));
    gy = Math.min(ny - 1.001, Math.max(0, gy));
    gz = Math.min(nz - 1.001, Math.max(0, gz));
    const i0 = gx | 0, j0 = gy | 0, k0 = gz | 0;
    const fx = gx - i0, fy = gy - j0, fz = gz - k0;
    let v = 0;
    for (let dk = 0; dk < 2; dk++)
      for (let dj = 0; dj < 2; dj++)
        for (let di = 0; di < 2; di++)
          v += p[((k0 + dk) * ny + j0 + dj) * nx + i0 + di] *
            (di ? fx : 1 - fx) * (dj ? fy : 1 - fy) * (dk ? fz : 1 - fz);
    return v;
  }
  const FLOW_E = 0.7, FLOW_GAIN = 0.3;
  function flow(x, y, z, out) {
    out.x = (sampleP(x - FLOW_E, y, z) - sampleP(x + FLOW_E, y, z)) * FLOW_GAIN;
    out.y = (sampleP(x, y - FLOW_E, z) - sampleP(x, y + FLOW_E, z)) * FLOW_GAIN;
    out.z = (sampleP(x, y, z - FLOW_E) - sampleP(x, y, z + FLOW_E)) * FLOW_GAIN;
  }
  function update(dt, t, px, py, pz, speed) {
    const k = Math.min(1, dt * 0.12);
    let q = 0;
    for (let kz = 0; kz < nz; kz++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++, q++) {
          const n = Math.sin(i * 1.9 + kz * 0.7 + t * 0.13) * Math.cos(j * 1.5 - t * 0.11) * Math.sin(kz * 2.1 + i * 0.4 + t * 0.17) * 0.8;
          p[q] += (n - p[q]) * k;
        }
    if (speed > 0.2) {
      const ci = Math.min(nx - 1, Math.max(0, Math.round((px - x0) / sx - 0.5)));
      const cj = Math.min(ny - 1, Math.max(0, Math.round((py - y0) / sy - 0.5)));
      const ck = Math.min(nz - 1, Math.max(0, Math.round((pz - z0) / sz - 0.5)));
      const c = (ck * ny + cj) * nx + ci;
      p[c] = Math.min(2.5, p[c] + speed * dt * 1.6);
    }
  }
  return { flow, update };
})();

// Dust motes around the sun shafts. Each mote is simulated in the shaft's
// ceiling-plane frame then projected down the sun's slant, so the visible
// swarm traces the exact cone of direct light. Motes drift on the AIR flow
// field (roaming a dark margin either side of their sky bar) and only light
// up while inside the beam — appearing as they enter, vanishing as they
// leave.
await bootYield();
const DUST_MARGIN = 0.8;
// Ancienne poussière (posée le long des rayons d'origine, restait sur place
// quand le soleil bougeait) : remplacée par la poussière des rayons, plus bas.
await bootYield();
const DUST_COUNT = 0;
// With a low sun the beams slant far: a mote low in its beam would be
// projected behind the walls. Each mote's height is floored so that its
// projected position stays inside the hall.
await bootYield();
const DUST_BOUNDS = { zMin: HALL.doorZ + 0.4, zMax: HALL.north - 0.3, xMax: HALL.x - 0.3 };
function dustMinY(lx, lz) {
  let maxDrop = HALL.wallTop - 0.45;
  if (SUN_SLOPE_Z > 0) maxDrop = Math.min(maxDrop, (lz - DUST_BOUNDS.zMin) / SUN_SLOPE_Z);
  else if (SUN_SLOPE_Z < 0) maxDrop = Math.min(maxDrop, (DUST_BOUNDS.zMax - lz) / -SUN_SLOPE_Z);
  if (SUN_SLOPE_X < 0) maxDrop = Math.min(maxDrop, (DUST_BOUNDS.xMax - lx) / -SUN_SLOPE_X);
  else if (SUN_SLOPE_X > 0) maxDrop = Math.min(maxDrop, (lx + DUST_BOUNDS.xMax) / SUN_SLOPE_X);
  return Math.max(0.25, HALL.wallTop - Math.max(0, maxDrop));
}
await bootYield();
const dustPos = new Float32Array(DUST_COUNT * 3);
await bootYield();
const dustLoc = new Float32Array(DUST_COUNT * 3);
await bootYield();
const dustVel = new Float32Array(DUST_COUNT * 3);
await bootYield();
const dustBar = new Uint8Array(DUST_COUNT);
await bootYield();
const dustSeed = new Float32Array(DUST_COUNT);
await bootYield();
for (let i = 0; i < DUST_COUNT; i++) {
  // Pick a bar and spot, favouring places with a long visible beam.
  let b = 0, lx = 0, lz = 0, yMin = 0;
  for (let tries = 0; tries < 12; tries++) {
    b = (Math.random() * sunBars.length) | 0;
    const [bx0, bz0, bx1, bz1] = sunBars[b];
    lx = bx0 + Math.random() * (bx1 - bx0);
    lz = bz0 - DUST_MARGIN + Math.random() * (bz1 - bz0 + DUST_MARGIN * 2);
    yMin = dustMinY(lx, lz);
    if (Math.random() < (HALL.wallTop - 0.2 - yMin) / HALL.wallTop) break;
  }
  dustBar[i] = b;
  dustLoc[i * 3] = lx;
  dustLoc[i * 3 + 1] = yMin + Math.random() * Math.max(0.05, HALL.wallTop - 0.2 - yMin);
  dustLoc[i * 3 + 2] = lz;
  dustVel[i * 3] = (Math.random() - 0.5) * 0.04;
  dustVel[i * 3 + 1] = (Math.random() - 0.5) * 0.03;
  dustVel[i * 3 + 2] = (Math.random() - 0.5) * 0.04;
  dustSeed[i] = Math.random() * Math.PI * 2;
  const drop = HALL.wallTop - dustLoc[i * 3 + 1];
  dustPos[i * 3] = dustLoc[i * 3] - SUN_SLOPE_X * drop;
  dustPos[i * 3 + 1] = dustLoc[i * 3 + 1];
  dustPos[i * 3 + 2] = dustLoc[i * 3 + 2] - SUN_SLOPE_Z * drop;
}
await bootYield();
const dustGeo = new THREE.BufferGeometry();
dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
await bootYield();
const dustFade = new Float32Array(DUST_COUNT);
dustGeo.setAttribute('aFade', new THREE.BufferAttribute(dustFade, 1));
await bootYield();
const airV = { x: 0, y: 0, z: 0 };
await bootYield();
const _prevCam = new THREE.Vector3();
await bootYield();
const dustMat = new THREE.PointsMaterial({
  color: '#fff6e2',
  size: 0.026,
  transparent: true,
  opacity: 0.55,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  sizeAttenuation: true,
});
// Only render motes near the camera: fade to nothing past ~12 m.
dustMat.onBeforeCompile = (sh) => {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aFade;\nvarying float vDustFade;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvDustFade = aFade * (1.0 - smoothstep(8.0, 12.0, length(mvPosition.xyz)));');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vDustFade;')
    .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse, opacity * vDustFade );');
};
dustMat.customProgramCacheKey = () => 'inga-dust-fade';
await bootYield();
const dust = new THREE.Points(dustGeo, dustMat);
dust.renderOrder = 3;
await bootYield();
scene.add(dust);

// Dust in the sunlight pouring through the glass bay. Motes float in the
// front half of the hall and drift slowly; all motion runs on the GPU. Each
// one traces back toward the sun: it only lights up if that ray leaves
// through the glass (under the canopy), so the swarm draws the real beam.
await bootYield();
const BAY_DUST_COUNT = LITE ? 220 : 550;
await bootYield();
const bayDust = (() => {
  const pos = new Float32Array(BAY_DUST_COUNT * 3);
  const seed = new Float32Array(BAY_DUST_COUNT);
  for (let i = 0; i < BAY_DUST_COUNT; i++) {
    pos[i * 3] = (Math.random() * 2 - 1) * 10;
    pos[i * 3 + 1] = 0.15 + Math.pow(Math.random(), 1.4) * 5.2;
    pos[i * 3 + 2] = HALL.north - 0.3 - Math.random() * 12;
    seed[i] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: 400 },
      uSun: { value: SUN_DIR.clone() },
      uGlass: { value: new THREE.Vector4(HALL.north + 0.2, HALL.wallTop - TERRACE.edgeBeam, HALL.x - 0.1, TERRACE_ROOF_EDGE_Z) },
      uColor: { value: new THREE.Color('#fff0d6') },
    },
    vertexShader: `
      attribute float aSeed;
      uniform float uTime, uScale;
      uniform vec3 uSun;
      uniform vec4 uGlass; // glass z, glass top, half width, canopy edge z
      varying float vA;
      void main() {
        float s = aSeed * 6.2831;
        vec3 p = position;
        // Slow, lazy drift: layered sines, a faint overall sink, wrapped.
        p.x += sin(uTime * 0.071 + s * 3.0) * 0.45 + sin(uTime * 0.023 + s * 7.0) * 0.8;
        p.z += cos(uTime * 0.063 + s * 5.0) * 0.45 + sin(uTime * 0.019 + s * 2.0) * 0.6;
        p.y += sin(uTime * 0.052 + s * 4.0) * 0.3;
        p.y = 0.15 + mod(p.y - 0.15 - uTime * 0.012 * (0.4 + aSeed), 5.3);
        // Trace toward the sun: lit only if the ray exits through the glass
        // below the canopy.
        float k = (uGlass.x - p.z) / uSun.z;
        vec3 g = p + uSun * k;
        float yc = g.y + (uGlass.w - uGlass.x) * uSun.y / uSun.z;
        float lit = smoothstep(0.0, 0.25, g.y) * (1.0 - smoothstep(uGlass.y - 0.3, uGlass.y, yc))
                  * (1.0 - smoothstep(uGlass.z - 0.4, uGlass.z, abs(g.x)));
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float dist = -mv.z;
        float twinkle = 0.55 + 0.45 * sin(uTime * (0.8 + aSeed * 1.6) + s * 13.0);
        vA = lit * twinkle * (1.0 - smoothstep(9.0, 15.0, dist)) * smoothstep(0.25, 0.8, dist);
        gl_PointSize = max(1.5, (0.04 + aSeed * 0.035) * uScale / max(dist, 0.1));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.05, d) * vA * 0.7;
        if (a < 0.003) discard;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 3;
  scene.add(pts);
  return pts;
})();

// Canal water: clear when you look down into it, reflective at grazing
// angles (Fresnel), deep-tinted, softly rippling — and every fish (and
// your own feet) leaves rings of small waves on the surface.
await bootYield();
const RIPPLE_N = 38;
await bootYield();
const rippleData = Array.from({ length: RIPPLE_N }, () => new THREE.Vector4(0, 0, 0, 0));
await bootYield();
const canalNormal = waterNormal.clone();
canalNormal.wrapS = canalNormal.wrapT = THREE.RepeatWrapping;
canalNormal.repeat.set(1, 1);
canalNormal.needsUpdate = true;
await bootYield();
const canalWaterMat = new THREE.MeshPhysicalMaterial({
  color: '#3a4f47',
  roughness: 0.03,
  metalness: 0,
  transparent: true,
  envMap: softWaterEnv(),
  envMapIntensity: 0.6,
  specularColor: new THREE.Color('#fff1dc'),
  normalMap: canalNormal,
  normalScale: new THREE.Vector2(0.08, 0.08),
  depthWrite: false,
  side: THREE.DoubleSide,
});
canalWaterMat.onBeforeCompile = (sh) => {
  sh.uniforms.uRip = { value: rippleData };
  sh.uniforms.uWTime = causticUniforms.uCausticTime;
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWWP;')
    .replace('#include <project_vertex>', 'vWWP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\n#include <project_vertex>');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>\nvarying vec3 vWWP;\nuniform vec4 uRip[${RIPPLE_N}];\nuniform float uWTime;`)
    .replace('#include <normal_fragment_maps>', [
      '#include <normal_fragment_maps>',
      '{',
      '  vec2 g = vec2( 0.0 );',
      // Flow direction of the canal at this point (counter-clockwise seen
      // from above, toward the hall in the threshold, west in the middle).
      // UN SEUL RUISSEAU, mais pas partout pareil : dans les rigoles des
      // couloirs le courant file vers la galerie (plus vif, vaguelettes plus
      // fines) ; dans les bassins des salles, l'eau tourne lentement.
      `  float ax = abs( vWWP.x ); float flowK = 1.0, waveK = 1.0;`,
      `  vec2 pc = vWWP.x < 0.0 ? vec2( ${(PAPER.cx + 0.4).toFixed(2)}, ${CORR.zc.toFixed(2)} ) : vec2( ${(ROOM_E.cx + 0.6).toFixed(2)}, ${CORR.zc.toFixed(2)} );`,
      `  vec2 fd = ax > ${(HALL.x + HALL.wallT + CORR.len + 0.3).toFixed(2)} ? normalize( vec2( -( vWWP.z - pc.y ), vWWP.x - pc.x ) + 1e-4 ) : ax > ${(HALL.x + 0.1).toFixed(2)} ? vec2( -sign( vWWP.x ), 0.0 ) : ( vWWP.z < ${(HALL.doorZ + 0.05).toFixed(2)} ) ? vec2( 0.0, 1.0 ) : ( vWWP.z > ${CROSS.z0.toFixed(2)} && vWWP.z < ${CROSS.z1.toFixed(2)} && abs( vWWP.x ) < ${CHANNEL.ix1.toFixed(2)} ) ? vec2( -1.0, 0.0 ) : vWWP.z < ${CHANNEL.iz0.toFixed(2)} ? vec2( 1.0, 0.0 ) : vWWP.z > ${CHANNEL.iz1.toFixed(2)} ? vec2( -1.0, 0.0 ) : vWWP.x > 0.0 ? vec2( 0.0, 1.0 ) : vec2( 0.0, -1.0 );`,
      '  vec2 fp = vec2( -fd.y, fd.x );',
      // Fourier synthesis: the surface is a sum of simple sine waves, each
      // with its own wavelength, direction (around the flow), amplitude ∝
      // wavelength (equal slope per octave, like real water) and speed from
      // deep-water dispersion ω = √(g·k), all carried by the current.
      // h = Σ Aᵢ sin(kᵢ (dᵢ·p) − ωᵢ t + φᵢ)  →  normal from −∇h.
      '  if ( ax > ' + (HALL.x + HALL.wallT + CORR.len + 0.3).toFixed(2) + ' ) { flowK = 0.25; waveK = 0.6; } else if ( ax > ' + (HALL.x + 0.1).toFixed(2) + ' ) { flowK = 1.9; waveK = 0.7; }',
      '  float FLOW = 0.35 * flowK;',
      '  vec2 pf = vec2( dot( vWWP.xz, fd ), dot( vWWP.xz, fp ) );',
      '  vec2 grad = vec2( 0.0 );',
      '  vec4 W[6];',
      //            dir.along, dir.across, wavelength (m), phase
      '  W[0] = vec4( 0.98, 0.18, 1.10, 0.0 );',
      '  W[1] = vec4( 0.86, -0.50, 0.55, 1.7 );',
      '  W[2] = vec4( 0.70, 0.71, 0.31, 4.1 );',
      '  W[3] = vec4( 0.99, -0.12, 0.17, 2.6 );',
      '  W[4] = vec4( 0.35, 0.94, 0.10, 5.3 );',
      '  W[5] = vec4( 0.80, -0.60, 0.06, 0.9 );',
      '  for ( int i = 0; i < 6; i ++ ) {',
      '    vec2 dir = normalize( W[ i ].xy );',
      '    float k = 6.2832 / W[ i ].z;',
      '    float A = 0.0062 * W[ i ].z * waveK;',
      '    float w = sqrt( 9.81 * k ) * 0.35;',
      '    float ph = k * dot( dir, pf - vec2( FLOW * uWTime, 0.0 ) ) - w * uWTime + W[ i ].w;',
      '    grad += dir * ( A * k * cos( ph ) );',
      '  }',
      // Back from the flow frame to world x/z.
      '  g += -( fd * grad.x + fp * grad.y );',
      `  for ( int i = 0; i < ${RIPPLE_N}; i ++ ) {`,
      '    vec4 r = uRip[ i ];',
      '    if ( r.z <= 0.0 ) continue;',
      '    vec2 d = vWWP.xz - r.xy;',
      '    float dist = length( d ) + 1e-4;',
      '    float w = r.z * exp( - dist * 3.2 ) * smoothstep( 1.4, 0.0, dist );',
      '    g += ( d / dist ) * cos( dist * 26.0 - uWTime * 6.5 + r.w ) * w;',
      '  }',
      '  normal = normalize( normal + ( viewMatrix * vec4( g.x, 0.0, g.y, 0.0 ) ).xyz );',
      '}',
    ].join('\n'))
    .replace('#include <opaque_fragment>', [
      '#include <opaque_fragment>',
      '{ float fres = pow( 1.0 - clamp( abs( dot( normalize( vViewPosition ), normal ) ), 0.0, 1.0 ), 3.0 );',
      '  gl_FragColor.a = mix( 0.13, 0.78, fres ); }',
    ].join('\n'));
};
canalWaterMat.customProgramCacheKey = () => 'inga-canal-water';
// The canal as four clean, non-overlapping strips (north and south run
// the full width, east and west fill in between). The old ring mesh paired
// mismatched points along its edges, which twisted triangles at the corners.
function canalStrips(segPerM = 1.2) {
  const parts = [];
  const strip = (x0, x1, z0, z1) => {
    const w = x1 - x0, d = z1 - z0;
    const g = new THREE.PlaneGeometry(w, d, Math.max(1, Math.round(w * segPerM)), Math.max(1, Math.round(d * segPerM)));
    g.rotateX(-Math.PI / 2);
    g.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
    const p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) * 0.08, p.getZ(i) * 0.08);
    parts.push(g);
  };
  strip(CHANNEL.x0, CHANNEL.x1, CHANNEL.z0, CHANNEL.iz0);
  strip(CHANNEL.x0, CHANNEL.x1, CHANNEL.iz1, CHANNEL.z1);
  strip(CHANNEL.x0, CHANNEL.ix0, CHANNEL.iz0, CHANNEL.iz1);
  strip(CHANNEL.ix1, CHANNEL.x1, CHANNEL.iz0, CHANNEL.iz1);
  if (!NO_CROSS) strip(CHANNEL.ix0, CHANNEL.ix1, CROSS.z0, CROSS.z1);
  return mergeGeometries(parts);
}
await bootYield();
for (const [L, ST, xm, zm] of CORR_STREAMS) {
  // (UV en mètres × 0,08 comme le canal : mêmes vagues, même texture d'eau)
  const g = new THREE.PlaneGeometry(L, ST, Math.ceil(L), 1).rotateX(-Math.PI / 2);
  { const P = g.attributes.position, U = g.attributes.uv; for (let i = 0; i < P.count; i++) U.setXY(i, (P.getX(i) + xm) * 0.08, (P.getZ(i) + zm) * 0.08); }
  const wm = new THREE.Mesh(g, canalWaterMat); wm.position.set(xm, CANAL_WATER_Y, zm); wm.renderOrder = 1; scene.add(wm);
}
const water = new THREE.Mesh(canalStrips(), canalWaterMat);
water.position.y = CANAL_WATER_Y;
water.castShadow = false;
water.receiveShadow = false;
water.renderOrder = 1;
await bootYield();
scene.add(water);
// Inner side wall of the canal, down to the bed.
await bootYield();
{
  const sd = 0.06, top = -0.04, h = top - (CANAL_BED_Y - 0.03);
  await bootYield();
  const ym = top - h / 2;
  await bootYield();
  const sideMat = hallConcrete.clone();
  await bootYield();
  addCaustics(sideMat, 0.14);
  await bootYield();
  box(CHANNEL.ix1 - CHANNEL.ix0, h, sd, 0, ym, CHANNEL.iz0 - sd / 2, sideMat, false);
  await bootYield();
  box(CHANNEL.ix1 - CHANNEL.ix0, h, sd, 0, ym, CHANNEL.iz1 + sd / 2, sideMat, false);
  await bootYield();
  for (const [za, zb] of NO_CROSS ? [[CHANNEL.iz0, CHANNEL.iz1]] : [[CHANNEL.iz0, CROSS.z0], [CROSS.z1, CHANNEL.iz1]]) {
    box(sd, h, zb - za, CHANNEL.ix0 - sd / 2, ym, (za + zb) / 2, sideMat, false);
    box(sd, h, zb - za, CHANNEL.ix1 + sd / 2, ym, (za + zb) / 2, sideMat, false);
  }
  await bootYield();
  if (!NO_CROSS) {
    box(CHANNEL.ix1 - CHANNEL.ix0, h, sd, 0, ym, CROSS.z0 - sd / 2, sideMat, false);
    box(CHANNEL.ix1 - CHANNEL.ix0, h, sd, 0, ym, CROSS.z1 + sd / 2, sideMat, false);
  }
}
await bootYield();
const bed = new THREE.Mesh(canalStrips(0.6), riverBedMat.strip);
bed.position.y = CANAL_BED_Y;
await bootYield();
const canalLifeUniforms = { uTime: { value: 0 } };
// The threshold's stream: a thin channel along the right wall of the entry,
// flowing toward the hall and into the south canal. Same water and bed.
await bootYield();
{
  const { chX0, chX1, z0 } = ENTRY;
  await bootYield();
  const zEnd = HALL.doorZ + 0.02, len = zEnd - z0, zm = (z0 + zEnd) / 2, w = chX1 - chX0 + 0.15;
  await bootYield();
  const mk = (mat, y, seg) => {
    const g = new THREE.PlaneGeometry(w, len, 2, Math.round(len * seg));
    g.rotateX(-Math.PI / 2); g.translate((chX0 + chX1 + 0.15) / 2, 0, zm);
    const p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) * 0.08, p.getZ(i) * 0.08);
    const m = new THREE.Mesh(g, mat); m.position.y = y; return m;
  };
  await bootYield();
  const ew = mk(canalWaterMat, CANAL_WATER_Y, 1.2); await bootYield(); ew.renderOrder = 1; await bootYield(); scene.add(ew);
  await bootYield();
  const eb = mk(riverBedMat.strip, CANAL_BED_Y, 0.6); await bootYield(); eb.receiveShadow = true; await bootYield(); scene.add(eb);
  // Inner side wall, coping with its overflow slot.
  await bootYield();
  const sideMat = hallConcrete.clone(); await bootYield(); addCaustics(sideMat, 0.14);
  await bootYield();
  const h = -0.04 - (CANAL_BED_Y - 0.03);
  await bootYield();
  box(0.06, h, len, chX0 - 0.03, -0.04 - h / 2, zm, sideMat, false);
  await bootYield();
  const copeMat = new THREE.MeshStandardMaterial({ map: noiseTexture('#d9d4c7', 10), color: '#ecebe2', roughness: 0.75 });
  await bootYield();
  box(0.14, 0.03, len - 0.3, chX0 - 0.07, -0.043, zm - 0.15, copeMat, false);
  await bootYield();
  box(0.012, 0.004, len - 0.4, chX0 - 0.035, -0.028, zm - 0.15, new THREE.MeshStandardMaterial({ color: '#23272a', roughness: 0.9 }), false);
  // A few pebbles on its bed.
  await bootYield();
  const n = LITE ? 110 : 260;
  await bootYield();
  const pm = new THREE.InstancedMesh(stoneGeo, stoneWetMat, n);
  await bootYield();
  const d = new THREE.Object3D(), c = new THREE.Color();
  await bootYield();
  const tones = ['#8f8a80', '#a39d92', '#6f6a62', '#7d725f', '#5b5650', '#9b8f7c', '#b3aca0', '#4a4743'];
  await bootYield();
  for (let i = 0; i < n; i++) {
    const r = Math.random() < 0.1 ? 0.06 + Math.random() * 0.06 : 0.018 + Math.pow(Math.random(), 1.6) * 0.045;
    const side = Math.random() < 0.5 ? chX0 + 0.06 + Math.pow(Math.random(), 2) * 0.3 : chX1 - 0.04 - Math.pow(Math.random(), 2) * 0.3;
    d.position.set(side, CANAL_BED_Y + r * 0.25, z0 + 0.2 + Math.random() * (len - 0.4));
    d.rotation.set(0, Math.random() * 6.28, 0);
    d.scale.set(r * (0.8 + Math.random() * 0.6), r * 0.45, r * (0.8 + Math.random() * 0.6));
    d.updateMatrix(); pm.setMatrixAt(i, d.matrix);
    c.set(tones[i % tones.length]).offsetHSL(0, 0, (Math.random() - 0.5) * 0.06).multiplyScalar(0.4); pm.setColorAt(i, c); // (les néons du bord les éclairent fort)
  }
  await bootYield();
  scene.add(pm);
  await bootYield();
  cullByZone(pm, 4, 0.8);
}
// One family of bridges: a thin board-formed concrete deck floating just
// above the floor on slender dark square-tube legs standing in the water,
// with tube cross-beams — and a crisp shadow gap under the deck edge.
function brutalBridge({ x0, x1, z0, z1, top = 0.07, deckT = 0.06, legXs, legZs, beams = 'x' }) {
  const legMat = brutalBridge.legMat || (brutalBridge.legMat = new THREE.MeshStandardMaterial({ color: '#2e3134', roughness: 0.45, metalness: 0.55 }));
  // Tablier : le béton du sol (le béton des murs porterait joints et trous de banche).
  box(x1 - x0, deckT, z1 - z0, (x0 + x1) / 2, top - deckT / 2, (z0 + z1) / 2, hallFloorMat);
  BRIDGE_DECKS.push([x0, x1, z0, z1, top]);
  // Shadow gap: a slightly inset dark underside.
  box(x1 - x0 - 0.08, 0.02, z1 - z0 - 0.08, (x0 + x1) / 2, top - deckT - 0.01, (z0 + z1) / 2, legMat, false);
  const legTop = top - deckT - 0.02, lh = legTop - CANAL_BED_Y;
  // Legs and beams merged into one mesh (one draw call), no shadow casting.
  const g = [];
  for (const x of legXs) for (const z of legZs) g.push(new THREE.BoxGeometry(0.07, lh, 0.07).translate(x, CANAL_BED_Y + lh / 2, z));
  if (beams === 'x') for (const z of legZs) g.push(new THREE.BoxGeometry(x1 - x0 - 0.2, 0.05, 0.05).translate((x0 + x1) / 2, legTop - 0.025, z));
  else for (const x of legXs) g.push(new THREE.BoxGeometry(0.05, 0.05, z1 - z0 - 0.2).translate(x, legTop - 0.025, (z0 + z1) / 2));
  const steel = new THREE.Mesh(mergeGeometries(g), legMat);
  steel.receiveShadow = true;
  scene.add(steel);
}
// Le pont de l'entrée, pour tous les ponts : deux tabliers côte à côte,
// décalés l'un par rapport à l'autre, une fine fente d'ombre entre eux.
// walk : sens de la marche ('z' ou 'x') ; supports : lignes d'appui sur
// l'axe de marche (les bords du canal).
function twinBridge({ x0, x1, z0, z1, walk = 'z', supports, top = 0.07, shift = 0.12 }) {
  const gap = 0.03;
  if (walk === 'z') {
    const xm = (x0 + x1) / 2;
    for (const [a, b, s] of [[x0, xm - gap, -1], [xm + gap, x1, 1]]) {
      brutalBridge({ x0: a, x1: b, z0: z0 + s * shift * 0.5, z1: z1 + s * shift * 0.5, top,
        legXs: [a + 0.2, b - 0.2], legZs: supports, beams: 'z' });
    }
  } else {
    const zm = (z0 + z1) / 2;
    for (const [a, b, s] of [[z0, zm - gap, -1], [zm + gap, z1, 1]]) {
      brutalBridge({ x0: x0 + s * shift * 0.5, x1: x1 + s * shift * 0.5, z0: a, z1: b, top,
        legXs: supports, legZs: [a + 0.2, b - 0.2], beams: 'x' });
    }
  }
}
// Petit pont sur le canal transversal : la même famille que celui de
// l'entrée (deux tabliers décalés).
if (!NO_CROSS) twinBridge({ x0: -MIDBRIDGE.half, x1: MIDBRIDGE.half, z0: MIDBRIDGE.z0, z1: MIDBRIDGE.z1, walk: 'z', supports: [CROSS.z0 + 0.1, CROSS.z1 - 0.1], top: MIDBRIDGE.top });
// Stone coping between the marble floor and the water: a thin, slightly
// raised band of warm stone with a fine overflow slot running along it
// (it catches the water before it can spill onto the floor).
await bootYield();
{
  const copeMat = new THREE.MeshStandardMaterial({ map: noiseTexture('#d9d4c7', 10), color: '#ecebe2', roughness: 0.75 });
  await bootYield();
  const slotMat = new THREE.MeshStandardMaterial({ color: '#23272a', roughness: 0.9 });
  await bootYield();
  const W = 0.14, H = 0.03, top = -0.04 + 0.012, SLOT = 0.012;
  await bootYield();
  const yC = top - H / 2;
  await bootYield();
  const geos = [], slots = [];
  await bootYield();
  const band = (x0, x1, z0, z1) => {
    const g = worldUVs(new THREE.BoxGeometry(x1 - x0, H, z1 - z0), x1 - x0, H, z1 - z0);
    g.translate((x0 + x1) / 2, yC, (z0 + z1) / 2);
    geos.push(g);
  };
  await bootYield();
  const slot = (x0, x1, z0, z1) => {
    const g = new THREE.BoxGeometry(x1 - x0, 0.004, z1 - z0);
    g.translate((x0 + x1) / 2, top + 0.0005, (z0 + z1) / 2);
    slots.push(g);
  };
  await bootYield();
  const { ix0, ix1, iz0, iz1 } = CHANNEL;
  // Band sits on the floor side of the edge; slot 3.5 cm in from the water.
  await bootYield();
  const { z0: cz0, z1: cz1 } = CROSS;
  await bootYield();
  band(ix0, ix1, iz0, iz0 + W); await bootYield(); band(ix0, ix1, iz1 - W, iz1);
  await bootYield();
  if (!NO_CROSS) { band(ix0, ix1, cz0 - W, cz0); band(ix0, ix1, cz1, cz1 + W); }
  for (const [za, zb] of NO_CROSS ? [[iz0 + W, iz1 - W]] : [[iz0 + W, cz0 - W], [cz1 + W, iz1 - W]]) { band(ix0, ix0 + W, za, zb); band(ix1 - W, ix1, za, zb); }
  await bootYield();
  const o = 0.035;
  await bootYield();
  slot(ix0 + o, ix1 - o, iz0 + o, iz0 + o + SLOT); await bootYield(); slot(ix0 + o, ix1 - o, iz1 - o - SLOT, iz1 - o);
  await bootYield();
  slot(ix0 + o, ix1 - o, cz0 - o - SLOT, cz0 - o); await bootYield(); slot(ix0 + o, ix1 - o, cz1 + o, cz1 + o + SLOT);
  await bootYield();
  for (const [za, zb] of [[iz0 + o, cz0 - o], [cz1 + o, iz1 - o]]) { slot(ix0 + o, ix0 + o + SLOT, za, zb); slot(ix1 - o - SLOT, ix1 - o, za, zb); }
  await bootYield();
  const coping = new THREE.Mesh(mergeGeometries(geos), copeMat);
  await bootYield();
  coping.receiveShadow = true;
  await bootYield();
  coping.castShadow = false;
  await bootYield();
  scene.add(coping);
  await bootYield();
  scene.add(new THREE.Mesh(mergeGeometries(slots), slotMat));
}
await bootYield();
{
  // Moss spilling over the inner edge of the canal, here and there.
  const mossGeos = [];
  await bootYield();
  const edges = [
    [CHANNEL.ix0, CHANNEL.iz0, CHANNEL.ix0, CHANNEL.iz1, -1, 0], [CHANNEL.ix1, CHANNEL.iz0, CHANNEL.ix1, CHANNEL.iz1, 1, 0],
    [CHANNEL.ix0, CHANNEL.iz0, CHANNEL.ix1, CHANNEL.iz0, 0, -1], [CHANNEL.ix0, CHANNEL.iz1, CHANNEL.ix1, CHANNEL.iz1, 0, 1],
  ];
  await bootYield();
  for (const [ax, az, bx, bz, ox, oz] of []) {
    const L = Math.hypot(bx - ax, bz - az);
    const patches = Math.round(L / 5);
    for (let k = 0; k < patches; k++) {
      const len = 0.6 + Math.random() * 1.6;
      const u = (k + 0.2 + Math.random() * 0.6) / patches;
      const cx = ax + (bx - ax) * u, cz = az + (bz - az) * u;
      // Skip the bridges.
      if (Math.abs(cx) < DOOR_HALF_GUESS && oz === 1) continue;
      if (Math.abs(cx) < 2.4 && oz === -1) continue;
      // A cushion: a few overlapping squashed blobs, some hanging over
      // the water.
      const blobs = 3 + Math.round(len * 3);
      for (let k2 = 0; k2 < blobs; k2++) {
        const g = mergeVertices((() => { const ig = new THREE.IcosahedronGeometry(1, 2); ig.deleteAttribute('normal'); ig.deleteAttribute('uv'); return ig; })());
        const p = g.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const n = 0.8 + 0.4 * rockFbm(p.getX(i) * 2.5 + k2 * 7 + cx, p.getZ(i) * 2.5 + p.getY(i) * 2 + cz);
          p.setXYZ(i, p.getX(i) * n, Math.max(-0.35, p.getY(i)) * n, p.getZ(i) * n);
        }
        const along = (k2 / Math.max(1, blobs - 1) - 0.5) * len;
        const over = (Math.random() - 0.25) * 0.18;
        const r = 0.07 + Math.random() * 0.08;
        g.scale(r * 1.4, r * 0.55, r * 1.2);
        g.translate(
          cx + (ox === 0 ? along : ox * over),
          -0.035 - (over > 0.06 ? 0.03 : 0),
          cz + (oz === 0 ? along : oz * over));
        g.computeVertexNormals();
        mossGeos.push(g);
      }
    }
  }
  await bootYield();
  if (false && mossGeos.length) { // moss spilling over the edge: removed (not wanted)
    const mtex = mossTexture(256);
    mtex.repeat.set(3, 3);
    const merged = mergeGeometries(mossGeos);
    // World-ish UVs so the moss texture doesn't stretch.
    const mp = merged.attributes.position, uvs = new Float32Array(mp.count * 2);
    for (let i = 0; i < mp.count; i++) { uvs[i * 2] = mp.getX(i) * 1.6 + mp.getY(i); uvs[i * 2 + 1] = mp.getZ(i) * 1.6; }
    merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    const mm = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ map: mtex, color: '#c9dc8a', roughness: 1 }));
    mm.receiveShadow = true;
    scene.add(mm);
  }
  // Water weeds: thin ribbons rooted in the bed, swaying in the current.
  await bootYield();
  const blade = new THREE.PlaneGeometry(0.035, 1, 1, 6);
  await bootYield();
  blade.translate(0, 0.5, 0);
  await bootYield();
  const weedMat = new THREE.MeshStandardMaterial({ color: '#3f5b2f', roughness: 0.8, side: THREE.DoubleSide });
  await bootYield();
  weedMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = canalLifeUniforms.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', [
        '#include <begin_vertex>',
        'float ph = instanceMatrix[3].x * 3.1 + instanceMatrix[3].z * 2.3;',
        'float k = transformed.y * transformed.y;',
        'transformed.x += ( 0.25 + sin( uTime * 1.3 + ph + transformed.y * 2.5 ) * 0.3 ) * k;',
        'transformed.z += cos( uTime * 0.7 + ph * 1.3 ) * 0.2 * k;',
      ].join('\n'));
  };
  await bootYield();
  weedMat.customProgramCacheKey = () => 'inga-weed';
  await bootYield();
  const WEEDS = LITE ? 70 : 160;
  await bootYield();
  const weeds = new THREE.InstancedMesh(blade, weedMat, WEEDS);
  await bootYield();
  const d = new THREE.Object3D();
  await bootYield();
  const strips = [[CHANNEL.x0, CHANNEL.ix0, CHANNEL.z0, CHANNEL.z1], [CHANNEL.ix1, CHANNEL.x1, CHANNEL.z0, CHANNEL.z1], [CHANNEL.ix0, CHANNEL.ix1, CHANNEL.z0, CHANNEL.iz0], [CHANNEL.ix0, CHANNEL.ix1, CROSS.z0, CROSS.z1]];
  await bootYield();
  let n = 0;
  await bootYield();
  while (n < WEEDS) {
    // Clumps of 4–9 blades.
    const st = strips[(Math.random() * strips.length) | 0];
    const cx = st[0] + 0.15 + Math.random() * (st[1] - st[0] - 0.3), cz = st[2] + 0.2 + Math.random() * (st[3] - st[2] - 0.4);
    const k = 4 + ((Math.random() * 6) | 0);
    for (let i = 0; i < k && n < WEEDS; i++, n++) {
      d.position.set(cx + (Math.random() - 0.5) * 0.18, CANAL_BED_Y, cz + (Math.random() - 0.5) * 0.18);
      // Local +x (the lean) points downstream: south strip → +x, east → +z, west → −z.
      const yawFlow = st === strips[3] ? Math.PI : st === strips[2] ? 0 : (st === strips[1] ? -Math.PI / 2 : Math.PI / 2);
      d.rotation.set(0, yawFlow + (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.2);
      d.scale.set(0.8 + Math.random() * 0.6, 0.14 + Math.random() * 0.2, 1);
      d.updateMatrix();
      weeds.setMatrixAt(n, d.matrix);
    }
  }
  await bootYield();
  scene.add(weeds);
  await bootYield();
  cullByZone(weeds, 4, 0.8);
}
// A few dead leaves floating on the surface, drifting and slowly turning.
await bootYield();
const floatLeaves = [];
await bootYield();
{
  const sh = new THREE.Shape();
  await bootYield();
  sh.moveTo(0, -0.5); await bootYield(); sh.bezierCurveTo(0.35, -0.3, 0.32, 0.25, 0, 0.5); await bootYield(); sh.bezierCurveTo(-0.32, 0.25, -0.35, -0.3, 0, -0.5);
  await bootYield();
  const g = new THREE.ShapeGeometry(sh, 6);
  await bootYield();
  g.rotateX(-Math.PI / 2);
  await bootYield();
  const tones = ['#c9a24a', '#8a6b3e', '#b8893f', '#a07a40', '#d1ae5c'];
  await bootYield();
  for (let i = 0; i < (LITE ? 9 : 16); i++) {
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: tones[i % tones.length], roughness: 0.7, side: THREE.DoubleSide }));
    m.scale.setScalar(0.06 + Math.random() * 0.05);
    m.renderOrder = 2;
    scene.add(m);
    floatLeaves.push({ m, loop: null, south: i % 2 === 1, dist: Math.random() * 90, speed: 0.14 + Math.random() * 0.1, lane: (Math.random() - 0.5) * 0.5, spin: (Math.random() - 0.5) * 0.4, rot: Math.random() * 6 });
  }
}
bed.receiveShadow = true;
bed.castShadow = false;
await bootYield();
scene.add(bed);

// Bridges over the side canals into the corridors.
await bootYield();
for (const sx of [-1, 1]) {
  const xa = sx * (HALL.x + 0.02), xb = sx * (CHANNEL.ix1 - 0.15);
  // Le pont mène au chemin du couloir (pas dans son ruisseau) et rejoint
  // son sol sans marche : il traverse le canal et le seuil du mur.
  const xc = sx * (HALL.x + HALL.wallT + 0.05);
  brutalBridge({ x0: Math.min(xb, xc), x1: Math.max(xb, xc), z0: CORR.z0 + 0.05, z1: CORR.z1 - CORR.stream - 0.14, top: 0.0, legXs: [sx * (HALL.x - 0.2), sx * (CHANNEL.ix1 + 0.15)], legZs: [CORR.z0 + 0.3, CORR.z1 - CORR.stream - 0.4], beams: 'x' });
}
// Into the hall from the threshold: the bridge family in a variant — two
// staggered decks side by side, a narrow shadow gap between them.
brutalBridge({ x0: -1.4, x1: -0.03, z0: -5.85, z1: -3.72, legXs: [-1.2, -0.25], legZs: [HALL.doorZ + 0.12, CHANNEL.iz0 - 0.12], beams: 'z' });
brutalBridge({ x0: 0.03, x1: 1.4, z0: -5.6, z1: -3.55, legXs: [0.25, 1.2], legZs: [HALL.doorZ + 0.12, CHANNEL.iz0 - 0.12], beams: 'z' });

await bootYield();
const fish = [];
await bootYield();
await bootYield();
// Swim routes along the true centre lines of the canals, with rounded
// corners so fish turn smoothly. Two loops, both counter-clockwise like the
// current: the full ring, and the southern loop that cuts back west through
// the cross canal.
await bootYield();
const FISH_LINE = {
  x: (CHANNEL.x1 + CHANNEL.ix1) / 2,
  zS: (CHANNEL.z0 + CHANNEL.iz0) / 2,
  zN: (CHANNEL.z1 + CHANNEL.iz1) / 2,
  r: 0.4,
};
function buildLoop(pts, r) {
  const segs = [];
  let len = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n];
    const dIn = [Math.sign(p1[0] - p0[0]), Math.sign(p1[1] - p0[1])];
    const dOut = [Math.sign(p2[0] - p1[0]), Math.sign(p2[1] - p1[1])];
    // Straight from after this corner to before the next one.
    const p3 = pts[(i + 2) % n];
    const dNext = [Math.sign(p3[0] - p2[0]), Math.sign(p3[1] - p2[1])];
    void dNext;
    const a = [p1[0] + dOut[0] * r, p1[1] + dOut[1] * r];
    const b = [p2[0] - dOut[0] * r, p2[1] - dOut[1] * r];
    // Arc at corner p1 (from the end of the incoming straight to a).
    const c = [p1[0] - dIn[0] * r + dOut[0] * r, p1[1] - dIn[1] * r + dOut[1] * r];
    const A = [p1[0] - dIn[0] * r, p1[1] - dIn[1] * r];
    const a0 = Math.atan2(A[1] - c[1], A[0] - c[0]);
    let a1 = Math.atan2(a[1] - c[1], a[0] - c[0]);
    let da = a1 - a0;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    segs.push({ kind: 'arc', cx: c[0], cz: c[1], a0, da, len: Math.abs(da) * r });
    len += Math.abs(da) * r;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segs.push({ kind: 'line', ax: a[0], az: a[1], bx: b[0], bz: b[1], len: l });
    len += l;
  }
  return { segs, len, r };
}
await bootYield();
const LOOP_RING = buildLoop([[-FISH_LINE.x, FISH_LINE.zS], [FISH_LINE.x, FISH_LINE.zS], [FISH_LINE.x, FISH_LINE.zN], [-FISH_LINE.x, FISH_LINE.zN]], FISH_LINE.r);
await bootYield();
// (sans canal transversal, la boucle « sud » passait par le bord du sol : les
// poissons nageaient hors de l'eau. Ils restent alors dans le canal du tour.)
const LOOP_SOUTH = NO_CROSS ? null : buildLoop([[-FISH_LINE.x, FISH_LINE.zS], [FISH_LINE.x, FISH_LINE.zS], [FISH_LINE.x, CROSS.zc], [-FISH_LINE.x, CROSS.zc]], FISH_LINE.r);
await bootYield();
const LOOP_ENTRY = buildLoop([[ENTRY.chX0 + 0.2, ENTRY.z0 + 0.5], [ENTRY.chX1 - 0.12, ENTRY.z0 + 0.5], [ENTRY.chX1 - 0.12, HALL.doorZ - 0.4], [ENTRY.chX0 + 0.2, HALL.doorZ - 0.4]], 0.11);
await bootYield();
await bootYield();
const _loopDir = new THREE.Vector3();
function sampleLoop(distance, out, loop = LOOP_RING) {
  let d = distance % loop.len;
  if (d < 0) d += loop.len;
  for (const seg of loop.segs) {
    if (d <= seg.len) {
      if (seg.kind === 'line') {
        const u = seg.len > 0 ? d / seg.len : 0;
        out.set(seg.ax + (seg.bx - seg.ax) * u, -0.1, seg.az + (seg.bz - seg.az) * u);
        return _loopDir.set(seg.bx - seg.ax, 0, seg.bz - seg.az).normalize();
      }
      const a = seg.a0 + (d / seg.len) * seg.da;
      out.set(seg.cx + Math.cos(a) * loop.r, -0.1, seg.cz + Math.sin(a) * loop.r);
      const sg = Math.sign(seg.da);
      return _loopDir.set(-Math.sin(a) * sg, 0, Math.cos(a) * sg);
    }
    d -= seg.len;
  }
  const s0 = loop.segs[1];
  out.set(s0.ax, -0.1, s0.az);
  return _loopDir.set(1, 0, 0);
}
await bootYield();
// ---- Poissons ----
// Koi-like carp and catfish from Japanese streams, built properly: a
// spindle body with a slim tail stalk, forked caudal fin, long dorsal fin,
// pectoral and pelvic fins, eyes; catfish get a broad flat head and four
// barbels. Each fish has its own painted coat (vertex colours): kohaku-like
// patches, golden yamabuki, mottled brown catfish — darker backs, pale
// bellies. The body undulates in the vertex shader, more toward the tail.
await bootYield();
const FISH_TYPES = [
  // [count, palette, kind, length range]
  [10, ['#e8892f', '#e07a2a', '#f08c34', '#d9822f', '#ef9a3e'], 'koi', [0.42, 0.72]],
  [8, ['#f2c14a', '#f1b03c', '#e8b545', '#f5d06a'], 'gold', [0.34, 0.58]],
  [5, ['#ef9a3e', '#f4b850', '#e88a33'], 'koi', [0.22, 0.32]],
  [9, ['#6b5240', '#7d6250', '#5a4636', '#8a6e55', '#4d3d31', '#76604f'], 'cat', [0.5, 0.86]],
  // (variation) carpes platine et bleu-gris (façon shusui)
  [4, ['#ece8df', '#f2efe8', '#e3ddd0'], 'gold', [0.38, 0.62]],
  [4, ['#7d8c97', '#8a98a0', '#6f7d88'], 'koi', [0.36, 0.6]],
];
await bootYield();
const fishSwimShared = { uTime: { value: 0 } };
function fishGeometry(cat) {
  const prof = [];
  for (let i = 0; i <= 18; i++) {
    const u = i / 18; // 0 = tail stalk, 1 = snout
    let r = Math.pow(Math.sin(Math.PI * Math.pow(u, cat ? 0.78 : 0.64)), 0.85);
    r *= u < 0.22 ? 0.45 + u * 2.5 : 1;            // slim caudal peduncle
    if (cat && u > 0.75) r *= 1 + (u - 0.75) * 1.2; // broad head
    prof.push(new THREE.Vector2(Math.max(0.004, r * (cat ? 0.115 : 0.125)), u - 0.5));
  }
  const body = new THREE.LatheGeometry(prof, 14);
  body.rotateX(Math.PI / 2);
  body.scale(cat ? 1.22 : 0.62, cat ? 0.6 : 0.96, 1);
  const parts = [[body, 0]];
  const fin = (pts, rotY = -Math.PI / 2) => {
    const sh = new THREE.Shape(); sh.moveTo(pts[0][0], pts[0][1]);
    for (const q of pts.slice(1)) sh.lineTo(q[0], q[1]);
    const g = new THREE.ShapeGeometry(sh); g.rotateY(rotY); return g;
  };
  // Forked tail (shape x runs tail → head; rotated so −x ends up at −z, the back).
  parts.push([fin([[-0.46, 0], [-0.7, 0.17], [-0.62, 0.01], [-0.7, -0.15]]), 1]);
  // Dorsal fin.
  parts.push([fin(cat ? [[0.12, 0.06], [0.02, 0.12], [-0.04, 0.06]] : [[0.18, 0.1], [0.05, 0.19], [-0.22, 0.12], [-0.25, 0.06]]), 1]);
  // Pectoral and pelvic fins: small flat paddles at the sides.
  for (const sx of [-1, 1]) {
    const pec = new THREE.ShapeGeometry((() => { const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.lineTo(0.09, -0.04); sh.lineTo(0.06, 0.03); sh.lineTo(0, 0); return sh; })());
    pec.rotateX(-Math.PI / 2); pec.rotateZ(sx * 0.5); pec.rotateY(sx > 0 ? -0.6 : Math.PI + 0.6);
    pec.translate(sx * (cat ? 0.12 : 0.07), -0.05, 0.2);
    parts.push([pec, 1]);
    const pel = pec.clone(); pel.scale(0.7, 0.7, 0.7); pel.translate(0, -0.015, -0.28);
    parts.push([pel, 1]);
    // Eye.
    const eye = new THREE.SphereGeometry(cat ? 0.012 : 0.016, 6, 4);
    eye.translate(sx * (cat ? 0.1 : 0.058), cat ? 0.02 : 0.025, cat ? 0.42 : 0.41);
    parts.push([eye, 2]);
  }
  if (cat) {
    for (const [sx, len, dy] of [[-1, 0.2, 0], [1, 0.2, 0], [-1, 0.1, -0.04], [1, 0.1, -0.04]]) {
      const bar = new THREE.CylinderGeometry(0.004, 0.0015, len, 4);
      bar.rotateX(Math.PI / 2); bar.rotateY(sx * 0.7); bar.rotateX(0.3);
      bar.translate(sx * 0.07, -0.02 + dy, 0.5 + len * 0.3);
      parts.push([bar, 3]);
    }
  }
  const geos = parts.map(([g, part]) => {
    const ng = g.index ? g.toNonIndexed() : g;
    ng.deleteAttribute('uv');
    ng.setAttribute('part', new THREE.Float32BufferAttribute(new Float32Array(ng.attributes.position.count).fill(part), 1));
    return ng;
  });
  const merged = mergeGeometries(geos);
  merged.computeVertexNormals();
  return merged;
}
await bootYield();
const fishGeoCarp = fishGeometry(false), fishGeoCat = fishGeometry(true);
// Paint one fish's coat into a vertex-colour copy of its geometry.
function paintFish(base, kind, palette, seed) {
  const g = base.clone();
  const p = g.attributes.position, part = g.attributes.part;
  const col = new Float32Array(p.count * 3);
  const c0 = new THREE.Color(palette), c = new THREE.Color();
  const cream = new THREE.Color('#f3ece0'), belly = new THREE.Color(kind === 'cat' ? '#cdbfa6' : '#f6eedc');
  const dark = new THREE.Color(kind === 'cat' ? '#2c241d' : '#a2501f');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), pt = part.getX(i);
    if (pt === 2) { c.set('#121212'); }
    else if (pt === 3) { c.copy(c0).multiplyScalar(0.7); }
    else {
      c.copy(c0);
      const n = rockFbm(x * 9 + seed, z * 7 + y * 5 + seed * 1.7);
      if (kind === 'koi' && n > 0.54) c.lerp(cream, Math.min(1, (n - 0.54) * 8)); // white patches
      if (kind === 'cat') c.lerp(dark, Math.max(0, n - 0.45) * 1.6);          // mottling
      // Countershading: darker back, pale belly.
      const v = y / 0.12;
      if (v > 0) c.lerp(dark, Math.min(0.35, v * 0.3));
      else c.lerp(belly, Math.min(0.75, -v * 0.9));
      if (pt === 1) c.lerp(cream, 0.25); // fins a little paler
    }
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
function fishMaterial(cat, freq, amp, phase) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: cat ? 0.72 : 0.42, side: THREE.DoubleSide });
  m.userData.swim = { uFreq: { value: freq }, uAmp: { value: amp }, uPhase: { value: phase } };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = fishSwimShared.uTime;
    Object.assign(sh.uniforms, m.userData.swim);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime, uFreq, uAmp, uPhase;')
      .replace('#include <begin_vertex>', [
        '#include <begin_vertex>',
        // Body wave: grows toward the tail (−z), travels head → tail.
        'float tailw = smoothstep( 0.3, -0.65, transformed.z );',
        'transformed.x += sin( uTime * uFreq - transformed.z * 6.5 + uPhase ) * uAmp * tailw;',
      ].join('\n'));
  };
  m.customProgramCacheKey = () => 'inga-fish-swim';
  return m;
}
await bootYield();
const fishSpecs = [];
await bootYield();
for (const [count, palette, kind, [l0, l1]] of FISH_TYPES) {
  for (let i = 0; i < count; i++) fishSpecs.push({ color: palette[i % palette.length], kind, cat: kind === 'cat', len: l0 + Math.random() * (l1 - l0) });
}
// Shuffle so kinds are mixed along the canal.
await bootYield();
for (let i = fishSpecs.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [fishSpecs[i], fishSpecs[j]] = [fishSpecs[j], fishSpecs[i]]; }
// Three small fish of the threshold's stream.
await bootYield();
for (const color of ['#ef9a3e', '#f2c14a', '#e88a33']) fishSpecs.push({ color, kind: 'koi', cat: false, len: 0.2 + Math.random() * 0.08, entry: true });
// Le ruisseau continue dans les couloirs et les bassins des salles : de
// petits poissons argentés remontent les rigoles, et chaque bassin a ses
// carpes (des robes différentes d'une salle à l'autre).
const LOOPS_EXTRA = {};
{
  const zb = CORR.z1 - CORR.stream / 2;
  for (const R of ROOMS) {
    const sx = R.sx, pcx = R.cx + (R === PAPER ? 0.4 : 0.6), half = R === PAPER ? 2.1 : 1.7, pNear = pcx - sx * half;
    const xa = sx * (HALL.x + 0.25), xb = pNear + sx * 0.6;
    LOOPS_EXTRA[sx + 'c'] = buildLoop(sx < 0 ? [[xb, zb - 0.1], [xa, zb - 0.1], [xa, zb + 0.1], [xb, zb + 0.1]] : [[xa, zb - 0.1], [xb, zb - 0.1], [xb, zb + 0.1], [xa, zb + 0.1]], 0.08);
    const i0 = half - 0.55;
    LOOPS_EXTRA[sx + 'p'] = buildLoop([[pcx - i0, CORR.zc - i0], [pcx + i0, CORR.zc - i0], [pcx + i0, CORR.zc + i0], [pcx - i0, CORR.zc + i0]], 0.5);
    for (let k = 0; k < 4; k++) fishSpecs.push({ color: ['#c9d0d2', '#b9c2c4', '#d8dcd8'][k % 3], kind: 'gold', cat: false, len: 0.11 + Math.random() * 0.07, loopKey: sx + 'c', shallow: true });
    const pool = sx < 0 ? [['#e8892f', 'koi'], ['#ece8df', 'gold'], ['#f2c14a', 'gold']] : [['#7d8c97', 'koi'], ['#ef9a3e', 'koi'], ['#e3ddd0', 'gold'], ['#6b5240', 'cat']];
    for (const [color, kind] of pool) fishSpecs.push({ color, kind, cat: kind === 'cat', len: kind === 'cat' ? 0.45 : 0.3 + Math.random() * 0.18, loopKey: sx + 'p', shallow: true });
  }
}
fishSpecs.forEach((spec, i) => {
  const freq = spec.cat ? 4 + Math.random() * 1.5 : 7 + Math.random() * 3;
  const mat = fishMaterial(spec.cat, freq, 0.1, Math.random() * 6);
  const geo = paintFish(spec.cat ? fishGeoCat : fishGeoCarp, spec.kind, spec.color, Math.random() * 50);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.setScalar(spec.len);
  mesh.castShadow = !LITE;
  const group = new THREE.Group();
  group.add(mesh);
  scene.add(group);
  const halfH = spec.len * (spec.cat ? 0.04 : 0.07);
  fish.push({
    group, mat, cat: spec.cat, len: spec.len,
    loop: spec.loopKey ? LOOPS_EXTRA[spec.loopKey] : spec.entry ? LOOP_ENTRY : i % 3 === 1 && LOOP_SOUTH ? LOOP_SOUTH : LOOP_RING,
    dist: Math.random() * 200,
    // All with the current; each fish its own pace: small ones are quick,
    // koi and gold varied, catfish slow.
    speed: spec.cat ? 0.15 + Math.random() * 0.2 : spec.len < 0.33 ? 0.6 + Math.random() * 0.5 : 0.32 + Math.random() * 0.45,
    // (rigoles et bassins : ~38 cm d'eau seulement)
    depth: spec.shallow ? (spec.cat ? -0.47 + halfH + 0.03 : -0.2 - Math.random() * 0.1) : spec.cat ? CANAL_BED_Y + halfH + 0.03 : Math.min(CANAL_WATER_Y - halfH - 0.05, -0.2 - Math.random() * 0.22),
    halfH, dy: 0, curious: 0,
    lane: spec.entry || spec.loopKey ? 0 : (Math.random() - 0.5) * Math.max(0.05, 0.5 - spec.len * 0.35),
    phase: Math.random() * 6, jump: null,
  });
});

// Splash rings on the canal surface (a small reusable pool).
await bootYield();
let fishJumpTimer = 5;
await bootYield();
const splashRings = [];
await bootYield();
{
  const g = new THREE.RingGeometry(0.16, 0.2, 32);
  await bootYield();
  g.rotateX(-Math.PI / 2);
  await bootYield();
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#f3f2ec', transparent: true, opacity: 0, depthWrite: false }));
    m.visible = false;
    m.renderOrder = 2;
    scene.add(m);
    splashRings.push({ mesh: m, t0: 0 });
  }
}
await bootYield();
const DROPS = 60;
await bootYield();
const dropMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 4), new THREE.MeshStandardMaterial({ color: '#e9eeec', roughness: 0.1, transparent: true, opacity: 0.75 }), DROPS);
dropMesh.frustumCulled = false;
dropMesh.renderOrder = 3;
await bootYield();
scene.add(dropMesh);
await bootYield();
const drops = Array.from({ length: DROPS }, () => ({ live: false, p: new THREE.Vector3(), v: new THREE.Vector3(), r: 0.01 }));
await bootYield();
const _dropM = new THREE.Matrix4();
await bootYield();
const _dropHide = new THREE.Matrix4().makeScale(0, 0, 0);
await bootYield();
for (let i = 0; i < DROPS; i++) dropMesh.setMatrixAt(i, _dropHide);
function flingDrops(pos, strength) {
  const n = 4 + Math.round(strength * 10);
  for (let k = 0, i = 0; i < DROPS && k < n; i++) {
    const d = drops[i];
    if (d.live) continue;
    const a = Math.random() * Math.PI * 2, sp = 0.4 + Math.random() * 0.9 * strength;
    d.p.set(pos.x, CANAL_WATER_Y + 0.01, pos.z);
    d.v.set(Math.cos(a) * sp * 0.6, 0.9 + Math.random() * 1.4 * strength, Math.sin(a) * sp * 0.6);
    d.r = 0.006 + Math.random() * 0.01;
    d.live = true;
    k++;
  }
}
function updateDrops(dt) {
  for (let i = 0; i < DROPS; i++) {
    const d = drops[i];
    if (!d.live) continue;
    d.v.y -= 9.8 * dt;
    d.p.addScaledVector(d.v, dt);
    if (d.p.y < CANAL_WATER_Y) { d.live = false; dropMesh.setMatrixAt(i, _dropHide); continue; }
    _dropM.makeScale(d.r, d.r, d.r).setPosition(d.p);
    dropMesh.setMatrixAt(i, _dropM);
  }
  dropMesh.instanceMatrix.needsUpdate = true;
}
function splashAt(pos, strength, silent = false) {
  if (strength > 0) flingDrops(pos, strength);
  const r = splashRings.find((x) => !x.mesh.visible) || splashRings[0];
  r.mesh.position.set(pos.x, -0.085, pos.z);
  r.mesh.visible = true;
  r.t0 = t;
  if (!silent && level === 'hall') {
    const d = camera.position.distanceTo(pos);
    fishSplash(strength * Math.max(0, 1 - d / 22));
  }
}

// Sparse traces already in the hall, left where they were so the near field stays inhabited.
// The hall, furnished like the threshold: a long low stone bench with a
// folded linen, stone pedestals with vases and dry branches along the
// walkways, and a warm glow at the foot of the walls.
await bootYield();
await bootYield();
const HALL_OBSTACLES = [];
await bootYield();
// ---- Bancs où l'on s'assoit ----
// Chaque banc enregistre son assise : E pour s'asseoir (vue à hauteur
// d'assis, tournée vers ce que regarde le banc), E ou un pas pour se lever.
await bootYield();
const SEATS = [];
function addSeat(x, z, len, alongX, top, face) {
  SEATS.push({ x, z, len, alongX, top, floor: top - 0.45, face: new THREE.Vector2(face[0], face[1]) });
}
// Béton brut des bancs : le béton des murs, sans les joints des plaques.
await bootYield();
let _benchMat = null;
await bootYield();
const benchMat = () => (_benchMat ??= new THREE.MeshStandardMaterial({ map: hallConcrete.map, normalMap: hallConcrete.normalMap, roughnessMap: hallConcrete.roughnessMap, color: hallConcrete.color.clone(), roughness: 1 }));
// Un banc : un simple parallélépipède de béton (2,6 × 0,45 × 0,62 m).
function concreteBench(x, y, z, len, alongX, face) {
  const w = alongX ? len : 0.62, d = alongX ? 0.62 : len;
  const m = new THREE.Mesh(worldUVs(new THREE.BoxGeometry(w, 0.45, d), w, 0.45, d), benchMat());
  m.position.set(x, y + 0.225, z); m.castShadow = m.receiveShadow = true;
  scene.add(m);
  HALL_OBSTACLES.push([x - w / 2, x + w / 2, z - d / 2, z + d / 2, y + 0.45]);
  addSeat(x, z, len, alongX, y + 0.45, face);
  return m;
}
// (Le long banc de pierre a été retiré : un seul banc, face à Dondotto.)
// Extension du balcon, au milieu de l'avant : une avancée de béton ouverte
// sur le ciel et les îles, où la boule du temps repose sur un autel. Le
// bassin s'ouvre au milieu pour y mener.
await bootYield();
const BAL_EXT = (() => { const z1 = HALL.north + HALL.wallT + TERRACE.depth; return { x0: -1.7, x1: 1.7, z0: z1 - 0.02, z1: z1 + 2.8 }; })();
await bootYield();
// ---- Le temps : un socle et une boule, sur l'extension du balcon ----
// Un bloc de béton brut — avec ses imperfections et une fine craquelure d'où
// sortent, très discrètement, quelques feuilles et un peu de mousse — et de
// petits repères verticaux, sans rien d'écrit. Au-dessus, une boule de laiton
// lévite : le jour avance de gauche (début) à droite (fin), vu du hall.
// Maintenir E (ou le doigt) fait défiler le temps ; la boule suit.
// En fin de journée, à droite, la boule tombe (deux petits rebonds), roule
// vers la gauche en accélérant puis en ralentissant, se cale, et remonte.
await bootYield();
const timeDial = (() => {
  // Au bout de l'extension, face au vide : on la regarde vers +z, les îles
  // derrière. Elle repose sur un autel (voir plus bas).
  const X = 0, Z = BAL_EXT.z1 - 1.05, BASE = 0.5;
  const W = 1.25, H = 0.92, D = 0.32;
  const g = new THREE.Group();
  g.position.set(X, BASE - 0.02, Z);
  // L'autel : une estrade mince de béton lisse qui flotte sur une ligne
  // d'ombre, une marche, puis un bloc de béton de coffrage, massif et nu, sur
  // lequel repose la machine. Rien d'autre : la boule, le ciel derrière.
  {
    const dark = new THREE.MeshStandardMaterial({ color: '#2e3134', roughness: 0.45, metalness: 0.55 });
    const add = (w, h, d, y, mat, cast = true) => {
      const m = new THREE.Mesh(worldUVs(new THREE.BoxGeometry(w, h, d), w, h, d), mat);
      m.position.set(X, y + h / 2, Z); m.castShadow = cast; m.receiveShadow = true;
      scene.add(m);
    };
    add(2.9, 0.05, 1.9, -0.02, dark, false);       // ligne d'ombre
    add(3.0, 0.08, 2.0, 0.03, hallFloorMat);        // estrade
    add(2.2, 0.06, 1.3, 0.11, dark, false);         // retrait
    add(2.3, 0.33, 1.4, 0.17, hallConcrete);        // l'autel
  }
  scene.add(g);
  // Le béton des murs (sans les joints des plaques : un bloc d'un seul coulage).
  const blockMat = new THREE.MeshStandardMaterial({ map: hallConcrete.map, normalMap: hallConcrete.normalMap, roughnessMap: hallConcrete.roughnessMap, color: hallConcrete.color.clone(), roughness: 1, normalScale: new THREE.Vector2(1.1, 1.1) });
  const block = new THREE.Mesh(worldUVs(new THREE.BoxGeometry(W, H, D), W, H, D), blockMat);
  block.position.y = H / 2; block.castShadow = block.receiveShadow = true;
  g.add(block);
  // Le visiteur regarde vers +z : sa gauche est +x. Début du jour à gauche.
  const PAD = 0.08, span = W - PAD * 2;
  const xAt = (h) => W / 2 - PAD - Math.min(24, Math.max(0, h)) / 24 * span;
  const tickMat = new THREE.MeshStandardMaterial({ color: '#2a2b29', roughness: 1 });
  for (let h = 0; h <= 24; h += 3) {
    const long = h % 6 === 0 && h % 24 !== 0;
    const tk = new THREE.Mesh(new THREE.BoxGeometry(0.006, long ? 0.07 : 0.04, 0.004), tickMat);
    tk.position.set(xAt(h), H - 0.03 - (long ? 0.035 : 0.02), -D / 2 - 0.002);
    g.add(tk);
  }
  // Une craquelure sur la face avant (dessinée, à peine en creux).
  {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const x = c.getContext('2d');
    x.lineCap = 'round'; x.lineJoin = 'round';
    const crack = (x0, y0, ang, len, w) => {
      let px = x0, py = y0;
      x.beginPath(); x.moveTo(px, py);
      for (let i = 0; i < 9 && len > 0; i++) {
        ang += (Math.random() - 0.5) * 0.9; const st = len / (9 - i) * (0.7 + Math.random() * 0.6);
        px += Math.cos(ang) * st; py += Math.sin(ang) * st; len -= st; x.lineTo(px, py);
        if (Math.random() < 0.25 && w > 1.2) crack(px, py, ang + (Math.random() < 0.5 ? 0.9 : -0.9), len * 0.5, w * 0.55);
      }
      x.strokeStyle = 'rgba(18,17,15,0.85)'; x.lineWidth = w; x.stroke();
    };
    crack(150, 6, Math.PI / 2 + 0.25, 210, 3.2);
    const tex = new THREE.CanvasTexture(c);
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.42), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2 }));
    decal.position.set(-0.28, H * 0.42, -D / 2 - 0.001); decal.rotation.y = Math.PI;
    g.add(decal);
    // Quelques petites feuilles en cœur (comme les lianes du domaine PLANTES)
    // et un peu de mousse au pied de la fissure : très léger.
    const lc = document.createElement('canvas'); lc.width = lc.height = 64;
    const lx = lc.getContext('2d');
    lx.fillStyle = '#ffffff'; lx.beginPath(); lx.moveTo(32, 60);
    lx.bezierCurveTo(4, 40, 4, 10, 32, 20); lx.bezierCurveTo(60, 10, 60, 40, 32, 60); lx.fill();
    const leafTex = new THREE.CanvasTexture(lc);
    const leafGeo = new THREE.PlaneGeometry(0.045, 0.045);
    const leafCols = ['#4f6b2f', '#5d7a35', '#6b8a3c', '#43602a'];
    const base = new THREE.Vector3(-0.31, H * 0.42 - 0.19, -D / 2 - 0.006);
    for (let i = 0; i < 7; i++) {
      const leaf = new THREE.Mesh(leafGeo, new THREE.MeshStandardMaterial({ color: leafCols[i % 4], alphaMap: leafTex, transparent: true, side: THREE.DoubleSide, roughness: 0.8 }));
      leaf.position.copy(base).add(new THREE.Vector3((Math.random() - 0.5) * 0.08, Math.random() * 0.1, -Math.random() * 0.03));
      leaf.rotation.set(-0.4 - Math.random() * 0.6, Math.PI + (Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.5);
      leaf.scale.setScalar(0.7 + Math.random() * 0.6);
      g.add(leaf);
    }
    const moss = new THREE.MeshStandardMaterial({ color: '#56703a', roughness: 1 });
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), moss);
      m.scale.set(1.4, 0.6, 0.8);
      m.position.copy(base).add(new THREE.Vector3((Math.random() - 0.5) * 0.06, -0.02 + Math.random() * 0.04, 0.004));
      g.add(m);
    }
  }
  // La boule de laiton (un soupçon d'éclat quand on la tient).
  const R = 0.05;
  const ballMat = new THREE.MeshStandardMaterial({ color: '#c49a52', metalness: 1, roughness: 0.2, emissive: '#ffb86b', emissiveIntensity: 0 });
  const ball = new THREE.Mesh(new THREE.SphereGeometry(R, 40, 20), ballMat);
  ball.castShadow = true;
  g.add(ball);
  const LEV = H + 0.16, REST = H + R;
  HALL_OBSTACLES.push([X - 1.5, X + 1.5, Z - 1.0, Z + 1.0, 0.11], [X - 1.15, X + 1.15, Z - 0.7, Z + 0.7, BASE + H + 0.05]);
  // Retour en fin de journée : chute et rebonds, roulade (ressort à peine
  // sous-amorti : départ lent, accélération, léger dépassement, calage), montée.
  const bounceY = (t) => (t < 0.42 ? 1 - (t / 0.42) ** 2 : t < 0.66 ? 0.16 * 4 * ((t - 0.42) / 0.24) * (1 - (t - 0.42) / 0.24) : t < 0.8 ? 0.045 * 4 * ((t - 0.66) / 0.14) * (1 - (t - 0.66) / 0.14) : 0);
  let prevH = null, back = null, t = 0, bx = xAt(0), bob = 1;
  return {
    pos: new THREE.Vector3(X, BASE + 0.95, Z),
    setHour(h, held, dt = 0.016) {
      t += dt;
      if (prevH !== null && prevH > 20 && h < 4) back = { phase: 'drop', t: 0, x0: bx, v: 0 };
      prevH = h;
      ballMat.emissiveIntensity += ((held ? 0.35 : 0) - ballMat.emissiveIntensity) * Math.min(1, dt * 8);
      if (back) {
        back.t += dt;
        if (back.phase === 'drop') {
          ball.position.set(bx, REST + (LEV - REST) * bounceY(back.t), 0);
          if (back.t > 0.85) { back.phase = 'roll'; back.t = 0; }
        } else if (back.phase === 'roll') {
          // Ressort vers le début du jour : x'' = k(cible − x) − c·x'.
          const target = xAt(h), k = 5.5, c = 2 * Math.sqrt(k) * 0.82;
          back.v += (k * (target - bx) - c * back.v) * dt;
          bx += back.v * dt;
          ball.position.set(bx, REST, 0);
          ball.rotation.z = -(bx - back.x0) / R; // elle roule vraiment
          if (back.t > 1 && Math.abs(target - bx) < 0.002 && Math.abs(back.v) < 0.01) { back.phase = 'rise'; back.t = 0; }
        } else {
          const k = Math.min(1, back.t / 1.2), e = k * k * (3 - 2 * k);
          ball.position.set(bx, REST + (LEV - REST) * e, 0);
          if (k >= 1) { back = null; bob = 0; }
        }
        return;
      }
      // Lévitation : la boule suit l'heure ; le souffle vertical revient en douceur.
      bob = Math.min(1, bob + dt * 0.5);
      bx += (xAt(h) - bx) * Math.min(1, dt * (held ? 18 : 4));
      ball.position.set(bx, LEV + Math.sin(t * 1.6) * 0.012 * bob, 0);
      ball.rotation.y += dt * 0.25;
    },
  };
})();
await bootYield();
await bootYield();
const PX = CHANNEL.ix1 - 0.9;
await bootYield();
{
  // Warm wash at the foot of the side walls, just above the water.
  const gc = document.createElement('canvas'); await bootYield(); gc.width = 8; await bootYield(); gc.height = 128;
  await bootYield();
  const x2 = gc.getContext('2d'); await bootYield(); const gr = x2.createLinearGradient(0, 128, 0, 0);
  await bootYield();
  gr.addColorStop(0, 'rgba(255,214,160,0.85)'); await bootYield(); gr.addColorStop(0.35, 'rgba(255,214,160,0.22)'); await bootYield(); gr.addColorStop(1, 'rgba(255,214,160,0)');
  await bootYield();
  x2.fillStyle = gr; await bootYield(); x2.fillRect(0, 0, 8, 128);
  await bootYield();
  const tex = new THREE.CanvasTexture(gc); await bootYield(); tex.colorSpace = THREE.SRGBColorSpace;
  await bootYield();
  const gm = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  // Deux pans par mur, interrompus à l'ouverture des couloirs : d'un seul
  // tenant, le pan passait devant l'ouverture comme une vitre (traversable).
  await bootYield();
  const za = HALL.doorZ + 0.4, zb = HALL.north - 0.4;
  await bootYield();
  for (const sx of [-1, 1]) {
    for (const [z0, z1] of [[za, CORR.z0], [CORR.z1, zb]]) {
      if (z1 - z0 < 0.2) continue;
      const w = new THREE.Mesh(new THREE.PlaneGeometry(z1 - z0, 1.4), gm);
      w.rotation.y = -sx * Math.PI / 2;
      w.position.set(sx * (HALL.x - 0.02), CANAL_WATER_Y + 0.7, (z0 + z1) / 2);
      w.renderOrder = 2;
      scene.add(w);
    }
  }
}
await bootYield();

// (Anciennes fissures en lignes vertes : remplacées par les fissures moussues
// du sol, dessinées dans le béton — voir beton.js et buildCrackMoss.)

// (Les deux petites touffes vertes dans le béton sont retirées.)

// (Les plantes basses du bord du canal sont retirées : seulement la mousse.)

// Hanging vines (pothos-like) from the light-well frames: mostly short,
// a few longer strands, swaying very slightly. Instanced heart leaves.
// And the planted roof: a moss lip and leafy tufts along the top edge of
// each well, seen in silhouette against the sky from inside.
await bootYield();
const vineUniforms = { uTime: { value: 0 } };
await bootYield();
let vineKit = null; // shared heart-leaf geometry + swaying material
{
  const heart = new THREE.Shape();
  await bootYield();
  heart.moveTo(0, 0);
  await bootYield();
  heart.bezierCurveTo(0.55, 0.05, 0.62, -0.55, 0, -1.0);
  await bootYield();
  heart.bezierCurveTo(-0.62, -0.55, -0.55, 0.05, 0, 0);
  await bootYield();
  const heartGeo = new THREE.ShapeGeometry(heart, 6);
  await bootYield();
  {
    // Slight cup along the midrib so the leaves catch light.
    const p = heartGeo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, Math.abs(p.getX(i)) * 0.25 - p.getY(i) * 0.08);
    heartGeo.computeVertexNormals();
  }
  await bootYield();
  const vineMat = new THREE.MeshStandardMaterial({ color: '#6f9a48', roughness: 0.55, side: THREE.DoubleSide });
  await bootYield();
  vineMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = vineUniforms.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nattribute vec2 aVine;')
      .replace('#include <project_vertex>', [
        'vec4 mvPosition = vec4( transformed, 1.0 );',
        '#ifdef USE_INSTANCING',
        'mvPosition = instanceMatrix * mvPosition;',
        '#endif',
        'float vineD = pow( aVine.x, 1.4 );',
        'mvPosition.x += sin( uTime * 0.55 + aVine.y ) * 0.045 * vineD;',
        'mvPosition.z += cos( uTime * 0.41 + aVine.y * 1.3 ) * 0.03 * vineD;',
        'mvPosition = modelViewMatrix * mvPosition;',
        'gl_Position = projectionMatrix * mvPosition;',
      ].join('\n'));
  };
  await bootYield();
  vineMat.customProgramCacheKey = () => 'inga-vine';
  await bootYield();
  vineKit = { heartGeo, vineMat };
  await bootYield();
  const mats = [];
  await bootYield();
  const vine = [];
  await bootYield();
  const col = [];
  await bootYield();
  const d = new THREE.Object3D();

  // (Les anciennes lianes des fentes sont remplacées par les plantes
  // suspendues qui poussent : voir HANG_ANCHORS.)
  // Roof planting: tufts of upright leaves along each well's top edges.
  await bootYield();
  const roofY = HALL.wallTop + ceilT;
  await bootYield();
  const roofDX = 0, roofDZ = 0; // reveals are vertical: top edge sits right above the bottom one
  await bootYield();
  const lipGeos = [];
  await bootYield();
  for (const [bx0, bz0, bx1, bz1] of sunBars) {
    // Four edges: [start x, start z, end x, end z, outward x, outward z]
    const edges = [
      [bx0, bz0, bx1, bz0, 0, -1], [bx0, bz1, bx1, bz1, 0, 1],
      [bx0, bz0, bx0, bz1, -1, 0], [bx1, bz0, bx1, bz1, 1, 0],
    ];
    for (const [ax0, az0, ax1, az1, ox, oz] of edges) {
      const len = Math.hypot(ax1 - ax0, az1 - az0) + 0.3;
      // Moss lip: a lumpy rounded bead along the edge, slightly overhanging.
      const lip = new THREE.CylinderGeometry(0.16, 0.16, len, 10, Math.max(4, Math.round(len * (LITE ? 2 : 4))), false);
      lip.rotateZ(Math.PI / 2);
      const p = lip.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const lx = p.getX(i);
        const r = 0.75 + 0.5 * rockFbm(lx * 1.3 + ax0 + az0, p.getY(i) * 3 + p.getZ(i) * 3);
        p.setY(i, p.getY(i) * r * 0.7);
        p.setZ(i, p.getZ(i) * r);
      }
      if (ox !== 0) lip.rotateY(Math.PI / 2);
      lip.translate((ax0 + ax1) / 2 + roofDX + ox * 0.06, roofY + 0.04, (az0 + az1) / 2 + roofDZ + oz * 0.06);
      lipGeos.push(lip);
      const tufts = Math.max(1, Math.round(len / (LITE ? 1.6 : 1.0)));
      for (let k = 0; k < tufts; k++) {
        const u = Math.random();
        const tx = ax0 + (ax1 - ax0) * u + roofDX + ox * (0.05 + Math.random() * 0.25);
        const tz = az0 + (az1 - az0) * u + roofDZ + oz * (0.05 + Math.random() * 0.25);
        const leaves = 4 + ((Math.random() * 4) | 0);
        for (let i = 0; i < leaves; i++) {
          // Upright leaves (tip up), leaning out over the opening.
          d.position.set(tx + (Math.random() - 0.5) * 0.2, roofY + 0.05, tz + (Math.random() - 0.5) * 0.2);
          d.rotation.set(Math.PI + (Math.random() - 0.5) * 0.9 - (oz || ox) * 0.5, Math.random() * 6.28, 0, 'YXZ');
          d.scale.setScalar(0.18 + Math.random() * 0.22);
          d.updateMatrix();
          mats.push(d.matrix.clone());
          vine.push(0, 0);
          col.push(0.6 + Math.random() * 0.35);
        }
      }
    }
  }
  await bootYield();
  const lipMesh = new THREE.Mesh(mergeGeometries(lipGeos), new THREE.MeshStandardMaterial({ color: '#4f6a31', roughness: 1 }));
  await bootYield();
  lipMesh.castShadow = true;
  await bootYield();
  lipMesh.receiveShadow = true;
  await bootYield();
  scene.add(lipMesh);
  await bootYield();
  const im = new THREE.InstancedMesh(heartGeo, vineMat, mats.length);
  await bootYield();
  const tmp = new THREE.Color();
  await bootYield();
  for (let i = 0; i < mats.length; i++) {
    im.setMatrixAt(i, mats[i]);
    im.setColorAt(i, tmp.setScalar(col[i]));
  }
  await bootYield();
  im.geometry = heartGeo.clone();
  await bootYield();
  im.geometry.setAttribute('aVine', new THREE.InstancedBufferAttribute(new Float32Array(vine), 2));
  await bootYield();
  im.castShadow = !LITE;
  await bootYield();
  im.receiveShadow = true;
  await bootYield();
  im.frustumCulled = false;
  await bootYield();
  scene.add(im);
  await bootYield();
  cullByZone(im, 4, 0.8);
}

await bootYield();

await bootYield();
// (Plus de fougères dans la galerie : seulement la mousse.)


await bootYield();
// ---- Les œuvres (catalogue : src/oeuvres.json) ----------------------------
// Chaque tableau est une toile tendue à sa vraie taille : la photo redressée
// sur la face, la peinture qui tourne sur la tranche (les bords de l'image
// étirés sur l'épaisseur du châssis, comme une vraie toile), le dos en lin
// sombre. Une carte de relief tirée des détails de la photo fait accrocher
// la lumière des spots aux empâtements et aux traits de couteau ; la
// peinture est un peu satinée, le reflet glisse quand on se déplace.
// Images : public/assets/oeuvres/<id>/couleur.jpg et relief.jpg.
const works = [];
await bootYield();
const OEUVRES = oeuvresData.oeuvres || [];
await bootYield();
const artTexLoader = new THREE.TextureLoader();
await bootYield();
const artAniso = renderer.capabilities.getMaxAnisotropy(); // net même vu de biais
await bootYield();
const artBackMat = new THREE.MeshStandardMaterial({ color: '#3a352d', roughness: 0.95 });
await bootYield();
const artPieces = [];
// Les toiles doivent paraître telles qu'elles sont : le rendu cinéma (ACES)
// et les spots chauds poussaient les couleurs (trop vives, un peu jaunes).
// Lumière propre faible, et la saturation de la photo légèrement retenue
// avant l'éclairage pour compenser la courbe ACES.
const ART_SELF = 0.1;
function artTrue(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb = mix( vec3( dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) ), diffuseColor.rgb, 0.84 );')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance = mix( vec3( dot( totalEmissiveRadiance, vec3( 0.2126, 0.7152, 0.0722 ) ) ), totalEmissiveRadiance, 0.84 );');
  };
  mat.customProgramCacheKey = () => 'inga-art-true';
  return mat;
}
const artLoads = []; // l'écran de chargement attend les œuvres
function hangPainting(o) {
  // Taille dans la galerie : dimensions réelles × échelle d'accrochage (les
  // murs font 7,4 m de haut ; à taille réelle les toiles s'y perdaient).
  const k = o.hauteur_m ? o.hauteur_m / (o.hauteur_cm / 100) : o.echelle ?? oeuvresData.echelle ?? 1;
  const w = o.largeur_cm / 100 * k, h = o.hauteur_cm / 100 * k, d = (o.epaisseur_cm || 3.5) / 100 * Math.sqrt(k);
  const side = o.mur === 'ouest' ? -1 : 1; // +1 : mur est (x > 0)
  const geo = new THREE.BoxGeometry(w, h, d);
  // Tranches : une fine bande du bord de l'image étirée sur l'épaisseur.
  const uv = geo.attributes.uv, eu = Math.min(0.03, d / w), ev = Math.min(0.03, d / h);
  const band = (face, f) => { for (let k = 0; k < 4; k++) { const i = face * 4 + k; const [u, v] = f(uv.getX(i), uv.getY(i)); uv.setXY(i, u, v); } };
  band(0, (u, v) => [1 - eu * (1 - u), v]); // droite
  band(1, (u, v) => [eu * u, v]); // gauche
  band(2, (u, v) => [u, 1 - ev * (1 - v)]); // dessus
  band(3, (u, v) => [u, ev * v]); // dessous
  const mat = new THREE.MeshStandardMaterial({ color: '#8d8a82', roughness: 0.72, metalness: 0 });
  artTrue(mat);
  const base = import.meta.env.BASE_URL + 'assets/oeuvres/' + o.id + '/';
  // LÉGER (téléphones, iPhone) : images allégées (1 536 px), pas de cartes de
  // brillance ni d'ombre — la mémoire d'un téléphone ne tiendrait pas les
  // versions pleine définition de toutes les toiles.
  const lite = QUALITY === 'low', sfx = lite ? '-m' : '';
  artLoads.push(new Promise((done) => artTexLoader.load(base + 'couleur' + sfx + '.jpg', (t) => {
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = artAniso;
    mat.map = t; mat.color.set('#ffffff');
    // Un peu de lumière propre à la toile : ses couleurs restent celles de
    // la photo quelle que soit l'heure (le mur dans l'ombre, le rendu
    // cinéma, assombrissaient et brunissaient les tableaux).
    mat.emissiveMap = t; mat.emissive.set('#ffffff'); mat.emissiveIntensity = ART_SELF;
    mat.needsUpdate = true;
    done();
  }, undefined, done)));
  if ((o.relief ?? 1) > 0) artLoads.push(new Promise((done) => artTexLoader.load(base + 'relief' + sfx + '.jpg', (t) => {
    t.anisotropy = artAniso;
    mat.normalMap = t; mat.normalScale.set(1.15 * o.relief, 1.15 * o.relief); mat.needsUpdate = true;
    done();
  }, undefined, done)));
  // Creux de la matière : ombre ambiante (les reliefs se détachent).
  if (!lite) artTexLoader.load(base + 'ombre.jpg', (t) => { mat.aoMap = t; mat.aoMapIntensity = 1; mat.needsUpdate = true; }, undefined, () => {});
  // Brillance : les crêtes de peinture un peu satinées, les creux mats.
  if (!lite) artTexLoader.load(base + 'brillance.jpg', (t) => { mat.roughnessMap = t; mat.roughness = 1; mat.needsUpdate = true; }, undefined, () => {});
  const mesh = new THREE.Mesh(geo, [mat, mat, mat, mat, mat, artBackMat]);
  mesh.castShadow = true; mesh.receiveShadow = true;
  // Accrochée à 1,5 cm du mur (l'ombre portée la décolle).
  const x = side * (HALL.x - d / 2 - 0.015);
  // Centre à 1,55 m (hauteur des musées), relevé pour les grands formats :
  // le bas de la toile reste à 45 cm du sol au moins.
  const cy = Math.max(o.centre ?? 1.55, h / 2 + 0.45);
  mesh.position.set(x, cy, o.z);
  mesh.rotation.y = side === 1 ? -Math.PI / 2 : Math.PI / 2;
  scene.add(mesh);
  artPieces.push({ o, mesh, w, h, side });
  const meta = [o.annee, o.technique, `${String(o.largeur_cm).replace('.', ',')} × ${String(o.hauteur_cm).replace('.', ',')} cm`].filter(Boolean).join(' · ');
  works.push({ name: o.titre || 'Sans titre', desc: o.texte || '', meta, o, w, h, center: mesh.position.clone(), normal: new THREE.Vector3(-side, 0, 0), pos: new THREE.Vector3(x - side * 0.3, Math.min(cy, 1.6) - 0.2, o.z) });
}
await bootYield();
for (const o of OEUVRES) if (o.mur === 'est' || o.mur === 'ouest') hangPainting(o);
// (Pas de touffes scannées : le modèle « moss_01 » ressemblait à des
// feuilles de fougère. Seule la mousse de la galerie, en relief.)
// Sous chaque œuvre au mur, le sol s'avance : une plateforme de béton, de
// plain-pied et aussi large que l'œuvre, passe au-dessus du canal jusqu'au
// mur (l'eau continue dessous). On vient tout près de la toile.
for (const p of artPieces) {
  const bw = Math.max(2.4, p.w + 0.6), z = p.mesh.position.z;
  const x0 = p.side > 0 ? CHANNEL.ix1 - 0.05 : CHANNEL.x0 + 0.02, x1 = p.side > 0 ? CHANNEL.x1 - 0.02 : CHANNEL.ix0 + 0.05;
  const T = 0.22;
  box(x1 - x0, T, bw, (x0 + x1) / 2, -T / 2, z, hallFloorMat);
  box(x1 - x0 - 0.06, 0.03, bw - 0.06, (x0 + x1) / 2, -T - 0.015, z, bedMat, false); // dessous sombre (joint d'ombre)
  BRIDGE_DECKS.push([x0, x1, z - bw / 2, z + bw / 2, 0]);
}

await bootYield();
// ---- Spots des œuvres ----
// Projecteurs au plafond, chacun visant une œuvre depuis 2,6 m du mur : une
// lumière artificielle chaude (3000 K), au faisceau à bord très doux
// (pénombre 0,8), décroissance physique — elle lave le béton autour du
// tableau et éclaire la toile sans tache ni bord dur, de jour comme de nuit.
// Les matériaux des œuvres sont mats (rugosité ~0,9) : la lumière s'y pose
// comme sur une vraie photo tirée sur papier ou une toile.
await bootYield();
const artLights = new THREE.Group();
await bootYield();
scene.add(artLights);
await bootYield();
const artSpots = [];
await bootYield();
{
  const housingMat = new THREE.MeshStandardMaterial({ color: '#1e1f1e', metalness: 0.7, roughness: 0.45 });
  await bootYield();
  const housingGeo = new THREE.CylinderGeometry(0.06, 0.075, 0.2, 20).rotateX(Math.PI / 2);
  await bootYield();
  const spot = (tx, ty, tz, side, halfSize, off = 2.6, multi = false) => {
    const from = new THREE.Vector3(tx - side * off, HALL.wallTop - 0.45, tz);
    const target = new THREE.Vector3(tx, ty, tz);
    const d = from.distanceTo(target);
    const sp = new THREE.SpotLight('#fff0e0', 0, 0, Math.min(0.75, Math.atan(halfSize / d) * 1.25), 0.82, 2); // blanc chaud de musée (~3500 K)
    sp.position.copy(from);
    sp.target.position.copy(target);
    artLights.add(sp, sp.target);
    const housing = new THREE.Mesh(housingGeo, housingMat);
    housing.position.copy(from);
    housing.lookAt(target);
    artLights.add(housing);
    artSpots.push({ light: sp, base: multi ? 0.75 : 1 });
  };
  await bootYield();
  // Un spot par tableau, faisceau un peu plus large que la toile : la
  // lumière la couvre entière et lave doucement le béton autour.
  // Les grands formats ont plusieurs spots répartis sur leur largeur.
  for (const p of artPieces) {
    const n = Math.max(1, Math.round(p.w / 2.6)), seg = p.w / n;
    for (let i = 0; i < n; i++) spot(p.mesh.position.x, p.mesh.position.y, p.mesh.position.z - p.w / 2 + seg * (i + 0.5), p.side, Math.max(seg, p.h) * 0.62 + 0.25, p.h > 3 ? 3.6 : 2.6, n > 1);
  }
  await bootYield();
  if (LITE) for (const a of artSpots) a.base = 1.35; // moins de spots : un peu plus forts
}

await bootYield();
// ---- Les salles au bout des couloirs -----------------------------------------
// Deux salles dans l'esprit de la galerie : mêmes bétons, même sol qui
// reflète, une lueur chaude au pied des murs, le plafond fendu de lumière,
// une baie vitrée sur tout le mur du fond (au bord de l'île, face au vide),
// de l'eau et de la mousse. De grandes dalles de béton verticales portent les
// œuvres ; on tourne autour.
// - Ouest, la salle papier : cinq dalles en quinconce qui mènent à la baie,
//   un miroir d'eau tout le long de la baie, un jardin de mousse qui s'y
//   déverse, un banc tourné vers le ciel.
// - Est, la seconde salle : plus haute, un bassin carré au centre, cerné de
//   mousse, quatre dalles autour.
// Les œuvres du catalogue marquées « salle-papier » / « salle-2 » s'y
// accrochent dans l'ordre ; les dalles vides attendent les suivantes.
function buildRoom(R, opt) {
  const { sx, X0, X1, Z0, Z1, H, T, cx, cz } = R;
  const W = X1 - X0, D = Z1 - Z0;
  // Repère de la salle : u = distance depuis le mur d'entrée (côté couloir),
  // v = z − cz. Le mur d'entrée est en X1 (salle ouest) ou X0 (salle est).
  const near = sx < 0 ? X1 : X0, far = sx < 0 ? X0 : X1;
  const wx = (u) => near + sx * u;
  // Le sol (et sa dalle de fondation), troués là où il y a un bassin.
  // Trous dans le sol : le bassin, et la rigole qui l'amène depuis la porte
  // (le ruisseau du couloir continue jusque dans le bassin).
  const holes = [];
  if (opt.pool) holes.push(opt.pool.rect); // [x0, x1, z0, z1]
  let runnel = null;
  if (opt.pool) {
    const [p0, p1] = opt.pool.rect, rz0 = CORR.z1 - CORR.stream, rz1 = CORR.z1;
    runnel = sx < 0 ? [p1 - 0.05, near + T + 0.01, rz0, rz1] : [near - T - 0.01, p0 + 0.05, rz0, rz1];
    holes.push(runnel);
  }
  // Un rectangle moins des trous (balayage en x) : des boîtes, sans recouvrement.
  const slabMinus = (y, h, mat, shadow, grow = 0) => {
    const a0 = X0 - grow, a1 = X1 + grow, b0 = Z0 - grow, b1 = Z1 + grow, out = [];
    const xs = [...new Set([a0, a1, ...holes.flatMap(([h0, h1]) => [Math.max(a0, Math.min(a1, h0)), Math.max(a0, Math.min(a1, h1))])])].sort((u, v) => u - v);
    for (let i = 0; i < xs.length - 1; i++) {
      const x0 = xs[i], x1 = xs[i + 1], xc = (x0 + x1) / 2;
      if (x1 - x0 < 1e-3) continue;
      const cuts = holes.filter(([h0, h1]) => xc > h0 && xc < h1).map(([, , k0, k1]) => [Math.max(b0, k0), Math.min(b1, k1)]).sort((u, v) => u[0] - v[0]);
      let z = b0;
      for (const [k0, k1] of [...cuts, [b1, b1]]) { if (k0 - z > 1e-3) out.push(box(x1 - x0, h, k0 - z, xc, y, (z + k0) / 2, mat, shadow)); z = Math.max(z, k1); }
    }
    return out;
  };
  for (const f of slabMinus(-0.125, 0.25, hallFloorMat, false)) ssrSelects.push(f); // le sol reflète comme celui de la galerie
  slabMinus(-0.95, 1.7, hallConcrete, false, T);
  // Murs nord et sud, mur d'entrée (porte du couloir).
  box(W + T * 2, H + 1.4, T, cx, (H - 1.4) / 2, Z0 - T / 2, hallConcrete);
  box(W + T * 2, H + 1.4, T, cx, (H - 1.4) / 2, Z1 + T / 2, hallConcrete);
  const xw = sx < 0 ? X1 + T / 2 : X0 - T / 2;
  box(T, H + 1.4, CORR.z0 - Z0, xw, (H - 1.4) / 2, (Z0 + CORR.z0) / 2, hallConcrete);
  box(T, H + 1.4, Z1 - CORR.z1, xw, (H - 1.4) / 2, (CORR.z1 + Z1) / 2, hallConcrete);
  box(T, H - PAPER_DOOR_H, CORR.w, xw, (PAPER_DOOR_H + H) / 2, CORR.zc, hallConcrete);
  // Le toit, fendu de lumière dans la longueur (sens x).
  {
    const slit = 0.16, cuts = opt.slits.map((f) => Z0 + D * f);
    let zPrev = Z0 - T;
    for (const zc of [...cuts, Z1 + T + slit / 2]) { const z0 = zPrev, z1 = zc - slit / 2; if (z1 > z0) box(W + T * 2, 0.3, z1 - z0, cx, H + 0.15, (z0 + z1) / 2, hallConcrete); zPrev = zc + slit / 2; }
    // Du lierre retombe des fentes, le long des murs (jamais au milieu du passage).
    for (const zc of cuts) for (let k = 0; k < opt.ivy; k++) {
      const u = 1.5 + Math.random() * (W - 3);
      if (Math.abs(zc - cz) < D * 0.2 && Math.random() < 0.6) continue;
      HANG_ANCHORS.push({ x: wx(u), z: zc, y: H, width: 0.8 + Math.random() * 1.0, len: 0.6 + Math.random() * 0.9, dens: 0.75 + Math.random() * 0.3, grown: true });
    }
  }
  // La baie (mur du fond) : verre du sol au plafond, montants d'acier, seuil.
  {
    const glassMat = new THREE.MeshStandardMaterial({ color: '#c4d0d4', transparent: true, opacity: 0.08, roughness: 0.04, depthWrite: false, side: THREE.DoubleSide });
    const steelMat = new THREE.MeshStandardMaterial({ color: '#2e3134', roughness: 0.4, metalness: 0.55 });
    const gx = far + sx * 0.1;
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(D, H), glassMat);
    pane.rotation.y = Math.PI / 2; pane.position.set(gx, H / 2, cz); pane.renderOrder = 2;
    scene.add(pane);
    box(T, 1.4, D + T * 2, far + sx * T / 2, -0.7, cz, hallConcrete);
    const bars = [], nb = Math.round(D / 3.6);
    for (let i = 0; i <= nb; i++) bars.push(new THREE.BoxGeometry(0.16, H, 0.06).translate(gx, H / 2, Z0 + D * i / nb));
    bars.push(new THREE.BoxGeometry(0.18, 0.12, D).translate(gx, H - 0.06, cz), new THREE.BoxGeometry(0.18, 0.08, D).translate(gx, 0.04, cz));
    const frame = new THREE.Mesh(mergeGeometries(bars), steelMat);
    frame.castShadow = true; scene.add(frame);
  }
  // La lueur chaude au pied des murs nord et sud (ligne et voile, sans lumière).
  for (const [zz, dir] of [[Z0, 1], [Z1, -1]]) {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.6, 1.3), corrGlow.mat);
    w.position.set(cx, 0.65, zz + dir * 0.02); if (dir < 0) w.rotation.y = Math.PI; w.renderOrder = 2; scene.add(w);
    const ln = new THREE.Mesh(new THREE.BoxGeometry(W - 0.6, 0.02, 0.03), corrGlow.line);
    ln.position.set(cx, 0.012, zz + dir * 0.05); scene.add(ln);
  }
  // L'eau : un bassin au lit de galets, margelle de béton clair.
  if (opt.pool) {
    const [p0, p1, q0, q1] = opt.pool.rect, pw = p1 - p0, pd = q1 - q0, BED = -0.47;
    const bedG = new THREE.PlaneGeometry(pw, pd).rotateX(-Math.PI / 2);
    { const P = bedG.attributes.position, U = bedG.attributes.uv; for (let i = 0; i < P.count; i++) U.setXY(i, (P.getX(i) + (p0 + p1) / 2) * 0.08, (P.getZ(i) + (q0 + q1) / 2) * 0.08); }
    const bed = new THREE.Mesh(bedG, riverBedMat.strip); bed.position.set((p0 + p1) / 2, BED, (q0 + q1) / 2); bed.receiveShadow = true; scene.add(bed);
    const sideMat = hallConcrete;
    const dh = -0.02 - BED;
    box(pw, dh, 0.06, (p0 + p1) / 2, BED + dh / 2, q0 + 0.03, sideMat, false);
    box(pw, dh, 0.06, (p0 + p1) / 2, BED + dh / 2, q1 - 0.03, sideMat, false);
    // (côté porte, la paroi s'ouvre là où arrive la rigole)
    const [, , rz0, rz1] = runnel;
    for (const [xw, isNear] of [[p0 + 0.03, sx > 0], [p1 - 0.03, sx < 0]]) {
      if (!isNear) { box(0.06, dh, pd, xw, BED + dh / 2, (q0 + q1) / 2, sideMat, false); continue; }
      if (rz0 > q0) box(0.06, dh, rz0 - q0, xw, BED + dh / 2, (q0 + rz0) / 2, sideMat, false);
      if (rz1 < q1) box(0.06, dh, q1 - rz1, xw, BED + dh / 2, (rz1 + q1) / 2, sideMat, false);
    }
    // La rigole : lit de galets, parois de béton, la même eau.
    {
      const [r0, r1] = runnel, rl = r1 - r0, rc = (r0 + r1) / 2, rzc = (rz0 + rz1) / 2;
      box(rl, 0.05, rz1 - rz0, rc, BED - 0.025, rzc, riverBedMat.box, false);
      for (const zz of [rz0 - 0.03, rz1 + 0.03]) box(rl, dh, 0.06, rc, BED + dh / 2, zz, sideMat, false);
      const rg = new THREE.PlaneGeometry(rl, rz1 - rz0, Math.ceil(rl), 1).rotateX(-Math.PI / 2);
      { const P = rg.attributes.position, U = rg.attributes.uv; for (let i = 0; i < P.count; i++) U.setXY(i, (P.getX(i) + rc) * 0.08, (P.getZ(i) + rzc) * 0.08); }
      const rw = new THREE.Mesh(rg, canalWaterMat); rw.position.set(rc, CANAL_WATER_Y, rzc); rw.renderOrder = 1; scene.add(rw);
      R.stands.push([r0 - 0.1, r1 + 0.1, rz0 - 0.12, rz1 + 0.12]); // on ne marche pas dans la rigole
    }
    const wg = new THREE.PlaneGeometry(pw, pd).rotateX(-Math.PI / 2);
    { const P = wg.attributes.position, U = wg.attributes.uv; for (let i = 0; i < P.count; i++) U.setXY(i, (P.getX(i) + (p0 + p1) / 2) * 0.08, (P.getZ(i) + (q0 + q1) / 2) * 0.08); }
    const wm = new THREE.Mesh(wg, canalWaterMat);
    wm.position.set((p0 + p1) / 2, CANAL_WATER_Y, (q0 + q1) / 2); wm.renderOrder = 1; scene.add(wm);
    // Quelques galets au fond, amassés contre les bords.
    const n = LITE ? 40 : 110, pm = new THREE.InstancedMesh(stoneGeo, stoneWetMat, n), d = new THREE.Object3D(), c = new THREE.Color();
    const tones = ['#8f8a80', '#a39d92', '#6f6a62', '#7d725f', '#5b5650', '#9b8f7c', '#b3aca0', '#4a4743'];
    for (let i = 0; i < n; i++) {
      const r = Math.random() < 0.12 ? 0.06 + Math.random() * 0.07 : 0.02 + Math.pow(Math.random(), 1.6) * 0.045;
      const e = Math.pow(Math.random(), 2.2) * 0.45, side = (Math.random() * 4) | 0;
      const x = side === 0 ? p0 + 0.08 + e : side === 1 ? p1 - 0.08 - e : p0 + 0.1 + Math.random() * (pw - 0.2);
      const z = side === 2 ? q0 + 0.08 + e : side === 3 ? q1 - 0.08 - e : q0 + 0.1 + Math.random() * (pd - 0.2);
      d.position.set(x, BED + r * 0.25, z); d.rotation.set(0, Math.random() * 6.28, 0);
      d.scale.set(r * (0.8 + Math.random() * 0.6), r * 0.45, r * (0.8 + Math.random() * 0.6)); d.updateMatrix(); pm.setMatrixAt(i, d.matrix);
      c.set(tones[i % tones.length]).offsetHSL(0, 0, (Math.random() - 0.5) * 0.06).multiplyScalar(0.62); pm.setColorAt(i, c);
    }
    pm.receiveShadow = true; scene.add(pm);
    R.stands.push([p0 - 0.15, p1 + 0.15, q0 - 0.15, q1 + 0.15]); // on ne marche pas dans l'eau
  }
  // La mousse : un tapis en relief (même matériau que la galerie), au
  // contour organique, qui vient lécher le bord de l'eau.
  if (opt.moss && hallMossMat) {
    const { x: mx, z: mz, rx, rz, avoid } = opt.moss;
    const step = LITE ? 0.14 : 0.08, nX = Math.ceil(rx * 2 / step), nZ = Math.ceil(rz * 2 / step);
    const fade = (x, z) => {
      const dx = (x - mx) / rx, dz = (z - mz) / rz, a = Math.atan2(dz, dx);
      const edge = 0.78 + 0.22 * rockFbm(Math.cos(a) * 1.7 + mx, Math.sin(a) * 1.7 + mz);
      let f = (edge - Math.hypot(dx, dz)) / 0.18;
      for (const av of [avoid, ...(runnel ? [runnel] : [])]) { if (!av) continue; const [a0, a1, b0, b1] = av; const ox = Math.max(a0 - x, 0, x - a1), oz = Math.max(b0 - z, 0, z - b1); f = Math.min(f, Math.hypot(ox, oz) / 0.18 - 0.3); }
      if (x < X0 + 0.15 || x > X1 - 0.15 || z < Z0 + 0.15 || z > Z1 - 0.15) f = Math.min(f, 0);
      return Math.min(1, f);
    };
    const hAt = (x, z) => { const f = fade(x, z); if (f <= 0) return 0; const t = rockFbm(x * 0.8 + 3, z * 0.8); return (0.03 + 0.09 * t * t + 0.03 * (rockFbm(x * 2.2, z * 2.2 + 9) - 0.5) + 0.01 * (rockFbm(x * 7, z * 7) - 0.5)) * Math.sin(Math.min(1, f) * Math.PI / 2); };
    R.mossH = hAt;
    const pos = [], col = [], uv = [], idx = [], inside = [], c = new THREE.Color(), deep = new THREE.Color(1.35, 0.82, 0.48), bright = new THREE.Color(2.2, 1.3, 0.75);
    for (let j = 0; j <= nZ; j++) for (let i = 0; i <= nX; i++) {
      const x = mx - rx + i * step, z = mz - rz + j * step, h = hAt(x, z);
      inside.push(h > 0.004);
      pos.push(x, h > 0.004 ? h - 0.012 : -0.06, z); uv.push(x * 0.85, z * 0.85);
      c.copy(deep).lerp(bright, rockFbm(x * 0.9, z * 0.9 + 17)).multiplyScalar(3.6 * (0.85 + 0.6 * Math.min(0.15, h)));
      col.push(c.r, c.g, c.b);
    }
    for (let j = 0; j < nZ; j++) for (let i = 0; i < nX; i++) {
      const a = j * (nX + 1) + i, b = a + 1, cc = a + nX + 1, dd = cc + 1;
      if (inside[a] || inside[b] || inside[cc] || inside[dd]) idx.push(a, cc, b, b, cc, dd);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('moss', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3).fill(1), 1));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, hallMossMat); m.receiveShadow = true; m.castShadow = !LITE; scene.add(m);
  }
  // Deux longs bancs de béton dans l'axe de la salle, entre la porte et le
  // bassin, de part et d'autre de la rigole, tournés vers les œuvres.
  R.benches = [];
  for (const [u, v, len, fz] of opt.benches || []) {
    const bx = wx(u), bz = cz + v;
    concreteBench(bx, 0, bz, len, true, [0, fz]);
    R.stands.push([bx - len / 2 - 0.05, bx + len / 2 + 0.05, bz - 0.36, bz + 0.36]);
    R.benches.push({ x: bx, z: bz, len });
  }
  // Les dalles et leurs œuvres.
  const papers = OEUVRES.filter((o) => o.mur === opt.wall);
  const SW = 2.4, SH = 3.0, SD = 0.28;
  opt.slabs.forEach(([u, v, rot], i) => {
    const x = wx(u), z = cz + v;
    const slab = box(SD, SH, SW, x, SH / 2, z, benchMat());
    slab.rotation.y = rot;
    const c = Math.cos(rot), sn = Math.sin(rot), hx = (Math.abs(c) * SD + Math.abs(sn) * SW) / 2 + 0.3, hz = (Math.abs(sn) * SD + Math.abs(c) * SW) / 2 + 0.3;
    R.stands.push([x - hx, x + hx, z - hz, z + hz]);
    const o = papers[i];
    if (!o) return;
    const ph = o.hauteur_m || o.hauteur_cm / 100, pw = ph * o.largeur_cm / o.hauteur_cm;
    const mat = artTrue(new THREE.MeshStandardMaterial({ color: '#8d8a82', roughness: 0.85 }));
    const base = import.meta.env.BASE_URL + 'assets/oeuvres/' + o.id + '/';
    const sfx = QUALITY === 'low' ? '-m' : '';
    artLoads.push(new Promise((done) => artTexLoader.load(base + 'couleur' + sfx + '.jpg', (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = artAniso; mat.map = t; mat.color.set('#ffffff'); mat.emissiveMap = t; mat.emissive.set('#ffffff'); mat.emissiveIntensity = ART_SELF; mat.needsUpdate = true; done(); }, undefined, done)));
    artLoads.push(new Promise((done) => artTexLoader.load(base + 'relief' + sfx + '.jpg', (t) => { t.anisotropy = artAniso; mat.normalMap = t; mat.normalScale.set(0.7, 0.7); mat.needsUpdate = true; done(); }, undefined, done)));
    // La feuille, sur la face de la dalle tournée vers l'entrée, 1,5 cm devant.
    const n = new THREE.Vector3(-sx * c, 0, sx * sn);
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), mat);
    sh.rotation.y = (sx < 0 ? Math.PI / 2 : -Math.PI / 2) + rot;
    sh.position.set(x + n.x * (SD / 2 + 0.015), 1.5, z + n.z * (SD / 2 + 0.015));
    sh.castShadow = true; sh.receiveShadow = true;
    scene.add(sh);
    artPieces.push({ o, mesh: sh, w: pw, h: ph, side: -1, paper: true });
    const sp = new THREE.SpotLight('#fff0e0', 0, 0, 0.5, 0.85, 2);
    sp.position.set(sh.position.x + n.x * 2.4, H - 0.25, sh.position.z + n.z * 2.4); sp.target.position.copy(sh.position);
    scene.add(sp, sp.target);
    artSpots.push({ light: sp, base: 0.55 });
    const meta = [o.annee, o.technique, `${o.largeur_cm} × ${o.hauteur_cm} cm`].filter(Boolean).join(' · ');
    works.push({ name: o.titre || 'Sans titre', desc: o.texte || '', meta, o, w: pw, h: ph, center: sh.position.clone(), normal: n.clone(), pos: sh.position.clone().addScaledVector(n, 1.0).setY(1.4) });
  });
}
await bootYield();
{
  // Salle papier (ouest, 22 × 20 m), sur le modèle de la seconde salle : un
  // bassin carré au centre, cerné d'un anneau de mousse ; cinq dalles autour
  // (deux de part et d'autre de l'entrée, deux vers la baie, une au sud
  // tournée vers le bassin) ; un banc face au bassin.
  const R = PAPER, ps = 4.2, pcx = R.cx + 0.4, pcz = R.cz;
  const rect = [pcx - ps / 2, pcx + ps / 2, pcz - ps / 2, pcz + ps / 2];
  buildRoom(R, {
    wall: 'salle-papier', slits: [0.2, 0.5, 0.8], ivy: 3,
    slabs: [[4.2, -4.8, 0.12], [4.4, 4.6, -0.14], [18.2, -5.2, -0.1], [18.4, 5.0, 0.12], [11.2, -8.6, -Math.PI / 2]],
    pool: { rect },
    moss: { x: pcx, z: pcz, rx: 4.9, rz: 4.6, avoid: rect },
    // (la rigole arrive en z ≈ cz + 1,25 : un banc de chaque côté)
    benches: [[5.0, -0.9, 2.6, -1], [5.0, 3.4, 2.6, 1]],
  });
}
await bootYield();
{
  // Seconde salle (est, 18 × 16 m, plus haute) : un bassin carré au centre,
  // cerné d'un anneau de mousse ; quatre dalles autour ; un banc face au bassin.
  const R = ROOM_E, ps = 3.4, pcx = R.cx + 0.6, pcz = R.cz;
  const rect = [pcx - ps / 2, pcx + ps / 2, pcz - ps / 2, pcz + ps / 2];
  buildRoom(R, {
    wall: 'salle-2', slits: [0.2, 0.5, 0.8], ivy: 3,
    slabs: [[3.6, -4.2, 0.12], [3.8, 4.0, -0.14], [14.2, -4.4, -0.1], [14.0, 4.2, 0.12]],
    pool: { rect },
    moss: { x: pcx, z: pcz, rx: 4.0, rz: 3.8, avoid: rect },
    benches: [[4.6, -0.9, 2.4, -1], [4.6, 3.4, 2.4, 1]],
  });
}

// Rochers moussus (scans Poly Haven « rock_moss_set_02 », CC0) dans les
// jardins de mousse des salles ; un trio de vases de grès sur un socle.
{
  // Salle papier : deux rochers sur l'anneau de mousse, un socle à vases
  // contre le mur nord.
  const R = PAPER, pcx = R.cx + 0.4, pcz = R.cz, rock = (i, x, z, rot, sc, r) => { placeProp('rock_moss_set_02', i, x, 0, z, { rot, scale: sc, sink: 0.06, mossCap: true }); R.stands.push([x - r, x + r, z - r, z + r]); };
  rock(4, pcx - 3.2, pcz + 2.6, 0.6, 0.7, 0.65);
  rock(1, pcx + 3.0, pcz - 2.8, 2.1, 0.55, 0.45);
  const px = R.cx - 1, pz = R.Z1 - 0.6;
  box(1.5, 0.42, 0.5, px, 0.21, pz, benchMat());
  R.stands.push([px - 1.0, px + 1.0, pz - 0.6, pz + 0.6]);
  placeProp('ceramic_vase_03', 0, px - 0.45, 0.42, pz, { rot: 0.5, scale: 1.2 });
  placeProp('ceramic_vase_02', 0, px + 0.1, 0.42, pz - 0.03, { rot: 1.9, scale: 1.2 });
}
{
  const R = ROOM_E, pcx = R.cx + 0.6, pcz = R.cz, rock = (i, x, z, rot, sc, r) => { placeProp('rock_moss_set_02', i, x, 0, z, { rot, scale: sc, sink: 0.06, mossCap: true }); R.stands.push([x - r, x + r, z - r, z + r]); };
  // LE GRAND ROCHER : derrière le bassin, côté baie, sur l'anneau de mousse —
  // bas et long (≈ 4,6 m × 1,5 m), il tient la pièce sans masquer les dalles.
  placeProp('rock_moss_set_02', 4, pcx + 3.5, 0, pcz - 0.4, { rot: 0.35, scale: 2.1, sink: 0.12, hi: true, mossCap: true });
  R.stands.push([pcx + 3.5 - 2.3, pcx + 3.5 + 2.3, pcz - 0.4 - 1.7, pcz - 0.4 + 1.7]);
  rock(0, pcx - 2.6, pcz + 2.3, 3.3, 0.55, 0.4);
  // Le socle aux vases, contre le mur sud.
  const px = R.X0 + 9, pz = R.Z0 + 0.6;
  box(1.5, 0.42, 0.5, px, 0.21, pz, benchMat());
  R.stands.push([px - 1.0, px + 1.0, pz - 0.6, pz + 0.6]);
  placeProp('ceramic_vase_02', 0, px - 0.45, 0.42, pz, { rot: 0.3, scale: 1.2 });
  placeProp('ceramic_vase_04', 0, px + 0.05, 0.42, pz + 0.04, { rot: 2.2, scale: 1.2 });
  placeProp('ceramic_vase_03', 0, px + 0.5, 0.42, pz - 0.02, { rot: 0.1, scale: 1.2 });
}

// ---- Petites roches moussues dans la galerie ----
// Au bord du tapis de mousse (là où il s'amincit), quelques pierres posées,
// à moitié prises dans la mousse ; on peut y monter.
{
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const picks = [];
  for (let k = 0; k < 400 && picks.length < 6; k++) {
    const x = LOUNGE.x0 + 0.8 + rnd() * (LOUNGE.x1 - LOUNGE.x0 - 1.6), z = CHANNEL.iz0 + 2 + rnd() * (CHANNEL.iz1 - CHANNEL.iz0 - 4);
    const h = loungeHeight(x, z);
    if (h < 0.035 || h > 0.12) continue; // le bord du tapis
    if (picks.some(([a, b]) => Math.hypot(a - x, b - z) < 3.2)) continue;
    picks.push([x, z, h]);
  }
  picks.forEach(([x, z, h], k) => {
    const sc = 0.22 + rnd() * 0.22;
    placeProp('rock_moss_set_02', [0, 1, 2, 5, 6, 0][k], x, ROCK_BASE_Y + h, z, { rot: rnd() * 6.28, scale: sc, sink: 0.12, mossCap: true });
    HALL_OBSTACLES.push([x - sc * 0.6, x + sc * 0.6, z - sc * 0.6, z + sc * 0.6, ROCK_BASE_Y + h + sc * 0.45]);
  });
}
// ---- Un livre posé sur un banc : « La promesse de l'aube », Romain Gary (Folio) ----
// Un livre de poche (10,8 × 17,8 cm, ~2,4 cm) : couverture blanche façon
// Folio (auteur, titre, une aube peinte, le petit « folio »), dos titré,
// tranches de pages crème, un signet qui dépasse. Couverture dessinée ici
// (aucune image de l'édition reprise).
{
  const W = 0.108, Hb = 0.178, Tk = 0.024;
  const cnv = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  const serif = (px, w = 400, it = false) => `${it ? 'italic ' : ''}${w} ${px}px Georgia, 'Times New Roman', serif`;
  const front = cnv(540, 890, (g, w, h) => {
    g.fillStyle = '#f7f5ef'; g.fillRect(0, 0, w, h);
    // Une aube : ciel qui pâlit, mer, soleil bas (peint, abstrait).
    const ix = 34, iy = 300, iw = w - 68, ih = 470;
    const sky = g.createLinearGradient(0, iy, 0, iy + ih * 0.62);
    sky.addColorStop(0, '#5f7591'); sky.addColorStop(0.55, '#d9a77c'); sky.addColorStop(1, '#f3d2a2');
    g.fillStyle = sky; g.fillRect(ix, iy, iw, ih * 0.62);
    const sea = g.createLinearGradient(0, iy + ih * 0.62, 0, iy + ih);
    sea.addColorStop(0, '#8d8a86'); sea.addColorStop(1, '#3f4a55');
    g.fillStyle = sea; g.fillRect(ix, iy + ih * 0.62, iw, ih * 0.38);
    const sun = g.createRadialGradient(w * 0.58, iy + ih * 0.6, 4, w * 0.58, iy + ih * 0.6, 90);
    sun.addColorStop(0, 'rgba(255,240,205,1)'); sun.addColorStop(0.25, 'rgba(255,214,150,0.8)'); sun.addColorStop(1, 'rgba(255,200,140,0)');
    g.fillStyle = sun; g.fillRect(ix, iy, iw, ih * 0.62);
    g.fillStyle = 'rgba(255,228,180,0.55)';
    for (let k = 0; k < 18; k++) g.fillRect(w * 0.58 - 40 + Math.sin(k * 7) * 30, iy + ih * 0.64 + k * 9, 30 + (k % 5) * 12, 2);
    // Texte : auteur, titre.
    g.fillStyle = '#1d1d1b'; g.textAlign = 'left';
    g.font = serif(34); g.fillText('Romain Gary', 40, 92);
    g.font = serif(50, 400); g.fillText('La promesse', 40, 172); g.fillText("de l'aube", 40, 228);
    // « folio » en bas, à gauche, discret.
    g.font = serif(30, 400, true); g.fillText('folio', 40, h - 44);
    g.strokeStyle = '#1d1d1b'; g.lineWidth = 2; g.beginPath(); g.moveTo(40, h - 34); g.lineTo(108, h - 34); g.stroke();
  });
  const back = cnv(540, 890, (g, w, h) => {
    g.fillStyle = '#f7f5ef'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#3a3936'; g.font = serif(21);
    const lines = ['« Avec l\'amour maternel, la vie vous fait,', 'à l\'aube, une promesse qu\'elle ne', 'tient jamais. »', '', 'Romain Gary'];
    lines.forEach((l, i) => g.fillText(l, 42, 140 + i * 34));
    g.fillStyle = '#d8d5cc'; g.fillRect(42, h - 150, 160, 80); // code-barres (bloc)
  });
  const spine = cnv(64, 890, (g, w, h) => {
    g.fillStyle = '#f7f5ef'; g.fillRect(0, 0, w, h);
    g.save(); g.translate(w / 2 + 9, 40); g.rotate(Math.PI / 2);
    g.fillStyle = '#1d1d1b'; g.font = serif(26); g.fillText("Romain Gary   La promesse de l'aube", 0, 0);
    g.restore();
    g.font = serif(18, 400, true); g.fillStyle = '#1d1d1b'; g.save(); g.translate(w / 2 + 6, h - 90); g.rotate(Math.PI / 2); g.fillText('folio', 0, 0); g.restore();
  });
  const pages = cnv(64, 512, (g, w, h) => {
    g.fillStyle = '#efe6d2'; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 2) { g.fillStyle = `rgba(120,100,70,${0.05 + Math.random() * 0.08})`; g.fillRect(x, 0, 1, h); }
  });
  const pagesH = pages.clone(); pagesH.rotation = Math.PI / 2; pagesH.center.set(0.5, 0.5); pagesH.needsUpdate = true;
  const M = (map, r = 0.85) => new THREE.MeshStandardMaterial({ map, roughness: r });
  // Faces de la boîte : +x (tranche), −x (dos), +y (tête), −y (pied), +z (couverture), −z (4e).
  const book = new THREE.Mesh(new RoundedBoxGeometry(W, Hb, Tk, 2, 0.0018), [M(pages, 0.95), M(spine), M(pagesH, 0.95), M(pagesH, 0.95), M(front, 0.6), M(back, 0.6)]);
  book.rotation.set(-Math.PI / 2, 0, 0.35); // posé à plat, couverture vers le haut, un peu de biais
  const ribbon = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.05, 0.0008), new THREE.MeshStandardMaterial({ color: '#8c2f2a', roughness: 0.7 }));
  ribbon.position.set(0.02, -Hb / 2 - 0.022, 0); book.add(ribbon);
  book.castShadow = true; book.receiveShadow = true;
  const b = PAPER.benches?.[0];
  if (b) { book.position.set(b.x + b.len * 0.22, 0.45 + Tk / 2 + 0.001, b.z + 0.05); scene.add(book); }
}

await bootYield();
// ---- Baie vitrée, balcon et extérieur ----
// The north wall is a floor-to-ceiling glass bay (thin dark steel mullions,
// one transom at door-head height). The centre bay is an open sliding door
// onto a cantilevered concrete balcony with a glass balustrade, under a
// concrete canopy. The gallery is bedded on top of a floating mountain
// (see "Îles flottantes"); past the terrace there is nothing but sky.
await bootYield();
const BAL = {
  z0: HALL.north + HALL.wallT,
  z1: HALL.north + HALL.wallT + TERRACE.depth,
  halfW: HALL.x + HALL.wallT,
};
// Glass bay after the reference photo: very large panes, slender dark steel
// mullions (6 cm face, 16 cm deep), a single broader transom at sill/rail
// height, thin head and floor frames. Five 4.8 m bays; the centre bay holds
// a glazed door onto the balcony, left swung open outward.
// A grand pivot door filling the whole centre bay (≈4.7 × 7.3 m), turning
// a quarter turn on an off-centre pivot: the long side swings out onto the
// terrace, the short side into the hall, leaving a wide passage.
await bootYield();
const DOOR_HALF = 2.4 - 0.03;
await bootYield();
const BAY_MULLIONS = (() => { const sb = (HALL.x - 2.4) / 2; return [-(2.4 + sb), -2.4, 2.4, 2.4 + sb]; })();
await bootYield();
const DOOR_H = HALL.wallTop - 0.08;
await bootYield();
const DOOR_LEAF_W = DOOR_HALF * 2 - 0.08;
await bootYield();
const DOOR_PIVOT_X = DOOR_HALF - 0.04 - DOOR_LEAF_W * 0.25;
await bootYield();
const DOOR_OPEN_ANGLE = Math.PI / 2;
// Door state: E (or a tap on the prompt) toggles it; the leaf eases between
// closed (0) and open. Closed, it blocks the doorway.
await bootYield();
const door = { leaf: null, open: false, angle: 0, pos: new THREE.Vector3(0, 1.3, HALL.north + 0.2) };
await bootYield();
{
  const glassZ = HALL.north + 0.2;
  await bootYield();
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#c4d0d4', transparent: true, opacity: 0.08, roughness: 0.04,
    depthWrite: false, side: THREE.DoubleSide,
  });
  await bootYield();
  const steelMat = new THREE.MeshStandardMaterial({ color: '#2e3134', roughness: 0.4, metalness: 0.55 });
  await bootYield();
  const pane = (w, h, x, y, z, parent = scene) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glassMat);
    m.position.set(x, y, z);
    m.renderOrder = 2;
    parent.add(m);
    return m;
  };
  await bootYield();
  const H = HALL.wallTop;
  await bootYield();
  const MULL = 0.06, MULL_D = 0.16;
  await bootYield();
  const TRANSOM_Y = 1.1, TRANSOM_H = 0.12, TRANSOM_D = 0.18;
  // Glass: left and right of the door full height, and above the door.
  await bootYield();
  const sideW = HALL.x - DOOR_HALF;
  await bootYield();
  pane(sideW, H, -(DOOR_HALF + sideW / 2), H / 2, glassZ);
  await bootYield();
  pane(sideW, H, DOOR_HALF + sideW / 2, H / 2, glassZ);
  await bootYield();
  const frameGeos = [];
  await bootYield();
  const bar = (w, h, d, x, y, z) => frameGeos.push(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
  // Mullions between the five bays, plus the edge frames against the walls.
  await bootYield();
  for (const x of BAY_MULLIONS) bar(MULL, H, MULL_D, x, H / 2, glassZ);
  await bootYield();
  for (const s of [-1, 1]) bar(MULL, H, MULL_D, s * (HALL.x - MULL / 2), H / 2, glassZ);
  await bootYield();
  bar(HALL.x * 2, 0.08, MULL_D, 0, H - 0.04, glassZ);
  await bootYield();
  bar(HALL.x * 2, 0.05, MULL_D, 0, 0.0, glassZ);
  // Transom at rail height, interrupted by the door opening.
  await bootYield();
  const tW = HALL.x - DOOR_HALF;
  await bootYield();
  bar(tW, TRANSOM_H, TRANSOM_D, -(DOOR_HALF + tW / 2), TRANSOM_Y, glassZ);
  await bootYield();
  bar(tW, TRANSOM_H, TRANSOM_D, DOOR_HALF + tW / 2, TRANSOM_Y, glassZ);
  // Door frame: jambs and head.
  await bootYield();
  for (const s of [-1, 1]) bar(MULL, DOOR_H, MULL_D, s * DOOR_HALF, DOOR_H / 2, glassZ);
  await bootYield();
  bar(DOOR_HALF * 2 + MULL, 0.08, MULL_D, 0, DOOR_H, glassZ);
  await bootYield();
  const frame = new THREE.Mesh(mergeGeometries(frameGeos), steelMat);
  await bootYield();
  frame.castShadow = true;
  await bootYield();
  frame.receiveShadow = true;
  await bootYield();
  scene.add(frame);
  // Pivot leaf: steel-framed glass, local x runs from its left edge (−) to
  // its right edge (+) around the pivot; a transom bar matches the bay's.
  await bootYield();
  const leafW = DOOR_LEAF_W, lh = DOOR_H - 0.06;
  await bootYield();
  const xl = -DOOR_HALF + 0.04 - DOOR_PIVOT_X, xr = DOOR_HALF - 0.04 - DOOR_PIVOT_X;
  await bootYield();
  const leaf = new THREE.Group();
  await bootYield();
  leaf.position.set(DOOR_PIVOT_X, 0, glassZ + 0.04);
  await bootYield();
  leaf.rotation.y = 0;
  await bootYield();
  door.leaf = leaf;
  await bootYield();
  pane(leafW, lh, (xl + xr) / 2, lh / 2, 0, leaf);
  await bootYield();
  const fw = 0.07;
  await bootYield();
  const leafGeos = [
    new THREE.BoxGeometry(fw, lh, 0.08).translate(xl + fw / 2, lh / 2, 0),
    new THREE.BoxGeometry(fw, lh, 0.08).translate(xr - fw / 2, lh / 2, 0),
    new THREE.BoxGeometry(leafW, fw, 0.08).translate((xl + xr) / 2, lh - fw / 2, 0),
    new THREE.BoxGeometry(leafW, 0.1, 0.08).translate((xl + xr) / 2, 0.05, 0),
    new THREE.BoxGeometry(leafW, 0.1, 0.1).translate((xl + xr) / 2, 1.1, 0),
    // Long vertical pull bar near the free (long) edge, both faces.
    new THREE.BoxGeometry(0.04, 1.8, 0.04).translate(xl + 0.22, 1.25, 0.09),
    new THREE.BoxGeometry(0.04, 1.8, 0.04).translate(xl + 0.22, 1.25, -0.09),
  ];
  await bootYield();
  const leafFrame = new THREE.Mesh(mergeGeometries(leafGeos), steelMat);
  await bootYield();
  leafFrame.castShadow = true;
  await bootYield();
  leaf.add(leafFrame);
  await bootYield();
  scene.add(leaf);

  // Threshold bridge over the canal, in front of the door.
  await bootYield();
  const thZ0 = CHANNEL.iz1 - 0.2;
  await bootYield();
  const thZ1 = HALL.north + 0.05;
  await bootYield();
  twinBridge({ x0: -DOOR_HALF + 0.1, x1: DOOR_HALF - 0.1, z0: thZ0, z1: thZ1, walk: 'z', supports: [CHANNEL.iz1 + 0.12, HALL.north - 0.12], shift: 0.1 });

  // Balcony slab, top flush with the gallery floor.
  await bootYield();
  const balD = BAL.z1 - BAL.z0;
  await bootYield();
  box(BAL.halfW * 2, 0.5, balD, 0, -0.27, BAL.z0 + balD / 2, hallConcrete);
  // Frameless glass balustrade on a slim steel shoe.
  await bootYield();
  const railH = 1.05;
  // Garde-corps avant, ouvert au milieu sur l'extension.
  await bootYield();
  {
    const wSide = BAL.halfW - 0.06 + BAL_EXT.x0; // de -halfW à x0
    for (const sx of [-1, 1]) {
      pane(wSide, railH, sx * (BAL.halfW - 0.06 - wSide / 2), railH / 2, BAL.z1 - 0.06);
      box(wSide, 0.06, 0.06, sx * (BAL.halfW - 0.06 - wSide / 2), 0.01, BAL.z1 - 0.06, steelMat, false);
    }
  }
  // Garde-corps latéraux ; à l'est, il s'ouvre sur l'extension.
  await bootYield();
  const sideRail = (x, za, zb) => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(zb - za, railH), glassMat);
    p.rotation.y = Math.PI / 2;
    p.position.set(x, railH / 2, (za + zb) / 2);
    p.renderOrder = 2;
    scene.add(p);
    box(0.06, 0.06, zb - za, x, 0.01, (za + zb) / 2, steelMat, false);
  };
  await bootYield();
  for (const sx of [-1, 1]) sideRail(sx * (BAL.halfW - 0.06), BAL.z0 + 0.03, BAL.z1 - 0.03);
  // L'extension au milieu : la même dalle, prolongée, et son garde-corps.
  await bootYield();
  {
    const { x0, x1, z0, z1 } = BAL_EXT, ed = z1 - z0;
    box(x1 - x0, 0.5, ed, (x0 + x1) / 2, -0.27, (z0 + z1) / 2, hallConcrete);
    for (const x of [x0 + 0.06, x1 - 0.06]) sideRail(x, z0 + 0.06, z1);
    const p = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, railH), glassMat);
    p.position.set((x0 + x1) / 2, railH / 2, z1 - 0.06); p.renderOrder = 2;
    scene.add(p);
    box(x1 - x0, 0.06, 0.06, (x0 + x1) / 2, 0.01, z1 - 0.06, steelMat, false);
  }
  // ---- Brutalist terrace roof ----
  // A thick board-formed slab covering the whole terrace and oversailing
  // it, with a deep edge beam. With the low dawn sun it cuts the daylight:
  // light only slides in under it, low and raking, across the terrace and
  // through the bay.
  await bootYield();
  const roofW = outerX * 2 + TERRACE.roofOver * 2;
  await bootYield();
  const roofZ0 = HALL.north, roofZ1 = TERRACE_ROOF_EDGE_Z;
  await bootYield();
  const roofD = roofZ1 - roofZ0;
  // Solid board-formed slab; its underside is the terrace ceiling: deep
  // concrete beams running out from the facade, aligned with the bay
  // mullions, and one cross beam — a calm brutalist coffer.
  await bootYield();
  const rT = TERRACE.roofT, rY = HALL.wallTop + rT / 2;
  await bootYield();
  box(roofW, rT, roofD, 0, rY, roofZ0 + roofD / 2, hallConcrete);
  await bootYield();
  const beamD = 0.42;
  await bootYield();
  for (const x of BAY_MULLIONS) box(0.34, beamD, roofD - 0.5, x, HALL.wallTop - beamD / 2, roofZ0 + (roofD - 0.5) / 2, hallConcrete);
  await bootYield();
  box(roofW - 1, beamD * 0.8, 0.34, 0, HALL.wallTop - beamD * 0.4, roofZ0 + roofD * 0.55, hallConcrete);
  // Downstand edge beams (front and both sides).
  await bootYield();
  const eb = TERRACE.edgeBeam;
  await bootYield();
  box(roofW, eb, 0.5, 0, HALL.wallTop - eb / 2, roofZ1 - 0.25, hallConcrete);
  await bootYield();
  for (const sx of [-1, 1]) box(0.5, eb, roofD, sx * (roofW / 2 - 0.25), HALL.wallTop - eb / 2, roofZ0 + roofD / 2, hallConcrete);

  // One big round column: board-formed concrete, off-centre so the view
  // stays open, running from the island's rock up to the roof.
  // A massive drum, 3.2 m across: it claims the terrace.
  await bootYield();
  const colR = 1.6;
  await bootYield();
  const colX = -6.6, colZ = BAL.z1 - 3.6;
  await bootYield();
  const colBot = -3, colTop = HALL.wallTop - eb;
  await bootYield();
  const colGeo = new THREE.CylinderGeometry(colR, colR, colTop - colBot, 56, 1);
  await bootYield();
  const colUv = colGeo.attributes.uv;
  await bootYield();
  for (let i = 0; i < colUv.count; i++) colUv.setXY(i, colUv.getX(i) * 2 * Math.PI * colR * TEX_DENSITY, colUv.getY(i) * (colTop - colBot) * TEX_DENSITY);
  await bootYield();
  const column = new THREE.Mesh(colGeo, hallConcrete);
  await bootYield();
  column.position.set(colX, (colTop + colBot) / 2, colZ);
  await bootYield();
  column.castShadow = true;
  await bootYield();
  column.receiveShadow = true;
  await bootYield();
  scene.add(column);
  await bootYield();
  TERRACE.column = { x: colX, z: colZ, r: colR };

  // Long shallow reflecting basin along the terrace edge, low concrete curbs.
  await bootYield();
  const basinZ0 = BAL.z1 - 1.55, basinZ1 = BAL.z1 - 0.2;
  await bootYield();
  const basinW = BAL.halfW * 2 - 0.6;
  await bootYield();
  const curbH = 0.16;
  // Deux bassins, de part et d'autre du passage vers l'extension.
  await bootYield();
  const bedMatB = new THREE.MeshStandardMaterial({ color: '#2b2f2e', roughness: 0.9 });
  await bootYield();
  const bzm = (basinZ0 + basinZ1) / 2, bd = basinZ1 - basinZ0;
  await bootYield();
  for (const sx of [-1, 1]) {
    const xa = sx * BAL_EXT.x1, xb = sx * (basinW / 2); // bord intérieur, bord extérieur
    const w = Math.abs(xb - xa), xm = (xa + xb) / 2;
    box(w, curbH, 0.16, xm, curbH / 2, basinZ0 + 0.08, hallConcrete);
    for (const x of [xa + sx * 0.08, xb - sx * 0.08]) box(0.16, curbH, bd, x, curbH / 2, bzm, hallConcrete);
    box(w, 0.03, bd, xm, -0.005, bzm, bedMatB, false);
    const basin = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.32, bd - 0.2), waterMat);
    basin.rotation.x = -Math.PI / 2;
    basin.position.set(xm, curbH - 0.03, bzm + 0.02);
    basin.renderOrder = 1;
    scene.add(basin);
  }
  await bootYield();
  TERRACE.walkZMax = basinZ0 - 0.35;

  // Plantes qui retombent du bord du toit : longues et denses sur les côtés,
  // courtes et clairsemées au milieu pour garder la vue ; et un rideau à
  // l'entrée du couloir, ouvert au milieu (on passe dessous).
  await bootYield();
  const edgeY = HALL.wallTop - eb;
  await bootYield();
  const fz = roofZ1 - 0.15, sxE = roofW / 2 - 0.15;
  await bootYield();
  for (const u of [-0.88, -0.62, 0.62, 0.88]) HANG_ANCHORS.push({ x: u * sxE, z: fz, y: edgeY, width: 2.0, len: 1.9, dens: 0.9 });
  await bootYield();
  for (const u of [-0.25, 0.25]) HANG_ANCHORS.push({ x: u * sxE, z: fz, y: edgeY, width: 1.6, len: 0.6, dens: 0.5 });
  await bootYield();
  for (const sx of [-sxE, sxE]) {
    for (const zz of [roofZ0 + 3.5, (roofZ0 + fz) / 2 + 1, fz - 1.4]) HANG_ANCHORS.push({ x: sx, z: zz, y: edgeY, rot: Math.PI / 2, width: 2.2, len: 2.0, dens: 0.9 });
  }
  // Entrée (références : passages couverts où des rideaux de lianes tombent
  // jusqu'à l'eau) : on entre dans un autre monde. Un long rideau au-dessus
  // du ruisseau, jusqu'à l'eau ; un rideau plus court le long du mur gauche ;
  // et à la sortie du couloir un rideau ouvert au milieu, qui cadre le petit
  // pont et invite à passer. Déjà poussés : seules les plantes de la salle
  // poussent à l'arrivée.
  await bootYield();
  {
    const eL = ENTRY.z1 - ENTRY.z0, ezm = (ENTRY.z0 + ENTRY.z1) / 2;
    // Réparties comme une végétation qui a pris toute seule : des nappes de
    // tailles et d'orientations variées, plus longues au-dessus de l'eau et
    // contre les murs, qui se raréfient puis s'épaississent vers la sortie ;
    // au-dessus du chemin elles restent courtes (on passe sans les frôler).
    const R = (() => { let a = 4242; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; })();
    const clear = { x0: ENTRY.x0 + 0.75, x1: ENTRY.chX0 - 0.15 };
    // (le lierre de l'entrée s'arrête à ~2,5 m du sol : il ne barre jamais la vue)
    // len est un FACTEUR (une tige fait jusqu'à ~2,6 m × len) : au-dessus du
    // passage on reste court (le bas des tiges au-dessus de ~2,3 m) ; seuls
    // les rideaux du ruisseau, à côté du passage, descendent vers l'eau.
    const patch = (x, z, w, len, dens, rot, cap = 0.7) => HANG_ANCHORS.push({ curtain: true, x, z, y: ENTRY.ceil, rot, width: w, len: Math.min(len, cap), dens, clear, grown: true });
    // Au-dessus du ruisseau : nappes longues qui descendent jusqu'à l'eau, en
    // désordre (pas une ligne continue).
    for (let z = ENTRY.z0 + 0.6; z < ENTRY.z1 - 0.4;) {
      const w = 1.0 + R() * 2.2;
      patch((ENTRY.chX0 + ENTRY.chX1) / 2 + 0.15 + (R() - 0.5) * 0.3, z + w / 2, w, 2.6 + R() * 1.6, 0.7 + R() * 0.6, Math.PI / 2 + (R() - 0.5) * 0.3, 1.4);
      z += w * (0.7 + R() * 0.7);
    }
    // Contre le mur gauche : nappes de longueurs très variées, avec des trous.
    for (let z = ENTRY.z0 + 0.5; z < ENTRY.z1 - 0.4;) {
      const w = 0.7 + R() * 1.8;
      if (R() < 0.8) patch(ENTRY.x0 + 0.25 + R() * 0.4, z + w / 2, w, 1.2 + R() * 2.0, 0.5 + R() * 0.6, Math.PI / 2 + (R() - 0.5) * 0.9);
      z += w * (0.8 + R() * 0.9);
    }
    // Quelques touffes isolées au plafond, n'importe où.
    for (let k = 0; k < 7; k++) patch(ENTRY.x0 + 0.6 + R() * (ENTRY.x1 - ENTRY.x0 - 1.2), ENTRY.z0 + 1 + R() * (eL - 2.5), 0.4 + R() * 0.7, 1.0 + R() * 1.4, 0.8, R() * Math.PI, 0.45);
    // Vers la sortie : ça s'épaissit, en nappes de biais qui se chevauchent
    // (pas un portail), le chemin reste ouvert par des tiges plus courtes.
    for (let k = 0; k < 5; k++) patch(ENTRY.x0 + 0.5 + R() * (ENTRY.x1 - ENTRY.x0 - 1), ENTRY.z1 - 0.4 - R() * 2.6, 1.0 + R() * 1.6, 2.6 + R() * 1.4, 0.8 + R() * 0.5, (R() - 0.5) * 1.4, 0.6);
    // Touffes fournies (pothos, perles, baies), semées irrégulièrement.
    // Couloirs : des rideaux de lierre tombent des fentes, au-dessus du ruisseau
    // (jamais sur le passage).
    for (const sx of [-1, 1]) for (let k = 0; k < 5; k++) HANG_ANCHORS.push({ x: sx * (outerX + HALL.wallT / 2 + 1.3 + k * 2.7 + R() * 0.5), z: CORR.z1 - 0.2, y: CORR.height, width: 0.8 + R() * 0.7, len: 0.45 + R() * 0.55, dens: 0.8 + R() * 0.3, grown: true });
    for (let k = 0; k < 6; k++) HANG_ANCHORS.push({ x: ENTRY.x0 + 0.4 + R() * 1.2, z: ENTRY.z0 + 1 + R() * (eL - 2), y: ENTRY.ceil, rot: Math.PI / 2 + (R() - 0.5), width: 0.9 + R() * 1.0, len: 0.35 + R() * 0.25, dens: 0.8 + R() * 0.4, grown: true });
  }

  // The building's underside, bedded on the island's rock.
  await bootYield();
  const plinthZ0 = HALL.doorZ - HALL.wallT;
  await bootYield();
  box(outerX * 2, 1.0, BAL.z0 - plinthZ0, 0, CANAL_BED_Y - 0.06 - 0.5, (plinthZ0 + BAL.z0) / 2, hallConcrete, false); // top below the canal bed
}


await bootYield();
// ---- Mobilier & sculptures : béton brut où la nature reprend ----
await bootYield();
{
  const mossTexF = mossTexture(256);
  await bootYield();
  mossTexF.repeat.set(2, 2);
  await bootYield();
  const mossMatF = new THREE.MeshStandardMaterial({ map: mossTexF, vertexColors: true, roughness: 1 });
  await bootYield();
  const concreteF = new THREE.MeshStandardMaterial({ map: noiseTexture('#cfcbc2', 14), color: '#dedad2', roughness: 0.92 });
  // Lumpy moss cushions: welded noisy blobs, greens with lichen yellows.
  await bootYield();
  const MOSS_TONES = ['#6f8f3a', '#86a548', '#5c7a32', '#a3b04a', '#c7c05a', '#9aa07c'];
  function mossLumps(cx, cy, cz, rx, rz, count, rMax, lichen = 0.25, normal = 'up') {
    const geos = [];
    const c = new THREE.Color();
    for (let k = 0; k < count; k++) {
      const ig = new THREE.IcosahedronGeometry(1, 2); ig.deleteAttribute('normal'); ig.deleteAttribute('uv');
      const g = mergeVertices(ig);
      const p = g.attributes.position;
      const r = rMax * (0.45 + Math.random() * 0.55);
      const u = (Math.random() * 2 - 1) * rx, v = (Math.random() * 2 - 1) * rz;
      for (let i = 0; i < p.count; i++) {
        const n = 0.8 + 0.4 * rockFbm(p.getX(i) * 3 + k * 7.1, p.getZ(i) * 3 + p.getY(i) * 2 + k);
        p.setXYZ(i, p.getX(i) * n * r, Math.max(-0.2, p.getY(i)) * n * r * 0.6, p.getZ(i) * n * r);
      }
      if (normal === 'x') g.rotateZ(-Math.PI / 2);
      if (normal === '-x') g.rotateZ(Math.PI / 2);
      if (normal === 'z') g.rotateX(Math.PI / 2);
      if (normal === '-z') g.rotateX(-Math.PI / 2);
      if (normal === 'up') g.translate(cx + u, cy, cz + v);
      else if (normal === 'x' || normal === '-x') g.translate(cx, cy + v, cz + u);
      else g.translate(cx + u, cy + v, cz);
      const tone = Math.random() < lichen ? MOSS_TONES[4 + ((Math.random() * 2) | 0)] : MOSS_TONES[(Math.random() * 4) | 0];
      // The moss texture is dark; lift the tint (vertex colours may exceed 1).
      c.set(tone).offsetHSL(0, 0, (Math.random() - 0.5) * 0.06).multiplyScalar(2.7);
      const col = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const uv = new Float32Array(p.count * 2);
      for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i) * 2.5; uv[i * 2 + 1] = p.getZ(i) * 2.5 + p.getY(i); }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.computeVertexNormals();
      geos.push(g);
    }
    return geos;
  }
  await bootYield();
  const mossGeosAll = [];
  // La mousse du sol monte délicatement sur le pilier du balcon : une fine
  // peau de mousse (le même matériau que le salon), au bord supérieur
  // irrégulier, plus haute par endroits, collée à la colonne.
  if (hallMossMat) {
    const col = TERRACE.column, seg = 72, rows = 14;
    const g = new THREE.CylinderGeometry(1, 1, 1, seg, rows, true).translate(0, 0.5, 0);
    const p = g.attributes.position, n = p.count;
    const colA = new Float32Array(n * 3), mossA = new Float32Array(n).fill(1), uvA = new Float32Array(n * 2);
    const c = new THREE.Color(), _mossBright = new THREE.Color(2.2, 1.3, 0.75);
    for (let i = 0; i < n; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x);
      const top = 0.25 + 0.75 * Math.pow(rockFbm(Math.cos(a) * 2.2 + 5, Math.sin(a) * 2.2 + 1), 2.2) + 0.25 * rockFbm(a * 4, 3);
      const h = y * top;
      const r = col.r + 0.012 + 0.03 * (1 - y) + 0.012 * rockFbm(a * 9, h * 8);
      p.setXYZ(i, Math.cos(a) * r, h - 0.02, Math.sin(a) * r);
      // Même teinte que la mousse du sol (la texture est sombre : on relève).
      // (mêmes teintes que la mousse du sol : HALL_MOSS_DEEP → BRIGHT, × GAIN)
      c.setRGB(1.35, 0.82, 0.48).lerp(_mossBright, rockFbm(Math.cos(a) * 3 + 2, h * 4 + 17)).multiplyScalar(3.6 * (0.95 - 0.25 * y));
      colA[i * 3] = c.r; colA[i * 3 + 1] = c.g; colA[i * 3 + 2] = c.b;
      // UV en mètres (comme les touffes) : sinon la texture s'étire et noircit.
      uvA[i * 2] = a * r * 0.85; uvA[i * 2 + 1] = h * 0.85;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uvA, 2));
    g.setAttribute('color', new THREE.BufferAttribute(colA, 3));
    g.setAttribute('moss', new THREE.BufferAttribute(mossA, 1));
    g.computeVertexNormals();
    const skin = new THREE.Mesh(g, hallMossMat);
    skin.position.set(col.x, 0, col.z);
    // Collée au pilier : l'ombre du pilier la noircissait (biais d'ombre).
    skin.receiveShadow = false;
    scene.add(skin);
  }
  // La mousse gagne la galerie : des coussins plats, en relief, qui
  // longent le bord intérieur des canaux (côté est et pied de la baie), par
  // endroits, en laissant libres les plateformes des œuvres et les passages.
  if (hallMossMat) {
    const gs = [], c = new THREE.Color(), deep = new THREE.Color(1.35, 0.82, 0.48), bright = new THREE.Color(2.2, 1.3, 0.75);
    const blocked = (x, z) => BRIDGE_DECKS.some(([a0, a1, b0, b1]) => x > a0 - 0.5 && x < a1 + 0.5 && z > b0 - 0.5 && z < b1 + 0.5)
      || (z > CORR.z0 - 0.6 && z < CORR.z1 + 0.6 && Math.abs(x) > CHANNEL.ix1 - 1.2) // bouches des couloirs
      || (Math.abs(x) < DOOR_HALF + 0.8 && z > CHANNEL.iz1 - 1.6) // la porte de la baie
      || loungeHeight(x, z) > 0.01;
    // Une bande continue le long d'un bord : sa largeur ondule (de rien à
    // ~1,3 m là où la mousse prospère), son profil est un coussin bombé au
    // bord fondu, granuleux. Les trous laissent le béton reparaître.
    // opt : { blocked, minW, gain, off } — par défaut, la mousse « prend » par
    // endroits (bords des canaux) ; minW > 0 donne une bande continue.
    const band = (ax, az, bx, bz, nx, nz, opt = {}) => {
      const blk = opt.blocked || blocked, minW = opt.minW ?? 0, gain = opt.gain ?? 3.4, off0 = opt.off ?? 0.1;
      const L = Math.hypot(bx - ax, bz - az), tx = (bx - ax) / L, tz = (bz - az) / L;
      const NU = Math.ceil(L / 0.09), NV = 7, pos = [], col = [], uv = [], idx = [];
      const width = (u) => { const x = ax + tx * u, z = az + tz * u; const g = rockFbm(x * 0.33 + 11, z * 0.33 + 3) * 0.75 + rockFbm(x * 1.1, z * 1.1 + 7) * 0.25; return blk(x + nx * 0.3, z + nz * 0.3) ? 0 : minW + Math.max(0, (g - 0.4) * gain); };
      const W = []; for (let i = 0; i <= NU; i++) W.push(width(i * L / NU));
      // (un léger lissage : pas de marches entre deux pas voisins)
      const Ws = W.map((w, i) => (W[Math.max(0, i - 1)] + 2 * w + W[Math.min(NU, i + 1)]) / 4);
      for (let i = 0; i <= NU; i++) {
        const u = i * L / NU, w = Ws[i];
        for (let j = 0; j <= NV; j++) {
          const v = j / NV, off = off0 + v * w, x = ax + tx * u + nx * off, z = az + tz * u + nz * off;
          const prof = Math.pow(Math.sin(Math.PI * Math.min(1, v * 1.15)), 0.7) * Math.min(1, w / 0.35);
          const y = -0.01 + prof * (0.028 + 0.03 * rockFbm(x * 2.6, z * 2.6 + 9)) + 0.006 * (rockFbm(x * 9, z * 9) - 0.5) * prof;
          pos.push(x, y, z); uv.push(x * 0.85, z * 0.85);
          c.copy(deep).lerp(bright, rockFbm(x * 0.9, z * 0.9 + 17)).multiplyScalar(3.6 * (0.85 + 0.1 * prof));
          col.push(c.r, c.g, c.b);
        }
        if (w > 0.08) MOSS_PADS.push([Math.min(ax + tx * u + nx * 0.1, ax + tx * u + nx * (0.1 + w)) - 0.05, Math.max(ax + tx * u + nx * 0.1, ax + tx * u + nx * (0.1 + w)) + 0.05, Math.min(az + tz * u + nz * 0.1, az + tz * u + nz * (0.1 + w)) - 0.05, Math.max(az + tz * u + nz * 0.1, az + tz * u + nz * (0.1 + w)) + 0.05]);
      }
      for (let i = 0; i < NU; i++) {
        if (Ws[i] < 0.06 && Ws[i + 1] < 0.06) continue;
        for (let j = 0; j < NV; j++) { const a = i * (NV + 1) + j, b = a + NV + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
      }
      if (!idx.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute('moss', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3).fill(1), 1));
      g.setIndex(idx); g.computeVertexNormals();
      // (normales tournées vers le haut : l'ordre des sommets dépend du sens du bord)
      { const n = g.attributes.normal; let up = 0; for (let i = 0; i < n.count; i++) up += n.getY(i); if (up < 0) { const ix = g.index.array; for (let k = 0; k < ix.length; k += 3) { const t = ix[k + 1]; ix[k + 1] = ix[k + 2]; ix[k + 2] = t; } g.computeVertexNormals(); } }
      gs.push(g);
    };
    band(CHANNEL.ix1, CHANNEL.iz0 + 0.3, CHANNEL.ix1, CHANNEL.iz1 - 0.3, -1, 0); // bord est
    band(0.6, CHANNEL.iz1, CHANNEL.ix1 - 0.3, CHANNEL.iz1, 0, -1); // pied de la baie (est)
    band(LOUNGE.x0, CHANNEL.iz1, -0.6, CHANNEL.iz1, 0, -1); // pied de la baie (ouest)
    band(3.2, CHANNEL.iz0, CHANNEL.ix1 - 0.3, CHANNEL.iz0, 0, 1); // bord sud, à l'est de l'entrée
    // Les couloirs : une bande continue le long du ruisseau, qui couvre la
    // margelle et déborde un peu sur le passage, au bord ondulé (plus de
    // petits morceaux isolés).
    for (const sx of [-1, 1]) {
      const xa = outerX + HALL.wallT / 2 + 0.25, xb = outerX + HALL.wallT / 2 + CORR.len - 0.25;
      const zEdge = CORR.z1 - CORR.stream - 0.02; // bord de la margelle côté eau
      band(sx * xa, zEdge, sx * xb, zEdge, 0, -1, { blocked: () => false, minW: 0.16, gain: 1.6, off: -0.02 });
    }
    if (gs.length) { const m = new THREE.Mesh(mergeGeometries(gs), hallMossMat); m.receiveShadow = true; scene.add(m); }
  }
  // La mousse du sol monte délicatement sur le pilier du balcon : une fine
  // peau de mousse (le même matériau que le salon), au bord supérieur
  // irrégulier, plus haute par endroits, collée à la colonne.
  if (hallMossMat) {
    const col = TERRACE.column, seg = 72, rows = 14;
    const g = new THREE.CylinderGeometry(1, 1, 1, seg, rows, true).translate(0, 0.5, 0);
    const p = g.attributes.position, n = p.count;
    const colA = new Float32Array(n * 3), mossA = new Float32Array(n).fill(1), uvA = new Float32Array(n * 2);
    const c = new THREE.Color(), _mossBright = new THREE.Color(2.2, 1.3, 0.75);
    for (let i = 0; i < n; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x);
      const top = 0.25 + 0.75 * Math.pow(rockFbm(Math.cos(a) * 2.2 + 5, Math.sin(a) * 2.2 + 1), 2.2) + 0.25 * rockFbm(a * 4, 3);
      const h = y * top;
      const r = col.r + 0.012 + 0.03 * (1 - y) + 0.012 * rockFbm(a * 9, h * 8);
      p.setXYZ(i, Math.cos(a) * r, h - 0.02, Math.sin(a) * r);
      // Même teinte que la mousse du sol (la texture est sombre : on relève).
      // (mêmes teintes que la mousse du sol : HALL_MOSS_DEEP → BRIGHT, × GAIN)
      c.setRGB(1.35, 0.82, 0.48).lerp(_mossBright, rockFbm(Math.cos(a) * 3 + 2, h * 4 + 17)).multiplyScalar(3.6 * (0.95 - 0.25 * y));
      colA[i * 3] = c.r; colA[i * 3 + 1] = c.g; colA[i * 3 + 2] = c.b;
      // UV en mètres (comme les touffes) : sinon la texture s'étire et noircit.
      uvA[i * 2] = a * r * 0.85; uvA[i * 2 + 1] = h * 0.85;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uvA, 2));
    g.setAttribute('color', new THREE.BufferAttribute(colA, 3));
    g.setAttribute('moss', new THREE.BufferAttribute(mossA, 1));
    g.computeVertexNormals();
    const skin = new THREE.Mesh(g, hallMossMat);
    skin.position.set(col.x, 0, col.z);
    // Collée au pilier : l'ombre du pilier la noircissait (biais d'ombre).
    skin.receiveShadow = false;
    scene.add(skin);
  }
  // La mousse gagne la galerie : des coussins plats, en relief, qui
  // longent le bord intérieur des canaux (côté est et pied de la baie), par
  // endroits, en laissant libres les plateformes des œuvres et les passages.
  if (hallMossMat) {
    const gs = [], c = new THREE.Color(), deep = new THREE.Color(1.35, 0.82, 0.48), bright = new THREE.Color(2.2, 1.3, 0.75);
    const blocked = (x, z) => BRIDGE_DECKS.some(([a0, a1, b0, b1]) => x > a0 - 0.5 && x < a1 + 0.5 && z > b0 - 0.5 && z < b1 + 0.5)
      || (z > CORR.z0 - 0.6 && z < CORR.z1 + 0.6 && Math.abs(x) > CHANNEL.ix1 - 1.2) // bouches des couloirs
      || (Math.abs(x) < DOOR_HALF + 0.8 && z > CHANNEL.iz1 - 1.6) // la porte de la baie
      || loungeHeight(x, z) > 0.01;
    // Une bande continue le long d'un bord : sa largeur ondule (de rien à
    // ~1,3 m là où la mousse prospère), son profil est un coussin bombé au
    // bord fondu, granuleux. Les trous laissent le béton reparaître.
    // opt : { blocked, minW, gain, off } — par défaut, la mousse « prend » par
    // endroits (bords des canaux) ; minW > 0 donne une bande continue.
    const band = (ax, az, bx, bz, nx, nz, opt = {}) => {
      const blk = opt.blocked || blocked, minW = opt.minW ?? 0, gain = opt.gain ?? 3.4, off0 = opt.off ?? 0.1;
      const L = Math.hypot(bx - ax, bz - az), tx = (bx - ax) / L, tz = (bz - az) / L;
      const NU = Math.ceil(L / 0.09), NV = 7, pos = [], col = [], uv = [], idx = [];
      const width = (u) => { const x = ax + tx * u, z = az + tz * u; const g = rockFbm(x * 0.33 + 11, z * 0.33 + 3) * 0.75 + rockFbm(x * 1.1, z * 1.1 + 7) * 0.25; return blk(x + nx * 0.3, z + nz * 0.3) ? 0 : minW + Math.max(0, (g - 0.4) * gain); };
      const W = []; for (let i = 0; i <= NU; i++) W.push(width(i * L / NU));
      // (un léger lissage : pas de marches entre deux pas voisins)
      const Ws = W.map((w, i) => (W[Math.max(0, i - 1)] + 2 * w + W[Math.min(NU, i + 1)]) / 4);
      for (let i = 0; i <= NU; i++) {
        const u = i * L / NU, w = Ws[i];
        for (let j = 0; j <= NV; j++) {
          const v = j / NV, off = off0 + v * w, x = ax + tx * u + nx * off, z = az + tz * u + nz * off;
          const prof = Math.pow(Math.sin(Math.PI * Math.min(1, v * 1.15)), 0.7) * Math.min(1, w / 0.35);
          const y = -0.01 + prof * (0.028 + 0.03 * rockFbm(x * 2.6, z * 2.6 + 9)) + 0.006 * (rockFbm(x * 9, z * 9) - 0.5) * prof;
          pos.push(x, y, z); uv.push(x * 0.85, z * 0.85);
          c.copy(deep).lerp(bright, rockFbm(x * 0.9, z * 0.9 + 17)).multiplyScalar(3.6 * (0.85 + 0.1 * prof));
          col.push(c.r, c.g, c.b);
        }
        if (w > 0.08) MOSS_PADS.push([Math.min(ax + tx * u + nx * 0.1, ax + tx * u + nx * (0.1 + w)) - 0.05, Math.max(ax + tx * u + nx * 0.1, ax + tx * u + nx * (0.1 + w)) + 0.05, Math.min(az + tz * u + nz * 0.1, az + tz * u + nz * (0.1 + w)) - 0.05, Math.max(az + tz * u + nz * 0.1, az + tz * u + nz * (0.1 + w)) + 0.05]);
      }
      for (let i = 0; i < NU; i++) {
        if (Ws[i] < 0.06 && Ws[i + 1] < 0.06) continue;
        for (let j = 0; j < NV; j++) { const a = i * (NV + 1) + j, b = a + NV + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
      }
      if (!idx.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute('moss', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3).fill(1), 1));
      g.setIndex(idx); g.computeVertexNormals();
      // (normales tournées vers le haut : l'ordre des sommets dépend du sens du bord)
      { const n = g.attributes.normal; let up = 0; for (let i = 0; i < n.count; i++) up += n.getY(i); if (up < 0) { const ix = g.index.array; for (let k = 0; k < ix.length; k += 3) { const t = ix[k + 1]; ix[k + 1] = ix[k + 2]; ix[k + 2] = t; } g.computeVertexNormals(); } }
      gs.push(g);
    };
    band(CHANNEL.ix1, CHANNEL.iz0 + 0.3, CHANNEL.ix1, CHANNEL.iz1 - 0.3, -1, 0); // bord est
    band(0.6, CHANNEL.iz1, CHANNEL.ix1 - 0.3, CHANNEL.iz1, 0, -1); // pied de la baie (est)
    band(LOUNGE.x0, CHANNEL.iz1, -0.6, CHANNEL.iz1, 0, -1); // pied de la baie (ouest)
    band(3.2, CHANNEL.iz0, CHANNEL.ix1 - 0.3, CHANNEL.iz0, 0, 1); // bord sud, à l'est de l'entrée
    if (gs.length) { const m = new THREE.Mesh(mergeGeometries(gs), hallMossMat); m.receiveShadow = true; scene.add(m); }
  }
  // La mousse gagne aussi la margelle des ruisseaux des couloirs : des
  // coussins plats, par endroits, qui débordent un peu vers l'eau.
  if (hallMossMat) {
    const gs = [], c = new THREE.Color(), deep = new THREE.Color(1.35, 0.82, 0.48), bright = new THREE.Color(2.2, 1.3, 0.75);
    const zc = CORR.z0 + (CORR.w - CORR.stream - 0.12) + 0.06;
    for (const sx of [-1, 1]) {
      const xa = outerX + HALL.wallT / 2 + 0.3, xb = xa + CORR.len - 0.6;
      for (let x = xa; x < xb;) {
        const len = 0.25 + Math.random() * 0.7;
        if (Math.random() < 0.72) {
          const g = new THREE.SphereGeometry(1, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2);
          const w = 0.08 + Math.random() * 0.07, h = 0.018 + Math.random() * 0.03;
          g.scale(len / 2, h, w).translate(sx * (x + len / 2), -0.004, zc + (Math.random() - 0.3) * 0.05);
          const p = g.attributes.position, col = new Float32Array(p.count * 3), uv = new Float32Array(p.count * 2);
          for (let i = 0; i < p.count; i++) {
            p.setY(i, p.getY(i) + 0.006 * Math.sin(p.getX(i) * 41 + p.getZ(i) * 37));
            c.copy(deep).lerp(bright, rockFbm(p.getX(i) * 2, p.getZ(i) * 2 + 9)).multiplyScalar(3.6 * 0.95);
            col.set([c.r, c.g, c.b], i * 3); uv[i * 2] = p.getX(i) * 0.85; uv[i * 2 + 1] = p.getZ(i) * 0.85;
          }
          g.setAttribute('color', new THREE.BufferAttribute(col, 3));
          g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
          g.setAttribute('moss', new THREE.BufferAttribute(new Float32Array(p.count).fill(1), 1));
          g.computeVertexNormals();
          gs.push(g);
        }
        x += len + Math.random() * 0.5;
      }
    }
    const m = new THREE.Mesh(mergeGeometries(gs), hallMossMat);
    m.receiveShadow = true; scene.add(m);
  }
  await bootYield();
  const mossMesh = mossGeosAll.length ? new THREE.Mesh(mergeGeometries(mossGeosAll), mossMatF) : new THREE.Object3D();
  await bootYield();
  mossMesh.castShadow = !LITE; await bootYield(); mossMesh.receiveShadow = true;
  await bootYield();
  scene.add(mossMesh);
  // 4. (Le gros galet du milieu a été retiré.)
  // 5. Bancs de béton (à la place du canapé) : un sur le salon de mousse,
  //    tourné vers l'allée ; un face au grand tableau du mur est.
  await bootYield();
  {
    // Tournés vers les œuvres : sur la mousse, face au rouge et au bleu (entre
    // les deux) ; près de Dondotto, centré sur la toile.
    // Un seul banc dans la galerie : face à Dondotto, centré sur la toile
    // (l'autre est sur le balcon).
    concreteBench(7.4, 0, 6.8, 2.6, false, [1, 0]);
  }
}

await bootYield();
// ---- Îles flottantes (skyIsles.js) et objets posés (props.js) ----
// The gallery is bedded on the largest island; its north cliff stops just
// short of the terrace's front edge: beyond the balustrade, only sky.
// What lies outside is a document edited with the level editor (F2), saved
// in src/data/world-hall.json (a draft stays in the browser until then).
await bootYield();
const isles = createSkyIsles({
  lite: LITE,
  sunDir: SUN_DIR,
  gallery: {
    bedY: -1.62, // just above the plinth's underside
    northEdge: BAL.z1 - 1.1,
    terraceHalfW: BAL.halfW + TERRACE.roofOver,
    rects: [
      [-outerX - 0.3, outerX + 0.3, HALL.doorZ - HALL.wallT - 0.3, TERRACE_ROOF_EDGE_Z + 0.3], // hall + terrace
      [ENTRY.x0 - 0.7, ENTRY.x1 + 0.7, ENTRY.z0 - 0.8, HALL.doorZ],                         // threshold
      [-outerX - CORR.len - 1, outerX + CORR.len + 1, CORR.z0 - 0.6, CORR.z1 + 0.6],          // corridors
      ...ROOMS.map((r) => [r.X0 - r.T - 0.6, r.X1 + r.T + 0.6, r.Z0 - r.T - 0.6, r.Z1 + r.T + 0.6]), // les salles
    ],
  },
});
await bootYield();
scene.add(isles.root);
await bootYield();
const hallPropsRoot = new THREE.Group();
hallPropsRoot.name = 'objets posés';
await bootYield();
scene.add(hallPropsRoot);
await bootYield();
const hallProps = createProps({ kit: isles.kit, root: hallPropsRoot });
// Niveau ÎLES : l'atelier des îles, un petit monde à part montré seul.
await bootYield();
const labRoot = new THREE.Group();
labRoot.name = 'atelier des îles';
labRoot.visible = false;
await bootYield();
scene.add(labRoot);
await bootYield();
const labIsles = createSkyIsles({ lite: LITE, sunDir: SUN_DIR, lodCenter: false });
labRoot.add(labIsles.root);
await bootYield();
const labPropsRoot = new THREE.Group();
labRoot.add(labPropsRoot);
await bootYield();
const labProps = createProps({ kit: labIsles.kit, root: labPropsRoot });
await bootYield();
const islePresets = createPresetStore();

await bootYield();
let level = 'hall';
// Marche avec l'avatar dans un domaine (T) : îles, fumée, béton.
await bootYield();
let walkMode = false;
await bootYield();
const WALK_LEVELS = ['isles', 'smoke', 'beton'];
// La pièce où vivent fumée, outils et constructions : la galerie ou l'atelier
// (même emprise, mêmes coordonnées).
await bootYield();
const inRoom = () => level === 'hall' || level === 'atelier';
// La galerie expose les travaux finis : on y est en visite, X passe en mode
// créatif (outils, fumée, construction, éditeur). Les domaines de travail
// (atelier, ville…) sont toujours ouverts à la création.
// En pause seulement dans l'édition PUBLIQUE (la galerie y reste en visite) ;
// rouvert dans le prototype (14/12/2026) : X créatif, G vol libre.
await bootYield();
const CREATIVE_PAUSED = PUBLIC;
await bootYield();
let creative = false;
try { creative = !CREATIVE_PAUSED && localStorage.getItem('ingaCreative') === '1'; } catch { /* stockage indisponible */ }
await bootYield();
const canCreate = () => inRoom() && (level !== 'hall' || creative);
await bootYield();
let worldHidden = false;
await bootYield();
const skyHemi = new THREE.HemisphereLight('#eef2f0', '#5c5e53', 0);
await bootYield();
scene.add(skyHemi);
await bootYield();
const sunShadow0 = sun.castShadow;

await bootYield();
// ---- Bac à fumée (niveau de travail isolé) ----------------------------------
// A plain tank on black: floor, four thick walls (mirrored into the smoke
// sim's terrain map so the smoke pools inside), the sun, and a fixed camera.
// No player — just spawn smoke spheres and watch them settle.
// open : les parois +x et +z (celles face à la caméra) sont retirées, la
// fumée s'échappe et s'étale sur le sol autour du bac.
await bootYield();
const BAC = { cx: 0, cz: 9, half: 14, wallT: 2, wallH: 4.5, open: true };
try { if (localStorage.getItem('ingaBacOpen') === '0') BAC.open = false; } catch { /* stockage indisponible */ }
// Une cellule (x, z) est-elle dans une paroi du bac ? Les parois −x et −z
// vont jusqu'au bord du domaine ; +x et +z n'existent que bac fermé.
await bootYield();
const bacWall = (wx, wz) => {
  const dx = wx - BAC.cx, dz = wz - BAC.cz, H = BAC.half, T = BAC.wallT;
  return dx < -H || dz < -H || (!BAC.open && ((dx > H && dx < H + T && dz < H + T) || (dz > H && dz < H + T && dx < H + T)));
};
await bootYield();
const sandboxRoot = new THREE.Group();
sandboxRoot.visible = false;
await bootYield();
{
  const conc = new THREE.MeshStandardMaterial({ color: '#3a3936', roughness: 0.95 });
  await bootYield();
  const dark = new THREE.MeshStandardMaterial({ color: '#232220', roughness: 0.97 });
  await bootYield();
  const add = (w, h, d, x, y, z, mat = conc) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    sandboxRoot.add(m);
    return m;
  };
  await bootYield();
  const span = BAC.half * 2 + BAC.wallT * 2;
  await bootYield();
  const floor = add(span + 8, 0.5, span + 8, BAC.cx, -0.25, BAC.cz, dark);
  await bootYield();
  floor.castShadow = false;
  await bootYield();
  add(span, BAC.wallH, BAC.wallT, BAC.cx, BAC.wallH / 2, BAC.cz - BAC.half - BAC.wallT / 2);
  await bootYield();
  add(span, BAC.wallH, BAC.wallT, BAC.cx, BAC.wallH / 2, BAC.cz + BAC.half + BAC.wallT / 2);
  await bootYield();
  add(BAC.wallT, BAC.wallH, BAC.half * 2, BAC.cx - BAC.half - BAC.wallT / 2, BAC.wallH / 2, BAC.cz);
  await bootYield();
  add(BAC.wallT, BAC.wallH, BAC.half * 2, BAC.cx + BAC.half + BAC.wallT / 2, BAC.wallH / 2, BAC.cz);
  // Bac invisible : seuls comptent ses contours dans le fluide (masques de
  // vitesse et cellules solides) — la fumée semble se heurter à des parois
  // absentes. Les mailles restent là pour les réafficher au besoin.
  await bootYield();
  for (const m of sandboxRoot.children) { m.visible = false; m.castShadow = false; }
}
await bootYield();
scene.add(sandboxRoot);
// Bac 2D : coupe verticale simulée sur GPU (voir smoke2d.js).
await bootYield();
const smoke2d = createSmoke2D(renderer, { cx: BAC.cx, cz: BAC.cz, half: BAC.half, wallT: BAC.wallT, wallH: BAC.wallH, open: BAC.open });
sandboxRoot.add(smoke2d.mesh);
await bootYield();
const bac2d = { on: false };
// Volume vide : dans le bac, le brouillard peint du monde est débranché.
await bootYield();
const emptyFogTex = new THREE.Data3DTexture(new Uint8Array(1), 1, 1, 1);
emptyFogTex.format = THREE.RedFormat;
emptyFogTex.needsUpdate = true;
await bootYield();
const smokeUI = document.createElement('div');
smokeUI.id = 'smokeBar';
smokeUI.style.display = 'none';
await bootYield();
{
  const mk = (label, on) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = label;
    b.addEventListener('click', on);
    smokeUI.append(b);
  };
  // Aussi au clavier (Espace, R) : voir les touches des stations.
  await bootYield();
  smokeUI.spawn = () => { if (bac2d.on) smoke2d.spawn(); else if (flAlgo.gpu) smoke3d.spawn(); else bacSpawn(); };
  await bootYield();
  smokeUI.clear = () => { if (bac2d.on) smoke2d.clear(); else if (flAlgo.gpu) smoke3d.clear(); else bacClear(); };
  await bootYield();
  mk('LÂCHER UNE BOUFFÉE <kbd>Espace</kbd>', () => smokeUI.spawn());
  await bootYield();
  mk('VIDER LE BAC <kbd>R</kbd>', () => smokeUI.clear());
  await bootYield();
  document.body.append(smokeUI);
}
await bootYield();
// ---- Fluide FFT du bac (Stam, « A Simple Fluid Solver based on the FFT ») ---
// La vitesse vit sur une grille 32³ : forces (poids de la fumée, confinement
// de vorticité), advection semi-lagrangienne, puis diffusion et projection à
// divergence nulle appliquées dans l'espace de Fourier (FFT 3D maison). La
// densité est advectée sur une grille fine propre au bac — le volume mondial
// (192×48×192 sur toute la carte) ne met que ~16 voxels en travers du bac,
// bien trop grossier pour lire des volutes — et rendue par le raymarcheur
// habituel dont setLevel détourne les uniforms. La FFT impose des bords
// périodiques : un masque amortit la vitesse aux limites du domaine et
// annule la composante normale contre les parois (glissement libre).
await bootYield();
const FL = {
  n: 32,                      // grille de vitesse (puissance de 2 pour la FFT)
  dn: { x: 64, y: 48, z: 64 },// grille de densité (texture du bac)
  min: new THREE.Vector3(BAC.cx - 16, -1, BAC.cz - 16),
  size: new THREE.Vector3(32, 22, 32),
  visc: 0.08,   // diffusion spectrale
  dissip: 0.07, // évaporation de la densité (fraction/s)
  weight: 5.5,  // fumée lourde : poids proportionnel à la densité
  swirl: 2.5,   // confinement de vorticité
};
FL.h = new THREE.Vector3(FL.size.x / FL.n, FL.size.y / FL.n, FL.size.z / FL.n);
// Le même solveur sert deux domaines : le bac (niveau de travail) et le hall
// de la galerie, où des sources posées par l'utilisateur émettent en continu.
// Le hall est une boîte fermée (sol, plafond, quatre murs) ; les bandes
// d'amortissement périodique du domaine tombent dans l'épaisseur des murs.
// Réglages de la fumée de la galerie (panneau V), conservés entre séances.
await bootYield();
const smokeSaved = (() => {
  try { return JSON.parse(localStorage.getItem('ingaSmoke')) || {}; } catch { return {}; }
})();
await bootYield();
const smokeNums = (defaults, saved) => {
  const o = { ...defaults };
  if (saved && typeof saved === 'object') for (const k in defaults) if (typeof defaults[k] === 'number' && Number.isFinite(saved[k])) o[k] = saved[k];
  return o;
};
await bootYield();
const SMOKE_SIM = smokeNums({ visc: 0.05, dissip: 0.08, weight: 3, swirl: 3 }, smokeSaved.sim);
await bootYield();
const FL_DOMAINS = {
  bac: { dn: { x: 80, y: 48, z: 80 }, min: [BAC.cx - 16, -1, BAC.cz - 16], size: [40, 22, 40], sim: { visc: FL.visc, dissip: FL.dissip, weight: FL.weight, swirl: FL.swirl } },
  // Hall : mailles de 25 cm (le bac en a de 50) — les volutes se lisent de près.
  hall: { dn: { x: 112, y: 40, z: 112 }, min: [-14, -1, (HALL.doorZ + HALL.north) / 2 - 14], size: [28, 10, 28], sim: SMOKE_SIM },
};
await bootYield();
let flDomain = '';
await bootYield();
const WORLD_FOG_INV = new THREE.Vector3(
  1 / (FOG_VOL.max.x - FOG_VOL.min.x),
  1 / (FOG_VOL.max.y - FOG_VOL.min.y),
  1 / (FOG_VOL.max.z - FOG_VOL.min.z));
await bootYield();
const BAC_FOG_INV = new THREE.Vector3(1 / FL.size.x, 1 / FL.size.y, 1 / FL.size.z);
await bootYield();
const flN3 = FL.n * FL.n * FL.n;
await bootYield();
const flU = new Float32Array(flN3), flV = new Float32Array(flN3), flW = new Float32Array(flN3);
await bootYield();
const flUr = new Float32Array(flN3), flUi = new Float32Array(flN3);
await bootYield();
const flVr = new Float32Array(flN3), flVi = new Float32Array(flN3);
await bootYield();
const flWr = new Float32Array(flN3), flWi = new Float32Array(flN3);
await bootYield();
const flCx = new Float32Array(flN3), flCy = new Float32Array(flN3);
await bootYield();
const flCz = new Float32Array(flN3), flCm = new Float32Array(flN3);
await bootYield();
const flMu = new Float32Array(flN3), flMv = new Float32Array(flN3), flMw = new Float32Array(flN3);
await bootYield();
const flKx = new Float32Array(FL.n), flKy = new Float32Array(FL.n), flKz = new Float32Array(FL.n);
await bootYield();
const flWxA = new Float32Array(FL.n), flWyA = new Float32Array(FL.n), flWzA = new Float32Array(FL.n);
// Grille de densité, allouée par flConfigure à la résolution du domaine.
await bootYield();
let bacScr = null; // tampons MacCormack de la densité, alloués à la demande
let bacD0, bacD1, bacTexData, bacSolid, bacFogTex; // bacSolid : 1 = mur, sol ou coquille vide du bord
// Boîtes englobantes [x0,x1,y0,y1,z0,z1] du contenu non nul de bacD0/bacD1 :
// l'advection ne parcourt que la zone enfumée (plus une marge de transport).
const bbD0 = [1, 0, 1, 0, 1, 0], bbD1 = [1, 0, 1, 0, 1, 0];
await bootYield();
const bbAdd = (b, x0, x1, y0, y1, z0, z1) => {
  if (b[1] < b[0]) { b[0] = x0; b[1] = x1; b[2] = y0; b[3] = y1; b[4] = z0; b[5] = z1; return; }
  if (x0 < b[0]) b[0] = x0; if (x1 > b[1]) b[1] = x1;
  if (y0 < b[2]) b[2] = y0; if (y1 > b[3]) b[3] = y1;
  if (z0 < b[4]) b[4] = z0; if (z1 > b[5]) b[5] = z1;
};
// Tables par axe : centres monde et coordonnées (grille vitesse) des cellules
// de densité, et cellule de densité la plus proche de chaque cellule vitesse.
await bootYield();
let dWx, dWy, dWz, dGx, dGy, dGz;
await bootYield();
const velDx = new Int32Array(FL.n), velDy = new Int32Array(FL.n), velDz = new Int32Array(FL.n);
await bootYield();
const flClamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
await bootYield();
// ---- Algorithmes du bac ------------------------------------------------------
// Chaque entrée est une façon différente d'obtenir des formes fines sans
// monter la résolution de la grille. Drapeaux : mac = advection MacCormack
// (vitesse et densité), reflect = advection-réflexion, vortex = particules de
// vorticité, particles = fumée portée par des particules, shade = détail
// ajouté au rendu (0 brut, 1 bruit fixe, 2 bruit advecté).
await bootYield();
const BAC_ALGOS = {
  stam: { name: 'Stam (référence)', mac: false, reflect: false, vortex: false, particles: false, shade: 0,
    info: 'Semi-lagrangien + FFT. Stable et bon marché, mais chaque pas floute la fumée : c\'est la base de comparaison. — Stam, 1999/2001.' },
  mac: { name: 'MacCormack', mac: true, reflect: false, vortex: false, particles: false, shade: 0,
    info: 'Advection aller-retour qui estime puis retire l\'erreur de flou (ordre 2), avec limiteur. Bords nets à grille égale ; ≈ 2× le coût d\'advection. — Selle, Fedkiw et al., 2008.' },
  reflect: { name: 'Advection-réflexion', mac: true, reflect: true, vortex: false, particles: false, shade: 0,
    info: 'La projection, qui dissipe l\'énergie, est remplacée à mi-pas par une réflexion qui la conserve : les tourbillons vivent bien plus longtemps. Deux projections par pas. — Zehnder, Narain, Thomaszewski, 2018.' },
  vortex: { name: 'Particules de vorticité', mac: true, reflect: false, vortex: true, particles: false, shade: 0,
    info: 'Quelques dizaines de particules transportent un tourbillon et le réinjectent dans la grille : la turbulence ne s\'éteint plus dans la maille. Coût négligeable. — Selle, Rasmussen, Fedkiw, 2005.' },
  noise: { name: 'Bruit procédural', mac: true, reflect: false, vortex: false, particles: false, shade: 1,
    info: 'La simulation reste grossière ; le rendu déforme et érode la densité avec du bruit fixe. Presque gratuit, mais le détail ne suit pas l\'écoulement. — Perlin ; Bridson et al. (curl noise), 2007.' },
  detail: { name: 'Bruit advecté', mac: true, reflect: false, vortex: false, particles: false, shade: 2,
    info: 'Le bruit de détail est transporté par le fluide (coordonnées de texture advectées, régénérées en alternance) : il s\'étire en filaments comme la vraie fumée. — Neyret, 2003 ; Kim, Thürey et al. (wavelet turbulence), 2008.' },
  particles: { name: 'Fumée en particules', mac: true, reflect: false, vortex: false, particles: true, shade: 0,
    info: 'La densité n\'est plus sur une grille : des dizaines de milliers de particules suivent la vitesse grossière. Aucune diffusion numérique, l\'advection chaotique étire des filaments très fins. — approche lagrangienne (FLIP/PIC ; Particle Flow Maps, 2024).' },
};
// Filière GPU (smoke3d.js) : la densité ne passe plus par JavaScript.
Object.assign(BAC_ALGOS, {
  gpuHybrid: { name: 'GPU · densité fine', gpu: 'hybrid', mac: true, reflect: false, vortex: false, particles: false, shade: 0,
    info: 'La vitesse reste le solveur FFT 32³ (déporté dans un Worker), mais la densité est advectée sur le GPU dans une grille bien plus fine, avec turbulence sous-maille, boîte qui suit la fumée, auto-ombrage et rendu demi-résolution accumulé.' },
  gpuFull: { name: 'GPU · solveur complet', gpu: 'full', mac: true, reflect: false, vortex: false, particles: false, shade: 0,
    info: 'Vitesse et densité entièrement sur le GPU (projection de Jacobi, grille de vitesse 64×48×64 dans la boîte qui suit la fumée). Plus aucun calcul de fluide côté CPU.' },
  gpuParticles: { name: 'GPU · particules', gpu: 'particles', mac: true, reflect: false, vortex: false, particles: false, shade: 0,
    info: 'Jusqu\'à un million de particules déplacées par le GPU dans la vitesse du solveur FFT (Worker) plus la turbulence sous-maille, éclairées par le volume de lumière.' },
});
// Boîtes construites dans la pièce (outil B) : obstacles pour le fluide.
await bootYield();
let roomBoxes = [];
await bootYield();
const inRoomBox = (x, y, z, mx = 0, my = 0, mz = 0) => roomBoxes.some((b) => Math.abs(x - b.x) < b.sx / 2 + mx && Math.abs(y - b.y) < b.sy / 2 + my && Math.abs(z - b.z) < b.sz / 2 + mz);
await bootYield();
const HALL_ALGO = { gpu: null, mac: false, reflect: false, vortex: false, particles: false, shade: 1 };
await bootYield();
let bacAlgoId = 'stam';
await bootYield();
const flAlgo = { ...HALL_ALGO };
await bootYield();
const BAC_VIEW = { gain: 1.8, lum: 0.3, detail: 1, particles: 40000 };
function flConfigure(kind, force = false) {
  if (kind === flDomain && !force) return;
  flDomain = kind;
  const dom = FL_DOMAINS[kind];
  const hall = kind === 'hall';
  FL.min.fromArray(dom.min);
  FL.size.fromArray(dom.size);
  FL.h.set(FL.size.x / FL.n, FL.size.y / FL.n, FL.size.z / FL.n);
  BAC_FOG_INV.set(1 / FL.size.x, 1 / FL.size.y, 1 / FL.size.z);
  Object.assign(FL, dom.sim);
  Object.assign(flAlgo, { gpu: null }, hall ? HALL_ALGO : BAC_ALGOS[bacAlgoId]);
  bacScr = null;
  FL.dn = dom.dn;
  {
    const cells = FL.dn.x * FL.dn.y * FL.dn.z;
    bacD0 = new Float32Array(cells); bacD1 = new Float32Array(cells);
    bacTexData = new Uint8Array(cells);
    bacSolid = new Uint8Array(cells);
    bacFogTex?.dispose();
    bacFogTex = new THREE.Data3DTexture(bacTexData, FL.dn.x, FL.dn.y, FL.dn.z);
    bacFogTex.format = THREE.RedFormat;
    bacFogTex.minFilter = THREE.LinearFilter;
    bacFogTex.magFilter = THREE.LinearFilter;
    bacFogTex.unpackAlignment = 1;
    bacFogTex.needsUpdate = true;
    dWx = new Float32Array(FL.dn.x); dWy = new Float32Array(FL.dn.y); dWz = new Float32Array(FL.dn.z);
    dGx = new Float32Array(FL.dn.x); dGy = new Float32Array(FL.dn.y); dGz = new Float32Array(FL.dn.z);
    bbD0[0] = bbD1[0] = 1; bbD0[1] = bbD1[1] = 0;
    if (fogPass) fogPass.uniforms.uSmokeVol.value = bacFogTex;
  }
  const solidAt = hall
    ? (wx, wy, wz) => wy < 0 || wy > HALL.wallTop || Math.abs(wx) > HALL.x || wz < HALL.doorZ || wz > HALL.north || inRoomBox(wx, wy, wz)
    : (wx, wy, wz) => wy < 0 || (wy < BAC.wallH && bacWall(wx, wz));
  const { x: dnx, y: dny, z: dnz } = FL.dn;
  const fill = (dW, dG, dn, min, size, h) => {
    for (let i = 0; i < dn; i++) {
      dW[i] = min + (i + 0.5) * size / dn;
      dG[i] = flClamp((dW[i] - min) / h - 0.5, 0, FL.n - 1.001);
    }
  };
  fill(dWx, dGx, dnx, FL.min.x, FL.size.x, FL.h.x);
  fill(dWy, dGy, dny, FL.min.y, FL.size.y, FL.h.y);
  fill(dWz, dGz, dnz, FL.min.z, FL.size.z, FL.h.z);
  for (let i = 0; i < FL.n; i++) {
    flWxA[i] = FL.min.x + (i + 0.5) * FL.h.x;
    flWyA[i] = FL.min.y + (i + 0.5) * FL.h.y;
    flWzA[i] = FL.min.z + (i + 0.5) * FL.h.z;
    velDx[i] = flClamp(Math.round((flWxA[i] - FL.min.x) * dnx / FL.size.x - 0.5), 0, dnx - 1);
    velDy[i] = dnx * flClamp(Math.round((flWyA[i] - FL.min.y) * dny / FL.size.y - 0.5), 0, dny - 1);
    velDz[i] = dnx * dny * flClamp(Math.round((flWzA[i] - FL.min.z) * dnz / FL.size.z - 0.5), 0, dnz - 1);
    // Nombres d'onde : k = 2π·m/L, m signé (moitié haute = fréquences négatives).
    const m = i === FL.n / 2 ? 0 : i < FL.n / 2 ? i : i - FL.n; // Nyquist à 0 : garde le champ réel
    flKx[i] = 2 * Math.PI * m / FL.size.x;
    flKy[i] = 2 * Math.PI * m / FL.size.y;
    flKz[i] = 2 * Math.PI * m / FL.size.z;
  }
  // Cellules solides de la grille densité : parois sous la crête, sous le sol,
  // plus une coquille d'un voxel toujours vide — le shader borne ses lectures
  // au volume (clamp), la coquille garantit que l'extérieur échantillonne 0.
  let i = 0;
  for (let iz = 0; iz < dnz; iz++) for (let iy = 0; iy < dny; iy++) for (let ix = 0; ix < dnx; ix++, i++) {
    const shell = ix === 0 || ix === dnx - 1 || iy === 0 || iy === dny - 1 || iz === 0 || iz === dnz - 1;
    bacSolid[i] = shell || solidAt(dWx[ix], dWy[iy], dWz[iz]) ? 1 : 0;
  }
  // Masques de vitesse : amorti aux bords du domaine (périodicité), vitesse
  // nulle dans les murs et sous le sol, composante normale seule annulée à
  // l'approche d'une paroi ou du sol (la fumée glisse, puis déborde par-dessus
  // la crête des murs où aucun masque ne s'applique).
  i = 0;
  for (let z = 0; z < FL.n; z++) for (let y = 0; y < FL.n; y++) for (let x = 0; x < FL.n; x++, i++) {
    const wx = flWxA[x], wy = flWyA[y], wz = flWzA[z];
    const a = Math.min(1,
      Math.min(wx - FL.min.x, FL.min.x + FL.size.x - wx) / 2,
      (FL.min.y + FL.size.y - wy) / 2,
      Math.min(wz - FL.min.z, FL.min.z + FL.size.z - wz) / 2);
    let mu = a, mv = a, mw = a;
    if (hall) {
      if (solidAt(wx, wy, wz)) { mu = mv = mw = 0; }
      else {
        mv *= flClamp(wy / 0.5, 0, 1) * flClamp((HALL.wallTop - wy) / 0.5, 0, 1);
        mu *= flClamp((HALL.x - Math.abs(wx)) / 1.0, 0, 1);
        mw *= flClamp(Math.min(wz - HALL.doorZ, HALL.north - wz) / 1.0, 0, 1);
        // Constructions : vitesse nulle dans toute cellule qui touche une
        // boîte (élargie d'une demi-cellule), même un mur plus fin qu'elle.
        if (inRoomBox(wx, wy, wz, FL.h.x * 0.5, FL.h.y * 0.5, FL.h.z * 0.5)) { mu = mv = mw = 0; }
      }
    } else if (wy < 0) { mu = mv = mw = 0; }
    else {
      mv *= flClamp(wy / 0.9, 0, 1);
      if (wy < BAC.wallH) {
        const dx = wx - BAC.cx, dz = wz - BAC.cz;
        if (bacWall(wx, wz)) { mu = mv = mw = 0; }
        else {
          // Composante normale annulée à l'approche des parois présentes.
          mu *= flClamp((dx + BAC.half) / 1.2, 0, 1);
          mw *= flClamp((dz + BAC.half) / 1.2, 0, 1);
          if (!BAC.open && dx < BAC.half && dz < BAC.half) {
            mu *= flClamp((BAC.half - dx) / 1.2, 0, 1);
            mw *= flClamp((BAC.half - dz) / 1.2, 0, 1);
          }
        }
      }
    }
    flMu[i] = Math.max(0, mu); flMv[i] = Math.max(0, mv); flMw[i] = Math.max(0, mw);
  }
}
flConfigure('hall'); // le jeu démarre dans la galerie ; setLevel rebascule
// Filière GPU du bac : domaine et parois du bac, vitesse du solveur FFT.
const smoke3d = createSmoke3D(renderer, {
  domain: FL_DOMAINS.bac,
  solidGLSL: `uniform float uBacOpen;
  float solidW(vec3 p) {
    if (p.y < 0.0) return 1.0;
    if (p.y >= ${BAC.wallH.toFixed(2)}) return 0.0;
    vec2 d = p.xz - vec2(${BAC.cx.toFixed(2)}, ${BAC.cz.toFixed(2)});
    float H = ${BAC.half.toFixed(2)}, T = ${BAC.wallT.toFixed(2)};
    if (d.x < -H || d.y < -H) return 1.0;
    if (uBacOpen < 0.5 && ((d.x > H && d.x < H + T && d.y < H + T) || (d.y > H && d.y < H + T && d.x < H + T))) return 1.0;
    return 0.0;
  }`,
  uniforms: { uBacOpen: { value: BAC.open ? 1 : 0 } },
  spawnCenter: [BAC.cx, BAC.cz],
  sunDir: SUN_DIR,
  velConfig: () => ({ min: FL_DOMAINS.bac.min, size: FL_DOMAINS.bac.size, geom: { kind: 'bac', cx: BAC.cx, cz: BAC.cz, half: BAC.half, wallT: BAC.wallT, wallH: BAC.wallH, open: BAC.open } }),
  depthTexture: () => (ssrPass ? ssrPass.beautyRenderTarget.depthTexture : null),
});
smoke3d.pass.camera = camera;
sandboxRoot.add(smoke3d.points);
composer.insertPass(smoke3d.pass, fogPass ? composer.passes.indexOf(fogPass) + 1 : 1);
// La même filière pour la galerie (« densité fine ») : domaine et parois du
// hall, sources de fumée, soleil réel (carte d'ombres) dans le volume de
// lumière, et grille resserrée autour du joueur. Elle a besoin de la
// profondeur de la scène, donc de la qualité ÉLEVÉE.
await bootYield();
const smoke3dHall = ssrPass ? createSmoke3D(renderer, {
  domain: FL_DOMAINS.hall,
  solidGLSL: `float solidW(vec3 p) {
    if (p.y < 0.0 || p.y > ${HALL.wallTop.toFixed(2)} || abs(p.x) > ${HALL.x.toFixed(2)} || p.z < ${HALL.doorZ.toFixed(2)} || p.z > ${HALL.north.toFixed(2)}) return 1.0;
    return boxSolid(p);
  }`,
  sunDir: SUN_DIR,
  velConfig: () => ({ min: FL_DOMAINS.hall.min, size: FL_DOMAINS.hall.size, geom: { kind: 'hall', X: HALL.x, doorZ: HALL.doorZ, north: HALL.north, top: HALL.wallTop, boxes: roomBoxes.map((b) => ({ x: b.x, y: b.y, z: b.z, sx: b.sx, sy: b.sy, sz: b.sz })) } }),
  depthTexture: () => ssrPass.beautyRenderTarget.depthTexture,
  shadow: () => (sun.castShadow && sun.shadow.map ? { map: sun.shadow.map.texture, matrix: sun.shadow.matrix } : null),
  defaults: { focus: true, follow: true },
}) : null;
if (smoke3dHall) {
  smoke3dHall.pass.camera = camera;
  composer.insertPass(smoke3dHall.pass, composer.passes.indexOf(smoke3d.pass) + 1);
}
// La fumée de la pièce où l'on se trouve.
await bootYield();
const roomSmoke = () => smoke3dHall;
// Emprise où l'on peut poser sources, lampes, murs : la pièce.
function setRoomBounds() {
  ROOM_LO.set(-HALL.x + 0.2, 0.1, HALL.doorZ + 0.2);
  ROOM_HI.set(HALL.x - 0.2, HALL.wallTop - 0.2, HALL.north - 0.2);
}
// Ombres du soleil : cadrées sur le hall.
function setSunRig() {
  const c = sun.shadow.camera;
  c.left = -19; c.right = 19; c.top = 27; c.bottom = -27; c.far = 100;
  sun.target.position.set(0, 2, 9);
  c.updateProjectionMatrix();
}
await bootYield();
const sunDist = () => 45;
// Sources et aspirateurs : un jeu pour la galerie et l'atelier (mêmes
// coordonnées), un autre pour la ville.
await bootYield();
let srcKey = 'room';
await bootYield();
const srcSets = { room: null, brutal: null };
function swapSources(key) {
  if (key === srcKey) return;
  const valid = (o) => o && [o.x, o.y, o.z].every(Number.isFinite);
  srcSets[srcKey] = { s: smokeSources.slice(), v: smokeVacs.slice() };
  if (!srcSets[key]) {
    const sv = key === 'brutal' ? smokeSaved.brutal || {} : {};
    srcSets[key] = { s: (sv.sources || []).filter(valid).map((o) => ({ ...SMOKE_SRC_DEFAULTS, color: '#ffffff', ...o, phase: Math.random() * 60 })), v: (sv.vacs || []).filter(valid).map((o) => ({ ...VAC_DEFAULTS, ...o })) };
  }
  smokeSources.length = 0; smokeSources.push(...srcSets[key].s);
  smokeVacs.length = 0; smokeVacs.push(...srcSets[key].v);
  srcKey = key;
  smokeSrcUI.resetSel?.();
}
await bootYield();
// ---- Mannequin de test animé ---------------------------------------------------
await bootYield();
const mannequin = createDummy({ parent: roomRoot });
await bootYield();
const _dumP = new THREE.Vector3(), _dumD = new THREE.Vector3();
function placeDummy() {
  camera.getWorldDirection(_dumD);
  _dumD.y = 0;
  if (_dumD.lengthSq() < 1e-6) _dumD.set(0, 0, -1);
  _dumD.normalize();
  _dumP.copy(camera.position).addScaledVector(_dumD, 3);
  // Pieds au sol de la pièce.
  _dumP.x = flClamp(_dumP.x, ROOM_LO.x, ROOM_HI.x); _dumP.z = flClamp(_dumP.z, ROOM_LO.z, ROOM_HI.z); _dumP.y = hallGround(_dumP.x, _dumP.z).y;
  return mannequin.place(_dumP, camera.position);
}
await bootYield();
// ---- Vue à la troisième personne (touche T) -----------------------------------
// Toute la logique du jeu continue de raisonner avec la caméra aux yeux du
// joueur. Juste avant le rendu, la caméra recule derrière un mannequin animé
// posé à la place du joueur, puis revient à sa place juste après.
await bootYield();
const avatar = createDummy({ parent: roomRoot });
// Par défaut on est en POV (première personne) ; T passe au mannequin vu de dos.
await bootYield();
let thirdPerson = false;
try { const v = localStorage.getItem('inga-pov-antenne'); if (v !== null) thirdPerson = v === '1'; } catch { /* stockage indisponible */ }
// Geste en cours (tir, lancer…) : il prime un instant sur la marche.
await bootYield();
let tpAct = '', tpActUntil = 0;
await bootYield();
const TP_ACTS = { craftPlace: ['Interact', 0.9], craftRemove: ['Punch_Jab', 0.45], plant: ['Punch_Jab', 0.45], torn: ['Sword_Attack', 0.7], gum: ['Spell_Simple_Shoot', 0.6], ball: ['Punch_Cross', 0.55], air: ['Spell_Simple_Shoot', 0.6], paint: ['Punch_Jab', 0.45], pistol: ['Pistol_Shoot', 0.3], musket: ['Pistol_Shoot', 0.6], hado: ['Spell_Simple_Shoot', 0.8] };
function avatarAct(toolId) { const a = TP_ACTS[toolId]; if (!a) return; tpAct = a[0]; tpActUntil = performance.now() + a[1] * 1000; tpAnim = ''; if (avatar.ready) avatar.play(tpAct); }
await bootYield();
const _tpEye = new THREE.Vector3(), _tpDir = new THREE.Vector3(), _tpFeet = new THREE.Vector3();
await bootYield();
let tpActive = false, tpAnim = '';
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyT' || e.repeat || e.target instanceof HTMLInputElement || !inRoom() || !started) return;
  thirdPerson = !thirdPerson;
  try { localStorage.setItem('inga-pov-antenne', thirdPerson ? '1' : '0'); } catch { /* quota */ }
});
function tpBegin(dt) {
  // Dans la galerie, c'est l'avatar-antenne et la vue à trois zones (viewBegin).
  tpActive = ((thirdPerson && inRoom() && level !== 'hall') || walkMode) && started && !godMode && !editor.isOpen;
  if (!tpActive) { if (avatar.placed) avatar.remove(); return; }
  // Le mannequin : aux pieds du joueur, tourné dans le sens du regard.
  // Dans un domaine, la pièce de la galerie est masquée : il passe dans la scène.
  avatar.setParent(inRoom() ? roomRoot : scene);
  _tpFeet.set(camera.position.x, camera.position.y - 1.58, camera.position.z);
  if (!avatar.placed) avatar.place(_tpFeet, null);
  avatar.position.copy(_tpFeet);
  avatar.setYaw(yaw + Math.PI);
  // Arme en main : posture de tir au repos.
  const armed = ['pistol', 'musket'].includes(TOOLS[toolIndex].id);
  if (seated) { const S = seated.seat; _tpFeet.set(seated.px + S.face.x * 0.18, S.floor, seated.pz + S.face.y * 0.18); avatar.position.copy(_tpFeet); }
  const want = seated ? 'Sitting_Idle_Loop' : !grounded ? 'Jump_Loop' : playerSpeed > 4.2 ? 'Jog_Fwd_Loop' : playerSpeed > 0.4 ? 'Walk_Loop' : armed ? 'Pistol_Idle_Loop' : 'Idle_Loop';
  if (avatar.ready && performance.now() > tpActUntil && want !== tpAnim) { tpAnim = want; avatar.play(want); }
  avatar.update(dt);
  // Caméra : derrière et au-dessus de l'épaule, sans traverser les murs.
  _tpEye.copy(camera.position);
  camera.getWorldDirection(_tpDir);
  let dist = 3.6, lift = 0.35;
  if (walkMode && level !== 'smoke') {
    // Dans un domaine : caméra plus haute au-dessus de l'épaule (les pentes
    // des îles ne la cachent pas), arrêtée avant le mur ou la roche derrière.
    lift = 0.8;
    camera.position.y += lift;
    const h = walkRay(camera.position, _tpDir.clone().negate(), dist + 0.3);
    if (h) dist = Math.max(0.5, h.distance - 0.3);
    lift = 0;
  }
  camera.position.addScaledVector(_tpDir, -dist);
  camera.position.y += lift;
  if (inRoom()) camera.position.set(flClamp(camera.position.x, ROOM_LO.x, ROOM_HI.x), flClamp(camera.position.y, 0.3, ROOM_HI.y), flClamp(camera.position.z, ROOM_LO.z, ROOM_HI.z));
  camera.updateMatrixWorld();
  if (fogPass) { fogPass.uniforms.uViewInv.value.copy(camera.matrixWorld); fogPass.uniforms.uCamPos.value.copy(camera.position); }
}
function tpEnd() {
  if (!tpActive) return;
  camera.position.copy(_tpEye);
  camera.updateMatrixWorld();
}
await bootYield();
let hallGpuReady = false, fireLit = false;
await bootYield();
// ---- Mode global des paramètres ----------------------------------------------
// Activé, la fumée a les mêmes réglages dans tous les niveaux : la galerie et
// l'atelier (qui partagent déjà SMOKE_SIM / SMOKE_VIEW) et le bac, qui sinon
// garde les siens. La référence commune est celle de la galerie ; régler un
// curseur dans le bac la met à jour, et inversement à l'entrée dans le bac.
await bootYield();
let globalParams = false;
try { globalParams = localStorage.getItem('ingaGlobal') === '1'; } catch { /* stockage indisponible */ }
await bootYield();
const GAIN_K = 0.123; // opacité galerie → opacité de la filière GPU
function shareToBac() {
  for (const k of ['weight', 'swirl', 'dissip', 'visc']) { FL_DOMAINS.bac.sim[k] = SMOKE_SIM[k]; smoke3d.params[k] = SMOKE_SIM[k]; if (flDomain === 'bac') FL[k] = SMOKE_SIM[k]; }
  smoke3d.setSim();
  smoke2d.params.weight = SMOKE_SIM.weight; smoke2d.params.dissip = SMOKE_SIM.dissip;
  BAC_VIEW.gain = SMOKE_VIEW.gain * GAIN_K; BAC_VIEW.lum = SMOKE_VIEW.lum;
  const P = smoke3d.params;
  P.turb = SMOKE_VIEW.turb; P.simHz = SMOKE_VIEW.simHz; P.march = SMOKE_VIEW.march; P.halfRes = !SMOKE_VIEW.full;
  if (P.res !== SMOKE_VIEW.res && smoke3d.fits(SMOKE_VIEW.res)) smoke3d.setRes(SMOKE_VIEW.res);
  if (P.lightFull !== !!SMOKE_VIEW.lightFull) smoke3d.setLightFull(!!SMOKE_VIEW.lightFull);
  if (P.velN !== (SMOKE_VIEW.vel64 ? 64 : 32)) smoke3d.setVelN(SMOKE_VIEW.vel64 ? 64 : 32);
}
function shareFromBac() {
  for (const k of ['weight', 'swirl', 'dissip', 'visc']) SMOKE_SIM[k] = FL_DOMAINS.bac.sim[k];
  SMOKE_VIEW.gain = BAC_VIEW.gain / GAIN_K; SMOKE_VIEW.lum = BAC_VIEW.lum;
  const P = smoke3d.params;
  SMOKE_VIEW.turb = P.turb; SMOKE_VIEW.simHz = P.simHz; SMOKE_VIEW.march = P.march; SMOKE_VIEW.full = P.halfRes ? 0 : 1;
  SMOKE_VIEW.res = P.res; SMOKE_VIEW.lightFull = P.lightFull ? 1 : 0; SMOKE_VIEW.vel64 = P.velN === 64 ? 1 : 0;
  smokeSrcUI.save?.();
}
// La galerie (ou l'atelier) reprend les réglages communs en y entrant.
function applyRoomParams() {
  if (!roomSmoke()) return;
  Object.assign(roomSmoke().params, SMOKE_SIM);
  roomSmoke().setSim();
  const P = roomSmoke().params;
  if (!roomSmoke()._ready) return; // le premier pas applique tout
  if (P.res !== SMOKE_VIEW.res && roomSmoke().fits(SMOKE_VIEW.res)) roomSmoke().setRes(SMOKE_VIEW.res);
  if (P.lightFull !== !!SMOKE_VIEW.lightFull) roomSmoke().setLightFull(!!SMOKE_VIEW.lightFull);
  if (P.velN !== (SMOKE_VIEW.vel64 ? 64 : 32)) roomSmoke().setVelN(SMOKE_VIEW.vel64 ? 64 : 32);
}
function setGlobalParams(on) {
  globalParams = on;
  try { localStorage.setItem('ingaGlobal', on ? '1' : '0'); } catch { /* quota */ }
  // Les valeurs du niveau où l'on se trouve deviennent la référence.
  if (on && level === 'smoke') shareFromBac();
  smokeSrcUI.refresh?.(); smokeUI.refresh?.();
}
await bootYield();
const globalCheck = (parent, accent) => {
  const lab = document.createElement('label');
  lab.style.cssText = 'display:flex;align-items:center;gap:8px;margin:8px 0 2px;cursor:pointer;letter-spacing:.04em';
  const inp = document.createElement('input');
  inp.type = 'checkbox'; inp.style.accentColor = accent;
  inp.addEventListener('change', () => setGlobalParams(inp.checked));
  lab.append(inp, document.createTextNode('Mode global : mêmes paramètres partout'));
  lab.title = 'Poids, dissipation, tourbillons, viscosité, opacité, luminosité et réglages de qualité identiques dans la galerie, l\'atelier et le bac.';
  parent.append(lab);
  return () => { inp.checked = globalParams; };
};
await bootYield();
// ---- Atelier : niveau vierge à construire (outil B) ---------------------------
// Même emprise que la galerie, monde masqué : une dalle, et ce que l'on pose.
await bootYield();
const ROOM_LO = new THREE.Vector3(-HALL.x + 0.2, 0.1, HALL.doorZ + 0.2);
await bootYield();
const ROOM_HI = new THREE.Vector3(HALL.x - 0.2, HALL.wallTop - 0.2, HALL.north - 0.2);
await bootYield();
const atelierRoot = new THREE.Group();
atelierRoot.visible = false;
await bootYield();
const atelierFloor = { color: '#ecebe7', set: null };
await bootYield();
{
  const slab = new THREE.Mesh(new THREE.BoxGeometry(HALL.x * 2, 0.4, HALL.north - HALL.doorZ), new THREE.MeshStandardMaterial({ color: '#ecebe7', roughness: 0.95 }));
  await bootYield();
  slab.position.set(0, -0.2, (HALL.north + HALL.doorZ) / 2);
  await bootYield();
  slab.receiveShadow = true;
  await bootYield();
  atelierRoot.add(slab);
  await bootYield();
  const grid = new THREE.GridHelper(24, 24, 0xffffff, 0xffffff);
  await bootYield();
  grid.position.set(0, 0.005, (HALL.north + HALL.doorZ) / 2);
  await bootYield();
  grid.material.transparent = true;
  await bootYield();
  atelierRoot.add(grid);
  // Couleur du sol, au choix (outil B) ; le quadrillage reste lisible : plus
  // sombre que le sol s'il est clair, plus clair s'il est sombre.
  await bootYield();
  atelierFloor.set = (hex) => {
    atelierFloor.color = hex;
    slab.material.color.set(hex);
    const c = slab.material.color, lum = 0.3 * c.r + 0.59 * c.g + 0.11 * c.b;
    grid.material.color.set(lum > 0.25 ? 0x000000 : 0xffffff);
    grid.material.opacity = lum > 0.25 ? 0.16 : 0.12;
    try { localStorage.setItem('ingaAtelierFloor', hex); } catch { /* quota */ }
  };
  await bootYield();
  let saved = null;
  await bootYield();
  try { saved = localStorage.getItem('ingaAtelierFloor'); } catch { /* stockage indisponible */ }
  await bootYield();
  atelierFloor.set(/^#[0-9a-f]{6}$/i.test(saved || '') ? saved : '#ecebe7');
}
await bootYield();
scene.add(atelierRoot);
await bootYield();
const ATELIER_BG = new THREE.Color('#131517');
await bootYield();
const SUN_DIR0 = SUN_DIR.clone();
await bootYield();
const SUN_DEFAULTS = { color: SUN_COLOR, intensity: 3.6, az: (Math.atan2(SUN_DIR.x, SUN_DIR.z) * 180 / Math.PI + 360) % 360, el: Math.asin(SUN_DIR.y) * 180 / Math.PI };
await bootYield();
const _sunBase = new THREE.Color(SUN_COLOR), _sunC = new THREE.Color();
await bootYield();
let maskTimer = 0;
await bootYield();
let roomLamps = []; // lampes fixes de la pièce, déjà converties pour la fumée
// Applique soleil, lampes et obstacles d'une construction à la scène et à la fumée.
function applyBuild(data, geometry) {
  roomBoxes = data.boxes;
  roomSmoke()?.setSolids(data.boxes);
  // Lampes de la construction.
  const lamps = data.lights.map((l) => ({ x: l.x, y: l.y, z: l.z, color: l.color, intensity: l.intensity, range: l.range }));
  roomLamps = lamps.slice(0, 8).map((l) => {
    _sunC.set(l.color);
    const k = l.intensity * 0.11;
    return { x: l.x, y: l.y, z: l.z, range: l.range, r: _sunC.r * k, g: _sunC.g * k, b: _sunC.b * k };
  });
  roomSmoke()?.setLights(roomLamps);
  // Soleil : couleur et intensité partout ; direction dans l'atelier seulement.
  const sd = inRoom() ? data.sun : SUN_DEFAULTS;
  sun.color.set(sd.color);
  if (inRoom()) sun.intensity = sd.intensity;
  _sunC.set(sd.color);
  const k = 2.6 * sd.intensity / 3.6;
  const r = _sunC.r / _sunBase.r * k, g = 0.92 * _sunC.g / _sunBase.g * k, b = 0.78 * _sunC.b / _sunBase.b * k;
  roomSmoke()?.setSunColor(r, g, b);
  if (fogPass) fogPass.uniforms.uSunCol.value.set(r, g, b);
  if (level === 'atelier') {
    const el = sd.el * Math.PI / 180, az = sd.az * Math.PI / 180;
    SUN_DIR.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
  } else SUN_DIR.copy(SUN_DIR0);
  sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, sunDist());
  if (fogPass) fogPass.uniforms.uSunDir.value.copy(SUN_DIR);
  if (geometry) {
    // Les masques de vitesse du solveur suivent, un peu après la dernière retouche.
    clearTimeout(maskTimer);
    maskTimer = setTimeout(() => { if (flDomain === 'hall') { flConfigure('hall', true); roomSmoke()?.reconfigure(true); } }, 350);
  }
}
await bootYield();
const builder = createBuilder({
  root: roomRoot, camera, renderer, lo: ROOM_LO, hi: ROOM_HI, sunDefaults: SUN_DEFAULTS,
  canUse: () => canCreate() && started && !fogBrush.open && !smokeSrcUI.open,
  canAimSun: () => level === 'atelier',
  floor: { get: () => (level === 'atelier' ? atelierFloor.color : undefined), set: (v) => atelierFloor.set(v) },
  onChange: applyBuild,
  releaseMouse: () => { devMenuSuppress = performance.now(); document.exitPointerLock?.(); },
});
builder.load('hall');
await bootYield();
// ---- Balles lancées (galerie) -------------------------------------------------
// Clic gauche, souris capturée, aucun outil ouvert : une balle part dans
// l'axe du regard, rebondit sur le sol, les murs et le plafond du hall, et
// bouscule la fumée sur son passage.
await bootYield();
const BALL = { r: 0.16, max: 8, life: 14, speed: 15 };
await bootYield();
const balls = [];
await bootYield();
const ballGeo = new THREE.SphereGeometry(BALL.r, 20, 14);
await bootYield();
const ballMat = new THREE.MeshStandardMaterial({ color: '#d9cdb8', roughness: 0.55 });
await bootYield();
const _ballDir = new THREE.Vector3();
function throwBall() {
  camera.getWorldDirection(_ballDir);
  let b = balls.length >= BALL.max ? balls.shift() : null;
  if (!b) {
    b = { mesh: new THREE.Mesh(ballGeo, ballMat), p: new THREE.Vector3(), v: new THREE.Vector3(), age: 0 };
    b.mesh.castShadow = true;
    roomRoot.add(b.mesh);
  }
  b.p.copy(camera.position).addScaledVector(_ballDir, 0.5);
  b.p.y -= 0.12;
  b.v.copy(_ballDir).multiplyScalar(BALL.speed).add(_bodySm);
  b.age = 0;
  b.mesh.visible = true;
  balls.push(b);
}
await bootYield();
const _bp = new THREE.Vector3();
function ballsStep(dt) {
  const r = BALL.r, xM = HALL.x - r, zLo = HALL.doorZ + r, zHi = HALL.north - r, yHi = HALL.wallTop - r;
  for (let i = balls.length - 1; i >= 0; i--) {
    const b = balls[i];
    b.age += dt;
    if (b.age > BALL.life) { b.mesh.visible = false; roomRoot.remove(b.mesh); balls.splice(i, 1); continue; }
    // Deux sous-pas : une balle rapide ne traverse pas le sol.
    for (let k = 0; k < 2; k++) {
      const h = dt / 2;
      b.v.y -= 9.3 * h;
      b.p.addScaledVector(b.v, h);
      if (b.p.x > xM) { b.p.x = xM; b.v.x *= -0.6; } else if (b.p.x < -xM) { b.p.x = -xM; b.v.x *= -0.6; }
      if (b.p.z > zHi) { b.p.z = zHi; b.v.z *= -0.6; } else if (b.p.z < zLo) { b.p.z = zLo; b.v.z *= -0.6; }
      if (b.p.y > yHi) { b.p.y = yHi; b.v.y *= -0.5; }
      const gy = hallGround(b.p.x, b.p.z).y + r;
      if (b.p.y < gy) {
        b.p.y = gy;
        if (b.v.y < 0) b.v.y *= -0.55;
        if (Math.abs(b.v.y) < 0.6) b.v.y = 0;
        const fr = Math.max(0, 1 - 2.2 * h); // roulement
        b.v.x *= fr; b.v.z *= fr;
      }
    }
    b.mesh.position.copy(b.p);
  }
}
// Boule d'air : un souffle sans matière. Pas de gravité, elle file droit en
// ralentissant, meurt contre un mur ou quand elle s'essouffle. Elle n'agit que
// sur la fumée et reste invisible ; taille et vitesse se règlent dans le panneau V.
await bootYield();
const airBalls = [];
function throwAir() {
  camera.getWorldDirection(_ballDir);
  const size = SMOKE_VIEW.airSize;
  let a = airBalls.length >= 4 ? airBalls.shift() : null;
  if (!a) {
    a = { p: new THREE.Vector3(), v: new THREE.Vector3(), age: 0, r: size };
  }
  a.r = size;
  a.p.copy(camera.position).addScaledVector(_ballDir, 0.4 + size);
  // vt : la vitesse de croisière ; la boule part lentement puis accélère.
  a.vt = _ballDir.clone().multiplyScalar(SMOKE_VIEW.airSpeed);
  a.v.copy(a.vt).multiplyScalar(0.3);
  a.age = 0;
  airBalls.push(a);
  // Une boule pleine de fumée blanche : un nuage compact naît dans la boule,
  // qui l'emporte et le traverse en accélérant — c'est lui qui rend le
  // souffle visible.
  if (SMOKE_VIEW.airSmoke > 0) puff(a.p, a.vt.clone().multiplyScalar(0.5), 80 * SMOKE_VIEW.airSmoke, size * SMOKE_VIEW.airCloud, 0.22, '#ffffff', 2.6);
}
function airStep(dt) {
  for (let i = airBalls.length - 1; i >= 0; i--) {
    const a = airBalls[i];
    a.age += dt;
    // Accélération en 0,35 s, puis lent essoufflement.
    if (a.vt) {
      a.vt.multiplyScalar(Math.exp(-0.55 * dt));
      const k = Math.min(1, a.age / Math.max(0.02, SMOKE_VIEW.airAccel));
      a.v.copy(a.vt).multiplyScalar(0.3 + 0.7 * k * k * (3 - 2 * k));
    } else a.v.multiplyScalar(Math.exp(-0.55 * dt));
    _bp.copy(a.p);
    a.p.addScaledVector(a.v, dt);
    const sp = (a.vt || a.v).length();
    // Murs, sol, plafond et constructions arrêtent la boule : elle s'écrase,
    // et son souffle s'étale en étoile le long de la surface (le nuage
    // qu'elle porte s'aplatit contre le mur au lieu de le traverser).
    const res = paintHit(_bp, a.p, _ph);
    if (res === 'hit') {
      const n = _ph.normal, at = _ph.point.clone().addScaledVector(n, Math.min(0.5, a.r * 0.5));
      _pt1.set(n.y, n.z, n.x).addScaledVector(n, -(n.y * n.x + n.z * n.y + n.x * n.z)).normalize();
      _pt2.crossVectors(n, _pt1);
      for (let k = 0, m = 9; k < m; k++) {
        const ang = (k + Math.random() * 0.6) / m * Math.PI * 2, v = sp * (0.45 + 0.35 * Math.random());
        const gv = _pt1.clone().multiplyScalar(Math.cos(ang) * v).addScaledVector(_pt2, Math.sin(ang) * v).addScaledVector(n, 0.8);
        shots.push({ kind: 'gust', p: at.clone(), prev: at.clone(), v: gv, age: 0, life: 0.35 + Math.random() * 0.4, g: 0, r: Math.max(0.35, a.r * 0.6), cap: 16, gain: 2.2, id: ++shotSeq, mesh: null, dead: 0 });
      }
    }
    if (res || sp < 1.2 || a.age > 5) airBalls.splice(i, 1);
  }
}
// Pistolet à peinture : des gouttes colorées, soumises à la gravité, qui
// s'écrasent en taches sur le sol, les murs et les constructions. Chaque tache
// fraîche fume un peu, de sa couleur, pendant quelques secondes.
await bootYield();
const PAINT = { speed: 17, life: 7, max: 800, color: '#ff3b6b', random: true, smoke: 1, bubbles: 1, size: 1 };
try { Object.assign(PAINT, JSON.parse(localStorage.getItem('ingaPaint')) || {}); } catch { /* réglages illisibles */ }
await bootYield();
const PAINT_PALETTE = ['#ff3b6b', '#ff9a1f', '#ffe21f', '#3ddc6a', '#22c8ff', '#7a5cff', '#ff5cf0'];
await bootYield();
const paintShots = [], paintSplats = [];
await bootYield();
const paintDropGeo = new THREE.SphereGeometry(0.34, 16, 12); // un énorme ballon ; ses éclaboussures sont réduites
// Quelques formes de tache : un contour irrégulier et des éclaboussures.
const paintGeos = [0, 1, 2, 3, 4].map(() => {
  const sh = new THREE.Shape();
  const N = 18, ph = Math.random() * 9;
  for (let i = 0; i <= N; i++) {
    const a = i / N * Math.PI * 2;
    const r = 1 + 0.22 * Math.sin(a * 3 + ph) + 0.16 * Math.sin(a * 5 + ph * 2.3) + 0.1 * Math.sin(a * 9 + ph * 0.7);
    if (i === 0) sh.moveTo(Math.cos(a) * r, Math.sin(a) * r); else sh.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  const parts = [new THREE.ShapeGeometry(sh)];
  for (let k = 0, n = 5 + (Math.random() * 5 | 0); k < n; k++) {
    const a = Math.random() * Math.PI * 2, d = 1.25 + Math.random() * 0.9;
    const c = new THREE.CircleGeometry(0.07 + Math.random() * 0.16, 10);
    c.translate(Math.cos(a) * d, Math.sin(a) * d, 0);
    parts.push(c);
  }
  return mergeGeometries(parts.map((g) => g.toNonIndexed()));
});
await bootYield();
const _pn = new THREE.Vector3(), _pz = new THREE.Vector3(0, 0, 1), _pc = new THREE.Color();
function shootPaint() {
  camera.getWorldDirection(_ballDir);
  const color = PAINT.random ? PAINT_PALETTE[Math.random() * PAINT_PALETTE.length | 0] : PAINT.color;
  const m = new THREE.Mesh(paintDropGeo, new THREE.MeshBasicMaterial({ color }));
  roomRoot.add(m);
  const p = camera.position.clone().addScaledVector(_ballDir, 0.9);
  p.y -= 0.2;
  const v = _ballDir.clone().multiplyScalar(PAINT.speed).add(_bodySm);
  v.y += 2.2; // lancé en cloche
  v.x += (Math.random() - 0.5) * 0.6; v.y += (Math.random() - 0.5) * 0.6; v.z += (Math.random() - 0.5) * 0.6;
  paintShots.push({ mesh: m, p, v, prev: p.clone(), color, child: false });
}
await bootYield();
const _pt1 = new THREE.Vector3(), _pt2 = new THREE.Vector3(), _pb = new THREE.Matrix4();
await bootYield();
const _ph = { point: new THREE.Vector3(), normal: new THREE.Vector3() }, _pa = new THREE.Vector3(), _pq = new THREE.Vector3();
// Première surface entre a et b (ville : vraie géométrie ; pièce : sol, murs,
// plafond, constructions). Remplit out.point / out.normal. « lost » : sorti
// du niveau sans rien toucher.
function paintHit(a, b, out) {
  const p = out.point.copy(b), n = out.normal;
  for (const bx of roomBoxes) {
    const hx = bx.sx / 2, hy = bx.sy / 2, hz = bx.sz / 2;
    if (Math.abs(p.x - bx.x) > hx || Math.abs(p.y - bx.y) > hy || Math.abs(p.z - bx.z) > hz) continue;
    // La face touchée est celle que le projectile vient de franchir.
    if (Math.abs(a.x - bx.x) > hx) { n.set(Math.sign(a.x - bx.x), 0, 0); p.x = bx.x + n.x * hx; }
    else if (Math.abs(a.y - bx.y) > hy) { n.set(0, Math.sign(a.y - bx.y), 0); p.y = bx.y + n.y * hy; }
    else { n.set(0, 0, Math.sign(a.z - bx.z) || 1); p.z = bx.z + n.z * hz; }
    return 'hit';
  }
  const gy = hallGround(p.x, p.z).y;
  if (p.y < gy) { p.y = gy; n.set(0, 1, 0); return 'hit'; }
  if (Math.abs(p.x) > HALL.x || p.z < HALL.doorZ || p.z > HALL.north || p.y > HALL.wallTop) {
    if (level === 'atelier') return 'lost'; // pas de murs d'enceinte
    if (p.y > HALL.wallTop) { p.y = HALL.wallTop; n.set(0, -1, 0); }
    else if (Math.abs(p.x) > HALL.x) { n.set(-Math.sign(p.x), 0, 0); p.x = Math.sign(p.x) * HALL.x; }
    else if (p.z < HALL.doorZ) { p.z = HALL.doorZ; n.set(0, 0, 1); }
    else { p.z = HALL.north; n.set(0, 0, -1); }
    return 'hit';
  }
  return '';
}
// Pose une tache : x le long de `t` (sens du tir), z la normale.
function paintBlob(pos, n, t, color, sx, sy, emit) {
  if (paintDecals) {
    // Peinture projetée : aucune plaque, donc rien qui dépasse des surfaces.
    paintDecals.add(pos, n, t, color, sy, Math.max(0, Math.min(1, sx / sy - 1)));
    if (paintSplats.length >= PAINT.max) paintSplats.shift();
    _pq.copy(t).addScaledVector(n, -t.dot(n));
    if (_pq.lengthSq() < 1e-4) _pq.set(n.y, n.z, n.x).addScaledVector(n, -(n.y * n.x + n.z * n.y + n.x * n.z));
    _pq.normalize();
    const q = new THREE.Quaternion().setFromRotationMatrix(_pb.makeBasis(_pq, _pa.crossVectors(n, _pq), n));
    _pc.set(color);
    paintSplats.push({ mesh: { quaternion: q, position: pos.clone().addScaledVector(n, 0.012), material: { dispose() {} } }, seed: Math.random() * 100, s: Math.min(sx, sy), emit, x: pos.x + n.x * 0.25, y: pos.y + n.y * 0.25, z: pos.z + n.z * 0.25, nx: n.x, ny: n.y, nz: n.z, r: _pc.r, g: _pc.g, b: _pc.b, age: 0 });
    return;
  }
  if (paintSplats.length >= PAINT.max) { const old = paintSplats.shift(); roomRoot.remove(old.mesh); old.mesh.material.dispose(); }
  const mesh = new THREE.Mesh(paintGeos[Math.random() * paintGeos.length | 0], new THREE.MeshStandardMaterial({ color, roughness: 0.32, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: THREE.DoubleSide, depthWrite: false }));
  // Les taches ne s'écrivent pas dans la profondeur et se dessinent dans
  // l'ordre des tirs : deux taches superposées ne scintillent plus.
  mesh.renderOrder = 5 + (paintOrder++ % 100000) * 1e-4;
  mesh.position.copy(pos).addScaledVector(n, 0.012);
  _pq.copy(t).addScaledVector(n, -t.dot(n));
  if (_pq.lengthSq() < 1e-4) _pq.set(n.y, n.z, n.x).addScaledVector(n, -(n.y * n.x + n.z * n.y + n.x * n.z));
  _pq.normalize();
  mesh.quaternion.setFromRotationMatrix(_pb.makeBasis(_pq, _pa.crossVectors(n, _pq), n));
  mesh.rotateZ((Math.random() - 0.5) * 0.5);
  mesh.scale.set(sx, sy, 1);
  mesh.receiveShadow = true;
  roomRoot.add(mesh);
  _pc.set(color);
  paintSplats.push({ mesh, seed: Math.random() * 100, s: Math.min(sx, sy), emit, x: pos.x + n.x * 0.25, y: pos.y + n.y * 0.25, z: pos.z + n.z * 0.25, nx: n.x, ny: n.y, nz: n.z, r: _pc.r, g: _pc.g, b: _pc.b, age: 0 });
}
// Un énorme ballon de peinture qui éclate. Le cœur est une grande tache ;
// autour, des dizaines de taches moyennes sont plaquées sur le relief réel
// (chacune cherche sa surface), étalées dans le sens du tir d'autant plus que
// l'angle est rasant ; enfin une gerbe d'éclaboussures s'envole et retombe
// plus loin, là où le terrain l'arrête.
// -- Particules de peinture (peinture projetée) ---------------------------------
// À l'éclatement, le ballon libère un nuage de gouttes de tailles et de
// vitesses variées. Chacune vole, vit quelques secondes, et peint là où elle
// touche — une petite tache étirée selon son propre angle d'arrivée — en
// provoquant parfois une mini-explosion de gouttelettes. La forme finale
// vient donc de la physique et du relief, jamais deux fois la même.
await bootYield();
const PP_MAX = 2400;
await bootYield();
const pp = [];
await bootYield();
const ppMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial(), PP_MAX);
ppMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
ppMesh.count = 0;
ppMesh.frustumCulled = false;
roomRoot.add(ppMesh);
await bootYield();
const _ppM = new THREE.Matrix4(), _ppQ = new THREE.Quaternion(), _ppS = new THREE.Vector3(), _ppC = new THREE.Color(), _ppV = new THREE.Vector3();
function ppSpawn(p, v, color, size, gen, life) {
  if (pp.length >= PP_MAX) return;
  pp.push({ p: p.clone(), prev: p.clone(), v: v.clone(), color, size, gen, life, age: 0 });
}
// L'éclatement lui-même : chaque ballon tire au sort son caractère (nombre de
// gouttes, ouverture de la gerbe, part de grosses gouttes, élan conservé).
function paintBurst(pos, n, v, color) {
  const S = PAINT.size, speed = v.length() || 1, vn = v.dot(n);
  _pt1.copy(v).addScaledVector(n, -vn);
  const graze = Math.min(1, _pt1.length() / speed);
  if (_pt1.lengthSq() < 1e-4) _pt1.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).addScaledVector(n, -_pt1.dot(n));
  _pt1.normalize();
  _pt2.crossVectors(n, _pt1);
  const count = 55 + (Math.random() * 70 | 0), fan = 0.35 + Math.random() * 0.65, carry = 0.25 + Math.random() * 0.55, lift = 0.6 + Math.random() * 1.1, heavy = 0.02 + Math.random() * 0.05;
  const origin = pos.clone().addScaledVector(n, 0.1);
  for (let k = 0; k < count; k++) {
    const a = (Math.random() * 2 - 1) * Math.PI * (1 - (1 - fan) * graze), r = Math.random();
    const big = Math.random() < heavy;
    _ppV.copy(_pt1).multiplyScalar(speed * graze * carry * (0.3 + 0.9 * r) + Math.cos(a) * (1 + 6 * Math.random()))
      .addScaledVector(_pt2, Math.sin(a) * (1 + 6 * Math.random()))
      .addScaledVector(n, (1 + 5.5 * Math.random() * Math.random()) * lift + Math.abs(vn) * 0.12);
    if (big) _ppV.multiplyScalar(0.6);
    ppSpawn(origin, _ppV, color, (big ? 0.13 + Math.random() * 0.12 : 0.025 + Math.random() * Math.random() * 0.085) * S, 1, 1.2 + Math.random() * 1.6);
  }
}
function ppStep(dt) {
  let n = 0;
  for (let i = pp.length - 1; i >= 0; i--) {
    const q = pp[i];
    q.age += dt;
    let res = '';
    for (let k = 0; k < 2 && !res; k++) {
      const h = dt / 2;
      q.prev.copy(q.p);
      q.v.y -= 9.3 * h;
      q.v.multiplyScalar(1 - 0.35 * h); // un peu de traînée
      q.p.addScaledVector(q.v, h);
      res = paintHit(q.prev, q.p, _ph);
    }
    if (res === 'hit') {
      const sp = q.v.length() || 1, vn = q.v.dot(_ph.normal);
      const graze = Math.min(1, Math.sqrt(Math.max(0, sp * sp - vn * vn)) / sp);
      const R = q.size * (2.4 + Math.min(sp, 14) * 0.16);
      // Motif complet (gouttelettes, coulures) seulement pour une grosse goutte sur une paroi.
      paintDecals.add(_ph.point, _ph.normal, q.v, q.color, R, graze, R < 0.2 || Math.abs(_ph.normal.y) > 0.6);
      if (q.size > 0.12 * PAINT.size) {
        // Grosse goutte : elle bout et fume comme le cœur de l'éclat.
        _pc.set(q.color);
        if (paintSplats.length >= PAINT.max) paintSplats.shift();
        const quat = new THREE.Quaternion().setFromUnitVectors(_pz, _ph.normal);
        paintSplats.push({ mesh: { quaternion: quat, position: _ph.point.clone().addScaledVector(_ph.normal, 0.012), material: { dispose() {} } }, seed: Math.random() * 100, s: R, emit: true, x: _ph.point.x + _ph.normal.x * 0.25, y: _ph.point.y + _ph.normal.y * 0.25, z: _ph.point.z + _ph.normal.z * 0.25, nx: _ph.normal.x, ny: _ph.normal.y, nz: _ph.normal.z, r: _pc.r, g: _pc.g, b: _pc.b, age: 0 });
      }
      if (q.gen === 1 && q.size > 0.045 * PAINT.size) {
        // Mini-explosion : quelques gouttelettes rebondissent et repeignent autour.
        const nn = _ph.normal, base = _ph.point.clone().addScaledVector(nn, 0.04);
        for (let k = 0, m = 1 + (Math.random() * (q.size > 0.12 ? 6 : 3) | 0); k < m; k++) {
          _ppV.copy(q.v).addScaledVector(nn, -vn).multiplyScalar(0.2 + 0.35 * Math.random())
            .addScaledVector(nn, 0.8 + Math.random() * 2.6 + Math.abs(vn) * 0.15);
          _ppV.x += (Math.random() - 0.5) * 3.2; _ppV.y += (Math.random() - 0.5) * 1.2; _ppV.z += (Math.random() - 0.5) * 3.2;
          ppSpawn(base, _ppV, q.color, q.size * (0.3 + 0.3 * Math.random()), 2, 0.5 + Math.random() * 0.7);
        }
      }
    }
    if (res || q.age > q.life) { pp[i] = pp[pp.length - 1]; pp.pop(); continue; }
  }
  for (const q of pp) {
    if (n >= PP_MAX) break;
    ppMesh.setMatrixAt(n, _ppM.compose(q.p, _ppQ, _ppS.setScalar(q.size * 0.55)));
    ppMesh.setColorAt(n, _ppC.set(q.color));
    n++;
  }
  ppMesh.count = n;
  if (n) { ppMesh.instanceMatrix.needsUpdate = true; if (ppMesh.instanceColor) ppMesh.instanceColor.needsUpdate = true; }
}
function paintSplat(pos, n, color, v, child) {
  if (paintDecals && !child) {
    // Peinture projetée : un cœur modeste, et tout le reste aux particules.
    const speed0 = v.length() || 1, vn0 = v.dot(n);
    const g0 = Math.min(1, Math.sqrt(Math.max(0, speed0 * speed0 - vn0 * vn0)) / speed0);
    const core0 = (0.5 + Math.random() * 0.55) * PAINT.size;
    paintBlob(pos.clone(), n, v, color, core0 * (1 + g0), core0, true);
    paintBurst(pos, n, v, color);
    return;
  }
  const vn = v.dot(n);
  _pt1.copy(v).addScaledVector(n, -vn);
  const speed = v.length() || 1, graze = Math.min(1, _pt1.length() / speed);
  if (_pt1.lengthSq() < 1e-4) _pt1.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).addScaledVector(n, -_pt1.dot(n));
  _pt1.normalize();
  _pt2.crossVectors(n, _pt1);
  const S = PAINT.size;
  if (child) { const b = (0.12 + Math.random() * 0.3) * S; paintBlob(pos, n, _pt1, color, b * (1 + 1.2 * graze), b, false); return; }
  const core = (paintDecals ? 1.5 : 0.95) * (1 + Math.random() * 0.3) * S;
  // (Peinture projetée : l'étalement vers l'avant est fait par le shader.)
  paintBlob(paintDecals ? pos.clone() : pos.clone().addScaledVector(_pt1, core * 0.35 * graze), n, _pt1, color, core * (1 + (paintDecals ? 1 : 0.9) * graze), core, true);
  // Couronne plaquée sur le terrain : chaque tache part d'un point au-dessus
  // de la surface et descend chercher ce qu'il y a dessous (sol, marche,
  // mur voisin…). Rien dessous : rien de posé.
  const R = 2.3 * S, t1 = _pt1.clone(), t2 = _pt2.clone(), nn = n.clone();
  for (let k = 0, M = paintDecals ? 0 : 30; k < M; k++) {
    const a = Math.random() * Math.PI * 2, d = R * (0.25 + 0.75 * Math.sqrt(Math.random()));
    const along = Math.cos(a) * d * (1 + 1.4 * graze) + R * 0.8 * graze, across = Math.sin(a) * d * (1 - 0.3 * graze);
    _pa.copy(pos).addScaledVector(nn, 0.5).addScaledVector(t1, along).addScaledVector(t2, across);
    const from = _pa.clone(), to = _pa.clone().addScaledVector(nn, -1.6);
    if (paintHit(from, to, _ph) !== 'hit') continue;
    const fall = 1 - 0.55 * d / R; // plus petites vers le bord
    const b = (0.3 + Math.random() * 0.4) * S * fall;
    paintBlob(_ph.point.clone(), _ph.normal.clone(), t1, color, b * (1 + 1.1 * graze), b, k < 3);
  }
  // Gerbe projetée.
  const count = 34 + (Math.random() * 14 | 0);
  for (let k = 0; k < count; k++) {
    const a = Math.random() * Math.PI * 2;
    const vel = t1.clone().multiplyScalar(speed * graze * (0.2 + 0.6 * Math.random()))
      .addScaledVector(nn, 1.5 + Math.random() * 5.5 + Math.abs(vn) * 0.15)
      .addScaledVector(t1, Math.cos(a) * (1.5 + Math.random() * 5)).addScaledVector(t2, Math.sin(a) * (1.5 + Math.random() * 5));
    const m = new THREE.Mesh(paintDropGeo, new THREE.MeshBasicMaterial({ color }));
    m.scale.setScalar(0.1 + Math.random() * 0.14);
    const p = pos.clone().addScaledVector(nn, 0.08);
    m.position.copy(p);
    roomRoot.add(m);
    paintShots.push({ mesh: m, p, v: vel, prev: p.clone(), color, child: true });
  }
}
function paintStep(dt) {
  for (let i = paintShots.length - 1; i >= 0; i--) {
    const s = paintShots[i];
    let res = '';
    for (let k = 0; k < 3 && !res; k++) {
      const h = dt / 3;
      s.prev.copy(s.p);
      s.v.y -= 9.3 * h;
      s.p.addScaledVector(s.v, h);
      res = paintHit(s.prev, s.p, _ph);
    }
    if (res) { roomRoot.remove(s.mesh); s.mesh.material.dispose(); paintShots.splice(i, 1); }
    if (res === 'hit') paintSplat(_ph.point.clone(), _ph.normal.clone(), s.color, s.v.clone(), s.child);
    else if (!res) s.mesh.position.copy(s.p);
  }
  for (const sp of paintSplats) sp.age += dt;
}
// Bulles : la peinture fraîche bout. Chaque tache porte quelques bulles qui
// gonflent puis éclatent en boucle, de moins en moins à mesure qu'elle
// refroidit. Une seule géométrie instanciée pour toutes.
await bootYield();
const BUBBLE_MAX = 2200, BUBBLES_PER = 26;
await bootYield();
const bubbleMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshStandardMaterial({ roughness: 0.18, metalness: 0.0 }), BUBBLE_MAX);
bubbleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
bubbleMesh.count = 0;
bubbleMesh.frustumCulled = false;
bubbleMesh.renderOrder = 20; // après les taches
roomRoot.add(bubbleMesh);
await bootYield();
const _bm = new THREE.Matrix4(), _bq = new THREE.Quaternion(), _bs = new THREE.Vector3(), _bo = new THREE.Vector3(), _bc = new THREE.Color();
await bootYield();
const bubHash = (n) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
function paintBubbles() {
  let n = 0;
  if (PAINT.bubbles > 0) {
    for (let i = paintSplats.length - 1; i >= 0 && n < BUBBLE_MAX; i--) {
      const sp = paintSplats[i];
      if (sp.age >= PAINT.life) continue;
      const heat = 1 - sp.age / PAINT.life;
      for (let k = 0, nb = sp.s > 0.8 ? BUBBLES_PER : sp.s > 0.25 ? 5 : 1; k < nb && n < BUBBLE_MAX; k++) {
        const h = sp.seed + k * 7.31;
        // Chaque bulle a son rythme ; les moins « chaudes » s'arrêtent d'abord.
        if (bubHash(h + 3) > heat * 1.15) continue;
        const period = 0.35 + bubHash(h) * 0.7;
        const t = (sp.age / period + bubHash(h + 1)) % 1;
        const cycle = Math.floor(sp.age / period + bubHash(h + 1));
        // Gonfle, puis éclate d'un coup en fin de cycle.
        const grow = t < 0.86 ? Math.pow(t / 0.86, 0.6) : Math.max(0, 1 - (t - 0.86) / 0.05);
        const r = Math.min(sp.s, 0.7) * (0.07 + 0.16 * bubHash(h + cycle * 1.7 + 2)) * grow * Math.min(1.6, PAINT.bubbles) * (0.5 + 0.5 * heat);
        if (r < 0.004) continue;
        const a = bubHash(h + cycle * 3.1 + 4) * Math.PI * 2, d = Math.sqrt(bubHash(h + cycle * 5.3 + 5)) * sp.s * (paintDecals ? 0.55 : 0.85);
        _bo.set(Math.cos(a) * d, Math.sin(a) * d, r * 0.35).applyQuaternion(sp.mesh.quaternion).add(sp.mesh.position);
        // Aplatie contre la surface : une calotte plutôt qu'une bille.
        _bm.compose(_bo, sp.mesh.quaternion, _bs.set(r, r, r * 0.8));
        bubbleMesh.setMatrixAt(n, _bm);
        bubbleMesh.setColorAt(n, _bc.setRGB(sp.r, sp.g, sp.b).lerp(_white, 0.28));
        n++;
      }
    }
  }
  bubbleMesh.count = n;
  if (n) { bubbleMesh.instanceMatrix.needsUpdate = true; if (bubbleMesh.instanceColor) bubbleMesh.instanceColor.needsUpdate = true; }
}
await bootYield();
const _white = new THREE.Color(1, 1, 1);
function paintClear() {
  paintDecals?.clear();
  pp.length = 0;
  for (const sp of paintSplats) { roomRoot.remove(sp.mesh); sp.mesh.material.dispose(); }
  paintSplats.length = 0;
}
await bootYield();
let paintHeld = false, paintTimer = 0, paintOrder = 0;
await bootYield();
// ---- Armes : pistolet, mousquet, hadoken ---------------------------------------
// Les projectiles suivent une vraie trajectoire (gravité pour les balles),
// traversent la fumée en la bousculant sur tout leur parcours, et chaque tir
// crache sa propre fumée : un souffle bref pour le pistolet, un gros nuage
// pour le mousquet, une traînée noire derrière la boule de feu.
// Fumée propre à chaque arme : quantité, densité maximale (opacité),
// perturbation (force des rafales qui la brassent), durée, taille, couleur.
await bootYield();
const GUN = {
  speed: 1,
  pistol: { amount: 1, density: 1.33, turb: 1, life: 1, size: 1, color: '#d9d9d9' },
  musket: { amount: 1, density: 1.8, turb: 1, life: 1, size: 1, color: '#e6e0d0' },
  hado: { amount: 1, density: 6, turb: 1, life: 1, size: 1, color: '#030303' },
};
try {
  const sv = JSON.parse(localStorage.getItem('ingaGun2')) || {};
  if (Number.isFinite(sv.speed)) GUN.speed = sv.speed;
  for (const k of ['pistol', 'musket', 'hado']) if (sv[k]) for (const f in GUN[k]) if (typeof sv[k][f] === typeof GUN[k][f]) GUN[k][f] = sv[k][f];
} catch { /* réglages illisibles */ }
await bootYield();
const shots = [], puffs = [];
await bootYield();
let shotSeq = 5000, musketReady = 0, gunHeld = false, gunTimer = 0;
await bootYield();
const tracerGeo = new THREE.CylinderGeometry(0.014, 0.014, 1, 6).rotateX(Math.PI / 2);
await bootYield();
const fireGeo = new THREE.SphereGeometry(1, 20, 14);
// Deux lampes en réserve pour les boules de feu (toujours présentes, éteintes
// au repos : en ajouter à la volée ferait recompiler tous les matériaux).
await bootYield();
const fireLights = [0, 1].map(() => { const l = new THREE.PointLight('#ff8a2a', 0, 14, 2); roomRoot.add(l); return { light: l, used: false }; });
await bootYield();
const _gd = new THREE.Vector3(), _gr = new THREE.Vector3(), _gu = new THREE.Vector3(), _go = new THREE.Vector3();
function muzzle() {
  camera.getWorldDirection(_gd);
  _gr.crossVectors(_gd, camera.up).normalize();
  _gu.crossVectors(_gr, _gd);
  return _go.copy(camera.position).addScaledVector(_gd, 0.75).addScaledVector(_gr, 0.17).addScaledVector(_gu, -0.13);
}
// Bouffée : une source de fumée brève, qui s'éteint toute seule.
function puff(pos, vel, rate, radius, life, color, cap = 1.33) {
  _pc.set(color);
  puffs.push({ x: pos.x, y: pos.y, z: pos.z, jx: vel.x, jy: vel.y, jz: vel.z, rate, radius, life, age: 0, r: _pc.r, g: _pc.g, b: _pc.b, cap });
}
function bang(vol, dur, cutoff) {
  if (!audioCtx) return;
  const ctx = audioCtx, src = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter();
  src.buffer = noiseBuffer(ctx, dur, true);
  f.type = 'lowpass'; f.frequency.value = cutoff;
  g.gain.setValueAtTime(vol, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
  src.connect(f).connect(g).connect(ctx.destination);
  src.start();
}
function fireGun(kind) {
  const musket = kind === 'musket';
  if (musket) { if (clock.elapsedTime < musketReady) return; musketReady = clock.elapsedTime + 1.5; } // rechargement
  const o = muzzle().clone(), d = _gd.clone();
  const W = GUN[musket ? 'musket' : 'pistol'];
  const c = musket ? { speed: 70, r: 0.42, cap: 26, smoke: 46 * W.amount, sr: 0.55 * W.size, life: 1.0 * W.life, kick: 0.05, col: W.color, len: 0.5, w: 2.2 }
    : { speed: 105, r: 0.26, cap: 20, smoke: 9 * W.amount, sr: 0.28 * W.size, life: 0.35 * W.life, kick: 0.012, col: W.color, len: 0.9, w: 1 };
  const mesh = new THREE.Mesh(tracerGeo, new THREE.MeshBasicMaterial({ color: musket ? '#ffd9a0' : '#fff0c8', toneMapped: false }));
  mesh.scale.set(c.w, c.w, c.len);
  roomRoot.add(mesh);
  shots.push({ kind, p: o.clone(), prev: o.clone(), v: d.clone().multiplyScalar(c.speed * GUN.speed).add(_bodySm), age: 0, life: 3, g: 9.3, r: c.r, cap: c.cap, gain: musket ? 1.6 : 1.1, id: ++shotSeq, mesh, dead: 0 });
  // Fumée de bouche : un jet dans l'axe du canon…
  if (c.smoke > 0) puff(o, d.clone().multiplyScalar(musket ? 9 : 6), c.smoke, c.sr, c.life, c.col, W.density);
  // …et, pour le mousquet, le nuage du bassinet qui monte sur le côté.
  if (musket && c.smoke > 0) puff(o.clone().addScaledVector(d, -0.55).addScaledVector(_gu, 0.12), _gu.clone().multiplyScalar(2.2).addScaledVector(_gr, 1.4), c.smoke * 0.45, 0.38 * W.size, 0.7 * W.life, c.col, W.density);
  // La fumée de poudre est vive et tourmentée, bien moins « visqueuse » que le
  // brouillard : des rafales invisibles partent en éventail de la bouche et
  // la brassent pendant une seconde (elles agissent comme des balles d'air),
  // et le nuage est craché en plusieurs bouffées de directions différentes.
  if (c.smoke > 0) {
    for (let k = 0, n = Math.round((musket ? 9 : 2) * Math.min(2, W.turb)); k < n; k++) {
      const r1 = Math.random(), sx = (Math.random() - 0.5) * 2, sy = (Math.random() - 0.5) * 2;
      const gv = d.clone().multiplyScalar((musket ? 5 : 4) + 8 * r1).addScaledVector(_gr, sx * (musket ? 6.5 : 3)).addScaledVector(_gu, sy * (musket ? 5 : 2.5) + 1).multiplyScalar(0.5 + 0.5 * W.turb);
      shots.push({ kind: 'gust', p: o.clone().addScaledVector(d, 0.25 + Math.random() * 0.9).addScaledVector(_gr, sx * 0.25).addScaledVector(_gu, sy * 0.25), prev: o.clone(), v: gv, age: 0, life: (musket ? 0.5 : 0.3) + Math.random() * (musket ? 0.8 : 0.25), g: 0, r: musket ? 0.5 : 0.32, cap: 14, gain: musket ? 2.4 : 1.5, id: ++shotSeq, mesh: null, dead: 0 });
    }
    if (musket) for (let k = 0; k < 4; k++) {
      const jv = d.clone().multiplyScalar(3 + Math.random() * 7).addScaledVector(_gr, (Math.random() - 0.5) * 7).addScaledVector(_gu, (Math.random() - 0.3) * 5);
      puff(o.clone().addScaledVector(d, 0.2 + k * 0.25), jv, c.smoke * 0.3, (0.4 + Math.random() * 0.25) * W.size, (0.45 + Math.random() * 0.6) * W.life, c.col, W.density);
    }
  }
  // Étincelles de poudre à la bouche (et au bassinet pour le mousquet).
  sparkEmit(o, d.x * (musket ? 9 : 6), d.y * (musket ? 9 : 6) + 0.5, d.z * (musket ? 9 : 6), musket ? 5 : 2.5, musket ? 70 : 10, musket ? 0.5 : 0.22);
  pitch = Math.min(1.35, pitch + c.kick);
  bang(musket ? 0.9 : 0.45, musket ? 0.55 : 0.18, musket ? 900 : 2200);
}
// Étincelles : des points incandescents semés derrière la boule de feu (et
// projetés à l'explosion). Ils ralentissent, retombent un peu, pâlissent du
// blanc vers l'orange puis s'éteignent.
await bootYield();
const SPARK_MAX = 900;
await bootYield();
const sparks = { p: new Float32Array(SPARK_MAX * 3), v: new Float32Array(SPARK_MAX * 3), life: new Float32Array(SPARK_MAX * 2), n: 0 };
await bootYield();
const sparkGeo = new THREE.BufferGeometry();
sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparks.p, 3).setUsage(THREE.DynamicDrawUsage));
sparkGeo.setAttribute('aLife', new THREE.BufferAttribute(sparks.life, 2).setUsage(THREE.DynamicDrawUsage));
sparkGeo.setDrawRange(0, 0);
await bootYield();
const sparkPoints = new THREE.Points(sparkGeo, new THREE.ShaderMaterial({
  uniforms: { uScale: { value: 600 } },
  vertexShader: `attribute vec2 aLife; uniform float uScale; varying float vT;
    void main() {
      vT = aLife.x / aLife.y; // 1 → 0
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = max(1.5, (0.035 + 0.045 * vT) * uScale / -mv.z);
    }`,
  fragmentShader: `varying float vT;
    void main() {
      vec2 c = gl_PointCoord - 0.5;
      float f = max(0.0, 1.0 - dot(c, c) * 4.0);
      vec3 col = mix(vec3(1.0, 0.28, 0.04), vec3(1.0, 0.9, 0.6), vT * vT) * (1.5 + 5.0 * vT);
      gl_FragColor = vec4(col * f * f, 1.0);
    }`,
  blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false, toneMapped: false,
}));
sparkPoints.frustumCulled = false;
sparkPoints.renderOrder = 40;
roomRoot.add(sparkPoints);
function sparkEmit(pos, vx, vy, vz, spread, count, life) {
  for (let k = 0; k < count && sparks.n < SPARK_MAX; k++) {
    const i = sparks.n++, a = Math.random() * Math.PI * 2, c = Math.random() * 2 - 1, sn = Math.sqrt(1 - c * c), sp = spread * (0.3 + Math.random());
    sparks.p[i * 3] = pos.x; sparks.p[i * 3 + 1] = pos.y; sparks.p[i * 3 + 2] = pos.z;
    sparks.v[i * 3] = vx + sn * Math.cos(a) * sp; sparks.v[i * 3 + 1] = vy + c * sp; sparks.v[i * 3 + 2] = vz + sn * Math.sin(a) * sp;
    sparks.life[i * 2] = sparks.life[i * 2 + 1] = life * (0.4 + Math.random() * 0.9);
  }
}
function sparksStep(dt) {
  const drag = Math.exp(-2.2 * dt);
  for (let i = sparks.n - 1; i >= 0; i--) {
    const l = sparks.life[i * 2] - dt;
    if (l <= 0) {
      // On comble le trou avec la dernière étincelle.
      const j = --sparks.n;
      for (let c = 0; c < 3; c++) { sparks.p[i * 3 + c] = sparks.p[j * 3 + c]; sparks.v[i * 3 + c] = sparks.v[j * 3 + c]; }
      sparks.life[i * 2] = sparks.life[j * 2]; sparks.life[i * 2 + 1] = sparks.life[j * 2 + 1];
      continue;
    }
    sparks.life[i * 2] = l;
    sparks.v[i * 3] *= drag; sparks.v[i * 3 + 1] = sparks.v[i * 3 + 1] * drag - 3.2 * dt; sparks.v[i * 3 + 2] *= drag;
    sparks.p[i * 3] += sparks.v[i * 3] * dt; sparks.p[i * 3 + 1] = Math.max(0.02, sparks.p[i * 3 + 1] + sparks.v[i * 3 + 1] * dt); sparks.p[i * 3 + 2] += sparks.v[i * 3 + 2] * dt;
  }
  sparkGeo.attributes.position.needsUpdate = true;
  sparkGeo.attributes.aLife.needsUpdate = true;
  sparkGeo.setDrawRange(0, sparks.n);
  sparkPoints.material.uniforms.uScale.value = renderer.domElement.height / (2 * Math.tan(camera.fov * Math.PI / 360));
}
function fireHadoken() {
  const o = muzzle().clone().addScaledVector(_gd, 0.3), d = _gd.clone();
  const mesh = new THREE.Mesh(fireGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff9a2a').multiplyScalar(3.2), toneMapped: false, fog: false }));
  const core = new THREE.Mesh(fireGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff4d0').multiplyScalar(4), toneMapped: false, fog: false }));
  core.scale.setScalar(0.55);
  mesh.add(core);
  mesh.scale.setScalar(0.2);
  roomRoot.add(mesh);
  const slot = fireLights.find((l) => !l.used);
  if (slot) slot.used = true;
  shots.push({ kind: 'hado', p: o.clone(), prev: o.clone(), v: d.clone().multiplyScalar(13), age: 0, life: 3.2, g: 0, r: 0.55, cap: 13, gain: 1.8, id: ++shotSeq, mesh, slot, dead: 0, seed: Math.random() * 10 });
  bang(0.5, 0.5, 500);
}
function shotsStep(dt) {
  for (let i = shots.length - 1; i >= 0; i--) {
    const s = shots[i];
    if (s.dead > 0) {
      // Le projectile a fini sa course ; il reste un instant dans la liste
      // pour que la fumée voie son dernier trajet, et que l'éclair s'éteigne.
      s.dead -= dt;
      if (s.slot) s.slot.light.intensity *= Math.max(0, 1 - dt * 9);
      if (s.dead <= 0) { if (s.slot) { s.slot.light.intensity = 0; s.slot.used = false; } shots.splice(i, 1); }
      continue;
    }
    s.age += dt;
    if (s.kind === 'gust') {
      // Rafale : pas de matière, elle ralentit vite puis disparaît.
      s.v.multiplyScalar(Math.exp(-2.6 * dt));
      s.prev.copy(s.p);
      s.p.addScaledVector(s.v, dt);
      // Rafale « glissante » : contre un mur elle garde sa vitesse, déviée le long de la paroi.
      if (s.wall && paintHit(s.prev, s.p, _ph) === 'hit') {
        const n = _ph.normal, sp = s.v.length();
        s.p.copy(_ph.point).addScaledVector(n, 0.35);
        s.v.addScaledVector(n, -s.v.dot(n));
        if (s.v.lengthSq() < 0.04 * sp * sp) s.v.set(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).addScaledVector(n, -(s.v.dot(n)));
        s.v.setLength(sp);
      }
      if (s.age > s.life) shots.splice(i, 1);
      continue;
    }
    let res = s.age > s.life ? 'lost' : '';
    const steps = Math.max(1, Math.ceil(s.v.length() * dt / 0.45));
    for (let k = 0; k < steps && !res; k++) {
      const h = dt / steps;
      s.prev.copy(s.p);
      s.v.y -= s.g * h;
      s.p.addScaledVector(s.v, h);
      res = paintHit(s.prev, s.p, _ph);
    }
    if (res) {
      if (res === 'hit') {
        s.p.copy(_ph.point);
        const n = _ph.normal, at = _ph.point.clone().addScaledVector(n, 0.25);
        if (s.kind === 'hado') {
          // Explosion : un gros champignon de fumée noire, un cœur orangé.
          const H = GUN.hado;
          puff(at, n.clone().multiplyScalar(3), 150 * H.amount, 1.1 * H.size, 0.55 * H.life, H.color, H.density);
          puff(at, n.clone().multiplyScalar(1.5), 14 * H.amount, 0.6 * H.size, 0.3, '#5a3a22');
          if (s.slot) { s.slot.light.position.copy(at); s.slot.light.intensity = 160; }
          sparkEmit(at, n.x * 3, n.y * 3 + 1.5, n.z * 3, 7, 140, 1.1); // gerbe d'étincelles
          // Souffle de l'explosion : des rafales en étoile qui font bouillonner le nuage.
          for (let k = 0; k < 10; k++) {
            _gr.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar((6 + Math.random() * 8) * H.turb).addScaledVector(n, 4);
            shots.push({ kind: 'gust', p: at.clone(), prev: at.clone(), v: _gr.clone(), age: 0, life: 0.4 + Math.random() * 0.7, g: 0, r: 0.6, cap: 16, gain: 2.8, id: ++shotSeq, mesh: null, dead: 0 });
          }
          bang(0.8, 0.7, 380);
        } else puff(at, n.clone().multiplyScalar(1.6), 4, 0.25, 0.22, '#b8b2a6'); // poussière d'impact
      }
      roomRoot.remove(s.mesh);
      s.mesh.traverse((m) => m.material?.dispose());
      s.v.set(0, 0, 0);
      s.dead = s.kind === 'hado' ? 0.45 : 0.15;
      continue;
    }
    s.mesh.position.copy(s.p);
    if (s.kind === 'hado') {
      // La boule palpite ; sa lampe la suit et éclaire la fumée alentour.
      const fl = 0.85 + 0.15 * Math.sin(s.age * 38 + s.seed) + 0.1 * Math.sin(s.age * 61);
      s.mesh.scale.setScalar(0.2 * fl * Math.min(1, s.age * 8 + 0.3));
      if (s.slot) { s.slot.light.position.copy(s.p); s.slot.light.intensity = 46 * fl; }
      // Étincelles semées dans le sillage, là où naît la fumée noire.
      s.sparkAcc = (s.sparkAcc || 0) + dt * 170;
      const ns = s.sparkAcc | 0;
      s.sparkAcc -= ns;
      if (ns) sparkEmit(s.p, s.v.x * 0.35, s.v.y * 0.35 + 0.4, s.v.z * 0.35, 1.9, ns, 0.75);
      // Grande traînée noire : la boule sème derrière elle, tous les 55 cm,
      // des foyers qui continuent de fumer épais pendant près d'une seconde.
      s.trail = (s.trail ?? 0.55) + s.v.length() * dt;
      while (s.trail >= 0.55) {
        s.trail -= 0.55;
        // Chaque foyer part dans sa propre direction, un peu à côté de l'axe :
        // des paquets de fumée distincts, pas un ruban continu.
        _go.set((Math.random() - 0.5) * 5, (Math.random() - 0.3) * 4.5, (Math.random() - 0.5) * 5).addScaledVector(s.v, 0.1);
        const at = s.p.clone().add(_gr.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.5));
        const H = GUN.hado;
        puff(at, _go.multiplyScalar(0.4 + 0.6 * H.turb), (60 + Math.random() * 70) * H.amount, (0.45 + Math.random() * 0.4) * H.size, (0.5 + Math.random() * 0.6) * H.life, H.color, H.density);
        // Perturbation : une rafale invisible, en travers, brasse le sillage
        // et le déchire en volutes.
        _gr.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar((5 + Math.random() * 7) * H.turb).addScaledVector(s.v, 0.15);
        if (H.turb > 0) shots.push({ kind: 'gust', p: at.clone(), prev: at.clone(), v: _gr.clone(), age: 0, life: 0.35 + Math.random() * 0.7, g: 0, r: 0.5, cap: 14, gain: 2.6, id: ++shotSeq, mesh: null, dead: 0 });
      }
    } else s.mesh.lookAt(_go.copy(s.p).add(s.v));
  }
  for (let i = puffs.length - 1; i >= 0; i--) { puffs[i].age += dt; if (puffs[i].age >= puffs[i].life) puffs.splice(i, 1); }
}
await bootYield();
// ---- Gomme de fumée ------------------------------------------------------------
// Un tir de nuage qui se comporte comme une boule de gomme : une sphère
// invisible, remplie d'une fumée très visqueuse (figée dans la boule), qui
// file en accélérant puis se colle à ce qu'elle touche pendant quelques
// secondes. Cette sphère est solide pour le joueur : on peut s'y accrocher,
// grimper dessus et s'y tenir — en vol comme une fois collée.
await bootYield();
const GUM = { smoke: 1, density: 2.6, size: 1.2, speed: 9, stick: 60, color: '#ffffff' };
// Silhouette de nuage : un corps et des bosses (base plate, dessus bombé),
// en fractions du rayon. La fumée y est déposée bosse après bosse.
await bootYield();
const GUM_LOBES = [[0, 0, 0, 0.8], [0.8, -0.12, 0.1, 0.6], [-0.75, -0.15, -0.1, 0.62], [0.3, 0.42, 0.25, 0.6], [-0.35, 0.32, -0.3, 0.55], [0.05, -0.1, 0.7, 0.52], [-0.1, -0.08, -0.72, 0.5], [1.25, -0.25, -0.05, 0.4], [-1.2, -0.28, 0.15, 0.42]];
try { const sv = JSON.parse(localStorage.getItem('ingaGum4')) || {}; for (const k in GUM) if (typeof sv[k] === typeof GUM[k]) GUM[k] = sv[k]; } catch { /* réglages illisibles */ }
await bootYield();
const gums = [];
await bootYield();
let gumRide = null; // la gomme sur laquelle le joueur se tient
function throwGum() {
  camera.getWorldDirection(_ballDir);
  if (gums.length >= 30) gums.shift();
  const r = GUM.size;
  const g = { id: ++shotSeq, p: camera.position.clone().addScaledVector(_ballDir, 0.7 + r), prev: new THREE.Vector3(), v: new THREE.Vector3(), vt: _ballDir.clone().multiplyScalar(GUM.speed), age: 0, r, stuck: false, t: 0 };
  g.v.copy(g.vt).multiplyScalar(0.3);
  gums.push(g);
  if (GUM.smoke > 0) puff(g.p, g.vt.clone().multiplyScalar(0.4), 80 * GUM.smoke, r * 0.9, 0.22, GUM.color, GUM.density);
}
function gumsStep(dt) {
  for (let i = gums.length - 1; i >= 0; i--) {
    const g = gums[i];
    g.age += dt;
    if (g.stuck) {
      // Collée : elle tient quelques secondes, puis lâche.
      g.t += dt;
      if (g.t > GUM.stick) { if (gumRide === g) gumRide = null; gums.splice(i, 1); }
      continue;
    }
    // En vol : même élan que le tir de nuage (départ lent, accélération).
    g.vt.multiplyScalar(Math.exp(-0.4 * dt));
    const k = Math.min(1, g.age / 0.4);
    g.v.copy(g.vt).multiplyScalar(0.3 + 0.7 * k * k * (3 - 2 * k));
    g.prev.copy(g.p);
    g.p.addScaledVector(g.v, dt);
    // Le joueur debout dessus est emporté.
    if (gumRide === g) { camera.position.addScaledVector(g.v, dt); _prevStepX += g.v.x * dt; _prevStepZ += g.v.z * dt; }
    // Les gommes se collent aussi entre elles : on peut bâtir un amas, un
    // escalier, un pont, en les lançant les unes sur les autres.
    let glued = false;
    for (const o of gums) {
      if (o === g || !o.stuck) continue;
      const d = g.p.distanceTo(o.p), touch = (g.r + o.r) * 0.8;
      if (d < touch) {
        // Posée contre l'autre, sans s'y enfoncer.
        if (d > 1e-3) g.p.sub(o.p).multiplyScalar(touch / d).add(o.p);
        g.v.set(0, 0, 0);
        g.stuck = true; g.t = 0; glued = true;
        break;
      }
    }
    if (glued) continue;
    const res = paintHit(g.prev, g.p, _ph);
    if (res === 'hit') {
      // Elle se colle : le centre reste un peu en retrait de la surface.
      const dy = g.p.y;
      g.p.copy(_ph.point).addScaledVector(_ph.normal, g.r * 0.55);
      if (gumRide === g) camera.position.y += g.p.y - dy;
      g.v.set(0, 0, 0);
      g.stuck = true; g.t = 0;
    } else if (res === 'lost' || g.age > 8 || g.vt.length() < 0.6) { if (gumRide === g) gumRide = null; gums.splice(i, 1); }
  }
}
// Prise à portée : la surface d'une gomme à moins d'un bras. Renvoie la
// hauteur d'yeux quand on se tient debout sur son sommet.
await bootYield();
const _gumHold = { top: 0 };
function gumHold() {
  let top = -Infinity;
  const c = camera.position, feet = c.y - 1.58;
  for (const g of gums) {
    const d = Math.hypot(g.p.x - c.x, g.p.z - c.z);
    if (d > g.r + 0.9 || feet > g.p.y + g.r - 0.05 || c.y < g.p.y - g.r - 0.4) continue;
    top = Math.max(top, g.p.y + g.r + 1.58);
  }
  if (top === -Infinity) return null;
  _gumHold.top = top;
  return _gumHold;
}
// Sol offert par les gommes : le dessus de la sphère sous les pieds.
function gumFloor(x, z, feet) {
  let best = -Infinity, on = null;
  for (const g of gums) {
    const d2 = (g.p.x - x) ** 2 + (g.p.z - z) ** 2, r2 = (g.r * 0.92) ** 2;
    if (d2 >= r2) continue;
    const top = g.p.y + Math.sqrt(g.r * g.r - d2);
    if (top <= feet + 0.5 && top > best) { best = top; on = g; }
  }
  gumFloorOn = on;
  return best;
}
await bootYield();
let gumFloorOn = null;
function gumsClear() { gums.length = 0; gumRide = null; }
await bootYield();
// ---- Tornade de fumée ----------------------------------------------------------
// Un tourbillon vertical de fumée blanche qui file droit devant en rasant le
// sol : il enroule sa propre fumée en entonnoir, avale celle qu'il croise, et
// laisse un sillage brassé. Il s'arrête contre un mur.
await bootYield();
const TORN = { size: 1.1, speed: 11, life: 2.2, swirl: 13, smoke: 1, height: 4.5, color: '#ffffff' };
try { const sv = JSON.parse(localStorage.getItem('ingaTornado')) || {}; for (const k in TORN) if (typeof sv[k] === typeof TORN[k]) TORN[k] = sv[k]; } catch { /* réglages illisibles */ }
await bootYield();
const tornados = [];
function throwTornado() {
  camera.getWorldDirection(_ballDir);
  _ballDir.y = 0;
  if (_ballDir.lengthSq() < 1e-6) return;
  _ballDir.normalize();
  if (tornados.length >= 2) tornados.shift();
  const feet = camera.position.y - 1.58;
  tornados.push({ p: new THREE.Vector3(camera.position.x, feet, camera.position.z).addScaledVector(_ballDir, 1.4 + TORN.size), dir: _ballDir.clone(), v: new THREE.Vector3(), age: 0, gust: 0, dying: 0 });
  bang(0.35, 0.9, 700);
}
await bootYield();
const _tA = new THREE.Vector3(), _tB = new THREE.Vector3();
function tornadosStep(dt) {
  for (let i = tornados.length - 1; i >= 0; i--) {
    const t = tornados[i];
    t.age += dt;
    if (t.dying > 0) { t.dying -= dt; if (t.dying <= 0) tornados.splice(i, 1); continue; }
    // Avance en suivant le sol ; un obstacle à hauteur de poitrine l'arrête.
    // Elle se lève sur place (0,3 s) puis s'élance en accélérant.
    { const e = Math.min(1, Math.max(0, (t.age - 0.12) / 0.45)); t.v.copy(t.dir).multiplyScalar(TORN.speed * (0.08 + 0.92 * e * e * (3 - 2 * e))); }
    _tA.set(t.p.x, t.p.y + 1.0, t.p.z);
    t.p.addScaledVector(t.v, dt);
    t.p.y = Math.max(hallGround(t.p.x, t.p.z).y, builder.floorAt(t.p.x, t.p.z, t.p.y));
    _tB.set(t.p.x, t.p.y + 1.0, t.p.z);
    const res = paintHit(_tA, _tB, _ph);
    if (res || t.age > TORN.life) {
      // Elle se défait, mais sa fumée garde son élan : le champ continue de
      // la pousser (avance + rotation) pendant qu'il s'efface, et des rafales
      // transmettent cette vitesse au solveur — elle va s'écraser sur le mur.
      t.dying = 0.9;
      // Contre un mur, l'élan de la colonne part le long de la paroi.
      if (res === 'hit') { const n = _ph.normal, sp = t.v.length(); t.v.addScaledVector(n, -t.v.dot(n)); t.v.y = 0; if (t.v.lengthSq() > 0.02 * sp * sp) t.v.setLength(sp * 0.7); else t.v.set(0, 0, 0); }
      const fwd = t.dir.clone().multiplyScalar(TORN.speed);
      for (let k = 0; k < 14; k++) {
        const a = Math.random() * Math.PI * 2, hy = (k + Math.random()) / 14, R = TORN.size * (0.3 + 0.95 * Math.pow(hy, 1.5));
        const at = new THREE.Vector3(t.p.x + Math.cos(a) * R, t.p.y + hy * TORN.height, t.p.z + Math.sin(a) * R);
        const gv = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(TORN.swirl * 0.6).add(fwd);
        shots.push({ kind: 'gust', p: at, prev: at.clone(), v: gv, age: 0, life: 0.7 + Math.random() * 0.7, wall: true, g: 0, r: 0.7, cap: 16, gain: 2.0, id: ++shotSeq, mesh: null, dead: 0 });
      }
      continue;
    }
    // Sillage : des rafales tangentielles laissent l'air tourner derrière elle.
    t.gust += dt;
    while (t.gust > 0.07) {
      t.gust -= 0.07;
      const a = Math.random() * Math.PI * 2, h = Math.random() * TORN.height, R = TORN.size * (0.3 + 0.95 * Math.pow(h / TORN.height, 1.5));
      const at = new THREE.Vector3(t.p.x + Math.cos(a) * R, t.p.y + h, t.p.z + Math.sin(a) * R);
      const gv = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(TORN.swirl * 0.8).addScaledVector(t.v, 0.4);
      shots.push({ kind: 'gust', p: at, prev: at.clone(), v: gv, age: 0, life: 0.3 + Math.random() * 0.4, g: 0, r: 0.5, cap: 16, gain: 2.0, id: ++shotSeq, mesh: null, dead: 0 });
    }
  }
}
await bootYield();
// ---- Outil plante : la liane des plantes (plants/src/vines), plantée où
// l'on vise. Pendant VINE_STEER secondes sa pousse de tête suit le regard ;
// ensuite elle pousse seule, vers la lumière. Elle sent le sol et les murs
// de la galerie par une fonction distance (négative dans la matière).
await bootYield();
const VINE_STEER = 20, MAX_VINES = 6;
await bootYield();
const vines = [];
await bootYield();
let vineMods = null;
await bootYield();
const _vAim = new THREE.Vector3(), _vDir = new THREE.Vector3();
function vineDistance(x, y, z) {
  let d = y - walkGround(x, z).y;
  if (level === 'hall' || level === 'atelier') {
    const ax = Math.abs(x);
    if (ax < HALL.x && z > HALL.doorZ && z < HALL.north && y < HALL.wallTop) {
      d = Math.min(d, HALL.x - ax, z - HALL.doorZ, HALL.north - z, HALL.wallTop - y);
    }
  }
  return d;
}
// Où tombe le regard : marche le long du rayon jusqu'à une surface.
function vineAim(maxDist = 22) {
  camera.getWorldDirection(_vDir);
  const o = camera.position;
  for (let t = 0.4; t < maxDist; t += 0.08) {
    _vAim.copy(o).addScaledVector(_vDir, t);
    if (vineDistance(_vAim.x, _vAim.y, _vAim.z) < 0.04) return _vAim;
  }
  return null;
}
await bootYield();
const vineHud = document.createElement('div');
vineHud.style.cssText = 'position:fixed;bottom:58px;right:18px;z-index:8;display:none;font:10px "DM Sans",sans-serif;letter-spacing:.14em;color:#e4e8de;text-shadow:0 1px 3px #000a';
document.body.append(vineHud);
async function plantVine() {
  const hit = vineAim();
  if (!hit) return;
  const at = hit.clone();
  vineMods ??= Promise.all([import('../plants/src/vines/vine.js'), import('../plants/src/vines/view.js'), import('../plants/src/vines/params.js'), import('../plants/src/sim/math.js')]);
  const [{ VineSim }, { VineView }, { defaults }, { createRng }] = await vineMods;
  // À l'échelle de la galerie : tige et feuilles un peu plus fines que dans
  // l'atelier des plantes, et un plafond de taille pour garder la fluidité.
  const params = { ...defaults(), stepLength: 0.16, stemWidth: 0.07, leafSize: 0.85, speed: 11, maxTips: 18, wind: 0.5, leafLife: 0 };
  const sim = new VineSim(params, vineDistance, createRng(1 + Math.floor(Math.random() * 1e6)), LITE ? 2500 : 4000, LITE ? 1800 : 3000);
  sim.sun = SUN_DIR.toArray();
  sim.plant(at.x, at.y, at.z);
  sim.target = [at.x, at.y + 1, at.z];
  const C = (h) => new THREE.Color(h);
  const view = new VineView(scene, sim, { stem: C('#7a9a3c'), wood: C('#5a4630'), leaf: C('#31782c'), leafYoung: C('#b8643a'), leafOld: C('#d9a12c'), leafDead: C('#6e4a26'), tendril: C('#b5653c') }, { webgl: true });
  vines.push({ sim, view, t: 0, level });
  while (vines.length > MAX_VINES) vines.shift().view.dispose(scene);
}
function vinesStep(dt) {
  let steering = null;
  for (const v of vines) {
    v.view.group.visible = v.level === level;
    if (v.level !== level) continue;
    v.t += dt;
    if (v.t < 1.2) {
      // D'abord elle sort du sol, pour qu'on la voie partir.
      v.sim.target = [v.sim.x[0], v.sim.y[0] + 1.6, v.sim.z[0]];
      steering = v;
    } else if (v.t < VINE_STEER) {
      steering = v;
      const a = vineAim(14);
      if (a) v.sim.target = [a.x, a.y, a.z];
      else { camera.getWorldDirection(_vDir); _vAim.copy(camera.position).addScaledVector(_vDir, 6); v.sim.target = [_vAim.x, _vAim.y, _vAim.z]; }
    } else if (!v.free) {
      // Lâchée : elle ne suit plus le regard, elle cherche la lumière.
      v.free = true;
      v.sim.params.follow = 0;
      v.sim.params.climb = 0.3;
      v.sim.target = [v.sim.x[0], v.sim.y[0] + 40, v.sim.z[0]];
    }
    v.sim.update(dt);
    v.view.update();
  }
  if (steering) { vineHud.style.display = 'block'; vineHud.textContent = `PLANTE · ${Math.ceil(VINE_STEER - steering.t)} s`; }
  else vineHud.style.display = 'none';
}
await bootYield();
// ---- Outils du joueur : 1 à 9 ou la molette pour choisir, clic pour utiliser
// Rangés par usage : créer (plante, peinture), fumée, jouer.
await bootYield();
const TOOL_GROUPS = ['CRÉER', 'FUMÉE', 'JOUER'];
await bootYield();
const TOOLS = [
  { id: 'plant', group: 'CRÉER', name: 'PLANTE', use: plantVine, desc: 'Vise le sol ou un mur, clic : une liane pousse et suit ton regard pendant 20 s' },
  { id: 'paint', group: 'CRÉER', name: 'PEINTURE', use: () => { shootPaint(); paintHeld = true; paintTimer = 0; }, desc: 'Clic maintenu : projeter de la peinture sur les murs et le sol' },
  { id: 'air', group: 'FUMÉE', name: 'BOULE D\'AIR', use: throwAir, desc: 'Clic : un souffle invisible qui pousse la fumée' },
  { id: 'gum', group: 'FUMÉE', name: 'GOMME', use: throwGum, desc: 'Clic : un nuage de fumée qui colle · Espace / C pour y grimper' },
  { id: 'torn', group: 'FUMÉE', name: 'TORNADE', use: throwTornado, desc: 'Clic : une tornade de fumée file droit devant' },
  { id: 'ball', group: 'JOUER', name: 'BALLE', use: throwBall, desc: 'Clic : une balle qui rebondit et bouscule la fumée' },
  { id: 'pistol', group: 'JOUER', name: 'PISTOLET', use: () => { fireGun('pistol'); gunHeld = true; gunTimer = 0; }, desc: 'Clic maintenu : tirer' },
  { id: 'musket', group: 'JOUER', name: 'MOUSQUET', use: () => fireGun('musket'), desc: 'Clic : un coup de mousquet' },
  { id: 'hado', group: 'JOUER', name: 'HADOKEN', use: fireHadoken, desc: 'Clic : une boule d\'énergie' },
];
window.addEventListener('mouseup', () => { paintHeld = false; gunHeld = false; });
await bootYield();
let toolIndex = 0;
try { toolIndex = Math.max(0, TOOLS.findIndex((t) => t.id === localStorage.getItem('ingaTool'))); } catch { /* stockage indisponible */ }
await bootYield();
const toolHud = document.createElement('div');
toolHud.className = 'hotbar';
toolHud.style.display = 'none';
document.body.append(toolHud);
function setTool(i) {
  toolIndex = (i + TOOLS.length) % TOOLS.length;
  try { localStorage.setItem('ingaTool', TOOLS[toolIndex].id); } catch { /* quota */ }
  toolHud.textContent = '';
  const tip = document.createElement('div');
  tip.className = 'hb-tip';
  tip.textContent = TOOLS[toolIndex].desc;
  toolHud.append(tip);
  for (const grp of TOOL_GROUPS) {
    const g = document.createElement('div');
    g.className = 'hb-g';
    g.innerHTML = `<small>${grp}</small>`;
    const slots = document.createElement('div');
    TOOLS.forEach((t, k) => {
      if (t.group !== grp) return;
      const d = document.createElement('div');
      d.className = 'hb' + (k === toolIndex ? ' on' : '');
      d.innerHTML = `<kbd>${k + 1}</kbd><span>${t.name}</span>`;
      slots.append(d);
    });
    g.append(slots);
    toolHud.append(g);
  }
  // Quelques secondes après un changement, seuls les numéros restent.
  toolHud.classList.remove('idle');
  clearTimeout(setTool.idle);
  setTool.idle = setTimeout(() => toolHud.classList.add('idle'), 2600);
}
setTool(toolIndex);
await bootYield();
const toolsActive = () => canCreate() && started && !fogBrush.open && !smokeSrcUI.open && !builder.ui.open && document.pointerLockElement === renderer.domElement;
renderer.domElement.addEventListener('mousedown', (e) => { if (e.button === 0 && toolsActive()) { TOOLS[toolIndex].use(); avatarAct(TOOLS[toolIndex].id); } });
window.addEventListener('keydown', (e) => {
  if (e.repeat || e.target instanceof HTMLInputElement || !canCreate() || !started) return;
  const k = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9'].indexOf(e.code);
  if (k >= 0) setTool(k);
});
window.addEventListener('wheel', (e) => { if (toolsActive()) setTool(toolIndex + (e.deltaY > 0 ? 1 : -1)); });
await bootYield();
const _bodyPrev = new THREE.Vector3(), _bodyVel = new THREE.Vector3(), _bodySm = new THREE.Vector3();
if (fogPass) {
  fogPass.uniforms.uSmokeVol.value = bacFogTex;
  fogPass.uniforms.uSmokeMin.value = FL.min;
  fogPass.uniforms.uSmokeInv.value = BAC_FOG_INV;
}
// FFT 3D complexe radix-2, tables précalculées, lignes copiées dans un tampon
// contigu (les accès à grand pas restent bon marché à n=32).
await bootYield();
const fft3 = (() => {
  const n = FL.n, bits = Math.round(Math.log2(n));
  const rev = new Uint16Array(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r; }
  const cosT = new Float64Array(n / 2), sinT = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / n); sinT[i] = Math.sin(2 * Math.PI * i / n); }
  const lr = new Float64Array(n), li = new Float64Array(n);
  function axis(re, im, stepI, stepJ, stepK, dir) {
    for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) {
      const base = j * stepJ + k * stepK;
      for (let i = 0; i < n; i++) { const o = base + rev[i] * stepI; lr[i] = re[o]; li[i] = im[o]; }
      for (let len = 2; len <= n; len <<= 1) {
        const half = len >> 1, ts = n / len;
        for (let s = 0; s < n; s += len) for (let q = 0; q < half; q++) {
          const c = cosT[q * ts], sn = dir * sinT[q * ts];
          const a = s + q, b = a + half;
          const xr = lr[b] * c - li[b] * sn, xi = lr[b] * sn + li[b] * c;
          lr[b] = lr[a] - xr; li[b] = li[a] - xi;
          lr[a] += xr; li[a] += xi;
        }
      }
      for (let i = 0; i < n; i++) { const o = base + i * stepI; re[o] = lr[i]; im[o] = li[i]; }
    }
  }
  return (re, im, dir) => {
    axis(re, im, 1, n, n * n, dir);
    axis(re, im, n, 1, n * n, dir);
    axis(re, im, n * n, 1, n, dir);
    if (dir < 0) { const s = 1 / (n * n * n); for (let i = 0; i < re.length; i++) { re[i] *= s; im[i] *= s; } }
  };
})();
// Tampons de vitesse supplémentaires (demi-pas, pré-projection, MacCormack)
// et densité vue par la grille de vitesse (grille fine ou particules).
await bootYield();
const flPa = new Float32Array(flN3), flPb = new Float32Array(flN3), flPc = new Float32Array(flN3);
await bootYield();
const flTa = new Float32Array(flN3), flTb = new Float32Array(flN3), flTc = new Float32Array(flN3);
await bootYield();
const flQa = new Float32Array(flN3), flQb = new Float32Array(flN3), flQc = new Float32Array(flN3);
await bootYield();
const flRho = new Float32Array(flN3);
// -- Particules de vorticité (Selle et al. 2005) : chacune porte un vecteur
// tourbillon ω, suit l'écoulement et fait tourner le fluide autour d'elle.
await bootYield();
const VP_MAX = 96;
await bootYield();
const vpPos = new Float32Array(VP_MAX * 3), vpW = new Float32Array(VP_MAX * 3);
await bootYield();
let vpCount = 0;
await bootYield();
const _fs = new Float32Array(3);
// Vitesse (trilinéaire) en un point monde → _fs.
function flSample(wx, wy, wz) {
  const n = FL.n, n2 = n * n, nc = n - 1.001;
  const gx = flClamp((wx - FL.min.x) / FL.h.x - 0.5, 0, nc);
  const gy = flClamp((wy - FL.min.y) / FL.h.y - 0.5, 0, nc);
  const gz = flClamp((wz - FL.min.z) / FL.h.z - 0.5, 0, nc);
  const x0 = gx | 0, fx = gx - x0, y0 = gy | 0, fy = gy - y0, z0 = gz | 0, fz = gz - z0;
  const a0 = x0 + n * y0 + n2 * z0, a1 = a0 + n, a2 = a0 + n2, a3 = a1 + n2;
  const q000 = (1 - fx) * (1 - fy) * (1 - fz), q100 = fx * (1 - fy) * (1 - fz);
  const q010 = (1 - fx) * fy * (1 - fz), q110 = fx * fy * (1 - fz);
  const q001 = (1 - fx) * (1 - fy) * fz, q101 = fx * (1 - fy) * fz;
  const q011 = (1 - fx) * fy * fz, q111 = fx * fy * fz;
  _fs[0] = flU[a0] * q000 + flU[a0 + 1] * q100 + flU[a1] * q010 + flU[a1 + 1] * q110 + flU[a2] * q001 + flU[a2 + 1] * q101 + flU[a3] * q011 + flU[a3 + 1] * q111;
  _fs[1] = flV[a0] * q000 + flV[a0 + 1] * q100 + flV[a1] * q010 + flV[a1 + 1] * q110 + flV[a2] * q001 + flV[a2 + 1] * q101 + flV[a3] * q011 + flV[a3 + 1] * q111;
  _fs[2] = flW[a0] * q000 + flW[a0 + 1] * q100 + flW[a1] * q010 + flW[a1 + 1] * q110 + flW[a2] * q001 + flW[a2 + 1] * q101 + flW[a3] * q011 + flW[a3 + 1] * q111;
}
function vortexStep(dt) {
  const n = FL.n, R = 3.2;
  const fade = Math.max(0, 1 - 0.12 * dt);
  for (let k = vpCount - 1; k >= 0; k--) {
    const o = k * 3;
    flSample(vpPos[o], vpPos[o + 1], vpPos[o + 2]);
    vpPos[o] += _fs[0] * dt; vpPos[o + 1] += _fs[1] * dt; vpPos[o + 2] += _fs[2] * dt;
    vpW[o] *= fade; vpW[o + 1] *= fade; vpW[o + 2] *= fade;
    const px = vpPos[o], py = vpPos[o + 1], pz = vpPos[o + 2];
    const out = px < FL.min.x + 2 || px > FL.min.x + FL.size.x - 2 || py < 0.2 || py > FL.min.y + FL.size.y - 2 || pz < FL.min.z + 2 || pz > FL.min.z + FL.size.z - 2;
    if (out || Math.hypot(vpW[o], vpW[o + 1], vpW[o + 2]) < 0.4) {
      const l = --vpCount * 3;
      for (let c = 0; c < 3; c++) { vpPos[o + c] = vpPos[l + c]; vpW[o + c] = vpW[l + c]; }
      continue;
    }
    // Force de rotation ω × r, pondérée par un noyau compact.
    const wx = vpW[o], wy = vpW[o + 1], wz = vpW[o + 2];
    const x0 = Math.max(1, ((px - R - FL.min.x) / FL.h.x - 0.5) | 0), x1 = Math.min(n - 2, Math.ceil((px + R - FL.min.x) / FL.h.x - 0.5));
    const y0 = Math.max(1, ((py - R - FL.min.y) / FL.h.y - 0.5) | 0), y1 = Math.min(n - 2, Math.ceil((py + R - FL.min.y) / FL.h.y - 0.5));
    const z0 = Math.max(1, ((pz - R - FL.min.z) / FL.h.z - 0.5) | 0), z1 = Math.min(n - 2, Math.ceil((pz + R - FL.min.z) / FL.h.z - 0.5));
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const rx = flWxA[x] - px, ry = flWyA[y] - py, rz = flWzA[z] - pz;
      const d2 = (rx * rx + ry * ry + rz * rz) / (R * R);
      if (d2 >= 1) continue;
      const f = dt * (1 - d2) * (1 - d2);
      const i = x + n * (y + n * z);
      flU[i] += f * (wy * rz - wz * ry);
      flV[i] += f * (wz * rx - wx * rz);
      flW[i] += f * (wx * ry - wy * rx);
    }
  }
}
function vortexSeed(px, py, pz, r, count) {
  for (let k = 0; k < count && vpCount < VP_MAX; k++) {
    const o = vpCount++ * 3;
    const a = Math.random() * Math.PI * 2, c = Math.random() * 2 - 1, sn = Math.sqrt(1 - c * c), rr = r * Math.cbrt(Math.random());
    vpPos[o] = px + rr * sn * Math.cos(a); vpPos[o + 1] = py + rr * c; vpPos[o + 2] = pz + rr * sn * Math.sin(a);
    const b = Math.random() * Math.PI * 2, e = Math.random() * 2 - 1, se = Math.sqrt(1 - e * e), m = 2.5 + Math.random() * 3.5;
    vpW[o] = m * se * Math.cos(b); vpW[o + 1] = m * e; vpW[o + 2] = m * se * Math.sin(b);
  }
}
function bacAddForces(dt) {
  const n = FL.n;
  // Poids : la fumée dense tire la colonne d'air vers le bas.
  const g = FL.weight * dt / 255;
  for (let i = 0; i < flN3; i++) { const d = flRho[i]; if (d > 1) flV[i] -= d * g; }
  if (flAlgo.vortex) vortexStep(dt);
  // Confinement de vorticité : repousse l'énergie vers les tourbillons que
  // l'advection semi-lagrangienne et le filtre spectral dissipent.
  const n2 = n * n, ix2 = 0.5 / FL.h.x, iy2 = 0.5 / FL.h.y, iz2 = 0.5 / FL.h.z;
  for (let z = 1; z < n - 1; z++) for (let y = 1; y < n - 1; y++) {
    let j = 1 + n * y + n2 * z;
    for (let x = 1; x < n - 1; x++, j++) {
      const cx = (flW[j + n] - flW[j - n]) * iy2 - (flV[j + n2] - flV[j - n2]) * iz2;
      const cy = (flU[j + n2] - flU[j - n2]) * iz2 - (flW[j + 1] - flW[j - 1]) * ix2;
      const cz = (flV[j + 1] - flV[j - 1]) * ix2 - (flU[j + n] - flU[j - n]) * iy2;
      flCx[j] = cx; flCy[j] = cy; flCz[j] = cz;
      flCm[j] = Math.sqrt(cx * cx + cy * cy + cz * cz);
    }
  }
  const s = FL.swirl * dt;
  for (let z = 1; z < n - 1; z++) for (let y = 1; y < n - 1; y++) {
    let j = 1 + n * y + n2 * z;
    for (let x = 1; x < n - 1; x++, j++) {
      let gx = (flCm[j + 1] - flCm[j - 1]) * ix2;
      let gy = (flCm[j + n] - flCm[j - n]) * iy2;
      let gz = (flCm[j + n2] - flCm[j - n2]) * iz2;
      const m = Math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-6;
      gx /= m; gy /= m; gz /= m;
      flU[j] += s * (gy * flCz[j] - gz * flCy[j]);
      flV[j] += s * (gz * flCx[j] - gx * flCz[j]);
      flW[j] += s * (gx * flCy[j] - gy * flCx[j]);
    }
  }
}
// Advection semi-lagrangienne (inconditionnellement stable) du champ s par le
// champ porteur c, vers d (d ≠ s).
function flAdvect(sU, sV, sW, cU, cV, cW, dt, dU, dV, dW) {
  const n = FL.n, n2 = n * n, nc = n - 1.001;
  const sx = dt / FL.h.x, sy = dt / FL.h.y, sz = dt / FL.h.z;
  let i = 0;
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++, i++) {
    const gx = flClamp(x - cU[i] * sx, 0, nc);
    const gy = flClamp(y - cV[i] * sy, 0, nc);
    const gz = flClamp(z - cW[i] * sz, 0, nc);
    const x0 = gx | 0, fx = gx - x0, y0 = gy | 0, fy = gy - y0, z0 = gz | 0, fz = gz - z0;
    const a0 = x0 + n * y0 + n2 * z0, a1 = a0 + n, a2 = a0 + n2, a3 = a1 + n2;
    const q000 = (1 - fx) * (1 - fy) * (1 - fz), q100 = fx * (1 - fy) * (1 - fz);
    const q010 = (1 - fx) * fy * (1 - fz), q110 = fx * fy * (1 - fz);
    const q001 = (1 - fx) * (1 - fy) * fz, q101 = fx * (1 - fy) * fz;
    const q011 = (1 - fx) * fy * fz, q111 = fx * fy * fz;
    dU[i] = sU[a0] * q000 + sU[a0 + 1] * q100 + sU[a1] * q010 + sU[a1 + 1] * q110 + sU[a2] * q001 + sU[a2 + 1] * q101 + sU[a3] * q011 + sU[a3 + 1] * q111;
    dV[i] = sV[a0] * q000 + sV[a0 + 1] * q100 + sV[a1] * q010 + sV[a1 + 1] * q110 + sV[a2] * q001 + sV[a2 + 1] * q101 + sV[a3] * q011 + sV[a3 + 1] * q111;
    dW[i] = sW[a0] * q000 + sW[a0 + 1] * q100 + sW[a1] * q010 + sW[a1 + 1] * q110 + sW[a2] * q001 + sW[a2 + 1] * q101 + sW[a3] * q011 + sW[a3 + 1] * q111;
  }
}
// Correction MacCormack : d contient l'aller, flQ* l'aller-retour ; la
// correction (s − aller-retour)/2 est bornée à l'intervalle des 8 voisins
// d'origine du point de départ (limiteur : pas d'oscillations).
function flMacCorrect(sU, sV, sW, cU, cV, cW, dt, dU, dV, dW) {
  const n = FL.n, n2 = n * n, nc = n - 1.001;
  const sx = dt / FL.h.x, sy = dt / FL.h.y, sz = dt / FL.h.z;
  let i = 0;
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++, i++) {
    const a0 = (flClamp(x - cU[i] * sx, 0, nc) | 0) + n * (flClamp(y - cV[i] * sy, 0, nc) | 0) + n2 * (flClamp(z - cW[i] * sz, 0, nc) | 0);
    const a1 = a0 + n, a2 = a0 + n2, a3 = a1 + n2;
    let v, mn, mx, r;
    v = sU[a0]; mn = v; mx = v;
    v = sU[a0 + 1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sU[a1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sU[a1 + 1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sU[a2]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sU[a2 + 1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sU[a3]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sU[a3 + 1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    r = dU[i] + 0.5 * (sU[i] - flQa[i]);
    dU[i] = Math.min(mx, Math.max(mn, r));
    v = sV[a0]; mn = v; mx = v;
    v = sV[a0 + 1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sV[a1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sV[a1 + 1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sV[a2]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sV[a2 + 1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sV[a3]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sV[a3 + 1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    r = dV[i] + 0.5 * (sV[i] - flQb[i]);
    dV[i] = Math.min(mx, Math.max(mn, r));
    v = sW[a0]; mn = v; mx = v;
    v = sW[a0 + 1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sW[a1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sW[a1 + 1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sW[a2]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sW[a2 + 1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sW[a3]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    v = sW[a3 + 1]; mn = Math.min(mn, v); mx = Math.max(mx, v);
    r = dW[i] + 0.5 * (sW[i] - flQc[i]);
    dW[i] = Math.min(mx, Math.max(mn, r));
  }
}
// MacCormack (Selle et al. 2008) : aller, retour, puis correction limitée.
function flAdvectMac(sU, sV, sW, cU, cV, cW, dt, dU, dV, dW) {
  flAdvect(sU, sV, sW, cU, cV, cW, dt, dU, dV, dW);
  flAdvect(dU, dV, dW, cU, cV, cW, -dt, flQa, flQb, flQc);
  flMacCorrect(sU, sV, sW, cU, cV, cW, dt, dU, dV, dW);
}
// Fourier : diffusion implicite (passe-bas 1/(1+ν·dt·k²)) puis projection sur
// le plan orthogonal à k — c'est elle qui rend le champ incompressible et
// fait naître les volutes. En place, puis masques de parois.
function flProject(a, b, c, vdt) {
  // u et v, réels, voyagent dans UNE transformée complexe z = u + i·v
  // (U = (Z(k) + Z*(−k))/2, V = (Z(k) − Z*(−k))/2i) : deux FFT 3D par sens
  // au lieu de trois. Les modes k et −k, conjugués, sont traités par paire.
  const n = FL.n;
  flWi.fill(0);
  fft3(a, b, 1); fft3(c, flWi, 1);
  for (let z = 0; z < n; z++) { const kz = flKz[z], zj = ((n - z) % n) * n * n; for (let y = 0; y < n; y++) { const ky = flKy[y], kyz = ky * ky + kz * kz, yj = ((n - y) % n) * n + zj; const row = n * (y + n * z); for (let x = 0; x < n; x++) {
    const i = x + row, j = ((n - x) % n) + yj;
    if (j < i) continue;
    const kx = flKx[x], k2 = kx * kx + kyz;
    const f = 1 / (1 + vdt * k2);
    let ur = 0.5 * (a[i] + a[j]) * f, ui = 0.5 * (b[i] - b[j]) * f;
    let vr = 0.5 * (b[i] + b[j]) * f, vi = -0.5 * (a[i] - a[j]) * f;
    let wr = c[i] * f, wi = flWi[i] * f;
    if (k2 > 0) {
      const dr = (kx * ur + ky * vr + kz * wr) / k2;
      const di = (kx * ui + ky * vi + kz * wi) / k2;
      ur -= kx * dr; ui -= kx * di;
      vr -= ky * dr; vi -= ky * di;
      wr -= kz * dr; wi -= kz * di;
    }
    a[i] = ur - vi; b[i] = ui + vr; c[i] = wr; flWi[i] = wi;
    if (j !== i) { a[j] = ur + vi; b[j] = vr - ui; c[j] = wr; flWi[j] = -wi; }
  } } }
  fft3(a, b, -1); fft3(c, flWi, -1);
  for (let i = 0; i < flN3; i++) { a[i] *= flMu[i]; b[i] *= flMv[i]; c[i] *= flMw[i]; }
}
function bacStepVelocity(dt) {
  bacAddForces(dt);
  const adv = flAlgo.mac ? flAdvectMac : flAdvect;
  if (flAlgo.reflect) {
    // Advection-réflexion (Zehnder et al. 2018) : demi-pas, projection,
    // réflexion û = 2·u½ − ũ½ (qui rend l'énergie que la projection a prise),
    // second demi-pas porté par u½, projection finale.
    adv(flU, flV, flW, flU, flV, flW, dt / 2, flUr, flVr, flWr);
    flPa.set(flUr); flPb.set(flVr); flPc.set(flWr);
    flProject(flUr, flVr, flWr, FL.visc * dt / 2);
    for (let i = 0; i < flN3; i++) {
      flPa[i] = 2 * flUr[i] - flPa[i]; flPb[i] = 2 * flVr[i] - flPb[i]; flPc[i] = 2 * flWr[i] - flPc[i];
    }
    adv(flPa, flPb, flPc, flUr, flVr, flWr, dt / 2, flTa, flTb, flTc);
    flProject(flTa, flTb, flTc, FL.visc * dt / 2);
    flU.set(flTa); flV.set(flTb); flW.set(flTc);
  } else {
    adv(flU, flV, flW, flU, flV, flW, dt, flUr, flVr, flWr);
    flProject(flUr, flVr, flWr, FL.visc * dt);
    flU.set(flUr); flV.set(flVr); flW.set(flWr);
  }
}
function bacStepDensity(dt) {
  const n = FL.n, n2 = n * n;
  const { x: dnx, y: dny, z: dnz } = FL.dn;
  const keep = Math.max(0, 1 - FL.dissip * dt);
  const sdx = dnx / FL.size.x, sdy = dny / FL.size.y, sdz = dnz / FL.size.z;
  const cdx = dnx - 1.001, cdy = dny - 1.001, cdz = dnz - 1.001;
  const dyStep = dnx, dzStep = dnx * dny;
  // Le tampon de destination porte encore l'état d'il y a deux pas : on
  // efface sa zone, puis on ne calcule que la zone enfumée élargie de ce que
  // la vitesse maximale peut transporter en un pas.
  if (bbD1[1] >= bbD1[0]) {
    for (let iz = bbD1[4]; iz <= bbD1[5]; iz++) for (let iy = bbD1[2]; iy <= bbD1[3]; iy++) {
      const o = dnx * (iy + dny * iz);
      bacD1.fill(0, o + bbD1[0], o + bbD1[1] + 1);
    }
  }
  bbD1[0] = 1; bbD1[1] = 0;
  if (bbD0[1] < bbD0[0]) { bacFogTex.needsUpdate = true; return 0; }
  let vmax = 0;
  for (let j = 0; j < flN3; j++) {
    const a = Math.abs(flU[j]), b = Math.abs(flV[j]), c = Math.abs(flW[j]);
    if (a > vmax) vmax = a; if (b > vmax) vmax = b; if (c > vmax) vmax = c;
  }
  const mgx = Math.ceil(vmax * dt * sdx) + 2, mgy = Math.ceil(vmax * dt * sdy) + 2, mgz = Math.ceil(vmax * dt * sdz) + 2;
  const ex0 = Math.max(0, bbD0[0] - mgx), ex1 = Math.min(dnx - 1, bbD0[1] + mgx);
  const ey0 = Math.max(0, bbD0[2] - mgy), ey1 = Math.min(dny - 1, bbD0[3] + mgy);
  const ez0 = Math.max(0, bbD0[4] - mgz), ez1 = Math.min(dnz - 1, bbD0[5] + mgz);
  let nx0 = dnx, nx1 = -1, ny0 = dny, ny1 = -1, nz0 = dnz, nz1 = -1;
  const mac = flAlgo.mac;
  if (mac && !bacScr) {
    const c = bacD0.length;
    bacScr = { vx: new Float32Array(c), vy: new Float32Array(c), vz: new Float32Array(c), hat: new Float32Array(c), mn: new Float32Array(c), mx: new Float32Array(c) };
  }
  const scr = bacScr;
  let i = 0, left = 0;
  // Passe 1 : rétro-advection. Seule en semi-lagrangien ; en MacCormack elle
  // range l'« aller », la vitesse de la cellule et l'intervalle des voisins.
  for (let iz = ez0; iz <= ez1; iz++) {
    const gz = dGz[iz], z0 = gz | 0, fz = gz - z0;
    const zo0 = n2 * z0, zo1 = zo0 + n2;
    for (let iy = ey0; iy <= ey1; iy++) {
      const gy = dGy[iy], y0 = gy | 0, fy = gy - y0;
      const b00 = n * y0 + zo0, b10 = b00 + n, b01 = n * y0 + zo1, b11 = b01 + n;
      const w00 = (1 - fy) * (1 - fz), w10 = fy * (1 - fz), w01 = (1 - fy) * fz, w11 = fy * fz;
      i = ex0 + dnx * (iy + dny * iz);
      for (let ix = ex0; ix <= ex1; ix++, i++) {
        if (bacSolid[i]) { if (mac) scr.hat[i] = 0; else { bacD1[i] = 0; bacTexData[i] = 0; } continue; }
        // Vitesse au centre de la cellule (trilinéaire sur la grille 32³).
        const gx = dGx[ix], x0 = gx | 0, fx = gx - x0, fxi = 1 - fx;
        const a0 = x0 + b00, a1 = x0 + b10, a2 = x0 + b01, a3 = x0 + b11;
        const q000 = w00 * fxi, q100 = w00 * fx, q010 = w10 * fxi, q110 = w10 * fx;
        const q001 = w01 * fxi, q101 = w01 * fx, q011 = w11 * fxi, q111 = w11 * fx;
        const vu = flU[a0] * q000 + flU[a0 + 1] * q100 + flU[a1] * q010 + flU[a1 + 1] * q110 + flU[a2] * q001 + flU[a2 + 1] * q101 + flU[a3] * q011 + flU[a3 + 1] * q111;
        const vv = flV[a0] * q000 + flV[a0 + 1] * q100 + flV[a1] * q010 + flV[a1 + 1] * q110 + flV[a2] * q001 + flV[a2 + 1] * q101 + flV[a3] * q011 + flV[a3 + 1] * q111;
        const vw = flW[a0] * q000 + flW[a0 + 1] * q100 + flW[a1] * q010 + flW[a1 + 1] * q110 + flW[a2] * q001 + flW[a2 + 1] * q101 + flW[a3] * q011 + flW[a3 + 1] * q111;
        // Rétro-advection dans la grille densité, bornée à la coquille vide.
        const hx = flClamp((dWx[ix] - vu * dt - FL.min.x) * sdx - 0.5, 0, cdx);
        const hy = flClamp((dWy[iy] - vv * dt - FL.min.y) * sdy - 0.5, 0, cdy);
        const hz = flClamp((dWz[iz] - vw * dt - FL.min.z) * sdz - 0.5, 0, cdz);
        const X0 = hx | 0, FX = hx - X0, Y0 = hy | 0, FY = hy - Y0, Z0 = hz | 0, FZ = hz - Z0;
        const c0 = X0 + dyStep * Y0 + dzStep * Z0, c1 = c0 + dyStep, c2 = c0 + dzStep, c3 = c1 + dzStep;
        const FXI = 1 - FX;
        const e0 = bacD0[c0], e1 = bacD0[c0 + 1], e2 = bacD0[c1], e3 = bacD0[c1 + 1], e4 = bacD0[c2], e5 = bacD0[c2 + 1], e6 = bacD0[c3], e7 = bacD0[c3 + 1];
        let d = (e0 * FXI + e1 * FX) * (1 - FY) * (1 - FZ)
          + (e2 * FXI + e3 * FX) * FY * (1 - FZ)
          + (e4 * FXI + e5 * FX) * (1 - FY) * FZ
          + (e6 * FXI + e7 * FX) * FY * FZ;
        if (mac) {
          scr.vx[i] = vu; scr.vy[i] = vv; scr.vz[i] = vw; scr.hat[i] = d;
          let mn = e0, mx = e0;
          mn = Math.min(mn, e1); mx = Math.max(mx, e1);
          mn = Math.min(mn, e2); mx = Math.max(mx, e2);
          mn = Math.min(mn, e3); mx = Math.max(mx, e3);
          mn = Math.min(mn, e4); mx = Math.max(mx, e4);
          mn = Math.min(mn, e5); mx = Math.max(mx, e5);
          mn = Math.min(mn, e6); mx = Math.max(mx, e6);
          mn = Math.min(mn, e7); mx = Math.max(mx, e7);
          scr.mn[i] = mn; scr.mx[i] = mx;
          continue;
        }
        d *= keep;
        if (d < 0.5) d = 0;
        else {
          left++;
          if (ix < nx0) nx0 = ix; if (ix > nx1) nx1 = ix;
          if (iy < ny0) ny0 = iy; if (iy > ny1) ny1 = iy;
          if (iz < nz0) nz0 = iz; if (iz > nz1) nz1 = iz;
        }
        bacD1[i] = d;
        bacTexData[i] = d >= 255 ? 255 : d | 0;
      }
    }
  }
  if (mac) {
    // Passe 2 (MacCormack) : on ramène l'« aller » en arrière dans le temps ;
    // l'écart avec la densité d'origine est l'erreur de flou, retirée à
    // moitié, puis bornée à l'intervalle des voisins (pas d'oscillations).
    const hat = scr.hat;
    for (let iz = ez0; iz <= ez1; iz++) for (let iy = ey0; iy <= ey1; iy++) {
      i = ex0 + dnx * (iy + dny * iz);
      for (let ix = ex0; ix <= ex1; ix++, i++) {
        if (bacSolid[i]) { bacD1[i] = 0; bacTexData[i] = 0; continue; }
        const hx = flClamp((dWx[ix] + scr.vx[i] * dt - FL.min.x) * sdx - 0.5, 0, cdx);
        const hy = flClamp((dWy[iy] + scr.vy[i] * dt - FL.min.y) * sdy - 0.5, 0, cdy);
        const hz = flClamp((dWz[iz] + scr.vz[i] * dt - FL.min.z) * sdz - 0.5, 0, cdz);
        const X0 = hx | 0, FX = hx - X0, Y0 = hy | 0, FY = hy - Y0, Z0 = hz | 0, FZ = hz - Z0;
        const c0 = X0 + dyStep * Y0 + dzStep * Z0, c1 = c0 + dyStep, c2 = c0 + dzStep, c3 = c1 + dzStep;
        const FXI = 1 - FX;
        const tilde = (hat[c0] * FXI + hat[c0 + 1] * FX) * (1 - FY) * (1 - FZ)
          + (hat[c1] * FXI + hat[c1 + 1] * FX) * FY * (1 - FZ)
          + (hat[c2] * FXI + hat[c2 + 1] * FX) * (1 - FY) * FZ
          + (hat[c3] * FXI + hat[c3 + 1] * FX) * FY * FZ;
        let d = hat[i] + 0.5 * (bacD0[i] - tilde);
        if (d < scr.mn[i]) d = scr.mn[i]; else if (d > scr.mx[i]) d = scr.mx[i];
        d *= keep;
        if (d < 0.5) d = 0;
        else {
          left++;
          if (ix < nx0) nx0 = ix; if (ix > nx1) nx1 = ix;
          if (iy < ny0) ny0 = iy; if (iy > ny1) ny1 = iy;
          if (iz < nz0) nz0 = iz; if (iz > nz1) nz1 = iz;
        }
        bacD1[i] = d;
        bacTexData[i] = d >= 255 ? 255 : d | 0;
      }
    }
    // L'« aller » doit rester nul hors de la zone traitée au pas suivant.
    for (let iz = ez0; iz <= ez1; iz++) for (let iy = ey0; iy <= ey1; iy++) {
      const o = dnx * (iy + dny * iz);
      hat.fill(0, o + ex0, o + ex1 + 1);
    }
  }
  const tmp = bacD0; bacD0 = bacD1; bacD1 = tmp;
  for (let k = 0; k < 6; k++) bbD1[k] = bbD0[k];
  bbD0[0] = nx0; bbD0[1] = nx1; bbD0[2] = ny0; bbD0[3] = ny1; bbD0[4] = nz0; bbD0[5] = nz1;
  bacFogTex.needsUpdate = true;
  return left;
}
// -- Bruit advecté : deux champs de déplacement D(x) = X(x) − x sur la grille
// de vitesse, où X est la position d'origine du fluide arrivé en x. Chacun
// est remis à zéro tous les DET_T secondes, en opposition de phase ; le
// shader lit le bruit en p + D et fond les deux lectures (Neyret 2003).
await bootYield();
const DET_T = 3.2;
await bootYield();
const det = { d: [null, null], t: [null, null], tex: [null, null], half: [null, null], age: [0, DET_T / 2], noise: null };
function detInit() {
  if (det.noise) return;
  for (let k = 0; k < 2; k++) {
    det.d[k] = [new Float32Array(flN3), new Float32Array(flN3), new Float32Array(flN3)];
    det.half[k] = new Uint16Array(flN3 * 4);
    const t = new THREE.Data3DTexture(det.half[k], FL.n, FL.n, FL.n);
    t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    det.tex[k] = t;
  }
  // Texture de bruit 64³ répétable : rgb = vecteur de déformation (2 octaves),
  // a = détail scalaire (3 octaves). Une lecture remplace 8 hachages GLSL.
  const N = 64, data = new Uint8Array(N * N * N * 4);
  const lat = (period) => { const a = new Float32Array(period ** 3); for (let i = 0; i < a.length; i++) a[i] = Math.random(); return a; };
  const smp = (a, P, x, y, z) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
    let fx = x - x0, fy = y - y0, fz = z - z0;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
    const xa = x0 % P, xb = (x0 + 1) % P, ya = (y0 % P) * P, yb = ((y0 + 1) % P) * P, za = (z0 % P) * P * P, zb = ((z0 + 1) % P) * P * P;
    const l = (p, q, f) => p + (q - p) * f;
    return l(l(l(a[xa + ya + za], a[xb + ya + za], fx), l(a[xa + yb + za], a[xb + yb + za], fx), fy),
      l(l(a[xa + ya + zb], a[xb + ya + zb], fx), l(a[xa + yb + zb], a[xb + yb + zb], fx), fy), fz);
  };
  const L = [0, 1, 2].map(() => [lat(4), lat(8)]), A = [lat(8), lat(16), lat(32)];
  let o = 0;
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, o += 4) {
    for (let c = 0; c < 3; c++) data[o + c] = 255 * (0.62 * smp(L[c][0], 4, x / 16, y / 16, z / 16) + 0.38 * smp(L[c][1], 8, x / 8, y / 8, z / 8));
    data[o + 3] = 255 * (0.5 * smp(A[0], 8, x / 8, y / 8, z / 8) + 0.3 * smp(A[1], 16, x / 4, y / 4, z / 4) + 0.2 * smp(A[2], 32, x / 2, y / 2, z / 2));
  }
  const nt = new THREE.Data3DTexture(data, N, N, N);
  nt.format = THREE.RGBAFormat;
  nt.minFilter = nt.magFilter = THREE.LinearFilter;
  nt.wrapS = nt.wrapT = nt.wrapR = THREE.RepeatWrapping;
  nt.needsUpdate = true;
  det.noise = nt;
  if (fogPass) {
    fogPass.uniforms.uDet0.value = det.tex[0];
    fogPass.uniforms.uDet1.value = det.tex[1];
    fogPass.uniforms.uNoise.value = nt;
  }
}
function detReset() {
  if (!det.noise) return;
  for (let k = 0; k < 2; k++) { for (const a of det.d[k]) a.fill(0); det.half[k].fill(0); det.tex[k].needsUpdate = true; }
  det.age[0] = 0; det.age[1] = DET_T / 2;
}
function detStep(dt) {
  detInit();
  for (let k = 0; k < 2; k++) {
    const [dx, dy, dz] = det.d[k];
    det.age[k] += dt;
    if (det.age[k] >= DET_T) { det.age[k] -= DET_T; dx.fill(0); dy.fill(0); dz.fill(0); }
    // D'(x) = D(x − u·dt) − u·dt
    flAdvect(dx, dy, dz, flU, flV, flW, dt, flTa, flTb, flTc);
    const h = det.half[k];
    for (let i = 0, o = 0; i < flN3; i++, o += 4) {
      const a = dx[i] = flTa[i] - flU[i] * dt, b = dy[i] = flTb[i] - flV[i] * dt, c = dz[i] = flTc[i] - flW[i] * dt;
      h[o] = THREE.DataUtils.toHalfFloat(a); h[o + 1] = THREE.DataUtils.toHalfFloat(b); h[o + 2] = THREE.DataUtils.toHalfFloat(c);
    }
    det.tex[k].needsUpdate = true;
  }
  if (fogPass) {
    const w0 = 1 - Math.abs(2 * det.age[0] / DET_T - 1);
    fogPass.uniforms.uDetW.value.set(w0, 1 - w0);
  }
}
// -- Fumée en particules : la densité est portée par des points qui suivent
// la vitesse de la grille. Aucune interpolation de densité, donc aucune
// diffusion numérique ; le poids vient d'un dépôt des particules sur la
// grille de vitesse.
await bootYield();
const PT_MAX = 240000;
await bootYield();
const pt = { pos: null, alpha: null, count: 0, points: null };
function ptInit() {
  if (pt.points) return;
  pt.pos = new Float32Array(PT_MAX * 3);
  pt.alpha = new Float32Array(PT_MAX);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pt.pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(pt.alpha, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uSize: { value: 0.42 }, uScale: { value: 600 }, uOpacity: { value: 0.02 } },
    vertexShader: `attribute float aAlpha; uniform float uSize; uniform float uScale; varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float s = uSize * uScale / -mv.z;
        // Sous le pixel, la taille est bornée et l'opacité compense.
        vA = aAlpha * min(1.0, s * s / 2.25);
        gl_PointSize = max(s, 1.5);
      }`,
    fragmentShader: `uniform float uOpacity; varying float vA;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float f = max(0.0, 1.0 - dot(c, c) * 4.0);
        gl_FragColor = vec4(vec3(0.74, 0.77, 0.82), f * f * vA * uOpacity);
      }`,
    transparent: true, depthWrite: false, fog: false,
  });
  pt.points = new THREE.Points(geo, mat);
  pt.points.frustumCulled = false;
  pt.points.visible = false;
  sandboxRoot.add(pt.points);
}
function ptSpawn(px, py, pz, r, count) {
  ptInit();
  for (let k = 0; k < count && pt.count < PT_MAX; k++) {
    // Rejet : profil de densité (1 − d²)², comme la boule de la grille.
    let x, y, z, d2;
    do {
      x = Math.random() * 2 - 1; y = Math.random() * 2 - 1; z = Math.random() * 2 - 1;
      d2 = x * x + y * y + z * z;
    } while (d2 >= 1 || Math.random() > (1 - d2) * (1 - d2));
    const o = pt.count * 3;
    pt.pos[o] = px + x * r; pt.pos[o + 1] = py + y * r; pt.pos[o + 2] = pz + z * r;
    pt.alpha[pt.count++] = 1;
  }
}
// Dépôt sur la grille de vitesse : flRho en unités de la densité grille
// (≈ 260 au cœur d'une boule fraîche de `ptRef` particules de rayon r).
await bootYield();
let ptRhoK = 1;
function ptStep(dt) {
  const n = FL.n, n2 = n * n, nc = n - 1.001;
  const ihx = 1 / FL.h.x, ihy = 1 / FL.h.y, ihz = 1 / FL.h.z;
  const x0m = FL.min.x, y0m = FL.min.y, z0m = FL.min.z;
  const xLo = x0m + 0.6, xHi = x0m + FL.size.x - 0.6, yHi = y0m + FL.size.y - 0.6, zLo = z0m + 0.6, zHi = z0m + FL.size.z - 0.6;
  const fade = Math.max(0, 1 - FL.dissip * dt);
  const pos = pt.pos, al = pt.alpha;
  flRho.fill(0);
  for (let k = pt.count - 1; k >= 0; k--) {
    const o = k * 3;
    let x = pos[o], y = pos[o + 1], z = pos[o + 2];
    const gx = flClamp((x - x0m) * ihx - 0.5, 0, nc), gy = flClamp((y - y0m) * ihy - 0.5, 0, nc), gz = flClamp((z - z0m) * ihz - 0.5, 0, nc);
    const X0 = gx | 0, fx = gx - X0, Y0 = gy | 0, fy = gy - Y0, Z0 = gz | 0, fz = gz - Z0;
    const a0 = X0 + n * Y0 + n2 * Z0, a1 = a0 + n, a2 = a0 + n2, a3 = a1 + n2;
    const q000 = (1 - fx) * (1 - fy) * (1 - fz), q100 = fx * (1 - fy) * (1 - fz);
    const q010 = (1 - fx) * fy * (1 - fz), q110 = fx * fy * (1 - fz);
    const q001 = (1 - fx) * (1 - fy) * fz, q101 = fx * (1 - fy) * fz;
    const q011 = (1 - fx) * fy * fz, q111 = fx * fy * fz;
    x += dt * (flU[a0] * q000 + flU[a0 + 1] * q100 + flU[a1] * q010 + flU[a1 + 1] * q110 + flU[a2] * q001 + flU[a2 + 1] * q101 + flU[a3] * q011 + flU[a3 + 1] * q111);
    y += dt * (flV[a0] * q000 + flV[a0 + 1] * q100 + flV[a1] * q010 + flV[a1 + 1] * q110 + flV[a2] * q001 + flV[a2 + 1] * q101 + flV[a3] * q011 + flV[a3 + 1] * q111);
    z += dt * (flW[a0] * q000 + flW[a0 + 1] * q100 + flW[a1] * q010 + flW[a1 + 1] * q110 + flW[a2] * q001 + flW[a2 + 1] * q101 + flW[a3] * q011 + flW[a3 + 1] * q111);
    const a = al[k] * fade;
    if (a < 0.04) {
      const l = --pt.count, lo = l * 3;
      pos[o] = pos[lo]; pos[o + 1] = pos[lo + 1]; pos[o + 2] = pos[lo + 2]; al[k] = al[l];
      continue;
    }
    x = x < xLo ? xLo : x > xHi ? xHi : x; y = y < 0.03 ? 0.03 : y > yHi ? yHi : y; z = z < zLo ? zLo : z > zHi ? zHi : z;
    pos[o] = x; pos[o + 1] = y; pos[o + 2] = z; al[k] = a;
    // Dépôt trilinéaire de la masse sur les 8 cellules voisines.
    const m = a * ptRhoK;
    flRho[a0] += m * q000; flRho[a0 + 1] += m * q100; flRho[a1] += m * q010; flRho[a1 + 1] += m * q110;
    flRho[a2] += m * q001; flRho[a2 + 1] += m * q101; flRho[a3] += m * q011; flRho[a3 + 1] += m * q111;
  }
  const geo = pt.points.geometry;
  geo.attributes.position.needsUpdate = true;
  geo.attributes.aAlpha.needsUpdate = true;
  geo.setDrawRange(0, pt.count);
  return pt.count;
}
await bootYield();
let bacDirty = false, bacAcc = 0, bacMs = 0;
// 30 Hz suffit à de la fumée et laisse le budget CPU au raymarcheur ; la
// stabilité inconditionnelle du solveur tolère le dt double.
function bacFluidTick(frameDt) {
  const emitting = flDomain === 'hall' && smokeSources.some((s) => s.on);
  if (emitting) bacDirty = true;
  if (!bacDirty) return;
  bacAcc += frameDt;
  // Cadence adaptative : un pas coûteux (advection-réflexion…) s'espace pour
  // ne jamais prendre plus de ~40 % du temps ; le dt suit jusqu'à 1/12 s.
  if (bacAcc < Math.max(1 / 34, bacMs * 0.0025)) return;
  const dt = Math.min(bacAcc, 1 / 12);
  bacAcc = 0;
  const t0 = performance.now();
  if (emitting) smokeEmit(dt);
  let left;
  if (flAlgo.particles) {
    // Les particles déposent leur masse (flRho) en avançant ; la vitesse du
    // pas suivant s'en sert pour le poids.
    bacStepVelocity(dt);
    left = ptStep(dt);
  } else {
    // Densité vue par la grille de vitesse : cellule fine la plus proche.
    const n = FL.n;
    let i = 0;
    for (let z = 0; z < n; z++) { const oz = velDz[z]; for (let y = 0; y < n; y++) { const oy = velDy[y] + oz; for (let x = 0; x < n; x++, i++) flRho[i] = bacD0[velDx[x] + oy]; } }
    bacStepVelocity(dt);
    if (flAlgo.shade === 2) detStep(dt);
    left = bacStepDensity(dt);
  }
  bacMs += (performance.now() - t0 - bacMs) * 0.1;
  // Plus de fumée ni de source : le solveur s'endort jusqu'à la prochaine.
  if (left === 0 && !emitting) bacClear();
}
await bootYield();
// ---- Sources de fumée (galerie) ---------------------------------------------
// Un point posé par l'utilisateur qui alimente le fluide en continu : à chaque
// pas, une boule de densité (débit) et un jet qui ramène la vitesse locale
// vers direction × vitesse de sortie. La turbulence fait osciller l'axe et
// pulser le jet — la projection FFT enroule le reste en volutes.
await bootYield();
const SMOKE_SRC_DEFAULTS = { on: true, rate: 4, speed: 2.5, radius: 0.6, el: 90, az: 0, turb: 0.35 };
await bootYield();
const smokeSources = [];
// Aspirateurs : boules posées dans la galerie qui avalent l'air (et la fumée).
await bootYield();
const smokeVacs = [];
await bootYield();
const VAC_DEFAULTS = { q: 6, r: 0.45, range: 4 };
// gpu / focus : 1 = activé (stockés en nombres, comme le reste).
await bootYield();
const SMOKE_VIEW = smokeNums({ gain: 20, lum: 0.6, dist: 4, gpu: 1, focus: 1, res: 128, turb: 1, body: 1, airSize: 0.8, airSpeed: 12, airSmoke: 1, airCloud: 0.85, airAccel: 0.35, full: 0, lightFull: 0, vel64: 0, simHz: 20, march: 1 }, smokeSaved.view);
await bootYield();
let smokeClock = 0;
function smokeEmit(dt) {
  smokeClock += dt;
  const { x: dnx, y: dny, z: dnz } = FL.dn;
  const kx = dnx / FL.size.x, ky = dny / FL.size.y, kz = dnz / FL.size.z;
  for (const s of smokeSources) {
    if (!s.on) continue;
    const t = smokeClock + s.phase;
    if (s.rate > 0) {
      const r = Math.max(s.radius, 0.3);
      const x0 = Math.max(1, ((s.x - r - FL.min.x) * kx) | 0), x1 = Math.min(dnx - 2, Math.ceil((s.x + r - FL.min.x) * kx));
      const y0 = Math.max(1, ((s.y - r - FL.min.y) * ky) | 0), y1 = Math.min(dny - 2, Math.ceil((s.y + r - FL.min.y) * ky));
      const z0 = Math.max(1, ((s.z - r - FL.min.z) * kz) | 0), z1 = Math.min(dnz - 2, Math.ceil((s.z + r - FL.min.z) * kz));
      const add = s.rate * 255 * dt;
      bbAdd(bbD0, x0, x1, y0, y1, z0, z1);
      for (let iz = z0; iz <= z1; iz++) for (let iy = y0; iy <= y1; iy++) for (let ix = x0; ix <= x1; ix++) {
        const d = Math.hypot(dWx[ix] - s.x, dWy[iy] - s.y, dWz[iz] - s.z) / r;
        if (d >= 1) continue;
        const i = ix + dnx * (iy + dny * iz);
        if (!bacSolid[i]) bacD0[i] = Math.min(340, bacD0[i] + add * (1 - d * d) * (1 - d * d));
      }
    }
    // Jet : axe (élévation/azimut) perturbé par la turbulence, vitesse pulsée.
    const el = s.el * Math.PI / 180, az = s.az * Math.PI / 180;
    let ax = Math.cos(el) * Math.sin(az) + s.turb * 0.6 * Math.sin(t * 1.31);
    let ay = Math.sin(el) + s.turb * 0.3 * Math.sin(t * 1.93 + 1.7);
    let az2 = Math.cos(el) * Math.cos(az) + s.turb * 0.6 * Math.sin(t * 1.67 + 4.1);
    const al = Math.hypot(ax, ay, az2) || 1;
    const sp = s.speed * (1 + 0.35 * s.turb * Math.sin(t * 3.1)) / al;
    ax *= sp; ay *= sp; az2 *= sp;
    const rv = Math.max(s.radius * 1.6, 1.15);
    const k = Math.min(1, 9 * dt);
    const n = FL.n;
    const u0 = Math.max(0, ((s.x - rv - FL.min.x) / FL.h.x - 0.5) | 0), u1 = Math.min(n - 1, Math.ceil((s.x + rv - FL.min.x) / FL.h.x - 0.5));
    const v0 = Math.max(0, ((s.y - rv - FL.min.y) / FL.h.y - 0.5) | 0), v1 = Math.min(n - 1, Math.ceil((s.y + rv - FL.min.y) / FL.h.y - 0.5));
    const w0 = Math.max(0, ((s.z - rv - FL.min.z) / FL.h.z - 0.5) | 0), w1 = Math.min(n - 1, Math.ceil((s.z + rv - FL.min.z) / FL.h.z - 0.5));
    for (let z = w0; z <= w1; z++) for (let y = v0; y <= v1; y++) for (let x = u0; x <= u1; x++) {
      const d = Math.hypot(flWxA[x] - s.x, flWyA[y] - s.y, flWzA[z] - s.z) / rv;
      if (d >= 1) continue;
      const f = k * (1 - d * d) * (1 - d * d);
      const i = x + n * (y + n * z);
      flU[i] += (ax - flU[i]) * f;
      flV[i] += (ay - flV[i]) * f;
      flW[i] += (az2 - flW[i]) * f;
    }
  }
}
function bacSpawn() {
  const px = BAC.cx + (Math.random() - 0.5) * 14;
  const py = 12 + Math.random() * 5;
  const pz = BAC.cz + (Math.random() - 0.5) * 14;
  const r = 5.2;
  if (flAlgo.particles) {
    // Calibrage du dépôt : cœur d'une boule fraîche ≈ 260, comme la grille.
    const n0 = BAC_VIEW.particles / (4 * Math.PI * r * r * r * 0.0762);
    ptRhoK = 260 / (n0 * FL.h.x * FL.h.y * FL.h.z);
    ptSpawn(px, py, pz, r, BAC_VIEW.particles);
    pt.points.material.uniforms.uOpacity.value = 0.02 * BAC_VIEW.gain / 1.8 * Math.sqrt(40000 / BAC_VIEW.particles);
  } else {
    // Une boule de densité douce sur la grille fine…
    const { x: dnx, y: dny, z: dnz } = FL.dn;
    const x0 = Math.max(1, ((px - r - FL.min.x) * dnx / FL.size.x) | 0), x1 = Math.min(dnx - 2, Math.ceil((px + r - FL.min.x) * dnx / FL.size.x));
    const y0 = Math.max(1, ((py - r - FL.min.y) * dny / FL.size.y) | 0), y1 = Math.min(dny - 2, Math.ceil((py + r - FL.min.y) * dny / FL.size.y));
    const z0 = Math.max(1, ((pz - r - FL.min.z) * dnz / FL.size.z) | 0), z1 = Math.min(dnz - 2, Math.ceil((pz + r - FL.min.z) * dnz / FL.size.z));
    bbAdd(bbD0, x0, x1, y0, y1, z0, z1);
    for (let iz = z0; iz <= z1; iz++) for (let iy = y0; iy <= y1; iy++) for (let ix = x0; ix <= x1; ix++) {
      const d = Math.hypot(dWx[ix] - px, dWy[iy] - py, dWz[iz] - pz) / r;
      if (d >= 1) continue;
      const f = (1 - d * d) * (1 - d * d);
      const i = ix + dnx * (iy + dny * iz);
      if (!bacSolid[i]) bacD0[i] = Math.min(340, bacD0[i] + 260 * f);
    }
  }
  if (flAlgo.vortex) vortexSeed(px, py, pz, r * 0.8, 14);
  // …et son impulsion : une bouffée vers le bas, vrillée d'une rotation
  // aléatoire — c'est elle que la projection FFT déroule en volutes.
  const rv = 7;
  const spin = (Math.random() < 0.5 ? -1 : 1) * (4 + Math.random() * 6);
  const push = 3.5 + Math.random() * 3;
  let i = 0;
  for (let z = 0; z < FL.n; z++) for (let y = 0; y < FL.n; y++) for (let x = 0; x < FL.n; x++, i++) {
    const dx = flWxA[x] - px, dy = flWyA[y] - py, dz = flWzA[z] - pz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) / rv;
    if (d >= 1) continue;
    const f = (1 - d * d) * (1 - d * d);
    flV[i] -= push * f;
    flU[i] -= dz / rv * spin * f;
    flW[i] += dx / rv * spin * f;
  }
  bacDirty = true;
}
function bacClear() {
  bacD0.fill(0); bacD1.fill(0); bacTexData.fill(0);
  bbD0[0] = bbD1[0] = 1; bbD0[1] = bbD1[1] = 0;
  flU.fill(0); flV.fill(0); flW.fill(0); flRho.fill(0);
  if (bacScr) bacScr.hat.fill(0);
  vpCount = 0;
  detReset();
  pt.count = 0;
  if (pt.points) { pt.points.geometry.setDrawRange(0, 0); pt.points.visible = flDomain === 'bac' && flAlgo.particles; }
  bacDirty = false;
  bacFogTex.needsUpdate = true;
}
function bacSetAlgo(id) {
  bacAlgoId = id;
  if (flDomain !== 'bac') return;
  Object.assign(flAlgo, { gpu: null }, BAC_ALGOS[id]);
  if (flAlgo.gpu) smoke3d.setMode(flAlgo.gpu); else smoke3d.clear();
  if (flAlgo.particles) ptInit();
  if (flAlgo.shade === 2) detInit();
  bacClear();
}
// Panneau des sources (V, galerie seulement) : on vise, clic gauche pour poser
// une source au repère, clic droit pour retirer celle qu'on vise. Les
// curseurs règlent la source sélectionnée (et servent de modèle à la
// suivante) ; le bas du panneau règle le fluide lui-même.
await bootYield();
{
  const MAX_SOURCES = 12;
  await bootYield();
  const template = { ...SMOKE_SRC_DEFAULTS, color: '#ffffff' };
  await bootYield();
  let sel = -1;
  await bootYield();
  const cur = () => smokeSources[sel] || template;
  // Sélection multiple (Maj+clic sur les numéros) : les réglages s'appliquent
  // à toutes les sources sélectionnées ; les curseurs affichent la principale.
  await bootYield();
  const multi = new Set();
  await bootYield();
  const isSel = (o, i) => i === sel || multi.has(o);
  await bootYield();
  const targets = () => { const t = smokeSources.filter(isSel); return t.length ? t : [template]; };
  await bootYield();
  const LO = ROOM_LO, HI = ROOM_HI; // emprise de la pièce courante
  await bootYield();
  const save = () => {
    try {
      localStorage.setItem('ingaSmoke', JSON.stringify({
        sources: (srcKey === 'room' ? smokeSources : srcSets.room?.s || []).map(({ phase, ...o }) => o),
        vacs: srcKey === 'room' ? smokeVacs : srcSets.room?.v || [],
        brutal: {
          sources: (srcKey === 'brutal' ? smokeSources : srcSets.brutal?.s || smokeSaved.brutal?.sources || []).map(({ phase, ...o }) => o),
          vacs: srcKey === 'brutal' ? smokeVacs : srcSets.brutal?.v || smokeSaved.brutal?.vacs || [],
        },
        sim: SMOKE_SIM, view: SMOKE_VIEW,
      }));
    } catch { /* quota */ }
  };
  await bootYield();
  const mkSource = (x, y, z, from) => ({
    ...smokeNums(SMOKE_SRC_DEFAULTS, from), on: from.on !== false,
    color: typeof from.color === 'string' ? from.color : '#ffffff',
    x: flClamp(x, LO.x, HI.x), y: flClamp(y, LO.y, HI.y), z: flClamp(z, LO.z, HI.z),
    phase: Math.random() * 60,
  });
  await bootYield();
  if (Array.isArray(smokeSaved.sources)) {
    for (const o of smokeSaved.sources.slice(0, MAX_SOURCES)) {
      if (o && [o.x, o.y, o.z].every(Number.isFinite)) smokeSources.push(mkSource(o.x, o.y, o.z, o));
    }
  }

  // Repères 3D : visibles seulement panneau ouvert, la galerie reste propre.
  await bootYield();
  const markers = new THREE.Group();
  await bootYield();
  markers.visible = false;
  await bootYield();
  roomRoot.add(markers);
  await bootYield();
  const dotGeo = new THREE.SphereGeometry(0.09, 14, 10);
  await bootYield();
  const gizmo = new THREE.Mesh(
    new THREE.SphereGeometry(1, 16, 10),
    new THREE.MeshBasicMaterial({ color: 0xffb060, wireframe: true, transparent: true, opacity: 0.45, depthWrite: false, fog: false }));
  await bootYield();
  gizmo.visible = false;
  await bootYield();
  roomRoot.add(gizmo);
  await bootYield();
  const srcDir = (o) => {
    const el = o.el * Math.PI / 180, az = o.az * Math.PI / 180;
    return new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
  };
  function rebuildMarkers() {
    for (const c of [...markers.children]) {
      markers.remove(c);
      c.traverse((m) => { if (m.geometry && m.geometry !== dotGeo) m.geometry.dispose(); m.material?.dispose?.(); });
    }
    smokeSources.forEach((o, i) => {
      const color = isSel(o, i) ? 0xffffff : o.on ? 0xffb060 : 0x777777;
      const g = new THREE.Group();
      g.position.set(o.x, o.y, o.z);
      g.add(new THREE.Mesh(dotGeo, new THREE.MeshBasicMaterial({ color, fog: false })));
      const arrow = new THREE.ArrowHelper(srcDir(o), new THREE.Vector3(), 0.35 + 0.12 * o.speed, color, 0.16, 0.09);
      arrow.traverse((m) => { if (m.material) m.material.fog = false; });
      g.add(arrow);
      markers.add(g);
    });
  }

  await bootYield();
  const fp = document.createElement('div');
  await bootYield();
  fp.style.cssText = 'position:fixed;top:64px;right:18px;width:260px;max-height:calc(100vh - 90px);overflow:auto;background:#10151299;color:#e4e8de;font:11px "DM Sans",sans-serif;padding:14px 16px;border:1px solid #ffffff2a;border-radius:10px;z-index:9;display:none;backdrop-filter:blur(12px)';
  await bootYield();
  fp.innerHTML = '<div style="letter-spacing:.16em;font-size:10px;margin-bottom:4px">SOURCES DE FUMÉE</div>'
    + '<div style="opacity:.6;margin-bottom:8px">V pour fermer · Clic gauche : poser une source au repère<br>Clic droit : retirer la source visée · Molette : distance<br>Échap libère la souris pour les réglages<br>Maj+clic sur un numéro : sélection multiple</div>'
    + (fogPass ? '' : '<div style="color:#ffb060;margin-bottom:8px">La fumée passe par le brouillard volumétrique, actif seulement en qualité ÉLEVÉE (menu Échap).</div>');
  await bootYield();
  document.body.appendChild(fp);
  await bootYield();
  const refreshers = [];
  await bootYield();
  const heading = (txt) => {
    const d = document.createElement('div');
    d.style.cssText = 'letter-spacing:.16em;font-size:10px;opacity:.7;margin:14px 0 4px';
    d.textContent = txt;
    fp.append(d);
    return d;
  };
  await bootYield();
  const slider = (label, min, max, step, get, set) => {
    const w = document.createElement('div');
    w.style.cssText = 'margin:7px 0 2px';
    const lab = document.createElement('div');
    lab.style.cssText = 'display:flex;justify-content:space-between;letter-spacing:.05em';
    const nameEl = document.createElement('span');
    nameEl.textContent = label;
    const valEl = document.createElement('span');
    valEl.style.opacity = '.7';
    const inp = document.createElement('input');
    inp.type = 'range';
    inp.min = min; inp.max = max; inp.step = step;
    inp.style.cssText = 'width:100%;accent-color:#ffb060';
    inp.addEventListener('input', () => { valEl.textContent = (+inp.value).toFixed(2); set(+inp.value); save(); });
    lab.append(nameEl, valEl);
    w.append(lab, inp);
    fp.append(w);
    refreshers.push(() => { inp.value = get(); valEl.textContent = (+get()).toFixed(2); });
  };
  await bootYield();
  const button = (parent, label, on) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'margin:8px 6px 0 0;background:#f5f0e916;border:1px solid #ffffff44;color:#e4e8de;padding:6px 10px;border-radius:5px;cursor:pointer;font:11px "DM Sans",sans-serif';
    b.addEventListener('click', on);
    parent.append(b);
    return b;
  };
  await bootYield();
  const srcSlider = (label, key, min, max, step) => slider(label, min, max, step, () => cur()[key], (v) => {
    for (const o of targets()) o[key] = v;
    template[key] = v;
    rebuildMarkers();
  });

  await bootYield();
  const selTitle = heading('');
  await bootYield();
  const list = document.createElement('div');
  await bootYield();
  fp.append(list);
  await bootYield();
  const onLab = document.createElement('label');
  await bootYield();
  onLab.style.cssText = 'display:flex;align-items:center;gap:8px;margin:8px 0 2px;cursor:pointer;letter-spacing:.05em';
  await bootYield();
  const onBox = document.createElement('input');
  await bootYield();
  onBox.type = 'checkbox';
  await bootYield();
  onBox.style.accentColor = '#ffb060';
  await bootYield();
  onBox.addEventListener('change', () => { for (const o of targets()) o.on = onBox.checked; refresh(); save(); });
  await bootYield();
  onLab.append(onBox, document.createTextNode('Émet de la fumée'));
  await bootYield();
  fp.append(onLab);
  // Couleur de la fumée émise par cette source.
  await bootYield();
  const colLab = document.createElement('label');
  await bootYield();
  colLab.style.cssText = 'display:flex;align-items:center;gap:10px;margin:8px 0 2px;cursor:pointer;letter-spacing:.05em';
  await bootYield();
  const colBox = document.createElement('input');
  await bootYield();
  colBox.type = 'color';
  await bootYield();
  colBox.style.cssText = 'width:42px;height:24px;border:1px solid #ffffff44;border-radius:4px;background:none;padding:0;cursor:pointer';
  await bootYield();
  colBox.addEventListener('input', () => { for (const o of targets()) o.color = colBox.value; template.color = colBox.value; save(); });
  await bootYield();
  colLab.append(colBox, document.createTextNode('Couleur de la fumée'));
  await bootYield();
  fp.append(colLab);
  await bootYield();
  srcSlider('Quantité (débit)', 'rate', 0, 10, 0.1);
  await bootYield();
  srcSlider('Vitesse de sortie (m/s)', 'speed', 0, 12, 0.1);
  await bootYield();
  srcSlider('Taille de la bouche (m)', 'radius', 0.3, 3, 0.05);
  await bootYield();
  srcSlider('Élévation (90 = vers le haut)', 'el', -90, 90, 1);
  await bootYield();
  srcSlider('Azimut', 'az', 0, 360, 1);
  await bootYield();
  srcSlider('Turbulence', 'turb', 0, 1.5, 0.05);
  await bootYield();
  const srcBtns = document.createElement('div');
  await bootYield();
  fp.append(srcBtns);
  await bootYield();
  button(srcBtns, 'Supprimer', () => {
    const gone = new Set(smokeSources.filter(isSel));
    if (!gone.size) return;
    for (let i = smokeSources.length - 1; i >= 0; i--) if (gone.has(smokeSources[i])) smokeSources.splice(i, 1);
    multi.clear(); sel = -1;
    refresh(); save();
  });
  await bootYield();
  button(srcBtns, 'Tout supprimer', () => { smokeSources.length = 0; multi.clear(); sel = -1; refresh(); save(); });

  await bootYield();
  heading('FUMÉE (TOUTES LES SOURCES)');
  await bootYield();
  refreshers.push(globalCheck(fp, '#ffb060'));
  await bootYield();
  smokeSrcUI.save = save;
  await bootYield();
  const simSlider = (label, key, min, max, step) => slider(label, min, max, step, () => SMOKE_SIM[key], (v) => {
    SMOKE_SIM[key] = v;
    if (flDomain === 'hall') FL[key] = v;
    if (roomSmoke()) { roomSmoke().params[key] = v; roomSmoke().setSim(); }
  });
  await bootYield();
  simSlider('Poids (négatif = elle monte)', 'weight', -6, 10, 0.1);
  await bootYield();
  simSlider('Dissipation', 'dissip', 0, 1.5, 0.01);
  await bootYield();
  simSlider('Tourbillons', 'swirl', 0, 8, 0.1);
  await bootYield();
  simSlider('Viscosité', 'visc', 0, 0.5, 0.01);
  await bootYield();
  slider('Opacité', 0.5, 40, 0.5, () => SMOKE_VIEW.gain, (v) => { SMOKE_VIEW.gain = v; });
  await bootYield();
  slider('Luminosité', 0.05, 1.5, 0.01, () => SMOKE_VIEW.lum, (v) => { SMOKE_VIEW.lum = v; });
  await bootYield();
  slider('Distance du repère (m)', 0.5, 25, 0.1, () => SMOKE_VIEW.dist, (v) => { SMOKE_VIEW.dist = v; });
  await bootYield();
  const simBtns = document.createElement('div');
  await bootYield();
  fp.append(simBtns);
  await bootYield();
  button(simBtns, 'Vider la fumée', () => { bacClear(); roomSmoke()?.clear(); });
  // ---- Aspirateurs
  await bootYield();
  heading('ASPIRATEURS');
  await bootYield();
  let placeVac = false, vacSel = -1;
  await bootYield();
  const vacTemplate = { ...VAC_DEFAULTS };
  await bootYield();
  const vacCur = () => smokeVacs[vacSel] || vacTemplate;
  // Sélection multiple (Maj+clic), comme pour les sources.
  await bootYield();
  const vacMulti = new Set();
  await bootYield();
  const vacIsSel = (o, i) => i === vacSel || vacMulti.has(o);
  await bootYield();
  const vacTargets = () => { const t = smokeVacs.filter(vacIsSel); return t.length ? t : [vacTemplate]; };
  await bootYield();
  const vacGroup = new THREE.Group();
  await bootYield();
  roomRoot.add(vacGroup);
  await bootYield();
  const vacGeo = new THREE.SphereGeometry(1, 24, 16);
  function rebuildVacs() {
    for (const c of [...vacGroup.children]) { vacGroup.remove(c); c.material.dispose(); }
    smokeVacs.forEach((o, i) => {
      const m = new THREE.Mesh(vacGeo, new THREE.MeshStandardMaterial({ color: smokeSrcUI.open && vacIsSel(o, i) ? '#6fb8c5' : '#17181a', roughness: 0.35, metalness: 0.6 }));
      m.position.set(o.x, o.y, o.z);
      m.scale.setScalar(Math.max(0.12, o.r * 0.55));
      m.castShadow = true;
      vacGroup.add(m);
    });
  }
  await bootYield();
  const modeRow = document.createElement('div');
  await bootYield();
  fp.append(modeRow);
  await bootYield();
  const modeBtn = button(modeRow, '', () => { placeVac = !placeVac; refresh(); });
  await bootYield();
  const vacList = document.createElement('div');
  await bootYield();
  fp.append(vacList);
  await bootYield();
  const vacSlider = (label, key, min, max, step) => slider(label, min, max, step, () => vacCur()[key], (v) => { for (const o of vacTargets()) o[key] = v; vacTemplate[key] = v; rebuildVacs(); });
  await bootYield();
  vacSlider('Force d\'aspiration (m/s à la bouche)', 'q', 0, 25, 0.5);
  await bootYield();
  vacSlider('Taille de la bouche (m)', 'r', 0.2, 1.5, 0.05);
  await bootYield();
  vacSlider('Portée (m)', 'range', 1, 15, 0.25);
  await bootYield();
  const vacBtns = document.createElement('div');
  await bootYield();
  fp.append(vacBtns);
  await bootYield();
  button(vacBtns, 'Supprimer', () => {
    const gone = new Set(smokeVacs.filter(vacIsSel));
    if (!gone.size) return;
    for (let i = smokeVacs.length - 1; i >= 0; i--) if (gone.has(smokeVacs[i])) smokeVacs.splice(i, 1);
    vacMulti.clear(); vacSel = -1;
    refresh(); save();
  });
  await bootYield();
  button(vacBtns, 'Tout supprimer', () => { smokeVacs.length = 0; vacMulti.clear(); vacSel = -1; refresh(); save(); });
  function addVac(x, y, z, from = vacCur()) {
    if (smokeVacs.length >= 6) return;
    smokeVacs.push({ ...smokeNums(VAC_DEFAULTS, from), x: flClamp(x, LO.x, HI.x), y: flClamp(y, LO.y, HI.y), z: flClamp(z, LO.z, HI.z) });
    vacMulti.clear();
    vacSel = smokeVacs.length - 1;
    refresh();
    save();
  }
  await bootYield();
  if (Array.isArray(smokeSaved.vacs)) for (const o of smokeSaved.vacs.slice(0, 6)) if (o && [o.x, o.y, o.z].every(Number.isFinite)) smokeVacs.push({ ...smokeNums(VAC_DEFAULTS, o), x: o.x, y: o.y, z: o.z });
  await bootYield();
  rebuildVacs();
  await bootYield();
  smokeSrcUI.refreshVacs = () => {
    modeBtn.textContent = placeVac ? 'Le clic pose : ASPIRATEUR' : 'Le clic pose : SOURCE';
    modeBtn.style.background = placeVac ? '#6fb8c540' : '#f5f0e916';
    vacList.textContent = '';
    smokeVacs.forEach((o, i) => {
      const b = button(vacList, `A${i + 1}`, (e) => {
        if (e.shiftKey) {
          if (smokeVacs[vacSel]) vacMulti.add(smokeVacs[vacSel]);
          if (vacMulti.has(o)) {
            vacMulti.delete(o);
            if (vacSel === i) vacSel = smokeVacs.findIndex((x) => vacMulti.has(x));
          } else { vacMulti.add(o); vacSel = i; }
        } else { vacMulti.clear(); vacSel = vacSel === i ? -1 : i; }
        refresh();
      });
      b.style.background = vacIsSel(o, i) ? (i === vacSel ? '#6fb8c566' : '#6fb8c538') : '#f5f0e916';
    });
    rebuildVacs();
  };
  await bootYield();
  heading('MANNEQUIN DE TEST');
  await bootYield();
  {
    const row = document.createElement('div');
    fp.append(row);
    const sel2 = document.createElement('select');
    sel2.style.cssText = 'width:100%;margin:6px 0;background:#10151299;color:#e4e8de;border:1px solid #ffffff44;border-radius:5px;padding:5px;font:11px "DM Sans",sans-serif';
    const fill = () => {
      sel2.textContent = '';
      for (const n of mannequin.clips) { const o = document.createElement('option'); o.value = n; o.textContent = n.replace(/_Loop$/, '').replace(/_/g, ' '); sel2.append(o); }
      sel2.value = mannequin.current;
    };
    button(row, 'Poser devant moi', () => { placeDummy().then(fill); });
    button(row, 'Retirer', () => mannequin.remove());
    sel2.addEventListener('change', () => mannequin.play(sel2.value));
    fp.append(sel2);
    const quick = document.createElement('div');
    fp.append(quick);
    for (const [label, clip] of [['Repos', 'Idle_Loop'], ['Marcher', 'Walk_Loop'], ['Courir', 'Jog_Fwd_Loop'], ['S\'asseoir', 'Sitting_Enter'], ['Se lever', 'Sitting_Exit'], ['Sauter', 'Jump_Start'], ['Tomber', 'Death01'], ['Danser', 'Dance_Loop']]) {
      button(quick, label, () => { if (!mannequin.placed) placeDummy().then(() => { fill(); mannequin.play(clip); sel2.value = clip; }); else { mannequin.play(clip); sel2.value = clip; } });
    }
  }
  await bootYield();
  heading('TORNADE (OUTIL 8)');
  await bootYield();
  {
    const saveT = () => { try { localStorage.setItem('ingaTornado', JSON.stringify(TORN)); } catch { /* quota */ } };
    const ts = (label, key, min, max, step) => slider(label, min, max, step, () => TORN[key], (v) => { TORN[key] = v; saveT(); });
    ts('Rayon (m)', 'size', 0.4, 3, 0.05);
    ts('Hauteur (m)', 'height', 1.5, 7, 0.1);
    ts('Vitesse d\'avance (m/s)', 'speed', 2, 30, 0.5);
    ts('Durée (s)', 'life', 0.5, 8, 0.1);
    ts('Force du tourbillon', 'swirl', 2, 30, 0.5);
    ts('Quantité de fumée', 'smoke', 0, 4, 0.1);
  }
  await bootYield();
  heading('GOMME DE FUMÉE (OUTIL 7)');
  await bootYield();
  {
    const saveGum = () => { try { localStorage.setItem('ingaGum4', JSON.stringify(GUM)); } catch { /* quota */ } };
    const cl = document.createElement('label');
    cl.style.cssText = 'display:flex;align-items:center;gap:10px;margin:8px 0 2px;cursor:pointer;letter-spacing:.05em';
    const ci = document.createElement('input');
    ci.type = 'color'; ci.value = GUM.color;
    ci.style.cssText = 'width:42px;height:24px;border:1px solid #ffffff44;border-radius:4px;background:none;padding:0;cursor:pointer';
    ci.addEventListener('input', () => { GUM.color = ci.value; saveGum(); });
    cl.append(ci, document.createTextNode('Couleur de sa fumée'));
    fp.append(cl);
    const gs = (label, key, min, max, step) => slider(label, min, max, step, () => GUM[key], (v) => { GUM[key] = v; saveGum(); });
    gs('Taille de la boule (m)', 'size', 0.3, 2.5, 0.05);
    gs('Vitesse (m/s)', 'speed', 2, 30, 0.5);
    gs('Durée collée (s)', 'stick', 1, 300, 1);
    gs('Quantité de fumée', 'smoke', 0, 5, 0.1);
    gs('Densité de la fumée', 'density', 0.3, 8, 0.1);
    const row = document.createElement('div');
    fp.append(row);
    button(row, 'Retirer toutes les gommes', () => gumsClear());
  }
  await bootYield();
  heading('FUMÉE DES ARMES (OUTILS 4 · 5 · 6)');
  await bootYield();
  {
    const saveGun = () => { try { localStorage.setItem('ingaGun2', JSON.stringify(GUN)); } catch { /* quota */ } };
    // Une arme à la fois : les curseurs règlent la fumée de l'arme choisie.
    let wsel = 'musket';
    const names = { pistol: 'Pistolet', musket: 'Mousquet', hado: 'Hadoken' };
    const row = document.createElement('div');
    fp.append(row);
    const wbtn = {};
    const cur2 = () => GUN[wsel];
    const paintW = () => { for (const k in wbtn) wbtn[k].style.background = k === wsel ? '#ffb06066' : '#f5f0e916'; ci2.value = cur2().color; for (const r of refreshers) r(); };
    for (const k in names) wbtn[k] = button(row, names[k], () => { wsel = k; paintW(); });
    const cl = document.createElement('label');
    cl.style.cssText = 'display:flex;align-items:center;gap:10px;margin:8px 0 2px;cursor:pointer;letter-spacing:.05em';
    const ci2 = document.createElement('input');
    ci2.type = 'color';
    ci2.style.cssText = 'width:42px;height:24px;border:1px solid #ffffff44;border-radius:4px;background:none;padding:0;cursor:pointer';
    ci2.addEventListener('input', () => { cur2().color = ci2.value; saveGun(); });
    cl.append(ci2, document.createTextNode('Couleur de la fumée'));
    fp.append(cl);
    const ws = (label, key, min, max, step) => slider(label, min, max, step, () => cur2()[key], (v) => { cur2()[key] = v; saveGun(); });
    ws('Quantité', 'amount', 0, 6, 0.1);
    ws('Densité (opacité)', 'density', 0.3, 10, 0.1);
    ws('Perturbation', 'turb', 0, 3, 0.05);
    ws('Durée', 'life', 0.2, 4, 0.05);
    ws('Taille des bouffées', 'size', 0.4, 3, 0.05);
    slider('Vitesse des balles', 0.2, 2, 0.05, () => GUN.speed, (v) => { GUN.speed = v; saveGun(); });
    refreshers.push(() => { for (const k in wbtn) wbtn[k].style.background = k === wsel ? '#ffb06066' : '#f5f0e916'; ci2.value = cur2().color; });
  }
  await bootYield();
  heading('PISTOLET À PEINTURE (OUTIL 3)');
  await bootYield();
  {
    const savePaint = () => { try { localStorage.setItem('ingaPaint', JSON.stringify({ color: PAINT.color, random: PAINT.random, life: PAINT.life, smoke: PAINT.smoke, bubbles: PAINT.bubbles, size: PAINT.size })); } catch { /* quota */ } };
    const lab = document.createElement('label');
    lab.style.cssText = 'display:flex;align-items:center;gap:8px;margin:6px 0 2px;cursor:pointer;letter-spacing:.05em';
    const rnd = document.createElement('input');
    rnd.type = 'checkbox'; rnd.style.accentColor = '#ffb060'; rnd.checked = PAINT.random;
    rnd.addEventListener('change', () => { PAINT.random = rnd.checked; savePaint(); });
    lab.append(rnd, document.createTextNode('Couleur au hasard à chaque tir'));
    fp.append(lab);
    const cl = document.createElement('label');
    cl.style.cssText = 'display:flex;align-items:center;gap:10px;margin:8px 0 2px;cursor:pointer;letter-spacing:.05em';
    const ci = document.createElement('input');
    ci.type = 'color'; ci.value = PAINT.color;
    ci.style.cssText = 'width:42px;height:24px;border:1px solid #ffffff44;border-radius:4px;background:none;padding:0;cursor:pointer';
    ci.addEventListener('input', () => { PAINT.color = ci.value; PAINT.random = false; rnd.checked = false; savePaint(); });
    cl.append(ci, document.createTextNode('Couleur de la peinture'));
    fp.append(cl);
    slider('Taille de l\'éclatement', 0.4, 3, 0.05, () => PAINT.size, (v) => { PAINT.size = v; savePaint(); });
    slider('Quantité de fumée des taches', 0, 8, 0.1, () => PAINT.smoke, (v) => { PAINT.smoke = v; savePaint(); });
    slider('Durée du bouillonnement (s)', 0, 30, 0.5, () => PAINT.life, (v) => { PAINT.life = v; savePaint(); });
    slider('Bulles', 0, 3, 0.05, () => PAINT.bubbles, (v) => { PAINT.bubbles = v; savePaint(); });
    const row = document.createElement('div');
    fp.append(row);
    button(row, 'Effacer la peinture', () => paintClear());
  }
  await bootYield();
  heading('TIR DE NUAGE · BOULE D\'AIR (OUTIL 2)');
  await bootYield();
  slider('Taille du tir (m)', 0.3, 4, 0.05, () => SMOKE_VIEW.airSize, (v) => { SMOKE_VIEW.airSize = v; });
  await bootYield();
  slider('Vitesse du tir (m/s)', 2, 45, 0.5, () => SMOKE_VIEW.airSpeed, (v) => { SMOKE_VIEW.airSpeed = v; });
  await bootYield();
  slider('Taille du nuage dans la boule', 0.3, 1.6, 0.05, () => SMOKE_VIEW.airCloud, (v) => { SMOKE_VIEW.airCloud = v; });
  await bootYield();
  slider('Durée de l\'accélération (s)', 0.05, 1.5, 0.05, () => SMOKE_VIEW.airAccel, (v) => { SMOKE_VIEW.airAccel = v; });
  await bootYield();
  slider('Fumée blanche emportée', 0, 4, 0.1, () => SMOKE_VIEW.airSmoke, (v) => { SMOKE_VIEW.airSmoke = v; });
  await bootYield();
  if (roomSmoke()) {
    heading('SIMULATION GPU (DENSITÉ FINE)');
    const check = (label, key, after) => {
      const lab = document.createElement('label');
      lab.style.cssText = 'display:flex;align-items:center;gap:8px;margin:6px 0 2px;cursor:pointer;letter-spacing:.05em';
      const inp = document.createElement('input');
      inp.type = 'checkbox'; inp.style.accentColor = '#ffb060';
      inp.addEventListener('change', () => { SMOKE_VIEW[key] = inp.checked ? 1 : 0; after?.(); save(); });
      lab.append(inp, document.createTextNode(label));
      fp.append(lab);
      refreshers.push(() => { inp.checked = !!SMOKE_VIEW[key]; });
    };
    check('Densité sur le GPU', 'gpu', () => { bacClear(); roomSmoke().clear(); });
    check('Grille resserrée autour du joueur', 'focus');
    slider('Turbulence sous-maille', 0, 3, 0.05, () => SMOKE_VIEW.turb, (v) => { SMOKE_VIEW.turb = v; });
    slider('Effet du joueur sur la fumée', 0, 3, 0.05, () => SMOKE_VIEW.body, (v) => { SMOKE_VIEW.body = v; });
    const resRow = document.createElement('div');
    fp.append(resRow);
    const resBtns = {};
    const paint = () => { for (const r in resBtns) resBtns[r].style.background = +r === SMOKE_VIEW.res ? '#ffb06066' : '#f5f0e916'; };
    for (const r of [96, 128, 160, 192, 256, 320, 384, 512, 640, 704, 768]) {
      resBtns[r] = button(resRow, `Grille ${r}${roomSmoke().mono(r) ? ' · sans couleur' : ''}`, () => { if (!roomSmoke().setRes(r)) return; SMOKE_VIEW.res = r; paint(); save(); });
      // Au-delà, le volume ne tient plus dans une texture de ce GPU.
      if (!roomSmoke().fits(r)) { resBtns[r].disabled = true; resBtns[r].style.opacity = '.35'; }
      resBtns[r].title = `≈ ${roomSmoke().vram(r).toFixed(1)} Go de mémoire vidéo`;
    }
    paint();
    heading('QUALITÉ MAXIMALE');
    check('Rendu en pleine résolution', 'full');
    check('Volume de lumière fin', 'lightFull', () => roomSmoke().setLightFull(!!SMOKE_VIEW.lightFull));
    check('Vitesse 64³ (solveur ≈ 8× plus lent)', 'vel64', () => roomSmoke().setVelN(SMOKE_VIEW.vel64 ? 64 : 32));
    slider('Pas de simulation par seconde', 10, 60, 1, () => SMOKE_VIEW.simHz, (v) => { SMOKE_VIEW.simHz = v; });
    slider('Finesse du lancer de rayons', 1, 3, 0.25, () => SMOKE_VIEW.march, (v) => { SMOKE_VIEW.march = v; });
    const stat = document.createElement('div');
    stat.style.cssText = 'opacity:.7;margin-top:8px';
    fp.append(stat);
    setInterval(() => {
      if (!smokeSrcUI.open) return;
      const st = roomSmoke().stats;
      stat.textContent = SMOKE_VIEW.gpu ? `${st.hz.toFixed(0)} pas/s · cellule près de vous ${(st.cell * 100).toFixed(1)} cm · Worker ${st.workerMs.toFixed(1)} ms · ≈ ${roomSmoke().vram(SMOKE_VIEW.res).toFixed(1)} Go` : 'Solveur CPU d\'origine';
    }, 400);
  }

  function refresh() {
    const nSel = smokeSources.filter(isSel).length;
    selTitle.textContent = nSel > 1 ? `${nSel} SOURCES SÉLECTIONNÉES` : smokeSources[sel] ? `SOURCE ${sel + 1} / ${smokeSources.length}` : 'PROCHAINE SOURCE (MODÈLE)';
    list.textContent = '';
    smokeSources.forEach((o, i) => {
      const b = button(list, String(i + 1), (e) => {
        if (e.shiftKey) {
          // Maj+clic : ajoute ou retire cette source de la sélection.
          if (smokeSources[sel]) multi.add(smokeSources[sel]);
          if (multi.has(o)) {
            multi.delete(o);
            if (sel === i) sel = smokeSources.findIndex((x) => multi.has(x));
          } else { multi.add(o); sel = i; }
        } else { multi.clear(); sel = sel === i ? -1 : i; }
        refresh();
      });
      b.style.background = isSel(o, i) ? (i === sel ? '#ffb06066' : '#ffb06038') : '#f5f0e916';
      b.style.opacity = o.on ? '1' : '.5';
    });
    smokeSrcUI.refresh = refresh;
    smokeSrcUI.resetSel = () => { sel = -1; multi.clear(); vacSel = -1; vacMulti.clear(); if (smokeSrcUI.open) refresh(); else { rebuildMarkers(); rebuildVacs(); } };
    onBox.checked = cur().on;
    colBox.value = cur().color || '#ffffff';
    smokeSrcUI.refreshVacs?.();
    for (const r of refreshers) r();
    rebuildMarkers();
  }
  function removeAt(i) {
    multi.delete(smokeSources[i]);
    smokeSources.splice(i, 1);
    sel = Math.min(sel, smokeSources.length - 1);
    refresh();
    save();
  }
  function add(x, y, z) {
    if (smokeSources.length >= MAX_SOURCES) return null;
    const o = mkSource(x, y, z, cur());
    smokeSources.push(o);
    multi.clear();
    sel = smokeSources.length - 1;
    refresh();
    save();
    return o;
  }
  await bootYield();
  const _dir = new THREE.Vector3(), _pt = new THREE.Vector3(), _to = new THREE.Vector3();
  // Point de pose : à « distance » dans l'axe du regard, arrêté par les
  // parois du hall (viser le sol pose la source au sol).
  function aimPoint() {
    camera.getWorldDirection(_dir);
    const p = camera.position;
    let t = SMOKE_VIEW.dist;
    if (p.x > LO.x && p.x < HI.x && p.y > LO.y && p.y < HI.y && p.z > LO.z && p.z < HI.z) {
      for (const a of ['x', 'y', 'z']) {
        if (_dir[a] > 1e-5) t = Math.min(t, (HI[a] - p[a]) / _dir[a]);
        else if (_dir[a] < -1e-5) t = Math.min(t, (LO[a] - p[a]) / _dir[a]);
      }
    }
    return _pt.copy(p).addScaledVector(_dir, t).clamp(LO, HI);
  }
  await bootYield();
  const locked = () => document.pointerLockElement === renderer.domElement;
  function setOpen(open) {
    if (open === smokeSrcUI.open) return;
    smokeSrcUI.open = open;
    fp.style.display = open ? 'block' : 'none';
    markers.visible = open;
    gizmo.visible = false;
    smokeSrcUI.refreshVacs?.();
    if (open) { refresh(); devMenuSuppress = performance.now(); document.exitPointerLock?.(); }
  }
  await bootYield();
  smokeSrcUI.close = () => setOpen(false);
  await bootYield();
  smokeSrcUI.add = add;
  await bootYield();
  smokeSrcUI.update = () => {
    if (!smokeSrcUI.open) return;
    gizmo.visible = locked();
    if (gizmo.visible) {
      gizmo.position.copy(aimPoint());
      gizmo.scale.setScalar(Math.max(0.45, cur().radius));
    }
  };
  await bootYield();
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyV' || e.repeat || e.target instanceof HTMLInputElement) return;
    if (!smokeSrcUI.open && (!started || !canCreate() || fogBrush.open || builder.ui.open)) return;
    setOpen(!smokeSrcUI.open);
  });
  await bootYield();
  window.addEventListener('mousedown', (e) => {
    // Souris libre = réglages ; le clic qui la recapture ne pose rien.
    if (!smokeSrcUI.open || !locked()) return;
    if (e.button === 0) { if (placeVac) addVac(aimPoint().x, _pt.y, _pt.z); else add(aimPoint().x, _pt.y, _pt.z); }
    else if (e.button === 2) {
      // Retire ce qui est visé : source ou aspirateur, le plus dans l'axe.
      camera.getWorldDirection(_dir);
      let best = -1, bestVac = false, bestCos = Math.cos(8 * Math.PI / 180);
      const scan = (list, vac) => list.forEach((o, i) => {
        const c = _to.set(o.x, o.y, o.z).sub(camera.position).normalize().dot(_dir);
        if (c > bestCos) { bestCos = c; best = i; bestVac = vac; }
      });
      scan(smokeSources, false); scan(smokeVacs, true);
      if (best >= 0 && bestVac) { vacMulti.delete(smokeVacs[best]); smokeVacs.splice(best, 1); vacSel = Math.min(vacSel, smokeVacs.length - 1); refresh(); save(); }
      else if (best >= 0) removeAt(best);
    }
  });
  await bootYield();
  window.addEventListener('wheel', (e) => {
    if (!smokeSrcUI.open || !locked()) return;
    SMOKE_VIEW.dist = flClamp(SMOKE_VIEW.dist * (e.deltaY > 0 ? 0.9 : 1.1), 0.5, 25);
    for (const r of refreshers) r();
    save();
  });
}
// Panneau du bac : dimension (3D / 2D), algorithme, réglages, coût mesuré.
await bootYield();
{
  const saved = (() => { try { return JSON.parse(localStorage.getItem('ingaBac')) || {}; } catch { return {}; } })();
  await bootYield();
  if (BAC_ALGOS[saved.algo]) bacAlgoId = saved.algo;
  await bootYield();
  if (['stam', 'mac', 'reflect'].includes(saved.scheme)) smoke2d.params.scheme = saved.scheme;
  await bootYield();
  if ([256, 512, 1024].includes(saved.width)) smoke2d.params.width = saved.width;
  await bootYield();
  bac2d.on = saved.dim === '2d';
  await bootYield();
  const save = () => {
    try { localStorage.setItem('ingaBac', JSON.stringify({ algo: bacAlgoId, dim: bac2d.on ? '2d' : '3d', scheme: smoke2d.params.scheme, width: smoke2d.params.width })); } catch { /* quota */ }
  };
  await bootYield();
  const fp = document.createElement('div');
  await bootYield();
  fp.style.cssText = 'position:fixed;top:118px;left:18px;width:285px;max-height:calc(100vh - 200px);overflow:auto;background:#101512cc;color:#e4e8de;font:11px "DM Sans",sans-serif;padding:14px 16px;border:1px solid #ffffff2a;border-radius:10px;z-index:9;display:none;backdrop-filter:blur(12px)';
  await bootYield();
  document.body.appendChild(fp);
  await bootYield();
  smokeUI.panel = fp;
  await bootYield();
  const el = (parent, css, txt) => { const d = document.createElement('div'); d.style.cssText = css; if (txt) d.textContent = txt; parent.append(d); return d; };
  await bootYield();
  const heading = (parent, txt) => el(parent, 'letter-spacing:.16em;font-size:10px;opacity:.7;margin:13px 0 5px', txt);
  await bootYield();
  const button = (parent, label, on) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'margin:0 6px 6px 0;background:#f5f0e916;border:1px solid #ffffff44;color:#e4e8de;padding:6px 9px;border-radius:5px;cursor:pointer;font:11px "DM Sans",sans-serif';
    b.addEventListener('click', on);
    parent.append(b);
    return b;
  };
  await bootYield();
  const refreshers = [];
  await bootYield();
  const slider = (parent, label, min, max, step, get, set) => {
    const w = el(parent, 'margin:7px 0 2px');
    const lab = el(w, 'display:flex;justify-content:space-between;letter-spacing:.05em');
    const nameEl = document.createElement('span'); nameEl.textContent = label;
    const valEl = document.createElement('span'); valEl.style.opacity = '.7';
    lab.append(nameEl, valEl);
    const inp = document.createElement('input');
    inp.type = 'range'; inp.min = min; inp.max = max; inp.step = step;
    inp.style.cssText = 'width:100%;accent-color:#6fb8c5';
    const fmt = (v) => (step >= 1 ? String(Math.round(v)) : (+v).toFixed(2));
    inp.addEventListener('input', () => { valEl.textContent = fmt(+inp.value); set(+inp.value); });
    w.append(inp);
    refreshers.push(() => { inp.value = get(); valEl.textContent = fmt(get()); });
  };
  await bootYield();
  el(fp, 'letter-spacing:.16em;font-size:10px;margin-bottom:6px', 'BAC À FUMÉE');
  await bootYield();
  const dimRow = el(fp, '');
  await bootYield();
  const dimBtns = { '3d': button(dimRow, '3D · volume', () => setDim(false)), '2d': button(dimRow, '2D · coupe', () => setDim(true)) };
  await bootYield();
  const cost = el(fp, 'opacity:.75;margin:2px 0 0');
  await bootYield();
  refreshers.push(globalCheck(fp, '#6fb8c5'));
  // Mode global : toute retouche dans ce panneau met à jour la référence commune.
  await bootYield();
  for (const ev of ['input', 'click']) fp.addEventListener(ev, () => { if (globalParams) setTimeout(shareFromBac, 0); });
  await bootYield();
  {
    const lab = document.createElement('label');
    lab.style.cssText = 'display:flex;align-items:center;gap:8px;margin:8px 0 0;cursor:pointer;letter-spacing:.04em';
    const inp = document.createElement('input');
    inp.type = 'checkbox'; inp.style.accentColor = '#6fb8c5'; inp.checked = BAC.open;
    inp.addEventListener('change', () => {
      BAC.open = inp.checked;
      try { localStorage.setItem('ingaBacOpen', BAC.open ? '1' : '0'); } catch { /* quota */ }
      // Parois différentes : masques du solveur, Worker et shaders à refaire.
      if (flDomain === 'bac') { flConfigure('bac', true); bacSetAlgo(bacAlgoId); }
      smoke3d.setUniform('uBacOpen', BAC.open ? 1 : 0);
      smoke3d.reconfigure();
      smoke2d.setOpen(BAC.open);
    });
    lab.append(inp, document.createTextNode('Bac ouvert (deux parois retirées)'));
    fp.append(lab);
  }

  // ---- 3D
  await bootYield();
  const p3 = el(fp, '');
  await bootYield();
  heading(p3, 'ALGORITHME');
  await bootYield();
  const algoRow = el(p3, '');
  await bootYield();
  const algoBtns = {};
  await bootYield();
  for (const id in BAC_ALGOS) algoBtns[id] = button(algoRow, BAC_ALGOS[id].name, () => { bacSetAlgo(id); refresh(); save(); });
  await bootYield();
  const info = el(p3, 'opacity:.72;line-height:1.45;margin:2px 0 4px');
  await bootYield();
  if (!fogPass) el(p3, 'color:#ffb060;margin:4px 0', 'Le rendu volumique demande la qualité ÉLEVÉE (menu Échap). « Fumée en particules » et le bac 2D fonctionnent à toutes les qualités.');
  await bootYield();
  const bacSim = (key) => (v) => { FL_DOMAINS.bac.sim[key] = v; if (flDomain === 'bac') FL[key] = v; smoke3d.params[key] = v; smoke3d.setSim(); };
  await bootYield();
  slider(p3, 'Poids', -4, 12, 0.1, () => FL_DOMAINS.bac.sim.weight, bacSim('weight'));
  await bootYield();
  slider(p3, 'Tourbillons (confinement)', 0, 8, 0.1, () => FL_DOMAINS.bac.sim.swirl, bacSim('swirl'));
  await bootYield();
  slider(p3, 'Dissipation', 0, 0.6, 0.01, () => FL_DOMAINS.bac.sim.dissip, bacSim('dissip'));
  await bootYield();
  slider(p3, 'Viscosité', 0, 0.3, 0.005, () => FL_DOMAINS.bac.sim.visc, bacSim('visc'));
  await bootYield();
  slider(p3, 'Opacité', 0.2, 8, 0.1, () => BAC_VIEW.gain, (v) => { BAC_VIEW.gain = v; });
  await bootYield();
  slider(p3, 'Force du détail (bruit advecté)', 0, 2.5, 0.05, () => BAC_VIEW.detail, (v) => { BAC_VIEW.detail = v; });
  await bootYield();
  slider(p3, 'Particules par bouffée', 5000, 120000, 5000, () => BAC_VIEW.particles, (v) => { BAC_VIEW.particles = v; });

  // ---- Options de la filière GPU (toutes débrayables pour mesurer)
  await bootYield();
  const pg = el(p3, '');
  await bootYield();
  heading(pg, 'ASTUCES GPU');
  await bootYield();
  const check = (parent, label, get, set) => {
    const lab = document.createElement('label');
    lab.style.cssText = 'display:flex;align-items:center;gap:8px;margin:5px 0;cursor:pointer;letter-spacing:.04em';
    const inp = document.createElement('input');
    inp.type = 'checkbox'; inp.style.accentColor = '#6fb8c5';
    inp.addEventListener('change', () => set(inp.checked));
    lab.append(inp, document.createTextNode(label));
    parent.append(lab);
    refreshers.push(() => { inp.checked = !!get(); });
  };
  await bootYield();
  const G = smoke3d.params;
  await bootYield();
  check(pg, 'Boîte qui suit la fumée', () => G.follow, (v) => { G.follow = v; smoke3d.clear(); });
  await bootYield();
  check(pg, 'Grille resserrée vers la caméra (densité fine)', () => G.focus, (v) => { G.focus = v; });
  await bootYield();
  check(pg, 'Interpolation entre les pas', () => G.interp, (v) => { G.interp = v; });
  await bootYield();
  check(pg, 'Rendu demi-résolution accumulé', () => G.halfRes, (v) => { G.halfRes = v; });
  await bootYield();
  check(pg, 'Auto-ombrage (volume de lumière)', () => G.shadows, (v) => { G.shadows = v; });
  await bootYield();
  check(pg, 'Volume de lumière fin', () => G.lightFull, (v) => { smoke3d.setLightFull(v); });
  await bootYield();
  check(pg, 'Vitesse 64³ (Worker ≈ 8× plus lent)', () => G.velN === 64, (v) => { smoke3d.setVelN(v ? 64 : 32); });
  await bootYield();
  slider(pg, 'Finesse du lancer de rayons', 1, 3, 0.25, () => G.march, (v) => { G.march = v; });
  await bootYield();
  slider(pg, 'Turbulence sous-maille', 0, 3, 0.05, () => G.turb, (v) => { G.turb = v; });
  await bootYield();
  slider(pg, 'Pas de simulation par seconde', 8, 60, 1, () => G.simHz, (v) => { G.simHz = v; });
  await bootYield();
  slider(pg, 'Itérations de pression (solveur complet)', 6, 60, 1, () => G.jacobi, (v) => { G.jacobi = v; });
  await bootYield();
  heading(pg, 'GRILLE DE DENSITÉ');
  await bootYield();
  const gresRow = el(pg, '');
  await bootYield();
  const gresBtns = {};
  await bootYield();
  for (const r of [96, 128, 160, 192, 256, 320, 384, 512, 640, 704, 768]) {
    gresBtns[r] = button(gresRow, String(r), () => { smoke3d.setRes(r); refresh(); });
    if (!smoke3d.fits(r)) { gresBtns[r].disabled = true; gresBtns[r].style.opacity = '.35'; }
    gresBtns[r].title = `≈ ${smoke3d.vram(r).toFixed(1)} Go de mémoire vidéo`;
  }
  await bootYield();
  heading(pg, 'GRILLE DE VITESSE (SOLVEUR COMPLET)');
  await bootYield();
  const gvRow = el(pg, '');
  await bootYield();
  const gvBtns = {};
  await bootYield();
  for (const r of [48, 64, 96, 128]) gvBtns[r] = button(gvRow, String(r), () => { smoke3d.setVelRes(r); refresh(); });
  await bootYield();
  heading(pg, 'PARTICULES');
  await bootYield();
  const gptRow = el(pg, '');
  await bootYield();
  const gptBtns = {};
  await bootYield();
  for (const [sz, label] of [[512, '262 000'], [1024, '1 million'], [1448, '2 millions'], [2048, '4 millions']]) gptBtns[sz] = button(gptRow, label, () => { smoke3d.setParticles(sz); refresh(); });

  // ---- 2D
  await bootYield();
  const p2 = el(fp, '');
  await bootYield();
  heading(p2, 'SCHÉMA D\'ADVECTION');
  await bootYield();
  const schRow = el(p2, '');
  await bootYield();
  const SCHEMES = { stam: 'Stam', mac: 'MacCormack', reflect: 'Advection-réflexion' };
  await bootYield();
  const schBtns = {};
  await bootYield();
  for (const id in SCHEMES) schBtns[id] = button(schRow, SCHEMES[id], () => { smoke2d.params.scheme = id; refresh(); save(); });
  await bootYield();
  heading(p2, 'RÉSOLUTION (LARGEUR)');
  await bootYield();
  const resRow = el(p2, '');
  await bootYield();
  const resBtns = {};
  await bootYield();
  for (const w of [256, 512, 1024]) resBtns[w] = button(resRow, String(w), () => { smoke2d.setWidth(w); refresh(); save(); });
  await bootYield();
  el(p2, 'opacity:.72;line-height:1.45;margin:2px 0 4px', 'Solveur entièrement sur GPU (Jacobi pour la pression). En 2D la grille peut être très fine pour un coût minime : c\'est la référence « haute résolution ».');
  await bootYield();
  slider(p2, 'Poids', -4, 12, 0.1, () => smoke2d.params.weight, (v) => { smoke2d.params.weight = v; });
  await bootYield();
  slider(p2, 'Tourbillons (confinement)', 0, 40, 0.5, () => smoke2d.params.swirl, (v) => { smoke2d.params.swirl = v; });
  await bootYield();
  slider(p2, 'Dissipation', 0, 0.6, 0.01, () => smoke2d.params.dissip, (v) => { smoke2d.params.dissip = v; });
  await bootYield();
  slider(p2, 'Itérations de pression', 5, 80, 1, () => smoke2d.params.iterations, (v) => { smoke2d.params.iterations = v; });
  await bootYield();
  slider(p2, 'Opacité', 0.3, 8, 0.1, () => smoke2d.params.opacity, (v) => smoke2d.setOpacity(v));

  await bootYield();
  const hl = (b, on) => { b.style.background = on ? '#6fb8c540' : '#f5f0e916'; };
  function refresh() {
    smokeUI.refresh = refresh;
    hl(dimBtns['3d'], !bac2d.on); hl(dimBtns['2d'], bac2d.on);
    p3.style.display = bac2d.on ? 'none' : 'block';
    p2.style.display = bac2d.on ? 'block' : 'none';
    for (const id in algoBtns) hl(algoBtns[id], id === bacAlgoId);
    for (const id in schBtns) hl(schBtns[id], id === smoke2d.params.scheme);
    for (const w in resBtns) hl(resBtns[w], +w === smoke2d.params.width);
    info.textContent = BAC_ALGOS[bacAlgoId].info;
    pg.style.display = BAC_ALGOS[bacAlgoId].gpu ? 'block' : 'none';
    for (const r in gresBtns) hl(gresBtns[r], +r === G.res);
    for (const r in gvBtns) hl(gvBtns[r], +r === G.vres);
    for (const sz in gptBtns) hl(gptBtns[sz], +sz === G.particles);
    for (const r of refreshers) r();
  }
  function setDim(is2d) {
    bac2d.on = is2d;
    smoke2d.clear();
    smoke3d.clear();
    bacClear();
    smokeUI.applyDim();
    refresh();
    save();
  }
  // Caméra et visibilité selon la dimension (appelé aussi par setLevel).
  await bootYield();
  smokeUI.applyDim = () => {
    smoke2d.mesh.visible = bac2d.on;
    if (pt.points) pt.points.visible = !bac2d.on && flAlgo.particles;
    if (bac2d.on) {
      // Décalé vers la gauche : le panneau ne recouvre pas la coupe.
      camera.position.set(smoke2d.center.x - 5, smoke2d.center.y, smoke2d.center.z + 31);
      bacControls.target.copy(smoke2d.center).x -= 5;
    } else {
      camera.position.set(BAC.cx + 20, 16, BAC.cz + 34);
      bacControls.target.set(BAC.cx, 1.5, BAC.cz);
    }
    bacControls.update();
    refresh();
  };
  await bootYield();
  setInterval(() => {
    if (fp.style.display === 'none') return;
    cost.textContent = bac2d.on
      ? `Simulation sur GPU · ${smoke2d.params.width}×${Math.round(smoke2d.params.width * 22 / 40)}`
      : flAlgo.gpu
        ? `GPU · ${smoke3d.stats.hz.toFixed(0)} pas/s · cellule ${(smoke3d.stats.cell * 100).toFixed(0)} cm` + (flAlgo.gpu === 'full' ? ' · CPU 0 ms' : ` · Worker ${smoke3d.stats.workerMs.toFixed(1)} ms`)
        : `Simulation CPU : ${bacDirty ? bacMs.toFixed(1) : '—'} ms / pas`;
  }, 400);
}
// Caméra orbitale du bac : rotation au glisser, molette pour zoomer,
// clic droit pour décaler la cible. Active uniquement dans ce niveau
// (le pointer lock y est déjà désactivé partout).
await bootYield();
const bacControls = new OrbitControls(camera, renderer.domElement);
bacControls.enabled = false;
bacControls.enableDamping = true;
bacControls.dampingFactor = 0.08;
bacControls.minDistance = 6;
bacControls.maxDistance = 90;
bacControls.maxPolarAngle = Math.PI / 2 - 0.03; // jamais sous le sol
bacControls.target.set(BAC.cx, 1.5, BAC.cz);

await bootYield();
// ---- Domaine BÉTON : pièce d'essai du sol et des murs ----------------------
// Loin de la galerie (x = 200), avec exactement ses matériaux : régler ici,
// c'est régler la galerie. Pas de joueur : on tourne autour à la souris.
await bootYield();
const BETON_AT = new THREE.Vector3(200, 0, 0);
await bootYield();
const betonRoot = new THREE.Group();
betonRoot.visible = false;
await bootYield();
scene.add(betonRoot);
await bootYield();
{
  const add = (w, h, d, x, y, z, mat) => {
    const m = new THREE.Mesh(worldUVs(new THREE.BoxGeometry(w, h, d), w, h, d), mat);
    m.position.set(BETON_AT.x + x, y, BETON_AT.z + z);
    m.castShadow = m.receiveShadow = true;
    betonRoot.add(m);
    return m;
  };
  // Sol : une seule coulée, sans joint, comme au hall.
  await bootYield();
  add(14.4, 0.08, 14.4, 0, -0.04, 0, hallFloorMat).castShadow = false;
  // Deux grands murs en équerre, un voile isolé, un morceau de plafond.
  await bootYield();
  add(12.6, 5.4, 0.4, 0.3, 2.7, -6.2, hallConcrete);
  await bootYield();
  add(0.4, 5.4, 12, -6.2, 2.7, 0, hallConcrete);
  await bootYield();
  add(3.6, 3.6, 0.3, 2.4, 1.8, 1.2, hallConcrete);
  await bootYield();
  add(6.6, 0.35, 4.2, -2.9, 5.58, -4.1, ceilingConcrete);
  // De quoi grimper en marchant (T) : un banc bas, un bloc à sauter, un
  // escalier de quatre marches vers un palier.
  await bootYield();
  add(2.4, 0.45, 0.8, -2.2, 0.225, 2.6, hallConcrete);
  await bootYield();
  add(1.2, 0.9, 1.2, 4.2, 0.45, -2.2, hallConcrete);
  await bootYield();
  for (let i = 0; i < 4; i++) add(1.4, 0.3 * (i + 1), 0.45, -4.6, 0.15 * (i + 1), 3.8 - i * 0.45, hallConcrete);
  await bootYield();
  add(1.4, 1.2, 1.8, -4.6, 0.6, 1.1, hallConcrete);
}
// Fissures et mousse de façade : dans la pièce du domaine seulement.
betonDomain.value.set(BETON_AT.x, BETON_AT.z, 7.2, 5.4);
await bootYield();
// ---- Domaine BÉTON : fissures du sol, mousse en relief et petites herbes ----
// Les fissures sont dessinées dans le shader du sol (beton.js), dans la pièce
// du domaine seulement ; en MOYEN et COMPLET, on y pose en plus des coussinets
// de mousse bombés et, en COMPLET, de petites rosettes de feuilles dentelées
// (fraisier, potentille, comme sur la photo de référence). Même calcul de
// fissures qu'au GPU (crackAt).
function buildCrackMoss() {
  const bq = betonQuality();
  if (QUALITY === 'low' || bq === 'leger' || BETON.floor.crack <= 0.01) return;
  const full = bq === 'complet';
  const P = BETON.floor, step = 0.035, H = 7.0;
  const cushions = [], weeds = [];
  betonRoot.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(), o = new THREE.Vector3(), down = new THREE.Vector3(0, -1, 0);
  for (let z = BETON_AT.z - H; z < BETON_AT.z + H; z += step) {
    for (let x = BETON_AT.x - H; x < BETON_AT.x + H; x += step) {
      const c = crackAt(x, z, P);
      if (c.zone <= 0 || c.dist > c.width * 0.5 + 0.004) continue;
      // Rien de posé dessus (murs, banc, marches) : le premier obstacle en
      // descendant doit être le sol.
      ray.set(o.set(x, 6, z), down);
      const hit = ray.intersectObjects(betonRoot.children, false)[0];
      if (!hit || hit.point.y > 0.01) continue;
      if (Math.random() < 0.55 * P.crackMoss) cushions.push([x + (Math.random() - 0.5) * 0.02, z + (Math.random() - 0.5) * 0.02, c.width]);
      if (full && Math.random() < 0.006 * P.crackMoss) weeds.push([x, z]);
    }
  }
  const d = new THREE.Object3D(), col = new THREE.Color();
  if (cushions.length) {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const im = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 1 }), cushions.length);
    cushions.forEach(([x, z, w], i) => {
      const r = Math.max(0.008, w * (0.5 + Math.random() * 0.7));
      d.position.set(x, -0.004, z); d.rotation.set(0, Math.random() * 6.28, 0);
      d.scale.set(r * (1 + Math.random() * 0.6), r * (0.35 + Math.random() * 0.4), r);
      d.updateMatrix(); im.setMatrixAt(i, d.matrix);
      im.setColorAt(i, col.setHSL(0.21 + Math.random() * 0.05, 0.45 + Math.random() * 0.2, 0.18 + Math.random() * 0.14));
    });
    im.receiveShadow = true;
    betonRoot.add(im);
  }
  if (weeds.length) {
    // Feuille dentelée (texture dessinée), trois folioles par feuille.
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x2 = c.getContext('2d');
    x2.fillStyle = '#4f8a2c';
    x2.beginPath();
    for (let i = 0; i <= 40; i++) {
      const a = (i / 40) * Math.PI * 2, tooth = i % 2 ? 0.86 : 1;
      const rx = 34 * tooth, ry = 58 * tooth;
      x2.lineTo(64 + Math.sin(a) * rx, 66 - Math.cos(a) * ry);
    }
    x2.fill();
    x2.strokeStyle = '#8fbf5a'; x2.lineWidth = 3; x2.beginPath(); x2.moveTo(64, 124); x2.lineTo(64, 14); x2.stroke();
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const leafG = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const mats = [];
    for (const [x, z] of weeds) {
      const n = 5 + ((Math.random() * 6) | 0), sz = 0.035 + Math.random() * 0.05, yaw0 = Math.random() * 6.28;
      for (let k = 0; k < n; k++) {
        d.position.set(x, 0.002, z);
        d.rotation.set(-1.25 + Math.random() * 0.5, yaw0 + (k / n) * Math.PI * 2 + Math.random() * 0.4, 0, 'YXZ');
        d.scale.setScalar(sz * (0.7 + Math.random() * 0.5));
        d.updateMatrix(); mats.push(d.matrix.clone());
      }
    }
    const im = new THREE.InstancedMesh(leafG, new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.7 }), mats.length);
    mats.forEach((m, i) => { im.setMatrixAt(i, m); im.setColorAt(i, col.setHSL(0.25 + Math.random() * 0.04, 0.35, 0.7 + Math.random() * 0.3)); });
    im.receiveShadow = true;
    betonRoot.add(im);
  }
}
buildCrackMoss();
await bootYield();
const betonControls = new OrbitControls(camera, renderer.domElement);
betonControls.enabled = false;
betonControls.enableDamping = true;
betonControls.dampingFactor = 0.08;
betonControls.minDistance = 1.2;
betonControls.maxDistance = 30;
betonControls.maxPolarAngle = Math.PI / 2 - 0.02;
betonControls.target.set(BETON_AT.x - 1, 1.6, BETON_AT.z - 2);
function applyBetonAll() {
  applyFloor(hallFloorMat, BETON.floor, renderer);
  if (QUALITY === 'low') hallFloorMat.clearcoat = 0; // économie sur les petites machines
  if (ssrPass) ssrPass.opacity = betonQuality() === 'leger' ? 0 : BETON.floor.reflect; // reflets du sol
  applyWall([hallConcrete, ceilingConcrete], BETON.wall, renderer);
}
applyBetonAll();
await bootYield();
const betonPanel = createBetonPanel({
  getState: () => BETON, onChange: applyBetonAll, onGallery: () => goStation('hall'),
  extra: () => ({ pieces: craft.list() }), onClose: () => toggleBetonPanel(false),
});
// Construction avec l'avatar (X) : voir craft.js.
await bootYield();
const _cA = new THREE.Vector3(), _cD = new THREE.Vector3(), _cN = new THREE.Vector3();
await bootYield();
const _cPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), _cRay = new THREE.Ray();
await bootYield();
const craft = createCraft({
  root: betonRoot,
  makeMesh: (pc) => {
    const g = worldUVs(new THREE.BoxGeometry(pc.w, pc.h, pc.d), pc.w, pc.h, pc.d).translate(0, pc.h / 2, 0);
    return new THREE.Mesh(g, pc.mat === 'floor' ? hallFloorMat : hallConcrete);
  },
  // Ce que l'avatar vise : la géométrie du domaine, sinon le sol.
  aim: (far) => {
    _cA.copy(camera.position);
    camera.getWorldDirection(_cD);
    const h = walkRay(_cA, _cD, far);
    if (h) {
      _cN.copy(h.face ? h.face.normal : _cD).transformDirection(h.object.matrixWorld);
      return { point: h.point, normal: _cN, object: h.object };
    }
    _cRay.set(_cA, _cD);
    const pt = _cRay.intersectPlane(_cPlane, new THREE.Vector3());
    return pt && pt.distanceTo(_cA) < far ? { point: pt, normal: null, object: null } : null;
  },
  isInside: (x, z, w, d) => Math.abs(x - BETON_AT.x) + w / 2 <= 7.2 && Math.abs(z - BETON_AT.z) + d / 2 <= 7.2,
  playerFeet: () => ({ x: camera.position.x, y: camera.position.y - 1.58, z: camera.position.z }),
  onChange: () => { if (walkMode) collectWalkMeshes(); },
  onAct: (k) => avatarAct(k === 'place' ? 'craftPlace' : 'craftRemove'),
});
craft.restore(projectPieces());
// P : le panneau des réglages du béton, seulement sur demande. Ouvert en
// marchant, il libère la souris ; fermé, on reprend la marche.
function toggleBetonPanel(on = !betonPanel.visible) {
  if (level !== 'beton') return;
  betonPanel.show(on);
  if (on) { craft.setActive(false); devMenuSuppress = performance.now(); document.exitPointerLock?.(); }
  else if (walkMode) { try { renderer.domElement.requestPointerLock?.()?.catch?.(() => {}); } catch { /* un clic suffira */ } }
}
function toggleCraft(on = !craft.active) {
  if (level !== 'beton') return;
  if (on && !walkMode) setWalk(true);
  if (on && betonPanel.visible) toggleBetonPanel(false);
  craft.setActive(on);
  flashNote(on ? 'CONSTRUIRE · 1–9 pièce, clic poser, clic droit retirer, R tourner · X terminer' : 'Construction terminée');
}
window.addEventListener('keydown', (e) => {
  if (level !== 'beton' || !started || e.repeat || editor.isOpen || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (e.code === 'KeyP') { toggleBetonPanel(); return; }
  if (!craft.active) return;
  const d = /^(Digit|Numpad)([1-9])$/.exec(e.code);
  if (d) craft.select(+d[2] - 1);
  if (e.code === 'KeyR') craft.rotate();
});
renderer.domElement.addEventListener('mousedown', (e) => {
  if (level !== 'beton' || !craft.active || document.pointerLockElement !== renderer.domElement) return;
  if (e.button === 0) craft.place();
  else if (e.button === 2) craft.remove();
});
window.addEventListener('wheel', (e) => { if (level === 'beton' && craft.active && document.pointerLockElement === renderer.domElement) craft.next(e.deltaY > 0 ? 1 : -1); });
// Niveaux sans joueur : la souris reste libre (orbite, panneaux).
await bootYield();
const freeMouse = () => (level === 'smoke' || level === 'beton') && !walkMode;
// One shared atmosphere: a pale dawn haze. Inside the hall it barely
// registers over 20 m; outside it layers the floating islands into depth.
await bootYield();
const HALL_SKY_HEMI = 0.38;
await bootYield();
const BETON_BG = new THREE.Color('#8f918d');
// Pale blue haze matched to the sky horizon (floating-islands sky).
await bootYield();
const HAZE_COLOR = new THREE.Color('#d3dde5');
scene.background = HAZE_COLOR;
scene.fog = new THREE.FogExp2(HAZE_COLOR, 0.0026);
skyHemi.color.set('#c9d6e6');
skyHemi.groundColor.set('#6b6455');
const HEMI_GROUND_SKY = new THREE.Color('#6b6455'), _hemiC = new THREE.Color();
skyHemi.intensity = HALL_SKY_HEMI;
await bootYield();
const HAZE_FOG = scene.fog;
await bootYield();
const BAC_BG = new THREE.Color('#020202');

// Dawn sky dome (follows the camera): cool blue-grey overhead, pale at the
// horizon, a warm glow around the low sun — a thin high veil, neither clear
// nor overcast.
await bootYield();
const sky = (() => {
  const geo = new THREE.SphereGeometry(400, 48, 24);
  const pos = geo.attributes.position;
  geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.count * 3), 3));
  const glow = new THREE.Color('#f3d2a6');
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  // Repainted when the atmosphere changes (editor : Environnement).
  geo.userData.paint = (zenith, horizon) => {
    const col = geo.attributes.color;
    for (let i = 0; i < pos.count; i++) {
      v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
      const up = Math.max(0, v.y);
      c.copy(horizon).lerp(zenith, Math.pow(up, 0.55));
      const toSun = Math.max(0, v.dot(SUN_DIR));
      c.lerp(glow, Math.pow(toSun, 6) * 0.75 + Math.pow(toSun, 60) * 0.25);
      if (v.y < 0) c.copy(horizon);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  };
  geo.userData.paint(new THREE.Color('#5b8fc6'), HAZE_COLOR);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  m.renderOrder = -10;
  m.frustumCulled = false;
  scene.add(m);
  // The sun itself: a soft bright disc veiled by the haze.
  const sunDisc = new THREE.Mesh(
    new THREE.CircleGeometry(9, 32),
    new THREE.MeshBasicMaterial({ color: '#fff1dc', transparent: true, opacity: 0.85, fog: false, depthWrite: false })
  );
  sunDisc.position.copy(SUN_DIR).multiplyScalar(380);
  sunDisc.lookAt(0, 0, 0);
  sunDisc.renderOrder = -9;
  m.add(sunDisc);
  return m;
})();

await bootYield();
// ---- Atmosphère de la galerie (réglable dans l'éditeur) ----
await bootYield();
const ATMOS_DEFAULTS = { fogDensity: 0.0026, haze: '#d3dde5', zenith: '#5b8fc6' };
await bootYield();
const atmos = { ...ATMOS_DEFAULTS };
await bootYield();
const ATMOS_SCHEMA = [{ title: 'Atmosphère', fields: [
  { k: 'fogDensity', label: 'Brume (densité)', min: 0, max: 0.012, step: 0.0001 },
  { k: 'haze', label: 'Couleur de l\'horizon', type: 'color' },
  { k: 'zenith', label: 'Couleur du ciel', type: 'color' },
] }];
function applyAtmos() {
  HAZE_COLOR.set(atmos.haze);
  HAZE_FOG.color.set(atmos.haze);
  HAZE_FOG.density = atmos.fogDensity;
  // Le plein jour du ciel reprend ces couleurs (temps du monde).
  dayCols.zenith.set(atmos.zenith);
  dayCols.horizon.set(atmos.haze);
}

await bootYield();
// ---- Temps du monde : jour, nuit, ciel, néons --------------------------------
// Dans la galerie, l'heure avance (worldTime.js) : le soleil se lève, passe
// au-dessus de la baie, se couche ; la nuit la lune prend le relais (ses
// ombres, sa lumière bleutée par la baie et les fentes du plafond), les
// étoiles, la Voie lactée et la géante gazeuse apparaissent, les néons
// s'allument. Tout ce qui suit le soleil est relié : lumière directe et
// ombres, ambiance du ciel (la lumière d'environnement est recalculée à partir
// du ciel lui-même), brume, rayons et poussière, fumée, exposition.
// Tableau de bord : menu Échap → MONDE.
await bootYield();
const dayCols = { zenith: new THREE.Color(atmos.zenith), horizon: new THREE.Color(atmos.haze) };
await bootYield();
const worldClock = createClock();
await bootYield();
const skyLook = newSkyState();
await bootYield();
const celestial = createCelestialSky({ dome: sky, lite: LITE });
await bootYield();
const WORLD = { spotGain: 1, neon: 'auto', neonGain: 1.2, ambient: 0.16, nightExposure: 1.8, sunGain: 1, tone: 'aces' };
try { Object.assign(WORLD, JSON.parse(localStorage.getItem('ingaWorldLook')) || {}); } catch { /* illisible */ }
await bootYield();
const saveWorldLook = () => { try { localStorage.setItem('ingaWorldLook', JSON.stringify(WORLD)); } catch { /* quota */ } };
await bootYield();
const TONES = { aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping };
function applyTone() { renderer.toneMapping = TONES[WORLD.tone] || THREE.ACESFilmicToneMapping; }
applyTone();
await bootYield();
const MOON_COL = new THREE.Color('#a8bcff');
await bootYield();
const _skyWhite = new THREE.Color('#ffffff');
// Lumière d'environnement tirée du ciel (recalculée quand l'heure a bougé).
await bootYield();
const roomEnvTex = scene.environment;
await bootYield();
const envScene = new THREE.Scene();
envScene.add(new THREE.Mesh(sky.geometry, sky.material));
await bootYield();
const pmremSky = new THREE.PMREMGenerator(renderer);
await bootYield();
// Le ciel est rendu dans un cube (réutilisé), puis filtré dans la MÊME
// cible à chaque fois : la texture d'environnement ne change jamais
// d'objet. Avant, chaque recalcul créait une nouvelle cible (allocation,
// et tous les matériaux de la scène à revérifier) : des à-coups, et assez
// cher pour n'être refait que toutes les 2,5 s — en faisant défiler l'heure,
// la lumière du ciel restait figée puis sautait d'un coup (flash).
// 128 px suffisent à une lumière de ciel diffuse.
const envCubeRT = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
const envCubeCam = new THREE.CubeCamera(0.1, 1000, envCubeRT);
let skyEnvRT = null, envT = 99, envHour = -99;
function refreshSkyEnv() {
  envCubeCam.update(renderer, envScene);
  skyEnvRT = pmremSky.fromCubemap(envCubeRT.texture, skyEnvRT);
}
// Néons, tous en lumière chaude, posés au sol le long du ruisseau (depuis
// l'entrée, des deux côtés, tout autour du hall ; au milieu, côté baie). Ceux
// des grands murs ont des projecteurs qui montent du sol et éclairent le mur
// d'en bas, avec des ombres (voir uplight). Ils s'allument au crépuscule, avec le scintillement d'un néon
// qui s'amorce, et s'éteignent à l'aube.
await bootYield();
const neonGroup = new THREE.Group();
await bootYield();
scene.add(neonGroup);
await bootYield();
const neons = [];
// Ombres des projecteurs : elles ne sont PAS refaites à chaque image (treize
// rendus complets de la scène de plus par image, même de jour, néons éteints :
// c'était la première cause des saccades). Elles sont figées, et rafraîchies
// une lumière à la fois, à tour de rôle, seulement quand les néons éclairent.
await bootYield();
const neonShadowLights = [];
await bootYield();
let neonShadowTurn = 0;
await bootYield();
{
  // Un néon : le tube (qui brille) et ses lumières (qui éclairent pour de
  // vrai). Chaque lumière garde sa force de base (userData.k).
  const tube = (w, h, d, x, y, z, color, lights) => {
    const mat = new THREE.MeshBasicMaterial({ color: '#000000', fog: false });
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    neonGroup.add(m);
    for (const l of lights) neonGroup.add(l, ...(l.target ? [l.target] : []));
    neons.push({ mat, lights, color: new THREE.Color(color), level: 0, flick: 0, delay: 0, on: false });
  };
  await bootYield();
  const WARM = '#ffbf80';
  // La lumière des néons vient des néons eux-mêmes : chaque barre est une
  // source de lumière en ruban (RectAreaLight) de sa longueur, au ras du sol,
  // tournée vers le haut et vers l'eau. Elle éclaire le bord, le mur et ce qui
  // passe devant, et se reflète en longue traînée dans le ruisseau.
  await bootYield();
  // CHARGEMENT : les deux rubans de lumière (RectAreaLight) coûtaient à eux
  // seuls ~3,3 s de compilation à la première visite (le calcul des lumières
  // surfaciques est ajouté à CHAQUE matériau). Les murs restent lavés par les
  // projecteurs du sol, le néon brille par lui-même : plus de ruban.
  const strip = (x, z, len, alongX, toward) => {
    if (true) return null;
    const l = new THREE.RectAreaLight(WARM, 0, 0.05, len);
    l.position.set(x, -0.01, z);
    l.up.set(alongX ? 1 : 0, 0, alongX ? 0 : 1); // la hauteur du rectangle suit le néon
    l.lookAt(x + toward[0] * 0.55, 1, z + toward[1] * 0.55);
    l.userData.k = 55;
    return l;
  };
  // Lumière rasante qui monte du sol vers le mur : un projecteur posé au
  // niveau du néon, tourné vers le haut du mur. Le mur s'éclaire depuis le
  // bas, en dégradé, et tout ce qui se tient entre le néon et le mur (cadres,
  // plantes, l'avatar) y projette son ombre vers le haut. Ombres selon la
  // qualité : LÉGER sans ombres, MOYEN cartes 512, ÉLEVÉ cartes 1024.
  // LÉGER : pas de projecteurs (un seul au milieu du mur faisait une tache
  // sans logique ; les rubans des néons éclairent déjà). MOYEN et ÉLEVÉ : une
  // rangée régulière, plus douce, pour un lavis continu qui garde ses ombres.
  await bootYield();
  // MOYEN (Mac, ordinateurs modestes) : les projecteurs éclairent pareil, sans
  // cartes d'ombre (programmes plus légers, compilation plus courte).
  const UP = { low: { perWall: 0, shadow: 0, south: false }, medium: { perWall: 4, shadow: 0, south: false }, high: { perWall: 5, shadow: 1024, south: true } }[QUALITY];
  await bootYield();
  // Un projecteur sur deux projette une ombre (les autres éclairent pareil,
  // sans ombre) : chaque carte d'ombre alourdit le programme de TOUS les
  // matériaux (compilation de plusieurs dizaines de secondes à la première
  // visite, et la limite de certaines cartes graphiques approchait).
  const uplight = (x, z, tx, tz, sh = true) => {
    const l = new THREE.SpotLight(WARM, 0, 11, 1.05, 0.95, 2);
    l.position.set(x, 0.04, z);
    l.target.position.set(tx, 4.6, tz);
    l.userData.k = 11;
    if (UP.shadow && sh) {
      l.castShadow = true;
      l.shadow.mapSize.set(UP.shadow, UP.shadow);
      l.shadow.camera.near = 0.1;
      l.shadow.camera.far = 11;
      l.shadow.bias = -0.0004;
      l.shadow.normalBias = 0.03;
      l.shadow.autoUpdate = false;
      l.shadow.needsUpdate = true;
      neonShadowLights.push(l);
    }
    return l;
  };
  // Les néons sont posés sur le sol, à 7 cm du bord du ruisseau : on les voit
  // briller, et ils se reflètent dans l'eau.
  await bootYield();
  const FY = -0.028, IN = 0.07, GAP = 1.6;
  await bootYield();
  const { ix0, ix1, iz0, iz1 } = CHANNEL;
  // Un néon le long de z (ou de x), avec sa lumière en ruban tournée vers l'eau.
  // lit = false : le tube brille sans éclairer (qualité LÉGER, néons secondaires).
  await bootYield();
  const alongZ = (x, za, zb, lights = [], toward = [Math.sign(x) || -1, 0], lit = true) => { if (zb - za > 0.2) tube(0.035, 0.022, zb - za, x, FY, (za + zb) / 2, WARM, [...(lit ? [strip(x, (za + zb) / 2, zb - za, false, toward)] : []), ...lights].filter(Boolean)); };
  await bootYield();
  const alongX = (z, xa, xb, lights = [], toward = [0, Math.sign(z - CROSS.zc) || 1], lit = true) => { if (xb - xa > 0.2) tube(xb - xa, 0.022, 0.035, (xa + xb) / 2, FY, z, WARM, [...(lit ? [strip((xa + xb) / 2, z, xb - xa, true, toward)] : []), ...lights].filter(Boolean)); };
  await bootYield();
  // Seuls les rubans des deux grands murs éclairent hors ÉLEVÉ (les autres
  // tubes brillent sans projeter de lumière) : moins de lumières par pixel.
  const LIT2 = QUALITY === 'high';
  // Canal ouest et est, le long des grands murs : néon et projecteurs vers le mur.
  await bootYield();
  for (const [x, wallX] of [[ix0 + IN, -HALL.x], [ix1 - IN, HALL.x]]) {
    const ups = [];
    for (let i = 0; i < UP.perWall; i++) {
      let z = iz0 + (i + 0.5) * (iz1 - iz0) / UP.perWall;
      // (jamais devant la bouche d'un couloir : le faisceau entrait dans le
      // couloir et éclairait l'angle sans raison)
      if (z > CORR.z0 - 1.2 && z < CORR.z1 + 1.2) z = CORR.z1 + 1.4;
      ups.push(uplight(x, z, wallX, z, i % 2 === 0));
    }
    alongZ(x, iz0 + 0.3, CROSS.z0 - 0.1, ups);
    alongZ(x, CROSS.z1 + 0.1, iz1 - 0.3);
  }
  // Côté entrée (mur sud) : coupé au passage de la porte ; projecteurs vers le
  // mur en qualité ÉLEVÉ.
  await bootYield();
  alongX(iz0 + IN, ix0 + 0.3, -GAP, UP.south ? [uplight(-7, iz0 + IN, -7, HALL.doorZ, false)] : [], [0, -1], LIT2);
  await bootYield();
  alongX(iz0 + IN, GAP, ix1 - 0.3, UP.south ? [uplight(7, iz0 + IN, 7, HALL.doorZ, false)] : [], [0, -1], LIT2);
  // Côté baie : le néon seul (pas de mur, la vitre), tourné vers le canal.
  await bootYield();
  alongX(iz1 - IN, ix0 + 0.3, -GAP, [], [0, 1], LIT2);
  await bootYield();
  alongX(iz1 - IN, GAP, ix1 - 0.3, [], [0, 1], LIT2);
  // Le ruisseau du milieu : seulement sur son bord côté baie.
  await bootYield();
  if (!NO_CROSS) alongX(CROSS.z1 + IN, ix0 + 0.05, ix1 - 0.05, [], [0, -1]); // vers le ruisseau du milieu
  // Le balcon : un banc de béton (un simple parallélépipède, comme celui de
  // la galerie) et un lampadaire — un fût de béton fin, une tête plate dont le
  // dessous s'allume en néon. Sur le même circuit que les néons.
  await bootYield();
  {
    const bx = 6.2, bz = BAL.z0 + 4.2;
    concreteBench(bx, 0, bz, 2.4, true, [0, 1]); // face à la vue
    const lx = bx + 1.75, lz = bz - 0.15, LH = 2.7;
    const post = new THREE.Mesh(worldUVs(new THREE.BoxGeometry(0.14, LH, 0.14), 0.14, LH, 0.14), hallConcrete);
    post.position.set(lx, LH / 2, lz); post.castShadow = post.receiveShadow = true;
    scene.add(post);
    const head = new THREE.Mesh(worldUVs(new THREE.BoxGeometry(0.85, 0.07, 0.2), 0.85, 0.07, 0.2), hallConcrete);
    head.position.set(lx - 0.36, LH + 0.035, lz); head.castShadow = true;
    scene.add(head);
    HALL_OBSTACLES.push([lx - 0.1, lx + 0.1, lz - 0.1, lz + 0.1, LH + 0.1]);
    const lamp = new THREE.SpotLight(WARM, 0, 9, 1.0, 0.75, 2);
    lamp.position.set(lx - 0.4, LH - 0.02, lz);
    lamp.target.position.set(lx - 0.6, 0, lz);
    lamp.userData.k = 22;
    if (UP.shadow) { lamp.castShadow = true; lamp.shadow.mapSize.set(UP.shadow, UP.shadow); lamp.shadow.camera.near = 0.1; lamp.shadow.camera.far = 6; lamp.shadow.bias = -0.0004; lamp.shadow.autoUpdate = false; lamp.shadow.needsUpdate = true; neonShadowLights.push(lamp); }
    tube(0.78, 0.012, 0.14, lx - 0.36, LH - 0.004, lz, WARM, [lamp]);
  }
  // Le couloir d'entrée : deux néons qui partent de l'entrée et suivent le
  // ruisseau jusque dans le hall (à gauche le long du mur, à droite le long
  // du ruisseau du seuil).
  await bootYield();
  const ez0 = ENTRY.z0 + 0.3, ez1 = ENTRY.z1 - 0.05;
  await bootYield();
  alongZ(ENTRY.x0 + IN, ez0, ez1, [], [-1, 0], LIT2);
  await bootYield();
  alongZ(ENTRY.chX0 - IN, ez0, ez1, [], [1, 0], LIT2);
}
await bootYield();
const NEON_OFF = new THREE.Color('#9d9a93'), _neonOn = new THREE.Color();
// L'horaire des néons, accordé à la lumière du jour : à l'heure dorée ils
// s'allument à peine, au coucher un peu plus, à l'heure bleue et la nuit à
// pleine puissance ; à l'aube ils baissent doucement, le matin encore, et à
// midi ils sont éteints. (Niveau de 0 à 1 selon l'heure du monde.)
await bootYield();
const NEON_HOURS = [[0, 1], [5.3, 1], [6.3, 0.55], [7.6, 0.22], [9.2, 0.07], [10.4, 0], [17.5, 0], [18.6, 0.12], [19.4, 0.3], [19.9, 0.55], [20.7, 1], [24, 1]];
function neonSchedule(h) {
  for (let i = 0; i < NEON_HOURS.length - 1; i++) {
    const [h0, a] = NEON_HOURS[i], [h1, b] = NEON_HOURS[i + 1];
    if (h >= h0 && h <= h1) { const t = (h - h0) / (h1 - h0); return a + (b - a) * t * t * (3 - 2 * t); }
  }
  return 1;
}
function neonsStep(dt) {
  const target = WORLD.neon === 'on' ? 1 : WORLD.neon === 'off' ? 0 : neonSchedule(worldClock.state.hour);
  const want = target > 0.01;
  for (const n of neons) {
    if (want && !n.on) { n.on = true; n.delay = Math.random() * 1.6; n.flick = 0.8 + Math.random() * 0.7; }
    if (!want && n.on) { n.on = false; n.flick = 0; }
    // La LUMIÈRE d'un néon (rubans, projecteurs) monte et descend toujours
    // en douceur ; seul le TUBE scintille quand il s'amorce, à un rythme de
    // vrai néon (quelques changements par seconde). Avant, les lumières
    // clignotaient elles aussi, au hasard à chaque image : toute la salle
    // flashait en blanc à chaque allumage (et sans cesse en faisant
    // défiler l'heure).
    let lv;
    if (!n.on) lv = Math.max(0, n.level - dt * 1.5);
    else if (n.delay > 0) { n.delay -= dt; lv = n.level; }
    else lv = n.level + (target - n.level) * Math.min(1, dt * (n.level < target ? 0.9 : 1.2));
    n.level = lv;
    let glow = lv;
    if (n.on && n.delay <= 0 && n.flick > 0) {
      n.flick -= dt;
      n.fT = (n.fT || 0) - dt;
      if (n.fT <= 0) { n.fT = 0.05 + Math.random() * 0.12; n.fOn = Math.random() < 0.6; }
      glow = Math.max(lv, (n.fOn ? 0.8 : 0.1) * Math.max(target, 0.25));
    }
    const k = lv * WORLD.neonGain;
    // Éteint : un diffuseur gris pâle qui se fond dans le béton ; allumé : il brille.
    n.mat.color.copy(NEON_OFF).lerp(_neonOn.copy(n.color).multiplyScalar(5), Math.min(1, glow * WORLD.neonGain));
    for (const l of n.lights) l.intensity = k * (l.userData.k ?? 9);
  }
}
// Une ombre de projecteur à rafraîchir (le suivant qui éclaire), à tour de rôle.
function neonShadowPick() {
  for (let i = 0; i < neonShadowLights.length; i++) {
    const l = neonShadowLights[neonShadowTurn++ % neonShadowLights.length];
    if (l.intensity > 0.01) { l.shadow.needsUpdate = true; return true; }
  }
  return false;
}
await bootYield();
const _sunCol = new THREE.Color();
await bootYield();
let sunColT = 0;
let sunInPaper = 0;
// Chaque image : l'heure avance (dans la galerie) et tout ce qui en dépend suit.
function worldStep(dt) {
  const hall = level === 'hall';
  if (hall && started) worldClock.tick(dt);
  // Hors galerie, un ciel de jour fixe (les autres niveaux ont leur lumière).
  skyState(hall ? worldClock.state.hour : 10.5, dayCols, skyLook);
  celestial.update(skyLook, t, worldClock.state.day || 0);
  HAZE_COLOR.copy(skyLook.horizon);
  HAZE_FOG.color.copy(skyLook.horizon);
  birds.update(t, Math.min(1, skyLook.day * 1.4)); // ils se posent pour la nuit
  if (hall && started) plantClock += dt;
  hangingPlants.update(t, Math.min(1.12, (plantClock / PLANT_GROW_S) * 1.12));
  ivyPlants.update(t, Math.min(1.12, (plantClock / IVY_GROW_S) * 1.12));
  islandFog.update(t, skyLook);
  setIslesAtmosphere(skyLook, atmoIsles); atmoIsles = null;
  if (!hall) {
    if (scene.environment !== roomEnvTex) scene.environment = roomEnvTex;
    setIslesDaylight(1);
    return;
  }
  const L = skyLook;
  // L'ombre du soleil couvre la grande salle ; dans la salle papier (hors de
  // ce cadre), elle se recentre sur elle, sinon le soleil traversait le toit.
  const inR = roomOf(camera.position.x, camera.position.z, 4);
  const inPaper = inR ? ROOMS.indexOf(inR) + 1 : 0;
  if (inPaper !== sunInPaper) {
    sunInPaper = inPaper;
    if (inR) { const c = sun.shadow.camera; c.left = -13; c.right = 13; c.top = 13; c.bottom = -13; sun.target.position.set(inR.cx, 2, inR.cz); c.updateProjectionMatrix(); } else setSunRig();
    sun.shadow.needsUpdate = true;
  }
  setIslesDaylight(Math.max(L.day, 0.03)); // les îles s'éteignent avec le jour
  const moonLit = L.sunElev < -0.02;
  SUN_DIR.copy(moonLit ? L.moonDir : L.sunDir);
  if (SUN_DIR.y < 0.05) SUN_DIR.y = 0.05; // une lumière rasante, jamais par en dessous
  SUN_DIR.normalize();
  SUN_SLOPE_X = SUN_DIR.x / Math.max(SUN_DIR.y, 0.2);
  SUN_SLOPE_Z = SUN_DIR.z / Math.max(SUN_DIR.y, 0.2);
  sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 45);
  sun.intensity = moonLit ? L.moonI * 0.6 : L.sunI * 3.6 * WORLD.sunGain;
  sun.color.copy(moonLit ? MOON_COL : L.sunCol);
  const amb = 0.1 + 0.9 * L.day;
  // Une seule lumière d'hémisphère (moins de code dans chaque shader) : le
  // ciel, le remplissage et le rebond s'y additionnent, couleurs pondérées.
  const fI = 0.14 * amb + 0.12 * L.night, sI = HALL_SKY_HEMI * amb + 0.16 * L.night, bI = 0.09 * L.day * 0.6;
  const tI = Math.max(1e-4, fI + sI + bI);
  hemiFill.color.copy(L.zenith).lerp(_skyWhite, 0.55);
  skyHemi.color.copy(L.zenith).lerp(_skyWhite, 0.45).multiplyScalar(sI / tI).add(_hemiC.copy(hemiFill.color).multiplyScalar(fI / tI)).add(_hemiC.copy(bounce.color).multiplyScalar(bI / tI));
  skyHemi.groundColor.copy(HEMI_GROUND_SKY).multiplyScalar((sI + bI) / tI).add(_hemiC.copy(hemiFill.groundColor).multiplyScalar(fI / tI));
  skyHemi.intensity = tI;
  bayFill.intensity = 0.42 * (0.12 + 0.88 * L.day) + 0.08 * L.night;
  bayFill.color.copy(L.horizon).lerp(_skyWhite, 0.5);
  scene.environmentIntensity = WORLD.ambient * (0.35 + 0.65 * L.day) + 0.05 * L.night;
  renderer.toneMappingExposure = 1.22 * (1 + (WORLD.nightExposure - 1) * L.night);
  // Lumière du ciel : recalculée toutes les quelques secondes si l'heure a bougé.
  envT += dt;
  // Heure qui défile (boule tenue) : suivie de près ; sinon de temps en temps.
  if (envT > (dialHolding ? 0.1 : LITE ? 6 : 2.5) && Math.abs(worldClock.state.hour - envHour) > 0.03) { envT = 0; envHour = worldClock.state.hour; refreshSkyEnv(); }
  if (skyEnvRT && scene.environment !== skyEnvRT.texture) scene.environment = skyEnvRT.texture;
  // Brouillard volumétrique et fumée : même soleil.
  _sunCol.copy(sun.color).multiplyScalar(2.6 * sun.intensity / 3.6);
  if (fogPass) { fogPass.uniforms.uSunDir.value.copy(SUN_DIR); fogPass.uniforms.uSunCol.value.set(_sunCol.r, _sunCol.g, _sunCol.b); }
  sunColT += dt;
  if (sunColT > 0.5) { sunColT = 0; roomSmoke()?.setSunColor(_sunCol.r, _sunCol.g, _sunCol.b); }
  // Lames de lumière (qualité légère) : elles s'inclinent avec le soleil.
  for (const sh of shafts) {
    const [wx, wz] = sh.userData.slot, half = HALL.wallTop / 2;
    sh.position.set(wx - SUN_SLOPE_X * half, half, wz - SUN_SLOPE_Z * half);
    sh.rotation.x = Math.atan2(SUN_DIR.z, SUN_DIR.y);
    sh.rotation.z = -Math.asin(SUN_DIR.x);
    // La lame s'allonge avec le soleil bas : elle touche toujours le sol
    // (avant, elle s'arrêtait en l'air, comme sur un sol invisible).
    sh.scale.y = HALL.wallTop / Math.max(SUN_DIR.y, 0.2) / sh.userData.len0;
    sh.userData.day = L.day;
  }
  neonsStep(dt);
  dialStep(dt);
  // Les spots des œuvres : comme dans un musée, une œuvre est toujours
  // éclairée. Le jour, un éclairage doux (la toile reste lisible même dans
  // l'ombre du mur) ; au soir, avec les néons, ils montent et prennent le
  // relais de la lumière du jour.
  const night = WORLD.neon === 'on' ? 1 : WORLD.neon === 'off' ? 0 : neonSchedule(worldClock.state.hour);
  // La nuit, l'exposition monte (×1,8) : les spots baissent d'autant pour que
  // la toile garde ses couleurs (sinon tout tirait vers le blanc), et la
  // lumière propre des toiles s'efface.
  const spotK = 0.9 - 0.3 * night;
  for (const a of artSpots) a.light.intensity = 50 * a.base * WORLD.spotGain * spotK; // (visibles toujours : pas de recompilation)
  for (const p of artPieces) (p.mesh.material[0] || p.mesh.material).emissiveIntensity = ART_SELF * (1 - 0.75 * night);
  sunDustStep();
}
// La boule du temps : maintenir E (ou le doigt sur le message) fait défiler
// les heures ; la boule suit. En fin de journée, elle revient (voir timeDial).
await bootYield();
let dialHolding = false;
await bootYield();
const nearDialNow = () => level === 'hall' && camera.position.distanceTo(timeDial.pos) < 2.6;
function dialStep(dt) {
  dialHolding = promptHeld && nearDialNow();
  if (dialHolding) worldClock.state.hour = (worldClock.state.hour + dt * 7) % 24; // ~7 h par seconde
  timeDial.setHour(worldClock.state.hour, dialHolding, dt);
}
await bootYield();
// ---- Poussière dans les rayons du soleil ----
// Des grains très légers flottent dans tout le hall et sur la terrasse ; chacun
// regarde dans la carte d'ombre du soleil s'il est dans la lumière directe.
// Seuls ceux qui traversent un rayon s'allument (couleur du soleil) : ils
// apparaissent en entrant dans le faisceau, disparaissent en le quittant, où
// que soit le soleil. La nuit, sous la lune, à peine.
await bootYield();
const sunDust = (() => {
  const N = { low: 600, medium: 1500, high: 2600 }[QUALITY];
  const pos = new Float32Array(N * 3), seed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = (Math.random() * 2 - 1) * (HALL.x - 0.4);
    pos[i * 3 + 1] = 0.2 + Math.random() * (HALL.wallTop - 0.5);
    pos[i * 3 + 2] = HALL.doorZ + 0.3 + Math.random() * (BAL.z1 - HALL.doorZ - 0.6);
    seed[i] = Math.random();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const U = { uTime: { value: 0 }, tShadow: { value: null }, uShadowMatrix: { value: sun.shadow.matrix }, uCol: { value: new THREE.Color() }, uGain: { value: 0 }, uScale: { value: 600 } };
  const mat = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    vertexShader: `
      #include <packing>
      attribute float aSeed; uniform float uTime, uScale; uniform sampler2D tShadow; uniform mat4 uShadowMatrix;
      varying float vLit; varying float vTw;
      void main() {
        float s = aSeed * 50.0;
        // Dérive lente, en boucles (les courants d'air du hall).
        vec3 p = position + vec3( sin( uTime * 0.11 + s ) * 0.6 + sin( uTime * 0.31 + s * 2.1 ) * 0.15,
                                  sin( uTime * 0.07 + s * 1.3 ) * 0.35,
                                  cos( uTime * 0.09 + s * 0.7 ) * 0.6 + cos( uTime * 0.27 + s * 1.7 ) * 0.15 );
        vec4 sc = uShadowMatrix * vec4( p, 1.0 );
        sc.xyz /= sc.w;
        vLit = 0.0;
        if ( sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0 )
          vLit = step( sc.z - 0.002, unpackRGBAToDepth( texture2D( tShadow, sc.xy ) ) );
        vTw = 0.55 + 0.45 * sin( uTime * ( 0.8 + aSeed * 2.0 ) + s );
        vec4 mv = modelViewMatrix * vec4( p, 1.0 );
        gl_PointSize = clamp( uScale * 0.012 / -mv.z, 1.0, 6.0 );
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uCol; uniform float uGain;
      varying float vLit; varying float vTw;
      void main() {
        if ( vLit < 0.5 ) discard;
        float d = length( gl_PointCoord - 0.5 );
        float a = smoothstep( 0.5, 0.0, d ) * vTw * uGain;
        gl_FragColor = vec4( uCol * a, a );
      }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  scene.add(pts);
  return Object.assign(pts, { U });
})();
function sunDustStep() {
  const U = sunDust.U;
  U.uTime.value = t;
  if (!U.tShadow.value && sun.shadow.map) U.tShadow.value = sun.shadow.map.texture;
  U.uCol.value.copy(sun.color);
  U.uGain.value = Math.min(1, sun.intensity / 3.6) * 0.85;
  U.uScale.value = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
}
await bootYield();
const worldApi = { clock: worldClock, look: WORLD, celestial, skyLook, saveLook: saveWorldLook, applyTone };

await bootYield();
// ---- Mondes éditables et éditeur de niveau (F2) ----
// Static meshes of the gallery: where placed objects land when clicked.
await bootYield();
let _hallSurf = null;
function hallSurfaces() {
  if (_hallSurf) return _hallSurf;
  _hallSurf = [];
  const skip = new Set([isles.root, labRoot, hallPropsRoot, sky]);
  const walk = (o) => {
    if (skip.has(o) || !o.visible) return;
    if (o.isMesh && !o.isInstancedMesh && o.material && !o.material.transparent) _hallSurf.push(o);
    for (const c of o.children) walk(c);
  };
  for (const c of scene.children) walk(c);
  return _hallSurf;
}
await bootYield();
const hallWorld = makeWorld({
  title: 'GALERIE', fileName: 'world-hall', storageKey: 'ingaWorld:hall:piliers', camSpeed: 18,
  isles, props: hallProps, propsRoot: hallPropsRoot, presets: islePresets, surfaces: hallSurfaces,
  defaultDoc: () => ({ version: 1, isles: defaultHallDoc(), props: [], atmos: { ...ATMOS_DEFAULTS } }),
  atmos: {
    schema: ATMOS_SCHEMA,
    get: () => ({ ...atmos }),
    set: (p) => { for (const k of Object.keys(ATMOS_DEFAULTS)) if (k in p) atmos[k] = p[k]; applyAtmos(); },
  },
});
await hallWorld.loadAsync(hallWorld.initialDoc(), bootYield);
await bootYield();
// ---- Vie autour des îles : oiseaux et brouillard ----
// Construits d'après l'archipel de la galerie (refaits s'il change).
await bootYield();
const birds = createBirds({ scene, lite: LITE });
await bootYield();
const islandFog = createIslandFog({ scene, lite: QUALITY === 'low' });
// Atmosphère des îles (ombres des îles sur les nuages, perspective aérienne) :
// LÉGER, MOYEN, ÉLEVÉ.
setAtmoQuality({ low: 0, medium: 1, high: 2 }[QUALITY] ?? 1);
await bootYield();
let atmoIsles = null; // îles à transmettre à l'atmosphère (après chaque reconstruction)
function rebuildIslandLife() {
  const isl = (hallWorld.doc().isles?.islands || []).map((d) => ({ x: d.x || 0, y: d.y || 0, z: d.z || 0, radius: d.radius || (d.kind === 'gallery' ? 30 : 20), depth: d.depth || 60 }));
  atmoIsles = isl;
  birds.build(isl.filter((i) => i.radius > 12).map((i) => new THREE.Vector3(i.x, i.y, i.z)));
  islandFog.build(isl);
}
rebuildIslandLife();
await bootYield();
// ---- Plantes suspendues (voir hangingPlants.js) ----
// Jardinières de béton dans la galerie, plus toutes les touffes des bords du
// plafond (HANG_ANCHORS). Elles poussent sur leur propre horloge : dès
// l'entrée, et tant que l'on reste dans la galerie, jusqu'aux fleurs.
await bootYield();
const hangingPlants = createHangingPlants({ scene, lite: QUALITY === 'low', shadows: QUALITY === 'high', planterMat: benchMat() });
await bootYield();
const PLANTERS = [[-6.8, 1.6], [-6.8, 9.6], [6.8, 8.2], [-6.8, 15.2], [6.8, 13.8], [-1.2, 12.4, 0]].slice(0, QUALITY === 'low' ? 3 : 6);
hangingPlants.build([
  ...PLANTERS.map(([x, z, rot = Math.PI / 2]) => ({ x, z, rot, planter: true, ceil: HALL.wallTop, y: HALL.wallTop - 2.1 - Math.random() * 0.6 })),
  ...(QUALITY === 'low' ? HANG_ANCHORS.filter((a, i) => a.curtain || i % 2 === 0) : HANG_ANCHORS),
]);
// Croissance : 0 → 1,12 en PLANT_GROW_S secondes de présence (les fleurs
// éclosent sur la fin).
await bootYield();
const PLANT_GROW_S = 75;
await bootYield();
let plantClock = 0;
// Murs moussus : le couloir d'entrée (coulures du plafond, mousse au pied
// des murs) et la sortie du ruisseau dans la salle (la mousse monte depuis
// l'eau) — voir beton.js.
setGalleryMoss({
  boxA: [ENTRY.x0 - 0.5, ENTRY.z0 - 0.5, ENTRY.x1 + 0.5, HALL.doorZ - 0.02],
  boxB: [ENTRY.chX0 - 0.6, HALL.doorZ - 0.05, ENTRY.x1 + 2.2, HALL.doorZ + 0.4],
  top: ENTRY.ceil, water: CANAL_WATER_Y, riseA: 0.9, riseB: 1.3,
});
// Lierre à la sortie du ruisseau : il pousse depuis l'eau, très lentement
// (sa propre horloge, un quart d'heure de présence), et reste bas pour ne
// jamais gagner les tableaux.
await bootYield();
const ivyPlants = createHangingPlants({ scene, lite: QUALITY === 'low', shadows: false, planterMat: benchMat() });
ivyPlants.build([
  { ivy: true, x: ENTRY.x1 + 1.3, y: CANAL_WATER_Y, z: HALL.doorZ + 0.003, tx: 1, tz: 0, nx: 0, nz: 1, width: 1.8, height: 1.3, stems: 9 },
  { ivy: true, x: ENTRY.x1 - 0.003, y: CANAL_WATER_Y, z: HALL.doorZ - 1.7, tx: 0, tz: 1, nx: -1, nz: 0, width: 1.8, height: 1.0, stems: 7 },
]);
await bootYield();
const IVY_GROW_S = 900;

// Un nouvel archipel (graine) : remplace les îles de la galerie, garde le brouillon.
function newArchipelago(seed) {
  const doc = hallWorld.doc();
  doc.isles = pillarsDoc(seed);
  hallWorld.load(doc);
  try { localStorage.setItem(hallWorld.storageKey, JSON.stringify(hallWorld.doc())); localStorage.setItem('ingaArchiSeed', String(seed)); } catch { /* quota */ }
  rebuildIslandLife();
}
// An island made in the workshop goes to the gallery's draft, out in the
// open in front of the terrace, ready to be placed.
function sendIslandToHall(def, api) {
  const d = { ...def };
  delete d.id;
  Object.assign(d, { x: 0, y: 25, z: 170, rotY: 0 });
  const id = hallWorld.newId('island');
  hallWorld.set('island', id, d);
  try { localStorage.setItem(hallWorld.storageKey, JSON.stringify(hallWorld.doc())); } catch { /* quota */ }
  api.toast(`« ${d.name || 'Île'} » ajoutée à la galerie (brouillon), devant la terrasse : placez-la avec l'éditeur de la galerie`);
}
await bootYield();
const labWorld = makeWorld({
  title: 'ATELIER DES ÎLES', fileName: 'world-isles', storageKey: 'ingaWorld:isles', camSpeed: 25, restoreCamera: false,
  isles: labIsles, props: labProps, propsRoot: labPropsRoot, presets: islePresets,
  defaultDoc: () => ({ version: 1, isles: defaultLabDoc(), props: [] }),
  extraIslandActions: (id, W) => [{ label: '➜ Envoyer vers la galerie', title: 'Copier cette île dans le niveau galerie', run: (api) => sendIslandToHall(W.get('island', id), api) }],
});
// Édition publique : l'atelier des îles (un monde entier, jamais montré aux
// visiteurs) n'est pas construit — chargement plus court.
await labWorld.loadAsync(PUBLIC ? { version: 1, isles: [], props: [] } : labWorld.initialDoc(), bootYield);
isles.setEnv({}, false); // the gallery's island lighting is the active one
const levelWorld = () => (level === 'hall' ? hallWorld : level === 'isles' ? labWorld : null);
await bootYield();
const editor = createEditor({
  renderer, camera, scene,
  onOpen: () => { for (const k in keys) keys[k] = false; devMenuSuppress = performance.now(); },
  onClose: () => { devMenuSuppress = performance.now(); },
  // Bouton ⌂ Stations (et Tab) dans l'éditeur.
  stations: () => STATIONS.map((st) => ({ label: st.name + (st.href ? ' ↗' : ''), here: st.id === level, go: () => goStation(st.id) })),
  // T (ou le bouton) : quitter l'éditeur et marcher sur les îles avec l'avatar.
  onWalk: () => setWalk(true),
});
function toggleEditor() {
  if (editor.isOpen) { editor.close(); return; }
  const w = levelWorld();
  if (!w) { flashNote('Pas d\'éditeur pour ce niveau : galerie et îles seulement'); return; }
  editor.setWorld(w);
  editor.open(w);
}
// Small transient note at the top of the screen (outside the editor).
await bootYield();
const _note = document.createElement('div');
_note.style.cssText = 'position:fixed;left:50%;top:22px;transform:translateX(-50%);z-index:35;background:#121614ee;color:#e6e9e3;border:1px solid #ffffff1c;padding:8px 14px;border-radius:20px;font:12px "DM Sans",sans-serif;opacity:0;transition:opacity .2s;pointer-events:none';
document.body.append(_note);
await bootYield();
let _noteT = 0;
function flashNote(msg) { _note.textContent = msg; _note.style.opacity = '1'; clearTimeout(_noteT); _noteT = setTimeout(() => { _note.style.opacity = '0'; }, 2400); }
await bootYield();
let islesForcedGod = false;

function setLevel(lv) {
  if (editor.isOpen) editor.close({ restoreCamera: false });
  walkMode = false;
  seated = null;
  level = lv;
  if (globalParams && lv === 'smoke') shareToBac();
  try { localStorage.setItem('inga-level', lv); } catch { /* stockage indisponible */ }
  const smoke = lv === 'smoke';
  const atelier = lv === 'atelier';
  const islesLv = lv === 'isles';
  const betonLv = lv === 'beton';
  paintClear(); // la peinture appartient au niveau que l'on quitte
  gumsClear();
  // Le bac et l'atelier remplacent le monde : on masque tous les enfants de
  // la scène sauf lumières et racines dédiées, en mémorisant leur visibilité.
  const blank = smoke || atelier || islesLv || betonLv;
  if (blank !== worldHidden) {
    worldHidden = blank;
    fogGround = null; // terrain map differs per level; rebuilt lazily
    for (const c of scene.children) {
      if (c === sandboxRoot || c === atelierRoot || c === roomRoot || c === labRoot || c === betonRoot || c.isLight || c === sun.target || c === fogBrushGizmo) continue;
      if (blank) { c.userData._lvVis = c.visible; c.visible = false; }
      else if ('_lvVis' in c.userData) { c.visible = c.userData._lvVis; delete c.userData._lvVis; }
    }
  }
  sandboxRoot.visible = smoke;
  betonRoot.visible = betonLv;
  betonControls.enabled = betonLv;
  betonPanel.show(false); // P l'ouvre
  craft.setActive(false);
  atelierRoot.visible = atelier;
  roomRoot.visible = lv === 'hall' || atelier;
  sky.visible = !blank || islesLv; // ni dôme ni soleil dans les niveaux à part (sauf l'atelier des îles)
  labRoot.visible = islesLv;
  (islesLv ? labIsles : isles).setEnv({}, false); // island lighting of the level shown
  if (islesLv && !godMode) { godMode = true; islesForcedGod = true; }
  else if (!islesLv && islesForcedGod) { godMode = false; islesForcedGod = false; }
  setSunRig();
  if (inRoom()) swapSources('room');
  if (smoke !== (flDomain === 'bac')) {
    // Le solveur change de domaine avec le niveau (bac ↔ pièce) : on repart
    // d'un fluide vide. (flConfigure réalloue la texture de densité.)
    flConfigure(smoke ? 'bac' : 'hall');
    if (smoke) bacSetAlgo(bacAlgoId); else { bacClear(); smoke3d.clear(); }
    smoke2d.clear();
  } else if (!smoke) bacClear();
  smoke3dHall?.clear();
  // Bac et atelier : le brouillard peint du monde est débranché.
  if (fogPass) fogPass.uniforms.uFogVol.value = blank ? emptyFogTex : fogVolTex;
  if (!inRoom()) { smokeSrcUI.close?.(); builder.close(); }
  scene.background = smoke ? BAC_BG : atelier ? ATELIER_BG : betonLv ? BETON_BG : HAZE_COLOR;
  scene.fog = smoke || atelier || betonLv ? null : HAZE_FOG;
  if (bloomPass) bloomPass.strength = 0.22;
  smokeUI.style.display = smoke ? 'flex' : 'none';
  smokeUI.panel.style.display = smoke ? 'block' : 'none';
  bacControls.enabled = smoke;
  if (smoke || betonLv) { devMenuSuppress = performance.now(); document.exitPointerLock?.(); }
  if (fogPass) fogPass.enabled = true;
  sun.castShadow = sunShadow0;
  sun.intensity = 3.6;
  skyHemi.intensity = smoke ? 0.8 : atelier ? 0.5 : betonLv ? 0.95 : HALL_SKY_HEMI;
  bayFill.intensity = blank ? 0 : 0.42;
  scene.environmentIntensity = betonLv ? 0.35 : 0.08;
  camera.far = 450;
  updateCamFov(lv);
  dust.visible = false;
  bayDust.visible = false;
  sunDust.visible = lv === 'hall';
  if (smoke) {
    // Pas de joueur dans le bac : OrbitControls orbite autour du bassin.
    smokeUI.applyDim();
  } else if (islesLv) {
    // L'atelier des îles : vue d'ensemble sur le modèle, l'éditeur s'ouvre.
    camera.position.set(0, -12, 150);
    yaw = 0; pitch = 0.06;
    camera.rotation.set(pitch, yaw, 0);
    if (started) setTimeout(() => { if (level === 'isles' && !editor.isOpen) toggleEditor(); }, 50);
  } else if (betonLv) {
    // Vue de trois quarts sur l'angle des deux murs ; soleil et ombres
    // recentrés sur la pièce d'essai.
    camera.position.set(BETON_AT.x + 6.5, 2.6, BETON_AT.z + 7.5);
    betonControls.update();
    sun.target.position.set(BETON_AT.x, 1, BETON_AT.z);
    sun.target.updateMatrixWorld();
    // On arrive en avatar, prêt à marcher et construire.
    if (started) setTimeout(() => { if (level === 'beton' && !walkMode) setWalk(true); }, 0);
  } else if (atelier) {
    camera.position.set(0, 1.58, HALL.north - 3);
  } else {
    camera.position.set(0, 1.58, HALL.north - 1.5);
  }
  // Chaque pièce a sa construction (murs, lampes, soleil) ; ailleurs, le
  // soleil d'origine revient.
  setRoomBounds();
  if (inRoom()) applyRoomParams();
  if (inRoom()) builder.load(lv); else applyBuild({ boxes: [], lights: [], sun: SUN_DEFAULTS }, false);
  yaw = 0;
  pitch = 0;
  verticalVelocity = 0;
  grounded = true;
  _prevCam.copy(camera.position);
}

await bootYield();
// ---- Marche dans les domaines (T) --------------------------------------------
// Dans les îles, la fumée et le béton, T fait descendre l'avatar : marcher,
// courir (Maj), sauter (Espace), monter les petites marches seul et, en
// sautant, ce qui fait jusqu'à un mètre environ. Le sol et les obstacles
// viennent de la géométrie du domaine, par rayons (accélérés par BVH sur les
// îles, qui ont beaucoup de triangles). T à nouveau : retour à la caméra du
// domaine (orbite, vol libre, éditeur).
await bootYield();
const _wRay = new THREE.Raycaster();
_wRay.firstHitOnly = true;
await bootYield();
const _wO = new THREE.Vector3(), _wD = new THREE.Vector3(0, -1, 0);
await bootYield();
const walkSpawn = new THREE.Vector3();
await bootYield();
let walkMeshes = [];
function collectWalkMeshes() {
  const root = level === 'beton' ? betonRoot : level === 'isles' ? labIsles.root : null;
  walkMeshes = [];
  root?.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || !o.geometry?.attributes?.position) return;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    if (m?.transparent) return; // brume, eau, voiles : on passe au travers
    if (!o.geometry.boundsTree && o.geometry.attributes.position.count > 500) {
      try { o.geometry.computeBoundsTree = computeBoundsTree; o.geometry.computeBoundsTree(); o.raycast = acceleratedRaycast; } catch { /* géométrie non indexable */ }
    }
    walkMeshes.push(o);
  });
}
function walkRay(o, d, far) {
  if (!walkMeshes.length) return null;
  _wRay.set(o, d);
  _wRay.far = far;
  return _wRay.intersectObjects(walkMeshes, false)[0] || null;
}
// Sol sous (x, z) : le plus haut à moins de 1,1 m au-dessus des pieds.
function domainGround(x, z) {
  _wO.set(x, camera.position.y - 1.58 + 1.1, z);
  _wD.set(0, -1, 0);
  const h = walkRay(_wO, _wD, 400);
  return { y: h ? h.point.y : -1e4, surface: 'stone' };
}
// Un mur à hauteur de poitrine ou de tête barre le chemin.
await bootYield();
const _wT = new THREE.Vector3();
function domainOccupy(x, z) {
  const feet = camera.position.y - 1.58;
  _wT.set(x - camera.position.x, 0, z - camera.position.z);
  const d = _wT.length();
  if (d < 1e-5) return true;
  _wT.divideScalar(d);
  for (const hgt of [0.95, 1.55]) {
    _wO.set(camera.position.x, feet + hgt, camera.position.z);
    if (walkRay(_wO, _wT, d + 0.3)) return false;
  }
  return true;
}
function setWalk(on) {
  if (on === walkMode) return;
  if (on) {
    if (!WALK_LEVELS.includes(level) || !started) return;
    if (editor.isOpen) editor.close({ restoreCamera: false });
    collectWalkMeshes();
    const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    yaw = e.y; pitch = 0;
    if (level === 'beton') { camera.position.set(BETON_AT.x + 1.5, 1.58, BETON_AT.z + 4.5); yaw = 0.2; }
    else if (level === 'smoke') { camera.position.set(BAC.cx, 1.58, BAC.cz + BAC.half + 8); yaw = 0; }
    else {
      // Îles : on se pose là où l'on regarde, sinon sous la caméra.
      camera.getWorldDirection(_wT);
      let h = walkRay(camera.position, _wT, 3000);
      if (!h) { _wO.copy(camera.position).setY(camera.position.y + 300); h = walkRay(_wO, _wD.set(0, -1, 0), 3000); }
      if (!h) { flashNote('Visez une île, puis T pour y descendre'); return; }
      // Une falaise visée de côté : on se pose sur le dessus de cette île,
      // près de son centre, plutôt que contre la paroi.
      const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : null;
      if (!n || n.y < 0.6) {
        const box = new THREE.Box3().setFromObject(h.object);
        const c = box.getCenter(new THREE.Vector3());
        const top = walkRay(_wO.set(c.x, box.max.y + 5, c.z), _wD.set(0, -1, 0), box.max.y - box.min.y + 10);
        if (top) h = top;
      }
      camera.position.copy(h.point).setY(h.point.y + 1.58 + 0.3);
      godMode = false; islesForcedGod = false;
    }
    walkSpawn.copy(camera.position);
    verticalVelocity = 0; grounded = false; _walkVel.set(0, 0, 0);
    walkMode = true;
    bacControls.enabled = false; betonControls.enabled = false;
    betonPanel.show(false);
    try { renderer.domElement.requestPointerLock?.()?.catch?.(() => {}); } catch { /* geste requis : un clic suffira */ }
    flashNote('MARCHE · ZQSD, Espace sauter, Maj courir · T pour revenir');
  } else {
    walkMode = false;
    if (avatar.placed) avatar.remove();
    if (level === 'beton') { betonControls.enabled = true; craft.setActive(false); }
    if (level === 'smoke') bacControls.enabled = true;
    if (level === 'isles') { godMode = true; islesForcedGod = true; }
    if (freeMouse()) { devMenuSuppress = performance.now(); document.exitPointerLock?.(); }
    flashNote(level === 'isles' ? 'Vol libre · F2 pour l\'éditeur' : 'Caméra du domaine');
  }
}
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyT' || e.repeat || !started || inRoom() || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (WALK_LEVELS.includes(level)) setWalk(!walkMode);
});

await bootYield();
const WALK = {
  corridorHalf: ENTRY.x1 - 0.3,
  corridorZMin: ENTRY.z0 + 0.4,
  bridgeHalf: 1.85,
  bridgeZMin: -5.06,
  bridgeZMax: -3.7,
  // The whole marble floor up to the canal edge is walkable…
  floorHalf: CHANNEL.ix1 - 0.3,
  floorZMin: CHANNEL.iz0 + 0.07,
  floorZMax: CHANNEL.iz1 - 0.4,
  // …except the moss islands, which you walk around.
  islandMargin: 0.25,
};
// Ground height in the hall: moss relief on the islands, the canal bed in
// the water (except on the bridges), marble elsewhere.
function hallGround(x, z) {
  if (level === 'atelier') return { y: 0, surface: 'stone' };
  { const r = roomOf(x, z, 0.3); if (r) { const h = r.mossH ? r.mossH(x, z) : 0; return h > 0.012 ? { y: h, surface: 'moss' } : { y: 0, surface: 'stone' }; } } // les salles
  const ax = Math.abs(x);
  if (z > CORR.z0 && z < CORR.z1 && ax > CHANNEL.ix1 - 0.1) return { y: ax <= HALL.x ? 0.07 : 0, surface: 'stone' };
  if (z <= HALL.doorZ - 0.6) return x > ENTRY.chX0 ? { y: CANAL_BED_Y + 0.04, surface: 'water' } : { y: 0, surface: 'stone' };
  // Bridge decks first: exactly where the concrete is, you stand on it.
  // (5 cm de tolérance : la fente entre les deux tabliers d'un pont se franchit)
  for (const [a0, a1, b0, b1, top] of BRIDGE_DECKS) if (x >= a0 - 0.05 && x <= a1 + 0.05 && z >= b0 - 0.05 && z <= b1 + 0.05) return { y: top, surface: 'stone' };
  // Beyond the glass: the terrace slab (with the moss lounge on it).
  if (z > HALL.north + 0.05) {
    const ht = loungeHeight(x, z);
    return ht > 0.015 ? { y: ROCK_BASE_Y + ht, surface: 'moss' } : { y: 0, surface: 'stone' };
  }
  const inCanal = ((ax > CHANNEL.ix1 || z < CHANNEL.iz0 || z > CHANNEL.iz1) || inCross(x, z)) && z > HALL.doorZ;
  if (inCanal) return { y: CANAL_BED_Y + 0.04, surface: 'water' };
  const h = loungeHeight(x, z);
  if (h > 0.015) return { y: ROCK_BASE_Y + h, surface: 'moss' };
  for (const [a0, a1, b0, b1] of MOSS_PADS) if (x > a0 && x < a1 && z > b0 && z < b1) return { y: 0.02, surface: 'moss' };
  return { y: 0, surface: 'stone' };
}
// Distance from (x, z) to the pivoting door leaf (a segment through the pivot).
function doorLeafDist(x, z) {
  const a = door.angle, px = DOOR_PIVOT_X, pz = HALL.north + 0.24;
  // Leaf ends relative to the pivot: −0.75·W (terrace side) … +0.25·W (hall side).
  const c = Math.cos(a), s = -Math.sin(a);
  const ax0 = px - 0.75 * DOOR_LEAF_W * c, az0 = pz - 0.75 * DOOR_LEAF_W * s;
  const ax1 = px + 0.25 * DOOR_LEAF_W * c, az1 = pz + 0.25 * DOOR_LEAF_W * s;
  const dx = ax1 - ax0, dz = az1 - az0;
  const u = Math.max(0, Math.min(1, ((x - ax0) * dx + (z - az0) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - (ax0 + u * dx), z - (az0 + u * dz));
}
// Walls, glass and solid things only. Heights (canal edges, bridges, moss,
// bench, sofa…) are handled by the step rule in the movement code, so you
// can walk, wade and climb everywhere. 'free' ignores the door leaf and
// furniture (used to get out if something ends up on top of you).
function walkGround(x, z) {
  if (walkMode && level !== 'smoke') return domainGround(x, z);
  if (level === 'smoke') return { y: 0, surface: 'stone' };
  let g = hallGround(x, z);
  if (level === 'hall') for (const [a0, a1, b0, b1, top] of HALL_OBSTACLES)
    if (top !== undefined && top > g.y && x > a0 && x < a1 && z > b0 && z < b1) g = { y: top, surface: 'stone' };
  return g;
}
function canOccupy(x, z, free = false) {
  if (walkMode && level !== 'smoke') return domainOccupy(x, z);
  if (level === 'smoke') return Math.abs(x) < 44 && Math.abs(z - 9) < 44;
  if (!free && builder.blocked(x, z, inRoom() ? camera.position.y - 1.58 : 0)) return false;
  if (level === 'atelier') return x > ROOM_LO.x && x < ROOM_HI.x && z > ROOM_LO.z && z < ROOM_HI.z;
  if (!free && door.angle > 0.05 && Math.abs(z - HALL.north) < DOOR_LEAF_W + 0.5 && doorLeafDist(x, z) < 0.32) return false;
  if (z > CORR.z0 + 0.3 && z < CORR.z1 - CORR.stream - 0.35 && Math.abs(x) > HALL.x - 0.4 && Math.abs(x) < HALL.x + HALL.wallT + CORR.len + 0.8) return true;
  // Salle papier : tout l'intérieur, sauf les présentoirs.
  for (const r of ROOMS) if (x > r.X0 + 0.3 && x < r.X1 - 0.3 && z > r.Z0 + 0.3 && z < r.Z1 - 0.3) return free || !r.stands.some(([a0, a1, b0, b1]) => x > a0 && x < a1 && z > b0 && z < b1);
  if (z <= HALL.doorZ) return Math.abs(x) <= WALK.corridorHalf && z >= WALK.corridorZMin && !(x < ENTRY.x0 + (z > -13.55 && z < -11.35 ? 1.35 : 0.85) && z > -14.4 && z < -10.4); // (banc, caillebotis et chaussons)
  const onBridge = Math.abs(x) <= WALK.bridgeHalf && z >= WALK.bridgeZMin && z <= WALK.bridgeZMax;
  const ax = Math.abs(x);
  const m = WALK.islandMargin;
  const inIsland = ax > PATH_HALF - m && ax < ISLAND.x1 + m && z > ISLAND.z0 - m && z < ISLAND.z1 + m;
  // The whole interior is walkable now: marble, moss islands, and the canal
  // itself (you wade in it), right up to the walls and the glass.
  // L'eau des canaux ne se traverse plus : on passe par les ponts (devant
  // chaque œuvre, à l'entrée).
  const onFloor = ax <= HALL.x - 0.3 && z >= HALL.doorZ + 0.3 && z <= HALL.north - 0.1
    && (free || hallGround(x, z).surface !== 'water')
    && (free || !HALL_OBSTACLES.some(([a0, a1, b0, b1, top]) => top === undefined && x > a0 && x < a1 && z > b0 && z < b1));
  // Through the open sliding door and out onto the balcony.
  const onDoor = door.angle > DOOR_OPEN_ANGLE * 0.35 && ax <= DOOR_HALF - 0.3 && z >= WALK.floorZMax - 0.2 && z <= BAL.z0 + 0.2
    ;
  const col = TERRACE.column;
  const onBalcony = ax <= BAL.halfW - 0.4 && z >= BAL.z0 - 0.05 && z <= TERRACE.walkZMax
    && (!col || Math.hypot(x - col.x, z - col.z) > col.r + 0.35);
  // Le passage au milieu du bassin, puis l'extension.
  const onExt = x > BAL_EXT.x0 + 0.35 && x < BAL_EXT.x1 - 0.35 && z > TERRACE.walkZMax - 0.5 && z < BAL_EXT.z1 - 0.35;
  return onBridge || onFloor || onDoor || onBalcony || onExt;
}

await bootYield();
let lastLook = 0; // dernier geste du regard (souris, doigt) : le regard guidé s'efface devant lui
let yaw = Math.PI, pitch = 0, verticalVelocity = 0, grounded = true, started = false, activeWork = null;
// What's underfoot in the hall: 'stone' (marble/concrete), 'moss', 'water'.
await bootYield();
let playerSurface = 'stone', playerInWater = false, playerSpeed = 0, _prevStepX = 0, _prevStepZ = 0;
await bootYield();
const keys = {};
await bootYield();
const movement = { x: 0, y: 0 };
await bootYield();
const hint = document.querySelector('#hint');
await bootYield();
const panel = document.querySelector('#artPanel');
await bootYield();
const move = new THREE.Vector2();
await bootYield();
const _fishPos = new THREE.Vector3();
await bootYield();
const _godVel = new THREE.Vector3(), _godWant = new THREE.Vector3(); // vol libre
const _walkVel = new THREE.Vector3(), _walkWant = new THREE.Vector3(); // marche
let joyRun = false; // téléphone : joystick poussé au bout un moment → on presse le pas
// Balancement de la marche, appliqué seulement le temps du rendu (la
// position « physique » de la caméra n'est jamais touchée) : une ondulation
// verticale au rythme des pas, un roulis très léger d'un pied sur l'autre,
// qui naissent et s'effacent en douceur ; un petit tassement à l'atterrissage.
const camBob = { phase: 0, amp: 0, land: 0, landV: 0, y: 0, roll: 0 };
function applyCamBob(dt) {
  if (tpActive || godMode || seated || !started || freeMouse() || (viewSt.on && !viewSt.fp && viewSt.f < 0.98)) { camBob.amp = 0; return false; }
  const sp = grounded ? Math.min(1.6, playerSpeed / 3.7) : 0;
  camBob.amp += (sp - camBob.amp) * Math.min(1, dt * 5);
  camBob.phase += dt * (5.6 + 2.2 * Math.min(1, playerSpeed / 5)) * Math.min(1, camBob.amp * 3);
  // Atterrissage : un ressort amorti qui ramène le tassement à zéro.
  camBob.landV += (-camBob.land * 90 - camBob.landV * 13) * dt;
  camBob.land += camBob.landV * dt;
  const a = camBob.amp;
  camBob.y = (Math.abs(Math.sin(camBob.phase)) - 0.5) * 0.045 * a - camBob.land;
  camBob.roll = Math.sin(camBob.phase) * 0.006 * a;
  camera.position.y += camBob.y;
  camera.rotation.z += camBob.roll;
  return true;
}
function unapplyCamBob() { camera.position.y -= camBob.y; camera.rotation.z -= camBob.roll; }
await bootYield();
const _fishAhead = new THREE.Vector3();
await bootYield();
const _fishPerp = new THREE.Vector3();
await bootYield();
const _fishQ = new THREE.Quaternion();

let entering = false;
function enter(fadeDelay = 0) {
  showLoader();
  if (!bootDone) { bootWaiters.push(() => enter(fadeDelay)); return; }
  if (entering) return;
  entering = true;
  // On entre dans la galerie à l'aube : le jour se lève.
  worldClock.state.hour = DAWN_HOUR;
  if (!loopOn) {
    loopOn = true;
    clock.getDelta(); // pas de saut de temps après la préparation
    animate(); // la galerie tourne déjà sous l'écran de chargement
  }
  calibrate().then(reveal);
}
// Durée médiane d'une image (ms) sur une fenêtre de temps.
function frameMs(ms) {
  return new Promise((res) => {
    const ts = [], t0 = performance.now();
    const f = (t) => { ts.push(t); if (t - t0 < ms || ts.length < 4) requestAnimationFrame(f); else { const d = []; for (let i = 1; i < ts.length; i++) d.push(ts[i] - ts[i - 1]); d.sort((x, y) => x - y); res(d[d.length >> 1]); } };
    requestAnimationFrame(f);
  });
}
// Réglage automatique, sous l'écran de chargement : quelques vraies images de
// la galerie, chronométrées. Trop lent (< 25 i/s) → résolution au plus bas ;
// toujours trop lent → un cran de qualité en dessous (retenu, rechargement
// direct sans accueil) ; déjà au plus bas → mode secours (petite résolution,
// ombres espacées), retenu aussi. Chaque appareil finit par avoir une
// galerie qui tourne, sans réglage à faire.
const QUALITY_FROM_URL = !PUBLIC && QUALITIES.includes(new URLSearchParams(location.search).get('q'));
async function calibrate() {
  // Les œuvres doivent être là (au plus 20 s d'attente).
  setLoad(0.88, 'Arrivée des œuvres');
  await Promise.race([Promise.all([...artLoads, ...PROP_LOADS]), new Promise((r) => setTimeout(r, 20000))]);
  if (!roomGroups.length) groupRooms();
  ldBar.style.transition = ''; ldPct.style.opacity = '';
  setLoad(0.9, 'Réglage pour votre écran');
  await frameMs(250); // premières images : les dernières compilations
  if (QUALITY_FROM_URL) return;
  // Déjà mesuré fluide sur cet appareil, à cette qualité : pas de nouvelle
  // mesure (les visites suivantes entrent plus vite).
  let okBefore = null; try { okBefore = localStorage.getItem('inga-calib-ok'); } catch { /* stockage indisponible */ }
  if (okBefore === QUALITY) return;
  // ANALYSE DE L'APPAREIL : on mesure le temps d'une image à la résolution
  // la plus haute permise, puis on vise ~55 images/s. Le coût d'une image
  // suit à peu près le nombre de pixels (résolution²) : la bonne résolution
  // se déduit de la mesure, on l'applique, on vérifie (deux essais au plus).
  // Le téléphone garde ainsi la plus haute netteté qu'il peut tenir fluide.
  const BUDGET = 18.5; // ms (~55 i/s ; un écran 60 Hz plafonne à 16,7)
  const cap = Math.min(devicePixelRatio, Q.maxScale);
  setRenderScale(cap);
  let med = await frameMs(450);
  for (let k = 0; k < 2 && med > BUDGET * 1.15 && renderScale > Q.minScale + 0.01; k++) {
    setRenderScale(Math.max(Q.minScale, Math.min(cap, renderScale * Math.sqrt(BUDGET / med) * 0.95)));
    setLoad(0.93 + k * 0.02);
    med = await frameMs(450);
  }
  setLoad(0.95);
  try { localStorage.setItem('inga-calib-scale-' + QUALITY, renderScale.toFixed(3)); } catch { /* quota */ }
  if (med <= 40) { try { localStorage.setItem('inga-calib-ok', QUALITY); } catch { /* quota */ } return; }
  const i = QUALITIES.indexOf(QUALITY);
  if (i > 0) {
    try { localStorage.setItem('inga-quality-auto', QUALITIES[i - 1]); sessionStorage.setItem('inga-enter', '1'); } catch { /* stockage indisponible */ }
    setLoad(0.97, 'Adaptation à votre appareil');
    location.reload();
    await new Promise(() => {}); // la page se recharge
  }
  // Déjà en LÉGER : mode secours, retenu pour la prochaine visite.
  try { localStorage.setItem('inga-safe', '1'); } catch { /* quota */ }
  applySafeMode();
}
function applySafeMode() {
  Q.minScale = 0.3; Q.maxScale = 0.5; Q.shadowEvery = 6;
  renderScale = 0.4;
  renderer.setPixelRatio(renderScale);
  composer.setPixelRatio(renderScale);
}
// Après l'arrivée : prépare les programmes des îles un objet par image (on
// force la liaison du programme tout de suite, pour qu'aucune image n'en
// prenne plusieurs), puis les montre.
function warmIslesLater() {
  if (isles.root.userData.warmed) return;
  const objs = [];
  isles.root.traverse((o) => { if (o.material) objs.push(o); });
  const gl = renderer.getContext(), seen = new Set();
  let i = 0;
  const step = () => {
    const prevRT = renderer.getRenderTarget();
    renderer.setRenderTarget(composer.readBuffer);
    const t0 = performance.now();
    while (i < objs.length && performance.now() - t0 < 12) {
      const o = objs[i++];
      const wasVis = o.visible; o.visible = true;
      try { renderer.compile(o, camera, scene); } catch { /* au premier rendu */ }
      o.visible = wasVis;
      for (const m of [].concat(o.material)) {
        const pr = renderer.properties.get(m).currentProgram;
        if (pr && !seen.has(pr)) { seen.add(pr); gl.getProgramParameter(pr.program, gl.LINK_STATUS); break; }
      }
    }
    renderer.setRenderTarget(prevRT);
    if (i < objs.length) requestAnimationFrame(step);
    else { isles.root.userData.warmed = true; isles.root.visible = true; }
  };
  requestAnimationFrame(step);
}
function reveal() {
  setTimeout(warmIslesLater, 600);
  setLoad(1, 'Bienvenue');
  const intro = document.querySelector('#intro');
  setTimeout(() => intro.classList.add('leaving'), 250);
  setTimeout(() => { intro.style.display = 'none'; }, 950);
  started = true;
  // Each dev resumes in the level they were working on (menu Échap).
  if (!PUBLIC) try {
    const sl = localStorage.getItem('inga-level');
    // La ville est lourde : on n'y revient jamais automatiquement au chargement.
    if ((sl === 'smoke' || sl === 'atelier' || sl === 'isles') && sl !== level) setLevel(sl);
  } catch { /* stockage indisponible */ }
  // Le geste du visiteur est peut-être trop ancien : refusé, le clic suivant verrouille.
  if (!freeMouse() && matchMedia('(pointer:fine)').matches) { try { renderer.domElement.requestPointerLock?.()?.catch?.(() => {}); } catch { /* geste requis */ } }
}

document.querySelector('#close').onclick = () => { panel.style.display = 'none'; };
document.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  // Pas encore de souris verrouillée (geste d'entrée trop ancien, retour de
  // menu…) : la première touche de jeu la prend, sans clic.
  if (started && !e.repeat && !document.pointerLockElement && !lockRefused && !freeMouse() && !/^(Escape|Tab|F\d+|Meta|Alt|Control)/.test(e.code) && !typingIn(e) && matchMedia('(pointer:fine)').matches && panel.style.display !== 'block') {
    try { renderer.domElement.requestPointerLock?.()?.catch?.(() => {}); } catch { /* refusé */ }
  }
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.code === 'KeyE' && !e.repeat) { if (panel.style.display === 'block') panel.style.display = 'none'; else pressPrompt(); }
  if (e.code === 'Escape') panel.style.display = 'none';
  if (e.code === 'Space') jump();
  if (e.code === 'F2' && !e.repeat && started) { e.preventDefault(); toggleEditor(); }
  if (e.code === 'KeyG' && !e.repeat && !(e.target instanceof HTMLInputElement)) {
    godMode = !godMode;
    verticalVelocity = 0;
  }
});
document.addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (e.code === 'KeyE') releasePrompt(true);
});
renderer.domElement.addEventListener('click', () => {
  if (started && !freeMouse() && matchMedia('(pointer:fine)').matches && !panel.matches(':hover')) {
    try { renderer.domElement.requestPointerLock?.()?.catch?.(() => { lockRefused = true; }); } catch { lockRefused = true; }
    // Refus silencieux (certains aperçus intégrés) : pas de verrou après un instant.
    setTimeout(() => { if (!document.pointerLockElement && started && !freeMouse()) lockRefused = true; }, 400);
  }
});
// ---- Sensibilité de la souris (ordinateur) ----
// Un petit rond discret en bas à droite (seulement avec une souris) : au
// survol, il s'ouvre sur une fine glissière à cinq crans. Retenu par le
// navigateur. (La souris verrouillée, on y accède avec Échap.)
const SENS_STEPS = [0.45, 0.7, 1, 1.4, 1.9];
let mouseSens = 1;
try { const v = parseFloat(localStorage.getItem('inga-mouse-sens')); if (v > 0.2 && v < 3) mouseSens = v; } catch { /* stockage indisponible */ }
{
  const el = document.createElement('div');
  el.id = 'sens';
  el.innerHTML = '<span class="sens-ico" aria-hidden="true"><i></i></span><label>Souris<input type="range" min="0" max="4" step="1" aria-label="Sensibilité de la souris"></label><label>Champ<input type="range" min="0" max="4" step="1" aria-label="Champ de vision"></label>';
  document.querySelector('#hud').appendChild(el);
  const [r, rf] = el.querySelectorAll('input');
  const near = (arr, v) => String(arr.reduce((b, x, i) => (Math.abs(x - v) < Math.abs(arr[b] - v) ? i : b), 2));
  r.value = near(SENS_STEPS, mouseSens);
  r.addEventListener('input', () => { mouseSens = SENS_STEPS[+r.value]; try { localStorage.setItem('inga-mouse-sens', String(mouseSens)); } catch { /* quota */ } });
  rf.value = near(FOV_STEPS, POV_HFOV);
  rf.addEventListener('input', () => { POV_HFOV = FOV_STEPS[+rf.value]; updateCamFov(level); try { localStorage.setItem('inga-fov', String(POV_HFOV)); } catch { /* quota */ } });
  // Ne pas reprendre la souris en cliquant sur la glissière.
  for (const t of ['pointerdown', 'click', 'mousedown']) el.addEventListener(t, (e) => e.stopPropagation());
}
document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement === renderer.domElement) {
    yaw -= e.movementX * 0.0021 * mouseSens;
    lastLook = performance.now();
    pitch = Math.max(-1.35, Math.min(1.35, pitch - e.movementY * 0.0021 * mouseSens));
  }
});
// ---- Regard sans verrouillage de la souris ----
// Certains navigateurs refusent de verrouiller la souris (aperçu intégré de
// VS Code, pages dans un cadre…) : la souris sortait du cadre et l'on ne
// pouvait pas se retourner. Dans ce cas : clic gauche maintenu + glisser pour
// regarder (la page suit la souris même hors du cadre tant que le bouton est
// tenu), et au bord du cadre, la vue continue de tourner de ce côté.
await bootYield();
let lockRefused = false;
await bootYield();
const mouseLook = { id: null, x: 0, edge: 0 };
document.addEventListener('pointerlockerror', () => { lockRefused = true; });
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'mouse' || e.button !== 0 || !started || freeMouse() || document.pointerLockElement) return;
  if (!lockRefused && !inFrame()) return; // le verrouillage normal s'en charge
  mouseLook.id = e.pointerId; mouseLook.x = e.clientX;
  renderer.domElement.setPointerCapture(e.pointerId);
  renderer.domElement.style.cursor = 'grabbing';
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (e.pointerId !== mouseLook.id || document.pointerLockElement) return;
  yaw -= e.movementX * 0.0032 * mouseSens;
  lastLook = performance.now();
  pitch = Math.max(-1.35, Math.min(1.35, pitch - e.movementY * 0.0032 * mouseSens));
  mouseLook.x = e.clientX;
});
await bootYield();
for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) renderer.domElement.addEventListener(t, (e) => {
  if (e.pointerId !== mouseLook.id) return;
  mouseLook.id = null; mouseLook.edge = 0;
  renderer.domElement.style.cursor = '';
});
function inFrame() { try { return window.self !== window.top; } catch { return true; } }
// Chaque image : au bord du cadre (ou au-delà), bouton tenu, la vue tourne.
function mouseEdgeTurn(dt) {
  if (mouseLook.id === null || document.pointerLockElement) return;
  const W = innerWidth, m = Math.max(28, W * 0.05);
  const want = mouseLook.x < m ? 1 : mouseLook.x > W - m ? -1 : 0;
  mouseLook.edge += (want - mouseLook.edge) * Math.min(1, dt * 6);
  yaw += mouseLook.edge * 2.4 * dt;
  if (mouseLook.edge) lastLook = performance.now();
}
// ---- Manette (Xbox, PlayStation, Switch… : disposition « standard ») ----
// Stick gauche : marcher (enfoncé ou gâchette droite : courir) ; stick
// droit : regarder (courbe douce : précis au centre, vif en butée) ; A/✕ :
// sauter ; X/□ : interagir (porte, œuvre, banc) ; B/○ : fermer ; Y/△ :
// l'antenne (troisième personne). La sensibilité suit celle de la souris.
const pad = { x: 0, y: 0, run: false, prev: [] };
function padStick(x, y) {
  const m = Math.hypot(x, y);
  if (m < 0.16) return [0, 0];
  const k = Math.pow(Math.min(1, (m - 0.16) / 0.8), 1.7) / m;
  return [x * k, y * k];
}
function gamepadStep(dt) {
  let g = null;
  try { for (const q of navigator.getGamepads?.() || []) if (q && q.connected) { g = q; break; } } catch { /* refusé (iframe) */ }
  if (!g) { pad.x = pad.y = 0; pad.run = false; return; }
  const ax = g.axes, B = (i) => !!g.buttons[i]?.pressed, edge = (i) => B(i) && !pad.prev[i];
  const [mx, my] = padStick(ax[0] || 0, ax[1] || 0);
  pad.x = mx; pad.y = -my;
  const [lx, ly] = padStick(ax[2] || 0, ax[3] || 0);
  if (lx || ly) {
    yaw -= lx * 3.1 * mouseSens * dt;
    pitch = Math.max(-1.35, Math.min(1.35, pitch - ly * 2.2 * mouseSens * dt));
    lastLook = performance.now();
  }
  pad.run = B(10) || (g.buttons[7]?.value || 0) > 0.45;
  if (started && !editor.isOpen) {
    if (edge(0)) jump();
    if (edge(2)) { if (panel.style.display === 'block') panel.style.display = 'none'; else pressPrompt(); }
    if (!B(2) && pad.prev[2]) releasePrompt(true);
    if (edge(1)) panel.style.display = 'none';
    if (edge(3) && inRoom()) { thirdPerson = !thirdPerson; try { localStorage.setItem('inga-pov-antenne', thirdPerson ? '1' : '0'); } catch { /* quota */ } }
  }
  pad.prev = g.buttons.map((b) => b.pressed);
}
await bootYield();
// ---- S'asseoir sur un banc ----
await bootYield();
let seated = null; // { seat, px, pz }
function nearestSeat() {
  let best = null, bd = 1.5;
  for (const S of SEATS) {
    const h = S.len / 2 - 0.3;
    const px = S.alongX ? Math.min(S.x + h, Math.max(S.x - h, camera.position.x)) : S.x;
    const pz = S.alongX ? S.z : Math.min(S.z + h, Math.max(S.z - h, camera.position.z));
    const d = Math.hypot(camera.position.x - px, camera.position.z - pz);
    if (d < bd && Math.abs(camera.position.y - 1.58 - S.floor) < 0.8) { bd = d; best = { seat: S, px, pz }; }
  }
  return best;
}
function sitDown(ns) {
  const S = ns.seat;
  seated = ns;
  camera.position.set(ns.px + S.face.x * 0.08, S.top + 0.72, ns.pz + S.face.y * 0.08);
  yaw = Math.atan2(-S.face.x, -S.face.y); pitch = -0.04;
  verticalVelocity = 0; _walkVel.set(0, 0, 0);
  if (avatar.ready) { avatar.play('Sitting_Enter'); tpAnim = 'Sitting_Enter'; tpActUntil = performance.now() + 1100; }
  flashNote('Assis · E ou un pas pour se lever');
}
function standUp() {
  if (!seated) return;
  const S = seated.seat;
  camera.position.set(seated.px + S.face.x * 0.8, S.floor + 1.58, seated.pz + S.face.y * 0.8);
  seated = null;
  if (avatar.ready) { avatar.play('Sitting_Exit'); tpAnim = 'Sitting_Exit'; tpActUntil = performance.now() + 900; }
}
// God mode: free flight, no collision, no gravity. Space/C climb and dive.
await bootYield();
let godMode = false;
// Saut « plume » : on monte franchement (~1,9 m), puis on redescend
// doucement, en planant (voir la gravité dans la marche).
await bootYield();
const JUMP_V = 6.0, FLOAT_FALL = 1.9;
await bootYield();
let jumpFloat = false;
function jump() { if (seated) { standUp(); return; } if (godMode || !grounded || !started) return; verticalVelocity = JUMP_V; grounded = false; jumpFloat = true; }
document.querySelector('#jump').addEventListener('pointerdown', (e) => { e.preventDefault(); jump(); });
await bootYield();
// ---- Téléphone : joystick sous le pouce, caméra qui suit -------------------
// Une seule commande, d'une main : le joystick apparaît là où le pouce se
// pose, n'importe où sur l'écran (au repos il attend en bas). Avant /
// arrière : marcher ; gauche / droite : la vue tourne dans cette direction.
// La caméra est entièrement automatique : pas de regard libre au doigt, le
// regard reste à l'horizontale.
await bootYield();
const TOUCH_UI = isCoarse;
await bootYield();
const joy = document.querySelector('#joystick');
await bootYield();
const knob = document.querySelector('#knob');
await bootYield();
const JOY_R = 44; // course du plot (px)
const JOY_DEAD = 0.1; // zone morte : le pouce posé ne fait pas dériver
let joyId = null, joyCx = 0, joyCy = 0, joyT0 = 0, joyMaxD = 0, joyEdge = 0, turnVel = 0;
await bootYield();
const joyTarget = { x: 0, y: 0 };
function joyPlace(x, y) {
  joyCx = x; joyCy = y;
  joy.style.left = x + "px";
  joy.style.top = y + "px";
}
function joyStart(e) {
  joyId = e.pointerId;
  joyT0 = performance.now(); joyMaxD = 0;
  joy.classList.add("active");
  // Posé sur le joystick au repos : il reste en place ; ailleurs, il vient sous le pouce.
  if (e.currentTarget === joy) { const r = joy.getBoundingClientRect(); joyPlace(r.left + r.width / 2, r.top + r.height / 2); }
  else joyPlace(e.clientX, e.clientY);
  joyUpdate(e);
}
function joyUpdate(e) {
  let dx = e.clientX - joyCx, dy = e.clientY - joyCy;
  const len = Math.hypot(dx, dy);
  joyMaxD = Math.max(joyMaxD, len);
  // Le joystick suit le pouce s'il dépasse franchement le bord (on ne
  // « perd » jamais la commande en glissant trop loin).
  if (len > JOY_R * 1.6) { const k = (len - JOY_R * 1.6) / len; joyPlace(joyCx + dx * k, joyCy + dy * k); dx -= dx * k; dy -= dy * k; }
  const L = Math.hypot(dx, dy), m = Math.min(1, L / JOY_R);
  // Réponse progressive : fine près du centre, pleine au bord.
  const r = m < JOY_DEAD ? 0 : Math.pow((m - JOY_DEAD) / (1 - JOY_DEAD), 1.35);
  const ux = L ? dx / L : 0, uy = L ? dy / L : 0;
  joyTarget.x = ux * r;
  joyTarget.y = -uy * r;
  knob.style.transform = `translate(calc(-50% + ${ux * m * JOY_R}px), calc(-50% + ${uy * m * JOY_R}px))`;
  joy.style.setProperty("--dir", Math.atan2(ux, -uy) + "rad");
  joy.style.setProperty("--mag", r.toFixed(3));
}
function resetJoy(e) {
  if (e && e.pointerId !== joyId) return;
  // Un toucher bref, sans glisser : on saute.
  if (e && e.type === "pointerup" && performance.now() - joyT0 < 230 && joyMaxD < 12) jump();
  joyId = null;
  joyTarget.x = joyTarget.y = 0;
  joyEdge = 0;
  if (joyRun) { joyRun = false; joy.classList.remove("run"); }
  knob.style.transform = "";
  joy.style.setProperty("--mag", 0);
  joy.classList.remove("active");
  joy.style.left = joy.style.top = "";
}
joy.addEventListener("pointerdown", (e) => { e.preventDefault(); joy.setPointerCapture(e.pointerId); joyStart(e); });
joy.addEventListener("pointermove", (e) => { if (e.pointerId === joyId) joyUpdate(e); });
joy.addEventListener("pointerup", resetJoy);
joy.addEventListener("pointercancel", resetJoy);
renderer.domElement.addEventListener("pointerdown", (e) => {
  if (e.pointerType !== "touch" || joyId !== null) return;
  renderer.domElement.setPointerCapture(e.pointerId);
  joyStart(e);
  document.querySelector("#looknote")?.classList.add("gone"); // compris : l'aide s'efface
});
renderer.domElement.addEventListener("pointermove", (e) => {
  if (e.pointerId === joyId) joyUpdate(e);
});
await bootYield();
for (const t of ["pointerup", "pointercancel"]) renderer.domElement.addEventListener(t, (e) => {
  if (e.pointerId === joyId) resetJoy(e);
});
// Caméra automatique (téléphone) : appelée à chaque image avant la marche.
function touchCamera(dt) {
  if (!TOUCH_UI || !started || godMode || editor.isOpen) return;
  // Le mouvement suit le pouce avec une ombre de retard : départs et arrêts
  // coulés, pas de saccade quand le doigt tremble.
  const k = 1 - Math.exp(-dt / 0.07);
  movement.x += (joyTarget.x - movement.x) * k;
  movement.y += (joyTarget.y - movement.y) * k;
  // Poussé tout au bout vers l'avant un instant : on presse le pas.
  const fwdEdge = joyId !== null && joyTarget.y > 0.85;
  joyEdge = fwdEdge ? joyEdge + dt : 0;
  if (!joyRun && joyEdge > 0.55) { joyRun = true; joy.classList.add("run"); navigator.vibrate?.(8); }
  else if (joyRun && !fwdEdge) { joyRun = false; joy.classList.remove("run"); }
  // Gauche / droite tourne la vue, avec de l'inertie (on entre et on sort
  // du virage en douceur) ; un peu plus vite quand on pousse franchement.
  const ax = Math.abs(movement.x);
  const want = ax > 0.12 ? Math.sign(movement.x) * Math.pow((ax - 0.12) / 0.88, 1.2) * 2.3 : 0;
  turnVel += (want - turnVel) * (1 - Math.exp(-dt / 0.12));
  yaw -= turnVel * dt;
  if (Math.abs(turnVel) > 0.05) lastLook = performance.now();
  pitch += (-0.05 - pitch) * Math.min(1, dt * 1.5); // regard à l'horizontale
}
function interact() {
  if (seated) { standUp(); return; }
  if (nearDialNow()) return; // la boule se tient (maintenir), elle ne se clique pas
  if (level === 'hall') { const ns = nearestSeat(); if (ns) { sitDown(ns); return; } }
  if (level === 'hall' && camera.position.distanceTo(door.pos) < 3.4) {
    door.open = !door.open;
    doorRub();
    return;
  }
  if (level === 'hall' && camera.position.distanceTo(winMesh.position) < 2.4) {
    CH.poke();
    return;
  }
  if (!activeWork) return;
  document.querySelector('#artTitle').textContent = activeWork.name;
  document.querySelector('#artText').textContent = activeWork.desc;
  document.querySelector('#artMeta').textContent = activeWork.meta || '';
  // La fiche s'ouvre sans libérer la souris : on continue de regarder et de
  // marcher ; elle se referme d'elle-même dès qu'on s'éloigne (ou avec E).
  panel.style.display = 'block';
  panelAt.copy(camera.position);
}

// Interaction prompt feel: holding E (or a finger on the prompt) contracts
// it slightly; releasing triggers the action with a soft click.
await bootYield();
let promptHeld = false;
await bootYield();
const nearDoorNow = () => level === 'hall' && camera.position.distanceTo(door.pos) < 3.4;
function pressPrompt() {
  if (!hint.classList.contains('visible')) return;
  promptHeld = true;
  hint.classList.add('pressed');
  if (!nearDoorNow()) uiClick(0.35);
}
function releasePrompt(fire) {
  if (!promptHeld) return;
  promptHeld = false;
  hint.classList.remove('pressed');
  if (fire && hint.classList.contains('visible')) {
    if (!nearDoorNow()) uiClick(1);
    interact();
  }
}
// Soft UI click synthesised on the fly: a short muted tick (filtered noise)
// over a low, quickly damped "tock". Its own tiny audio context, so it works
// whether or not the ambient sound is switched on.
await bootYield();
let uiCtx = null;
// Concrete cracking: a few dry crackles, one sharp snap, a short gritty
// rumble of falling grains and a dull low thud. Synthesised on the fly.
// Air through the crack (the game-UI "wind through a fissure" idea):
// filtered noise that is born when you grab the arrow, swells and opens up
// (higher, brighter, a faint whistle) as the fissure grows, and exhales
// softly when the gallery opens. No impact, no crunch.
await bootYield();
const windRush = (() => {
  let src = null, bp = null, whistle = null, wg = null, g = null;
  const ctx = () => { if (!uiCtx) uiCtx = new (window.AudioContext || window.webkitAudioContext)(); if (uiCtx.state === 'suspended') uiCtx.resume(); return uiCtx; };
  return {
    start() {
      try {
        const c = ctx();
        if (src) return;
        const n = c.sampleRate * 3, b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
        let lp = 0;
        for (let i = 0; i < n; i++) { lp += 0.25 * ((Math.random() * 2 - 1) - lp); d[i] = lp; }
        src = c.createBufferSource(); src.buffer = b; src.loop = true;
        bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 320; bp.Q.value = 1.2;
        const soft = c.createBiquadFilter(); soft.type = 'lowpass'; soft.frequency.value = 1400;
        whistle = c.createBiquadFilter(); whistle.type = 'bandpass'; whistle.frequency.value = 900; whistle.Q.value = 18;
        wg = c.createGain(); wg.gain.value = 0;
        g = c.createGain(); g.gain.value = 0;
        src.connect(bp).connect(soft).connect(g).connect(c.destination);
        src.connect(whistle).connect(wg).connect(c.destination);
        src.start();
        g.gain.setTargetAtTime(0.007, c.currentTime, 0.25);
      } catch (e) { /* audio indisponible */ }
    },
    set(pull, crack) {
      if (!src) return;
      const c = uiCtx, t = c.currentTime;
      bp.frequency.setTargetAtTime(320 + 700 * crack + 100 * pull, t, 0.15);
      g.gain.setTargetAtTime(0.007 + 0.022 * crack, t, 0.15);
      whistle.frequency.setTargetAtTime(650 + 500 * crack, t, 0.2);
      wg.gain.setTargetAtTime(0.0025 * crack * crack, t, 0.2);
    },
    stop() {
      if (!src) return;
      const c = uiCtx, s0 = src;
      g.gain.setTargetAtTime(0, c.currentTime, 0.18); wg.gain.setTargetAtTime(0, c.currentTime, 0.18);
      setTimeout(() => { try { s0.stop(); } catch (e) {} }, 900);
      src = null;
    },
    exhale() {
      if (!src) this.start();
      if (!src) return;
      const c = uiCtx, t = c.currentTime, s0 = src;
      bp.frequency.setTargetAtTime(1000, t, 0.2); bp.frequency.setTargetAtTime(380, t + 0.5, 0.7);
      g.gain.setTargetAtTime(0.03, t, 0.2); g.gain.setTargetAtTime(0, t + 0.5, 0.7);
      wg.gain.setTargetAtTime(0.003, t, 0.2); wg.gain.setTargetAtTime(0, t + 0.4, 0.5);
      setTimeout(() => { try { s0.stop(); } catch (e) {} }, 4500);
      src = null;
    },
  };
})();
function uiClick(level = 1) {
  try {
    if (!uiCtx) uiCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (uiCtx.state === 'suspended') uiCtx.resume();
    const t0 = uiCtx.currentTime + 0.005;
    const out = uiCtx.createGain();
    out.gain.value = 0.11 * level;
    out.connect(uiCtx.destination);
    const len = Math.floor(uiCtx.sampleRate * 0.03);
    const buf = uiCtx.createBuffer(1, len, uiCtx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
    const tick = uiCtx.createBufferSource();
    tick.buffer = buf;
    const lp = uiCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    const tg = uiCtx.createGain();
    tg.gain.value = 0.55;
    tick.connect(lp).connect(tg).connect(out);
    tick.start(t0);
    const osc = uiCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, t0);
    osc.frequency.exponentialRampToValueAtTime(170, t0 + 0.07);
    const og = uiCtx.createGain();
    og.gain.setValueAtTime(0.0001, t0);
    og.gain.exponentialRampToValueAtTime(0.7, t0 + 0.004);
    og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
    osc.connect(og).connect(out);
    osc.start(t0);
    osc.stop(t0 + 0.11);
  } catch (e) { /* audio indisponible */ }
}

await bootYield();
// ---- Ambiance sonore (toujours active) ----
// A small live mix, every layer synthesised: dawn mountain wind, nature
// waking (rare distant birds), the outdoor stream, the indoor canal with
// drips, fish swishes and splashes. Each bus is steered every frame by
// where you stand: deep in the hall, near the glass bay, on the terrace or
// down in the valley. Started by the first touch on the entry arrow.
await bootYield();
let audioCtx = null;
await bootYield();
const AUD = {};
function noiseBuffer(ctx, seconds, brown = false) {
  const n = Math.floor(ctx.sampleRate * seconds), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
  }
  return b;
}
// Synthetic room tail for the concrete hall (exponentially decaying noise).
function roomImpulse(ctx, seconds) {
  const sr = ctx.sampleRate, n = Math.floor(sr * seconds), b = ctx.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2) * (i < sr * 0.012 ? i / (sr * 0.012) : 1);
  }
  return b;
}
function ensureAudio() {
  if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return; }
  try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
  const ctx = audioCtx;
  const master = ctx.createGain();
  master.gain.value = 0.55;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -20; comp.ratio.value = 3; comp.attack.value = 0.02; comp.release.value = 0.4;
  master.connect(comp).connect(ctx.destination);
  const bus = (cutoff) => {
    const g = ctx.createGain(); g.gain.value = 0;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff;
    g.connect(f).connect(master);
    return { g, f };
  };
  const loop = (buf) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s; };
  const white = noiseBuffer(ctx, 8), brown = noiseBuffer(ctx, 12, true);

  // Concrete hall reverb, fed by indoor sounds (steps, canal, drips).
  AUD.room = ctx.createGain(); AUD.room.gain.value = 0;
  const conv = ctx.createConvolver(); conv.buffer = roomImpulse(ctx, 2.4);
  const wet = ctx.createGain(); wet.gain.value = 0.5;
  AUD.room.connect(conv).connect(wet).connect(master);

  // Breeze, Japanese-garden quiet: no rumble, just air and a few leaves.
  AUD.wind = bus(5000);
  {
    const air = ctx.createBiquadFilter(); air.type = 'bandpass'; air.frequency.value = 1600; air.Q.value = 0.45;
    AUD.gust = ctx.createGain(); AUD.gust.gain.value = 0.04;
    loop(white).connect(air).connect(AUD.gust).connect(AUD.wind.g);
    // Leaves: high, fluttering, very faint.
    const leaf = ctx.createBiquadFilter(); leaf.type = 'highpass'; leaf.frequency.value = 3800;
    const lg = ctx.createGain(); lg.gain.value = 0.012;
    const flutter = ctx.createOscillator(); flutter.frequency.value = 7.3;
    const fg = ctx.createGain(); fg.gain.value = 0.01;
    flutter.connect(fg).connect(lg.gain); flutter.start();
    loop(white).connect(leaf).connect(lg).connect(AUD.wind.g);
    AUD.whistle = air;
  }
  // Outdoor stream: a lively brook.
  // Outdoor stream: far below the terrace, so no bubbles at all — a soft,
  // distant murmur that slowly breathes, in the same delicate key as inside.
  AUD.stream = bus(1600);
  {
    const lo = ctx.createBiquadFilter(); lo.type = 'lowpass'; lo.frequency.value = 900; lo.Q.value = 0.4;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 160;
    const body = ctx.createGain(); body.gain.value = 0.5;
    loop(white).connect(hp).connect(lo).connect(body).connect(AUD.stream.g);
    const mid = ctx.createBiquadFilter(); mid.type = 'bandpass'; mid.frequency.value = 650; mid.Q.value = 0.8;
    const mg = ctx.createGain(); mg.gain.value = 0.18;
    loop(white).connect(mid).connect(mg).connect(AUD.stream.g);
    // Slow breathing of the murmur.
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lg = ctx.createGain(); lg.gain.value = 0.12;
    lfo.connect(lg).connect(body.gain); lfo.start();
  }
  // Indoor canal: a calm, sparse trickle, close and intimate.
  AUD.canal = bus(5200); // (kept for routing; the canal itself is still water)
  // Event sounds in the hall (fish bubbles & splashes, drips): dry + room.
  AUD.fx = ctx.createGain(); AUD.fx.gain.value = 0;
  AUD.fx.connect(master);
  const fxSend = ctx.createGain(); fxSend.gain.value = 0.35;
  AUD.fx.connect(fxSend).connect(AUD.room);
  // Air through the ceiling slots: narrow-band, faintly "sung" noise.
  AUD.slot = bus(4000);
  AUD.slotBands = [];
  for (const [f, q, g] of [[640, 7, 0.55], [1290, 9, 0.22], [2050, 10, 0.08]]) {
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
    const gg = ctx.createGain(); gg.gain.value = g;
    loop(white).connect(bp).connect(gg).connect(AUD.slot.g);
    AUD.slotBands.push([bp, f]);
  }
  // Draught through the open glass door.
  AUD.draft = bus(3200);
  {
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 950; bp.Q.value = 1.2;
    const gg = ctx.createGain(); gg.gain.value = 0.6;
    loop(white).connect(bp).connect(gg).connect(AUD.draft.g);
    const tone = ctx.createBiquadFilter(); tone.type = 'bandpass'; tone.frequency.value = 460; tone.Q.value = 5;
    const tg = ctx.createGain(); tg.gain.value = 0.3;
    loop(white).connect(tone).connect(tg).connect(AUD.draft.g);
  }
  // Footsteps bus (dry) + reverb send.
  AUD.steps = ctx.createGain(); AUD.steps.gain.value = 1;
  AUD.steps.connect(master);
  AUD.stepSend = ctx.createGain(); AUD.stepSend.gain.value = 0.14;
  AUD.steps.connect(AUD.stepSend).connect(AUD.room);
  AUD.stepBuf = noiseBuffer(ctx, 0.4);
  // Nature waking: its own bus, filtered by how "outside" you are.
  AUD.nature = bus(3000);
  AUD.gustTarget = 0.05;
  AUD.started = ctx.currentTime;
  scheduleBird();
  scheduleDrip();
}
// One distant bird: a short phrase of quick falling whistles, sometimes a trill.
function birdPhrase(t0, pitch, gain) {
  const ctx = audioCtx;
  const notes = 3 + ((Math.random() * 5) | 0);
  let t = t0;
  for (let i = 0; i < notes; i++) {
    const o = ctx.createOscillator(); o.type = 'sine';
    const f0 = pitch * (1 + (Math.random() - 0.5) * 0.12) * (1 - i * 0.03);
    const dur = 0.05 + Math.random() * 0.09;
    o.frequency.setValueAtTime(f0 * 1.15, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.82, t + dur);
    const vib = ctx.createOscillator(); vib.frequency.value = 28 + Math.random() * 20;
    const vg = ctx.createGain(); vg.gain.value = f0 * 0.025;
    vib.connect(vg).connect(o.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(AUD.nature.g);
    o.start(t); o.stop(t + dur + 0.02); vib.start(t); vib.stop(t + dur + 0.02);
    t += dur + 0.03 + Math.random() * 0.08;
  }
}
function scheduleBird() {
  setTimeout(() => {
    if (audioCtx && audioCtx.state === 'running') {
      const t0 = audioCtx.currentTime + 0.05;
      const pitch = 2600 + Math.random() * 2000;
      birdPhrase(t0, pitch, 0.018 + Math.random() * 0.02);
      // Sometimes another, farther bird answers.
      if (Math.random() < 0.35) birdPhrase(t0 + 1.2 + Math.random() * 1.5, 2200 + Math.random() * 2200, 0.01 + Math.random() * 0.012);
    }
    scheduleBird();
  }, 9000 + Math.random() * 18000);
}
// Drips from the canal-side plants.
function scheduleDrip() {
  setTimeout(() => {
    if (audioCtx && audioCtx.state === 'running') {
      const ctx = audioCtx, t0 = ctx.currentTime + 0.02;
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(320 + Math.random() * 250, t0);
      o.frequency.exponentialRampToValueAtTime(650 + Math.random() * 300, t0 + 0.07);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime((0.004 + Math.random() * 0.006) * (AUD.canalNear || 0) + 0.0002, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
      g.gain.value *= 1;
      o.connect(g).connect(AUD.fx);
      o.start(t0); o.stop(t0 + 0.14);
    }
    scheduleDrip();
  }, 2500 + Math.random() * 8000);
}
// A fish darting: a short string of bubbles and a swirl of water.
// The big pivot door turning: a light, low rub along the floor that
// follows the swing — no click.
function doorRub() {
  if (!audioCtx || audioCtx.state !== 'running') return;
  const ctx = audioCtx, t0 = ctx.currentTime + 0.02, dur = 1.25;
  const src = ctx.createBufferSource(); src.buffer = noiseBuffer(ctx, dur + 0.4, true);
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.8;
  bp.frequency.setValueAtTime(520, t0); bp.frequency.linearRampToValueAtTime(330, t0 + dur);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(0.045, t0 + 0.25);
  g.gain.linearRampToValueAtTime(0.035, t0 + dur * 0.7);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.3);
  src.connect(bp).connect(lp).connect(g).connect(AUD.fx || ctx.destination);
  src.start(t0);
}
function waterStir(level, dur) {
  if (!audioCtx || audioCtx.state !== 'running' || level < 0.02) return;
  const ctx = audioCtx, t0 = ctx.currentTime + 0.01;
  const n = 3 + ((Math.random() * 4) | 0);
  for (let i = 0; i < n; i++) {
    const tb = t0 + Math.pow(Math.random(), 0.8) * dur;
    const f0 = 320 * Math.pow(3.5, Math.random());
    const tau = 0.012 + Math.random() * 0.03;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f0, tb); o.frequency.exponentialRampToValueAtTime(f0 * (1.4 + Math.random() * 0.8), tb + tau * 3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, tb); g.gain.exponentialRampToValueAtTime((0.012 + Math.random() * 0.016) * level, tb + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, tb + tau * 4);
    o.connect(g).connect(AUD.fx); o.start(tb); o.stop(tb + tau * 4 + 0.02);
  }
  const src = ctx.createBufferSource(); src.buffer = noiseBuffer(ctx, dur + 0.3);
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(500, t0); bp.frequency.linearRampToValueAtTime(900, t0 + dur); bp.Q.value = 1.6;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.02 * level, t0 + dur * 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.25);
  src.connect(bp).connect(g).connect(AUD.fx); src.start(t0);
}
// A fish jumping: a light splash going in, then a couple of droplets.
function fishSplash(level) {
  if (!audioCtx || audioCtx.state !== 'running' || level < 0.02) return;
  const ctx = audioCtx, t0 = ctx.currentTime + 0.01;
  const src = ctx.createBufferSource(); src.buffer = noiseBuffer(ctx, 0.25);
  const hp = ctx.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 1400; hp.Q.value = 0.6;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(0.022 * level, t0 + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
  src.connect(hp).connect(g).connect(AUD.fx);
  src.start(t0);
  for (let k = 0; k < 3; k++) {
    const td = t0 + 0.18 + Math.random() * 0.35;
    const d = ctx.createOscillator();
    d.frequency.setValueAtTime(700 + Math.random() * 500, td); d.frequency.exponentialRampToValueAtTime(1300 + Math.random() * 400, td + 0.04);
    const dg = ctx.createGain();
    dg.gain.setValueAtTime(0.0001, td); dg.gain.exponentialRampToValueAtTime(0.008 * level, td + 0.006); dg.gain.exponentialRampToValueAtTime(0.0001, td + 0.06);
    d.connect(dg).connect(AUD.fx); d.start(td); d.stop(td + 0.08);
  }
}
// One soft step: slippers on cold concrete. A muffled padded contact,
// a faint fabric scuff, a hint of heel. On the valley's moss: duller.
function footstep(side, soft) {
  if (!audioCtx || audioCtx.state !== 'running') return;
  const ctx = audioCtx, t0 = ctx.currentTime + 0.005;
  const v = (0.8 + Math.random() * 0.4) * (soft ? 0.7 : 1);
  // Two muffled fabric contacts: heel, then the ball of the foot rolling
  // down a moment later. Soft attacks, no tonal thud — just felt on stone.
  const touch = (at, gain, cutoff, len) => {
    const src = ctx.createBufferSource(); src.buffer = AUD.stepBuf;
    src.playbackRate.value = 0.7 + Math.random() * 0.25;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cutoff; lp.Q.value = 0.5;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 140;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(gain, at + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    src.connect(hp).connect(lp).connect(g).connect(AUD.steps);
    src.start(at, Math.random() * 0.2, len + 0.05);
  };
  // Barely there: you guess your steps more than you hear them.
  const cut = (soft ? 360 : 480) + Math.random() * 120 + side * 25;
  touch(t0, 0.009 * v, cut, 0.12);
  touch(t0 + 0.07 + Math.random() * 0.04, 0.0055 * v, cut * 1.2, 0.13);
}
// On moss: a soft, flat press of the foot into something yielding — damp
// and muffled, no crackle.
function mossStep(side) {
  if (!audioCtx || audioCtx.state !== 'running') return;
  const ctx = audioCtx, t0 = ctx.currentTime + 0.005, v = 0.8 + Math.random() * 0.4;
  const src = ctx.createBufferSource(); src.buffer = AUD.stepBuf; src.playbackRate.value = 0.55 + Math.random() * 0.2;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260 + Math.random() * 80 + side * 15; lp.Q.value = 0.4;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(0.012 * v, t0 + 0.05);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.24);
  src.connect(lp).connect(g).connect(AUD.steps); src.start(t0, Math.random() * 0.15, 0.3);
}
// In the water: a light slosh as the foot moves through, a little swirl
// and a couple of drops. Light.
function wadeStep(side) {
  if (!audioCtx || audioCtx.state !== 'running') return;
  const ctx = audioCtx, t0 = ctx.currentTime + 0.005, v = 0.8 + Math.random() * 0.4;
  const src = ctx.createBufferSource(); src.buffer = AUD.stepBuf; src.playbackRate.value = 0.8 + Math.random() * 0.2;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(700 + side * 40, t0); bp.frequency.linearRampToValueAtTime(1100, t0 + 0.25); bp.Q.value = 0.9;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(0.014 * v, t0 + 0.06);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.34);
  src.connect(bp).connect(g).connect(AUD.steps); src.start(t0, Math.random() * 0.05, 0.38);
  for (let k = 0; k < 2; k++) {
    const td = t0 + 0.12 + Math.random() * 0.2;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(500 + Math.random() * 400, td); o.frequency.exponentialRampToValueAtTime(900 + Math.random() * 400, td + 0.04);
    const og = ctx.createGain(); og.gain.setValueAtTime(0.0001, td); og.gain.exponentialRampToValueAtTime(0.004 * v, td + 0.005); og.gain.exponentialRampToValueAtTime(0.0001, td + 0.06);
    o.connect(og).connect(AUD.steps); o.start(td); o.stop(td + 0.08);
  }
}
await bootYield();
const stepState = { prev: new THREE.Vector3(), acc: 0, side: 1, init: false };
// Per-frame mix: where are we?
function updateAudio(dt, t) {
  if (!audioCtx || !AUD.wind) return;
  const cx = camera.position.x, cz = camera.position.z;
  const glassZ = HALL.north + 0.2;
  let outdoor, bayNear, canalVol, streamVol;
  if (cz > glassZ) {
    // Terrace: outside but covered; distant falls rise from the void.
    outdoor = 0.75; bayNear = 1; canalVol = 0;
    streamVol = 0.55 + 0.2 * Math.min(1, (cz - glassZ) / 8);
  } else {
    bayNear = Math.max(0, 1 - (glassZ - cz) / 10);
    bayNear *= bayNear;
    // Through the closed glass the outside is a faint presence; the open
    // door lets it in progressively as the leaf turns.
    const opening = door.angle / DOOR_OPEN_ANGLE;
    outdoor = 0.1 + bayNear * (0.12 + 0.4 * opening);
    streamVol = 0.025 + bayNear * (0.05 + 0.35 * opening);
    const dEdge = Math.min(cx - CHANNEL.ix0, CHANNEL.ix1 - cx, cz - CHANNEL.iz0, CHANNEL.iz1 - cz, Math.max(0, Math.abs(cz - CROSS.zc) - HALL.channel / 2));
    canalVol = cz <= HALL.doorZ ? 0.1 + 0.45 * Math.max(0, 1 - (ENTRY.chX0 - cx) / 4) : 0.12 + 0.5 * Math.max(0, 1 - dEdge / 8);
  }
  // Slowly wandering gusts (very light at dawn).
  if (Math.random() < dt * 0.2) AUD.gustTarget = 0.015 + Math.random() * 0.05;
  const k = Math.min(1, dt * 1.5), ks = Math.min(1, dt * 0.4);
  const set = (param, v, kk = k) => { param.value += (v - param.value) * kk; };
  // Fade the whole ambience in over the first seconds.
  const fadeIn = Math.min(1, (audioCtx.currentTime - AUD.started) / 6);
  set(AUD.gust.gain, AUD.gustTarget * 0.6, ks);
  // Kept very low: the ambience gives the space an identity, never more.
  const OUT = 0.65; // overall level of everything coming from outside
  set(AUD.wind.g.gain, (0.022 + 0.09 * outdoor) * OUT * fadeIn);
  set(AUD.wind.f.frequency, 1200 + 5000 * outdoor);
  set(AUD.nature.g.gain, (0.1 + 0.9 * outdoor) * OUT * fadeIn);
  set(AUD.nature.f.frequency, 1500 + 3500 * outdoor);
  set(AUD.stream.g.gain, streamVol * 0.07 * OUT * fadeIn);
  set(AUD.stream.f.frequency, 700 + 900 * Math.min(1, outdoor * 1.2));
  set(AUD.canal.g.gain, canalVol * 0.16 * fadeIn);
  AUD.canalNear = cz > glassZ ? 0 : Math.min(1, canalVol * 1.6);
  set(AUD.fx.gain, fadeIn);
  // Wind through the ceiling slots: stronger right under one, follows gusts.
  const gustN = AUD.gust.gain.value / 0.024;
  let slotNear = 0;
  if (cz < glassZ) {
    for (const [x0, z0, x1, z1] of sunBars) {
      const dx = Math.max(x0 - cx, 0, cx - x1), dzb = Math.max(z0 - cz, 0, cz - z1);
      slotNear = Math.max(slotNear, 1 - Math.min(1, Math.hypot(dx, dzb) / 2.5));
    }
    set(AUD.slot.g.gain, (0.004 + 0.016 * slotNear) * gustN * 0.8 * fadeIn);
  } else set(AUD.slot.g.gain, 0);
  for (const [bp, f] of AUD.slotBands) bp.frequency.value = f * (0.97 + 0.06 * gustN);
  // Draught at the open door.
  const doorOpen = door.angle / DOOR_OPEN_ANGLE;
  const doorNear = Math.max(0, 1 - camera.position.distanceTo(door.pos) / 7);
  set(AUD.draft.g.gain, 0.03 * doorOpen * doorNear * gustN * OUT * fadeIn);
  // The concrete hall answers indoors, a little on the covered terrace.
  const roomAmt = cz > glassZ ? 0.25 : 1;
  set(AUD.room.gain, 0.5 * roomAmt);
  // Footsteps: one every ~0.72 m walked on the ground.
  const p = camera.position;
  if (!stepState.init) { stepState.prev.copy(p); stepState.init = true; }
  const moved = Math.hypot(p.x - stepState.prev.x, p.z - stepState.prev.z);
  stepState.prev.copy(p);
  if (grounded && started && moved < 1) {
    stepState.acc += moved;
    if (stepState.acc > (playerSurface === 'water' ? 0.95 : 1.15)) {
      stepState.acc = 0;
      stepState.side = -stepState.side;
      if (playerSurface === 'water') wadeStep(stepState.side);
      else if (playerSurface === 'moss') mossStep(stepState.side);
      else footstep(stepState.side, false);
    }
  } else if (!grounded) stepState.acc = 0.5;
}

await bootYield();
const clock = new THREE.Clock();
await bootYield();
let t = 0;
await bootYield();
// ---- Résolution dynamique + compteur d'images -------------------------------
// Toutes les ~1,5 s : si on tombe sous 40 i/s, la résolution interne baisse ;
// au-dessus de 57 i/s elle remonte, dans les bornes du préréglage.
await bootYield();
let frameCount = 0;
await bootYield();
let fpsFrames = 0;
await bootYield();
let fpsT0 = 0;
await bootYield();
let fpsNow = 0;
// Images par seconde, discrètes et en continu (galerie et domaines).
await bootYield();
const fpsEl = document.createElement('div');
fpsEl.id = 'fps';
document.querySelector('#hud').append(fpsEl);
await bootYield();
let fpsAcc = 0, fpsN = 0;
function fpsTick(dt) {
  fpsAcc += dt; fpsN++;
  if (fpsAcc >= 0.5) { fpsEl.textContent = `${Math.round(fpsN / fpsAcc)} i/s`; fpsAcc = 0; fpsN = 0; }
}
await bootYield();
const QUALITY_LABEL = { low: 'LÉGER', medium: 'MOYEN', high: 'ÉLEVÉ' };

await bootYield();
// ---- Domaines, mode créatif, menu (Échap), sélecteur (Tab), aide (H) --------
// La GALERIE expose les travaux finis ; les DOMAINES (îles, fumée, atelier,
// ville, plantes) sont les lieux où on les prépare. Dans la galerie on est
// en VISITE ; X passe en mode CRÉATIF (outils, plantes, fumée, construction,
// éditeur). Les domaines sont toujours ouverts au travail.
//   Tab    — sélecteur de domaines, avec ce qu'on peut faire dans chacun ;
//   Échap  — menu : DOMAINES, GUIDE (tout ce qu'on peut faire partout),
//            TOUCHES, RÉGLAGES, INFOS ;
//   H      — aide des touches du domaine, en bas à gauche ;
//   X      — galerie : visite ↔ créatif.
await bootYield();
const plantsUrl = (page = '') => import.meta.env.BASE_URL + 'plants/' + page;
await bootYield();
const PLANT_PAGES = [['', 'L-systèmes'], ['vines.html', 'Liane'], ['leaf.html', 'Feuille qui sèche'], ['cells.html', 'Cellules']];
await bootYield();
const K = (...ks) => ks.map((k) => `<kbd>${k}</kbd>`).join(' ');
// can : ce qu'on peut changer dans le domaine — [quoi, comment].
await bootYield();
const STATIONS = [
  { id: 'hall', name: 'GALERIE', desc: 'Le lieu d\'exposition : on y place les travaux finis des domaines.',
    can: [
      ['Visiter, ouvrir la porte, découvrir les œuvres', K('E')],
      ['Se voir en troisième personne', K('T')],
      ['Placer et arranger les îles finies', K('F2') + ' éditeur'],
      ['Recevoir une île finie des ÎLES FLOTTANTES', 'îles → ➜ Envoyer vers la galerie'],
      ['Piloter le temps : heure, jour et nuit, néons, ciel', K('Échap') + ' → MONDE'],
      ['Mode créatif (plantes, fumée, outils) · vol libre ' + K('G'), CREATIVE_PAUSED ? 'en pause' : K('X')],
    ] },
  { id: 'isles', name: 'ÎLES FLOTTANTES', desc: 'Modeler une île et sa végétation, puis l\'envoyer vers la galerie.',
    can: [
      ['Tourner la vue · voler', K('Glisser') + ' ou ' + K('← →') + ' · ' + K('ZQSD')],
      ['Choisir, déplacer, tourner, mettre à l\'échelle', K('Clic') + ' puis ' + K('2') + ' ' + K('3') + ' ' + K('4')],
      ['Forme, relief des parois, roche, végétation, eau, brume, roches scannées (~50 réglages)', 'inspecteur à droite'],
      ['Ajouter îles, arbres, buissons, rochers, lumières, cascades, brume, lianes', '＋ Ajouter'],
      ['Relier deux îles par une liane', '＋ Ajouter → liane entre deux îles'],
      ['Garder une île comme modèle réutilisable', 'inspecteur → Enregistrer comme modèle'],
      ['Envoyer une île finie vers la galerie', 'inspecteur → ➜ Envoyer vers la galerie'],
      ['Enregistrer dans le projet', K('⌘S')],
      ['Marcher sur les îles avec l\'avatar (saut, course, escalade)', K('T')],
    ] },
  { id: 'smoke', name: 'FUMÉE', desc: 'Le bac d\'essai : comparer les algorithmes et régler la fumée.',
    can: [
      ['Lâcher une bouffée · vider le bac', K('Espace') + ' · ' + K('R')],
      ['Changer d\'algorithme (Stam, MacCormack, particules, GPU…)', 'panneau de gauche'],
      ['Coupe 2D ou volume 3D, bac ouvert ou fermé', 'panneau de gauche'],
      ['Poids, viscosité, dissipation, tourbillons, résolution', 'curseurs du panneau'],
      ['Mêmes réglages dans la galerie', 'case « Mode global »'],
      ['Marcher autour du bac avec l\'avatar', K('T')],
      ['Tourner, décaler, zoomer', K('Glisser') + ' ' + K('Clic droit') + ' ' + K('Molette')],
    ] },
  { id: 'beton', name: 'BÉTON', desc: 'Le béton de la galerie : on y arrive en avatar, on construit, on règle.',
    can: [
      ['Marcher, courir, sauter, grimper avec l\'avatar', K('ZQSD') + ' ' + K('Maj') + ' ' + K('Espace')],
      ['Construire : grandes plaques, voiles, blocs, bancs, piliers, dalles, plafonds', K('X')],
      ['Poser · retirer · tourner une pièce', K('Clic') + ' ' + K('Clic droit') + ' ' + K('R')],
      ['Réglages du sol et des murs (textures, plaques, trous, pores…)', K('P')],
      ['Qualité LÉGER, MOYEN ou COMPLET (agit aussi sur la galerie)', K('P') + ' haut du panneau'],
      ['Garder réglages et constructions dans le projet', K('P') + ' Enregistrer'],
      ['Caméra libre autour de la pièce', K('T')],
    ] },
  { id: 'atelier', name: 'ATELIER', desc: 'Pièce vierge, même emprise que la galerie : on y prototype.',
    can: [
      ['Construire murs, sols, plafonds', K('B') + ' puis ' + K('Clic') + ' · ' + K('Clic droit') + ' retire'],
      ['Poser des lumières, orienter le soleil', K('B')],
      ['Les outils en main : plantes, fumée, peinture', K('1') + '–' + K('9')],
      ['Sources de fumée, pinceau de brouillard', K('V') + ' · ' + K('F')],
    ] },
  { id: 'plants', name: 'PLANTES', desc: 'La croissance des plantes, sur d\'autres pages.', href: plantsUrl(), badge: 'AUTRE PAGE ↗',
    can: [
      ['Écrire une grammaire de L-système', 'L-systèmes'],
      ['Une liane qui suit le curseur ; clic pour en planter', 'Liane'],
      ['Une feuille qui sèche et s\'enroule', 'Feuille'],
      ['Une fougère cellule par cellule', 'Cellules'],
      ['Revenir ici', 'lien « INGA gallery »'],
    ] },
];
await bootYield();
const stationOf = (id) => STATIONS.find((s) => s.id === id);
await bootYield();
const typingIn = (e) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
await bootYield();
const finePointer = matchMedia('(pointer:fine)').matches;
await bootYield();
const modeName = () => (level === 'hall' ? (creative ? 'CRÉATIF' : 'VISITE') : '');
function goStation(id) {
  const s = stationOf(id);
  if (!s) return;
  if (s.href) { location.href = s.href; return; }
  if (s.id === level) { flashNote(`Vous êtes déjà ici : ${s.name}`); return; }
  setLevel(s.id);
  if (s.id === 'hall' && !creative && godMode) { godMode = false; verticalVelocity = 0; }
  // Souris libre (en sortant de l'éditeur, du bac ou du menu) : un clic suffit.
  const click = finePointer && !freeMouse() && s.id !== 'isles' && !document.pointerLockElement ? ' · cliquer pour entrer' : '';
  flashNote(s.name + click);
  arrivalCard(s.id);
}

await bootYield();
// ---- Mode créatif (galerie) ----
function setCreative(on) {
  if (CREATIVE_PAUSED && on) { flashNote('Galerie : la création est en pause pour l\'instant'); return; }
  if (on === creative) return;
  if (!on) {
    // Retour en visite : on range les outils ouverts.
    if (editor.isOpen && level === 'hall') editor.close();
    if (fogBrush.open) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
    smokeSrcUI.close?.();
    builder.close();
    if (level === 'hall' && godMode) { godMode = false; verticalVelocity = 0; }
  }
  creative = on;
  try { localStorage.setItem('ingaCreative', on ? '1' : '0'); } catch { /* quota */ }
  if (level === 'hall') flashNote(on ? 'MODE CRÉATIF · outils 1–9, fumée V, brouillard F, construction B, éditeur F2 · X pour revenir' : 'MODE VISITE · X pour créer');
  if (on) setTool(toolIndex);
}
// Galerie en visite : les touches de création expliquent comment créer au
// lieu d'agir. Capture : avant les outils, les panneaux et le vol libre.
await bootYield();
const CREATIVE_KEYS = ['KeyB', 'KeyF', 'KeyV', 'KeyG', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9'];
window.addEventListener('keydown', (e) => {
  if (!started || editor.isOpen || typingIn(e) || menuIsOpen() || sw.open) return;
  if (e.code === 'KeyX' && !e.repeat) {
    if (level === 'hall') setCreative(!creative); // en pause : explique seulement
    else if (level === 'beton') toggleCraft();
    else flashNote(`${stationOf(level)?.name || ''} : tout est déjà ouvert au travail ici`);
    return;
  }
  if (level === 'hall' && !creative && CREATIVE_KEYS.includes(e.code)) {
    e.stopImmediatePropagation();
    if (e.code === 'F2') e.preventDefault();
    if (!e.repeat) flashNote(CREATIVE_PAUSED ? 'Galerie : outils et création en pause · F2 pour placer les travaux finis' : 'Galerie en visite · X pour passer en mode créatif');
  }
}, true);
// Le bac à fumée a ses propres touches (Espace, R).
window.addEventListener('keydown', (e) => {
  if (level !== 'smoke' || !started || e.repeat || editor.isOpen || typingIn(e)) return;
  if (e.code === 'Space') { e.preventDefault(); smokeUI.spawn(); }
  if (e.code === 'KeyR') smokeUI.clear();
});

// Touches utiles là où l'on est, par groupes (aide H et onglet TOUCHES).
function keyGroups() {
  const g = [];
  const walk = inRoom() || walkMode;
  if (WALK_LEVELS.includes(level)) g.push(['AVATAR', [[K('T'), walkMode ? 'Revenir à la caméra du domaine' : 'Marcher avec l\'avatar (saut, course, escalade)']]]);
  if (level === 'smoke') {
    g.push(['FUMÉE', [[K('Glisser'), 'Tourner autour du bac'], [K('Clic droit'), 'Décaler la vue'], [K('Molette'), 'Zoomer'], [K('Espace'), 'Lâcher une bouffée'], [K('R'), 'Vider le bac']]]);
  }
  if (level === 'beton') {
    if (craft.active) g.push(['CONSTRUIRE', [[K('1') + '–' + K('9') + ' ' + K('Molette'), 'Choisir la pièce'], [K('Clic'), 'Poser'], [K('Clic droit'), 'Retirer la pièce visée'], [K('R'), 'Tourner d\'un quart de tour'], [K('X'), 'Terminer']]]);
    else g.push(['BÉTON', [[K('X'), 'Construire : murs, voiles, blocs, dalles…'], [K('P'), 'Réglages du sol et des murs'], ...(walkMode ? [] : [[K('Glisser'), 'Tourner autour'], [K('Molette'), 'Zoomer']])]]);
  }
  if (level === 'isles') {
    g.push(['ÉDITEUR DES ÎLES', [[K('F2'), 'Ouvrir / fermer l\'éditeur'], [K('Glisser') + ' ' + K('← →'), 'Tourner la vue'], [K('ZQSD'), 'Voler'], [K('E', 'A'), 'Monter / descendre'], [K('Clic'), 'Choisir un objet'], [K('1', '2', '3', '4'), 'Choisir · déplacer · tourner · échelle'], [K('F'), 'Cadrer'], [K('⌘S'), 'Enregistrer']]]);
  }
  if (walk || level === 'isles') {
    const rows = [[K('ZQSD'), 'Se déplacer'], [K('Souris'), 'Regarder']];
    if (walkMode) rows.push([K('Espace'), 'Sauter (et grimper)'], [K('Maj'), 'Courir']);
    if (walkMode) { /* déjà dit */ } else if (godMode) rows.push([K('Espace', 'C'), 'Monter / descendre'], [K('Maj'), 'Voler vite']);
    else rows.push([K('Espace'), 'Sauter'], [K('Maj'), 'Courir']);
    if (level === 'hall') rows.push([K('E'), 'Interagir : porte, œuvre, fenêtre']);
    if (inRoom()) rows.push([K('T'), thirdPerson ? 'L\'antenne (3ᵉ personne) · activée' : 'Se voir en antenne (3ᵉ personne)']);
    if ([...(navigator.getGamepads?.() || [])].some(Boolean)) rows.push([K('Manette'), 'Stick gauche marcher · droit regarder · A sauter · X interagir · Y antenne']);
    g.push(['SE DÉPLACER', rows]);
  }
  if (level === 'hall' && !creative) {
    g.push(['TRAVAUX', [[K('F2'), 'Éditeur : placer les îles finies']]]);
  } else if (inRoom()) {
    const rows = [[K('1') + '–' + K('9'), 'Choisir un outil (ou molette)'], [K('Clic'), 'Utiliser']];
    rows.push([K('G'), godMode ? 'Vol libre · activé' : 'Vol libre']);
    if (level === 'hall') rows.push([K('X'), 'Revenir en visite']);
    g.push(['OUTILS EN MAIN', rows]);
    const panels = [[K('B'), 'Construction'], [K('F'), 'Pinceau de brouillard'], [K('V'), 'Sources de fumée']];
    if (level === 'hall') panels.push([K('F2'), 'Éditeur : placer les travaux finis']);
    g.push(['PANNEAUX', panels]);
  }
  g.push(['PARTOUT', [[K('Tab'), 'Changer de domaine'], [K('Échap'), 'Menu et guide'], [K('H'), 'Afficher / masquer l\'aide']]]);
  return g;
}
// La ligne courte (aide repliée) : l'essentiel du domaine.
function keyLine() {
  // Édition publique : la visite, rien d'autre.
  if (PUBLIC) return [[K('ZQSD'), 'marcher'], [K('Souris'), 'regarder'], [K('Espace'), 'sauter'], [K('Maj'), 'courir'], [K('E'), 's\'asseoir · porte · œuvres']];
  if (level === 'beton' && craft.active) return [[K('1') + '–' + K('9'), 'pièce'], [K('Clic'), 'poser'], [K('Clic droit'), 'retirer'], [K('R'), 'tourner'], [K('X'), 'fin']];
  if (level === 'beton' && walkMode) return [[K('ZQSD'), 'marcher'], [K('Espace'), 'sauter'], [K('X'), 'construire'], [K('P'), 'réglages'], [K('H'), 'aide']];
  if (walkMode) return [[K('ZQSD'), 'marcher'], [K('Espace'), 'sauter'], [K('Maj'), 'courir'], [K('T'), 'caméra'], [K('H'), 'aide']];
  const first = level === 'hall'
    ? (creative ? [[K('1') + '–' + K('9'), 'outils'], [K('X'), 'visite']] : [[K('ZQSD'), 'bouger'], [K('E'), 'interagir'], [K('F2'), 'placer']])
    : {
      atelier: [[K('ZQSD'), 'bouger'], [K('B'), 'construire']],
      isles: [[K('F2'), 'éditeur'], [K('T'), 'marcher']],
      smoke: [[K('Espace'), 'bouffée'], [K('R'), 'vider'], [K('T'), 'marcher']],
      beton: [[K('Glisser'), 'tourner'], [K('T'), 'avatar'], [K('P'), 'réglages']],
    }[level] || [];
  return [...first, [K('Tab'), 'domaines'], [K('H'), 'aide']];
}
await bootYield();
const keyGroupsHtml = (groups) => groups.map(([title, rows]) => `<div class="kg"><b>${title}</b><div class="kg-rows">${rows.map(([k, l]) => `<span class="kg-k">${k}</span><span>${l}</span>`).join('')}</div></div>`).join('');
await bootYield();
const canHtml = (s, max = 99) => `<ul class="can">${s.can.slice(0, max).map(([what, how]) => `<li><span>${what}</span><em>${how}</em></li>`).join('')}</ul>`;

await bootYield();
// ---- HUD : domaine, mode, bouton MENU, aide H ----
await bootYield();
const stationChip = document.querySelector('#station');
await bootYield();
const creaBtn = document.querySelector('#creaBtn');
await bootYield();
const helpEl = document.querySelector('#help');
await bootYield();
let helpOpen = false;
if (!PUBLIC) try { const v = localStorage.getItem('ingaHelp'); if (v !== null) helpOpen = v === '1'; } catch { /* stockage indisponible */ }
await bootYield();
let hudSig = '';
await bootYield();
let arrivedOnce = false;
// Édition publique, à la souris : quand la souris est libérée (Échap, fiche
// d'une œuvre refermée…), une invite discrète au centre dit comment
// reprendre — il n'y a pas de menu. Elle laisse passer le clic.
await bootYield();
const resumeEl = PUBLIC ? document.createElement('div') : null;
if (resumeEl) { resumeEl.id = 'resume'; resumeEl.textContent = 'Cliquez pour reprendre la visite'; document.body.append(resumeEl); }
let everLocked = false;
document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement) everLocked = true; });
function resumeTick() {
  const show = started && finePointer && !TOUCH_UI && !lockRefused && !document.pointerLockElement && panel.style.display !== 'block';
  const txt = everLocked ? 'Cliquez pour reprendre la visite' : 'Cliquez pour commencer la visite';
  if (show && resumeEl.textContent !== txt) resumeEl.textContent = txt;
  resumeEl.classList.toggle('on', show);
}
function hudTick() {
  if (started && !arrivedOnce) { arrivedOnce = true; arrivalCard(level); }
  const sig = `${level}|${godMode}|${thirdPerson}|${editor.isOpen}|${helpOpen}|${started}|${creative}|${walkMode}|${craft.active}|${betonPanel.visible}`;
  if (sig === hudSig) return;
  hudSig = sig;
  const s = stationOf(level);
  const modes = [walkMode && (level === 'beton' && craft.active ? 'CONSTRUCTION' : 'MARCHE'), inRoom() && godMode && 'VOL LIBRE', inRoom() && thirdPerson && '3ᵉ PERSONNE'].filter(Boolean).join(' · ');
  stationChip.innerHTML = `<i></i>${s?.name || level}${modes ? `<small>${modes}</small>` : ''}${finePointer ? '<kbd>Tab</kbd>' : ''}`;
  const hide = !started || editor.isOpen;
  stationChip.style.display = hide ? 'none' : '';
  creaBtn.style.display = hide || level !== 'hall' || CREATIVE_PAUSED ? 'none' : '';
  creaBtn.classList.toggle('on', creative);
  creaBtn.innerHTML = creative ? `✦ CRÉATIF${finePointer ? ' <kbd>X</kbd>' : ''}` : `VISITE <small>· créer</small>${finePointer ? ' <kbd>X</kbd>' : ''}`;
  creaBtn.title = creative ? 'Revenir en visite (X)' : 'Passer en mode créatif (X)';
  helpEl.style.display = hide || !finePointer ? 'none' : '';
  helpEl.classList.toggle('open', helpOpen);
  helpEl.classList.toggle('right', level === 'smoke' || level === 'beton'); // un panneau occupe la gauche
  helpEl.innerHTML = helpOpen
    ? keyGroupsHtml(keyGroups())
    : `<div class="kl">${keyLine().map(([k, l]) => `<span>${k}${l}</span>`).join('')}</div>`;
}
creaBtn.addEventListener('click', (e) => { e.stopPropagation(); setCreative(!creative); });
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyH' || e.repeat || !started || editor.isOpen || typingIn(e)) return;
  helpOpen = !helpOpen;
  try { localStorage.setItem('ingaHelp', helpOpen ? '1' : '0'); } catch { /* quota */ }
});

await bootYield();
// ---- Carte d'arrivée : ce qu'on peut faire ici (première visite) ----
await bootYield();
const arrival = document.createElement('div');
arrival.className = 'arrival';
document.body.append(arrival);
await bootYield();
let arrivalT = 0;
function arrivalCard(id, force = false) {
  if (PUBLIC) return;
  const s = stationOf(id);
  if (!s || s.href || TOUCH_UI) return; // téléphone : écran épuré
  const key = 'ingaSeen:' + id;
  try { if (!force && localStorage.getItem(key)) return; localStorage.setItem(key, '1'); } catch { /* stockage indisponible */ }
  arrival.innerHTML = `<button type="button" class="x" aria-label="Fermer">×</button><div class="arr-h"><b>${s.name}</b><span>${s.desc}</span></div><div class="arr-sub">CE QUE VOUS POUVEZ FAIRE ICI</div>${canHtml(s, 6)}<div class="arr-foot">${K('Échap')} guide complet · ${K('Tab')} autres domaines</div>`;
  arrival.querySelector('.x').addEventListener('click', () => arrival.classList.remove('open'));
  arrival.classList.add('open');
  clearTimeout(arrivalT);
  arrivalT = setTimeout(() => arrival.classList.remove('open'), 11000);
}

await bootYield();
// ---- Sélecteur de domaines (Tab) ----
// Il ne libère pas la souris : on continue de marcher, 1–6 ou ← → Entrée
// choisissent ; l'aperçu dit ce qu'on peut faire dans le domaine visé.
await bootYield();
const sw = { open: false, sel: 0 };
await bootYield();
{
  const box = document.createElement('div');
  await bootYield();
  box.className = 'isw';
  await bootYield();
  box.innerHTML = '<div class="isw-row"></div><div class="isw-prev"></div><div class="isw-hint"></div>';
  await bootYield();
  document.body.append(box);
  await bootYield();
  const [row, prev, hint] = box.children;
  await bootYield();
  const items = STATIONS.map((s, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'isw-it';
    b.innerHTML = `<kbd>${i + 1}</kbd><b>${s.name}</b>${s.href ? '<small>↗</small>' : ''}`;
    b.addEventListener('click', (e) => { e.stopPropagation(); pick(i); });
    b.addEventListener('pointerenter', () => { sw.sel = i; paint(); });
    row.append(b);
    return b;
  });
  await bootYield();
  const paint = () => {
    items.forEach((b, i) => {
      b.classList.toggle('here', STATIONS[i].id === level);
      b.classList.toggle('sel', i === sw.sel);
    });
    const s = STATIONS[sw.sel];
    prev.innerHTML = `<div class="arr-h"><b>${s.name}${s.id === level ? ' · ici' : ''}</b><span>${s.desc}</span></div>${canHtml(s, 5)}`;
  };
  await bootYield();
  sw.show = () => {
    if (sw.open) return;
    sw.open = true;
    sw.sel = Math.max(0, STATIONS.findIndex((s) => s.id === level));
    hint.innerHTML = finePointer ? `${K('1')}–${K(String(STATIONS.length))} ou ${K('←', '→')} puis ${K('Entrée')} &nbsp;·&nbsp; ${K('Tab')} fermer` : 'Touchez un domaine';
    paint();
    arrival.classList.remove('open');
    box.classList.add('open');
  };
  await bootYield();
  sw.hide = () => { sw.open = false; box.classList.remove('open'); };
  function pick(i) {
    const s = STATIONS[i];
    sw.hide();
    if (s) goStation(s.id);
  }
  await bootYield();
  stationChip.addEventListener('click', (e) => { e.stopPropagation(); if (sw.open) sw.hide(); else sw.show(); });
  // Capture : avant les outils (1–9), le saut (Espace) et le reste.
  await bootYield();
  window.addEventListener('keydown', (e) => {
    if (!started || editor.isOpen || typingIn(e)) return;
    if (!sw.open) {
      if (e.code === 'Tab' && !e.repeat && !menuIsOpen()) { e.preventDefault(); e.stopImmediatePropagation(); sw.show(); }
      return;
    }
    const d = /^(Digit|Numpad)([1-9])$/.exec(e.code);
    let used = true;
    if (d) { if (+d[2] <= STATIONS.length) pick(+d[2] - 1); }
    else if (e.code === 'ArrowRight' || e.code === 'ArrowDown') { sw.sel = (sw.sel + 1) % STATIONS.length; paint(); }
    else if (e.code === 'ArrowLeft' || e.code === 'ArrowUp') { sw.sel = (sw.sel + STATIONS.length - 1) % STATIONS.length; paint(); }
    else if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') pick(sw.sel);
    else if (e.code === 'Tab' || e.code === 'Escape') sw.hide();
    else used = false;
    if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  await bootYield();
  window.addEventListener('pointerdown', (e) => { if (sw.open && !box.contains(e.target) && e.target !== stationChip) sw.hide(); });
}

await bootYield();
// ---- Menu (Échap) ----
await bootYield();
let menuIsOpen = () => false;
await bootYield();
{
  const mk = (tag, cls, parent, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; if (parent) parent.append(e); return e; };
  await bootYield();
  const dm = mk('div', 'im', document.body);
  await bootYield();
  const boxEl = mk('div', 'im-box', dm);
  await bootYield();
  const head = mk('div', 'im-head', boxEl);
  await bootYield();
  const titleEl = mk('div', 'im-title', head);
  await bootYield();
  const resume = mk('button', 'im-btn prim', head, `REPRENDRE ${finePointer ? '<kbd>Échap</kbd>' : '×'}`);
  await bootYield();
  resume.addEventListener('click', () => closeMenu());
  await bootYield();
  const tabsEl = mk('div', 'im-tabs', boxEl);
  await bootYield();
  const body = mk('div', 'im-body', boxEl);
  await bootYield();
  dm.addEventListener('pointerdown', (e) => { if (e.target === dm) closeMenu(); });
  await bootYield();
  const sec = (txt) => mk('div', 'im-sec', body, txt);
  await bootYield();
  const note = (txt, parent = body) => mk('div', 'im-note', parent, txt);
  await bootYield();
  const btn = (parent, label, on, cls = '') => { const b = mk('button', 'im-btn ' + cls, parent, label); b.type = 'button'; b.addEventListener('click', on); return b; };
  await bootYield();
  const slider = (parent, label, min, max, step, get, set) => {
    const w = mk('div', 'im-sl', parent);
    const lab = mk('div', '', w);
    mk('span', '', lab, label);
    const val = mk('span', '', lab);
    const inp = mk('input', '', w);
    inp.type = 'range'; inp.min = min; inp.max = max; inp.step = step;
    inp.addEventListener('input', () => { val.textContent = (+inp.value).toFixed(2); set(+inp.value); });
    return () => { inp.value = get(); val.textContent = (+get()).toFixed(2); };
  };
  await bootYield();
  const check = (parent, label, get, set) => {
    const lab = mk('label', 'im-ck', parent);
    const inp = mk('input', '', lab);
    inp.type = 'checkbox';
    inp.addEventListener('change', () => { set(inp.checked); hudTick(); });
    lab.append(document.createTextNode(label));
    return () => { inp.checked = !!get(); };
  };

  await bootYield();
  const TABS = [['stations', 'DOMAINES'], ['monde', 'MONDE'], ['guide', 'GUIDE'], ['keys', 'TOUCHES'], ['render', 'RÉGLAGES'], ['info', 'INFOS']];
  await bootYield();
  let tab = 'stations';
  await bootYield();
  try { const v = localStorage.getItem('ingaMenuTab'); if (TABS.some(([id]) => id === v)) tab = v; } catch { /* stockage indisponible */ }
  await bootYield();
  const tabBtns = new Map();
  await bootYield();
  const setTab = (id) => { tab = id; try { localStorage.setItem('ingaMenuTab', id); } catch { /* quota */ } render(); };
  await bootYield();
  for (const [id, label] of TABS) {
    const b = mk('button', 'im-tab', tabsEl, label);
    b.addEventListener('click', () => setTab(id));
    tabBtns.set(id, b);
  }
  await bootYield();
  let refreshers = [];
  await bootYield();
  let infoTimer = 0;

  // Each panel tool listens for its own key: a click replays that key.
  await bootYield();
  const pressKey = (code) => { closeMenu(false); setTimeout(() => window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true })), 30); };
  function renderStations() {
    sec('OÙ ALLER');
    const cards = mk('div', 'im-cards', body);
    STATIONS.forEach((s, i) => {
      const here = s.id === level;
      const c = mk('button', 'im-card' + (here ? ' here' : ''), cards,
        `<div class="im-card-top">${finePointer ? `<kbd>${i + 1}</kbd>` : ''}<b>${s.name}</b></div><span>${s.desc}</span>${here ? '<em>VOUS ÊTES ICI</em>' : s.badge ? `<em>${s.badge}</em>` : ''}`);
      c.type = 'button';
      c.addEventListener('click', () => leaveTo(s.id));
    });
    const pl = mk('div', 'im-row im-plants', body);
    mk('span', 'im-note', pl, 'Pages plantes :');
    for (const [page, name] of PLANT_PAGES) btn(pl, name + ' ↗', () => { location.href = plantsUrl(page); }, 'small');
    if (finePointer) note(`En jeu, ${K('Tab')} ouvre le sélecteur de domaines sans passer par ce menu.`).style.marginTop = '10px';

    // Ce qu'on peut faire ici, sans chercher la touche.
    const cur = stationOf(level);
    sec(`ICI · ${cur?.name || level}${level === 'hall' ? ' · ' + modeName() : ''}`);
    const r = mk('div', 'im-row', body);
    if (level === 'hall') {
      note(CREATIVE_PAUSED ? 'La galerie expose les travaux finis, préparés dans les domaines. Les outils de création (plantes, fumée…) y sont en pause pour l\'instant.' : 'La galerie expose les travaux finis. Le mode créatif ouvre les outils : plantes, fumée, peinture, construction.').style.margin = '0 0 10px';
      if (!CREATIVE_PAUSED) btn(r, creative ? 'REVENIR EN VISITE <kbd>X</kbd>' : '✦ PASSER EN MODE CRÉATIF <kbd>X</kbd>', () => { setCreative(!creative); render(); }, creative ? '' : 'prim');
    }
    const creating = inRoom() && (level !== 'hall' || creative);
    const w = levelWorld();
    if (w) btn(r, (level === 'hall' ? 'PLACER LES TRAVAUX FINIS' : 'ÉDITEUR') + ' <kbd>F2</kbd>', () => { closeMenu(false); toggleEditor(); }, 'prim');
    if (creating) {
      btn(r, 'CONSTRUCTION <kbd>B</kbd>', () => pressKey('KeyB'));
      btn(r, 'BROUILLARD <kbd>F</kbd>', () => pressKey('KeyF'));
      btn(r, 'SOURCES DE FUMÉE <kbd>V</kbd>', () => pressKey('KeyV'));
    }
    if (level === 'smoke') {
      btn(r, 'LÂCHER UNE BOUFFÉE <kbd>Espace</kbd>', () => smokeUI.spawn(), 'prim');
      btn(r, 'VIDER LE BAC <kbd>R</kbd>', () => smokeUI.clear());
    }
    if (creating || level === 'isles' || inRoom()) {
      const t = mk('div', 'im-row', body);
      t.style.marginTop = '10px';
      if (creating || level === 'isles') refreshers.push(check(t, 'Vol libre (G)', () => godMode, (v) => { godMode = v; verticalVelocity = 0; }));
      if (inRoom()) refreshers.push(check(t, 'Troisième personne (T)', () => thirdPerson, (v) => { thirdPerson = v; try { localStorage.setItem('inga-pov-antenne', v ? '1' : '0'); } catch { /* quota */ } }));
    }
    if (creating) {
      sec('OUTIL EN MAIN · 1–9 OU MOLETTE');
      for (const grp of TOOL_GROUPS) {
        const tr = mk('div', 'im-row im-tools', body);
        mk('span', 'im-tg', tr, grp);
        TOOLS.forEach((tl, k) => { if (tl.group === grp) btn(tr, `<kbd>${k + 1}</kbd> ${tl.name}`, () => { setTool(k); render(); }, 'small' + (k === toolIndex ? ' on' : '')).title = tl.desc; });
      }
    }
    if (w) {
      note(w.hasDraft() ? '● Un brouillon non enregistré dans le projet existe pour ce niveau (⌘S dans l\'éditeur pour l\'écrire).' : '✓ Pas de brouillon en attente pour ce niveau.').style.marginTop = '12px';
      if (islePresets.list.length) {
        sec('MODÈLES D\'ÎLES');
        note('Créés depuis l\'inspecteur d\'une île (« Enregistrer comme modèle »), posés depuis « ＋ Ajouter ».');
        for (const p of islePresets.list) {
          const row = mk('div', 'im-line', body, `<div>${p.name}<br><span>${Object.keys(p.params).length} réglage(s) modifié(s)</span></div>`);
          btn(row, 'Supprimer', async () => { if (!confirm(`Supprimer le modèle « ${p.name} » ?`)) return; await islePresets.remove(p.name); render(); }, 'small');
        }
      }
    }
  }
  // Le guide : ce qu'on peut changer dans chaque domaine, le domaine
  // courant en premier.
  function renderGuide() {
    note('La <b>galerie</b> expose les travaux finis ; on les prépare dans les <b>domaines</b>.');
    const order = [...STATIONS].sort((a, b) => (b.id === level) - (a.id === level));
    for (const s of order) {
      const c = mk('div', 'im-guide' + (s.id === level ? ' here' : ''), body);
      const h = mk('div', 'im-guide-h', c, `<b>${s.name}</b>${s.id === level ? '<em>ICI</em>' : ''}<span>${s.desc}</span>`);
      if (s.id !== level) btn(h, s.href ? 'Ouvrir ↗' : 'Y aller', () => leaveTo(s.id), 'small');
      mk('div', '', c, canHtml(s));
    }
  }
  // Tableau de bord du temps du monde : l'heure, le défilement, les néons,
  // le ciel et la lumière de la galerie.
  function renderMonde() {
    const W = worldApi, C = W.clock.state;
    const head = mk('div', 'im-clock', body);
    const upd = () => {
      const el = Math.round(Math.asin(W.skyLook.sunDir.y) * 180 / Math.PI);
      head.innerHTML = `<b>${hourLabel(C.hour)}</b><span>Soleil ${el}° · ${C.playing ? 'le temps passe' : 'temps arrêté'} · un jour en ${C.cycleMin} min${level !== 'hall' ? ' · le temps ne passe que dans la galerie' : ''}</span>`;
    };
    upd();
    infoTimer = setInterval(() => { upd(); for (const r of refreshers) r(); }, 500);
    sec('HEURE');
    refreshers.push(slider(body, 'Heure (0–24)', 0, 24, 0.05, () => C.hour, (v) => W.clock.set('hour', v)));
    const pr = mk('div', 'im-row', body);
    for (const [name, h] of [['Aube', 6.4], ['Matin', 9], ['Midi', 13], ['Heure dorée', 18.6], ['Coucher', 19.9], ['Heure bleue', 20.7], ['Nuit', 23.5]]) btn(pr, name, () => { W.clock.set('hour', h); render(); }, 'small');
    sec('DÉFILEMENT');
    refreshers.push(check(body, 'Le temps passe', () => C.playing, (v) => W.clock.set('playing', v)));
    refreshers.push(slider(body, 'Durée d\'un jour complet (minutes)', 4, 60, 1, () => C.cycleMin, (v) => W.clock.set('cycleMin', v)));
    refreshers.push(slider(body, 'La nuit passe plus vite (×)', 1, 4, 0.1, () => C.nightFast, (v) => W.clock.set('nightFast', v)));
    sec('NÉONS');
    const nr = mk('div', 'im-row', body);
    for (const [id, name] of [['auto', 'AUTO (au crépuscule)'], ['on', 'ALLUMÉS'], ['off', 'ÉTEINTS']]) btn(nr, name, () => { W.look.neon = id; W.saveLook(); render(); }, W.look.neon === id ? 'on' : '');
    refreshers.push(slider(body, 'Intensité des néons', 0, 2.5, 0.05, () => W.look.neonGain, (v) => { W.look.neonGain = v; W.saveLook(); }));
    sec('ARCHIPEL');
    let seedNow = 7;
    try { seedNow = +localStorage.getItem('ingaArchiSeed') || 7; } catch { /* stockage indisponible */ }
    note(`Graine actuelle : ${seedNow}. Un nouvel archipel remplace les îles de la galerie (îlots adossés, lianes, végétation variée) ; il reste en brouillon (F2 → Enregistrer pour le garder dans le projet).`);
    const ar = mk('div', 'im-row', body);
    btn(ar, 'Nouvel archipel', () => { newArchipelago(1 + Math.floor(Math.random() * 9998)); render(); }, 'prim');
    btn(ar, 'Archipel d\'origine', () => { newArchipelago(7); render(); });
    sec('SPOTS DES ŒUVRES');
    refreshers.push(slider(body, 'Intensité des spots (lumière des œuvres)', 0, 3, 0.05, () => W.look.spotGain, (v) => { W.look.spotGain = v; W.saveLook(); }));
    sec('CIEL');
    refreshers.push(slider(body, 'Étoiles', 0, 2.5, 0.05, () => W.celestial.uniforms.uStars.value, (v) => { W.celestial.uniforms.uStars.value = v; }));
    refreshers.push(slider(body, 'Voie lactée', 0, 2.5, 0.05, () => W.celestial.uniforms.uMilkyGain.value, (v) => { W.celestial.flags.milkyGain = v; W.celestial.uniforms.uMilkyGain.value = v; }));
    const cr = mk('div', 'im-row', body);
    refreshers.push(check(cr, 'Lune', () => W.celestial.flags.moon, (v) => { W.celestial.flags.moon = v; }));
    refreshers.push(check(cr, 'Géante gazeuse', () => W.celestial.flags.planet, (v) => { W.celestial.flags.planet = v; }));
    refreshers.push(slider(body, 'Taille de la géante gazeuse (° de rayon)', 5, 40, 0.5, () => Math.asin(W.celestial.uniforms.uPlanetR.value) * 180 / Math.PI, (v) => W.celestial.setPlanetSize(v)));
    sec('LUMIÈRE DE LA GALERIE');
    refreshers.push(slider(body, 'Force du soleil', 0.4, 1.6, 0.02, () => W.look.sunGain, (v) => { W.look.sunGain = v; W.saveLook(); }));
    refreshers.push(slider(body, 'Lumière du ciel (ambiance)', 0, 0.6, 0.01, () => W.look.ambient, (v) => { W.look.ambient = v; W.saveLook(); }));
    refreshers.push(slider(body, 'Adaptation de l\'œil la nuit', 1, 3, 0.05, () => W.look.nightExposure, (v) => { W.look.nightExposure = v; W.saveLook(); }));
    const tr = mk('div', 'im-row', body);
    mk('span', 'im-note', tr, 'Rendu des couleurs :');
    for (const [id, name] of [['aces', 'ACES (actuel)'], ['agx', 'AgX (naturel)'], ['neutral', 'Neutre']]) btn(tr, name, () => { W.look.tone = id; W.saveLook(); W.applyTone(); render(); }, 'small' + (W.look.tone === id ? ' on' : ''));
  }
  function renderKeys() {
    note(`Touches de <b>${stationOf(level)?.name || level}</b>${level === 'hall' ? ` en ${modeName().toLowerCase()}` : ''}. Elles suivent la position des touches : ZQSD en AZERTY, WASD en QWERTY.`);
    mk('div', 'im-keys', body, keyGroupsHtml(keyGroups()));
  }
  function renderRender() {
    sec('QUALITÉ (recharge la page)');
    const qRow = mk('div', 'im-row', body);
    for (const q of QUALITIES) {
      btn(qRow, QUALITY_LABEL[q], () => {
        const url = new URL(location.href);
        url.searchParams.set('q', q);
        location.href = url.toString();
      }, q === QUALITY ? 'on' : '');
    }
    note('LÉGER convient aux ordinateurs portables ; ÉLEVÉ demande une bonne carte graphique.').style.marginTop = '6px';
    sec('LUMIÈRE');
    refreshers.push(
      slider(body, 'Soleil', 0, 7, 0.05, () => sun.intensity, (v) => { sun.intensity = v; }),
      slider(body, 'Ciel (hémisphérique)', 0, 3, 0.02, () => skyHemi.intensity, (v) => { skyHemi.intensity = v; }),
      slider(body, 'Ambiance (envmap)', 0, 1, 0.01, () => scene.environmentIntensity, (v) => { scene.environmentIntensity = v; }),
      check(body, 'Ombres du soleil', () => sun.castShadow, (v) => { sun.castShadow = v; }),
    );
    if (gtaoPass) {
      sec('OCCLUSION AMBIANTE');
      refreshers.push(check(body, 'Activée', () => AO.on, (v) => { AO.on = v; applyAO(); }));
      refreshers.push(slider(body, 'Force', 0, 4, 0.05, () => AO.strength, (v) => { AO.strength = v; applyAO(); }));
      refreshers.push(slider(body, 'Rayon (m)', 0.3, 6, 0.05, () => AO.radius, (v) => { AO.radius = v; applyAO(); }));
    }
    if (bloomPass || fogPass) sec('EFFETS');
    if (bloomPass) refreshers.push(check(body, 'Bloom', () => bloomPass.enabled, (v) => { bloomPass.enabled = v; }));
    if (fogPass) refreshers.push(check(body, 'Brouillard volumétrique', () => fogPass.enabled, (v) => { fogPass.enabled = v; }));
  }
  function renderInfo() {
    const g = mk('div', 'im-stat', body);
    const upd = () => {
      const ri = renderer.info.render, mem = renderer.info.memory;
      const c = camera.position;
      g.innerHTML = [
        ['Domaine', (stationOf(level)?.name || level) + (level === 'hall' ? ' · ' + modeName() : '')], ['Qualité', QUALITY_LABEL[QUALITY]], ['Images / s', fpsNow || '…'],
        ['Résolution interne', `${renderScale.toFixed(2)} × (${renderer.domElement.width} × ${renderer.domElement.height} px)`],
        ['Appels de dessin (dernière passe)', ri.calls], ['Triangles (dernière passe)', Math.round(ri.triangles / 1000) + ' k'],
        ['Géométries · textures', `${mem.geometries} · ${mem.textures}`],
        ['Caméra', `${c.x.toFixed(1)}, ${c.y.toFixed(1)}, ${c.z.toFixed(1)}`],
        ['Îles (galerie · atelier)', `${isles.items.size} · ${labIsles.items.size}`],
      ].map(([a, b]) => `<span>${a}</span><span>${b}</span>`).join('');
    };
    upd();
    infoTimer = setInterval(upd, 500);
  }
  function render() {
    clearInterval(infoTimer);
    refreshers = [];
    body.innerHTML = '';
    for (const [id, b] of tabBtns) b.classList.toggle('on', id === tab);
    titleEl.innerHTML = `INGA <span>· ${stationOf(level)?.name || level}${level === 'hall' ? ' · ' + modeName() : ''}</span>`;
    ({ stations: renderStations, monde: renderMonde, guide: renderGuide, keys: renderKeys, render: renderRender, info: renderInfo }[tab] || renderStations)();
    for (const r of refreshers) r();
  }

  // Occlusion ambiante : assombrit les creux et les angles. Réglages gardés.
  await bootYield();
  const AO = { on: true, strength: 1.1, radius: 0.9 };
  await bootYield();
  try { Object.assign(AO, JSON.parse(localStorage.getItem('ingaAO')) || {}); } catch { /* réglages illisibles */ }
  function applyAO() {
    if (!gtaoPass) return;
    gtaoPass.enabled = AO.on;
    gtaoPass.updateGtaoMaterial({ scale: AO.strength, radius: AO.radius });
    try { localStorage.setItem('ingaAO', JSON.stringify(AO)); } catch { /* quota */ }
  }
  await bootYield();
  applyAO();

  await bootYield();
  let dmOpen = false;
  await bootYield();
  menuIsOpen = () => dmOpen;
  function openMenu() {
    if (!started || PUBLIC) return; // édition publique : pas de menu
    sw.hide?.();
    arrival.classList.remove('open');
    dmOpen = true;
    dm.style.display = 'block';
    render();
    devMenuSuppress = performance.now();
    document.exitPointerLock?.();
  }
  function closeMenu(relock = true) {
    dmOpen = false;
    dm.style.display = 'none';
    clearInterval(infoTimer);
    // May be refused right after an Escape unlock; the next canvas click
    // relocks anyway.
    if (relock && started && !freeMouse() && !editor.isOpen && finePointer) {
      try { renderer.domElement.requestPointerLock?.()?.catch?.(() => {}); } catch { /* geste requis */ }
    }
  }
  // Fumée, îles et autres pages gèrent eux-mêmes la souris.
  await bootYield();
  const leaveTo = (id) => { const s = stationOf(id); closeMenu(!s?.href && id !== 'smoke' && id !== 'beton' && id !== 'isles'); goStation(id); };
  await bootYield();
  document.querySelector('#menuBtn').addEventListener('click', (e) => { e.stopPropagation(); if (dmOpen) closeMenu(); else openMenu(); });
  // Escape inside pointer lock never reaches keydown: the browser only
  // releases the lock. Catch that release and open the menu — unless the
  // unlock came from a panel (suppress window), the Tab selector was up, or
  // another tool is open.
  await bootYield();
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement || !started || dmOpen || editor.isOpen || fogBrush.open || smokeSrcUI.open || builder.ui.open) return;
    if (sw.open) { sw.hide(); return; }
    if (performance.now() - devMenuSuppress < 400) return;
    if (panel.style.display === 'block') return;
    openMenu();
  });
  // Capture phase: runs before the art-panel Escape handler, so an open
  // panel swallows this Escape instead of also opening the menu. While the
  // menu is open, the game gets no keys at all.
  await bootYield();
  window.addEventListener('keydown', (e) => {
    if (dmOpen) {
      if (typingIn(e)) return;
      e.stopImmediatePropagation();
      if (e.repeat) return;
      const d = /^(Digit|Numpad)([1-9])$/.exec(e.code);
      if (e.code === 'Escape') closeMenu();
      else if (e.code === 'F2') { e.preventDefault(); closeMenu(false); toggleEditor(); }
      else if (e.code === 'KeyX' && level === 'hall') { setCreative(!creative); render(); }
      else if (d && +d[2] <= STATIONS.length) leaveTo(STATIONS[+d[2] - 1].id);
      else if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
        const i = TABS.findIndex(([id]) => id === tab);
        setTab(TABS[(i + (e.code === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length][0]);
      } else if (e.code === 'Tab') { e.preventDefault(); setTab('stations'); }
      return;
    }
    if (e.code !== 'Escape' || e.repeat) return;
    if (sw.open) { sw.hide(); return; }
    if (!started || editor.isOpen || document.pointerLockElement || fogBrush.open || smokeSrcUI.open || builder.ui.open) return;
    if (panel.style.display === 'block') return;
    openMenu();
  }, true);
}

await bootYield();
let scaleLock = 0; // dev : résolution figée pour les mesures (window.__inga.setScale)
// DÉTAIL DEVANT UNE ŒUVRE : arrêté devant une toile (vue spectateur ou
// première personne), la vue est quasi immobile — on monte la résolution à
// celle de l'écran (jusqu'à ×2 sur téléphone), et sur téléphone on charge la
// photo de l'œuvre en pleine définition (une seule fois, pour celle-là). En
// repartant, la résolution redescend.
const detailBoost = { on: false, base: 1, t: 0 };
// FLASHS BLANCS : changer la résolution redimensionne la toile, qui est vidée.
// Fait après le rendu (fin d'image), le navigateur affichait une toile vide
// jusqu'à l'image suivante — un éclair clair. La nouvelle résolution est donc
// seulement notée ici, et appliquée juste AVANT de dessiner l'image suivante.
let pendingScale = 0;
function setRenderScale(v) { renderScale = v; pendingScale = v; }
function applyPendingScale() {
  if (!pendingScale) return;
  renderer.setPixelRatio(pendingScale); composer.setPixelRatio(pendingScale);
  pendingScale = 0;
}
let lastScaleUp = 0;
const _artHi = new Set();
function upgradeArt(w) {
  if (QUALITY !== 'low' || !w?.o || _artHi.has(w.o.id)) return;
  _artHi.add(w.o.id);
  const piece = artPieces.find((p) => p.o === w.o);
  if (!piece) return;
  const mat = [].concat(piece.mesh.material)[0], base = import.meta.env.BASE_URL + 'assets/oeuvres/' + w.o.id + '/';
  artTexLoader.load(base + 'couleur.jpg', (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = artAniso; const old = mat.map; mat.map = t; mat.emissiveMap = t; old?.dispose(); if (cartelWork?.o === w.o) ctZoom.style.display = 'none'; /* la loupe repasse en pleine définition */ });
  artTexLoader.load(base + 'relief.jpg', (t) => { t.anisotropy = artAniso; const old = mat.normalMap; if (old) { mat.normalMap = t; old.dispose(); } });
}
function artDetailStep(dt) {
  if (scaleLock || level !== 'hall') return;
  const want = viewSt.on && Math.max(viewSt.sE || 0, viewSt.f || 0) > 0.7 && playerSpeed < 0.25;
  detailBoost.t = want ? detailBoost.t + dt : 0;
  if (!detailBoost.on && detailBoost.t > 0.5) {
    const target = Math.min(devicePixelRatio, isCoarse ? 2.0 : Math.max(Q.maxScale, 1.5));
    if (target > renderScale + 0.05) { detailBoost.on = true; detailBoost.base = renderScale; setRenderScale(target); }
    upgradeArt(viewSt.best);
  } else if (detailBoost.on && !want) { detailBoost.on = false; setRenderScale(detailBoost.base); }
}
function adaptResolution(now) {
  fpsFrames++;
  const span = now - fpsT0;
  if (span < 1.5) return;
  const fps = fpsFrames / span;
  fpsFrames = 0;
  fpsT0 = now;
  fpsNow = Math.round(fps);
  if (document.hidden || scaleLock) return;
  // Pendant le détail devant une œuvre : on n'y touche pas, sauf si ça
  // devient vraiment trop lent (on rend alors la résolution d'avant).
  if (detailBoost.on) { if (fps < 20) { detailBoost.on = false; setRenderScale(detailBoost.base); } return; }
  const cap = Math.min(devicePixelRatio, Q.maxScale);
  let next = renderScale;
  if (fps < 40) next = Math.max(Q.minScale, renderScale * (fps < 25 ? 0.8 : 0.9));
  // (pas plus d'une hausse toutes les 6 s : la résolution n'oscille pas)
  else if (fps > 57 && now - lastScaleUp > 6) { next = Math.min(cap, renderScale * 1.08); if (next > renderScale + 0.02) lastScaleUp = now; }
  if (Math.abs(next - renderScale) > 0.02) setRenderScale(next);
  // Délestage : la résolution est déjà au plus bas et ça ne suit toujours pas
  // → on coupe un effet coûteux (deux mesures lentes d'affilée), du moins
  // visible au plus visible. Gardé pour la prochaine visite : on démarre un
  // cran de qualité plus bas (sans toucher au choix fait dans le menu).
  if (started && level === "hall" && renderScale <= Q.minScale + 0.01 && fps < 40) {
    if (++slowWindows >= 2 && shedLevel < SHED.length) {
      slowWindows = 0;
      shedLevel++;
      if (shedLevel >= 2 && QUALITY !== "low") {
        try { localStorage.setItem("inga-quality-auto", QUALITIES[QUALITIES.indexOf(QUALITY) - 1]); } catch { /* stockage indisponible */ }
      }
    }
  } else slowWindows = 0;
  for (let i = 0; i < shedLevel; i++) SHED[i]();
}
await bootYield();
let shedLevel = 0, slowWindows = 0;
await bootYield();
const SHED = [
  () => { if (gtaoPass) gtaoPass.enabled = false; },
  () => { if (fogPass) fogPass.enabled = false; },
  () => { if (bloomPass) bloomPass.enabled = false; },
  () => { if (smaaPass) smaaPass.enabled = false; },
  () => { Q.shadowEvery = Math.max(Q.shadowEvery, 4); },
];

if (import.meta.env.DEV) window.__inga = { works, get entryMirror() { return entryMirror; }, setFov(v) { POV_HFOV = v; updateCamFov(level); }, set fp(v) { viewSt.forceOff = v; }, BRIDGE_DECKS, get view() { return viewSt; }, Q, refreshSkyEnv, camBob, get yaw() { return yaw; }, get started() { return started; }, get lockRefused() { return lockRefused; }, set lockRefused(v) { lockRefused = v; }, mouseLook, get seated() { return !!seated; }, setPlantGrow: (f) => { plantClock = f * PLANT_GROW_S; }, world: worldApi, craft, setWalk, toggleCraft, get walkMode() { return walkMode; }, plantVine, vines, vineAim, throwTornado, tornados, throwGum, gums, fireGun, fireHadoken, shots, paintDecals, renderer, gtaoPass, GTAOPass, sun, mannequin, placeDummy, shootPaint, paintSplats, builder, vacs: smokeVacs, throwBall, throwAir, airBalls, setTool, balls, smoke: { get hall3d() { return roomSmoke(); }, s3d: smoke3d, setAlgo: bacSetAlgo, spawn: bacSpawn, s2d: smoke2d, bac2d, ms: () => bacMs, sources: smokeSources, ui: smokeSrcUI, FL, tick: bacFluidTick, density: () => bacD0 }, camera, canOccupy, walkGround, door, scene, look: (y, p) => { yaw = y; pitch = p; }, setLevel, quality: QUALITY, scale: () => renderScale, composer, isles, labIsles, editor, hallWorld, labWorld, enter, setScale: (v) => { scaleLock = v; renderScale = v; renderer.setPixelRatio(v); composer.setPixelRatio(v); } };

// ---- Œuvres : regard guidé et cartel flottant ------------------------------
// Devant une œuvre (une zone invisible face à elle), si le visiteur ne
// bouge pas la souris, son regard glisse doucement vers le meilleur cadrage
// (le centre de l'œuvre) — jamais contre lui : au moindre geste, ça s'efface,
// et seulement s'il regarde déjà à peu près vers elle. Un petit cartel
// flotte à côté de l'œuvre (titre, dimensions) ; quand le regard est posé
// dessus un instant, il glisse vers le bord de l'écran, sans gêner la vue,
// et se déplie (technique, année, texte).
const cartel = document.createElement('div');
cartel.id = 'cartel';
cartel.innerHTML = '<div class="ct-in"><b></b><span></span><div class="ct-more"><div class="ct-zoom"><i>Détail</i></div><p class="ct-tech"></p><p class="ct-txt"></p><em>E · fiche de l\'œuvre</em></div></div>';
document.body.append(cartel);
const ctZoom = cartel.querySelector('.ct-zoom'), ctTitle = cartel.querySelector('b'), ctDims = cartel.querySelector('span'), ctTech = cartel.querySelector('.ct-tech'), ctTxt = cartel.querySelector('.ct-txt');
let cartelWork = null, lockT = 0, ctX = -1, ctY = -1;
const panelAt = new THREE.Vector3(); // où le visiteur a ouvert la fiche
// Le détail le plus riche de chaque œuvre (calculé avec son relief : meta.json).
for (const w of works) if (w.o) fetch(import.meta.env.BASE_URL + 'assets/oeuvres/' + w.o.id + '/meta.json').then((r) => r.json()).then((m) => { w.detail = m.detail; w.px = m.px; }).catch(() => {});
const _ctV = new THREE.Vector3();
// ---- L'avatar-antenne -------------------------------------------------------
// Chaque être vivant est une antenne entre la terre et le ciel : une tige de
// lumière très fine (plus large au pied, effilée vers le haut), une tête
// ronde lumineuse au sommet, un fil qui monte vers le ciel en s'effaçant, un
// halo au sol sous les pieds. Des impulsions remontent le long de la tige.
// Il penche dans le sens de la marche et se redresse comme une antenne. Pas
// d'ombre, pas d'éclairage : de la lumière seule (presque rien à calculer).
const antenna = (() => {
  const H = 1.5, HEAD = 0.1;
  const U = { uTime: { value: 0 }, uOpacity: { value: 0 }, uLean: { value: new THREE.Vector2() }, uH: { value: H }, uSpark: { value: 0 }, uGap: { value: 0 } };
  const glowMat = (frag, extra = '') => new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    vertexShader: `
      uniform vec2 uLean; uniform float uH; varying float vY; varying vec3 vN; varying vec3 vV; ${extra}
      void main() {
        vec3 p = position;
        float k = clamp(p.y / uH, 0.0, 1.6);
        p.xz += uLean * k * k;
        vY = position.y;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uTime, uOpacity, uH, uSpark, uGap; varying float vY; varying vec3 vN; varying vec3 vV;
      float sq(float x) { return x * x; } // (pow(x, 2.0) est indéfini pour x < 0 : NaN, des points noirs dans le miroir)
      ${frag}`,
  });
  // La tige : un cœur clair, des bords qui s'illuminent (fantôme), des
  // impulsions qui montent.
  const stemMat = glowMat(`void main() {
      float fr = pow(1.0 - abs(dot(vN, vV)), 1.6);
      float flick = 0.82 + 0.18 * sin(vY * 47.0 - uTime * 11.0) * sin(vY * 13.0 + uTime * 3.7);
      // Un fluide d'énergie monte de la terre, un autre descend du ciel : deux
      // trains d'ondes qui se croisent dans la tige, ondulants.
      float w = 0.08 * sin(vY * 9.0 + uTime * 2.3);
      float up = exp(-sq((fract(vY * 0.85 - uTime * 0.62 + w) - 0.5) * 7.0));
      float dn = exp(-sq((fract(vY * 0.7 + uTime * 0.8 - w + 0.37) - 0.5) * 8.0));
      float pulse = up;
      // Bleu électrique : plus profond au pied, plus vif vers la tête.
      vec3 col = mix(vec3(0.05, 0.34, 1.0), vec3(0.16, 0.66, 1.0), smoothstep(0.0, uH, vY));
      gl_FragColor = vec4(col * (0.9 + 2.4 * fr) * flick + vec3(0.3, 0.85, 1.0) * up * 1.25 + vec3(0.55, 0.45, 1.0) * dn * 1.1
        + vec3(0.7, 0.92, 1.0) * (exp(-sq((uH - vY) * 9.0)) * (0.6 + 4.0 * uSpark)),
        (0.62 + 0.38 * fr + 0.18 * (up + dn) + uSpark * exp(-sq((uH - vY) * 6.0))) * uOpacity);
    }`);
  const headMat = glowMat(`void main() {
      float fr = pow(1.0 - abs(dot(vN, vV)), 2.0);
      float breath = 0.85 + 0.15 * sin(uTime * 1.7);
      gl_FragColor = vec4(mix(vec3(0.18, 0.6, 1.0), vec3(0.05, 0.32, 1.0), fr) * (1.0 + 2.2 * fr) * breath * (1.0 + 1.6 * uSpark), (0.22 + 0.6 * fr + 0.3 * uSpark) * uOpacity);
    }`);
  // Le fil vers le ciel : de plus en plus ténu en montant, des impulsions.
  const skyMat = glowMat(`void main() {
      float h = (vY - uH) / 9.0;
      // Le lien au ciel : presque invisible, seules des gouttes d'énergie qui
      // descendent vers la tête le trahissent.
      float pulse = exp(-sq((fract(h * 3.0 + uTime * 0.5) - 0.5) * 9.0));
      float a = (1.0 - smoothstep(0.0, 0.8, h)) * (0.03 + 0.35 * pulse);
      gl_FragColor = vec4(vec3(0.1, 0.5, 1.0) * (1.1 + 1.6 * pulse), a * uOpacity);
    }`);
  // Un cône très léger ; la tige monte 4 cm DANS la tête : au repos, elles se
  // touchent (seule la marche soulève la tête).
  const stemGeo = new THREE.CylinderGeometry(0.017, 0.036, H, 12, 24, true).translate(0, H / 2, 0);
  const headGeo = new THREE.SphereGeometry(HEAD, 24, 16); // posée en position (voir update)
  // La tête se pose exactement sur le sommet de la tige (ni dedans, ni au-dessus).
  const HEAD_Y = H + HEAD * 0.97;
  const skyGeo = new THREE.CylinderGeometry(0.0025, 0.004, 9, 6, 8, true).translate(0, H + HEAD * 1.8 + 4.5, 0);
  const group = new THREE.Group();
  // L'arc entre la tige et la tête : un filament ténu qui grésille quand la
  // tête se décolle (en marche), une petite décharge quand elle revient se
  // poser (à l'arrêt) — les deux fluides se rejoignent à la jonction.
  const arcMat = glowMat(`void main() {
      float y = vY;
      float n = fract(sin(floor(uTime * 38.0) * 12.9898 + floor(y * 40.0) * 78.233) * 43758.5453);
      float crackle = step(0.35, n) * (0.6 + 0.4 * sin(uTime * 90.0 + y * 60.0));
      float a = clamp(uGap * 12.0, 0.0, 1.0) * 0.35 * crackle + uSpark * (0.6 + 0.4 * crackle);
      gl_FragColor = vec4(vec3(0.75, 0.95, 1.0) * (1.4 + 3.0 * uSpark), a * uOpacity);
    }`);
  const arcGeo = new THREE.CylinderGeometry(0.005, 0.005, 1, 6, 12, true).translate(0, 0.5, 0);
  const stem = new THREE.Mesh(stemGeo, stemMat), head = new THREE.Mesh(headGeo, headMat), sky = new THREE.Mesh(skyGeo, skyMat), arc = new THREE.Mesh(arcGeo, arcMat);
  for (const m of [stem, head, sky, arc]) { m.renderOrder = 3; m.frustumCulled = false; group.add(m); }
  // Le halo au sol : la terre.
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(110,190,255,0.9)'); gr.addColorStop(0.35, 'rgba(40,120,255,0.3)'); gr.addColorStop(1, 'rgba(40,120,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const groundMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, opacity: 0 });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2), groundMat);
  ground.position.y = 0.012; ground.renderOrder = 3;
  group.add(ground);
  group.visible = false;
  scene.add(group);
  const prev = new THREE.Vector3(), vel = new THREE.Vector3(), lean = new THREE.Vector2(), leanV = new THREE.Vector2();
  let has = false, t = 0, lift = 0, spark = 0, sy = 1;
  return {
    group,
    mirror: 0, // > 0 : le miroir de l'entrée regarde (l'antenne s'y montre même en première personne)
    update(dt, feet, opacity, walking, sitK = 1, groundY = feet.y, halo = 0) {
      // Assis : la silhouette se tasse (la tête garde sa forme ronde).
      sy += (sitK - sy) * Math.min(1, dt * 6);
      group.scale.set(1, sy, 1); head.scale.set(1, 1 / sy, 1);
      t += dt;
      U.uTime.value = t;
      // En première personne, le corps passe sur le calque 1 : invisible pour
      // la caméra (elle est dedans), visible pour la caméra du miroir.
      const body = Math.max(opacity, this.mirror);
      U.uOpacity.value = body;
      for (const m of [stem, head, sky, arc]) { m.visible = body > 0.01; if (opacity > 0.01) { m.layers.set(0); m.layers.enable(1); } else m.layers.set(1); }
      groundMat.opacity = Math.max(opacity, halo) * (0.55 + 0.1 * Math.sin(t * 1.7));
      group.visible = body > 0.01 || halo > 0.01;
      if (!has) { prev.copy(feet); has = true; }
      // Penche dans le sens de la marche (ressort amorti), puis se redresse.
      vel.subVectors(feet, prev).divideScalar(Math.max(dt, 1e-3)); prev.copy(feet);
      const tx = THREE.MathUtils.clamp(vel.x * 0.035, -0.18, 0.18), tz = THREE.MathUtils.clamp(vel.z * 0.035, -0.18, 0.18);
      leanV.x += ((tx - lean.x) * 60 - leanV.x * 9) * dt; leanV.y += ((tz - lean.y) * 60 - leanV.y * 9) * dt;
      lean.x += leanV.x * dt; lean.y += leanV.y * dt;
      U.uLean.value.copy(lean);
      // En marche, la tête se soulève (elle ne doit jamais sembler tomber) et
      // suit le haut de la tige, toujours un peu décollée.
      const lm = Math.hypot(lean.x, lean.y);
      const wasUp = lift > 0.025;
      lift += ((walking ? 0.085 : 0) + lm * 0.3 - lift) * Math.min(1, dt * (walking ? 4 : 6));
      // La tête revient se poser : petite décharge.
      if (wasUp && lift <= 0.025) spark = 1;
      spark = Math.max(0, spark - dt * 2.2);
      U.uSpark.value = spark * spark;
      U.uGap.value = lift;
      head.position.set(lean.x * 1.02, HEAD_Y + lift + (walking ? Math.sin(t * 7.5) * 0.01 : 0), lean.y * 1.02);
      sky.position.set(head.position.x, head.position.y - HEAD_Y, head.position.z);
      // L'arc : du sommet de la tige (penché) jusqu'au bas de la tête.
      arc.position.set(lean.x, H - 0.04, lean.y);
      arc.scale.set(1, Math.max(0.02, lift + 0.08), 1);
      arc.visible = body > 0.01 && (lift > 0.01 || spark > 0.01);
      group.position.copy(feet);
      // Le reflet au sol reste au sol (il ne décolle pas avec un saut).
      ground.position.y = (groundY - feet.y) / sy + 0.012;
    },
  };
})();

// ---- Le miroir de l'entrée ----------------------------------------------------
// Un grand miroir debout contre le mur du fond de l'entrée, là où l'on arrive :
// on se retourne et l'on se voit — en antenne, même en première personne. De
// loin, il prolonge toute la perspective du couloir jusqu'à la galerie.
// Technique : le Reflector de Three.js (une seconde caméra, symétrique de la
// nôtre par rapport au plan du miroir, dessine la scène dans une texture ; un
// plan de coupe oblique écarte ce qui est derrière la glace). Économies :
// - une seule image de reflet par image affichée (le composer dessine la
//   scène plusieurs fois : AO, SSR… sans cette garde, autant de reflets) ;
// - seulement dans l'entrée, face au miroir et à moins de 14 m ;
// - texture à 75 % de l'écran (38 % sur téléphone, sans anticrénelage ; une image sur deux, sans les îles) ;
// - la caméra du miroir voit le calque 1 : celui de l'antenne en première
//   personne (notre propre caméra, elle, ne le voit pas).
const entryMirror = (() => {
  const W = 1.15, H = 2.3, X = (ENTRY.x0 + ENTRY.chX0) / 2, Z = ENTRY.z0 + 0.035, Y0 = 0.12;
  const k = isCoarse ? 0.38 : 0.75;
  const shader = {
    name: 'IngaMirror',
    uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
    vertexShader: `
      uniform mat4 textureMatrix; varying vec4 vUvP; varying vec2 vUv2;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vUvP = textureMatrix * vec4(position, 1.0); vUv2 = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      uniform vec3 color; uniform sampler2D tDiffuse; varying vec4 vUvP; varying vec2 vUv2;
      #include <logdepthbuf_pars_fragment>
      float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main() {
        #include <logdepthbuf_fragment>
        vec3 base = texture2DProj(tDiffuse, vUvP).rgb;
        // Une glace ancienne, à peine : le tain s'assombrit sur les bords et
        // au pied, un très léger voile piqueté.
        vec2 e = min(vUv2, 1.0 - vUv2);
        float edge = smoothstep(0.0, 0.05, min(e.x * 2.0, e.y));
        float foot = smoothstep(0.0, 0.18, vUv2.y);
        float speck = step(0.996, h21(floor(vUv2 * vec2(230.0, 460.0))));
        vec3 c = base * color * mix(0.62, 1.0, edge) * mix(0.8, 1.0, foot);
        c = mix(c, vec3(0.05, 0.055, 0.05), speck * 0.5 + (1.0 - edge) * 0.08);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  };
  const mirror = new Reflector(new THREE.PlaneGeometry(W, H), {
    shader, color: 0xd2d6d2, clipBias: 0.003, multisample: isCoarse ? 0 : 2,
    textureWidth: Math.round(innerWidth * k), textureHeight: Math.round(innerHeight * k),
  });
  mirror.position.set(X, Y0 + H / 2, Z);
  mirror.camera.layers.enable(1);
  // Le cadre : un fin profil de bronze sombre, et un socle de pierre.
  const fm = new THREE.MeshStandardMaterial({ color: 0x2a2620, metalness: 0.85, roughness: 0.38 });
  const frame = new THREE.Group(), T = 0.035, D = 0.05;
  for (const [w, h, x, y] of [[W + 2 * T, T, 0, H / 2 + T / 2], [W + 2 * T, T, 0, -H / 2 - T / 2], [T, H, -W / 2 - T / 2, 0], [T, H, W / 2 + T / 2, 0]]) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, D), fm);
    b.position.set(x, y, -D / 2 + 0.008); b.castShadow = true; b.receiveShadow = true; frame.add(b);
  }
  frame.position.copy(mirror.position);
  const sock = new THREE.Mesh(new THREE.BoxGeometry(W + 0.2, Y0 - 0.002, 0.16), new THREE.MeshStandardMaterial({ color: 0x8a8a84, roughness: 0.85 }));
  sock.position.set(X, (Y0 - 0.002) / 2, ENTRY.z0 + 0.08); sock.receiveShadow = true;
  scene.add(mirror, frame, sock);
  const base = mirror.onBeforeRender;
  let lastF = -1, on = false;
  mirror.onBeforeRender = function (r, s, c) {
    // Une fois par image, et jamais pendant une passe à matière imposée
    // (normales de l'AO…) : le reflet serait faux.
    if (!on || s.overrideMaterial || frameCount === lastF) return;
    // Téléphone (mesuré : le reflet triplait le coût de l'image dans
    // l'entrée) : reflet recalculé une image sur deux, et sans les îles —
    // au fond du couloir, derrière la baie, elles n'y font que quelques pixels.
    if (isCoarse && frameCount - lastF < 2) return;
    lastF = frameCount;
    const iv = isles.root.visible;
    if (isCoarse) isles.root.visible = false;
    base.call(this, r, s, c);
    isles.root.visible = iv;
  };
  addEventListener('resize', () => mirror.getRenderTarget().setSize(Math.round(innerWidth * k), Math.round(innerHeight * k)));
  return {
    mirror,
    // Avant chaque image : le miroir travaille-t-il ? (dans l'entrée, devant lui)
    step(eye) {
      const show = level === 'hall';
      mirror.visible = frame.visible = sock.visible = show;
      const dz = eye.z - Z, dx = eye.x - X;
      // (hors du cadre de la caméra, Three.js ne le dessine pas : pas de reflet calculé)
      on = !this.off && show && dz > 0 && dz < 14 && Math.abs(dx) < 4 && eye.z < HALL.doorZ + 0.5;
      // L'antenne apparaît dans la glace dès qu'on en est assez près pour s'y voir.
      antenna.mirror = on ? sstepM(9, 6, dz) : 0;
    },
  };
})();
function sstepM(e0, e1, x) { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); }

// ---- La vue : avatar (3ᵉ personne), spectateur, première personne ----------
// Trois points de vue, mélangés selon la SEULE position du personnage :
// - loin des œuvres : derrière l'avatar-antenne ;
// - dans la première zone devant une œuvre : la caméra glisse vers le point
//   de vue idéal (l'œuvre entière dans le cadre, bien en face) et l'avatar
//   s'efface — on ne fait plus que regarder ;
// - dans la seconde zone, plus près : la caméra rejoint les yeux (première
//   personne) pour les détails.
// Les zones se règlent sur la taille de chaque œuvre ; entre deux œuvres
// voisines, les points de vue se fondent l'un dans l'autre.
const _vE = new THREE.Euler();
const viewSt = { freeW: null, yaw0: 0, pitch0: 0, on: false, s: 0, f: 0, sE: 0, best: null, init: false, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), eye: new THREE.Vector3(), eyeQ: new THREE.Quaternion() };
const _vP = new THREE.Vector3(), _vC = new THREE.Vector3(), _vS = new THREE.Vector3(), _vT = new THREE.Vector3(), _vQs = new THREE.Quaternion(), _vM = new THREE.Matrix4(), _vUp = new THREE.Vector3(0, 1, 0), _vFeet = new THREE.Vector3();
const sstep = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const ceilAt = (x, z) => (x < PAPER.X1 + 0.3 ? PAPER.H : x > ROOM_E.X0 - 0.3 ? ROOM_E.H : z > CORR.z0 - 0.3 && z < CORR.z1 + 0.3 && Math.abs(x) > HALL.x ? CORR.height : HALL.wallTop);
// En portrait (téléphone), une grande toile ne tient pas en largeur : on cadre
// surtout la hauteur, et le point de vue ne recule jamais au-delà de 8 m.
// (téléphone en portrait : on recule assez pour voir l'œuvre en entier en largeur)
const workFit = (w) => Math.min(8, (Math.max(w.h, w.w / Math.max(camera.aspect, 0.5)) / 2) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.12 + 0.25);
function viewBegin(dt) {
  // Assis : la vue reste derrière l'avatar (posé sur le banc), libre à la
  // souris ; les zones des œuvres sont en pause.
  viewSt.on = level === 'hall' && started && !godMode && !editor.isOpen && !walkMode && !viewSt.forceOff;
  if (!viewSt.on) { antenna.update(dt, _vFeet.set(camera.position.x, camera.position.y - 1.58, camera.position.z), 0, false); viewSt.init = false; return false; }
  const eye = viewSt.eye.copy(camera.position), eyeQ = viewSt.eyeQ.copy(camera.quaternion);
  // Les zones des œuvres.
  let sw = 0, sMax = 0, f = 0, best = null;
  _vS.set(0, 0, 0); _vT.set(0, 0, 0);
  // Première personne : seule l'œuvre qu'on REGARDE compte (le cartel ne
  // s'ouvre pas pour une toile dans le dos).
  const fp = !thirdPerson, lfx = -Math.sin(yaw), lfz = -Math.cos(yaw);
  for (const w of seated ? [] : works) {
    if (!w.normal) continue;
    const dx = eye.x - w.center.x, dz = eye.z - w.center.z;
    const along = dx * w.normal.x + dz * w.normal.z;
    if (along < 0.15) continue;
    const lat = Math.abs(dx * w.normal.z - dz * w.normal.x);
    const F = workFit(w);
    // Zone spectateur resserrée : bien en face, et pas trop loin (on en sort
    // en quelques pas en arrière ou de côté).
    let gate = sstep(w.w / 2 + 0.6, w.w / 2 - Math.min(0.6, w.w * 0.15), lat);
    if (fp) { const dl = Math.hypot(dx, dz) || 1; gate *= sstep(0.45, 0.8, -(dx * lfx + dz * lfz) / dl); }
    // Entrée en douceur sur une plus longue distance (la caméra quitte
    // l'arrière de l'avatar sans à-coup) ; pleine vue à la même distance.
    const s = gate * sstep(F * 1.3 + 3.4, F * 1.0, along);
    if (s <= 0.001) continue;
    // Première personne : un passage long et doux (on approche des détails).
    const ff = sstep(Math.max(2.4, F * 1.05), Math.max(1.1, F * 0.4), along);
    f = Math.max(f, gate * ff);
    // Le point de vue spectateur reste centré sur l'œuvre mais AVANCE avec le
    // visiteur quand il s'approche (plus de saut entre la vue d'ensemble et
    // les yeux).
    _vP.copy(w.center).addScaledVector(w.normal, Math.max(0.6, Math.min(along + 1.2, F * 1.35)));
    // Hauteur : celle du centre de l'œuvre en vue d'ensemble, qui redescend
    // vers les yeux à mesure qu'on s'approche (pas de chute au passage en
    // première personne).
    const yk = THREE.MathUtils.clamp((along - F * 0.3) / (F * 0.75), 0, 1);
    _vP.y = THREE.MathUtils.clamp(THREE.MathUtils.lerp(eye.y + 0.1, w.center.y, yk * yk * (3 - 2 * yk)), 1.35, ceilAt(_vP.x, _vP.z) - 0.6);
    _vS.addScaledVector(_vP, s); _vT.addScaledVector(w.center, s); sw += s;
    if (s > sMax) { sMax = s; best = w; }
  }
  // Les poids des zones, adoucis (ils restent fonction de la position, mais
  // un pas ne fait jamais sauter la caméra).
  const kz = viewSt.init ? 1 - Math.exp(-dt / 0.3) : 1;
  viewSt.sS = (viewSt.sS ?? sMax) + (sMax - (viewSt.sS ?? sMax)) * kz;
  viewSt.fS = (viewSt.fS ?? f) + (f - (viewSt.fS ?? f)) * kz;
  const fz = viewSt.fS, sE = viewSt.sS * (1 - fz);
  viewSt.s = sMax; viewSt.f = fz; viewSt.sE = sE; viewSt.best = best;
  // Première personne (par défaut) : la caméra reste aux yeux, toujours. Les
  // zones ne servent plus qu'au cartel et au détail des œuvres. De l'antenne,
  // il reste le halo bleu sous les pieds (on le voit en baissant les yeux).
  viewSt.fp = fp;
  if (fp) {
    viewSt.sE = viewSt.sS; viewSt.f = 1;
    viewSt.freeW = null; viewSt.pos.copy(eye); viewSt.quat.copy(eyeQ); viewSt.init = true;
    if (seated) _vFeet.set(seated.px, seated.seat.top, seated.pz); else _vFeet.set(eye.x, eye.y - 1.58, eye.z);
    antenna.update(dt, _vFeet, 0, false, 1, seated ? seated.seat.top : walkGround(eye.x, eye.z).y, 0.75);
    return false;
  }
  // Derrière l'avatar : recule à l'horizontale, s'arrête avant les murs.
  const bx = Math.sin(yaw), bz = Math.cos(yaw);
  // Téléphone (écran étroit) : caméra plus proche, l'avatar reste lisible.
  const TPD = camera.aspect < 1 || TOUCH_UI ? 2.3 : 3.1;
  let dist = TPD;
  for (let d = 0.3; d <= TPD; d += 0.1) if (!canOccupy(eye.x + bx * d, eye.z + bz * d, true)) { dist = Math.max(0.6, d - 0.4); break; }
  // Recul adouci : se rapproche vite devant un mur, repart lentement.
  viewSt.dist = viewSt.init ? viewSt.dist + (dist - viewSt.dist) * (1 - Math.exp(-dt / (dist < viewSt.dist ? 0.06 : 0.45))) : dist;
  dist = viewSt.dist;
  // Au-dessus de l'épaule droite : l'avatar à gauche du centre, la vue dégagée.
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  let side = 0.5;
  for (let d = 0.15; d <= 0.5; d += 0.15) if (!canOccupy(eye.x + bx * dist + rx * d, eye.z + bz * dist + rz * d, true)) { side = Math.max(0, d - 0.2); break; }
  // (téléphone : caméra plus basse, à hauteur d'épaule — on voit le lieu, pas le plafond)
  _vC.set(eye.x + bx * dist + rx * side, Math.min(eye.y + (TOUCH_UI ? 0.25 : 0.55), ceilAt(eye.x, eye.z) - 0.4), eye.z + bz * dist + rz * side);
  // Mélange des positions, puis de l'orientation (spectateur : regard posé
  // sur l'œuvre, avec un peu du regard du visiteur pour qu'il se sente libre).
  if (sw > 0) {
    _vS.multiplyScalar(1 / sw); _vT.multiplyScalar(1 / sw);
    _vC.lerp(_vS, sE);
    _vM.lookAt(_vS, _vT, _vUp); _vQs.setFromRotationMatrix(_vM).slerp(eyeQ, 0.12);
  }
  _vC.lerp(eye, fz);
  // Le regard guidé vers l'œuvre cède TOUT DE SUITE au visiteur : au premier
  // geste (souris, doigt), on reprend l'orientation affichée telle quelle et la
  // souris/le pouce commandent seuls, sans aucune résistance. Le guidage ne
  // revient qu'après être sorti des zones (ou passé à une autre œuvre).
  if (viewSt.sS < 0.05 || (viewSt.freeW && best && best !== viewSt.freeW)) viewSt.freeW = null;
  if (!viewSt.freeW && sE > 0.01 && best && viewSt.init && performance.now() - lastLook < 120) {
    _vE.setFromQuaternion(viewSt.quat, 'YXZ');
    yaw = _vE.y + (yaw - viewSt.yaw0); pitch = THREE.MathUtils.clamp(_vE.x + (pitch - viewSt.pitch0), -1.35, 1.35);
    camera.rotation.set(pitch, yaw, 0); camera.updateMatrixWorld();
    eyeQ.copy(camera.quaternion); viewSt.eyeQ.copy(eyeQ);
    viewSt.freeW = best;
  }
  const free = !!viewSt.freeW;
  const tq = sw > 0 && !free ? eyeQ.clone().slerp(_vQs, sE) : eyeQ;
  if (!viewSt.init) { viewSt.pos.copy(_vC); viewSt.quat.copy(tq); viewSt.init = true; }
  // Position glissée, regard qui suit vite (la souris reste vive).
  // Plus amorti au milieu d'un passage de zone (là où la caméra voyage le plus).
  const mid = 4 * viewSt.sS * (1 - viewSt.sS) + 4 * fz * (1 - fz);
  viewSt.pos.lerp(_vC, 1 - Math.exp(-dt / (0.13 + 0.12 * Math.min(1, mid))));
  if (free) viewSt.quat.copy(tq); else viewSt.quat.slerp(tq, 1 - Math.exp(-dt / 0.045));
  viewSt.yaw0 = yaw; viewSt.pitch0 = pitch;
  // L'avatar : visible derrière lui, il s'efface vers le spectateur et la
  // première personne (et si la caméra le frôle).
  const camD = Math.hypot(viewSt.pos.x - eye.x, viewSt.pos.z - eye.z);
  const opacity = (1 - sE) * (1 - fz) * (1 - fz) * sstep(0.5, 1.1, camD);
  if (seated) _vFeet.set(seated.px, seated.seat.top, seated.pz); else _vFeet.set(eye.x, eye.y - 1.58, eye.z);
  antenna.update(dt, _vFeet, opacity, playerSpeed > 0.4 && grounded && !seated, seated ? 0.6 : 1, seated ? seated.seat.top : walkGround(eye.x, eye.z).y);
  camera.position.copy(viewSt.pos);
  camera.quaternion.copy(viewSt.quat);
  camera.updateMatrixWorld();
  if (fogPass) { fogPass.uniforms.uViewInv.value.copy(camera.matrixWorld); fogPass.uniforms.uCamPos.value.copy(camera.position); }
  return true;
}
function viewEnd() {
  camera.position.copy(viewSt.eye);
  camera.quaternion.copy(viewSt.eyeQ);
  camera.updateMatrixWorld();
}

// ---- Le cartel flottant -------------------------------------------------------
// Il apparaît dans la zone spectateur d'une œuvre (titre, dimensions) ; quand
// on y reste un instant sans bouger, il glisse au bord de l'écran et se
// déplie (loupe sur le détail le plus riche, technique, texte).
function artFocusStep(dt) {
  // La fiche d'une œuvre se referme quand on s'éloigne d'elle (70 cm).
  { const ep = viewSt.on ? viewSt.eye : camera.position; if (panel.style.display === 'block' && Math.hypot(ep.x - panelAt.x, ep.z - panelAt.z) > 0.7) panel.style.display = 'none'; }
  const best = viewSt.on && viewSt.s > 0.3 && panel.style.display !== 'block' ? viewSt.best : null;
  lockT = best && viewSt.sE > 0.85 && playerSpeed < 0.3 ? lockT + dt : Math.max(0, lockT - dt * 2);

  // Le cartel.
  if (best !== cartelWork) {
    cartelWork = best;
    if (best) {
      const o = best.o || {};
      ctTitle.textContent = best.name;
      ctDims.textContent = [o.largeur_cm && `${o.largeur_cm} × ${o.hauteur_cm} cm`, o.annee].filter(Boolean).join(' · ');
      ctTech.textContent = o.technique || '';
      ctTxt.textContent = best.desc || '';
      ctX = -1;
      ctZoom.style.display = 'none';
    }
  }
  // La loupe : un endroit de la toile agrandi (une fois le détail connu).
  if (best && best.detail && ctZoom.style.display === 'none') {
    ctZoom.style.display = '';
    // (la loupe prend toute la largeur du cartel sur téléphone : on la mesure)
    const zw = ctZoom.clientWidth || 272, zh = ctZoom.clientHeight || 170;
    const Z = 8, bw = zw * Z, bh = bw * (best.h / best.w);
    ctZoom.style.backgroundImage = `url(${import.meta.env.BASE_URL}assets/oeuvres/${best.o.id}/couleur${QUALITY === 'low' && !_artHi.has(best.o.id) ? '-m' : ''}.jpg)`;
    ctZoom.style.backgroundSize = `${bw}px ${bh}px`;
    ctZoom.style.backgroundPosition = `${-(best.detail[0] * bw - zw / 2)}px ${-(best.detail[1] * bh - zh / 2)}px`;
  }
  cartel.classList.toggle('on', !!best);
  if (!best) return;
  const open = lockT > 1.1;
  cartel.classList.toggle('open', open);
  // À côté de l'œuvre (son bord droit vu du visiteur), ou, déplié, au bord de
  // l'écran à droite, plus bas : la vue sur l'œuvre reste libre.
  const cw = cartel.offsetWidth || 220, ch = cartel.offsetHeight || 60;
  let x, y;
  if (open && innerWidth >= 640) { x = innerWidth - cw - Math.max(24, innerWidth * 0.04); y = innerHeight * 0.58; }
  else if (innerWidth < 640) {
    // Écran étroit (téléphone en portrait) : l'œuvre occupe la largeur, le
    // cartel se pose dessous, centré — il ne la recouvre jamais.
    _ctV.set(best.center.x, best.center.y - best.h / 2, best.center.z).project(camera);
    x = (innerWidth - cw) / 2; y = Math.min((-_ctV.y * 0.5 + 0.5) * innerHeight + 14, innerHeight - ch - (TOUCH_UI ? 175 : 100));
  } else {
    const n = best.normal;
    _ctV.set(best.center.x + n.z * (best.w / 2 + 0.3), best.center.y + best.h * 0.18, best.center.z - n.x * (best.w / 2 + 0.3)).project(camera);
    x = (_ctV.x * 0.5 + 0.5) * innerWidth + 8; y = (-_ctV.y * 0.5 + 0.5) * innerHeight - ch / 2;
    if (_ctV.z > 1) x = innerWidth;
  }
  x = Math.max(20, Math.min(innerWidth - cw - 20, x)); y = Math.max(80, Math.min(innerHeight - ch - 120, y));
  if (ctX < 0) { ctX = x; ctY = y; }
  const k = 1 - Math.exp(-dt * (open ? 4 : 9));
  ctX += (x - ctX) * k; ctY += (y - ctY) * k;
  cartel.style.transform = `translate(${ctX.toFixed(1)}px, ${ctY.toFixed(1)}px)`;
}

// Les salles du bout des couloirs ne sont dessinées que si on peut les voir :
// depuis la salle, son couloir, ou le hall dans l'axe du couloir (un tube de
// 3 m sur 14 : la vue y passe sous une pente d'environ 1/4). Ailleurs, la
// carte graphique ne dessine ni leurs murs, ni leurs dalles, ni leur mousse.
const roomGroups = [];
function groupRooms() {
  for (const R of ROOMS) {
    const g = new THREE.Group(); g.name = 'salle'; g.userData.R = R;
    const m = 0.6, box3 = new THREE.Box3(), c = new THREE.Vector3();
    for (const o of [...scene.children]) {
      if (!o.isMesh) continue;
      box3.setFromObject(o).getCenter(c);
      if (c.x > R.X0 - m && c.x < R.X1 + m && c.z > R.Z0 - m && c.z < R.Z1 + m) g.add(o);
    }
    scene.add(g); roomGroups.push(g);
  }
}
function roomsVisibility() {
  const p = camera.position;
  for (const g of roomGroups) {
    const R = g.userData.R, sx = R.sx, ax = sx * p.x;
    const inSide = ax > HALL.x - 0.5; // couloir ou salle
    const dx = Math.max(0, outerX - ax); // distance à la bouche du couloir (depuis le hall)
    const inAxis = Math.abs(p.z - CORR.zc) < CORR.w / 2 + 1.0 + 0.3 * dx;
    g.visible = level === 'hall' && (inSide || inAxis);
  }
}
function animate() {
  requestAnimationFrame(animate);
  roomsVisibility();

  const rawDt = clock.getDelta();
  const dt = Math.min(rawDt, 0.045);
  worldStep(Math.min(rawDt, 0.1));
  // Door swings with a soft ease-out toward its target.
  if (door.leaf) {
    const target = door.open ? DOOR_OPEN_ANGLE : 0;
    door.angle += (target - door.angle) * Math.min(1, dt * 3.2);
    door.leaf.rotation.y = door.angle;
  }
  t += dt;
  if (started) {
    CH.disturb();
    CH.step(2);
    drawWindow();
  }
  fishSwimShared.uTime.value = t;
  let ri = 0;
  for (const f of fish) {
    // Now and then a fish darts: a burst of speed, zigzags, tail beating —
    // and that movement is what stirs the water (bubbles, a ring).
    f.dartIn = (f.dartIn ?? 8 + Math.random() * 40) - dt;
    if (f.dartIn <= 0 && !f.dart && !f.jump) {
      f.dartIn = 25 + Math.random() * 45;
      f.dart = { t0: t, dur: 0.7 + Math.random() * 0.6 };
      if (level === 'hall') {
        const d = camera.position.distanceTo(f.group.position);
        waterStir(0.22 * Math.max(0, 1 - d / 12) * (f.cat ? 0.6 : 1), f.dart.dur);
      }
      splashAt(f.group.position, 0, true);
    }
    let boost = 1, wig = 0;
    if (f.dart) {
      const u = (t - f.dart.t0) / f.dart.dur;
      if (u >= 1) f.dart = null;
      else { boost = 1 + 2.4 * Math.sin(Math.PI * u); wig = Math.sin(u * 22) * 0.1 * Math.sin(Math.PI * u); }
    }
    // Calm rhythm: sometimes they drift almost to a stop, then go on.
    const pace = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * (f.cat ? 0.07 : 0.11) + f.phase * 2.3));
    // LE VISITEUR : arrêté au bord, les poissons ralentissent, viennent de son
    // côté et remontent un peu (ils le regardent) ; s'il passe vite tout près,
    // ils filent.
    const pp = viewSt.on ? viewSt.eye : camera.position;
    const dP = Math.hypot(pp.x - f.group.position.x, pp.z - f.group.position.z);
    if (dP < 2.6 && playerSpeed < 0.35 && level === 'hall') f.curious = Math.min(1, f.curious + dt * 0.35);
    else f.curious = Math.max(0, f.curious - dt * 0.8);
    if (dP < 1.8 && playerSpeed > 2.2 && !f.dart && !f.jump) { f.dart = { t0: t, dur: 0.6 + Math.random() * 0.4 }; f.curious = 0; f.dartIn = 20 + Math.random() * 30; }
    const v = f.speed * pace * boost * (1 - 0.8 * f.curious);
    f.dist += v * dt;
    const dir = sampleLoop(f.dist, _fishPos, f.loop);
    _fishPerp.set(-dir.z, 0, dir.x);
    // (de son côté du ruisseau : l'écart signé du visiteur à la ligne de nage)
    const side = f.curious > 0.01 ? THREE.MathUtils.clamp((pp.x - _fishPos.x) * _fishPerp.x + (pp.z - _fishPos.z) * _fishPerp.z, -1, 1) * (f.loop === LOOP_RING ? 0.25 : 0.06) * f.curious : 0;
    _fishPos.addScaledVector(_fishPerp, f.lane + side + Math.sin(t * (0.35 + f.speed * 0.4) + f.phase) * 0.09 * (f.loop === LOOP_RING ? 1 : 0.3) + wig);
    // SOUS UN PONT ou une plateforme : ils plongent (ils passaient au travers).
    let ceilY = 0;
    for (const [a0, a1, b0, b1, top] of BRIDGE_DECKS) if (_fishPos.x > a0 - 0.35 && _fishPos.x < a1 + 0.35 && _fishPos.z > b0 - 0.35 && _fishPos.z < b1 + 0.35) { ceilY = Math.min(ceilY, top - 0.3); }
    const want = Math.min(f.depth + 0.07 * f.curious, ceilY < 0 ? ceilY - f.halfH - 0.05 : 0);
    if (!f.dyInit) { f.dy = want; f.dyInit = true; } else f.dy += (want - f.dy) * Math.min(1, dt * 3);
    f.underDeck = ceilY < 0;
    _fishPos.y = f.dy + Math.sin(t * 0.5 + f.phase) * 0.015;
    let lift = 0;
    if (f.jump) {
      const u = (t - f.jump.t0) / f.jump.dur;
      if (u >= 1) f.jump = null;
      else {
        lift = Math.sin(Math.PI * u) * ((CANAL_WATER_Y - f.depth) + f.jump.h);
        const above = _fishPos.y + lift > CANAL_WATER_Y;
        // Splash where it breaks the surface: out (lighter), then back in.
        if (above && !f.jump.out) { f.jump.out = true; splashAt(_fishPos, 0.35); }
        if (!above && f.jump.out && !f.jump.back) { f.jump.back = true; splashAt(_fishPos, 0.55); }
      }
    }
    _fishPos.y += lift;
    // Heading follows the fish's real motion (smoothed), so it turns with
    // the corners and with its own weaving.
    if (!f.head) { f.head = dir.clone(); f.prev = _fishPos.clone(); }
    const mvx = _fishPos.x - f.prev.x, mvz = _fishPos.z - f.prev.z, mv = Math.hypot(mvx, mvz);
    if (mv > 1e-5) {
      const k = Math.min(1, dt * 7);
      f.head.x += (mvx / mv - f.head.x) * k;
      f.head.z += (mvz / mv - f.head.z) * k;
      f.head.y = 0;
      f.head.normalize();
    }
    f.prev.copy(_fishPos);
    f.group.position.copy(_fishPos);
    _fishAhead.copy(_fishPos).addScaledVector(f.head, 1);
    if (f.jump) _fishAhead.y += Math.cos(Math.PI * ((t - f.jump.t0) / f.jump.dur)) * 0.9;
    f.group.lookAt(_fishAhead);
    // Whole-body sway and a touch of roll with each stroke.
    const stroke = t * f.mat.userData.swim.uFreq.value * 0.5 + f.phase;
    f.group.rotateY(Math.sin(stroke) * (f.cat ? 0.05 : 0.09));
    f.group.rotateZ(Math.sin(stroke + 1.2) * 0.04);
    // Tail beat follows speed.
    // Stronger, faster tail beat when it speeds up.
    const effort = Math.min(2.2, Math.abs(v) / Math.abs(f.speed || 1));
    f.mat.userData.swim.uAmp.value = (f.cat ? 0.08 : 0.12) * (0.6 + 0.4 * effort);
    // Their wake on the surface (deep catfish barely touch it).
    if (ri < RIPPLE_N - 1) rippleData[ri++].set(_fishPos.x, _fishPos.z, (f.cat ? 0.05 : 0.14) * Math.min(2.5, Math.abs(v) * 4) * (f.jump ? 3 : 1), f.phase);
  }
  // Your own feet in the water.
  rippleData[RIPPLE_N - 1].set(camera.position.x, camera.position.z, playerInWater ? Math.min(0.9, playerSpeed * 0.5) : 0, 0);
  // Now and then one fish leaps.
  fishJumpTimer -= dt;
  if (fishJumpTimer <= 0) {
    fishJumpTimer = 4 + Math.random() * 7;
    const f = fish[(Math.random() * fish.length) | 0];
    if (!f.jump && !f.cat && !f.underDeck && f.loop === LOOP_RING) {
      // Small hops: low arcs, quick.
      f.jump = { t0: t, dur: 0.45 + Math.random() * 0.25, h: 0.1 + Math.random() * 0.18 + f.len * 0.12 };

    }
  }
  updateDrops(dt);
  for (const r of splashRings) {
    if (!r.mesh.visible) continue;
    const u = (t - r.t0) / 1.6;
    if (u >= 1) { r.mesh.visible = false; continue; }
    r.mesh.scale.setScalar(0.15 + u * 1.2);
    r.mesh.material.opacity = 0.45 * (1 - u);
  }
  waterMat.opacity = 0.6 + Math.sin(t * 0.7) * 0.018;
  if (waterMat.userData.shader) waterMat.userData.shader.uniforms.uTime.value = t;
  sky.position.copy(camera.position);
  causticUniforms.uCausticTime.value = t;
  canalLifeUniforms.uTime.value = t;
  for (const L of floatLeaves) {
    L.dist += L.speed * dt;
    if (!L.loop) L.loop = L.south && LOOP_SOUTH ? LOOP_SOUTH : LOOP_RING;
    const dirL = sampleLoop(L.dist, _fishPos, L.loop);
    _fishPerp.set(-dirL.z, 0, dirL.x);
    _fishPos.addScaledVector(_fishPerp, L.lane + Math.sin(t * 0.2 + L.rot) * 0.06);
    L.m.position.set(_fishPos.x, CANAL_WATER_Y + 0.004 + Math.sin(t * 1.3 + L.rot) * 0.003, _fishPos.z);
    L.rot += L.spin * dt;
    L.m.rotation.set(Math.sin(t + L.rot) * 0.05, L.rot, 0);
  }
  canalNormal.offset.set(t * 0.012, -t * 0.009);
  vineUniforms.uTime.value = t;
  bayDust.material.uniforms.uTime.value = t;
  bayDust.material.uniforms.uScale.value = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  if (level === 'isles') labIsles.update(t, camera); else isles.update(t, camera);
  editor.update(dt);
  waterNormal.offset.x = t * 0.0085;
  waterNormal.offset.y = t * 0.0052;
  const camSpeed = dt > 0 ? _prevCam.distanceTo(camera.position) / dt : 0;
  AIR.update(dt, t, camera.position.x, camera.position.y, camera.position.z, camSpeed);
  _prevCam.copy(camera.position);
  const dp = dustGeo.attributes.position.array;
  for (let i = 0; i < DUST_COUNT; i++) {
    const o = i * 3;
    const b = dustBar[i];
    const bar = sunBars[b];
    const s = dustSeed[i];
    // Advect on the air-flow field, sampled at the mote's world position —
    // each mote follows its own local current instead of a shared direction.
    AIR.flow(dp[o], dp[o + 1], dp[o + 2], airV);
    const ease = Math.min(1, dt * 1.4);
    dustVel[o] += (airV.x + Math.sin(t * 0.8 + s * 3.1) * 0.012 - dustVel[o]) * ease;
    dustVel[o + 1] += (airV.y - 0.008 + Math.cos(t * 0.7 + s * 2.3) * 0.01 - dustVel[o + 1]) * ease;
    dustVel[o + 2] += (airV.z + Math.cos(t * 1.05 + s * 1.9) * 0.012 - dustVel[o + 2]) * ease;
    // World velocity → ceiling-frame velocity (the frame slides with height).
    dustLoc[o] += (dustVel[o] - SUN_SLOPE_X * dustVel[o + 1]) * dt;
    dustLoc[o + 1] += dustVel[o + 1] * dt;
    dustLoc[o + 2] += (dustVel[o + 2] - SUN_SLOPE_Z * dustVel[o + 1]) * dt;
    // Soft bounds on the roaming band (bar plus a dark margin each side).
    if (dustLoc[o] < bar[0]) { dustLoc[o] = bar[0]; dustVel[o] = Math.abs(dustVel[o]) * 0.5; }
    else if (dustLoc[o] > bar[2]) { dustLoc[o] = bar[2]; dustVel[o] = -Math.abs(dustVel[o]) * 0.5; }
    if (dustLoc[o + 2] < bar[1] - DUST_MARGIN) { dustLoc[o + 2] = bar[1] - DUST_MARGIN; dustVel[o + 2] = Math.abs(dustVel[o + 2]) * 0.5; }
    else if (dustLoc[o + 2] > bar[3] + DUST_MARGIN) { dustLoc[o + 2] = bar[3] + DUST_MARGIN; dustVel[o + 2] = -Math.abs(dustVel[o + 2]) * 0.5; }
    const yFloor = dustMinY(dustLoc[o], dustLoc[o + 2]);
    if (dustLoc[o + 1] < yFloor) { dustLoc[o + 1] = yFloor; dustVel[o + 1] = Math.abs(dustVel[o + 1]) * 0.4; }
    else if (dustLoc[o + 1] > HALL.wallTop - 0.2) { dustLoc[o + 1] = HALL.wallTop - 0.2; dustVel[o + 1] = -Math.abs(dustVel[o + 1]) * 0.4; }
    // Lit only while inside the exact cone: fade on distance past the bar edge.
    const inZ = Math.min(dustLoc[o + 2] - bar[1], bar[3] - dustLoc[o + 2]);
    const inX = Math.min(dustLoc[o] - bar[0], bar[2] - dustLoc[o]);
    const inside = Math.min(inZ, inX);
    dustFade[i] = Math.min(1, Math.max(0, (inside + 0.03) / 0.12));
    const drop = HALL.wallTop - dustLoc[o + 1];
    dp[o] = dustLoc[o] - SUN_SLOPE_X * drop;
    dp[o + 1] = dustLoc[o + 1];
    dp[o + 2] = dustLoc[o + 2] - SUN_SLOPE_Z * drop;
  }
  dustGeo.attributes.position.needsUpdate = true;
  dustGeo.attributes.aFade.needsUpdate = true;
  updateAudio(dt, t);
  for (const s of shafts) {
    const d = Math.abs(s.position.z - camera.position.z);
    // Soleil bas : les lames, très longues, pâlissent (comme de vrais rayons rasants).
    const low = THREE.MathUtils.smoothstep(SUN_DIR.y, 0.22, 0.6);
    s.material.opacity = 0.07 * Math.max(0, 1 - d / 26) * (s.userData.day ?? 1) * low;
  }
  if (fogPass) {
    if (!fogPass.uniforms.tShadow.value && sun.shadow.map) fogPass.uniforms.tShadow.value = sun.shadow.map.texture;
    fogPass.uniforms.uTime.value = t;
    fogPass.uniforms.uProjInv.value.copy(camera.projectionMatrixInverse);
    fogPass.uniforms.uViewInv.value.copy(camera.matrixWorld);
    fogPass.uniforms.uCamPos.value.copy(camera.position);
  }
  if (fogBrush.open) {
    camera.getWorldDirection(_fbDir);
    fogBrushGizmo.position.copy(camera.position).addScaledVector(_fbDir, fogBrush.dist);
    fogBrushGizmo.scale.setScalar(fogBrush.radius);
    if (fogBrush.btn === 0 || fogBrush.btn === 2) {
      paintFog(fogBrushGizmo.position, fogBrush.radius, (fogBrush.btn === 0 ? 1.6 : -1.6) * fogBrush.strength * dt);
      fogBrush.dirty = true;
    }
  }
  const fogOn = fogPass && fogPass.enabled;
  if (level === 'smoke') {
    // Le bac 2D et la fumée en particules ne dépendent pas du brouillard
    // volumétrique : ils tournent à toutes les qualités.
    if (bac2d.on) smoke2d.step(dt);
    else if (flAlgo.gpu) {
      smoke3d.params.gain = BAC_VIEW.gain; smoke3d.params.lum = BAC_VIEW.lum;
      smoke3d.step(dt, camera);
    } else if (flAlgo.particles || fogOn) bacFluidTick(dt);
    if (pt.points) pt.points.material.uniforms.uScale.value = renderer.domElement.height / (2 * Math.tan(camera.fov * Math.PI / 360));
  } else if (fogOn) {
    fogSimTick();
    if (inRoom() && !(roomSmoke() && SMOKE_VIEW.gpu)) bacFluidTick(dt);
  }
  if (inRoom() && balls.length) ballsStep(Math.min(dt, 1 / 30));
  paintDecals?.update(dt, inRoom());
  if (inRoom() && airBalls.length) airStep(Math.min(dt, 1 / 30));
  if (inRoom()) {
    // Tir continu tant que le bouton est tenu.
    if (paintHeld && toolsActive() && TOOLS[toolIndex].id === 'paint') { paintTimer += dt; while (paintTimer > 0.5) { paintTimer -= 0.5; shootPaint(); } }
    if (paintShots.length || paintSplats.length) paintStep(Math.min(dt, 1 / 30));
    if (gunHeld && toolsActive() && TOOLS[toolIndex].id === 'pistol') { gunTimer += dt; while (gunTimer > 0.17) { gunTimer -= 0.17; fireGun('pistol'); } }
    if (shots.length || puffs.length) shotsStep(Math.min(dt, 1 / 30));
    if (gums.length) gumsStep(Math.min(dt, 1 / 30));
    if (vines.length) vinesStep(Math.min(dt, 1 / 20));
    if (tornados.length) tornadosStep(Math.min(dt, 1 / 30));
    if (sparks.n || sparkGeo.drawRange.count) sparksStep(Math.min(dt, 1 / 30));
    if (pp.length || ppMesh.count) ppStep(Math.min(dt, 1 / 30));
    if (paintSplats.length || bubbleMesh.count) paintBubbles();

  }
  toolHud.style.display = canCreate() && started && !editor.isOpen && finePointer ? 'flex' : 'none';
  hudTick();
  if (PUBLIC) resumeTick();
  builder.update();
  mannequin.update(dt);
  const hallGpu = !!roomSmoke() && !!SMOKE_VIEW.gpu && inRoom();
  if (hallGpu) {
    // Galerie en « densité fine » : les sources alimentent la densité GPU,
    // leurs jets partent au Worker avec chaque pas de vitesse.
    if (!roomSmoke()._ready) {
      roomSmoke()._ready = true; hallGpuReady = true;
      Object.assign(roomSmoke().params, SMOKE_SIM, { res: roomSmoke().fits(SMOKE_VIEW.res) ? SMOKE_VIEW.res : 128, lightFull: !!SMOKE_VIEW.lightFull });
      roomSmoke().setMode('hybrid');
      if (SMOKE_VIEW.vel64) roomSmoke().setVelN(64);
    }
    const P = roomSmoke().params;
    // 0,123 : même opacité qu'avec le rendu d'origine pour un réglage égal.
    P.gain = SMOKE_VIEW.gain * GAIN_K; P.lum = SMOKE_VIEW.lum; P.turb = SMOKE_VIEW.turb; P.focus = !!SMOKE_VIEW.focus;
    P.dissip = SMOKE_SIM.dissip;
    P.halfRes = !SMOKE_VIEW.full; P.simHz = SMOKE_VIEW.simHz; P.march = SMOKE_VIEW.march;
    smokeClock += dt;
    const list = [];
    for (const o of smokeSources) {
      if (!o.on) continue;
      const t = smokeClock + o.phase, el = o.el * Math.PI / 180, az = o.az * Math.PI / 180;
      let ax = Math.cos(el) * Math.sin(az) + o.turb * 0.6 * Math.sin(t * 1.31);
      let ay = Math.sin(el) + o.turb * 0.3 * Math.sin(t * 1.93 + 1.7);
      let az2 = Math.cos(el) * Math.cos(az) + o.turb * 0.6 * Math.sin(t * 1.67 + 4.1);
      const sp = o.speed * (1 + 0.35 * o.turb * Math.sin(t * 3.1)) / (Math.hypot(ax, ay, az2) || 1);
      _sunC.set(o.color || '#ffffff');
      list.push({ x: o.x, y: o.y, z: o.z, rate: o.rate, radius: o.radius, jx: ax * sp, jy: ay * sp, jz: az2 * sp, r: _sunC.r, g: _sunC.g, b: _sunC.b });
    }
    // La boule d'air garde un cœur de fumée blanche pendant qu'elle accélère.
    if (SMOKE_VIEW.airSmoke > 0) for (const a of airBalls) {
      if (a.age > 0.5 || list.length >= 24) continue;
      const f = 1 - a.age / 0.5;
      list.push({ x: a.p.x, y: a.p.y, z: a.p.z, rate: 60 * SMOKE_VIEW.airSmoke * f, radius: a.r * SMOKE_VIEW.airCloud * 0.9, jx: a.v.x, jy: a.v.y, jz: a.v.z, r: 1, g: 1, b: 1, cap: 2.6 });
    }
    // Bouffées des armes (bouche, bassinet, impacts, explosions)…
    for (const q of puffs) {
      if (list.length >= 24) break;
      const f = 1 - q.age / q.life;
      list.push({ x: q.x, y: q.y, z: q.z, rate: q.rate * f, radius: q.radius, jx: q.jx * f, jy: q.jy * f, jz: q.jz * f, r: q.r, g: q.g, b: q.b, cap: q.cap });
    }
    // …et la traînée de fumée noire derrière chaque boule de feu.
    const dyn = [];
    for (const q of shots) {
      if (q.kind !== 'hado') continue;
      dyn.push({ x: q.p.x, y: q.p.y, z: q.p.z, range: 11, r: 5.2 * (q.dead > 0 ? q.dead * 4 : 1), g: 2.2 * (q.dead > 0 ? q.dead * 4 : 1), b: 0.5 * (q.dead > 0 ? q.dead * 4 : 1) });
      if (q.dead > 0 || list.length >= 24) continue;
      list.push({ x: q.p.x - q.v.x * 0.045, y: q.p.y - q.v.y * 0.045, z: q.p.z - q.v.z * 0.045, rate: 90 * GUN.hado.amount, radius: 0.5 * GUN.hado.size, jx: q.v.x * 0.25, jy: q.v.y * 0.25 + 0.6, jz: q.v.z * 0.25, r: _sunC.set(GUN.hado.color).r, g: _sunC.g, b: _sunC.b, cap: GUN.hado.density });
    }
    // Les boules de feu éclairent la fumée, en plus des lampes fixes.
    if (dyn.length || fireLit) roomSmoke().setLights(dyn.concat(roomLamps).slice(0, 8));
    fireLit = dyn.length > 0;
    // Les taches de peinture fraîches fument un peu, de leur couleur, de
    // moins en moins fort ; les plus récentes d'abord s'il manque de la place.
    for (let i = paintSplats.length - 1; i >= 0 && list.length < 24; i--) {
      const sp = paintSplats[i];
      if (sp.age >= PAINT.life) break;
      if (!sp.emit) continue; // les éclaboussures ne fument pas
      const f = 1 - sp.age / PAINT.life;
      list.push({ x: sp.x, y: sp.y, z: sp.z, rate: 2.2 * f * f * PAINT.smoke, radius: 0.7 * PAINT.size, jx: sp.nx * 0.5, jy: sp.ny * 0.5 + 0.25, jz: sp.nz * 0.5, r: sp.r, g: sp.g, b: sp.b });
    }
    // Nuages rapides : leur position et celle d'où ils seront dans 0,7 s.
    const ahead = [];
    for (const a of airBalls) if (a.age < 2.5) ahead.push({ x: a.p.x, y: a.p.y, z: a.p.z, radius: a.r + 1 }, { x: a.p.x + a.v.x * 0.7, y: a.p.y + a.v.y * 0.7, z: a.p.z + a.v.z * 0.7, radius: a.r + 1 });
    for (const t of tornados) ahead.push({ x: t.p.x, y: t.p.y + TORN.height / 2, z: t.p.z, radius: TORN.height / 2 + 2 }, { x: t.p.x + t.v.x * 0.7, y: t.p.y + TORN.height / 2, z: t.p.z + t.v.z * 0.7, radius: TORN.height / 2 + 2 });
    for (const g of gums) ahead.push({ x: g.p.x, y: g.p.y, z: g.p.z, radius: g.r + 1 }, { x: g.p.x + g.v.x * 0.7, y: g.p.y + g.v.y * 0.7, z: g.p.z + g.v.z * 0.7, radius: g.r + 1 });
    for (const q of shots) if (q.kind === 'hado' && !q.dead) ahead.push({ x: q.p.x + q.v.x * 0.6, y: q.p.y + q.v.y * 0.6, z: q.p.z + q.v.z * 0.6, radius: 1.5 });
    roomSmoke().setKeep(ahead);
    // Tornades : la colonne est alimentée en fumée sur toute sa hauteur, et
    // son champ tourbillonnaire est transmis aux shaders d'advection.
    _sunC.set(TORN.color);
    for (const t of tornados) {
      const f = t.dying > 0 ? t.dying / 0.9 : Math.min(1, t.age / 0.15);
      // L'entonnoir monte du sol ; la fumée sort en filets fins posés SUR la
      // paroi, sur trois bras qui tournent avec l'air (donc qui se vrillent).
      // Elle naît déjà lancée : colonne entière dès la première image. Une
      // petite bouche au pied soulève la poussière (et réveille la simulation).
      const H = TORN.height;
      if (TORN.smoke > 0 && t.dying <= 0 && list.length < 24) list.push({ x: t.p.x, y: t.p.y + 0.3, z: t.p.z, rate: 30 * TORN.smoke, radius: 0.4 * TORN.size, jx: t.v.x, jy: 0, jz: t.v.z, r: _sunC.r, g: _sunC.g, b: _sunC.b, cap: 2.5 });
      t._H = H;
      t._f = f;
    }
    roomSmoke().setVortices(tornados.map((t) => ({ x: t.p.x, y: t.p.y, z: t.p.z, R: TORN.size, H: t._H, swirl: TORN.swirl, up: TORN.swirl * 0.22, w: t._f, vx: t.v.x, vy: t.age * 5, vz: t.v.z, spin: t.age * Math.min(14, TORN.swirl * 0.85 / TORN.size), rate: t.dying > 0 ? 0 : 90 * TORN.smoke, cap: 4.5 * Math.min(1.5, TORN.smoke), r: _sunC.r, g: _sunC.g, b: _sunC.b })));
    // Gommes : chacune garde sa boule pleine de fumée (source au centre) et
    // un attracteur la retient ; à l'intérieur, la fumée est figée à la
    // vitesse de la boule (voir setBalls) — c'est ce qui la rend visqueuse.
    _sunC.set(GUM.color);
    if (GUM.smoke > 0) for (const g of gums) {
      if (list.length >= 24) break;
      const f = g.stuck ? Math.min(1, (GUM.stick - g.t) / 0.6) : 1;
      // Une bosse tirée au hasard à chaque pas ; la fumée étant figée dans
      // la boule, les bosses s'additionnent en un petit cumulus (orienté
      // différemment d'une boule à l'autre).
      const L = GUM_LOBES[Math.floor(Math.random() * GUM_LOBES.length)], ya = g.id * 2.4, cy = Math.cos(ya), sy = Math.sin(ya);
      list.push({ x: g.p.x + (L[0] * cy - L[2] * sy) * g.r, y: g.p.y + L[1] * g.r, z: g.p.z + (L[0] * sy + L[2] * cy) * g.r, rate: (g.stuck ? 30 : 160) * GUM.smoke * Math.max(0, f), radius: g.r * L[3], jx: g.v.x, jy: g.v.y, jz: g.v.z, r: _sunC.r, g: _sunC.g, b: _sunC.b, cap: GUM.density });
    }
    roomSmoke().setVacs(smokeVacs.concat(gums.slice(-Math.max(0, 12 - smokeVacs.length)).map((g) => ({ x: g.p.x, y: g.p.y, z: g.p.z, r: g.r * 0.5, q: 3.5, range: g.r * 2.1, hold: true }))));
    roomSmoke().setSources(list);
    // Le joueur bouscule la fumée : sa vitesse (lissée) et la position de
    // ses pieds partent au solveur et aux shaders d'advection.
    if (dt > 0) {
      _bodyVel.subVectors(camera.position, _bodyPrev).divideScalar(dt);
      if (_bodyVel.length() > 14) _bodyVel.set(0, 0, 0); // téléportation
      _bodySm.lerp(_bodyVel, Math.min(1, dt * 10));
      _bodyPrev.copy(camera.position);
    }
    roomSmoke().setBody({ x: camera.position.x, y: camera.position.y - 1.58, z: camera.position.z, vx: _bodySm.x, vy: _bodySm.y, vz: _bodySm.z, r: 0.42, h: 1.8, k: SMOKE_VIEW.body });
    // Rayon d'influence sur l'air plus large que la balle elle-même.
    // Les boules d'air passent d'abord : elles ne doivent jamais manquer de place.
    // Projectiles rapides d'abord : l'air qu'ils entraînent est plafonné
    // (une balle à 100 m/s n'emporte pas la fumée à 100 m/s), mais leur
    // trajet complet depuis le pas précédent est balayé.
    const fast = shots.map((q) => {
      const sp = q.v.length(), k = sp > q.cap ? q.cap / sp : 1;
      return { id: q.id, x: q.p.x, y: q.p.y, z: q.p.z, vx: q.v.x * k, vy: q.v.y * k, vz: q.v.z * k, r: q.r, gain: q.gain };
    });
    // Les gommes d'abord : dans leur sphère, la fumée ne bouge qu'avec elles.
    const gumBalls = gums.slice().sort((a, b) => a.p.distanceToSquared(camera.position) - b.p.distanceToSquared(camera.position)).map((g) => ({ id: g.id, x: g.p.x, y: g.p.y, z: g.p.z, vx: g.v.x, vy: g.v.y, vz: g.v.z, r: g.r * 1.45, gain: 1.6 }));
    roomSmoke().setBalls(gumBalls.concat(fast).concat(airBalls.map((a) => ({ x: a.p.x, y: a.p.y, z: a.p.z, vx: a.v.x, vy: a.v.y, vz: a.v.z, r: a.r, gain: 1.6 })))
      .concat(balls.map((b) => ({ x: b.p.x, y: b.p.y, z: b.p.z, vx: b.v.x, vy: b.v.y, vz: b.v.z, r: 0.4, gain: 0.6 }))));
    roomSmoke().step(dt, camera);
  }
  for (const inst of [smoke3dHall]) if (inst) inst.pass.enabled = hallGpu && inst === roomSmoke() && inst.volume;
  smoke3d.pass.enabled = level === 'smoke' && !bac2d.on && !!flAlgo.gpu && smoke3d.volume;
  if (fogPass) {
    const u = fogPass.uniforms;
    const bac = level === 'smoke';
    const vol = bacDirty && !flAlgo.particles && !flAlgo.gpu && !(bac && bac2d.on) && !hallGpu;
    u.uSmokeGain.value = !vol ? 0 : bac ? BAC_VIEW.gain : inRoom() ? SMOKE_VIEW.gain : 0;
    u.uSmokeLum.value = bac ? BAC_VIEW.lum : SMOKE_VIEW.lum;
    u.uSmokeMode.value = flAlgo.shade;
    u.uSmokeScale.value = bac ? 0.5 : 1;
    u.uSmokeStep.value = bac ? 0.3 : 0.15;
    u.uDetAmp.value = BAC_VIEW.detail;
  }
  smokeSrcUI.update?.();
  if (level === 'smoke' && !walkMode) bacControls.update();
  if (level === 'beton' && !walkMode) betonControls.update();
  if (level === 'beton') craft.update();
  if (started && panel.style.display !== 'block' && !editor.isOpen) {
    gamepadStep(dt);
    const forward = (keys.KeyW || keys.KeyZ || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) + movement.y + pad.y;
    // Téléphone : le joystick latéral tourne la vue (touchCamera) au lieu de pas chassés.
    touchCamera(dt);
    mouseEdgeTurn(dt);
    const sideways = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.KeyQ || keys.ArrowLeft ? 1 : 0) + (TOUCH_UI && !godMode ? 0 : movement.x) + pad.x;
    move.set(sideways, forward);
    if (move.length() > 1) move.normalize();
    if (freeMouse()) {
      // Pas de joueur dans le bac ni le domaine béton : caméra orbitale.
    } else if (godMode) {
      // Vol libre fluide : accélère et freine en glissant ; temps réel (pas
      // le pas plafonné) pour garder la vitesse quand les images ralentissent.
      // Les îles sont vastes : on y vole plus vite.
      const gdt = Math.min(rawDt, 0.1);
      const sp = (level === 'isles' ? 25 : 13) * (keys.ShiftLeft || keys.ShiftRight ? 3 : 1);
      const cp = Math.cos(pitch);
      _godWant.set(
        Math.cos(yaw) * move.x - Math.sin(yaw) * cp * move.y,
        Math.sin(pitch) * move.y + (keys.Space ? 1 : 0) - (keys.KeyC ? 1 : 0),
        -Math.sin(yaw) * move.x - Math.cos(yaw) * cp * move.y,
      ).multiplyScalar(sp);
      if (_godWant.lengthSq() > 0) _godVel.lerp(_godWant, 1 - Math.exp(-gdt / 0.1));
      else _godVel.multiplyScalar(Math.exp(-gdt / 0.15));
      camera.position.addScaledVector(_godVel, gdt);
      verticalVelocity = 0;
      grounded = true;
      playerSpeed = 0;
      _prevStepX = camera.position.x; _prevStepZ = camera.position.z;
      camera.rotation.set(pitch, yaw, 0);
    } else if (seated && move.lengthSq() < 0.04) {
      // Assis : on regarde autour de soi ; un pas (ou E) et l'on se lève.
      camera.rotation.set(pitch, yaw, 0);
      playerSpeed = 0; verticalVelocity = 0; grounded = true;
    } else {
    if (seated) standUp();
    const surfSlow = level === 'hall' ? (playerSurface === 'water' ? 0.62 : playerSurface === 'moss' ? 0.88 : 1) : 1;
    // Marche fluide : on accélère et on freine en ~0,1 s ; en l'air on garde
    // son élan (le saut porte), avec un peu de contrôle seulement.
    const runSp = (keys.ShiftLeft || keys.ShiftRight || pad.run ? 5.6 : 3.7) * (joyRun ? 1.4 : 1) * surfSlow;
    _walkWant.set(Math.cos(yaw) * move.x - Math.sin(yaw) * move.y, 0, -Math.sin(yaw) * move.x - Math.cos(yaw) * move.y).multiplyScalar(runSp);
    const moving = _walkWant.lengthSq() > 0;
    // Départ et arrêt coulés (une glisse courte, pas un arrêt sec) ; en l'air
    // on garde de quoi se diriger pendant le vol plané.
    const tau = grounded ? (moving ? 0.16 : 0.14) : (moving ? 0.28 : 0.9);
    _walkVel.lerp(_walkWant, 1 - Math.exp(-dt / tau));
    const nx = camera.position.x + _walkVel.x * dt;
    const nz = camera.position.z + _walkVel.z * dt;
    // Step rule: from where your feet are you can step up a little anywhere
    // (more when climbing out of the water, hands on the edge); anything
    // higher needs a jump. Bridges, canal lips, moss, bench, sofa: all just
    // heights, so nothing is a hidden wall and you never pass through a deck.
    const EYE = 1.58;
    const cx = camera.position.x, cz = camera.position.z;
    const here = walkGround(cx, cz);
    const feet = camera.position.y - EYE;
    const reach = Math.max(feet, here.y) + (here.surface === 'water' ? 0.78 : 0.36);
    // Stuck inside something (the door swung onto you…)? Let yourself out.
    const free = !canOccupy(cx, cz);
    const ok = (px, pz) => canOccupy(px, pz, free) && walkGround(px, pz).y <= reach;
    let x = nx, z = nz;
    if (!ok(x, z)) {
      if (ok(nx, cz)) z = cz;
      else if (ok(cx, nz)) x = cx;
      else { x = cx; z = cz; }
    }
    if (x !== nx) _walkVel.x = 0; // contre un mur : l'élan s'arrête net
    if (z !== nz) _walkVel.z = 0;
    camera.position.x = x;
    camera.position.z = z;
    // Tombé d'une île : retour au point de départ de la marche.
    if (walkMode && camera.position.y < walkSpawn.y - 60) { camera.position.copy(walkSpawn); verticalVelocity = 0; _walkVel.set(0, 0, 0); }
    // Gommes de fumée collées : à portée de main on s'y accroche. Plus de
    // gravité ; Espace monte, C descend, sinon on reste suspendu.
    const hold = inRoom() ? gumHold() : null;
    if (hold) {
      verticalVelocity = (keys.Space ? 2.6 : 0) - (keys.KeyC ? 2.6 : 0);
      if (camera.position.y > hold.top && verticalVelocity > 0) verticalVelocity = 0;
    } else {
      // Montée : gravité normale (un peu plus douce si l'on garde Espace).
      // Redescente après un saut : on plane, la chute est plafonnée.
      const floating = jumpFloat && verticalVelocity < 0;
      verticalVelocity -= (floating ? 3.2 : keys.Space && verticalVelocity > 0 ? 8 : 9.3) * dt;
      if (floating) verticalVelocity = Math.max(verticalVelocity, -FLOAT_FALL);
    }
    const vyBefore = verticalVelocity;
    camera.position.y += verticalVelocity * dt;
    const gr = walkGround(x, z);
    let floorY = gr.y + EYE;
    playerSurface = gr.surface;
    if (inRoom()) {
      // On peut se tenir sur les constructions…
      const top = builder.floorAt(x, z, camera.position.y - EYE);
      if (top + EYE > floorY) { floorY = top + EYE; playerSurface = 'stone'; }
      // …et sur les gommes (sphères invisibles), en vol ou collées.
      const gt = gumFloor(x, z, camera.position.y - EYE);
      gumRide = null;
      if (gt + EYE > floorY) { floorY = gt + EYE; playerSurface = 'stone'; if (camera.position.y <= floorY + 0.06) gumRide = gumFloorOn; }
    }
    playerInWater = playerSurface === 'water';
    playerSpeed = dt > 0 ? Math.hypot(x - _prevStepX, z - _prevStepZ) / dt : 0;
    _prevStepX = x; _prevStepZ = z;
    if (camera.position.y <= floorY + 0.001) {
      // Step up smoothly (a quick ease rather than a pop); land on falls.
      const up = floorY - camera.position.y;
      camera.position.y += up > 0.05 ? up * Math.min(1, dt * 11) : up;
      if (!grounded && vyBefore < -0.5) camBob.land = Math.min(0.07, -vyBefore * 0.012); // petit tassement
      verticalVelocity = 0;
      grounded = true;
      jumpFloat = false;
    }
    camera.rotation.set(pitch, yaw, 0);
    }
  }
  let nearest = null;
  let dist = 5.6;
  for (const w of works) {
    const d = camera.position.distanceTo(w.pos);
    if (d < dist) { dist = d; nearest = w; }
  }
  activeWork = nearest;
  const nearWin = level === 'hall' && camera.position.distanceTo(winMesh.position) < 2.4;
  const nearDoor = level === 'hall' && camera.position.distanceTo(door.pos) < 3.4;
  const nearDial = nearDialNow();
  const nearSeat = level === 'hall' && !seated && !nearDial ? nearestSeat() : null;
  hint.classList.toggle('visible', (!!nearest || nearWin || nearDoor || nearDial || !!nearSeat || !!seated) && panel.style.display !== 'block' && started);
  const tap = matchMedia('(pointer:coarse)').matches;
  const doorVerb = door.open ? 'fermer' : 'ouvrir';
  const hintText = seated ? `Assis · ${tap ? 'Touchez pour vous lever' : 'E pour vous lever'}`
    : nearSeat ? `Banc · ${tap ? 'Touchez pour vous asseoir' : 'E pour vous asseoir'}`
    : nearDial
    ? `Le temps · ${tap ? 'Maintenez le doigt : le temps défile' : 'Maintenez E : le temps défile'}`
    : nearDoor
    ? `Porte · ${tap ? 'Touchez pour ' + doorVerb : 'E pour ' + doorVerb}`
    : nearest
      ? `${nearest.name} · ${tap ? 'Touchez ici pour découvrir' : 'E pour découvrir'}`
      : nearWin
        ? `Champ de phase · ${tap ? 'Touchez ici pour perturber' : 'E pour perturber'}`
        : '';
  if (hint.textContent !== hintText) hint.textContent = hintText;
  frameCount++;
  // Ombres : le travail réparti. Chaque carte d'ombre redessine la scène
  // (plantes comprises) : le soleil une image sur Q.shadowEvery, et à
  // mi-chemin un seul projecteur de néon allumé, à tour de rôle — jamais les
  // deux sur la même image. Le décor est presque immobile : rien ne se voit.
  const shTurn = frameCount % Q.shadowEvery;
  if (shTurn === 0) { sun.shadow.needsUpdate = true; renderer.shadowMap.needsUpdate = true; }
  else if (shTurn === Q.shadowEvery >> 1 && neonShadowPick()) renderer.shadowMap.needsUpdate = true;
  entryMirror.step(camera.position);
  tpBegin(dt);
  const viewed = viewBegin(dt);
  artFocusStep(dt); // après la vue : le cartel se place sur l'image réellement montrée
  artDetailStep(dt);
  const bobbed = applyCamBob(dt);
  applyPendingScale(); // (redimensionner juste avant de dessiner : jamais de toile vide affichée)
  composer.render();
  if (bobbed) unapplyCamBob();
  if (viewed) viewEnd();
  tpEnd();
  fpsTick(rawDt);
  adaptResolution(clock.elapsedTime);
  if (window.__ingaShot) {
    window.__ingaShot = false;
    renderer.domElement.toBlob((b) => {
      if (!b) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = 'inga-moss.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
  }
}
// Fin de la construction. Rien n'est dessiné derrière l'accueil (personne
// ne le voit, et la toute première image — qui compile tous les shaders —
// gelait l'accueil près de 2 s). Cette préparation se fait à l'entrée
// (warmUp, appelé par enter) : la fissure est ouverte, le souffle joue, le
// fondu de l'accueil est animé par le compositeur.
await bootYield();
try { localStorage.setItem('inga-boot-steps', String(bootSteps)); } catch { /* quota */ }
// Shaders préparés par tranches de ~40 ms (Firefox les compile un par un et
// gèle pendant ce temps) : la barre de chargement continue d'avancer.
{
  // Toutes les matières d'abord (textures, œuvres, objets scannés) : chaque
  // matériau est ainsi compilé une seule fois, dans son état final.
  setLoad(0.7, 'Arrivée des matières');
  {
    const tw = performance.now(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await Promise.race([Promise.all([...artLoads, ...PROP_LOADS]), wait(12000)]);
    while (TEX_PENDING.size && performance.now() - tw < 12000) await Promise.race([Promise.all([...TEX_PENDING]), wait(250)]);
    await nextFrame(); // (les rappels des textures ont marqué leurs matériaux)
  }
  setLoad(0.72, 'Préparation de la lumière');
  // CHARGEMENT : la galerie s'éclaire avec la lumière du ciel (une carte
  // d'environnement plus petite que celle de la pièce neutre du départ). Si
  // on préparait les shaders avec l'autre carte, TOUS les matériaux étaient
  // recompilés à la première image (~40 programmes, plusieurs secondes).
  if (level === 'hall') { refreshSkyEnv(); scene.environment = skyEnvRT.texture; }
  // LA cause des longs chargements : préparés « vers l'écran » (sRGB + ton
  // ACES), les programmes ne servaient à rien — la galerie dessine d'abord
  // dans une image intermédiaire linéaire (effets, puis ton à la fin). Tous
  // les matériaux étaient recompilés à la première image. On prépare donc
  // vers cette même image intermédiaire.
  const prevRT = renderer.getRenderTarget();
  renderer.setRenderTarget(composer.readBuffer);
  // Les îles flottantes (au loin, derrière la baie) ne sont préparées
  // qu'après l'arrivée, une par image (warmIslesLater) : ~1 s de moins.
  if (level === 'hall' && !isles.root.userData.warmed) isles.root.visible = false;
  // La carte graphique assemble ensuite les programmes (longtemps à la première
  // visite) et la page ne peut plus se redessiner : la barre avance alors
  // toute seule, animée par le navigateur, et le pourcentage s'efface.
  ldBar.style.transition = 'transform 22s cubic-bezier(.08,.55,.25,1)';
  ldBar.style.transform = 'scaleX(0.89)';
  ldPct.style.opacity = '0';
  // Compilation en parallèle (KHR_parallel_shader_compile) : la carte
  // graphique assemble tous les programmes à la fois, sur plusieurs fils, au
  // lieu de un par un ; la page reste vivante pendant ce temps.
  const PAR = renderer.extensions.has('KHR_parallel_shader_compile') && !new URLSearchParams(location.search).has('serial');
  if (window.__ldMode === undefined) window.__ldMode = PAR ? 'parallèle' : 'série';
  const parts = [];
  if (PAR) {
    // (sans vérification d'erreur : elle forcerait l'attente de chaque programme)
    if (!import.meta.env.DEV) renderer.debug.checkShaderErrors = false;
    const tc = performance.now();
    await renderer.compileAsync(scene, camera);
    if (import.meta.env.DEV) (window.__compileLog ||= []).push([Math.round(performance.now() - tc), 'compileAsync/tout']);
  } else scene.traverseVisible((o) => { if (o.material) parts.push(o); });
  let t0 = performance.now();
  for (let i = 0; i < parts.length; i++) {
    const tc = performance.now();
    try { renderer.compile(parts[i], camera, scene); } catch { /* au premier rendu */ }
    if (import.meta.env.DEV) { const o = parts[i], m = [].concat(o.material)[0]; let r = o; while (r.parent && r.parent !== scene) r = r.parent; (window.__compileLog ||= []).push([Math.round(performance.now() - tc), 'root:' + (r.name || r.type) + '/' + m.type + ' @' + o.getWorldPosition(new THREE.Vector3()).toArray().map((v) => v.toFixed(1)).join(',') + ' ' + (m.customProgramCacheKey?.() || '').slice(0, 40).replace(/\s+/g, ' ') + ' map=' + !!m.map + ' cc=' + !!m.clearcoat]); }
    if (performance.now() - t0 > 40) { setLoad(0.72 + 0.16 * i / parts.length); await nextFrame(); t0 = performance.now(); }
  }
  renderer.setRenderTarget(prevRT);
  warmed = true;
}
bootDone = true;
for (const f of bootWaiters.splice(0)) f();
if (RELOAD_ENTRY) enter(0);
hint.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); hint.setPointerCapture?.(e.pointerId); pressPrompt(); });
hint.addEventListener('pointerup', (e) => {
  e.stopPropagation();
  const r = hint.getBoundingClientRect();
  const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  releasePrompt(inside);
});
hint.addEventListener('pointercancel', () => releasePrompt(false));
addEventListener('resize', () => {
  updateCamFov(level);
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

await bootYield();
// ---- Entrée directe : /?station (dernière station) ou /?station=smoke ------
// Le retour depuis les pages plantes, ou un lien de travail : pas de page
// d'accueil. Le son démarre au premier geste (le navigateur l'exige).
{
  const want = new URLSearchParams(location.search).get('station');
  if (want !== null && !PUBLIC) {
    document.querySelector('#intro').style.display = 'none';
    // Le domaine d'abord, puis l'entrée : pas de verrouillage de la souris
    // dans la galerie juste avant d'arriver dans un domaine sans joueur.
    const s = stationOf(want);
    if (s && !s.href && s.id !== level) setLevel(s.id);
    enter(0);
    if (level === 'isles') setTimeout(() => { if (level === 'isles' && !editor.isOpen) toggleEditor(); }, 50);
    if (level === 'beton') setTimeout(() => { if (level === 'beton' && !walkMode) setWalk(true); }, 0);
    const wake = () => { ensureAudio(); removeEventListener('pointerdown', wake); removeEventListener('keydown', wake); };
    addEventListener('pointerdown', wake);
    addEventListener('keydown', wake);
  }
}
