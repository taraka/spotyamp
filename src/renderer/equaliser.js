// The equaliser window: a preamp and ten bands, as in the original.
import { $, call, displayWidth, drawText, handleKeys, LCD_GREEN, on, paintLettering, run } from './common.js';
import { Surface, textWidth } from './pixels.js';
import { drawPart, skin } from './skin.js';

const RANGE_DB = 12;
let { equaliser, frequencies, state } = await call('init');
const curve = new Surface($('curve'), 160, 19);

const name = (hz) => (hz >= 1000 ? `${hz / 1000}K` : String(hz));
const sliders = ['PRE', ...frequencies.map(name)].map((text, i) => {
  const input = Object.assign(document.createElement('input'), {
    type: 'range', min: -RANGE_DB, max: RANGE_DB, step: 0.5,
    title: `${i ? `${text}Hz` : 'Preamp'} (double-click to reset)`,
  });
  input.setAttribute('aria-label', i ? `${text}Hz` : 'Preamp');
  const change = () => {
    const values = sliders.map((s) => s.input.valueAsNumber);
    const db = input.valueAsNumber;
    save({ ...equaliser, preamp: values[0], bands: values.slice(1) },
      `EQ: ${i ? `${text}Hz` : 'Preamp'} ${db > 0 ? '+' : ''}${db} dB`);
  };
  input.addEventListener('input', change);
  input.addEventListener('dblclick', () => { input.value = 0; change(); });
  const lettering = document.createElement('canvas');
  const column = document.createElement('div');
  column.append(input, lettering);
  column.style.setProperty('--column', i);
  $('sliders').append(column);
  return { input, text, surface: new Surface(lettering, textWidth(text), 5) };
});

function save(next, message) {
  equaliser = next;
  run('setEqualiser', next, message);
  paint();
}

function paint() {
  paintLettering();
  $('on').classList.toggle('on', equaliser.on);
  const values = [equaliser.preamp, ...equaliser.bands];
  sliders.forEach(({ input, text, surface }, i) => {
    input.value = values[i];
    input.style.setProperty('--hue', 60 - values[i] * 5);
    input.style.setProperty('--frame', Math.round(((values[i] + RANGE_DB) / (2 * RANGE_DB)) * 27));
    surface.clear();
    surface.text(text, 0, 0, '#a9a9c4');
  });
  paintCurve();
}

function paintCurve() {
  curve.resize(skin ? 113 : 160);
  curve.clear();
  // Spotify's own apps play their sound out of our reach.
  if (equaliser.on && state.device && !state.device.builtIn) {
    const text = 'BUILT-IN PLAYER ONLY';
    drawText(curve, text, Math.round((curve.width - displayWidth(text)) / 2), 7, '#ffb060');
    return;
  }
  const { bands } = equaliser;
  const y = (db) => 9 - (db / RANGE_DB) * 8;
  if (skin) drawPart(curve, 'eqmain', [0, 314, 113, 1], 0, y(equaliser.preamp));
  else curve.rect(0, y(0), curve.width, 1, '#2a2a40');
  let last = null;
  for (let x = 0; x < curve.width; x++) {
    const at = (x / (curve.width - 1)) * (bands.length - 1);
    const i = Math.min(bands.length - 2, Math.floor(at));
    const ease = (1 - Math.cos((at - i) * Math.PI)) / 2;
    const now = Math.round(y(bands[i] + (bands[i + 1] - bands[i]) * ease));
    const top = Math.min(now, last ?? now);
    const height = Math.abs(now - (last ?? now)) + 1;
    if (skin) drawPart(curve, 'eqmain', [115, 294 + top, 1, height], x, top);
    else curve.rect(x, top, 1, height, equaliser.on ? LCD_GREEN : '#4a704a');
    last = now;
  }
}

$('on').addEventListener('click', () => save({ ...equaliser, on: !equaliser.on }, `Equaliser ${equaliser.on ? 'off' : 'on'}`));
$('presets').addEventListener('click', () => run('showPresets'));
// Leaves the arrow keys to a slider that has the focus.
const unlessSliding = (action) => () => (document.activeElement.type === 'range' ? false : action());
handleKeys({
  ArrowLeft: unlessSliding(() => run('seekBy', -5000)),
  ArrowRight: unlessSliding(() => run('seekBy', 5000)),
});

on('equaliser', (next) => { equaliser = next; paint(); });
on('state', (next) => { state = next; paintCurve(); });
window.addEventListener('resize', paint);
paint();
run('ready');
