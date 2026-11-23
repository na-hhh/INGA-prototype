import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { createEngine } from '../engine/engine.js';
import { PLACE, ICON, defaultLevel, newElement, newId, getPath, setPath } from '../engine/schema.js';
import { applyTransform } from '../engine/build.js';
import { sculpt, setHeights, encodeHeights, heightsFromImage } from '../engine/terrain.js';
import { createUI, h } from './ui.js';

// The editor of the INGA engine, laid out like Unreal's: menu bar and main
// toolbar, Place Actors on the left, the viewport with its tool strip, the
// Outliner and Details on the right, the Content Browser and Output Log at
// the bottom. Play runs the game in the viewport (pause, eject, stop).

const $ = (id) => document.getElementById(id);
const canvas = $('scene');
const DEG = 180 / Math.PI, round = (v) => Math.round(v * 1e4) / 1e4;
const AUTOSAVE = 'inga.leveleditor.autosave', PREFS = 'inga.leveleditor.prefs';

const engine = createEngine({ canvas, editor: true, box: $('stage') });
const { renderer, scene, camera, root, objects, builder, game } = engine;
camera.position.set(14, 10, 20);
camera.layers.enable(1); // helpers: light icons, camera frustums, volumes

// --- What only the editor draws ----------------------------------------------
const overlay = new THREE.Scene();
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
overlay.add(grid);

const orbit = new OrbitControls(camera, canvas);
orbit.target.set(0, 1, 0);
orbit.enableDamping = true;
orbit.dampingFactor = 0.12;
orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: null };

const gizmo = new TransformControls(camera, canvas);
overlay.add(gizmo.getHelper());
const pivot = new THREE.Object3D(); // what the gizmo holds when several actors are selected
overlay.add(pivot);

const boxes = [];
const selBox = (i) => {
  while (boxes.length <= i) {
    const b = new THREE.Box3Helper(new THREE.Box3(), '#ffb347');
    Object.assign(b.material, { depthTest: false, transparent: true, fog: false });
    b.renderOrder = 20;
    overlay.add(b);
    boxes.push(b);
  }
  return boxes[i];
};

const brush = new THREE.LineLoop(
  new THREE.BufferGeometry().setFromPoints(Array.from({ length: 64 }, (_, i) => new THREE.Vector3(Math.cos((i / 64) * Math.PI * 2), 0, Math.sin((i / 64) * Math.PI * 2)))),
  new THREE.LineBasicMaterial({ color: '#ffb347', depthTest: false, fog: false }),
);
brush.renderOrder = 21;
brush.visible = false;
overlay.add(brush);

const wireMaterial = new THREE.MeshBasicMaterial({ color: '#9fb4c8', wireframe: true });
const clayMaterial = new THREE.MeshStandardMaterial({ color: '#b5b5b5', roughness: 0.9 });
const darkBackground = new THREE.Color('#15181b');

// --- State -------------------------------------------------------------------
let selection = []; // ids, the last one is the primary
let clipboard = null;
let assets = { models: [], surfaces: [], levels: [], api: false };
const tools = {
  mode: 'translate', space: 'world', snap: false, snapMove: 0.5, snapRot: 15, snapScale: 0.1,
  grid: true, gameView: false, view: 'lit', camSpeed: 2, resolution: 'fit', custom: [1920, 1080], scale: 100,
  drawer: true, drawerTab: 'content', place: true, browse: 'models',
  sculpt: { on: true, tool: 'raise', radius: 6, strength: 0.5 },
};
try { Object.assign(tools, JSON.parse(localStorage.getItem(PREFS)) || {}); } catch { /* defaults */ }
const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify(tools)); } catch { /* */ } };
const history = { stack: [], index: -1 };
let sculptTab = false, stroke = null, hover = null;

const level = () => engine.level;
const el = (id) => (id === 'world' ? level().world : level().elements.find((e) => e.id === id));
const primaryId = () => selection[selection.length - 1] || null;
const selected = () => el(primaryId());
const selectedActors = () => selection.map(el).filter((e) => e && e.type !== 'world');

// --- Output log and status line ------------------------------------------------
const logLines = [];
let drawLog = () => {};
engine.on('log', (kind, text) => {
  logLines.push({ kind, text, time: new Date().toLocaleTimeString() });
  if (logLines.length > 400) logLines.shift();
  drawLog();
});
let statusTimer = 0;
function say(text, ms = 4000) {
  $('status').textContent = text;
  clearTimeout(statusTimer);
  if (text) engine.log('info', text);
  if (ms) statusTimer = setTimeout(() => ($('status').textContent = ''), ms);
}
let messageTimer = 0;
game.onMessage = (text) => {
  $('message').textContent = text;
  $('message').classList.add('on');
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => $('message').classList.remove('on'), 3500);
};

// --- History -------------------------------------------------------------------
function commit() {
  for (const e of level().elements) {
    const obj = objects.get(e.id);
    if (obj) obj.userData.sig = JSON.stringify(e);
  }
  const json = JSON.stringify(level());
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
  engine.setLevel(JSON.parse(json));
  selection = selection.filter(el);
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
function loadLevel(data) {
  engine.setLevel(data);
  selection = [];
  history.stack = [];
  history.index = -1;
  commit();
  updateGizmo();
  ui.draw();
  drawToolbar();
}

const LIGHT_INTENSITY = { directional: 3, point: 30, spot: 80, hemisphere: 0.6, ambient: 0.3 };

// One field of one actor takes a new value.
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
  if (e.type === 'world') engine.applyWorld();
  else {
    const obj = objects.get(e.id);
    obj.userData.sig = null;
    if (['position', 'rotation', 'scale', 'visible'].includes(key)) applyTransform(obj, e);
    else if (key !== 'name' && key !== 'locked') builder.refresh(obj, e, key);
    if (e.type === 'light') engine.applyWorld();
  }
  if (key === 'name' || key === 'visible' || key === 'locked') {
    ui.drawList();
    if (key === 'name' && done) ui.drawDetails();
    updateGizmo();
  }
  if (done) commit();
}

// Click selects; Ctrl or Shift adds to or takes from the selection.
function select(id, ev) {
  const valid = id && el(id) ? id : null;
  if (ev && (ev.ctrlKey || ev.metaKey || ev.shiftKey) && valid && valid !== 'world') {
    selection = selection.filter((s) => s !== 'world');
    selection = selection.includes(valid) ? selection.filter((s) => s !== valid) : [...selection, valid];
  } else selection = valid ? [valid] : [];
  updateGizmo();
  ui.draw();
  if (primaryId()) ui.reveal(primaryId());
}

const sculpting = () => sculptTab && tools.sculpt.on && selected()?.type === 'terrain' && selection.length === 1;
const editing = () => !game.active || !game.possessed;

function updateGizmo() {
  const acts = selectedActors().filter((e) => !e.locked && e.visible !== false && objects.get(e.id));
  const scalable = acts.every((e) => e.type === 'mesh');
  if (acts.length && tools.mode !== 'select' && !sculpting() && editing() && (tools.mode !== 'scale' || scalable)) {
    if (acts.length === 1) gizmo.attach(objects.get(acts[0].id));
    else {
      pivot.position.set(0, 0, 0);
      for (const e of acts) pivot.position.add(objects.get(e.id).position);
      pivot.position.divideScalar(acts.length);
      pivot.rotation.set(0, 0, 0);
      pivot.scale.set(1, 1, 1);
      gizmo.attach(pivot);
    }
    gizmo.setMode(tools.mode);
    // Scaling is always along the object's own axes.
    gizmo.setSpace(tools.mode === 'scale' ? 'local' : tools.space);
  } else gizmo.detach();
  gizmo.setTranslationSnap(tools.snap ? tools.snapMove : null);
  gizmo.setRotationSnap(tools.snap ? tools.snapRot / DEG : null);
  gizmo.setScaleSnap(tools.snap ? tools.snapScale : null);
}

// What the scene object says goes back into the actor's data.
function readBack(e, obj) {
  e.position = obj.position.toArray().map(round);
  e.rotation = [obj.rotation.x, obj.rotation.y, obj.rotation.z].map((v) => round(v * DEG));
  if (e.type === 'mesh') e.scale = obj.scale.toArray().map((v) => round(Math.abs(v) < 1e-3 ? 1e-3 : v));
  obj.userData.sig = null;
}

let group = null; // a drag of several actors: where the pivot and each actor started
const keys = {};
gizmo.addEventListener('dragging-changed', (ev) => {
  orbit.enabled = !ev.value;
  if (ev.value) {
    // Alt-drag leaves a copy behind.
    if (keys.AltLeft || keys.AltRight) for (const e of selectedActors()) insert(copyOf(e), false);
    if (gizmo.object === pivot) {
      pivot.updateMatrix();
      group = { inverse: pivot.matrix.clone().invert(), start: selectedActors().map((e) => [e, objects.get(e.id), objects.get(e.id).matrix.clone()]) };
    }
  } else {
    group = null;
    commit();
    ui.drawList();
    updateGizmo();
  }
});
const m4 = new THREE.Matrix4();
gizmo.addEventListener('objectChange', () => {
  if (group) {
    pivot.updateMatrix();
    for (const [e, obj, start] of group.start) {
      m4.multiplyMatrices(pivot.matrix, group.inverse).multiply(start).decompose(obj.position, obj.quaternion, obj.scale);
      readBack(e, obj);
      applyTransform(obj, e);
    }
  } else {
    const e = selectedActors().find((x) => objects.get(x.id) === gizmo.object);
    if (!e) return;
    readBack(e, gizmo.object);
  }
  const e = selected();
  if (e) ui.refresh(e, ['position', 'rotation', 'scale']);
  if (selectedActors().some((x) => x.type === 'light')) engine.applyWorld();
});

// --- Adding, removing, copying -------------------------------------------------
const raycaster = new THREE.Raycaster();
raycaster.layers.enable(1);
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
const ndc = (e) => {
  const r = canvas.getBoundingClientRect();
  return [((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1];
};

// Where a new actor lands: under the given point of the view, or its middle.
function landing(x = 0, y = 0) {
  const hit = hitAt(x, y, true);
  if (hit && hit.distance < 300) return hit.point.clone();
  raycaster.setFromCamera(pointer.set(x, y), camera);
  const ground = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
  if (ground && ground.distanceTo(camera.position) < 300) return ground;
  const p = orbit.target.clone();
  p.y = Math.max(0, p.y - 1);
  return p;
}

function insert(e, selectIt = true) {
  level().elements.push(e);
  const obj = builder.create(e);
  root.add(obj);
  objects.set(e.id, obj);
  if (selectIt) {
    commit();
    select(e.id);
  }
  return obj;
}

function add(type, over = {}, at = landing()) {
  const e = newElement(type, over);
  if (type === 'camera') {
    e.position = camera.position.toArray().map(round);
    const r = new THREE.Euler().setFromQuaternion(camera.quaternion, 'XYZ');
    e.rotation = [r.x, r.y, r.z].map((v) => round(v * DEG));
  } else if (type === 'terrain') e.position = [round(at.x), 0, round(at.z)];
  else if (type === 'light') e.position = [round(at.x), round(at.y + (e.kind === 'directional' ? 10 : 3)), round(at.z)];
  else if (type === 'trigger') e.position = [round(at.x), round(at.y + e.height / 2), round(at.z)];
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
  say(`Placed ${e.name}`);
  return e;
}

function remove(list) {
  list = list.filter((e) => e && e.type !== 'world');
  if (!list.length) return;
  for (const e of list) {
    builder.dispose(objects.get(e.id));
    objects.delete(e.id);
  }
  level().elements = level().elements.filter((x) => !list.includes(x));
  selection = [];
  commit();
  select(null);
}

function copyOf(e) {
  const copy = JSON.parse(JSON.stringify(e));
  copy.id = newId();
  return copy;
}
function duplicate(list, offset = true) {
  const ids = [];
  for (const e of list.filter((x) => x && x.type !== 'world')) {
    const copy = copyOf(e);
    if (!/ copy$/.test(copy.name)) copy.name += ' copy';
    if (offset) copy.position[0] = round(copy.position[0] + 1);
    insert(copy, false);
    ids.push(copy.id);
  }
  if (!ids.length) return;
  commit();
  selection = ids;
  updateGizmo();
  ui.draw();
}

function focus(list = selectedActors()) {
  box.makeEmpty();
  for (const e of list) {
    const obj = objects.get(e.id);
    if (!obj) continue;
    const b = new THREE.Box3();
    obj.traverse((o) => o.isMesh && !o.userData.noPick && b.expandByObject(o));
    if (b.isEmpty()) b.setFromCenterAndSize(obj.position, new THREE.Vector3(1, 1, 1));
    box.union(b);
  }
  if (box.isEmpty()) return;
  const centre = box.getCenter(new THREE.Vector3()), r = Math.max(1, box.getSize(new THREE.Vector3()).length() / 2);
  const dir = camera.position.clone().sub(orbit.target).normalize();
  orbit.target.copy(centre);
  camera.position.copy(centre).addScaledVector(dir, r * 2.4 + 1);
}

// Sits an actor on whatever is below it.
function drop(e) {
  const obj = e && objects.get(e.id);
  if (!obj) return;
  box.setFromObject(obj);
  const base = e.type === 'mesh' || e.type === 'terrain' || e.type === 'trigger' ? box.min.y : obj.position.y;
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
  else if (name === 'focus') focus([e]);
  else if (name === 'resetRotation') { change(e, { key: 'rotation' }, [0, 0, 0], true); ui.refresh(e, ['rotation']); }
  else if (name === 'duplicate') duplicate([e]);
  else if (name === 'delete') remove([e]);
  else if (name === 'lookThrough') {
    obj.updateWorldMatrix(true, true);
    camera.position.setFromMatrixPosition(obj.matrixWorld);
    camera.quaternion.setFromRotationMatrix(obj.matrixWorld);
    camera.fov = e.fov;
    camera.updateProjectionMatrix();
    orbit.target.copy(camera.position).add(new THREE.Vector3(0, 0, -10).applyQuaternion(camera.quaternion));
    say('Looking through the camera. Show ▾ → Reset view restores the editor\'s lens.');
  } else if (name === 'fromView') {
    const r = new THREE.Euler().setFromQuaternion(camera.quaternion, 'XYZ');
    e.position = camera.position.toArray().map(round);
    change(e, { key: 'rotation' }, [r.x, r.y, r.z].map((v) => round(v * DEG)), true);
    ui.refresh(e, ['position', 'rotation']);
  } else if (name === 'flatten') {
    e.heights = encodeHeights(new Float32Array(e.resolution * e.resolution));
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

// --- Menus -----------------------------------------------------------------------
let menu = null;
function closeMenu() {
  menu?.remove();
  menu = null;
}
// sections: [title, [[label, run, hint]]]; an entry without `run` is a line of text.
function openMenu(anchor, sections) {
  closeMenu();
  menu = h('div', { class: 'menu' });
  for (const [title, items] of sections) {
    if (title) menu.append(h('div', { class: 'menu-title' }, title));
    for (const [label, run, hint] of items) {
      menu.append(run ? h('button', { onclick: () => { closeMenu(); run(); } }, h('span', {}, label), hint ? h('kbd', {}, hint) : null) : h('div', { class: 'menu-text' }, h('span', {}, label), hint ? h('kbd', {}, hint) : null));
    }
  }
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.top = `${Math.min(r.bottom + 2, innerHeight - menu.offsetHeight - 8)}px`;
  menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8))}px`;
}
window.addEventListener('pointerdown', (e) => menu && !menu.contains(e.target) && closeMenu(), true);

const modelName = (m) => m.split('/').pop().replace(/\.(glb|gltf)$/i, '').replace(/_/g, ' ');
function placeGroups() {
  const groups = new Map();
  for (const [g, label, type, over] of PLACE) {
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ label, type, over });
  }
  if (assets.models.length) groups.set('Models', assets.models.map((m) => ({ label: modelName(m), type: 'mesh', over: { shape: 'model', model: m, name: modelName(m) } })));
  return groups;
}
function addMenu(anchor, only) {
  const sections = [];
  for (const [g, items] of placeGroups()) {
    const list = items.filter((i) => !only || i.type === only);
    if (list.length) sections.push([g, list.map((i) => [i.label, () => add(i.type, i.over)])]);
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
  drawPlace();
  drawDrawer();
}
function download(name, text) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const fileName = () => (level().name || 'untitled').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'untitled';
async function save() {
  commit();
  const json = JSON.stringify(level(), null, 1);
  if (assets.api) {
    try {
      const r = await api(`level?name=${fileName()}`, { method: 'PUT', body: json, headers: { 'content-type': 'application/json' } });
      if (r.ok) {
        say(`Saved to src/data/levels/${fileName()}.json`);
        await loadAssets();
        return true;
      }
    } catch { /* fall through to a download */ }
  }
  download(`${fileName()}.json`, json);
  say('Level downloaded (no dev server to save into the project)');
  return false;
}
function saveAs() {
  const name = prompt('Save the level as', level().name);
  if (!name) return;
  level().name = name.trim();
  drawToolbar();
  save();
}
async function openLevel(name) {
  try {
    loadLevel(await (await api(`level?name=${name}`)).json());
    say(`Opened ${name}`);
  } catch { say(`Could not open ${name}`); }
}
function importFile() {
  const input = h('input', { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', async () => {
    try {
      loadLevel(JSON.parse(await input.files[0].text()));
      say(`Opened ${level().name}`);
    } catch { say('That file is not a level'); }
  });
  input.click();
}
async function launch() {
  if (await save()) window.open(`${import.meta.env.BASE_URL}game.html?level=${fileName()}${engine.resolution ? `&res=${engine.resolution.join('x')}` : ''}`, '_blank');
}

// --- Play in the editor ------------------------------------------------------------
let locked = false;
function startPlay(here = false) {
  if (game.active) return;
  const players = level().elements.filter((e) => e.type === 'player' && e.visible !== false);
  let spawn = here ? null : players.find((p) => selection.includes(p.id)) || players[0];
  if (!spawn) {
    // Play from here: start where the view looks.
    const at = here ? landing() : orbit.target;
    spawn = { ...newElement('player'), position: [at.x, at.y + (here ? 0.05 : 1), at.z], rotation: [0, camera.rotation.reorder('YXZ').y * DEG, 0] };
    if (!here) engine.log('warn', 'No player start in the level: starting where the view was looking');
  }
  closeMenu();
  document.activeElement?.blur?.();
  locked = false;
  game.start({ spawn });
  if (!game.active) return;
  orbit.enabled = false;
  brush.visible = false;
  document.body.classList.add('playing');
  updateGizmo();
  drawToolbar();
  drawHud();
}
const stopPlay = () => game.stop();
game.onStop = () => {
  orbit.enabled = true;
  document.body.classList.remove('playing', 'ejected', 'paused');
  $('message').classList.remove('on');
  updateGizmo();
  drawToolbar();
};
function eject() {
  if (!game.active) return;
  if (game.possessed) {
    // The editor takes the camera where the game left it.
    game.possess(false);
    orbit.enabled = true;
    orbit.target.copy(camera.position).add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(6));
  } else {
    orbit.enabled = false;
    locked = false;
    game.possess(true);
  }
  document.body.classList.toggle('ejected', !game.possessed);
  updateGizmo();
  drawToolbar();
  drawHud();
}
function pause() {
  if (!game.active) return;
  game.paused = !game.paused;
  document.body.classList.toggle('paused', game.paused);
  drawToolbar();
  drawHud();
}
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === canvas) locked = true;
  else if (game.active && game.possessed && locked) stopPlay(); // Esc
});
function drawHud() {
  fill($('playhud'),
    h('b', {}, game.paused ? 'Paused' : game.possessed ? 'Playing' : 'Ejected'),
    game.possessed ? ' · W A S D move · Shift run · Space jump · T first person · C cameras · F7 pause · F8 eject · Esc stop' : ' · the game keeps running; fly and select as in the editor · F8 to possess again · Esc stop',
    game.possessed ? h('span', { class: 'lock' }, 'Click the view to take the mouse') : null,
  );
}

// --- Menu bar and main toolbar --------------------------------------------------------
const fill = (node, ...children) => node.replaceChildren(...children.flat().filter((c) => c != null && c !== false));
const btn = (label, title, run, props = {}) => h('button', { title, onclick: run, ...props }, label);
function drawMenubar() {
  const item = (label, sections) => h('button', { onclick: (e) => openMenu(e.currentTarget, sections()) }, label);
  const name = h('input', { class: 'level-name', value: level().name, title: 'Level name', spellcheck: 'false' });
  name.addEventListener('change', () => { level().name = name.value.trim() || 'untitled'; commit(); });
  fill($('menubar'),
    h('div', { class: 'brand' }, h('b', {}, 'INGA'), ' Engine'),
    item('File', () => [
      ['', [['New level', () => { loadLevel(defaultLevel()); say('New level'); }], ['New empty level', () => loadLevel({ name: 'untitled', elements: [newElement('light', { kind: 'directional', name: 'Sun', position: [0, 12, 0] })] })], ['Save', save, 'Ctrl+S'], ['Save as…', saveAs], ['Import a file…', importFile], ['Export as a file', () => download(`${fileName()}.json`, JSON.stringify(level(), null, 1))]]],
      ...(assets.levels.length ? [['Open level', assets.levels.map((n) => [n, () => openLevel(n)])]] : []),
    ]),
    item('Edit', () => [['', [['Undo', undo, 'Ctrl+Z'], ['Redo', redo, 'Ctrl+Y'], ['Duplicate', () => duplicate(selectedActors()), 'Ctrl+D'], ['Delete', () => remove(selectedActors()), 'Del'], ['Select all', selectAll, 'Ctrl+A'], ['Deselect', () => select(null), 'Esc'], ['Snap to floor', () => selectedActors().forEach(drop), 'End'], ['Frame selection', () => focus(), 'F']]]]),
    item('Window', () => [['', [[`${tools.place ? '✓ ' : ''}Place Actors`, () => togglePanel('place')], [`${tools.drawer ? '✓ ' : ''}Content Browser / Output Log`, () => togglePanel('drawer'), 'Ctrl+Space']]]]),
    item('Play', () => [['', [['Play from the player start', () => startPlay(), 'Alt+P'], ['Play from here', () => startPlay(true)], ['Launch the game in a new tab', launch], ['Pause', pause, 'F7'], ['Eject / possess', eject, 'F8'], ['Stop', stopPlay, 'Esc']]]]),
    item('Help', () => [
      ['Viewport', [['Orbit', null, 'Left drag'], ['Pan', null, 'Middle drag'], ['Fly', null, 'Right drag + W A S D Q E'], ['Flying speed', null, 'Wheel while flying'], ['Select, add to selection', null, 'Click, Ctrl+click'], ['Duplicate while dragging', null, 'Alt+drag a gizmo'], ['Place', null, 'Drag from a panel into the view']]],
      ['Keys', [['Select, move, rotate, scale', null, 'Q W E R'], ['Next tool', null, 'Space'], ['World / local axes', null, 'X'], ['Game view', null, 'G'], ['Frame', null, 'F'], ['Snap to floor', null, 'End'], ['Hide', null, 'H'], ['Play, eject, stop', null, 'Alt+P, F8, Esc']]],
    ]),
    h('div', { class: 'spacer' }),
    h('span', { class: 'level-label' }, 'Level'),
    name,
  );
}
function togglePanel(key) {
  tools[key] = !tools[key];
  document.body.classList.toggle(`no-${key}`, !tools[key]);
  savePrefs();
}
function selectAll() {
  selection = level().elements.filter((e) => !e.locked).map((e) => e.id);
  updateGizmo();
  ui.draw();
}

function drawToolbar() {
  drawMenubar();
  const playing = game.active;
  fill($('toolbar'),
    h('div', { class: 'seg' }, btn('💾 Save', 'Save the level into the project (Ctrl+S)', save)),
    h('div', { class: 'seg' }, btn('↶', 'Undo (Ctrl+Z)', undo, { disabled: history.index <= 0 }), btn('↷', 'Redo (Ctrl+Y)', redo, { disabled: history.index >= history.stack.length - 1 })),
    h('div', { class: 'seg' }, btn('＋ Add ▾', 'Quickly add an actor to the level', (e) => addMenu(e.currentTarget))),
    h('div', { class: 'spacer' }),
    h('div', { class: 'seg playbar' },
      playing ? btn(game.paused ? '▶ Resume' : '⏸ Pause', 'Pause the game (F7 or Pause)', pause) : btn('▶ Play', 'Play in the viewport from the player start (Alt+P)', () => startPlay(), { class: 'play' }),
      playing ? btn('■ Stop', 'Back to editing (Esc)', stopPlay, { class: 'stop' }) : btn('▾', 'Play options', (e) => openMenu(e.currentTarget, [['', [['Play from the player start', () => startPlay(), 'Alt+P'], ['Play from here', () => startPlay(true)], ['Launch the game in a new tab', launch]]]])),
      playing ? btn(game.possessed ? '⏏ Eject' : '🎮 Possess', 'Leave the character and fly around while the game runs (F8)', eject) : null),
    h('div', { class: 'spacer' }),
    h('div', { class: 'seg' }, btn('Launch ↗', 'Save, then run the level in the game page, without the editor', launch)),
  );
  drawStrips();
}

// --- The viewport's own strips -------------------------------------------------------------
const MODES = [['select', 'Select', 'Q', '➤'], ['translate', 'Move', 'W', '✥'], ['rotate', 'Rotate', 'E', '⟳'], ['scale', 'Scale', 'R', '⤢']];
const RESOLUTIONS = [['fit', 'Fit the window'], ['1280x720', '1280 × 720'], ['1920x1080', '1920 × 1080'], ['2560x1440', '2560 × 1440'], ['3840x2160', '3840 × 2160'], ['1080x1920', '1080 × 1920 (portrait)'], ['custom', 'Custom…']];
function applyResolution() {
  const r = tools.resolution;
  engine.resolution = r === 'fit' ? null : r === 'custom' ? [...tools.custom] : r.split('x').map(Number);
  engine.scale = tools.scale / 100;
  engine.resize();
  savePrefs();
}
function drawStrips() {
  const pick = (value, options, onchange, title) => {
    const s = h('select', { title }, options.map(([v, l]) => h('option', { value: v }, l)));
    s.value = String(value);
    s.addEventListener('change', () => onchange(s.value));
    return s;
  };
  const num = (value, title, min, max, onchange, cls = 'tiny') => {
    const i = h('input', { type: 'number', class: cls, title, min, max, step: 'any' });
    i.value = value;
    i.addEventListener('change', () => onchange(Math.max(min, Math.min(max, parseFloat(i.value) || min))));
    i.addEventListener('keydown', (e) => e.key === 'Enter' && i.blur());
    return i;
  };
  const redraw = () => { updateGizmo(); savePrefs(); drawStrips(); };
  fill($('vp-left'),
    pick(tools.view, [['lit', 'Lit'], ['light', 'Lighting only'], ['wire', 'Wireframe']], (v) => { tools.view = v; redraw(); }, 'View mode'),
    btn('Show ▾', 'What the editor draws over the level', (e) => openMenu(e.currentTarget, [['', [[`${tools.grid ? '✓ ' : ''}Grid`, () => { tools.grid = !tools.grid; redraw(); }], [`${tools.gameView ? '✓ ' : ''}Game view (hide helpers)`, () => { tools.gameView = !tools.gameView; redraw(); }, 'G'], ['Reset view', resetView]]]])),
    pick(tools.resolution, RESOLUTIONS, (v) => { tools.resolution = v; applyResolution(); drawStrips(); }, 'Rendering resolution of the viewport and of Play'),
    tools.resolution === 'custom' && h('span', { class: 'res' },
      num(tools.custom[0], 'Width in pixels', 64, 7680, (v) => { tools.custom[0] = Math.round(v); applyResolution(); drawStrips(); }, 'px'), '×',
      num(tools.custom[1], 'Height in pixels', 64, 4320, (v) => { tools.custom[1] = Math.round(v); applyResolution(); drawStrips(); }, 'px')),
    pick(tools.scale, [[50, '50 %'], [75, '75 %'], [100, '100 %'], [150, '150 %'], [200, '200 %']], (v) => { tools.scale = Number(v); applyResolution(); }, 'Screen percentage: render at a fraction or a multiple of the resolution'),
  );
  fill($('vp-right'),
    h('div', { class: 'seg' }, MODES.map(([id, label, key, icon]) => btn(icon, `${label} (${key})`, () => setMode(id), { class: tools.mode === id ? 'on' : '' }))),
    btn(tools.space === 'world' ? '🌐' : '⌖', `${tools.space === 'world' ? 'World' : 'Local'} axes: click to switch (X)`, toggleSpace),
    h('div', { class: 'seg' }, btn('⌗', 'Snap while dragging', () => { tools.snap = !tools.snap; redraw(); }, { class: tools.snap ? 'on' : '' }),
      tools.snap && num(tools.snapMove, 'Move step (m)', 0.01, 100, (v) => { tools.snapMove = v; redraw(); }),
      tools.snap && num(tools.snapRot, 'Rotation step (°)', 1, 90, (v) => { tools.snapRot = v; redraw(); }),
      tools.snap && num(tools.snapScale, 'Scale step', 0.01, 10, (v) => { tools.snapScale = v; redraw(); })),
    h('label', { class: 'speed', title: 'Camera speed when flying (wheel while holding the right button)' }, '🎥', num(tools.camSpeed, 'Camera speed', 1, 8, (v) => { tools.camSpeed = v; savePrefs(); })),
  );
}
function setMode(mode) {
  tools.mode = mode;
  updateGizmo();
  drawStrips();
  if (mode === 'scale' && selectedActors().some((e) => e.type !== 'mesh')) say('Only meshes can be scaled; other actors have their sizes in Details.');
}
function toggleSpace() {
  tools.space = tools.space === 'world' ? 'local' : 'world';
  updateGizmo();
  drawStrips();
}
function resetView() {
  camera.fov = 50;
  camera.updateProjectionMatrix();
  camera.position.set(14, 10, 20);
  orbit.target.set(0, 1, 0);
}

// --- Place Actors (left) ----------------------------------------------------------------------
let placeSearch = '';
const dragData = (data) => (e) => e.dataTransfer.setData('application/x-inga', JSON.stringify(data));
function drawPlace() {
  const list = h('div', { class: 'list' });
  for (const [g, items] of placeGroups()) {
    const shown = items.filter((i) => i.label.toLowerCase().includes(placeSearch));
    if (!shown.length) continue;
    list.append(h('div', { class: 'group static' }, g));
    for (const i of shown) {
      list.append(h('div', { class: 'row place', draggable: 'true', title: 'Drag into the viewport, or double-click', ondragstart: dragData({ actor: i.type, over: i.over }), ondblclick: () => add(i.type, i.over) },
        h('span', { class: 'icon' }, ICON[i.type]), h('span', { class: 'name' }, i.label)));
    }
  }
  const search = h('input', { type: 'search', class: 'search', placeholder: 'Search classes…', value: placeSearch });
  search.addEventListener('input', () => {
    placeSearch = search.value.trim().toLowerCase();
    drawPlace();
    const again = $('place').querySelector('.search');
    again.focus();
    again.setSelectionRange(again.value.length, again.value.length);
  });
  $('place').replaceChildren(h('div', { class: 'pane-head' }, h('span', {}, 'Place Actors')), h('div', { class: 'pane-head' }, search), list);
}

// --- Content Browser and Output Log (bottom) ----------------------------------------------------
function drawDrawer() {
  const tab = (id, label) => btn(label, '', () => { tools.drawerTab = id; savePrefs(); drawDrawer(); }, { class: tools.drawerTab === id ? 'on' : '' });
  const head = h('div', { class: 'tabs' }, tab('content', 'Content Browser'), tab('log', 'Output Log'), h('div', { class: 'spacer' }), btn('▾', 'Hide (Ctrl+Space)', () => togglePanel('drawer'), { class: 'mini' }));
  let body;
  if (tools.drawerTab === 'log') {
    body = h('div', { class: 'log' });
    drawLog = () => {
      body.replaceChildren(...logLines.map((l) => h('div', { class: l.kind }, h('i', {}, l.time), l.text)));
      body.scrollTop = body.scrollHeight;
    };
    drawLog();
  } else {
    drawLog = () => {};
    const folders = [['models', 'Models', assets.models.length], ['surfaces', 'Surfaces', assets.surfaces.length], ['levels', 'Levels', assets.levels.length]];
    const tiles = h('div', { class: 'tiles' });
    const tile = (label, icon, props, style) => h('div', { class: 'tile', title: label, ...props }, h('div', { class: 'thumb', style }, style ? '' : icon), h('span', {}, label));
    if (tools.browse === 'models') {
      for (const m of assets.models) {
        const over = { shape: 'model', model: m, name: modelName(m) };
        tiles.append(tile(modelName(m), '▣', { draggable: 'true', ondragstart: dragData({ actor: 'mesh', over }), ondblclick: () => add('mesh', over) }));
      }
      if (!assets.models.length) tiles.append(h('p', { class: 'note' }, 'No model yet: put .glb or .gltf files under public/ (for the rock scans: npm run fetch-scans).'));
    } else if (tools.browse === 'surfaces') {
      const apply = (s) => {
        const list = selectedActors().filter((e) => e.type === 'mesh');
        list.forEach((e, i) => change(e, { key: 'material.surface' }, s, i === list.length - 1));
        if (!list.length) say('Select a mesh first, or drag the surface onto one');
        else ui.drawDetails();
      };
      for (const s of assets.surfaces) tiles.append(tile(s.replace(/_/g, ' '), '', { draggable: 'true', ondragstart: dragData({ surface: s }), ondblclick: () => apply(s) }, `background-image:url("${import.meta.env.BASE_URL}assets/surface/${s}_Diffuse.jpg")`));
      if (!assets.surfaces.length) tiles.append(h('p', { class: 'note' }, 'No scanned surface yet under public/assets/surface (npm run fetch-scans).'));
    } else {
      for (const n of assets.levels) tiles.append(tile(n, '🗺', { ondblclick: () => openLevel(n) }));
      if (!assets.levels.length) tiles.append(h('p', { class: 'note' }, 'No saved level yet: Save writes src/data/levels/<name>.json.'));
    }
    body = h('div', { class: 'browser' },
      h('div', { class: 'folders' }, folders.map(([id, label, n]) => h('div', { class: `row${tools.browse === id ? ' sel' : ''}`, onclick: () => { tools.browse = id; savePrefs(); drawDrawer(); } }, h('span', { class: 'icon' }, '📁'), h('span', { class: 'name' }, label), h('span', { class: 'count' }, String(n))))),
      tiles);
  }
  $('drawer').replaceChildren(head, body);
}

// Things dragged from the panels land where they are dropped.
canvas.addEventListener('dragover', (e) => e.preventDefault());
canvas.addEventListener('drop', (e) => {
  e.preventDefault();
  let data;
  try { data = JSON.parse(e.dataTransfer.getData('application/x-inga')); } catch { return; }
  const [x, y] = ndc(e);
  if (data.actor) add(data.actor, data.over, landing(x, y));
  else if (data.surface) {
    const hit = hitAt(x, y, true);
    if (hit?.el.type === 'mesh' || hit?.el.type === 'terrain') {
      change(hit.el, { key: hit.el.type === 'mesh' ? 'material.surface' : 'surface' }, data.surface, true);
      select(hit.el.id);
    } else say('Drop a surface onto a mesh or a heightmap');
  }
});

// --- Outliner and Details (right) ------------------------------------------------------------------
const ui = createUI({
  level, el, selected: primaryId, select, change, action, addMenu,
  isSelected: (id) => selection.includes(id),
  count: () => selection.length,
  assets: () => assets,
  get: (e, key) => (key.startsWith('$') ? getPath(tools, key.slice(1)) : getPath(e, key)),
  tabChanged: (e, tab) => {
    sculptTab = e.type === 'terrain' && tab === 'sculpt';
    updateGizmo();
  },
}, { outliner: $('outliner'), inspector: $('inspector') });

// --- Mouse in the view --------------------------------------------------------------------
let down = null, fly = null;
const terrainHit = (e) => {
  const obj = objects.get(primaryId());
  return obj ? hitAt(...ndc(e), true, obj) : null;
};

canvas.addEventListener('pointerdown', (e) => {
  if (!editing()) return;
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
  if (!editing()) return;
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
  if (!editing() || !down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  if (fly) {
    orbit.target.copy(camera.position).add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(fly.distance));
    fly = null;
    orbit.enabled = true;
  } else if (stroke) {
    const e2 = selected(), obj = objects.get(primaryId());
    e2.heights = encodeHeights(obj.userData.heights);
    obj.userData.sig = null;
    stroke = null;
    orbit.enabled = true;
    commit();
  } else if (down.button === 0 && moved < 4 && !down.onGizmo && !gizmo.dragging) {
    const hit = hitAt(...ndc(e));
    if (hit && !hit.el.locked) select(hit.el.id, e);
    else if (!e.ctrlKey && !e.shiftKey) select(null);
  }
  down = null;
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('wheel', (e) => {
  if (!fly) return;
  // As in Unreal: the wheel sets the flying speed while the right button is held.
  e.preventDefault();
  e.stopImmediatePropagation();
  tools.camSpeed = Math.max(1, Math.min(8, tools.camSpeed + (e.deltaY < 0 ? 1 : -1)));
  drawStrips();
}, { capture: true, passive: false });

function sculptTick(dt) {
  const e = selected(), obj = objects.get(primaryId());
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
  const done = () => e.preventDefault();
  if (game.active) {
    if (e.code === 'Escape') return stopPlay();
    if (e.code === 'F8') { eject(); return done(); }
    if (e.code === 'Pause' || e.code === 'F7') { pause(); return done(); }
    if (game.possessed) return;
  }
  const ctrl = e.ctrlKey || e.metaKey, acts = selectedActors();
  if (ctrl) {
    if (e.code === 'KeyZ') { e.shiftKey ? redo() : undo(); done(); }
    else if (e.code === 'KeyY') { redo(); done(); }
    else if (e.code === 'KeyS') { save(); done(); }
    else if (e.code === 'KeyD') { duplicate(acts); done(); }
    else if (e.code === 'KeyA') { selectAll(); done(); }
    else if (e.code === 'KeyC' && acts.length) clipboard = JSON.stringify(acts);
    else if (e.code === 'KeyV' && clipboard) { duplicate(JSON.parse(clipboard)); done(); }
    else if (e.code === 'Space') { togglePanel('drawer'); done(); }
    return;
  }
  if (e.altKey) {
    if (e.code === 'KeyP') { startPlay(); done(); }
    return;
  }
  if (fly) return; // W A S D Q E fly while the right button is held
  switch (e.code) {
    case 'KeyQ': setMode('select'); break;
    case 'KeyW': setMode('translate'); break;
    case 'KeyE': setMode('rotate'); break;
    case 'KeyR': setMode('scale'); break;
    case 'Space': setMode({ translate: 'rotate', rotate: 'scale' }[tools.mode] || 'translate'); done(); break;
    case 'KeyX': toggleSpace(); break;
    case 'KeyF': focus(); break;
    case 'KeyG': tools.gameView = !tools.gameView; savePrefs(); break;
    case 'KeyH': if (acts.length) { const show = acts[0].visible === false; acts.forEach((a, i) => change(a, { key: 'visible' }, show, i === acts.length - 1)); } break;
    case 'KeyP': startPlay(); break;
    case 'End': acts.forEach(drop); break;
    case 'Delete':
    case 'Backspace': remove(acts); done(); break;
    case 'Escape': closeMenu(); select(null); break;
    default:
  }
});

const move = new THREE.Vector3();
function flyTick(dt) {
  const speed = (keys.ShiftLeft || keys.ShiftRight ? 3 : 1) * 6 * tools.camSpeed * dt;
  move.set((keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0), (keys.KeyE ? 1 : 0) - (keys.KeyQ ? 1 : 0), (keys.KeyS ? 1 : 0) - (keys.KeyW ? 1 : 0));
  if (move.lengthSq()) camera.position.add(move.normalize().multiplyScalar(speed).applyQuaternion(camera.quaternion));
}

// --- Each frame ---------------------------------------------------------------------------------
let statsAt = 0, frames = 0;
engine.on('frame', (dt) => {
  frames++;
  statsAt += dt;
  if (statsAt > 0.5) {
    const [w, hgt] = engine.size || [0, 0];
    $('stats').textContent = `${Math.round(frames / statsAt)} fps · ${w} × ${hgt} · ${level().elements.length} actors · ${renderer.info.render.triangles.toLocaleString()} triangles`;
    statsAt = frames = 0;
  }
  if (!editing()) return;
  if (fly) flyTick(dt);
  else orbit.update();
  sculptTick(dt);
});

engine.render = () => {
  const clean = (game.active && game.possessed) || tools.gameView;
  const backdrop = builder.backdrop();
  if (backdrop) backdrop.visible = tools.view === 'lit';
  scene.background = tools.view === 'lit' ? null : darkBackground;
  scene.overrideMaterial = tools.view === 'wire' ? wireMaterial : tools.view === 'light' ? clayMaterial : null;
  if (clean) camera.layers.disable(1);
  else camera.layers.enable(1);
  renderer.render(scene, camera);
  scene.overrideMaterial = null;
  $('pip').style.display = 'none';
  if (clean) return;

  // Over the level: grid, selection, gizmo.
  grid.visible = tools.grid;
  let n = 0;
  for (const id of selection) {
    const obj = objects.get(id);
    if (!obj || !obj.visible) continue;
    const b = selBox(n);
    b.box.makeEmpty();
    obj.traverse((o) => o.isMesh && !o.userData.noPick && b.box.expandByObject(o));
    if (b.box.isEmpty()) continue;
    b.material.color.set(id === primaryId() ? '#ffb347' : '#e8e0d0');
    b.visible = true;
    n++;
  }
  for (let i = n; i < boxes.length; i++) boxes[i].visible = false;
  renderer.autoClear = false;
  renderer.render(overlay, camera);
  renderer.autoClear = true;

  // A selected camera shows what it sees in a corner.
  const cam = !game.active && selected()?.type === 'camera' && objects.get(primaryId())?.userData.camera;
  if (cam) {
    const [w, hgt] = engine.size;
    Object.assign($('pip').style, { display: 'block', aspectRatio: `${w} / ${hgt}` });
    const pw = Math.round(w * 0.3), ph = Math.round((pw * hgt) / w), px = Math.round(w * 0.68), py = Math.round(hgt * 0.04);
    cam.aspect = w / hgt;
    cam.updateProjectionMatrix();
    renderer.setScissorTest(true);
    renderer.setScissor(px, py, pw, ph);
    renderer.setViewport(px, py, pw, ph);
    renderer.render(scene, cam);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, w, hgt);
  }
};

// --- Start -------------------------------------------------------------------------------------
document.body.classList.toggle('no-place', !tools.place);
document.body.classList.toggle('no-drawer', !tools.drawer);
applyResolution();
let first = null;
try { first = JSON.parse(localStorage.getItem(AUTOSAVE)); } catch { /* start afresh */ }
loadLevel(first?.elements ? first : defaultLevel());
drawPlace();
drawDrawer();
engine.start();
loadAssets().then(() => { ui.drawDetails(); drawToolbar(); });
if (first?.elements) say('Picked up where you left off (File → New level to start over)');

// For the console and for tests.
window.editor = { engine, game, level, objects, select, add, remove, startPlay, stopPlay, eject, pause, camera, orbit, tools, undo, redo, save, loadLevel, applyResolution, drawStrips, selection: () => selection };
