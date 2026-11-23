// ---- Menu principal : un niveau brutaliste ------------------------------------
// Le menu est un lieu : une salle des portes en béton brut, loin de la
// galerie. Une porte par destination, son nom coulé dans le linteau. On
// choisit (flèches, chiffres, survol, toucher) : la caméra glisse devant la
// porte, sa fente de lumière s'allume ; Entrée ou un clic, on y entre.
//
// Peu coûteux à animer : quelques dizaines de boîtes figées (matrices
// gelées), aucune simulation, une caméra sur rail et une lueur par porte.
//
// opts: THREE, scene, camera, dom (canvas), at (Vector3), box(w,h,d) → géométrie,
//       wallMat, floorMat, groups() → [{ title, items: [{ id, name, desc, can, href?, badge? }] }],
//       last() → id de la dernière visite, onPick(id)
const FINE = matchMedia('(pointer:fine)').matches;

export function createMenuLevel(opts) {
  const { THREE, scene, camera, dom, at } = opts;
  const root = new THREE.Group();
  root.visible = false;
  scene.add(root);

  // ---- La salle ----
  const GAP = 4.2;          // entraxe des portes
  const DOOR_Z = -5;        // plan des portes
  const PW = 2.9, PH = 6.4, PD = 1.5; // portique : largeur, hauteur, profondeur
  const OW = 1.5, OH = 3.5; // ouverture
  const ROOM_D = 8.25;      // profondeur de la salle derrière chaque porte
  const solid = (w, h, d, x, y, z, mat = opts.wallMat, shadow = true) => {
    const m = new THREE.Mesh(opts.box(w, h, d), mat);
    m.position.set(at.x + x, at.y + y, at.z + z);
    m.castShadow = shadow;
    m.receiveShadow = true;
    m.updateMatrix();
    m.matrixAutoUpdate = false;
    root.add(m);
    return m;
  };
  const ink = new THREE.Color('#2b302d');
  const glowOn = new THREE.Color('#fff3dc'), glowOff = new THREE.Color('#1c1f1d');
  let doors = [], flat = [], built = '';

  // Nom coulé dans le linteau : une texture par porte, tracée une fois.
  function nameTexture(n, name) {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#' + ink.getHexString();
    g.textBaseline = 'middle';
    let px = 150;
    g.font = `800 ${px}px Inter, "DM Sans", sans-serif`;
    const w = g.measureText(name).width;
    if (w > 940) { px = Math.floor(px * 940 / w); g.font = `800 ${px}px Inter, "DM Sans", sans-serif`; }
    g.fillText(name, 40, 150);
    g.font = '500 44px Inter, "DM Sans", sans-serif';
    g.fillText(String(n).padStart(2, '0'), 44, 42);
    g.fillRect(120, 38, 860, 6); // le trait : la barre d'INGA
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  function build() {
    const groups = opts.groups().filter((g) => g.items.length);
    const sig = groups.map((g) => g.title + ':' + g.items.map((s) => s.id).join(',')).join('|');
    if (sig === built) return;
    built = sig;
    for (const c of [...root.children]) { root.remove(c); c.geometry?.dispose(); if (c.userData.own) { c.material.map?.dispose(); c.material.dispose(); } }
    flat = groups.flatMap((g) => g.items.map((s) => ({ ...s, group: g.title })));
    const n = flat.length;
    const span = (n - 1) * GAP;
    const W = span + 26;
    // Sol d'une coulée, mur du fond, deux refends, une poutre-toit en porte-à-faux.
    solid(W, 0.4, 46, 0, -0.2, 4, opts.floorMat, false);
    solid(W, 15, 1.2, 0, 7.5, DOOR_Z - 9.6);
    solid(1.4, 15, 22, -W / 2 + 0.7, 7.5, DOOR_Z + 0.8);
    solid(1.4, 11, 9, W / 2 - 0.7, 5.5, DOOR_Z - 5.4);
    solid(W - 5, 1.5, 5.4, -2.5, 10.4, DOOR_Z - 1.2);
    solid(1.6, 9.65, 1.6, span / 2 + 5.4, 4.825, DOOR_Z + 0.6);
    // Un banc long et bas au premier plan : l'échelle humaine.
    solid(Math.max(6, span * 0.5), 0.45, 0.9, -span * 0.18, 0.225, DOOR_Z + 6.4);
    // Cloisons entre les salles, et le mur qui ferme l'intervalle entre deux portiques.
    for (let i = 0; i <= n; i++) {
      const x = -span / 2 + (i - 0.5) * GAP;
      solid(0.3, 6.6, ROOM_D, x, 3.3, DOOR_Z - PD / 2 - ROOM_D / 2);
      solid(GAP - PW, 6.6, 0.5, x, 3.3, DOOR_Z - PD / 2 + 0.25);
    }
    doors = flat.map((s, i) => {
      const x = -span / 2 + i * GAP;
      const h = PH + ((i * 7) % 3) * 0.55; // hauteurs décalées, sans hasard
      const jw = (PW - OW) / 2;
      solid(jw, h, PD, x - (OW + jw) / 2, h / 2, DOOR_Z);
      solid(jw, h, PD, x + (OW + jw) / 2, h / 2, DOOR_Z);
      solid(OW, h - OH, PD, x, OH + (h - OH) / 2, DOOR_Z);
      // Derrière la porte, une salle étroite ; au fond, la fente de lumière :
      // c'est elle que l'on franchit pour entrer dans le niveau.
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 4.4), new THREE.MeshBasicMaterial({ color: glowOff.clone(), fog: false }));
      glow.position.set(at.x + x, at.y + 2.2, at.z + DOOR_Z - PD / 2 - ROOM_D + 0.03);
      glow.userData.own = true;
      // Sa lumière au sol : une nappe additive, sans éclairage réel.
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(OW * 1.5, 5), new THREE.MeshBasicMaterial({ color: '#ffe9c4', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, map: poolTexture() }));
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(at.x + x, at.y + 0.012, at.z + DOOR_Z + PD / 2 + 2.3);
      pool.userData.own = true;
      const label = new THREE.Mesh(new THREE.PlaneGeometry(PW - 0.3, (PW - 0.3) / 4), new THREE.MeshStandardMaterial({ map: nameTexture(i + 1, s.name), transparent: true, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2 }));
      label.position.set(at.x + x, at.y + OH + 0.62, at.z + DOOR_Z + PD / 2 + 0.004);
      label.userData.own = true;
      for (const m of [glow, pool, label]) { m.updateMatrix(); m.matrixAutoUpdate = false; root.add(m); }
      const hit = new THREE.Box3(new THREE.Vector3(at.x + x - PW / 2, at.y, at.z + DOOR_Z - PD / 2), new THREE.Vector3(at.x + x + PW / 2, at.y + h, at.z + DOOR_Z + PD / 2));
      return { x, glow, pool, label, hit, k: 0 };
    });
    // Les polices arrivent parfois après : on retrace les noms.
    document.fonts?.ready.then(() => { if (built !== sig) return; doors.forEach((d, i) => { d.label.material.map.dispose(); d.label.material.map = nameTexture(i + 1, flat[i].name); d.label.material.needsUpdate = true; }); });
  }
  let _pool = null;
  function poolTexture() {
    if (_pool) return _pool;
    const c = document.createElement('canvas');
    c.width = 64; c.height = 256;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#fff'); gr.addColorStop(1, '#000');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 256);
    const side = g.createLinearGradient(0, 0, 64, 0);
    side.addColorStop(0, '#000'); side.addColorStop(0.25, '#0000'); side.addColorStop(0.75, '#0000'); side.addColorStop(1, '#000');
    g.fillStyle = side; g.fillRect(0, 0, 64, 256);
    _pool = new THREE.CanvasTexture(c);
    return _pool;
  }

  // ---- Le cartel (DOM) : ce qu'il y a derrière la porte choisie ----
  const el = document.createElement('div');
  el.className = 'ml';
  el.innerHTML = `<div class="ml-card"><div class="ml-eyebrow"></div><h1></h1><p></p><ul></ul><button type="button" class="ml-go"></button></div>
    <nav class="ml-index" aria-label="Destinations"></nav><div class="ml-hint"></div><div class="ml-fade"></div><button type="button" class="ml-walk"></button>`;
  document.body.append(el);
  const [card, index, hint, fade, walkBtn] = el.children;
  walkBtn.addEventListener('click', (e) => { e.stopPropagation(); opts.onWalk?.(!M.walking); });
  const [eyebrow, h1, desc, list, go] = card.children;
  let idxBtns = [];
  const M = { root, active: false, walking: false, show, hide, update, setWalking, near: () => near, use, spawn: () => new THREE.Vector3(at.x + camX, at.y + 1.58, at.z + DOOR_Z + 7.5), get sel() { return sel; } };
  let near = null;
  let sel = 0, leaving = 0, leaveId = null, camX = 0, born = 0;

  function paint() {
    const s = flat[sel];
    if (!s) return;
    eyebrow.textContent = `MENU PRINCIPAL · ${s.group} · ${String(sel + 1).padStart(2, '0')}/${String(flat.length).padStart(2, '0')}`;
    h1.textContent = s.name;
    desc.textContent = s.desc;
    list.innerHTML = (s.can || []).slice(0, 3).map(([what]) => `<li>${what}</li>`).join('');
    go.innerHTML = `${s.href ? 'OUVRIR ↗' : 'ENTRER'}${FINE ? ' <kbd>Entrée</kbd>' : ''}${s.badge ? `<small>${s.badge}</small>` : s.id === opts.last() ? '<small>DERNIÈRE VISITE</small>' : ''}`;
    idxBtns.forEach((b, i) => b.classList.toggle('sel', i === sel));
    idxBtns[sel]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function select(i) {
    if (i === sel || leaving || !flat[i]) return;
    sel = i;
    paint();
  }
  function pick(i = sel) {
    if (leaving || !flat[i]) return;
    sel = i;
    paint();
    leaving = 1e-4; // la caméra entre dans la porte, puis on part
    leaveId = flat[i].id;
    el.classList.add('leaving');
  }
  function show(preferId) {
    build();
    index.innerHTML = '';
    let lastGroup = '';
    idxBtns = flat.map((s, i) => {
      if (s.group !== lastGroup) { lastGroup = s.group; const t = document.createElement('span'); t.className = 'ml-grp'; t.textContent = s.group; index.append(t); }
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `<i>${String(i + 1).padStart(2, '0')}</i>${s.name}${s.href ? ' ↗' : ''}`;
      b.addEventListener('click', (e) => { e.stopPropagation(); if (i === sel && !FINE) pick(i); else if (FINE) pick(i); else select(i); });
      b.addEventListener('pointerenter', () => { if (FINE) select(i); });
      index.append(b);
      return b;
    });
    walkBtn.innerHTML = `MARCHER DANS LE MENU${FINE ? ' <kbd>T</kbd>' : ''}`;
    hint.innerHTML = FINE ? `<kbd>←</kbd> <kbd>→</kbd> choisir · <kbd>1</kbd>–<kbd>${Math.min(9, flat.length)}</kbd> · <kbd>Entrée</kbd> ou clic entrer` : 'Touchez une destination, puis ENTRER';
    sel = Math.max(0, flat.findIndex((s) => s.id === (preferId || opts.last())));
    leaving = 0; leaveId = null;
    camX = doors[sel]?.x || 0;
    born = performance.now();
    for (const d of doors) d.k = 0;
    M.active = true;
    M.walking = false; near = null;
    el.classList.remove('walking');
    root.visible = true;
    el.classList.remove('leaving');
    el.classList.add('open');
    paint();
    update(0, 0);
  }
  // À pied dans le menu (T) : on marche jusqu'à une porte, on entre dans sa
  // salle ; la fente de lumière du fond mène au niveau.
  function setWalking(on) {
    M.walking = on;
    near = null;
    el.classList.toggle('walking', on);
    walkBtn.innerHTML = on ? `REVENIR AU MENU${FINE ? ' <kbd>T</kbd>' : ''}` : `MARCHER DANS LE MENU${FINE ? ' <kbd>T</kbd>' : ''}`;
    if (on) for (const d of doors) d.k = -1; // toutes les fentes s'allument
    else born = performance.now() - 1400;
    dom.style.cursor = '';
  }
  function use() { if (near) { const id = near.id; near = null; opts.onPick(id); } }
  function hide() {
    M.active = false;
    M.walking = false;
    el.classList.remove('walking');
    root.visible = false;
    el.classList.remove('open', 'leaving');
    dom.style.cursor = '';
  }
  go.addEventListener('click', (e) => { e.stopPropagation(); pick(); });

  // ---- Souris sur les portes : un rayon contre leurs boîtes, pas de maillage ----
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), _p = new THREE.Vector3();
  const doorAt = (e) => {
    ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    let best = -1, bd = Infinity;
    doors.forEach((d, i) => { const h = ray.ray.intersectBox(d.hit, _p); if (h) { const dist = h.distanceTo(ray.ray.origin); if (dist < bd) { bd = dist; best = i; } } });
    return best;
  };
  dom.addEventListener('pointermove', (e) => {
    if (!M.active || M.walking || leaving || e.pointerType === 'touch') return;
    const i = doorAt(e);
    dom.style.cursor = i >= 0 ? 'pointer' : '';
    if (i >= 0) select(i);
  });
  dom.addEventListener('click', (e) => {
    if (!M.active || M.walking || leaving) return;
    const i = doorAt(e);
    if (i < 0) return;
    e.stopPropagation();
    if (FINE || i === sel) pick(i); else select(i);
  });
  // Clavier : rien ne passe au jeu tant que le menu est le niveau en cours.
  window.addEventListener('keydown', (e) => {
    if (!M.active || !opts.keysActive()) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const n = flat.length;
    const d = /^(Digit|Numpad)([1-9])$/.exec(e.code);
    let used = true;
    if (d) { if (!e.repeat && +d[2] <= n) pick(+d[2] - 1); }
    else if (e.code === 'ArrowRight' || e.code === 'KeyD') select((sel + 1) % n);
    else if (e.code === 'ArrowLeft' || e.code === 'KeyA' || e.code === 'KeyQ') select((sel + n - 1) % n);
    else if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space' || e.code === 'KeyE') { if (!e.repeat) pick(); }
    else if (e.code === 'Tab') { /* pas de sélecteur par-dessus le menu */ }
    else used = false;
    if (used) e.preventDefault();
    // Échap (menu) et les touches de fonction passent ; le reste s'arrête ici.
    if (used || !(e.code === 'Escape' || e.code === 'KeyT' || /^F\d+$/.test(e.code))) e.stopImmediatePropagation();
  }, true);

  // ---- Animation : une caméra sur rail, une lueur par porte ----
  const _look = new THREE.Vector3();
  function update(dt, t) {
    if (!M.active) return;
    if (M.walking) {
      for (const o of doors) if (o.k !== 1) { o.k = 1; o.glow.material.color.copy(glowOn); o.pool.material.opacity = 0.5; o.pool.visible = true; }
      // Dans une salle : on propose d'entrer ; au contact de la lumière, on entre.
      near = null;
      const lz = camera.position.z - at.z, lx = camera.position.x - at.x;
      if (lz < DOOR_Z - PD / 2 + 0.4) for (let i = 0; i < doors.length; i++) {
        if (Math.abs(lx - doors[i].x) > GAP / 2) continue;
        near = { type: 'door', id: flat[i].id, name: flat[i].name };
        if (sel !== i) { sel = i; camX = doors[i].x; }
        if (lz < DOOR_Z - PD / 2 - ROOM_D + 1.0) { const id = flat[i].id; near = null; opts.onPick(id); }
        break;
      }
      return;
    }
    const d = doors[sel];
    if (!d) return;
    camX += (d.x - camX) * (1 - Math.exp(-dt * 3.2));
    for (let i = 0; i < doors.length; i++) {
      const o = doors[i];
      const want = i === sel ? 1 : 0;
      const k = o.k + (want - o.k) * (1 - Math.exp(-dt * 5));
      if (Math.abs(k - o.k) > 1e-4 || dt === 0) {
        o.k = k;
        o.glow.material.color.copy(glowOff).lerp(glowOn, k);
        o.pool.material.opacity = k * 0.5;
        o.pool.visible = k > 0.01;
      }
    }
    // Arrivée : un léger travelling avant ; départ : on entre dans la porte.
    const arrive = 1 - Math.min(1, (performance.now() - born) / 1400);
    let push = 0;
    if (leaving) {
      leaving = Math.min(1, leaving + dt / 0.75);
      push = leaving * leaving * (3 - 2 * leaving);
      fade.style.opacity = String(Math.max(0, (leaving - 0.45) / 0.55));
      if (leaving >= 1) { const id = leaveId; leaving = 0; leaveId = null; opts.onPick(id); if (M.active) { fade.style.opacity = '0'; el.classList.remove('leaving'); } return; }
    } else if (fade.style.opacity !== '0') fade.style.opacity = '0';
    const sway = Math.sin(t * 0.23) * 0.12;
    const narrow = innerWidth < innerHeight; // téléphone debout : plus de recul
    const zFar = (narrow ? 12.5 : 8.6) + arrive * arrive * 2.2;
    const z = THREE.MathUtils.lerp(DOOR_Z + zFar, DOOR_Z + 0.2, push);
    // Écran large : le cartel occupe la gauche, la porte choisie se tient à droite du centre.
    const off = (narrow ? 0 : 2.1) * (1 - push);
    camera.position.set(at.x + THREE.MathUtils.lerp(camX, d.x, push) - off + sway * (1 - push), at.y + THREE.MathUtils.lerp(1.72, 1.6, push) + Math.sin(t * 0.31) * 0.02, at.z + z);
    _look.set(at.x + THREE.MathUtils.lerp(camX, d.x, push) - off * 0.75, at.y + THREE.MathUtils.lerp(narrow ? 3.4 : 2.7, 1.7, push), at.z + DOOR_Z);
    camera.lookAt(_look);
  }
  return M;
}
