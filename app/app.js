// ---- L'atelier de scan INGA : de la série de photos au fichier de l'œuvre ----
// Étapes : l'œuvre · les photos · les coins · les lampes · le relief · la
// couleur · l'accrochage · le fichier fini (<id>.oeuvre.zip), que l'on
// installe dans la galerie (bouton, ou outils/installer.mjs).
import { lightFromAzEl, estimateAzimuths, flatField, solveNormals, detilt, integrate, resample, blur } from './toile/photometrie.js';
import { redresser } from './toile/redresser.js';
import { cartesToile, LIN, SRGB } from './toile/cartes.js';
import { writeZip } from '../lib/zip.mjs';

const $ = (s) => document.querySelector(s);
const ETAPES = ['L\'œuvre', 'Photos', 'Coins', 'Lampes', 'Relief', 'Couleur', 'Accrochage', 'Fichier fini'];
const ART_RELIEF = 0.003; // (galerie, src/main.js : amplitude = ART_RELIEF × hauteur affichée × relief)
const TRAVAIL = 2048;     // grand côté de l'image de travail (px)
const ID_OK = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DIRS = [['auto', null], ['à droite', 0], ['en haut à droite', 45], ['en haut', 90], ['en haut à gauche', 135], ['à gauche', 180], ['en bas à gauche', 225], ['en bas', 270], ['en bas à droite', 315]];
const pause = () => new Promise((r) => setTimeout(r, 0));
const dire = (t, cls = '') => { const j = $('#journal'); j.textContent = t; j.className = cls; };
const slug = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
const estHeic = (f) => /\.hei[cf]$/i.test(f.name) || /heic|heif/i.test(f.type);

const S = { etape: 0, files: [], heic: false, photos: [], ow: 0, oh: 0, sum: null, res: null, force: 1, rgb: null, coul: { img: null }, config: null, zip: null, idManuel: false };

// ---- les coins (avec une loupe ; on peut faire glisser un coin) ----
class Coins {
  constructor(vue, loupe, aide, change) {
    Object.assign(this, { v: vue, l: loupe, a: aide, change, img: null, c: [], drag: -1, k: 1 });
    vue.addEventListener('pointerdown', (e) => this.down(e));
    vue.addEventListener('pointermove', (e) => this.move(e));
    addEventListener('pointerup', () => this.up());
    vue.addEventListener('pointerleave', () => { this.l.style.display = 'none'; });
  }
  set(img) { this.img = img; this.k = Math.min(1, 980 / img.width); this.v.width = Math.round(img.width * this.k); this.v.height = Math.round(img.height * this.k); this.c = []; this.draw(); }
  pos(e) { const r = this.v.getBoundingClientRect(); return [(e.clientX - r.left) * (this.v.width / r.width) / this.k, (e.clientY - r.top) * (this.v.height / r.height) / this.k]; }
  down(e) {
    if (!this.img) return; const p = this.pos(e), r = this.v.getBoundingClientRect(), px = this.v.width / r.width;
    const i = this.c.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) * this.k / px < 16);
    if (i >= 0) { this.drag = i; this.v.setPointerCapture(e.pointerId); return; }
    if (this.c.length < 4) { this.c.push(p); this.draw(); this.change(); }
  }
  move(e) { if (!this.img) return; const p = this.pos(e); if (this.drag >= 0) { this.c[this.drag] = p; this.draw(); } this.loupe(p); }
  up() { if (this.drag >= 0) { this.drag = -1; this.change(); } }
  loupe(p) {
    const g = this.l.getContext('2d'), Z = 170, s = 3; this.l.style.display = 'block';
    g.imageSmoothingEnabled = false; g.fillStyle = '#000'; g.fillRect(0, 0, Z, Z);
    g.drawImage(this.img, p[0] - Z / (2 * s), p[1] - Z / (2 * s), Z / s, Z / s, 0, 0, Z, Z);
    g.strokeStyle = '#ffcf6a'; g.beginPath(); g.moveTo(Z / 2, 0); g.lineTo(Z / 2, Z); g.moveTo(0, Z / 2); g.lineTo(Z, Z / 2); g.stroke();
  }
  draw() {
    const g = this.v.getContext('2d'), k = this.k;
    g.drawImage(this.img, 0, 0, this.v.width, this.v.height);
    g.strokeStyle = g.fillStyle = '#ffcf6a'; g.lineWidth = 2; g.font = '600 13px system-ui';
    this.c.forEach(([x, y], i) => { g.beginPath(); g.arc(x * k, y * k, 6, 0, 7); g.fill(); g.fillText(['HG', 'HD', 'BD', 'BG'][i], x * k + 9, y * k - 9); });
    if (this.c.length > 1) { g.beginPath(); this.c.forEach(([x, y], i) => (i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k))); if (this.c.length === 4) g.closePath(); g.stroke(); }
    const next = ['haut gauche', 'haut droit', 'bas droit', 'bas gauche'][this.c.length];
    this.a.textContent = next ? `Cliquer le coin ${next} de la toile (${this.c.length}/4).` : 'Les 4 coins sont placés. Ajuster en faisant glisser un coin si besoin.';
  }
}
const coins = new Coins($('#vue'), $('#loupe'), $('#coinsAide'), () => { S.photos = []; S.res = null; S.rgb = null; maj(); });
const coins2 = new Coins($('#vue2'), $('#loupe2'), $('#coul2Aide'), () => { if (coins2.c.length === 4) couleur(); maj(); });

// ---- navigation ----
function valide(i) {
  const l = +$('#lcm').value, h = +$('#hcm').value;
  switch (i) {
    case 0: return $('#titre').value.trim() && ID_OK.test($('#oid').value) && l > 0 && h > 0;
    case 1: return S.files.length >= 4 && !S.heic;
    case 2: return coins.c.length === 4;
    case 3: return S.photos.length === S.files.length && S.photos.length > 0;
    case 4: return !!S.res;
    case 5: return !!S.rgb;
    default: return true;
  }
}
const accessible = (i) => { for (let k = 0; k < i; k++) if (!valide(k)) return false; return true; };
function maj() {
  const nav = $('#etapes');
  if (!nav.children.length) ETAPES.forEach((t, i) => { const b = document.createElement('button'); b.textContent = `${i + 1}. ${t}`; b.onclick = () => aller(i); nav.appendChild(b); });
  [...nav.children].forEach((b, i) => { b.className = i === S.etape ? 'ici' : valide(i) && accessible(i) ? 'fait' : ''; b.disabled = !accessible(i); });
  document.querySelectorAll('section').forEach((s) => s.classList.toggle('ici', +s.dataset.etape === S.etape));
  $('#prec').disabled = S.etape === 0;
  $('#suiv').disabled = S.etape === ETAPES.length - 1 || !valide(S.etape);
}
async function aller(i) {
  if (i < 0 || i >= ETAPES.length || !accessible(i)) return;
  S.etape = i; maj(); scrollTo(0, 0);
  if (i === 3 && S.photos.length !== S.files.length) await preparer();
  if (i === 5 && !S.rgb) await couleur();
  if (i === 6) await accrochage();
  maj();
}
$('#prec').onclick = () => aller(S.etape - 1);
$('#suiv').onclick = () => aller(S.etape + 1);

// ---- 0. l'œuvre ----
for (const id of ['titre', 'oid', 'technique', 'annee', 'lcm', 'hcm', 'ecm', 'texte']) $('#' + id).addEventListener('input', () => {
  if (id === 'titre' && !S.idManuel) $('#oid').value = slug($('#titre').value);
  if (id === 'oid') S.idManuel = true;
  if (id === 'lcm' || id === 'hcm') { S.photos = []; S.res = null; S.rgb = null; }
  maj();
});
$('#majOeuvre').onchange = () => {
  const o = (S.config?.oeuvres || []).find((x) => x.id === $('#majOeuvre').value);
  if (!o) { S.idManuel = false; return; }
  $('#titre').value = o.titre || ''; $('#oid').value = o.id; S.idManuel = true;
  $('#technique').value = o.technique || ''; $('#annee').value = o.annee || ''; $('#lcm').value = o.largeur_cm || ''; $('#hcm').value = o.hauteur_cm || ''; $('#texte').value = o.texte || '';
  S.photos = []; S.res = null; S.rgb = null; maj();
};
async function chargerConfig() {
  try { S.config = await (await fetch('/api/config')).json(); } catch { S.config = { galerieOk: false, oeuvres: [] }; }
  const sel = $('#majOeuvre'); sel.length = 1;
  for (const o of S.config.oeuvres) { const op = document.createElement('option'); op.value = o.id; op.textContent = `${o.titre || o.id} (${o.id})`; sel.appendChild(op); }
  $('#galerie').value = S.config.galerie || '';
}

// ---- 1. les photos ----
async function prendre(files) {
  S.files = [...files].filter((f) => /image|hei[cf]/i.test(f.type) || /\.(jpe?g|png|webp|hei[cf])$/i.test(f.name)).sort((a, b) => a.name.localeCompare(b.name));
  S.heic = S.files.some(estHeic); S.photos = []; S.res = null; S.rgb = null;
  const info = $('#photosInfo');
  if (S.heic) { info.innerHTML = '<span class="erreur">Photos au format HEIC (iPhone) : le navigateur ne sait pas les ouvrir. Régler l\'iPhone sur JPEG (Réglages › Appareil photo › Formats › « Le plus compatible ») et refaire la série, ou les exporter en JPEG.</span>'; maj(); return; }
  if (!S.files.length) { info.textContent = ''; maj(); return; }
  const first = await createImageBitmap(S.files[0]);
  coins.set(first);
  info.innerHTML = `${S.files.length} photos (${first.width} × ${first.height} px) : ${S.files.map((f) => f.name).join(', ')}.` + (S.files.length < 4 ? ' <span class="erreur">Il en faut au moins 4.</span>' : S.files.length < 6 ? ' <span class="erreur">6 à 8 donnent un relief plus juste (les ombres portées sont écartées).</span>' : '');
  maj();
}
$('#fichiers').onchange = (e) => prendre(e.target.files);
const depot = $('#depot');
depot.addEventListener('dragover', (e) => { e.preventDefault(); depot.classList.add('survol'); });
depot.addEventListener('dragleave', () => depot.classList.remove('survol'));
depot.addEventListener('drop', (e) => { e.preventDefault(); depot.classList.remove('survol'); prendre(e.dataTransfer.files); });

// ---- 3. redresser, deviner la lampe ----
const tailleTravail = () => { const l = +$('#lcm').value, h = +$('#hcm').value, k = TRAVAIL / Math.max(l, h); return [Math.round(l * k), Math.round(h * k)]; };
async function lirePhoto(file, quad, ow, oh) {
  const bm = await createImageBitmap(file), c = new OffscreenCanvas(bm.width, bm.height), g = c.getContext('2d');
  g.drawImage(bm, 0, 0); bm.close();
  return redresser(g.getImageData(0, 0, c.width, c.height), quad, ow, oh);
}
async function preparer() {
  const [ow, oh] = tailleTravail(); S.ow = ow; S.oh = oh; S.photos = []; S.res = null; S.rgb = null;
  S.sum = [new Float32Array(ow * oh), new Float32Array(ow * oh), new Float32Array(ow * oh)];
  $('#photos').innerHTML = '';
  for (const [k, f] of S.files.entries()) {
    dire(`Redressement de la photo ${k + 1}/${S.files.length}…`); await pause();
    const r = await lirePhoto(f, coins.c, ow, oh), d = r.data, lum = new Float32Array(ow * oh);
    for (let i = 0; i < ow * oh; i++) { const R = LIN[d[i * 4]], G = LIN[d[i * 4 + 1]], B = LIN[d[i * 4 + 2]]; lum[i] = 0.2126 * R + 0.7152 * G + 0.0722 * B; S.sum[0][i] += R; S.sum[1][i] += G; S.sum[2][i] += B; }
    const tc = document.createElement('canvas'); tc.width = 160; tc.height = Math.round(160 * oh / ow);
    tc.getContext('2d').drawImage(await createImageBitmap(new ImageData(r.data, ow, oh)), 0, 0, tc.width, tc.height);
    S.photos.push({ file: f, lum, az: 0, over: null, thumb: tc });
  }
  const azs = estimateAzimuths(S.photos.map((p) => p.lum), ow, oh);
  const sel2 = $('#coulPrise'); sel2.length = 0;
  S.photos.forEach((p, k) => {
    p.az = azs[k] % 360;
    const box = document.createElement('div'), sel = document.createElement('select'); box.className = 'photo';
    for (const [t, v] of DIRS) { const o = document.createElement('option'); o.textContent = v === null ? `auto (${Math.round(p.az)}°)` : t; o.value = v === null ? '' : v; sel.appendChild(o); }
    sel.onchange = () => { p.over = sel.value === '' ? null : +sel.value; S.res = null; maj(); };
    box.append(p.thumb, document.createTextNode('lampe : '), sel); $('#photos').appendChild(box);
    const o = document.createElement('option'); o.value = k; o.textContent = `${k + 1}. ${p.file.name}`; sel2.appendChild(o);
  });
  dire('Photos redressées. Vérifier le côté de chaque lampe.', 'ok');
}
$('#elev').oninput = () => { S.res = null; maj(); };

// ---- 4. le relief ----
$('#calculer').onclick = async () => {
  $('#calculer').disabled = true;
  try {
    const { ow, oh } = S, el = +$('#elev').value || 25;
    const lights = S.photos.map((p) => lightFromAzEl(p.over ?? p.az, el));
    dire('Correction de la chute de lumière…'); await pause();
    const imgs = S.photos.map((p) => flatField(p.lum, ow, oh, ow / 24));
    dire('Normales…'); await pause();
    const s = solveNormals(imgs, lights, ow, oh, { robust: imgs.length >= 6 });
    const n = detilt(s.nx, s.ny, s.nz, ow, oh, ow / 12);
    dire('Hauteur (intégration des pentes)…'); await pause();
    const iw = Math.round(ow / 2), ih = Math.round(oh / 2);
    const rx = resample(n.nx, ow, oh, iw, ih), ry = resample(n.ny, ow, oh, iw, ih), rz = resample(n.nz, ow, oh, iw, ih);
    for (let i = 0; i < iw * ih; i++) { const l = Math.hypot(rx[i], ry[i], rz[i]) || 1; rx[i] /= l; ry[i] /= l; rz[i] /= l; }
    const Hp = integrate(rx, ry, rz, iw, ih), lo = blur(Hp, iw, ih, iw / 10);
    for (let i = 0; i < iw * ih; i++) Hp[i] -= lo[i];
    const sorted = Float32Array.from(Hp.filter((_, i) => i % 5 === 0)).sort(), q = (t) => sorted[Math.min(sorted.length - 1, Math.floor(t * sorted.length))];
    const h0 = q(0.005), h1 = q(0.995), rangeMm = (h1 - h0) * (+$('#lcm').value * 10) / iw, Hn = new Float32Array(iw * ih);
    for (let i = 0; i < iw * ih; i++) Hn[i] = Math.min(1, Math.max(0, (Hp[i] - h0) / (h1 - h0 || 1)));
    const m = Math.round(Math.min(iw, ih) * 0.012);
    for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) { const d = Math.min(x, y, iw - 1 - x, ih - 1 - y); if (d < m) { const t = d / m; Hn[y * iw + x] *= t * t * (3 - 2 * t); } }
    S.res = { n, albedo: s.albedo, Hn, iw, ih, rangeMm, reliefReel: rangeMm / 1000 / (ART_RELIEF * (+$('#hcm').value / 100)), lights, el };
    apercus();
    $('#epMm').textContent = rangeMm.toFixed(1) + ' mm'; $('#reliefRes').hidden = false;
    dire('Relief calculé. La lampe virtuelle doit faire ressortir la matière comme en vrai.', 'ok');
  } catch (e) { dire('Erreur : ' + e.message, 'erreur'); }
  $('#calculer').disabled = false; maj();
};
$('#force').oninput = () => { S.force = +$('#force').value; $('#forceVal').textContent = S.force === 1 ? '× 1 (réel)' : `× ${S.force.toFixed(2)}`; };
function apercus() {
  const { n, Hn, iw, ih, albedo } = S.res, { ow, oh } = S;
  $('#apercus').hidden = false;
  const put = (cv, w, h, f) => { cv.width = w; cv.height = h; const g = cv.getContext('2d'), id = g.createImageData(w, h); f(id.data); g.putImageData(id, 0, 0); };
  const pw = 640, ph = Math.round(640 * oh / ow);
  const px = resample(n.nx, ow, oh, pw, ph), py = resample(n.ny, ow, oh, pw, ph), pz = resample(n.nz, ow, oh, pw, ph), pa = resample(albedo, ow, oh, pw, ph);
  put($('#cNorm'), pw, ph, (d) => { for (let i = 0; i < pw * ph; i++) { d[i * 4] = (px[i] * 0.5 + 0.5) * 255; d[i * 4 + 1] = (py[i] * 0.5 + 0.5) * 255; d[i * 4 + 2] = (pz[i] * 0.5 + 0.5) * 255; d[i * 4 + 3] = 255; } });
  const hh = resample(Hn, iw, ih, pw, ph);
  put($('#cHaut'), pw, ph, (d) => { for (let i = 0; i < pw * ph; i++) { const v = hh[i] * 255; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; } });
  let am = 0; for (let i = 0; i < pw * ph; i++) am += pa[i]; am /= pw * ph;
  const relight = () => { const L = lightFromAzEl(+$('#azVirt').value, 20); put($('#cLum'), pw, ph, (d) => { for (let i = 0; i < pw * ph; i++) { const v = SRGB(0.3 * Math.min(2, pa[i] / am) * Math.max(0, px[i] * L[0] + py[i] * L[1] + pz[i] * L[2]) / L[2]); d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; } }); };
  $('#azVirt').oninput = relight; relight();
}

// ---- 5. la couleur ----
async function couleur() {
  const mode = document.querySelector('input[name=coul]:checked').value, { ow, oh } = S;
  $('#coulCadre').hidden = mode !== 'autre';
  let lin = null;
  if (mode === 'moyenne') { const N = S.photos.length; lin = S.sum.map((a) => a.map((v) => v / N)); }
  else {
    const src = mode === 'prise' ? { file: S.photos[+$('#coulPrise').value || 0].file, quad: coins.c } : S.coul.img && coins2.c.length === 4 ? { file: S.coul.file, quad: coins2.c } : null;
    if (!src) { S.rgb = null; maj(); return; }
    dire('Redressement de la photo couleur…'); await pause();
    const d = (await lirePhoto(src.file, src.quad, ow, oh)).data; lin = [0, 1, 2].map((c) => Float32Array.from({ length: ow * oh }, (_, i) => LIN[d[i * 4 + c]]));
  }
  // exposition : le 99,5e centile de la luminance à 0,92
  const L = Float32Array.from({ length: Math.floor(ow * oh / 7) }, (_, j) => 0.2126 * lin[0][j * 7] + 0.7152 * lin[1][j * 7] + 0.0722 * lin[2][j * 7]).sort();
  const g = 0.92 / (L[Math.floor(L.length * 0.995)] || 1);
  S.rgb = lin.map((a) => a.map((v) => v * g));
  const cv = $('#cCoul'), pw = 480, ph = Math.round(480 * oh / ow), c = S.rgb.map((a) => resample(a, ow, oh, pw, ph));
  cv.width = pw; cv.height = ph; const gc = cv.getContext('2d'), id = gc.createImageData(pw, ph);
  for (let i = 0; i < pw * ph; i++) { id.data[i * 4] = SRGB(c[0][i]); id.data[i * 4 + 1] = SRGB(c[1][i]); id.data[i * 4 + 2] = SRGB(c[2][i]); id.data[i * 4 + 3] = 255; }
  gc.putImageData(id, 0, 0);
  dire('Photo couleur prête.', 'ok'); maj();
}
document.querySelectorAll('input[name=coul]').forEach((r) => r.addEventListener('change', () => { S.rgb = null; couleur(); }));
$('#coulPrise').onchange = () => { document.querySelector('input[name=coul][value=prise]').checked = true; S.rgb = null; couleur(); };
$('#coulFichier').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  if (estHeic(f)) { dire('Photo HEIC : l\'exporter en JPEG.', 'erreur'); return; }
  document.querySelector('input[name=coul][value=autre]').checked = true;
  S.coul = { file: f, img: await createImageBitmap(f) }; S.rgb = null; $('#coulCadre').hidden = false; coins2.set(S.coul.img); maj();
};

// ---- 6. l'accrochage ----
async function accrochage() {
  await chargerConfig();
  const c = S.config, id = $('#oid').value, o = c.oeuvres.find((x) => x.id === id);
  $('#galerieInfo').innerHTML = c.galerieOk ? `Galerie : <code>${c.galerie}</code> — ${o ? `« ${o.titre || id} » y est déjà : le scan la mettra à jour.` : 'nouvelle œuvre.'}` : `<span class="erreur">Galerie introuvable (${c.galerie}) : le fichier pourra quand même être fabriqué, et installé plus tard.</span>`;
  $('#garderBox').hidden = !o;
  if (o) { if (o.mur) $('#mur').value = o.mur; if (o.z != null) $('#z').value = o.z; if (o.hauteur_m) $('#hm').value = o.hauteur_m; }
  const sync = () => { const off = !!o && $('#garder').checked; for (const k of ['mur', 'z', 'hm']) $('#' + k).disabled = off; };
  $('#garder').onchange = sync; sync();
}

// ---- 7. le fichier fini ----
function fiche() {
  const f = { id: $('#oid').value, titre: $('#titre').value.trim(), annee: +$('#annee').value || null, technique: $('#technique').value.trim(), largeur_cm: +$('#lcm').value, hauteur_cm: +$('#hcm').value, epaisseur_cm: +$('#ecm').value || 3.5, texte: $('#texte').value.trim(), relief: +(S.res.reliefReel * S.force).toFixed(3), scan: true };
  Object.assign(f, { mur: $('#mur').value, z: +$('#z').value, hauteur_m: +$('#hm').value });
  return f;
}
$('#fabriquer').onclick = async () => {
  $('#fabriquer').disabled = true;
  try {
    const f = fiche(), cartes = await cartesToile({ ...S.res, ow: S.ow, oh: S.oh, rgb: S.rgb }, (nm) => dire(`Fabrication : ${nm}…`));
    const scan = { scan: 'photométrie', atelier: 'INGA atelier de scan', date: new Date().toISOString().slice(0, 10), photos: S.photos.map((p, k) => ({ fichier: p.file.name, azimut: Math.round(p.over ?? p.az), hauteur: S.res.el, lampe: S.res.lights[k].map((v) => +v.toFixed(3)) })), largeur_cm: f.largeur_cm, hauteur_cm: f.hauteur_cm, epaisseur_mm: +S.res.rangeMm.toFixed(2), relief_reel: +S.res.reliefReel.toFixed(3), force: S.force, couleur: document.querySelector('input[name=coul]:checked').value };
    const enc = new TextEncoder();
    const lisez = `${f.titre} (${f.id})\nPaquet d'œuvre fait par l'atelier de scan INGA le ${scan.date}.\n\nPour l'installer dans la galerie : bouton « Installer » de l'atelier, ou\n  node outils/installer.mjs ${f.id}.oeuvre.zip /chemin/de/INGA-prototype\n\nContenu : oeuvre.json (fiche du catalogue), images/ (couleur, hauteur, relief, ombre, brillance, meta.json, scan.json).\nÉpaisseur de la matière mesurée : ${scan.epaisseur_mm} mm.\n`;
    S.zip = writeZip([{ name: 'oeuvre.json', data: enc.encode(JSON.stringify(f, null, 2)) }, ...cartes.map((c) => ({ name: 'images/' + c.name, data: c.data })), { name: 'images/scan.json', data: enc.encode(JSON.stringify(scan, null, 2)) }, { name: 'LISEZ-MOI.txt', data: enc.encode(lisez) }]);
    const nom = f.id + '.oeuvre.zip';
    let chemin = '(non gardé : serveur injoignable)';
    try { const r = await (await fetch('/api/sortie?id=' + encodeURIComponent(f.id), { method: 'POST', body: S.zip })).json(); if (r.fichier) chemin = r.fichier; } catch { /* le téléchargement reste possible */ }
    const a = $('#telecharger'); if (a.href) URL.revokeObjectURL(a.href);
    a.href = URL.createObjectURL(new Blob([S.zip], { type: 'application/zip' })); a.download = nom;
    $('#finiNom').textContent = nom; $('#finiTaille').textContent = (S.zip.length / 1048576).toFixed(1) + ' Mo'; $('#finiChemin').textContent = chemin;
    $('#fini').hidden = false; $('#installRes').textContent = '';
    dire('Fichier de l\'œuvre prêt.', 'ok');
  } catch (e) { dire('Erreur : ' + e.message, 'erreur'); }
  $('#fabriquer').disabled = false;
};
$('#installer').onclick = async () => {
  const garder = !$('#garderBox').hidden && $('#garder').checked;
  try {
    const r = await (await fetch('/api/installer?garder=' + (garder ? 1 : 0), { method: 'POST', body: S.zip })).json();
    if (r.erreur) throw new Error(r.erreur);
    $('#installRes').innerHTML = `<span class="ok">${r.nouvelle ? 'Nouvelle œuvre ajoutée' : 'Œuvre mise à jour'} dans la galerie :</span> images dans <code>${r.dossier}</code>, fiche dans <code>src/oeuvres.json</code>. Rafraîchir la galerie pour la voir.`;
  } catch (e) { $('#installRes').innerHTML = `<span class="erreur">${e.message}</span>`; }
};
$('#galerieOk').onclick = async () => {
  const r = await (await fetch('/api/config', { method: 'POST', body: JSON.stringify({ galerie: $('#galerie').value }) })).json();
  $('#installRes').innerHTML = r.erreur ? `<span class="erreur">${r.erreur}</span>` : `<span class="ok">Galerie : ${r.galerie}</span>`;
  await chargerConfig();
};

chargerConfig().then(maj);
maj();
