// Reconstruction de l'image à la résolution de l'écran : AMD FidelityFX Super
// Resolution 1 (FSR 1), portée en GLSL ES 3 d'après ffx_fsr1.h (licence MIT,
// © 2021 Advanced Micro Devices, Inc.).
//
//   1. EASU (Edge-Adaptive Spatial Upsampling) : agrandit l'image interne vers
//      la taille réelle du canevas. 12 lectures autour du pixel ; un noyau de
//      Lanczos orienté et étiré le long du contour détecté, borné par les 4
//      pixels les plus proches (pas de halo).
//   2. RCAS (Robust Contrast-Adaptive Sharpening) : accentuation 5 lectures,
//      limitée pour ne jamais sortir de l'intervalle des voisins.
//
// Ce n'est PAS le DLSS de NVIDIA (réseau de neurones + historique temporel,
// inaccessible depuis un navigateur) : c'est un agrandissement purement
// spatial, image par image, donc sans traînée en mouvement. L'entrée doit
// être déjà anticrénelée et en couleurs d'affichage (sRGB, 0–1) : la passe se
// place tout au bout de la chaîne, après OutputPass et FXAA/SMAA.
//
// WebGL 2 n'a pas textureGather : les 12 lectures d'EASU sont faites une à une.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const VERT = /* glsl */`
  void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const EASU_FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform vec2 uInSize;   // taille de l'image interne (px)
  uniform vec2 uOutSize;  // taille de l'image reconstruite (px)
  out vec4 outColor;

  vec3 tap(vec2 fp, vec2 off) {
    return clamp(texture(tDiffuse, (fp + off + 0.5) / uInSize).rgb, 0.0, 1.0);
  }
  // Luminance approchée ×2 (comme la référence : le vert pèse double).
  float luma(vec3 c) { return c.b * 0.5 + (c.r * 0.5 + c.g); }

  // Direction et netteté du contour autour d'un des 4 pixels centraux,
  // pondérées par sa part bilinéaire w. Motif en « + » : A haut, B gauche,
  // C centre, D droite, E bas.
  void easuSet(inout vec2 dir, inout float len, float w, float lA, float lB, float lC, float lD, float lE) {
    float dc = lD - lC, cb = lC - lB;
    float lenX = 1.0 / max(max(abs(dc), abs(cb)), 1e-5);
    float dirX = lD - lB;
    dir.x += dirX * w;
    lenX = clamp(abs(dirX) * lenX, 0.0, 1.0);
    len += lenX * lenX * w;
    float ec = lE - lC, ca = lC - lA;
    float lenY = 1.0 / max(max(abs(ec), abs(ca)), 1e-5);
    float dirY = lE - lA;
    dir.y += dirY * w;
    lenY = clamp(abs(dirY) * lenY, 0.0, 1.0);
    len += lenY * lenY * w;
  }
  // Une lecture, pondérée par le noyau de Lanczos approché (tourné, étiré).
  void easuTap(inout vec3 aC, inout float aW, vec2 off, vec2 dir, vec2 len, float lob, float clp, vec3 c) {
    vec2 v = vec2(off.x * dir.x + off.y * dir.y, off.x * (-dir.y) + off.y * dir.x) * len;
    float d2 = min(dot(v, v), clp);
    float wB = 0.4 * d2 - 1.0;
    float wA = lob * d2 - 1.0;
    wB *= wB; wA *= wA;
    wB = 1.5625 * wB - 0.5625;
    float w = wB * wA;
    aC += c * w; aW += w;
  }

  void main() {
    // Position du pixel de sortie dans l'image interne.
    vec2 pp = gl_FragCoord.xy * uInSize / uOutSize - 0.5;
    vec2 fp = floor(pp);
    pp -= fp;
    //    b c
    //  e f g h
    //  i j k l
    //    n o
    vec3 b = tap(fp, vec2(0.0, -1.0)), c = tap(fp, vec2(1.0, -1.0));
    vec3 e = tap(fp, vec2(-1.0, 0.0)), f = tap(fp, vec2(0.0, 0.0)), g = tap(fp, vec2(1.0, 0.0)), h = tap(fp, vec2(2.0, 0.0));
    vec3 i = tap(fp, vec2(-1.0, 1.0)), j = tap(fp, vec2(0.0, 1.0)), k = tap(fp, vec2(1.0, 1.0)), l = tap(fp, vec2(2.0, 1.0));
    vec3 n = tap(fp, vec2(0.0, 2.0)), o = tap(fp, vec2(1.0, 2.0));
    float bL = luma(b), cL = luma(c), eL = luma(e), fL = luma(f), gL = luma(g), hL = luma(h);
    float iL = luma(i), jL = luma(j), kL = luma(k), lL = luma(l), nL = luma(n), oL = luma(o);

    vec2 dir = vec2(0.0);
    float len = 0.0;
    easuSet(dir, len, (1.0 - pp.x) * (1.0 - pp.y), bL, eL, fL, gL, jL);
    easuSet(dir, len, pp.x * (1.0 - pp.y), cL, fL, gL, hL, kL);
    easuSet(dir, len, (1.0 - pp.x) * pp.y, fL, iL, jL, kL, nL);
    easuSet(dir, len, pp.x * pp.y, gL, jL, kL, lL, oL);

    float dirR = dot(dir, dir);
    bool zro = dirR < 1.0 / 32768.0;
    dirR = zro ? 1.0 : inversesqrt(dirR);
    dir.x = zro ? 1.0 : dir.x;
    dir *= dirR;
    len = len * 0.5;
    len *= len;
    // Étire le noyau le long du contour : de 1 (axes) à √2 (diagonale).
    float stretch = dot(dir, dir) / max(abs(dir.x), abs(dir.y));
    vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
    float lob = 0.5 + ((0.25 - 0.04) - 0.5) * len;
    float clp = 1.0 / lob;

    vec3 min4 = min(min(f, g), min(j, k));
    vec3 max4 = max(max(f, g), max(j, k));
    vec3 aC = vec3(0.0);
    float aW = 0.0;
    easuTap(aC, aW, vec2(0.0, -1.0) - pp, dir, len2, lob, clp, b);
    easuTap(aC, aW, vec2(1.0, -1.0) - pp, dir, len2, lob, clp, c);
    easuTap(aC, aW, vec2(-1.0, 1.0) - pp, dir, len2, lob, clp, i);
    easuTap(aC, aW, vec2(0.0, 1.0) - pp, dir, len2, lob, clp, j);
    easuTap(aC, aW, vec2(0.0, 0.0) - pp, dir, len2, lob, clp, f);
    easuTap(aC, aW, vec2(-1.0, 0.0) - pp, dir, len2, lob, clp, e);
    easuTap(aC, aW, vec2(1.0, 1.0) - pp, dir, len2, lob, clp, k);
    easuTap(aC, aW, vec2(2.0, 1.0) - pp, dir, len2, lob, clp, l);
    easuTap(aC, aW, vec2(2.0, 0.0) - pp, dir, len2, lob, clp, h);
    easuTap(aC, aW, vec2(1.0, 0.0) - pp, dir, len2, lob, clp, g);
    easuTap(aC, aW, vec2(1.0, 2.0) - pp, dir, len2, lob, clp, o);
    easuTap(aC, aW, vec2(0.0, 2.0) - pp, dir, len2, lob, clp, n);
    outColor = vec4(min(max4, max(min4, aC / aW)), 1.0);
  }
`;

const RCAS_FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform float uSharp; // exp2(-stops) : 1 = accentuation maximale
  out vec4 outColor;
  const float RCAS_LIMIT = 0.25 - 1.0 / 16.0;

  float luma(vec3 c) { return c.b * 0.5 + (c.r * 0.5 + c.g); }

  void main() {
    ivec2 ip = ivec2(gl_FragCoord.xy);
    ivec2 hi = textureSize(tDiffuse, 0) - 1;
    //    b
    //  d e f
    //    h
    vec3 b = texelFetch(tDiffuse, clamp(ip + ivec2(0, -1), ivec2(0), hi), 0).rgb;
    vec3 d = texelFetch(tDiffuse, clamp(ip + ivec2(-1, 0), ivec2(0), hi), 0).rgb;
    vec3 e = texelFetch(tDiffuse, ip, 0).rgb;
    vec3 f = texelFetch(tDiffuse, clamp(ip + ivec2(1, 0), ivec2(0), hi), 0).rgb;
    vec3 h = texelFetch(tDiffuse, clamp(ip + ivec2(0, 1), ivec2(0), hi), 0).rgb;
    float bL = luma(b), dL = luma(d), eL = luma(e), fL = luma(f), hL = luma(h);
    // Détection du bruit : un pixel isolé n'est pas accentué.
    float nz = 0.25 * (bL + dL + fL + hL) - eL;
    float range = max(max(max(bL, dL), max(eL, fL)), hL) - min(min(min(bL, dL), min(eL, fL)), hL);
    nz = clamp(abs(nz) / max(range, 1e-5), 0.0, 1.0);
    nz = 1.0 - 0.5 * nz;
    vec3 mn4 = min(min(b, d), min(f, h));
    vec3 mx4 = max(max(b, d), max(f, h));
    // Lobe négatif le plus fort qui ne fait pas sortir le résultat de [0, 1].
    vec3 hitMin = min(mn4, e) / max(4.0 * mx4, vec3(1e-5));
    vec3 hitMax = (1.0 - max(mx4, e)) / min(4.0 * mn4 - 4.0, vec3(-1e-5));
    vec3 lobeRGB = max(-hitMin, hitMax);
    float lobe = max(-RCAS_LIMIT, min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * uSharp;
    lobe *= nz;
    outColor = vec4((lobe * (b + d + h + f) + e) / (4.0 * lobe + 1.0), 1.0);
  }
`;

const _size = new THREE.Vector2();

export class FsrPass extends Pass {
  // sharpness : 0 (aucune accentuation) à 1 (maximale).
  constructor(sharpness = 0.8) {
    super();
    this.easu = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { tDiffuse: { value: null }, uInSize: { value: new THREE.Vector2(1, 1) }, uOutSize: { value: new THREE.Vector2(1, 1) } },
      vertexShader: VERT,
      fragmentShader: EASU_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.rcas = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { tDiffuse: { value: null }, uSharp: { value: 1 } },
      vertexShader: VERT,
      fragmentShader: RCAS_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    // Image agrandie, avant accentuation : couleurs d'affichage, 8 bits suffisent.
    this.target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.quad = new FullScreenQuad(this.easu);
    this.sharpness = sharpness;
  }

  set sharpness(v) {
    this._sharpness = Math.min(1, Math.max(0, v));
    // 0 → 2 crans d'atténuation (quasi neutre), 1 → 0 cran (maximum).
    this.rcas.uniforms.uSharp.value = this._sharpness <= 0 ? 0 : Math.pow(2, -2 * (1 - this._sharpness));
  }

  get sharpness() { return this._sharpness; }

  render(renderer, writeBuffer, readBuffer) {
    // Sortie : le canevas (taille réelle) ; sinon le tampon suivant du composeur.
    if (this.renderToScreen) renderer.getDrawingBufferSize(_size);
    else _size.set(writeBuffer.width, writeBuffer.height);
    if (this.target.width !== _size.x || this.target.height !== _size.y) this.target.setSize(_size.x, _size.y);

    this.easu.uniforms.tDiffuse.value = readBuffer.texture;
    this.easu.uniforms.uInSize.value.set(readBuffer.width, readBuffer.height);
    this.easu.uniforms.uOutSize.value.copy(_size);
    this.quad.material = this.easu;
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);

    this.rcas.uniforms.tDiffuse.value = this.target.texture;
    this.quad.material = this.rcas;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  dispose() {
    this.easu.dispose();
    this.rcas.dispose();
    this.target.dispose();
    this.quad.dispose();
  }
}
