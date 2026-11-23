import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { CATEGORIES, defaultLevel, newElement, newId, normalise, getPath, setPath } from './schema.js';
import { createBuilder, applyTransform } from './build.js';
import { createPlay } from './play.js';
import { createUI, h } from './ui.js';
import { sculpt, setHeights, encodeHeights, heightsFromImage } from './terrain.js';

// The level editor: a viewport with the usual tools (select, move, rotate,
// scale, snapping, undo), the list of the level's elements and their details
// on the right, and Play, which drops the mannequin into the level.

const $ = (id) => document.getElementById(id);
const canvas = $('scene'), viewport = $('viewport');
const DEG = 180 / Math.PI, round = (v) => Math.round(v * 1e4) / 1e4;
const AUTOSAVE = 'inga.leveleditor.autosave';

// --- Renderer and scene ------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 12000);
camera.position.set(14, 10, 20);
const root = new THREE.Group(); // the level's elements
scene.add(root);

// An endless ground grid (1 m and 10 m lines, red X and blue Z axes) that fades with distance.
const grid = new THREE.Mesh(
  new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
  new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'varying vec3 w; void main(){ vec3 p = position * 3000.0; p.xz += cameraPosition.xz; w = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }',
    fragmentShader: `varying vec3 w;
      float lines(float s){ vec2 c = w.xz / s; vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c); return 1.0 - min(min(g.x, g.y), 1.0); }
      void main(){
        float fade = 1.0 - smoothstep(0.25, 1.0, distance(cameraPosition, w) / (70.0 + abs(cameraPosition.y) * 7.0));
        float a = max(lines(1.0) * 0.1, lines(10.0) * 0.3);
        float ax = 1.0 - min(abs(w.z) / fwidth(w.z), 1.0), az = 1.0 - min(abs(w.x) / fwidth(w.x), 1.0);
        vec3 col = mix(mix(vec3(0.07), vec3(0.85, 0.2, 0.18), ax), vec3(0.16, 0.36, 0.9), az);
        a = max(a, max(ax, az) * 0.8) * fade;
        if (a < 0.004) discard;
        gl_FragColor = vec4(col, a);
      }`,
  }),
);
grid.frustumCulled = false;
grid.position.y = 0.002;
scene.add(grid);

const orbit = new OrbitControls(camera, canvas);
orbit.target.set(0, 1, 0);
orbit.enableDamping = true;
orbit.dampingFactor = 0.12;
orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: null };

const gizmo = new TransformControls(camera, canvas);
scene.add(gizmo.getHelper());

const selBox = new THREE.Box3Helper(new THREE.Box3(), '#ffb347');
selBox.material.depthTest = false;
selBox.material.transparent = true;
selBox.material.fog = false;
selBox.renderOrder = 20;
selBox.visible = false;
scene.add(selBox);

const brush = new THREE.LineLoop(
  new THREE.BufferGeometry().setFromPoints(Array.from({ length: 64 }, (_, i) => new THREE.Vector3(Math.cos((i / 64) * Math.PI * 2), 0, Math.sin((i / 64) * Math.PI * 2)))),
  new THREE.LineBasicMaterial({ color: '#ffb347', depthTest: false, fog: false }),
);
brush.renderOrder = 21;
brush.visible = false;
scene.add(brush);

const builder = createBuilder({ helpers: true });
const play = createPlay({ scene, camera, canvas });

// --- State -------------------------------------------------------------------
let level = defaultLevel();
const objects = new Map(); // element id -> its group in the scene
let selectedId = null, clipboard = null;
let assets = { models: [], surfaces: [], levels: [], api: false };
const tools = { mode: 'translate', space: 'world', snap: false, snapMove: 0.5, snapRot: 15, snapScale: 0.1, grid: true, sculpt: { on: true, tool: 'raise', radius: 6, strength: 0.5 } };
const history = { stack: [], index: -1 };
let sculptTab = false, stroke = null, hover = null;

const el = (id) => (id === 'world' ? level.world : level.elements.find((e) => e.id === id));
const selected = () => el(selectedId);

// --- Status line -------------------------------------------------------------
let statusTimer = 0;
function say(text, ms = 4000) {
  $('status').textContent = text;
  clearTimeout(statusTimer);
  if (ms) statusTimer = setTimeout(() => ($('status').textContent = ''), ms);
}

// --- Scene <-> data ----------------------------------------------------------
function syncAll() {
  const ids = new Set(level.elements.map((e) => e.id));
  for (const [id, obj] of objects) {
    if (ids.has(id)) continue;
    builder.dispose(obj);
    objects.delete(id);
  }
  for (const e of level.elements) {
    const sig = JSON.stringify(e);
    let obj = objects.get(e.id);
    if (!obj) {
      obj = builder.create(e);
      root.add(obj);
      objects.set(e.id, obj);
    } else if (obj.userData.sig !== sig) builder.refresh(obj, e);
    obj.userData.el = e;
    obj.userData.sig = sig;
  }
  builder.applyWorld(scene, renderer, level);
}

function commit() {
  for (const e of level.elements) {
    const obj = objects.get(e.id);
    if (obj) obj.userData.sig = JSON.stringify(e);
  }
  const json = JSON.stringify(level);
  if (json === history.stack[history.index]) return;
  history.stack.length = history.index + 1;
  history.stack.push(json);
  if (history.stack.length > 80) history.stack.shift();
  history.index = history.stack.length - 1;
  autosave(json);
  drawToolbar();
}
let autosaveTimer = 0;
function autosave(json) {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    try { localStorage.setItem(AUTOSAVE, json); } catch { /* too large for the browser: Save still works */ }
  }, 400);
}
function restore(json) {
  level = normalise(JSON.parse(json));
  syncAll();
  if (!selected()) selectedId = null;
  updateGizmo();
  ui.draw();
  drawToolbar();
}
function undo() {
  if (history.index <= 0) return;
  restore(history.stack[--history.index]);
  autosave(history.stack[history.index]);
}
function redo() {
  if (history.index >= history.stack.length - 1) return;
  restore(history.stack[++history.index]);
  autosave(history.stack[history.index]);
}
function loadLevel(data, reset = true) {
  level = normalise(data);
  selectedId = null;
  syncAll();
  if (reset) {
    history.stack = [];
    history.index = -1;
  }
  commit();
  updateGizmo();
  ui.draw();
  drawToolbar();
}

const LIGHT_INTENSITY = { directional: 3, point: 30, spot: 80, hemisphere: 0.6, ambient: 0.3 };

// One field of one element takes a new value.
function change(e, f, value, done) {
  const key = f.key;
  if (key.startsWith('$')) {
    setPath(tools, key.slice(1), value);
    updateGizmo();
    return;
  }
  setPath(e, key, value);
  if (f.regen) e.heights = null;
  if (e.type === 'light' && key === 'kind') e.intensity = LIGHT_INTENSITY[value];
  if (e.type === 'world') builder.applyWorld(scene, renderer, level);
  else {
    const obj = objects.get(e.id);
    obj.userData.sig = null;
    if (['position', 'rotation', 'scale', 'visible'].includes(key)) applyTransform(obj, e);
    else if (key !== 'name' && key !== 'locked') builder.refresh(obj, e, key);
    if (e.type === 'light') builder.applyWorld(scene, renderer, level);
  }
  if (key === 'name' || key === 'visible' || key === 'locked') {
    ui.drawList();
    if (key === 'name' && done) ui.drawDetails();
    updateGizmo();
  }
  if (done) commit();
}

function select(id) {
  selectedId = id && el(id) ? id : null;
  updateGizmo();
  ui.draw();
  if (selectedId) ui.reveal(selectedId);
}

const sculpting = () => sculptTab && tools.sculpt.on && selected()?.type === 'terrain';

function updateGizmo() {
  const e = selected(), obj = objects.get(selectedId);
  const movable = e && obj && !e.locked && e.visible !== false && !play.active;
  const scalable = e?.type === 'mesh';
  if (movable && tools.mode !== 'select' && !sculpting() && (tools.mode !== 'scale' || scalable)) {
    gizmo.attach(obj);
    gizmo.setMode(tools.mode);
    // Scaling is always along the object's own axes.
    gizmo.setSpace(tools.mode === 'scale' ? 'local' : tools.space);
  } else gizmo.detach();
  gizmo.setTranslationSnap(tools.snap ? tools.snapMove : null);
  gizmo.setRotationSnap(tools.snap ? tools.snapRot / DEG : null);
  gizmo.setScaleSnap(tools.snap ? tools.snapScale : null);
  grid.visible = tools.grid && !play.active;
}

gizmo.addEventListener('dragging-changed', (ev) => {
  orbit.enabled = !ev.value;
  if (!ev.value) commit();
});
gizmo.addEventListener('objectChange', () => {
  const e = selected(), obj = objects.get(selectedId);
  if (!e || !obj) return;
  e.position = obj.position.toArray().map(round);
  e.rotation = [obj.rotation.x, obj.rotation.y, obj.rotation.z].map((v) => round(v * DEG));
  if (e.type === 'mesh') e.scale = obj.scale.toArray().map((v) => round(Math.abs(v) < 1e-3 ? 1e-3 : v));
  obj.userData.sig = null;
  ui.refresh(e, ['position', 'rotation', 'scale']);
  if (e.type === 'light') builder.applyWorld(scene, renderer, level);
});

// --- Adding, removing, copying -------------------------------------------------
const raycaster = new THREE.Raycaster();
raycaster.params.Line.threshold = 0.06;
const pointer = new THREE.Vector2(), box = new THREE.Box3();

const pickable = (o) => {
  for (let p = o; p; p = p.parent) if (p.userData.noPick || !p.visible) return false;
  return true;
};
const ownerOf = (o) => {
  for (let p = o; p; p = p.parent) if (p.userData.elId) return p;
  return null;
};
// The first thing under a point of the view (in -1..1), helpers aside if `solid`.
function hitAt(x, y, solid = false, only = null) {
  raycaster.setFromCamera(pointer.set(x, y), camera);
  for (const hit of raycaster.intersectObjects(only ? [only] : root.children, true)) {
    if (!pickable(hit.object) || (solid && hit.object.userData.helper)) continue;
    const owner = ownerOf(hit.object);
    if (owner) return { ...hit, owner, el: el(owner.userData.elId) };
  }
  return null;
}

// Where a new element lands: what the middle of the view looks at.
function landing() {
  const hit = hitAt(0, 0, true);
  if (hit && hit.distance < 200) return hit.point.clone();
  const p = orbit.target.clone();
  p.y = Math.max(0, p.y - 1);
  return p;
}

function insert(e, selectIt = true) {
  level.elements.push(e);
  const obj = builder.create(e);
  root.add(obj);
  objects.set(e.id, obj);
  if (selectIt) {
    commit();
    select(e.id);
  }
  return obj;
}

function add(type, over = {}) {
  const e = newElement(type, over), at = landing();
  if (type === 'camera') {
    e.position = camera.position.toArray().map(round);
    const r = new THREE.Euler().setFromQuaternion(camera.quaternion, 'XYZ');
    e.rotation = [r.x, r.y, r.z].map((v) => round(v * DEG));
  } else if (type === 'terrain') e.position = [round(at.x), 0, round(at.z)];
  else if (type === 'light') e.position = [round(at.x), round(at.y + (e.kind === 'directional' ? 10 : 3)), round(at.z)];
  else e.position = at.toArray().map(round);
  const obj = insert(e, false);
  if (type === 'mesh') {
    // Rest it on the surface rather than half inside it.
    obj.updateWorldMatrix(true, true);
    box.setFromObject(obj);
    e.position[1] = round(e.position[1] + (at.y - box.min.y));
    applyTransform(obj, e);
  }
  commit();
  select(e.id);
  say(`Added ${e.name}`);
}

function remove(e) {
  if (!e || e.type === 'world') return;
  level.elements = level.elements.filter((x) => x !== e);
  builder.dispose(objects.get(e.id));
  objects.delete(e.id);
  if (selectedId === e.id) selectedId = null;
  commit();
  select(selectedId);
}

function duplicate(e, offset = true) {
  if (!e || e.type === 'world') return;
  const copy = JSON.parse(JSON.stringify(e));
  copy.id = newId();
  if (!/ copy$/.test(copy.name)) copy.name += ' copy';
  if (offset) copy.position[0] = round(copy.position[0] + 1);
  insert(copy);
}

function focus(e = selected()) {
  const obj = e && objects.get(e.id);
  if (!obj) return;
  box.setFromObject(obj);
  if (box.isEmpty()) box.setFromCenterAndSize(obj.position, new THREE.Vector3(1, 1, 1));
  const centre = box.getCenter(new THREE.Vector3()), r = Math.max(1, box.getSize(new THREE.Vector3()).length() / 2);
  const dir = camera.position.clone().sub(orbit.target).normalize();
  orbit.target.copy(centre);
  camera.position.copy(centre).addScaledVector(dir, r * 2.4 + 1);
}

// Sits an element on whatever is below it.
function drop(e) {
  const obj = e && objects.get(e.id);
  if (!obj) return;
  box.setFromObject(obj);
  const base = e.type === 'mesh' || e.type === 'terrain' ? box.min.y : obj.position.y;
  const centre = box.getCenter(new THREE.Vector3());
  raycaster.set(new THREE.Vector3(centre.x, 5000, centre.z), new THREE.Vector3(0, -1, 0));
  const hits = raycaster.intersectObjects(root.children.filter((c) => c !== obj), true).filter((hit) => !hit.object.userData.helper && pickable(hit.object));
  const hit = hits.find((x) => x.point.y <= base + 0.05) || hits[0];
  const y = hit ? hit.point.y : 0;
  change(e, { key: 'position' }, [e.position[0], round(e.position[1] + y - base), e.position[2]], true);
  ui.refresh(e, ['position']);
}

function action(name, e, arg) {
  const obj = e && objects.get(e.id);
  if (name === 'drop') drop(e);
  else if (name === 'focus') focus(e);
  else if (name === 'resetRotation') { change(e, { key: 'rotation' }, [0, 0, 0], true); ui.refresh(e, ['rotation']); }
  else if (name === 'duplicate') duplicate(e);
  else if (name === 'delete') remove(e);
  else if (name === 'lookThrough') {
    obj.updateWorldMatrix(true, true);
    camera.position.setFromMatrixPosition(obj.matrixWorld);
    camera.quaternion.setFromRotationMatrix(obj.matrixWorld);
    camera.fov = e.fov;
    camera.updateProjectionMatrix();
    orbit.target.copy(camera.position).add(new THREE.Vector3(0, 0, -10).applyQuaternion(camera.quaternion));
    say('Looking through the camera. "Reset view" in the toolbar restores the editor\'s lens.');
  } else if (name === 'fromView') {
    const r = new THREE.Euler().setFromQuaternion(camera.quaternion, 'XYZ');
    e.position = camera.position.toArray().map(round);
    change(e, { key: 'rotation' }, [r.x, r.y, r.z].map((v) => round(v * DEG)), true);
    ui.refresh(e, ['position', 'rotation']);
  } else if (name === 'flatten') {
    const n = e.resolution;
    e.heights = encodeHeights(new Float32Array(n * n));
    builder.refresh(obj, e);
    obj.userData.sig = null;
    commit();
  } else if (name === 'heightmap') {
    heightsFromImage(arg, e.resolution).then((heights) => {
      e.heights = encodeHeights(heights);
      builder.refresh(obj, e);
      obj.userData.sig = null;
      commit();
      say('Heightmap imported');
    }, () => say('That picture could not be read'));
  }
}

// --- The add menu --------------------------------------------------------------
const ADD = {
  mesh: [['Box', { shape: 'box' }], ['Sphere', { shape: 'sphere' }], ['Cylinder', { shape: 'cylinder', height: 2 }], ['Cone', { shape: 'cone', height: 2 }], ['Capsule', { shape: 'capsule', height: 2 }], ['Torus', { shape: 'torus', radius: 1 }], ['Plane', { shape: 'plane', width: 10, depth: 10 }], ['Ramp', { shape: 'wedge', width: 2, height: 1.5, depth: 4 }], ['Stairs', { shape: 'stairs', width: 2, height: 2, depth: 4, steps: 10 }]],
  light: [['Sun', { kind: 'directional' }], ['Point light', { kind: 'point' }], ['Spot light', { kind: 'spot' }], ['Sky light', { kind: 'hemisphere' }], ['Ambient light', { kind: 'ambient' }]],
  camera: [['Camera (from this view)', {}]],
  player: [['Player start', {}]],
  terrain: [['Hills', {}], ['Mountains', { name: 'Mountains', width: 300, depth: 300, heightScale: 60, ridged: 0.8, frequency: 4, octaves: 7, resolution: 257 }], ['Flat ground', { name: 'Flat ground', heightScale: 10, heights: null, frequency: 1, octaves: 1, falloff: 1, ridged: 0 }]],
};
let menu = null;
function closeMenu() {
  menu?.remove();
  menu = null;
}
function openMenu(anchor, sections) {
  closeMenu();
  menu = h('div', { class: 'menu' });
  for (const [title, items] of sections) {
    if (title) menu.append(h('div', { class: 'menu-title' }, title));
    for (const [label, run] of items) menu.append(h('button', { onclick: () => { closeMenu(); run(); } }, label));
  }
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.top = `${Math.min(r.bottom + 4, innerHeight - menu.offsetHeight - 8)}px`;
  menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8))}px`;
}
window.addEventListener('pointerdown', (e) => menu && !menu.contains(e.target) && closeMenu(), true);

function addMenu(anchor, only) {
  const sections = [];
  for (const cat of CATEGORIES) {
    if (!ADD[cat.type] || (only && only !== cat.type)) continue;
    sections.push([cat.label, ADD[cat.type].map(([label, over]) => [label, () => add(cat.type, over)])]);
    if (cat.type === 'mesh' && assets.models.length) {
      sections.push(['Models', assets.models.map((m) => {
        const name = m.split('/').pop().replace(/\.(glb|gltf)$/i, '').replace(/_/g, ' ');
        return [name, () => add('mesh', { shape: 'model', model: m, name })];
      })]);
    }
  }
  openMenu(anchor, sections);
}

// --- Files -----------------------------------------------------------------------
const api = (path, init) => fetch(`${import.meta.env.BASE_URL}api/editor/${path}`, { ...init, headers: { 'x-editor': '1', ...(init?.headers || {}) } });
async function loadAssets() {
  try {
    const r = await api('assets');
    if (r.ok && r.headers.get('content-type')?.includes('json')) assets = { ...(await r.json()), api: true };
  } catch { /* no dev server: models by URL, levels by file */ }
}
function download(name, text) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const fileName = () => (level.name || 'untitled').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'untitled';
async function save() {
  commit();
  const json = JSON.stringify(level, null, 1);
  if (assets.api) {
    try {
      const r = await api(`level?name=${fileName()}`, { method: 'PUT', body: json, headers: { 'content-type': 'application/json' } });
      if (r.ok) {
        say(`Saved to src/data/levels/${fileName()}.json`);
        loadAssets();
        return;
      }
    } catch { /* fall through to a download */ }
  }
  download(`${fileName()}.json`, json);
  say('Level downloaded (no dev server to save into the project)');
}
function importFile() {
  const input = h('input', { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', async () => {
    try {
      loadLevel(JSON.parse(await input.files[0].text()));
      say(`Opened ${level.name}`);
    } catch { say('That file is not a level'); }
  });
  input.click();
}
function openMenuFor(anchor) {
  const saved = assets.levels.map((name) => [name, async () => {
    try {
      loadLevel(await (await api(`level?name=${name}`)).json());
      say(`Opened ${name}`);
    } catch { say(`Could not open ${name}`); }
  }]);
  openMenu(anchor, [
    ['', [['New level', () => { loadLevel(defaultLevel()); say('New level'); }], ['New empty level', () => { loadLevel({ name: 'untitled', elements: [newElement('light', { kind: 'directional', name: 'Sun', position: [0, 12, 0] })] }); }], ['Import a file…', importFile], ['Export as a file', () => download(`${fileName()}.json`, JSON.stringify(level, null, 1))]]],
    ...(saved.length ? [['Saved in the project', saved]] : []),
  ]);
}

// --- Play ------------------------------------------------------------------------
let locked = false;
const setHelpers = (on) => root.traverse((o) => o.userData.helper && (o.visible = on));
function startPlay() {
  if (play.active) return;
  const players = level.elements.filter((e) => e.type === 'player' && e.visible !== false);
  let spawn = players.find((p) => p.id === selectedId) || players[0];
  if (!spawn) spawn = { ...newElement('player'), position: [orbit.target.x, orbit.target.y + 1, orbit.target.z] };
  const colliders = [], cameras = [];
  for (const e of level.elements) {
    if (e.visible === false) continue;
    const object = objects.get(e.id);
    if ((e.type === 'mesh' || e.type === 'terrain') && e.collision !== 'none') colliders.push({ object, mode: e.collision, name: e.name });
    if (e.type === 'camera') cameras.push({ camera: object.userData.camera, follow: e.follow });
  }
  closeMenu();
  document.activeElement?.blur?.();
  locked = false;
  play.start({ colliders, spawn, world: level.world, cameras });
  setHelpers(false);
  selBox.visible = brush.visible = false;
  orbit.enabled = false;
  document.body.classList.add('playing');
  updateGizmo();
  drawToolbar();
  say(play.notes.length ? play.notes.join(' · ') : players.length ? '' : 'No player start in the level: starting where the view was looking', 6000);
}
function stopPlay() {
  if (!play.active) return;
  play.stop();
  setHelpers(true);
  orbit.enabled = true;
  document.body.classList.remove('playing');
  updateGizmo();
  drawToolbar();
}
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === canvas) locked = true;
  else if (play.active && locked) stopPlay(); // Esc
});

// --- Toolbar -----------------------------------------------------------------------
const toolbar = $('toolbar');
const MODES = [['select', 'Select', 'Q', '➤'], ['translate', 'Move', 'W', '✥'], ['rotate', 'Rotate', 'E', '⟳'], ['scale', 'Scale', 'R', '⤢']];
function drawToolbar() {
  const btn = (label, title, run, props = {}) => h('button', { title, onclick: run, ...props }, label);
  const snapBox = (key, unit, step) => {
    const i = h('input', { type: 'number', class: 'tiny', step, min: step, title: `Snap step (${unit})` });
    i.value = tools[key];
    i.addEventListener('change', () => { tools[key] = Math.max(step, parseFloat(i.value) || step); updateGizmo(); });
    return h('label', { class: 'snapbox' }, i, unit);
  };
  const name = h('input', { class: 'level-name', value: level.name, title: 'Level name', spellcheck: 'false' });
  name.addEventListener('change', () => { level.name = name.value.trim() || 'untitled'; commit(); });
  toolbar.replaceChildren(
    h('div', { class: 'brand' }, 'Level editor'),
    name,
    h('div', { class: 'seg' }, btn('File ▾', 'New, open, import, export', (e) => openMenuFor(e.currentTarget)), btn('Save', 'Save the level into the project (Ctrl+S)', save)),
    h('div', { class: 'seg' }, btn('↶', 'Undo (Ctrl+Z)', undo, { disabled: history.index <= 0 }), btn('↷', 'Redo (Ctrl+Shift+Z)', redo, { disabled: history.index >= history.stack.length - 1 })),
    h('div', { class: 'seg' }, MODES.map(([id, label, key, icon]) => btn([h('span', { class: 'glyph' }, icon), label, h('kbd', {}, key)], `${label} (${key})`, () => setMode(id), { class: tools.mode === id ? 'on' : '' }))),
    h('div', { class: 'seg' }, btn(tools.space === 'world' ? '🌐 World' : '⌖ Local', 'Move and rotate along the world\'s axes or the object\'s own (X)', toggleSpace),
      btn('⌗ Snap', 'Snap to steps while dragging (hold nothing: toggled here)', () => { tools.snap = !tools.snap; updateGizmo(); drawToolbar(); }, { class: tools.snap ? 'on' : '' }),
      tools.snap && snapBox('snapMove', 'm', 0.05), tools.snap && snapBox('snapRot', '°', 1)),
    h('div', { class: 'seg' }, btn('＋ Add ▾', 'Add an element to the level', (e) => addMenu(e.currentTarget))),
    h('div', { class: 'spacer' }),
    play.active ? btn('■ Stop', 'Back to editing (Esc)', stopPlay, { class: 'play stop' }) : btn('▶ Play', 'Play the level with the mannequin (P)', startPlay, { class: 'play' }),
    h('div', { class: 'spacer' }),
    h('div', { class: 'seg' }, btn('Frame', 'Frame the selection (F)', () => focus()), btn('Grid', 'Show the grid (G)', toggleGrid, { class: tools.grid ? 'on' : '' }), btn('Reset view', 'Back to the editor\'s default lens and viewpoint', resetView), btn('?', 'Keys and mouse', (e) => help(e.currentTarget))),
  );
}
function setMode(mode) {
  tools.mode = mode;
  updateGizmo();
  drawToolbar();
  if (mode === 'scale' && selected() && selected().type !== 'mesh') say('Only meshes can be scaled; a heightmap has its size in the Shape tab.');
}
function toggleSpace() {
  tools.space = tools.space === 'world' ? 'local' : 'world';
  updateGizmo();
  drawToolbar();
}
function toggleGrid() {
  tools.grid = !tools.grid;
  updateGizmo();
  drawToolbar();
}
function resetView() {
  camera.fov = 50;
  camera.updateProjectionMatrix();
  camera.position.set(14, 10, 20);
  orbit.target.set(0, 1, 0);
}
function help(anchor) {
  closeMenu();
  menu = h('div', { class: 'menu help' },
    ...[['Left drag', 'orbit'], ['Middle drag / Shift+left drag', 'pan'], ['Wheel', 'zoom'], ['Right drag + W A S D Q E', 'fly (Shift: faster)'], ['Click', 'select'], ['Q W E R', 'select, move, rotate, scale'], ['X', 'world / local axes'], ['F', 'frame the selection'], ['End', 'drop onto the ground'], ['Ctrl+D', 'duplicate'], ['Ctrl+C / Ctrl+V', 'copy, paste'], ['Del', 'delete'], ['H', 'hide / show'], ['G', 'grid'], ['Ctrl+Z / Ctrl+Shift+Z', 'undo, redo'], ['Ctrl+S', 'save'], ['P', 'play'], ['Playing', 'W A S D, Shift run, Space jump, T first person, C cameras, Esc stop']]
      .map(([k, v]) => h('div', { class: 'help-row' }, h('kbd', {}, k), h('span', {}, v))));
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.top = `${r.bottom + 4}px`;
  menu.style.left = `${Math.max(8, r.right - menu.offsetWidth)}px`;
}

// --- The sidebar -----------------------------------------------------------------------
const ui = createUI({
  level: () => level, el, selected: () => selectedId, select, change, action, addMenu,
  assets: () => assets,
  get: (e, key) => (key.startsWith('$') ? getPath(tools, key.slice(1)) : getPath(e, key)),
  tabChanged: (e, tab) => {
    sculptTab = e.type === 'terrain' && tab === 'sculpt';
    updateGizmo();
  },
}, { outliner: $('outliner'), inspector: $('inspector') });

// --- Mouse in the view --------------------------------------------------------------------
const keys = {};
let down = null, fly = null;
const ndc = (e) => {
  const r = canvas.getBoundingClientRect();
  return [((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1];
};
const terrainHit = (e) => {
  const obj = objects.get(selectedId);
  return obj ? hitAt(...ndc(e), true, obj) : null;
};

canvas.addEventListener('pointerdown', (e) => {
  if (play.active) return;
  document.activeElement?.blur?.();
  down = { x: e.clientX, y: e.clientY, button: e.button, onGizmo: !!gizmo.axis };
  if (e.button === 2) {
    // Fly: look with the mouse, move with the keys.
    fly = { distance: camera.position.distanceTo(orbit.target) };
    camera.rotation.reorder('YXZ');
    orbit.enabled = false;
    canvas.setPointerCapture(e.pointerId);
  } else if (e.button === 0 && sculpting()) {
    const hit = terrainHit(e);
    if (hit) {
      stroke = { point: hit.point.clone(), invert: e.shiftKey };
      orbit.enabled = false;
      canvas.setPointerCapture(e.pointerId);
    }
  }
}, true);
canvas.addEventListener('pointermove', (e) => {
  if (play.active) return;
  if (fly) {
    camera.rotation.y -= e.movementX * 0.0035;
    camera.rotation.x = Math.max(-1.55, Math.min(1.55, camera.rotation.x - e.movementY * 0.0035));
    camera.rotation.z = 0;
    return;
  }
  if (sculpting()) {
    hover = terrainHit(e)?.point.clone() || null;
    if (stroke && hover) {
      stroke.point.copy(hover);
      stroke.invert = e.shiftKey;
    }
  } else hover = null;
});
canvas.addEventListener('pointerup', (e) => {
  if (play.active || !down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  if (fly) {
    orbit.target.copy(camera.position).add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(fly.distance));
    fly = null;
    orbit.enabled = true;
  } else if (stroke) {
    const e2 = selected(), obj = objects.get(selectedId);
    e2.heights = encodeHeights(obj.userData.heights);
    obj.userData.sig = null;
    stroke = null;
    orbit.enabled = true;
    commit();
  } else if (down.button === 0 && moved < 4 && !down.onGizmo && !gizmo.dragging) {
    const hit = hitAt(...ndc(e));
    select(hit && !hit.el.locked ? hit.el.id : null);
  }
  down = null;
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

function sculptTick(dt) {
  const e = selected(), obj = objects.get(selectedId);
  brush.visible = !!hover && sculpting();
  if (brush.visible) {
    brush.position.copy(hover).y += 0.05;
    brush.scale.setScalar(tools.sculpt.radius);
  }
  if (!stroke || !obj?.userData.terrain) return;
  const local = obj.worldToLocal(stroke.point.clone());
  let tool = tools.sculpt.tool;
  if (stroke.invert && tool === 'raise') tool = 'lower';
  else if (stroke.invert && tool === 'lower') tool = 'raise';
  const amount = tools.sculpt.strength * dt * (tool === 'raise' || tool === 'lower' ? 12 : 10);
  sculpt(e, obj.userData.heights, local.x, local.z, tool, tools.sculpt.radius, amount);
  setHeights(obj.userData.terrain.geometry, e, obj.userData.heights);
}

// --- Keys ----------------------------------------------------------------------------------
const typing = (e) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
window.addEventListener('keyup', (e) => (keys[e.code] = false));
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
window.addEventListener('keydown', (e) => {
  if (typing(e)) return;
  keys[e.code] = true;
  if (play.active) {
    if (e.code === 'Escape') stopPlay();
    return;
  }
  const ctrl = e.ctrlKey || e.metaKey, s = selected();
  const done = () => e.preventDefault();
  if (ctrl) {
    if (e.code === 'KeyZ') { e.shiftKey ? redo() : undo(); done(); }
    else if (e.code === 'KeyY') { redo(); done(); }
    else if (e.code === 'KeyS') { save(); done(); }
    else if (e.code === 'KeyD') { duplicate(s); done(); }
    else if (e.code === 'KeyC' && s && s.type !== 'world') clipboard = JSON.stringify(s);
    else if (e.code === 'KeyV' && clipboard) { duplicate(JSON.parse(clipboard)); done(); }
    else if (e.code === 'Enter') startPlay();
    return;
  }
  if (fly) return; // W A S D Q E fly while the right button is held
  switch (e.code) {
    case 'KeyQ': setMode('select'); break;
    case 'KeyW': setMode('translate'); break;
    case 'KeyE': setMode('rotate'); break;
    case 'KeyR': setMode('scale'); break;
    case 'KeyX': toggleSpace(); break;
    case 'KeyF': focus(); break;
    case 'KeyG': toggleGrid(); break;
    case 'KeyH': if (s && s.type !== 'world') change(s, { key: 'visible' }, s.visible === false, true); break;
    case 'KeyP': startPlay(); break;
    case 'End': if (s && s.type !== 'world') drop(s); break;
    case 'Delete':
    case 'Backspace': remove(s); done(); break;
    case 'Escape': closeMenu(); select(null); break;
    default:
  }
});

const move = new THREE.Vector3();
function flyTick(dt) {
  const speed = (keys.ShiftLeft || keys.ShiftRight ? 40 : 12) * dt;
  move.set((keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0), (keys.KeyE ? 1 : 0) - (keys.KeyQ ? 1 : 0), (keys.KeyS ? 1 : 0) - (keys.KeyW ? 1 : 0));
  if (move.lengthSq()) camera.position.add(move.normalize().multiplyScalar(speed).applyQuaternion(camera.quaternion));
}

// --- Frame loop ---------------------------------------------------------------------------------
function resize() {
  const w = viewport.clientWidth, hgt = viewport.clientHeight;
  if (!w || !hgt) return;
  renderer.setSize(w, hgt, false);
  camera.aspect = w / hgt;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewport);
resize();

const clock = new THREE.Clock();
let statsAt = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  if (play.active) play.update(dt);
  else {
    if (fly) flyTick(dt);
    else orbit.update();
    sculptTick(dt);
    const obj = objects.get(selectedId);
    selBox.visible = !!obj && obj.visible;
    if (selBox.visible) {
      // Around what can be clicked: not a light's range rings or a camera's frustum.
      selBox.box.makeEmpty();
      obj.traverse((o) => o.isMesh && !o.userData.noPick && selBox.box.expandByObject(o));
      if (selBox.box.isEmpty()) selBox.visible = false;
    }
  }
  builder.followCamera(camera);
  renderer.render(scene, camera);
  if (clock.elapsedTime - statsAt > 0.5) {
    statsAt = clock.elapsedTime;
    $('stats').textContent = `${level.elements.length} elements · ${renderer.info.render.triangles.toLocaleString()} triangles${play.active ? ` · ${play.triangles.toLocaleString()} solid` : ''}`;
  }
});

// --- Start -------------------------------------------------------------------------------------
let first = null;
try { first = JSON.parse(localStorage.getItem(AUTOSAVE)); } catch { /* start afresh */ }
loadLevel(first?.elements ? first : defaultLevel());
loadAssets().then(() => ui.drawDetails());
if (first?.elements) say('Picked up where you left off (File ▾ → New level to start over)');

// For the console and for tests.
window.editor = { level: () => level, objects, select, add, remove, startPlay, stopPlay, play, camera, orbit, tools, undo, redo, save, loadLevel };
