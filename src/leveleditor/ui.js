import { CATEGORIES, ICON, TABS, getPath } from '../engine/schema.js';

// The right-hand bar: the list of everything in the level (grouped by kind)
// and, under it, the details page of the selected element, in tabs of form
// fields generated from schema.js.
//
// `ed` is the editor: level(), el(id), selected(), select(id), change(el,
// field, value, commit), action(name, el), add(type), rename, toggle…

export function h(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c);
  return e;
}

const fmt = (v) => String(+Number(v).toFixed(4));
const clamp = (v, f) => Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, v));

// A number box; dragging `grip` left and right scrubs the value.
function numberBox(f, get, live, commit, grip) {
  const input = h('input', { type: 'number', step: f.step ?? 0.1, min: f.min, max: f.max });
  input.value = fmt(get());
  input.addEventListener('input', () => {
    const v = parseFloat(input.value);
    if (!Number.isNaN(v)) live(clamp(v, f));
  });
  input.addEventListener('change', () => {
    let v = parseFloat(input.value);
    if (Number.isNaN(v)) v = get();
    v = clamp(v, f);
    input.value = fmt(v);
    commit(v);
  });
  input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur());
  if (grip) {
    grip.classList.add('scrub');
    grip.title = 'Drag to change';
    let start = null;
    grip.addEventListener('pointerdown', (e) => {
      start = { x: e.clientX, v: Number(get()) || 0 };
      grip.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    grip.addEventListener('pointermove', (e) => {
      if (!start) return;
      const step = (f.step ?? 0.1) * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
      const v = clamp(start.v + Math.round((e.clientX - start.x) / 3) * step, f);
      input.value = fmt(v);
      live(v);
    });
    const end = () => {
      if (!start) return;
      start = null;
      commit(clamp(parseFloat(input.value) || 0, f));
    };
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  }
  return input;
}

// A picture as a data URL no larger than `max` pixels, to keep inside the level.
async function imageToDataUrl(file, max = 1024) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = h('canvas');
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.88);
}

export function createUI(ed, { outliner, inspector }) {
  const collapsed = new Set(), tabOf = {};
  let search = '', setters = [], filter = '';

  // --- The list ------------------------------------------------------------
  const list = h('div', { class: 'list' });
  const searchBox = h('input', { type: 'search', placeholder: 'Search…', class: 'search', oninput: () => { search = searchBox.value.trim().toLowerCase(); drawList(); } });
  outliner.append(h('div', { class: 'pane-head' }, h('span', {}, 'Outliner'), searchBox), list);

  function row(el) {
    const sel = ed.isSelected(el.id);
    const name = h('span', { class: 'name', title: 'Double-click to rename' }, el.name);
    name.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const input = h('input', { class: 'rename', value: el.name });
      name.replaceWith(input);
      input.focus();
      input.select();
      const done = (ok) => {
        if (ok && input.value.trim()) ed.change(el, { key: 'name' }, input.value.trim(), true);
        else drawList();
      };
      input.addEventListener('blur', () => done(true));
      input.addEventListener('keydown', (k) => { if (k.key === 'Enter') input.blur(); if (k.key === 'Escape') { input.value = ''; input.blur(); } k.stopPropagation(); });
    });
    const r = h('div', { class: `row${sel ? ' sel' : ''}${el.visible === false ? ' hidden' : ''}`, onclick: (e) => ed.select(el.id, e), 'data-id': el.id }, h('span', { class: 'icon' }, ICON[el.type]), name);
    if (el.type !== 'world') {
      r.append(
        h('button', { class: `mini${el.locked ? ' on' : ''}`, title: el.locked ? 'Unlock' : 'Lock', onclick: (e) => { e.stopPropagation(); ed.change(el, { key: 'locked' }, !el.locked, true); } }, el.locked ? '🔒' : '·'),
        h('button', { class: 'mini eye', title: el.visible === false ? 'Show' : 'Hide', onclick: (e) => { e.stopPropagation(); ed.change(el, { key: 'visible' }, el.visible === false, true); } }, el.visible === false ? '○' : '●'),
      );
    }
    return r;
  }

  function drawList() {
    const level = ed.level();
    list.replaceChildren();
    for (const cat of CATEGORIES) {
      const all = cat.type === 'world' ? [level.world] : level.elements.filter((e) => e.type === cat.type);
      const items = search ? all.filter((e) => e.name.toLowerCase().includes(search)) : all;
      if (search && !items.length) continue;
      const open = !collapsed.has(cat.type) || !!search;
      const head = h('div', { class: 'group', onclick: () => { collapsed.has(cat.type) ? collapsed.delete(cat.type) : collapsed.add(cat.type); drawList(); } },
        h('span', { class: 'caret' }, open ? '▾' : '▸'), h('span', { class: 'label' }, cat.label), h('span', { class: 'count' }, cat.type === 'world' ? '' : String(all.length)));
      if (cat.type !== 'world') head.append(h('button', { class: 'mini add', title: `Add to ${cat.label.toLowerCase()}`, onclick: (e) => { e.stopPropagation(); ed.addMenu(e.currentTarget, cat.type); } }, '+'));
      list.append(head);
      if (open) {
        for (const el of items) list.append(row(el));
        if (!all.length) list.append(h('div', { class: 'empty' }, 'None yet'));
      }
    }
  }

  // --- The details page ----------------------------------------------------
  function control(el, f, redraw) {
    const get = () => ed.get(el, f.key);
    const live = (v) => ed.change(el, f, v, false);
    const commit = (v) => ed.change(el, f, v, true);
    const label = h('label', {}, f.label, f.unit ? h('i', {}, ` ${f.unit}`) : null);
    const wrap = (...c) => h('div', { class: 'field', title: f.hint || null }, label, h('div', { class: 'control' }, ...c));

    switch (f.type) {
      case 'section': return h('div', { class: 'section' }, f.label);
      case 'note': return h('p', { class: 'note' }, f.text);
      case 'buttons': return h('div', { class: 'buttons' }, f.buttons.map((b) => h('button', { onclick: () => ed.action(b.action, el) }, b.label)));
      case 'number': {
        const input = numberBox(f, get, live, commit, label);
        setters.push({ key: f.key, set: (v) => document.activeElement !== input && (input.value = fmt(v)) });
        return wrap(input, f.dice ? h('button', { class: 'mini', title: 'Random', onclick: () => { commit(Math.floor(Math.random() * 9999)); redraw(); } }, '⚄') : null);
      }
      case 'range': {
        const slider = h('input', { type: 'range', min: f.min, max: f.max, step: f.step });
        slider.value = get();
        const box = numberBox(f, get, (v) => { slider.value = v; live(v); }, (v) => { slider.value = v; commit(v); }, label);
        slider.addEventListener('input', () => { box.value = fmt(slider.value); live(Number(slider.value)); });
        slider.addEventListener('change', () => commit(Number(slider.value)));
        return wrap(slider, box);
      }
      case 'vec2':
      case 'vec3': {
        const axes = f.type === 'vec3' ? ['X', 'Y', 'Z'] : ['X', 'Y'];
        const boxes = axes.map((a, i) => {
          const tag = h('b', { class: `axis ${a.toLowerCase()}` }, a);
          const put = (fn) => (v) => { const arr = [...get()]; arr[i] = v; fn(arr); };
          return [tag, numberBox(f, () => get()[i], put(live), put(commit), tag)];
        });
        setters.push({ key: f.key, set: (v) => boxes.forEach(([, b], i) => document.activeElement !== b && (b.value = fmt(v[i]))) });
        return h('div', { class: 'field wide', title: f.hint || null }, label, h('div', { class: 'control vec' }, boxes.flat()));
      }
      case 'color': {
        const pick = h('input', { type: 'color' }), text = h('input', { type: 'text', class: 'hex', maxlength: 7, spellcheck: 'false' });
        pick.value = text.value = get();
        pick.addEventListener('input', () => { text.value = pick.value; live(pick.value); });
        pick.addEventListener('change', () => commit(pick.value));
        text.addEventListener('change', () => {
          if (/^#[0-9a-f]{6}$/i.test(text.value)) { pick.value = text.value; commit(text.value); } else text.value = get();
        });
        return wrap(pick, text);
      }
      case 'bool': {
        const box = h('input', { type: 'checkbox' });
        box.checked = !!get();
        box.addEventListener('change', () => { commit(box.checked); redraw(); });
        return h('div', { class: 'field check', title: f.hint || null }, h('label', {}, box, h('span', {}, f.label)));
      }
      case 'select': {
        const sel = h('select', {}, f.options.map(([v, l]) => h('option', { value: v }, l)));
        sel.value = String(get());
        sel.addEventListener('change', () => {
          const o = f.options.find(([v]) => String(v) === sel.value);
          commit(o[0]);
          redraw();
        });
        return wrap(sel);
      }
      case 'surface': {
        const sel = h('select', {}, h('option', { value: '' }, 'None'), ed.assets().surfaces.map((s) => h('option', { value: s }, s.replace(/_/g, ' '))));
        if (get() && !ed.assets().surfaces.includes(get())) sel.append(h('option', { value: get() }, get()));
        sel.value = get() || '';
        sel.addEventListener('change', () => commit(sel.value));
        return wrap(sel);
      }
      case 'model': {
        const sel = h('select', {}, h('option', { value: '' }, 'Choose…'), ed.assets().models.map((m) => h('option', { value: m }, m.split('/').pop())));
        const text = h('input', { type: 'text', placeholder: '/models/thing.glb', spellcheck: 'false' });
        sel.value = ed.assets().models.includes(get()) ? get() : '';
        text.value = get() || '';
        sel.addEventListener('change', () => { text.value = sel.value; commit(sel.value); });
        text.addEventListener('change', () => commit(text.value.trim()));
        return h('div', { class: 'field wide', title: f.hint || null }, label, h('div', { class: 'control stack' }, sel, text));
      }
      case 'image': {
        const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
        const thumb = h('span', { class: 'thumb' });
        const show = () => (thumb.style.backgroundImage = get() ? `url("${get()}")` : '');
        show();
        file.addEventListener('change', async () => {
          if (!file.files[0]) return;
          commit(await imageToDataUrl(file.files[0]));
          show();
        });
        return wrap(thumb, h('button', { onclick: () => file.click() }, 'Choose…'), h('button', { class: 'mini', title: 'Remove', onclick: () => { commit(''); show(); } }, '✕'), file);
      }
      case 'heightmap': {
        const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
        file.addEventListener('change', () => file.files[0] && ed.action('heightmap', el, file.files[0]));
        return wrap(h('button', { onclick: () => file.click() }, 'Import…'), file);
      }
      case 'actor': {
        const others = ed.level().elements.filter((x) => x !== el);
        const sel = h('select', {}, h('option', { value: '' }, 'None'), others.map((x) => h('option', { value: x.id }, `${ICON[x.type]} ${x.name}`)));
        sel.value = others.some((x) => x.id === get()) ? get() : '';
        sel.addEventListener('change', () => commit(sel.value));
        return wrap(sel);
      }
      case 'level': {
        const names = ed.assets().levels;
        const sel = h('select', {}, h('option', { value: '' }, 'None'), names.map((n) => h('option', { value: n }, n)));
        if (get() && !names.includes(get())) sel.append(h('option', { value: get() }, get()));
        sel.value = get() || '';
        sel.addEventListener('change', () => commit(sel.value));
        return wrap(sel);
      }
      default: {
        const text = h('input', { type: 'text' });
        text.value = get() ?? '';
        text.addEventListener('change', () => commit(text.value));
        return wrap(text);
      }
    }
  }

  function drawDetails() {
    const el = ed.el(ed.selected());
    setters = [];
    inspector.replaceChildren();
    if (!el) {
      inspector.append(h('div', { class: 'pane-head' }, h('span', {}, 'Details')), h('div', { class: 'nothing' }, h('b', {}, 'Nothing selected'), h('p', {}, 'Select an actor in the Outliner or in the viewport to see and edit its details.')));
      return;
    }
    const tabs = TABS[el.type];
    const current = tabs.find((t) => t.id === tabOf[el.type]) || tabs[0];
    const name = h('input', { class: 'title', value: el.name, spellcheck: 'false' });
    name.addEventListener('change', () => ed.change(el, { key: 'name' }, name.value.trim() || el.name, true));
    const kind = CATEGORIES.find((c) => c.type === el.type).one;
    const more = ed.count() - 1;
    const find = h('input', { type: 'search', class: 'search', placeholder: 'Search details…', value: filter });
    find.addEventListener('input', () => {
      filter = find.value;
      drawDetails();
      const again = inspector.querySelector('.pane-head .search');
      again.focus();
      again.setSelectionRange(filter.length, filter.length);
    });
    inspector.append(
      h('div', { class: 'pane-head' }, h('span', {}, 'Details'), find),
      h('div', { class: 'details-head' }, h('span', { class: 'icon big' }, ICON[el.type]), h('div', { class: 'who' }, name, h('small', {}, more > 0 ? `${kind} · and ${more} more selected` : kind)),
        el.type !== 'world' && h('button', { class: 'mini', title: 'Duplicate (Ctrl+D)', onclick: () => ed.action('duplicate', el) }, '⧉'),
        el.type !== 'world' && h('button', { class: 'mini danger', title: 'Delete (Del)', onclick: () => ed.action('delete', el) }, '🗑')),
      h('div', { class: 'tabs' }, tabs.map((t) => h('button', { class: t === current ? 'on' : '', onclick: () => { tabOf[el.type] = t.id; ed.tabChanged(el, t.id); drawDetails(); } }, t.label))),
    );
    const form = h('div', { class: 'form' });
    const q = filter.trim().toLowerCase();
    const fields = q ? tabs.flatMap((t) => t.fields).filter((f) => f.key && f.label.toLowerCase().includes(q)) : current.fields;
    for (const f of fields) if (!f.show || f.show(el)) form.append(control(el, f, drawDetails));
    if (q && !form.children.length) form.append(h('p', { class: 'note' }, 'No property matches.'));
    inspector.append(form);
    ed.tabChanged(el, current.id);
  }

  return {
    drawList,
    drawDetails,
    draw() { drawList(); drawDetails(); },
    // Fresh values in the open form (while the gizmo drags, say).
    refresh(el, keys) { for (const s of setters) if (keys.includes(s.key)) s.set(getPath(el, s.key)); },
    reveal(id) { list.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' }); },
  };
}
