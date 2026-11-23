import { createEngine } from './engine.js';

// The game page: runs a level saved by the editor, without the editor.
//   /game.html?level=<name>            a level from src/data/levels/
//   /game.html?level=<name>&res=1920x1080   at a fixed resolution

const LEVELS = import.meta.glob('../data/levels/*.json', { import: 'default' });
const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const canvas = $('scene');
const engine = createEngine({ canvas, box: $('stage') });
const res = /^(\d+)x(\d+)$/.exec(params.get('res') || '');
if (res) engine.resolution = [Number(res[1]), Number(res[2])];

let timer = 0;
engine.game.onMessage = (text) => {
  $('message').textContent = text;
  $('message').classList.add('on');
  clearTimeout(timer);
  timer = setTimeout(() => $('message').classList.remove('on'), 3500);
};
const prompt = (title, small = '') => {
  $('start').style.display = title ? '' : 'none';
  $('start').innerHTML = '';
  $('start').append(title, Object.assign(document.createElement('small'), { textContent: small }));
};

async function open(name) {
  const load = LEVELS[`../data/levels/${name}.json`];
  if (!load) return prompt(`There is no level called "${name}"`, `Known levels: ${Object.keys(LEVELS).map((k) => k.split('/').pop().replace('.json', '')).join(', ') || 'none yet'}`);
  engine.game.stop();
  engine.setLevel(await load());
  history.replaceState(null, '', `?${new URLSearchParams({ ...Object.fromEntries(params), level: name })}`);
  prompt(engine.level.name, 'Click to play · W A S D, Shift, Space, T, C · Esc to release the mouse');
}
// A trigger volume set to "open another level" leads here.
engine.openLevel = (name) => open(name).then(() => engine.game.start());

$('start').addEventListener('click', () => {
  if (!engine.level.elements.length) return;
  prompt('');
  if (!engine.game.active) engine.game.start();
  else canvas.requestPointerLock?.();
});
document.addEventListener('pointerlockchange', () => {
  if (engine.game.active && document.pointerLockElement !== canvas) prompt('Paused', 'Click to continue');
  else prompt('');
});
engine.on('log', (kind, text) => console[kind === 'warn' ? 'warn' : 'log'](`[engine] ${text}`));
engine.start();
open(params.get('level') || Object.keys(LEVELS)[0]?.split('/').pop().replace('.json', '') || 'untitled');
window.engine = engine;
