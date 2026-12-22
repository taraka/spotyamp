// Shared by every window: talking to the main process, the title bar, docking
// drags and the classic keys.
import { Surface, textWidth } from './pixels.js';
import { onSkin, paintGenericTitle, setSkin, skin, skinText, skinTextWidth } from './skin.js';

const { call: invoke, on } = window.spotyamp;
export { on };
export const $ = (id) => document.getElementById(id);
export const LCD_GREEN = '#00e800';

// Throws on failure. The main window's display shows the error either way.
export async function call(method, ...args) {
  const { value, error } = await invoke(method, ...args);
  if (error) throw new Error(error);
  return value;
}
// For when the message in the main window is all that's needed.
export const run = (method, ...args) => call(method, ...args).catch(() => {});

export const formatTime = (ms) => {
  const s = Math.floor(ms / 1000);
  const mm = Math.floor(s / 60) % 60;
  const ss = String(s % 60).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
};
// Where the music has got to by now.
export function positionOf(state) {
  if (!state.playing) return state.position;
  return Math.min(state.position + Date.now() - state.updatedAt, state.track?.duration ?? 0);
}
export const label = (track) => (track.artist ? `${track.artist} - ${track.title}` : track.title);

// ---- Pixel lettering ----------------------------------------------------

const lettering = [...document.querySelectorAll('canvas[data-text], canvas[data-title]')]
  .map((canvas) => ({ canvas, surface: Object.assign(new Surface(canvas, 5, 5), { ownLook: true }) }));
export function paintLettering() {
  for (const { canvas, surface } of lettering) {
    const { title, text = title } = canvas.dataset;
    if (title && skin?.sheets.gen) {
      paintGenericTitle();
      continue;
    }
    surface.resize(textWidth(text), 5);
    surface.clear();
    surface.text(text, 0, 0, title ? '#fff' : '#20202e');
  }
}

// Text for the displays, in the skin's lettering if it has the characters.
export const displayWidth = (text) => skinTextWidth(text) ?? textWidth(text);
export function drawText(surface, text, x, y, colour = LCD_GREEN) {
  if (skinTextWidth(text) !== null) skinText(surface, text, x, y);
  else surface.text(text, x, y, skin?.textColour ?? colour);
}

// The form for naming a new playlist, in windows that have one.
export function setUpNewPlaylist(done) {
  const form = $('new-playlist');
  let item;
  const hide = () => { form.hidden = true; };
  on('new-playlist', (next) => {
    item = next;
    form.hidden = false;
    $('new-name').value = '';
    $('new-name').focus();
  });
  $('new-name').addEventListener('blur', hide);
  form.addEventListener('keydown', (e) => { if (e.key === 'Escape') { hide(); done(); } });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    run('createPlaylist', $('new-name').value, item);
    hide();
    done();
  });
}

// ---- Skins --------------------------------------------------------------

on('skin', setSkin);
onSkin(() => window.dispatchEvent(new Event('resize')));
await setSkin(await call('getSkin'));

// A skin can be dropped on any window.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  const [file] = e.dataTransfer.files;
  if (file) run('addSkin', file.name, new Uint8Array(await file.arrayBuffer()));
});

// ---- Dragging windows ---------------------------------------------------

function dragWith(element, start) {
  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.target.closest('button')) return;
    element.setPointerCapture(event.pointerId);
    run(start);
    let waiting = false;
    const move = async () => {
      if (waiting) return;
      waiting = true;
      await run('drag');
      waiting = false;
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('lostpointercapture', async () => {
      element.removeEventListener('pointermove', move);
      await run('drag');
      run('endDrag');
    }, { once: true });
  });
}
dragWith(document.querySelector('.titlebar'), 'startDrag');
if ($('grip')) dragWith($('grip'), 'startResize');
$('close').addEventListener('click', () => run('closeWindow'));

// ---- Keys ---------------------------------------------------------------

const KEYS = {
  z: () => run('previous'),
  x: () => run('play'),
  c: () => run('pause'),
  v: () => run('stop'),
  b: () => run('next'),
  s: () => run('toggleShuffle'),
  r: () => run('cycleRepeat'),
  l: () => run('showOpenDialog'),
  j: () => run('showFind'),
  ArrowLeft: () => run('seekBy', -5000),
  ArrowRight: () => run('seekBy', 5000),
};

// `extra` adds or replaces keys for one window. A handler that returns false
// leaves the key to the browser.
export function handleKeys(extra = {}) {
  const keys = { ...KEYS, ...extra };
  document.addEventListener('keydown', (e) => {
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const typing = e.target.matches('input:not([type=range])');
    if (typing && key !== 'Escape') return;
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (e.ctrlKey && key === 'd') run('toggleScale');
      return;
    }
    // Enter and space should still press a focused button.
    if (e.target.matches('button') && (key === 'Enter' || key === ' ')) return;
    if (Object.hasOwn(keys, key) && keys[key]() !== false) e.preventDefault();
  });
}
