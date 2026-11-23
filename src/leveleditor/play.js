import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Octree } from 'three/addons/math/Octree.js';
import { Capsule } from 'three/addons/math/Capsule.js';
import { resolveUrl } from './build.js';

// Play mode: the third-person mannequin walking about in the level.
// The camera orbits the character with the mouse and the character turns
// to face where it is going. The level's solid surfaces are gathered into
// an octree of triangles, and the body is a capsule pushed out of them.

const RADIUS = 0.3, MAX_TRIANGLES = 250000;
const NEXT = { Jump_Start: 'Jump_Loop' };

// The animated mannequin ("Universal Animation Library" by Quaternius, CC0).
function createAvatar(parent) {
  const api = { ready: false };
  const root = new THREE.Group();
  root.visible = false;
  parent.add(root);
  let mixer = null, active = null, loading = null, model = null;
  const actions = {};
  api.load = (height) =>
    (loading ??= (async () => {
      const gltf = await new GLTFLoader().loadAsync(resolveUrl('/assets/dummy/mannequin.glb'));
      model = gltf.scene;
      const box = new THREE.Box3().setFromObject(model);
      model.userData.rest = { height: box.max.y - box.min.y, min: box.min.y };
      model.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = o.receiveShadow = true;
          o.frustumCulled = false;
        }
      });
      root.add(model);
      mixer = new THREE.AnimationMixer(model);
      for (const clip of gltf.animations) {
        const a = mixer.clipAction(clip);
        if (!/_Loop$|Idle|Aim/.test(clip.name)) {
          a.setLoop(THREE.LoopOnce, 1);
          a.clampWhenFinished = true;
        }
        actions[clip.name] = a;
      }
      mixer.addEventListener('finished', (e) => {
        const name = e.action.getClip().name;
        if (e.action === active) api.play(name in NEXT ? NEXT[name] : 'Idle_Loop');
      });
      api.ready = true;
      api.play('Idle_Loop');
    })()).then(() => {
      const { height: h, min } = model.userData.rest, k = height / Math.max(0.01, h);
      model.scale.setScalar(k);
      model.position.y = -min * k;
    });
  api.play = (name) => {
    const a = actions[name];
    if (!a || a === active) return;
    a.reset().setEffectiveWeight(1).fadeIn(0.2).play();
    active?.fadeOut(0.2);
    active = a;
  };
  api.update = (dt) => mixer?.update(dt);
  api.root = root;
  return api;
}

// Every solid triangle of the level, in world space.
function gather(colliders) {
  const octree = new Octree();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const notes = [];
  let count = 0;
  const add = () => {
    octree.addTriangle(new THREE.Triangle(a.clone(), b.clone(), c.clone()));
    count++;
  };
  const inv = new THREE.Matrix4(), local = new THREE.Matrix4(), box = new THREE.Box3(), part = new THREE.Box3();
  for (const { object, mode, name } of colliders) {
    object.updateWorldMatrix(true, true);
    const meshes = [];
    let triangles = 0;
    object.traverse((o) => {
      if (!o.isMesh || o.userData.helper || !o.geometry?.attributes.position) return;
      meshes.push(o);
      triangles += (o.geometry.index || o.geometry.attributes.position).count / 3;
    });
    if (!meshes.length) continue;
    let exact = mode === 'mesh';
    if (exact && triangles > MAX_TRIANGLES) {
      exact = false;
      notes.push(`${name}: ${Math.round(triangles / 1000)}k triangles, its bounding box is used for collision`);
    }
    if (exact) {
      for (const m of meshes) {
        const pos = m.geometry.attributes.position, idx = m.geometry.index, n = idx ? idx.count : pos.count;
        for (let i = 0; i + 2 < n; i += 3) {
          a.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(m.matrixWorld);
          b.fromBufferAttribute(pos, idx ? idx.getX(i + 1) : i + 1).applyMatrix4(m.matrixWorld);
          c.fromBufferAttribute(pos, idx ? idx.getX(i + 2) : i + 2).applyMatrix4(m.matrixWorld);
          add();
        }
      }
    } else {
      // The box around the element, in the element's own space.
      inv.copy(object.matrixWorld).invert();
      box.makeEmpty();
      for (const m of meshes) {
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        box.union(part.copy(m.geometry.boundingBox).applyMatrix4(local.multiplyMatrices(inv, m.matrixWorld)));
      }
      const g = new THREE.BoxGeometry(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z).toNonIndexed();
      const centre = box.getCenter(new THREE.Vector3()), pos = g.attributes.position;
      for (let i = 0; i < pos.count; i += 3) {
        a.fromBufferAttribute(pos, i).add(centre).applyMatrix4(object.matrixWorld);
        b.fromBufferAttribute(pos, i + 1).add(centre).applyMatrix4(object.matrixWorld);
        c.fromBufferAttribute(pos, i + 2).add(centre).applyMatrix4(object.matrixWorld);
        add();
      }
      g.dispose();
    }
  }
  if (count) octree.build();
  return { octree: count ? octree : null, count, notes };
}

export function createPlay({ scene, camera, canvas }) {
  const avatar = createAvatar(scene);
  const api = { active: false, view: 0, notes: [], triangles: 0 };
  const keys = {};
  const capsule = new Capsule(), velocity = new THREE.Vector3();
  const feet = new THREE.Vector3(), head = new THREE.Vector3(), wish = new THREE.Vector3(), step = new THREE.Vector3(), dir = new THREE.Vector3();
  const ray = new THREE.Ray();
  let octree = null, spawn = null, world = null, cameras = [], saved = null;
  let yaw = 0, pitch = 0, facing = 0, floorTime = 0, firstPerson = false, anim = '';

  const place = () => {
    const [x, y, z] = spawn.position, h = spawn.height;
    capsule.start.set(x, y + RADIUS + 0.02, z);
    capsule.end.set(x, y + Math.max(h - RADIUS, RADIUS + 0.01) + 0.02, z);
    capsule.radius = RADIUS;
    velocity.set(0, 0, 0);
    yaw = facing = (spawn.rotation[1] * Math.PI) / 180;
    pitch = -0.18;
  };

  // colliders: [{ object, mode: 'mesh' | 'box', name }]; spawn: a player element;
  // world: the level's world; cameras: [{ camera, follow }].
  api.start = (opts) => {
    if (api.active) return;
    ({ spawn, world, cameras } = opts);
    const g = gather(opts.colliders);
    octree = g.octree;
    api.notes = g.notes;
    api.triangles = g.count;
    api.active = true;
    api.view = 0;
    firstPerson = !!spawn.firstPerson;
    saved = { position: camera.position.clone(), quaternion: camera.quaternion.clone(), fov: camera.fov, near: camera.near, far: camera.far };
    place();
    avatar.load(spawn.height);
    try { canvas.requestPointerLock?.()?.catch?.(() => {}); } catch { /* needs a click */ }
  };

  api.stop = () => {
    if (!api.active) return;
    api.active = false;
    avatar.root.visible = false;
    octree = null;
    for (const k in keys) keys[k] = false;
    if (document.pointerLockElement === canvas) document.exitPointerLock?.();
    camera.position.copy(saved.position);
    camera.quaternion.copy(saved.quaternion);
    Object.assign(camera, { fov: saved.fov, near: saved.near, far: saved.far });
    camera.updateProjectionMatrix();
  };

  const typing = (e) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
  window.addEventListener('keydown', (e) => {
    if (!api.active || typing(e)) return;
    keys[e.code] = true;
    if (e.code === 'Space') {
      e.preventDefault();
      if (floorTime > 0) {
        velocity.y = spawn.jump;
        floorTime = 0;
        anim = '';
        avatar.play('Jump_Start');
      }
    }
    if (e.code === 'KeyT' && !e.repeat) firstPerson = !firstPerson;
    if (e.code === 'KeyC' && !e.repeat) api.view = (api.view + 1) % (cameras.length + 1);
  });
  window.addEventListener('keyup', (e) => (keys[e.code] = false));
  document.addEventListener('mousemove', (e) => {
    if (!api.active || document.pointerLockElement !== canvas) return;
    yaw -= e.movementX * 0.0022;
    pitch = Math.max(-1.4, Math.min(1.4, pitch - e.movementY * 0.0022));
  });
  canvas.addEventListener('click', () => {
    if (api.active && document.pointerLockElement !== canvas) try { canvas.requestPointerLock?.()?.catch?.(() => {}); } catch { /* */ }
  });

  function physics(h) {
    const speed = keys.ShiftLeft || keys.ShiftRight ? spawn.runSpeed : spawn.walkSpeed;
    const k = Math.min(1, (floorTime > 0 ? 14 : 2.5) * h);
    velocity.x += (wish.x * speed - velocity.x) * k;
    velocity.z += (wish.z * speed - velocity.z) * k;
    velocity.y -= world.gravity * h;
    capsule.translate(step.copy(velocity).multiplyScalar(h));
    const hit = octree?.capsuleIntersect(capsule);
    floorTime -= h;
    if (hit) {
      if (hit.normal.y > 0.5) {
        floorTime = 0.12;
        if (velocity.y < 0) velocity.y = 0;
      } else velocity.addScaledVector(hit.normal, -Math.min(0, hit.normal.dot(velocity)));
      if (hit.depth >= 1e-10) capsule.translate(hit.normal.multiplyScalar(hit.depth));
    }
  }

  api.update = (dt) => {
    if (!api.active) return;
    dt = Math.min(dt, 0.05);
    // Walk: W/A/S/D by position on the keyboard (Z/Q/S/D on AZERTY), relative to the view.
    const mx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
    const my = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
    wish.set(Math.cos(yaw) * mx - Math.sin(yaw) * my, 0, -Math.sin(yaw) * mx - Math.cos(yaw) * my);
    if (wish.lengthSq() > 0) wish.normalize();
    for (let i = 0; i < 5; i++) physics(dt / 5);
    if (capsule.start.y < world.killY) place();

    feet.copy(capsule.start).y -= RADIUS;
    head.copy(feet).y += spawn.cameraHeight;
    const moving = Math.hypot(velocity.x, velocity.z);

    // The character turns towards where it is going (or looks ahead in first person).
    const aim = firstPerson ? yaw + Math.PI : moving > 0.3 && wish.lengthSq() > 0 ? Math.atan2(wish.x, wish.z) : facing;
    let d = aim - facing;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    facing += d * Math.min(1, dt * 12);
    avatar.root.position.copy(feet);
    avatar.root.rotation.y = facing;
    const want = floorTime <= 0 ? 'Jump_Loop' : moving > (spawn.walkSpeed + spawn.runSpeed) / 2 ? 'Jog_Fwd_Loop' : moving > 0.4 ? 'Walk_Loop' : 'Idle_Loop';
    if (avatar.ready && want !== anim && !(want === 'Jump_Loop' && velocity.y > 0.5)) {
      anim = want;
      avatar.play(want);
    }
    avatar.update(dt);

    const fixed = api.view > 0 ? cameras[api.view - 1] : null;
    avatar.root.visible = !!fixed || !firstPerson;
    if (fixed) {
      const c = fixed.camera;
      c.updateWorldMatrix(true, false);
      c.matrixWorld.decompose(camera.position, camera.quaternion, step);
      if (fixed.follow) camera.lookAt(head);
      Object.assign(camera, { fov: c.fov, near: c.near, far: c.far });
    } else {
      camera.rotation.set(pitch, yaw, 0, 'YXZ');
      camera.position.copy(head);
      Object.assign(camera, { fov: 68, near: 0.05, far: saved.far });
      if (!firstPerson) {
        // Stand back over the shoulder, as far as the level allows.
        camera.getWorldDirection(dir).negate();
        head.y += 0.25;
        let back = spawn.cameraDistance;
        const hit = octree?.rayIntersect(ray.set(head, dir));
        if (hit && hit.distance - 0.25 < back) back = Math.max(0.4, hit.distance - 0.25);
        camera.position.copy(head).addScaledVector(dir, back);
      }
    }
    camera.updateProjectionMatrix();
  };

  return api;
}
