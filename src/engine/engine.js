import * as THREE from 'three';
import { normalise, defaultLevel } from './schema.js';
import { createBuilder, applyTransform } from './build.js';
import { createGame } from './game.js';

// The engine: one renderer, one scene, a level of actors kept in step with
// its data, the game that runs in it, and the frame loop. The editor is one
// user of it (createEngine({ editor: true })), the game page another.
//
//   const engine = createEngine({ canvas });
//   engine.setLevel(json);
//   engine.start();
//   engine.game.start();
//
// A level is plain JSON (see schema.js); `engine.objects` maps each actor's id
// to its THREE.Group. New kinds of actor are added with registerActor().

export { registerActor } from './schema.js';

export function createEngine({ canvas, editor = false, box = canvas.parentElement }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 12000);
  const root = new THREE.Group(); // the level's actors
  scene.add(root);

  const listeners = { log: [], frame: [] };
  const engine = {
    renderer, scene, camera, canvas, root, editor,
    level: defaultLevel(),
    objects: new Map(),
    builder: createBuilder({ helpers: editor }),
    // Rendering size: null fits the canvas's box, [w, h] is a fixed resolution.
    resolution: null,
    scale: 1,
    on: (name, fn) => listeners[name].push(fn),
    log: (kind, text) => listeners.log.forEach((fn) => fn(kind, text)),
    render: null, // the editor replaces the plain render of a frame
    openLevel: null, // the game page says how one level leads to another
  };
  const { builder, objects } = engine;

  // Brings the scene in line with the level's data: builds what is new,
  // rebuilds what changed, removes what is gone.
  engine.sync = () => {
    const level = engine.level, ids = new Set(level.elements.map((e) => e.id));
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
    engine.applyWorld();
  };
  engine.applyWorld = () => builder.applyWorld(scene, renderer, engine.level);
  engine.setLevel = (data) => {
    engine.level = normalise(data);
    engine.sync();
    engine.log('info', `Level "${engine.level.name}": ${engine.level.elements.length} actors`);
  };
  engine.resetObjects = () => {
    for (const e of engine.level.elements) {
      const obj = objects.get(e.id);
      if (obj) applyTransform(obj, e);
    }
  };

  // The drawing buffer follows the chosen resolution; CSS letterboxes it.
  let lastSize = '';
  engine.resize = () => {
    const bw = box.clientWidth, bh = box.clientHeight;
    if (!bw || !bh) return;
    let w, h, cw = bw, ch = bh;
    if (engine.resolution) {
      [w, h] = engine.resolution;
      const k = Math.min(bw / w, bh / h);
      cw = Math.round(w * k);
      ch = Math.round(h * k);
    } else {
      const k = Math.min(devicePixelRatio, 2);
      w = Math.round(bw * k);
      h = Math.round(bh * k);
    }
    w = Math.max(16, Math.round(w * engine.scale));
    h = Math.max(16, Math.round(h * engine.scale));
    const key = `${w}x${h}/${cw}x${ch}`;
    if (key === lastSize) return;
    lastSize = key;
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    canvas.style.width = `${cw}px`;
    canvas.style.height = `${ch}px`;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    engine.size = [w, h];
  };

  engine.game = createGame(engine);

  engine.start = () => {
    const clock = new THREE.Clock();
    new ResizeObserver(engine.resize).observe(box);
    engine.resize();
    renderer.setAnimationLoop(() => {
      const dt = Math.min(clock.getDelta(), 0.1);
      engine.resize();
      engine.game.update(dt);
      for (const fn of listeners.frame) fn(dt);
      builder.followCamera(camera);
      if (engine.render) engine.render(dt);
      else renderer.render(scene, camera);
    });
  };

  return engine;
}
