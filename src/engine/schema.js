// What a level is made of, and how each kind of element is edited.
//
// A level is plain data: { name, world, elements: [...] }. Every element is
// { id, type, name, visible, locked, position, rotation (degrees), scale, ... }
// and the scene is always rebuilt from that data (see build.js), so saving,
// undo and loading a level in the game are all the same thing: the JSON.
//
// TABS describes the details page of each type: tabs of form fields, each
// bound to a key of the element ('material.color' reaches into an object).

export const CATEGORIES = [
  { type: 'mesh', label: 'Meshes', one: 'Mesh', icon: '▣' },
  { type: 'light', label: 'Lights', one: 'Light', icon: '✦' },
  { type: 'camera', label: 'Cameras', one: 'Camera', icon: '◉' },
  { type: 'player', label: 'Players', one: 'Player start', icon: '♟' },
  { type: 'world', label: 'World', one: 'World settings', icon: '◍' },
  { type: 'terrain', label: 'Heightmaps', one: 'Heightmap', icon: '▲' },
  { type: 'trigger', label: 'Volumes', one: 'Trigger volume', icon: '⬚' },
];
export const ICON = Object.fromEntries(CATEGORIES.map((c) => [c.type, c.icon]));
export const category = (type) => CATEGORIES.find((c) => c.type === type);

const MATERIAL = {
  color: '#b9b3a8', roughness: 0.8, metalness: 0, emissive: '#000000', emissiveIntensity: 1,
  opacity: 1, wireframe: false, flat: false, doubleSide: false,
  surface: '', texture: '', repeat: [1, 1], override: false,
};

export const DEFAULTS = {
  mesh: {
    shape: 'box', width: 1, height: 1, depth: 1, radius: 0.5, radiusTop: 0.5, tube: 0.18, segments: 32, steps: 6, model: '',
    material: MATERIAL, castShadow: true, receiveShadow: true, collision: 'mesh',
    spin: [0, 0, 0], travel: [0, 0, 0], travelTime: 4,
  },
  light: {
    kind: 'point', color: '#fff1d6', groundColor: '#3a3f35', intensity: 30, distance: 0, decay: 2, angle: 35, penumbra: 0.4,
    castShadow: false, shadowSize: 2048, shadowBias: -0.0005, shadowRange: 40,
  },
  camera: { fov: 50, near: 0.1, far: 2000, follow: false },
  player: { walkSpeed: 3.25, runSpeed: 5.3, jump: 4.6, height: 1.78, cameraDistance: 3.6, cameraHeight: 1.58, firstPerson: false },
  terrain: {
    width: 120, depth: 120, heightScale: 14, resolution: 129,
    seed: 7, frequency: 3, octaves: 5, gain: 0.5, ridged: 0.25, falloff: 0.35, heights: null,
    colorLow: '#5d6b3c', colorHigh: '#a39a86', colorSteep: '#5b554c', roughness: 0.95, surface: '', repeat: [24, 24],
    castShadow: true, receiveShadow: true, collision: 'mesh',
  },
  trigger: { width: 3, height: 3, depth: 3, action: 'message', message: 'Hello', target: '', level: '', once: false },
};

export const WORLD_DEFAULTS = {
  id: 'world', type: 'world', name: 'World',
  skyMode: 'sky', skyTop: '#4d7fc4', skyBottom: '#d9e2e8', turbidity: 2, rayleigh: 2.2, skyBrightness: 0.3,
  exposure: 1, envIntensity: 1, ambientColor: '#ffffff', ambientIntensity: 0.15,
  fogMode: 'none', fogColor: '#c9d6de', fogNear: 30, fogFar: 300, fogDensity: 0.008,
  gravity: 9.3, killY: -40,
};

const NAMES = {
  box: 'Box', sphere: 'Sphere', cylinder: 'Cylinder', cone: 'Cone', capsule: 'Capsule', torus: 'Torus', plane: 'Plane', wedge: 'Ramp', stairs: 'Stairs', model: 'Model',
  directional: 'Sun', point: 'Point light', spot: 'Spot light', hemisphere: 'Sky light', ambient: 'Ambient light',
  camera: 'Camera', player: 'Player start', terrain: 'Heightmap', trigger: 'Trigger volume',
};

const clone = (v) => JSON.parse(JSON.stringify(v));
let counter = 0;
export const newId = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// A new element of a type, with `over` laid over the defaults.
export function newElement(type, over = {}) {
  const kind = over.shape || over.kind || type;
  const el = { id: newId(), type, name: NAMES[kind] || type, visible: true, locked: false, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], ...clone(DEFAULTS[type]) };
  const { material, ...rest } = over;
  Object.assign(el, clone(rest));
  if (material) Object.assign(el.material, clone(material));
  if (type === 'light') {
    const d = { directional: { intensity: 3, castShadow: true, rotation: [-50, -35, 0] }, spot: { intensity: 80, castShadow: true, rotation: [-90, 0, 0] }, hemisphere: { intensity: 0.6, color: '#cfe0ff' }, ambient: { intensity: 0.3, color: '#ffffff' } }[el.kind];
    if (d) Object.assign(el, clone(d), clone(rest));
  }
  return el;
}

// Fills in whatever an older or hand-written level leaves out.
export function normalise(level) {
  const out = { name: level?.name || 'untitled', version: 1, world: { ...clone(WORLD_DEFAULTS), ...(level?.world || {}), id: 'world', type: 'world' }, elements: [] };
  for (const e of level?.elements || []) {
    if (!DEFAULTS[e.type]) continue;
    const el = { id: e.id || newId(), type: e.type, name: e.name || e.type, visible: e.visible !== false, locked: !!e.locked, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], ...clone(DEFAULTS[e.type]), ...clone(e) };
    if (e.type === 'mesh') el.material = { ...clone(MATERIAL), ...(e.material || {}) };
    out.elements.push(el);
  }
  return out;
}

export function defaultLevel() {
  const E = newElement;
  const concrete = { color: '#a8a39a', roughness: 0.9 };
  return normalise({
    name: 'untitled',
    elements: [
      E('light', { kind: 'directional', name: 'Sun', position: [0, 12, 0] }),
      E('player', { name: 'Player start', position: [0, 0, 8] }),
      E('camera', { name: 'Overview camera', position: [14, 9, 16], rotation: [-24, 40, 0] }),
      E('mesh', { shape: 'box', name: 'Ground', width: 60, height: 1, depth: 60, position: [0, -0.5, 0], material: { color: '#7d8474', roughness: 0.95 } }),
      E('mesh', { shape: 'box', name: 'Block', width: 3, height: 2, depth: 3, position: [-5, 1, 0], material: concrete }),
      E('mesh', { shape: 'stairs', name: 'Stairs', width: 2.4, height: 2, depth: 4, steps: 10, position: [-5, 1, 3.5], material: concrete }),
      E('mesh', { shape: 'wedge', name: 'Ramp', width: 3, height: 2, depth: 6, position: [-9.5, 1, 0], rotation: [0, 90, 0], material: concrete }),
      E('mesh', { shape: 'sphere', name: 'Sphere', radius: 1, position: [4, 1, -2], material: { color: '#c96f4a', roughness: 0.35 } }),
      E('mesh', { shape: 'cylinder', name: 'Column', radius: 0.5, radiusTop: 0.5, height: 5, position: [6, 2.5, 3], material: concrete }),
    ],
  });
}

// --- Details pages ---------------------------------------------------------

const transform = (scale) => ({
  id: 'transform', label: 'Transform',
  fields: [
    { key: 'position', label: 'Position', type: 'vec3', step: 0.1 },
    { key: 'rotation', label: 'Rotation', type: 'vec3', step: 1, unit: '°' },
    scale && { key: 'scale', label: 'Scale', type: 'vec3', step: 0.05 },
    { type: 'buttons', buttons: [{ label: 'Drop to ground', action: 'drop' }, { label: 'Frame in view', action: 'focus' }, { label: 'Reset rotation', action: 'resetRotation' }] },
    { type: 'section', label: 'Editor' },
    { key: 'visible', label: 'Visible', type: 'bool' },
    { key: 'locked', label: 'Locked', type: 'bool', hint: 'A locked element cannot be picked or moved in the viewport.' },
  ].filter(Boolean),
});

const shadows = [
  { type: 'section', label: 'Shadows' },
  { key: 'castShadow', label: 'Casts shadows', type: 'bool' },
  { key: 'receiveShadow', label: 'Receives shadows', type: 'bool' },
];
const collision = [
  { type: 'section', label: 'Collision' },
  { key: 'collision', label: 'Player collides with', type: 'select', options: [['mesh', 'Exact surface'], ['box', 'Bounding box'], ['none', 'Nothing (walk through)']] },
];

const is = (...shapes) => (el) => shapes.includes(el.shape);
const SHAPES = [['box', 'Box'], ['sphere', 'Sphere'], ['cylinder', 'Cylinder'], ['cone', 'Cone'], ['capsule', 'Capsule'], ['torus', 'Torus'], ['plane', 'Plane'], ['wedge', 'Ramp'], ['stairs', 'Stairs'], ['model', 'Model file']];

export const TABS = {
  mesh: [
    transform(true),
    {
      id: 'shape', label: 'Shape',
      fields: [
        { key: 'shape', label: 'Shape', type: 'select', options: SHAPES },
        { key: 'model', label: 'Model', type: 'model', show: is('model'), hint: 'A .glb or .gltf under public/, or any URL.' },
        { key: 'width', label: 'Width', type: 'number', min: 0.01, step: 0.1, unit: 'm', show: is('box', 'plane', 'wedge', 'stairs') },
        { key: 'height', label: 'Height', type: 'number', min: 0.01, step: 0.1, unit: 'm', show: is('box', 'cylinder', 'cone', 'capsule', 'wedge', 'stairs') },
        { key: 'depth', label: 'Depth', type: 'number', min: 0.01, step: 0.1, unit: 'm', show: is('box', 'plane', 'wedge', 'stairs') },
        { key: 'radius', label: 'Radius', type: 'number', min: 0.01, step: 0.05, unit: 'm', show: is('sphere', 'cylinder', 'cone', 'capsule', 'torus') },
        { key: 'radiusTop', label: 'Top radius', type: 'number', min: 0, step: 0.05, unit: 'm', show: is('cylinder') },
        { key: 'tube', label: 'Tube radius', type: 'number', min: 0.01, step: 0.02, unit: 'm', show: is('torus') },
        { key: 'steps', label: 'Steps', type: 'range', min: 1, max: 40, step: 1, show: is('stairs') },
        { key: 'segments', label: 'Smoothness', type: 'range', min: 3, max: 96, step: 1, show: is('sphere', 'cylinder', 'cone', 'capsule', 'torus') },
      ],
    },
    {
      id: 'material', label: 'Material',
      fields: [
        { key: 'material.override', label: 'Replace the model\'s materials', type: 'bool', show: is('model') },
        { key: 'material.color', label: 'Colour', type: 'color' },
        { key: 'material.roughness', label: 'Roughness', type: 'range', min: 0, max: 1, step: 0.01 },
        { key: 'material.metalness', label: 'Metalness', type: 'range', min: 0, max: 1, step: 0.01 },
        { type: 'section', label: 'Texture' },
        { key: 'material.surface', label: 'Surface', type: 'surface', hint: 'Scanned surfaces found in public/assets/surface.' },
        { key: 'material.texture', label: 'Image', type: 'image' },
        { key: 'material.repeat', label: 'Tiling', type: 'vec2', step: 0.25, min: 0.01 },
        { type: 'section', label: 'Glow' },
        { key: 'material.emissive', label: 'Emissive', type: 'color' },
        { key: 'material.emissiveIntensity', label: 'Strength', type: 'range', min: 0, max: 20, step: 0.1 },
        { type: 'section', label: 'Surface' },
        { key: 'material.opacity', label: 'Opacity', type: 'range', min: 0, max: 1, step: 0.01 },
        { key: 'material.doubleSide', label: 'Two-sided', type: 'bool' },
        { key: 'material.flat', label: 'Flat shading', type: 'bool' },
        { key: 'material.wireframe', label: 'Wireframe', type: 'bool' },
      ],
    },
    { id: 'physics', label: 'Physics', fields: [...collision, ...shadows] },
    {
      id: 'motion', label: 'Motion',
      fields: [
        { type: 'note', text: 'What the mesh does while the game runs. The player is carried by a moving mesh it stands on.' },
        { type: 'section', label: 'Rotating' },
        { key: 'spin', label: 'Turn rate', type: 'vec3', step: 5, unit: '°/s' },
        { type: 'section', label: 'Moving platform' },
        { key: 'travel', label: 'Travels by', type: 'vec3', step: 0.5, unit: 'm' },
        { key: 'travelTime', label: 'There and back', type: 'number', min: 0.2, step: 0.5, unit: 's' },
      ],
    },
  ],

  trigger: [
    transform(false),
    {
      id: 'volume', label: 'Volume',
      fields: [
        { key: 'width', label: 'Width', type: 'number', min: 0.1, step: 0.5, unit: 'm' },
        { key: 'height', label: 'Height', type: 'number', min: 0.1, step: 0.5, unit: 'm' },
        { key: 'depth', label: 'Depth', type: 'number', min: 0.1, step: 0.5, unit: 'm' },
      ],
    },
    {
      id: 'event', label: 'Event',
      fields: [
        { type: 'note', text: 'What happens when the player walks into the volume.' },
        { key: 'action', label: 'On enter', type: 'select', options: [['message', 'Show a message'], ['teleport', 'Teleport the player'], ['checkpoint', 'Set the respawn point'], ['toggle', 'Show / hide an actor'], ['level', 'Open another level'], ['kill', 'Send back to the start']] },
        { key: 'message', label: 'Message', type: 'text', show: (el) => el.action === 'message' },
        { key: 'target', label: 'Target actor', type: 'actor', show: (el) => el.action === 'teleport' || el.action === 'toggle' },
        { key: 'level', label: 'Level', type: 'level', show: (el) => el.action === 'level' },
        { key: 'once', label: 'Only the first time', type: 'bool' },
      ],
    },
  ],

  light: [
    transform(false),
    {
      id: 'light', label: 'Light',
      fields: [
        { key: 'kind', label: 'Kind', type: 'select', options: [['directional', 'Sun (directional)'], ['point', 'Point'], ['spot', 'Spot'], ['hemisphere', 'Sky (hemisphere)'], ['ambient', 'Ambient']] },
        { key: 'color', label: 'Colour', type: 'color' },
        { key: 'groundColor', label: 'Ground colour', type: 'color', show: (el) => el.kind === 'hemisphere' },
        { key: 'intensity', label: 'Intensity', type: 'number', min: 0, step: 0.1 },
        { key: 'distance', label: 'Range', type: 'number', min: 0, step: 0.5, unit: 'm', show: (el) => el.kind === 'point' || el.kind === 'spot', hint: '0 lets the light reach forever.' },
        { key: 'decay', label: 'Falloff', type: 'range', min: 0, max: 3, step: 0.05, show: (el) => el.kind === 'point' || el.kind === 'spot' },
        { key: 'angle', label: 'Cone angle', type: 'range', min: 1, max: 89, step: 1, unit: '°', show: (el) => el.kind === 'spot' },
        { key: 'penumbra', label: 'Soft edge', type: 'range', min: 0, max: 1, step: 0.01, show: (el) => el.kind === 'spot' },
        { type: 'note', text: 'A sun or a spot shines along its blue arrow: turn it with the rotate tool. The first sun also places the sun in the sky.', show: (el) => el.kind === 'directional' || el.kind === 'spot' },
      ],
    },
    {
      id: 'shadows', label: 'Shadows',
      fields: [
        { type: 'note', text: 'Sky and ambient lights cast no shadows.', show: (el) => el.kind === 'hemisphere' || el.kind === 'ambient' },
        { key: 'castShadow', label: 'Casts shadows', type: 'bool', show: (el) => !['hemisphere', 'ambient'].includes(el.kind) },
        { key: 'shadowSize', label: 'Resolution', type: 'select', options: [[512, '512'], [1024, '1024'], [2048, '2048'], [4096, '4096']], show: (el) => el.castShadow && !['hemisphere', 'ambient'].includes(el.kind) },
        { key: 'shadowRange', label: 'Covered distance', type: 'number', min: 1, step: 1, unit: 'm', show: (el) => el.castShadow && el.kind === 'directional', hint: 'Shadows fall within this distance of the sun\'s position.' },
        { key: 'shadowBias', label: 'Bias', type: 'number', step: 0.0001, show: (el) => el.castShadow && !['hemisphere', 'ambient'].includes(el.kind) },
      ],
    },
  ],

  camera: [
    transform(false),
    {
      id: 'lens', label: 'Lens',
      fields: [
        { key: 'fov', label: 'Field of view', type: 'range', min: 10, max: 120, step: 1, unit: '°' },
        { key: 'near', label: 'Near', type: 'number', min: 0.01, step: 0.05, unit: 'm' },
        { key: 'far', label: 'Far', type: 'number', min: 1, step: 10, unit: 'm' },
        { type: 'buttons', buttons: [{ label: 'Look through', action: 'lookThrough' }, { label: 'Set from current view', action: 'fromView' }] },
      ],
    },
    {
      id: 'play', label: 'Play',
      fields: [
        { key: 'follow', label: 'Turns to follow the player', type: 'bool' },
        { type: 'note', text: 'While playing, C switches between the over-the-shoulder view and the level\'s cameras.' },
      ],
    },
  ],

  player: [
    transform(false),
    {
      id: 'movement', label: 'Movement',
      fields: [
        { key: 'walkSpeed', label: 'Walk speed', type: 'number', min: 0, step: 0.05, unit: 'm/s' },
        { key: 'runSpeed', label: 'Run speed', type: 'number', min: 0, step: 0.05, unit: 'm/s' },
        { key: 'jump', label: 'Jump speed', type: 'number', min: 0, step: 0.1, unit: 'm/s' },
        { key: 'height', label: 'Height', type: 'number', min: 0.5, max: 4, step: 0.01, unit: 'm' },
        { type: 'note', text: 'Play starts here, facing the arrow. With several player starts, the selected one is used, otherwise the first.' },
      ],
    },
    {
      id: 'camera', label: 'Camera',
      fields: [
        { key: 'firstPerson', label: 'Start in first person', type: 'bool' },
        { key: 'cameraDistance', label: 'Distance behind', type: 'range', min: 0.5, max: 12, step: 0.1, unit: 'm' },
        { key: 'cameraHeight', label: 'Eye height', type: 'number', min: 0.2, max: 4, step: 0.01, unit: 'm' },
      ],
    },
  ],

  terrain: [
    transform(false),
    {
      id: 'shape', label: 'Shape',
      fields: [
        { key: 'width', label: 'Width', type: 'number', min: 1, step: 1, unit: 'm' },
        { key: 'depth', label: 'Depth', type: 'number', min: 1, step: 1, unit: 'm' },
        { key: 'heightScale', label: 'Height', type: 'number', min: 0, step: 0.5, unit: 'm' },
        { key: 'resolution', label: 'Resolution', type: 'select', options: [[33, '33 × 33'], [65, '65 × 65'], [129, '129 × 129'], [257, '257 × 257']], resample: true },
        { type: 'section', label: 'From a picture' },
        { type: 'heightmap', label: 'Heightmap image', hint: 'A greyscale image: black is low, white is high.' },
      ],
    },
    {
      id: 'generate', label: 'Generate',
      fields: [
        { type: 'note', text: 'Changing these regenerates the relief and replaces any sculpting.' },
        { key: 'seed', label: 'Seed', type: 'number', min: 0, step: 1, regen: true, dice: true },
        { key: 'frequency', label: 'Hills across', type: 'range', min: 0.5, max: 12, step: 0.1, regen: true },
        { key: 'octaves', label: 'Detail', type: 'range', min: 1, max: 8, step: 1, regen: true },
        { key: 'gain', label: 'Roughness', type: 'range', min: 0.2, max: 0.75, step: 0.01, regen: true },
        { key: 'ridged', label: 'Ridges', type: 'range', min: 0, max: 1, step: 0.01, regen: true },
        { key: 'falloff', label: 'Flat edges', type: 'range', min: 0, max: 1, step: 0.01, regen: true },
        { type: 'buttons', buttons: [{ label: 'Flatten everything', action: 'flatten' }] },
      ],
    },
    {
      id: 'sculpt', label: 'Sculpt',
      fields: [
        { key: '$sculpt.on', label: 'Sculpt with the mouse', type: 'bool' },
        { key: '$sculpt.tool', label: 'Brush', type: 'select', options: [['raise', 'Raise'], ['lower', 'Lower'], ['smooth', 'Smooth'], ['flatten', 'Level']] },
        { key: '$sculpt.radius', label: 'Radius', type: 'range', min: 0.5, max: 40, step: 0.5, unit: 'm' },
        { key: '$sculpt.strength', label: 'Strength', type: 'range', min: 0.05, max: 1, step: 0.05 },
        { type: 'note', text: 'Drag on the heightmap to sculpt; hold Shift to reverse Raise and Lower. Right-drag still looks around, the wheel still zooms.' },
      ],
    },
    {
      id: 'material', label: 'Material',
      fields: [
        { key: 'colorLow', label: 'Low ground', type: 'color' },
        { key: 'colorHigh', label: 'High ground', type: 'color' },
        { key: 'colorSteep', label: 'Steep slopes', type: 'color' },
        { key: 'roughness', label: 'Roughness', type: 'range', min: 0, max: 1, step: 0.01 },
        { type: 'section', label: 'Texture' },
        { key: 'surface', label: 'Surface', type: 'surface' },
        { key: 'repeat', label: 'Tiling', type: 'vec2', step: 1, min: 0.01 },
      ],
    },
    { id: 'physics', label: 'Physics', fields: [{ type: 'section', label: 'Collision' }, { key: 'collision', label: 'Player collides with', type: 'select', options: [['mesh', 'The ground'], ['none', 'Nothing (fall through)']] }, ...shadows] },
  ],

  world: [
    {
      id: 'sky', label: 'Sky',
      fields: [
        { key: 'skyMode', label: 'Sky', type: 'select', options: [['sky', 'Daylight sky'], ['gradient', 'Colour gradient']] },
        { key: 'skyBrightness', label: 'Brightness', type: 'range', min: 0.02, max: 1, step: 0.01, show: (el) => el.skyMode === 'sky' },
        { key: 'turbidity', label: 'Haze', type: 'range', min: 0, max: 20, step: 0.1, show: (el) => el.skyMode === 'sky' },
        { key: 'rayleigh', label: 'Blueness', type: 'range', min: 0, max: 4, step: 0.01, show: (el) => el.skyMode === 'sky' },
        { type: 'note', text: 'The sun sits where the first sun light points from.', show: (el) => el.skyMode === 'sky' },
        { key: 'skyTop', label: 'Top', type: 'color', show: (el) => el.skyMode === 'gradient' },
        { key: 'skyBottom', label: 'Horizon', type: 'color', show: (el) => el.skyMode === 'gradient' },
      ],
    },
    {
      id: 'lighting', label: 'Lighting',
      fields: [
        { key: 'exposure', label: 'Exposure', type: 'range', min: 0.05, max: 3, step: 0.01 },
        { key: 'envIntensity', label: 'Light from the sky', type: 'range', min: 0, max: 4, step: 0.01 },
        { key: 'ambientColor', label: 'Ambient colour', type: 'color' },
        { key: 'ambientIntensity', label: 'Ambient', type: 'range', min: 0, max: 3, step: 0.01 },
      ],
    },
    {
      id: 'fog', label: 'Fog',
      fields: [
        { key: 'fogMode', label: 'Fog', type: 'select', options: [['none', 'None'], ['linear', 'Between two distances'], ['exp', 'Thickening with distance']] },
        { key: 'fogColor', label: 'Colour', type: 'color', show: (el) => el.fogMode !== 'none' },
        { key: 'fogNear', label: 'Starts at', type: 'number', min: 0, step: 1, unit: 'm', show: (el) => el.fogMode === 'linear' },
        { key: 'fogFar', label: 'Opaque at', type: 'number', min: 1, step: 1, unit: 'm', show: (el) => el.fogMode === 'linear' },
        { key: 'fogDensity', label: 'Density', type: 'range', min: 0, max: 0.1, step: 0.0005, show: (el) => el.fogMode === 'exp' },
      ],
    },
    {
      id: 'rules', label: 'Rules',
      fields: [
        { key: 'gravity', label: 'Gravity', type: 'number', min: 0, step: 0.1, unit: 'm/s²' },
        { key: 'killY', label: 'Fall limit', type: 'number', step: 1, unit: 'm', hint: 'Below this height the player is put back at the start.' },
      ],
    },
  ],
};

export const getPath = (o, key) => key.split('.').reduce((v, k) => v?.[k], o);
export function setPath(o, key, value) {
  const parts = key.split('.');
  const last = parts.pop();
  let t = o;
  for (const k of parts) t = t[k] ??= {};
  t[last] = value;
}

// --- What can be placed ------------------------------------------------------
// [group, label, type, overrides]: the Place Actors panel and the Add menu.
export const PLACE = [
  ['Basic', 'Player start', 'player', {}],
  ['Basic', 'Camera', 'camera', {}],
  ['Basic', 'Trigger volume', 'trigger', {}],
  ['Lights', 'Sun', 'light', { kind: 'directional' }],
  ['Lights', 'Point light', 'light', { kind: 'point' }],
  ['Lights', 'Spot light', 'light', { kind: 'spot' }],
  ['Lights', 'Sky light', 'light', { kind: 'hemisphere' }],
  ['Lights', 'Ambient light', 'light', { kind: 'ambient' }],
  ['Shapes', 'Box', 'mesh', { shape: 'box' }],
  ['Shapes', 'Sphere', 'mesh', { shape: 'sphere' }],
  ['Shapes', 'Cylinder', 'mesh', { shape: 'cylinder', height: 2 }],
  ['Shapes', 'Cone', 'mesh', { shape: 'cone', height: 2 }],
  ['Shapes', 'Capsule', 'mesh', { shape: 'capsule', height: 2 }],
  ['Shapes', 'Torus', 'mesh', { shape: 'torus', radius: 1 }],
  ['Shapes', 'Plane', 'mesh', { shape: 'plane', width: 10, depth: 10 }],
  ['Shapes', 'Ramp', 'mesh', { shape: 'wedge', width: 2, height: 1.5, depth: 4 }],
  ['Shapes', 'Stairs', 'mesh', { shape: 'stairs', width: 2, height: 2, depth: 4, steps: 10 }],
  ['Shapes', 'Moving platform', 'mesh', { name: 'Moving platform', shape: 'box', width: 3, height: 0.4, depth: 3, travel: [0, 4, 0], travelTime: 6 }],
  ['Landscape', 'Hills', 'terrain', {}],
  ['Landscape', 'Mountains', 'terrain', { name: 'Mountains', width: 300, depth: 300, heightScale: 60, ridged: 0.8, frequency: 4, octaves: 7, resolution: 257 }],
  ['Landscape', 'Flat ground', 'terrain', { name: 'Flat ground', heightScale: 10, frequency: 1, octaves: 1, falloff: 1, ridged: 0 }],
];

// --- The game's own actors -----------------------------------------------------
// registerActor({ type, label, one, icon, defaults, tabs, build(group, el, kit), place: [[group, label, overrides]] })
// adds a kind of actor to the engine: it is saved in levels, listed in the
// editor and edited through `tabs` like the built-in ones. `build` fills a
// THREE.Group from the element's data (see build.js for what `kit` offers).
export const BUILDERS = {};
export function registerActor(def) {
  if (!category(def.type)) CATEGORIES.push({ type: def.type, label: def.label, one: def.one || def.label, icon: def.icon || '◆' });
  ICON[def.type] = def.icon || '◆';
  DEFAULTS[def.type] = def.defaults || {};
  TABS[def.type] = [transform(def.scalable !== false), ...(def.tabs || [])];
  BUILDERS[def.type] = def.build;
  for (const [group, label, over] of def.place || [[def.label, def.one || def.label, {}]]) PLACE.push([group, label, def.type, over || {}]);
}
