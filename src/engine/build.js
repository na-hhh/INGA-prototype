import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { heightsOf, terrainGeometry, paint } from './terrain.js';
import { BUILDERS } from './schema.js';

// Turns level data into three.js objects. Used by the editor (with helpers:
// light icons, camera frustums, the player marker) and usable as is by a game
// (helpers off) to load a saved level:
//
//   const builder = createBuilder({ helpers: false });
//   for (const el of level.elements) scene.add(builder.create(el));
//   builder.applyWorld(scene, renderer, level);

const BASE = (import.meta.env?.BASE_URL || '/').replace(/\/$/, '');
export const resolveUrl = (u) => (u && u.startsWith('/') && !u.startsWith('//') ? BASE + u : u);
const RAD = Math.PI / 180;

export function applyTransform(obj, el) {
  obj.position.fromArray(el.position);
  obj.rotation.set(el.rotation[0] * RAD, el.rotation[1] * RAD, el.rotation[2] * RAD);
  if (el.type === 'mesh' || (BUILDERS[el.type] && el.scale)) obj.scale.fromArray(el.scale);
  else obj.scale.set(1, 1, 1);
  obj.visible = el.visible !== false;
}

function geometryOf(el) {
  const { width: w, height: h, depth: d, radius: r, segments: s } = el;
  switch (el.shape) {
    case 'sphere': return new THREE.SphereGeometry(r, s, Math.max(2, Math.round(s / 2)));
    case 'cylinder': return new THREE.CylinderGeometry(el.radiusTop, r, h, s);
    case 'cone': return new THREE.ConeGeometry(r, h, s);
    case 'capsule': return new THREE.CapsuleGeometry(r, Math.max(0.001, h - 2 * r), Math.max(2, Math.round(s / 4)), s);
    case 'torus': return new THREE.TorusGeometry(r, el.tube, Math.max(3, Math.round(s / 2)), s).rotateX(Math.PI / 2);
    case 'plane': return new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);
    case 'wedge': {
      // A ramp rising towards -Z.
      const p = new THREE.Shape();
      p.moveTo(-d / 2, -h / 2); p.lineTo(d / 2, -h / 2); p.lineTo(d / 2, h / 2); p.closePath();
      return new THREE.ExtrudeGeometry(p, { depth: w, bevelEnabled: false }).translate(0, 0, -w / 2).rotateY(Math.PI / 2);
    }
    case 'stairs': {
      // Solid steps climbing towards -Z.
      const n = Math.max(1, Math.round(el.steps)), parts = [];
      for (let i = 0; i < n; i++) {
        const sh = (h / n) * (i + 1), sd = d / n;
        parts.push(new THREE.BoxGeometry(w, sh, sd).translate(0, -h / 2 + sh / 2, d / 2 - sd * (i + 0.5)));
      }
      return mergeGeometries(parts);
    }
    default: return new THREE.BoxGeometry(w, h, d);
  }
}

export function createBuilder({ helpers = true } = {}) {
  const gltf = new GLTFLoader(), tex = new THREE.TextureLoader();
  const models = new Map(), textures = new Map();
  const api = { onAsync: () => {} };

  const loadModel = (url) => {
    if (!models.has(url)) models.set(url, gltf.loadAsync(resolveUrl(url)).then((g) => g.scene));
    return models.get(url);
  };
  const texture = (url, repeat, srgb) => {
    const key = `${url}|${repeat[0]}|${repeat[1]}|${srgb}`;
    if (!textures.has(key)) {
      const t = tex.load(resolveUrl(url), () => api.onAsync());
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeat[0], repeat[1]);
      t.anisotropy = 8;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      textures.set(key, t);
    }
    return textures.get(key);
  };
  // The maps of a scanned surface (colour, normal, roughness and occlusion).
  const surfaceMaps = (name, repeat) => {
    const p = `/assets/surface/${name}`;
    const arm = texture(`${p}_arm.jpg`, repeat, false);
    return { map: texture(`${p}_Diffuse.jpg`, repeat, true), normalMap: texture(`${p}_nor_gl.jpg`, repeat, false), roughnessMap: arm, aoMap: arm };
  };

  function setMaterial(m, d) {
    m.color.set(d.color);
    m.roughness = d.roughness;
    m.metalness = d.metalness;
    m.emissive.set(d.emissive);
    m.emissiveIntensity = d.emissiveIntensity;
    m.opacity = d.opacity;
    m.transparent = d.opacity < 1;
    m.depthWrite = d.opacity >= 1;
    m.wireframe = !!d.wireframe;
    m.flatShading = !!d.flat;
    m.side = d.doubleSide ? THREE.DoubleSide : THREE.FrontSide;
    const maps = d.surface ? surfaceMaps(d.surface, d.repeat) : { map: d.texture ? texture(d.texture, d.repeat, true) : null, normalMap: null, roughnessMap: null, aoMap: null };
    Object.assign(m, maps);
    m.needsUpdate = true;
  }

  const helper = (o, pick = true) => {
    o.userData.helper = true;
    o.layers.set(1); // seen by the editor's camera only
    if (!pick) o.userData.noPick = true;
    return o;
  };
  const lines = (points, color) => helper(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color, fog: false, toneMapped: false })), false);
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const circle = (r, axis, n = 48) => {
    const p = [];
    for (let i = 0; i < n; i++) {
      for (const a of [i, i + 1]) {
        const t = (a / n) * Math.PI * 2, c = Math.cos(t) * r, s = Math.sin(t) * r;
        p.push(axis === 'x' ? V(0, c, s) : axis === 'y' ? V(c, 0, s) : V(c, s, 0));
      }
    }
    return p;
  };

  function shadowFlags(root, el) {
    root.traverse((o) => {
      if (o.isMesh && !o.userData.helper) {
        o.castShadow = !!el.castShadow;
        o.receiveShadow = !!el.receiveShadow;
      }
    });
  }

  const build = {
    trigger(group, el) {
      if (!helpers) return;
      const g = new THREE.BoxGeometry(el.width, el.height, el.depth);
      group.add(
        helper(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.12, depthWrite: false, fog: false }))),
        helper(new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: '#ffb347', fog: false })), false),
      );
    },

    mesh(group, el) {
      const material = new THREE.MeshStandardMaterial();
      setMaterial(material, el.material);
      group.userData.material = material;
      if (el.shape !== 'model') {
        group.add(new THREE.Mesh(geometryOf(el), material));
        return;
      }
      // A box stands in until the model has loaded (or if it cannot be).
      const stand = helper(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: '#8fb3ff', wireframe: true })));
      group.add(stand);
      if (!el.model) return;
      const token = (group.userData.token = {});
      loadModel(el.model).then((scene) => {
        if (group.userData.token !== token) return;
        group.remove(stand);
        const model = scene.clone(true);
        if (el.material.override) model.traverse((o) => o.isMesh && (o.material = material));
        group.add(model);
        group.userData.shared = true;
        shadowFlags(group, el);
        api.onAsync(group);
      }, () => stand.material.color.set('#ff6b5e'));
    },

    terrain(group, el) {
      const heights = heightsOf(el);
      const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: el.roughness });
      if (el.surface) Object.assign(material, surfaceMaps(el.surface, el.repeat));
      const mesh = new THREE.Mesh(terrainGeometry(el, heights), material);
      group.add(mesh);
      group.userData.heights = heights;
      group.userData.terrain = mesh;
    },

    light(group, el) {
      let light;
      if (el.kind === 'directional') {
        // The light stands back from the element so that its shadows cover
        // `shadowRange` metres around the element's position.
        const r = el.shadowRange;
        light = new THREE.DirectionalLight(el.color, el.intensity);
        light.position.set(0, 0, r * 1.5);
        const c = light.shadow.camera;
        c.left = c.bottom = -r; c.right = c.top = r; c.near = 0.1; c.far = r * 3;
        light.shadow.normalBias = 0.03;
      } else if (el.kind === 'spot') {
        light = new THREE.SpotLight(el.color, el.intensity, el.distance, el.angle * RAD, el.penumbra, el.decay);
      } else if (el.kind === 'hemisphere') light = new THREE.HemisphereLight(el.color, el.groundColor, el.intensity);
      else if (el.kind === 'ambient') light = new THREE.AmbientLight(el.color, el.intensity);
      else light = new THREE.PointLight(el.color, el.intensity, el.distance, el.decay);
      if (light.target) {
        light.target.position.set(0, 0, -1);
        group.add(light.target);
      }
      if (light.shadow) {
        light.castShadow = !!el.castShadow;
        light.shadow.mapSize.setScalar(Number(el.shadowSize));
        light.shadow.bias = el.shadowBias;
      }
      group.add(light);
      group.userData.light = light;
      if (!helpers) return;
      group.add(helper(new THREE.Mesh(new THREE.OctahedronGeometry(0.28), new THREE.MeshBasicMaterial({ color: el.color, fog: false, toneMapped: false }))));
      const p = [];
      if (el.kind === 'directional') {
        for (const [x, y] of [[0, 0], [0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]]) p.push(V(x, y, 0), V(x, y, x || y ? -1.6 : -2.6));
      } else if (el.kind === 'spot') {
        const len = Math.min(el.distance || 4, 6), r = Math.tan(el.angle * RAD) * len;
        for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) p.push(V(0, 0, 0), V(x * r, y * r, -len));
        for (const q of circle(r, 'z')) p.push(q.setZ(-len));
      } else if (el.kind === 'point') {
        if (el.distance > 0) p.push(...circle(el.distance, 'x'), ...circle(el.distance, 'y'), ...circle(el.distance, 'z'));
      } else p.push(...circle(0.5, 'y'));
      if (p.length) group.add(lines(p, el.color));
    },

    camera(group, el) {
      const cam = new THREE.PerspectiveCamera(el.fov, 16 / 9, el.near, el.far);
      group.add(cam);
      group.userData.camera = cam;
      if (!helpers) return;
      const body = helper(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.3, 0.5).translate(0, 0, 0.25), new THREE.MeshBasicMaterial({ color: '#3d4753', fog: false })));
      const len = 1.6, y = Math.tan((el.fov * RAD) / 2) * len, x = y * (16 / 9);
      const c = [V(-x, -y, -len), V(x, -y, -len), V(x, y, -len), V(-x, y, -len)], p = [];
      for (let i = 0; i < 4; i++) p.push(V(0, 0, 0), c[i], c[i], c[(i + 1) % 4]);
      p.push(V(-x * 0.3, y * 1.05, -len), V(0, y * 1.35, -len), V(0, y * 1.35, -len), V(x * 0.3, y * 1.05, -len));
      group.add(body, lines(p, '#9fc3ff'));
    },

    player(group, el) {
      if (!helpers) return;
      const r = 0.3, h = el.height;
      const body = helper(new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.01, h - 2 * r), 6, 16).translate(0, h / 2, 0), new THREE.MeshBasicMaterial({ color: '#6fbf73', transparent: true, opacity: 0.35, depthWrite: false, fog: false })));
      const wire = helper(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.CylinderGeometry(r, r, h, 12).translate(0, h / 2, 0)), new THREE.LineBasicMaterial({ color: '#6fbf73', fog: false })), false);
      const arrow = lines([V(0, 0.05, 0), V(0, 0.05, -1.2), V(0, 0.05, -1.2), V(0.25, 0.05, -0.85), V(0, 0.05, -1.2), V(-0.25, 0.05, -0.85), ...circle(r, 'y')], '#6fbf73');
      group.add(body, wire, arrow);
    },
  };

  function clear(group) {
    group.userData.token = null;
    for (const child of [...group.children]) {
      group.remove(child);
      child.traverse((o) => {
        // Loaded models share their geometry and materials with the cache.
        if (group.userData.shared && !o.userData.helper) return;
        o.geometry?.dispose();
        if (o.material && !Array.isArray(o.material)) o.material.dispose();
      });
    }
  }

  function fill(group, el) {
    group.userData.el = el;
    group.userData.shared = false;
    if (build[el.type]) build[el.type](group, el);
    else BUILDERS[el.type]?.(group, el, { helper, lines, texture, surfaceMaps, loadModel, helpers });
    if (el.type === 'mesh' || el.type === 'terrain') shadowFlags(group, el);
    applyTransform(group, el);
  }

  api.create = (el) => {
    const group = new THREE.Group();
    group.userData.elId = el.id;
    fill(group, el);
    return group;
  };

  // After a change to `key` of the element: the cheapest update that shows it.
  api.refresh = (group, el, key = '') => {
    const m = group.userData.material;
    if (el.type === 'mesh' && key.startsWith('material.') && key !== 'material.override' && m) {
      setMaterial(m, el.material);
      return;
    }
    if (el.type === 'terrain' && /^color|^roughness$/.test(key)) {
      const mesh = group.userData.terrain;
      mesh.material.roughness = el.roughness;
      paint(mesh.geometry, el, group.userData.heights);
      return;
    }
    if (/Shadow$/.test(key) && el.type !== 'light') return shadowFlags(group, el);
    if (key === 'collision') return;
    clear(group);
    fill(group, el);
  };

  api.dispose = (group) => {
    clear(group);
    group.removeFromParent();
  };

  // --- Sky, fog and the light of the sky ----------------------------------
  let world = null;
  const sunDir = new THREE.Vector3();
  // three's sky is tuned for a low sun and a low exposure; `gain` brings a
  // midday sky back into range without darkening everything else.
  const makeSky = () => {
    const s = new Sky(), m = s.material;
    m.uniforms.gain = { value: 0.25 };
    m.uniforms.disc = { value: 1 };
    // (Older three.js: a sun disc that cannot be switched off and a brightening curve on the result.)
    m.fragmentShader = m.fragmentShader
      .replace(/void main\(\s*\)\s*\{/, 'uniform float gain;\nuniform float disc;\nvoid main() {')
      .replace('* sundisk;', '* sundisk * disc;')
      .replace(/gl_FragColor = vec4\( \w+, 1\.0 \);/, 'gl_FragColor = vec4( texColor * gain, 1.0 );');
    return s;
  };
  function makeWorld(scene, renderer) {
    const sky = makeSky();
    sky.scale.setScalar(8000);
    sky.material.fog = false;
    const gradient = new THREE.Mesh(
      new THREE.SphereGeometry(4000, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, fog: false,
        uniforms: { top: { value: new THREE.Color() }, bottom: { value: new THREE.Color() } },
        vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vDir; void main(){ float t = smoothstep(-0.05, 0.75, normalize(vDir).y); gl_FragColor = vec4(mix(bottom, top, t), 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
      }),
    );
    for (const o of [sky, gradient]) {
      o.userData.noPick = true;
      o.frustumCulled = false;
      o.renderOrder = -10;
    }
    const ambient = new THREE.AmbientLight();
    const backdrop = new THREE.Group();
    backdrop.add(sky, gradient);
    scene.add(backdrop, ambient);
    // The sky also lights the scene: it is rendered into an environment map.
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const envSky = makeSky(), envGradient = gradient.clone();
    envSky.scale.setScalar(60);
    envGradient.scale.setScalar(60 / 4000);
    envScene.add(envSky, envGradient);
    return { scene, renderer, sky, gradient, ambient, backdrop, pmrem, envScene, envSky, envGradient, target: null, key: '' };
  }

  api.applyWorld = (scene, renderer, level) => {
    world ??= makeWorld(scene, renderer);
    const w = level.world;
    const sun = level.elements.find((e) => e.type === 'light' && e.kind === 'directional' && e.visible !== false);
    if (sun) sunDir.set(0, 0, 1).applyEuler(new THREE.Euler(sun.rotation[0] * RAD, sun.rotation[1] * RAD, sun.rotation[2] * RAD));
    else sunDir.set(0.4, 0.7, 0.5).normalize();
    const daylight = w.skyMode === 'sky';
    world.sky.visible = world.envSky.visible = daylight;
    // The sun itself is a light of the level, not part of the sky's glow.
    if (world.envSky.material.uniforms.showSunDisc) world.envSky.material.uniforms.showSunDisc.value = 0;
    world.envSky.material.uniforms.disc.value = 0;
    world.gradient.visible = world.envGradient.visible = !daylight;
    for (const s of [world.sky, world.envSky]) {
      const u = s.material.uniforms;
      u.turbidity.value = w.turbidity;
      u.rayleigh.value = w.rayleigh;
      u.gain.value = w.skyBrightness;
      u.mieCoefficient.value = 0.005;
      u.mieDirectionalG.value = 0.8;
      u.sunPosition.value.copy(sunDir);
      if (u.cloudCoverage) u.cloudCoverage.value = 0; // newer three.js skies have clouds
    }
    world.gradient.material.uniforms.top.value.set(w.skyTop);
    world.gradient.material.uniforms.bottom.value.set(w.skyBottom);
    renderer.toneMappingExposure = w.exposure;
    world.ambient.color.set(w.ambientColor);
    world.ambient.intensity = w.ambientIntensity;
    scene.environmentIntensity = w.envIntensity;
    scene.fog = w.fogMode === 'linear' ? new THREE.Fog(w.fogColor, w.fogNear, w.fogFar) : w.fogMode === 'exp' ? new THREE.FogExp2(w.fogColor, w.fogDensity) : null;
    const key = JSON.stringify([w.skyMode, w.skyBrightness, w.turbidity, w.rayleigh, w.skyTop, w.skyBottom, sunDir.toArray().map((v) => v.toFixed(3))]);
    if (key !== world.key) {
      world.key = key;
      // The environment is rendered without the exposure of the picture.
      const exposure = renderer.toneMappingExposure, mapping = renderer.toneMapping;
      renderer.toneMapping = THREE.NoToneMapping;
      const target = world.pmrem.fromScene(world.envScene, 0, 0.1, 200);
      renderer.toneMapping = mapping;
      renderer.toneMappingExposure = exposure;
      world.target?.dispose();
      world.target = target;
      scene.environment = target.texture;
    }
  };
  // The sky stays centred on whoever is looking.
  api.followCamera = (camera) => world?.backdrop.position.copy(camera.position);
  api.backdrop = () => world?.backdrop;

  return api;
}
