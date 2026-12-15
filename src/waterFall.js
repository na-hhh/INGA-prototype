// Une petite cascade au bec d'une rigole (voir roomStream.js) : l'eau passe
// par-dessus la lèvre et tombe dans le bassin en une nappe courbe (une
// parabole, comme un vrai jet), filets qui défilent vers le bas, plus
// transparente en bas ; au pied, un anneau d'écume qui bouillonne et
// quelques bulles qui s'en vont. Matériaux éclairés comme le reste (la nuit,
// la chute ne brille pas).
import * as THREE from 'three';

const G = 9.8, V0 = 0.55; // vitesse de l'eau qui passe la lèvre (m/s)

function sheetGeometry(width, drop, dir) {
  const T = Math.sqrt(2 * drop / G), nv = 10, nu = 6, g = new THREE.PlaneGeometry(width, 1, nu, nv);
  const P = g.attributes.position, U = g.attributes.uv;
  for (let i = 0; i < P.count; i++) {
    const v = 1 - U.getY(i), t = v * T; // v : 0 au départ, 1 en bas
    const bow = 0.012 * Math.sin(U.getX(i) * Math.PI); // un peu bombée au milieu
    P.setXYZ(i, P.getX(i), -0.5 * G * t * t, dir * (V0 * t + bow));
  }
  g.computeVertexNormals();
  return g;
}

let _sheetMat = null, _foamMat = null, _bubbleMat = null;
function sheetMaterial(time) {
  if (_sheetMat) return _sheetMat;
  const m = new THREE.MeshStandardMaterial({ color: '#d7e4e4', roughness: 0.08, metalness: 0, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uFallT = time;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vFallUv;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvFallUv = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFallUv;\nuniform float uFallT;')
      .replace('#include <alphamap_fragment>', [
        '#include <alphamap_fragment>',
        '{',
        '  float v = 1.0 - vFallUv.y, u = vFallUv.x;',
        // filets verticaux qui défilent (deux couches, vitesses différentes)
        '  float s1 = sin( u * 47.0 + sin( u * 13.0 ) * 2.0 ) * 0.5 + 0.5;',
        '  float s2 = sin( u * 91.0 - 1.7 ) * 0.5 + 0.5;',
        '  float run = sin( ( v * 9.0 - uFallT * 3.2 ) + u * 6.0 ) * 0.5 + 0.5;',
        '  float streak = mix( s1, s2, 0.4 ) * ( 0.65 + 0.35 * run );',
        '  diffuseColor.a *= ( 0.28 + 0.5 * streak ) * ( 1.0 - 0.55 * v ) * smoothstep( 0.0, 0.08, u ) * smoothstep( 1.0, 0.92, u );',
        '  diffuseColor.rgb *= 0.85 + 0.3 * streak;',
        '}',
      ].join('\n'));
  };
  m.customProgramCacheKey = () => 'inga-fall-sheet';
  return (_sheetMat = m);
}
function foamMaterial(time) {
  if (_foamMat) return _foamMat;
  const m = new THREE.MeshStandardMaterial({ color: '#cdd6d2', roughness: 0.9, transparent: true, depthWrite: false });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uFallT = time;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vFoamUv;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvFoamUv = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', ['#include <common>', 'varying vec2 vFoamUv;', 'uniform float uFallT;',
        'float fH( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }',
        'float fN( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( fH( i ), fH( i + vec2( 1.0, 0.0 ) ), f.x ), mix( fH( i + vec2( 0.0, 1.0 ) ), fH( i + 1.0 ), f.x ), f.y ); }'].join('\n'))
      .replace('#include <alphamap_fragment>', [
        '#include <alphamap_fragment>',
        '{',
        // taches d'écume irrégulières qui bouillonnent et s'éloignent de la chute
        '  vec2 p = vFoamUv * 2.0 - 1.0; float r = length( p );',
        '  float n = fN( p * 4.0 + vec2( 0.0, -uFallT * 1.4 ) ) * 0.65 + fN( p * 9.0 + vec2( uFallT * 0.7, uFallT * 0.9 ) ) * 0.35;',
        '  float froth = smoothstep( 0.42, 0.78, n + 0.25 * ( 1.0 - r ) );',
        '  diffuseColor.a *= froth * smoothstep( 1.0, 0.35, r ) * 0.22;',
        '}',
      ].join('\n'));
  };
  m.customProgramCacheKey = () => 'inga-fall-foam';
  return (_foamMat = m);
}

export function createFall({ x, z, dir, width, top, bottom, time }) {
  const grp = new THREE.Group();
  grp.position.set(x, top, z);
  const drop = top - bottom;
  const sheet = new THREE.Mesh(sheetGeometry(width, drop, dir), sheetMaterial(time));
  sheet.renderOrder = 3;
  grp.add(sheet);
  // Au pied : où la nappe touche l'eau.
  const land = dir * V0 * Math.sqrt(2 * drop / G);
  const foam = new THREE.Mesh(new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2), foamMaterial(time));
  foam.scale.set(width * 0.6, 1, 0.2);
  foam.position.set(0, -drop + 0.004, land + dir * 0.12);
  foam.renderOrder = 2;
  grp.add(foam);
  // Les bulles : nées sous la chute, elles s'écartent en ralentissant et s'éteignent.
  _bubbleMat ??= new THREE.MeshStandardMaterial({ color: '#e6ece9', roughness: 0.3, transparent: true, opacity: 0.55 });
  const N = 12, bubbles = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), _bubbleMat, N);
  bubbles.frustumCulled = false;
  const st = Array.from({ length: N }, (_, i) => ({ age: i / N * 1.6, life: 1.6, x: 0, z: 0, vx: 0, vz: 0, r: 0 }));
  const M = new THREE.Matrix4(), S = new THREE.Vector3(), Q = new THREE.Quaternion(), P = new THREE.Vector3();
  const spawn = (b) => { b.age = 0; b.life = 1.2 + Math.random() * 0.9; b.x = (Math.random() - 0.5) * width * 0.8; b.z = land; b.vx = (Math.random() - 0.5) * 0.12; b.vz = dir * (0.12 + Math.random() * 0.18); b.r = 0.008 + Math.random() * 0.012; };
  st.forEach(spawn);
  const update = (dt) => {
    st.forEach((b, i) => {
      b.age += dt;
      if (b.age > b.life) spawn(b);
      const k = Math.exp(-1.5 * b.age);
      b.x += b.vx * k * dt; b.z += b.vz * k * dt;
      const s = b.r * Math.min(1, b.age * 8) * (1 - b.age / b.life);
      M.compose(P.set(b.x, -drop + 0.006, b.z), Q, S.set(s, s * 0.6, s));
      bubbles.setMatrixAt(i, M);
    });
    bubbles.instanceMatrix.needsUpdate = true;
  };
  update(0);
  grp.add(bubbles);
  grp.userData = { sheet, foam, bubbles, update };
  grp.updateMatrixWorld(true);
  return grp;
}
