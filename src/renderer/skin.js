// Dresses a window in a classic Winamp skin. Anything a skin leaves out keeps
// our own look. Positions within the bitmaps follow Winamp 2, as documented by
// Webamp (https://github.com/captbaritone/webamp, MIT licence).
import { Surface } from './pixels.js';

// Selector -> where its picture is: x, y, width, height and optionally more
// CSS for `background`. Later layers are drawn beneath earlier ones.
const button = (id, up, down) => ({ [id]: [up], [`${id}:active`]: [down] });
const lit = (id, off, offDown, on, onDown) => ({ ...button(id, off, offDown), ...button(`${id}.on`, on, onDown) });
const frame = (y) => [[0, y, 25, 20, '0 0'], [130, y, 25, 20, '100% 0'], [104, y, 25, 20, 'repeat-x']];
const RULES = {
  main: { '#main': [[0, 0, 275, 116]] },
  titlebar: {
    '.titlebar': [[27, 0, 275, 14]],
    '.inactive .titlebar': [[27, 15, 275, 14]],
    '.shaded .titlebar': [[27, 29, 275, 14]],
    '.inactive .shaded .titlebar': [[27, 42, 275, 14]],
    ...button('#menu', [0, 0, 9, 9], [0, 9, 9, 9]),
    ...button('#minimise', [9, 0, 9, 9], [9, 9, 9, 9]),
    ...button('#shade', [0, 18, 9, 9], [9, 18, 9, 9]),
    ...button('.shaded #shade', [0, 27, 9, 9], [9, 27, 9, 9]),
    ...button('#close', [18, 0, 9, 9], [18, 9, 9, 9]),
    '#clutter': [[304, 0, 8, 43]],
    '#clutter-menu:active': [[304, 47, 8, 8]],
    '#clutter-top:active': [[312, 55, 8, 7]],
    '#clutter-info:active': [[320, 62, 8, 7]],
    '#clutter-size:active': [[328, 69, 8, 8]],
    '#clutter-visualiser:is(:active, .on)': [[336, 77, 8, 7]],
    '.shaded #position': [[0, 36, 17, 7]],
    '.shaded #position::-webkit-slider-thumb': [[20, 36, 3, 7]],
  },
  cbuttons: {
    ...button('#previous', [0, 0, 23, 18], [0, 18, 23, 18]),
    ...button('#play', [23, 0, 23, 18], [23, 18, 23, 18]),
    ...button('#pause', [46, 0, 23, 18], [46, 18, 23, 18]),
    ...button('#stop', [69, 0, 23, 18], [69, 18, 23, 18]),
    ...button('#next', [92, 0, 22, 18], [92, 18, 22, 18]),
    ...button('#eject', [114, 0, 22, 16], [114, 16, 22, 16]),
  },
  monoster: {
    '#mono': [[29, 12, 27, 12]],
    '#stereo': [[0, 12, 29, 12]],
    '#stereo.on': [[0, 0, 29, 12]],
  },
  posbar: {
    '#position': [[0, 0, 248, 10]],
    '#position::-webkit-slider-thumb': [[248, 0, 29, 10]],
    '#position:active::-webkit-slider-thumb': [[278, 0, 29, 10]],
  },
  shufrep: {
    ...lit('#shuffle', [28, 0, 47, 15], [28, 15, 47, 15], [28, 30, 47, 15], [28, 45, 47, 15]),
    ...lit('#repeat', [0, 0, 28, 15], [0, 15, 28, 15], [0, 30, 28, 15], [0, 45, 28, 15]),
    ...lit('#equaliser', [0, 61, 23, 12], [46, 61, 23, 12], [0, 73, 23, 12], [46, 73, 23, 12]),
    ...lit('#playlist', [23, 61, 23, 12], [69, 61, 23, 12], [23, 73, 23, 12], [69, 73, 23, 12]),
  },
  volume: {
    '#volume': [[0, 0, 68, 420, '0 calc(var(--frame) * -15px)']],
    '#volume::-webkit-slider-thumb': [[15, 422, 14, 11]],
    '#volume:active::-webkit-slider-thumb': [[0, 422, 14, 11]],
  },
  balance: { '#balance': [[15, 422, 14, 11, '12px 1px'], [9, 0, 38, 420, '0 0']] },
  eqmain: {
    '#equaliser-panel': [[0, 0, 275, 116]],
    '.titlebar': [[0, 134, 275, 14]],
    '.inactive .titlebar': [[0, 149, 275, 14]],
    ...button('#close', [0, 116, 9, 9], [0, 125, 9, 9]),
    ...lit('#on', [10, 119, 26, 12], [128, 119, 26, 12], [69, 119, 26, 12], [187, 119, 26, 12]),
    '#auto': [[36, 119, 32, 12]],
    ...button('#presets', [224, 164, 44, 12], [224, 176, 44, 12]),
    '#curve': [[0, 294, 113, 19]],
    '#sliders input': [[13, 164, 209, 129, 'calc(mod(var(--frame), 14) * -15px) calc(round(down, var(--frame) / 14, 1) * -65px)']],
    '#sliders input::-webkit-slider-thumb': [[0, 164, 11, 11]],
    '#sliders input:active::-webkit-slider-thumb': [[0, 176, 11, 11]],
  },
  pledit: {
    '.titlebar': [[0, 0, 25, 20, '0 0'], [153, 0, 25, 20, '100% 0'], [127, 0, 25, 20, 'repeat-x']],
    '.inactive .titlebar': [[0, 21, 25, 20, '0 0'], [153, 21, 25, 20, '100% 0'], [127, 21, 25, 20, 'repeat-x']],
    '.titlebar::before': [[26, 0, 100, 20]],
    '.inactive .titlebar::before': [[26, 21, 100, 20]],
    '#close:active': [[52, 42, 9, 9]],
    '.pane': [[0, 42, 12, 29, '0 20px repeat-y'], [31, 42, 20, 29, '100% 20px repeat-y']],
    footer: [[0, 72, 125, 38, '0 0'], [126, 72, 150, 38, '100% 0'], [179, 0, 25, 38, 'repeat-x']],
    '#scroll i': [[52, 53, 8, 18]],
    '#scroll:active i': [[61, 53, 8, 18]],
  },
  gen: {
    '.titlebar': frame(0),
    '.inactive .titlebar': frame(21),
    '#close:active': [[148, 42, 9, 9]],
    '.pane': [
      [158, 42, 11, 24, 'left 0 bottom 14px'], [170, 42, 8, 24, 'right 0 bottom 14px'],
      [127, 42, 11, 29, '0 20px repeat-y'], [139, 42, 8, 29, '100% 20px repeat-y'],
    ],
    '.pane::after': [[0, 42, 125, 14, '0 0'], [0, 57, 125, 14, '100% 0'], [127, 72, 25, 14, 'repeat-x']],
  },
};
// The bitmaps each window uses. Without the first it keeps our own look.
const USES = {
  index: ['main', 'titlebar', 'cbuttons', 'numbers', 'nums_ex', 'text', 'playpaus', 'monoster', 'posbar', 'shufrep', 'volume', 'balance'],
  equaliser: ['eqmain', 'text'],
  playlist: ['pledit', 'text'],
  library: ['gen'],
  visualiser: ['gen'],
};
const page = location.pathname.split('/').pop().replace('.html', '');
const root = document.documentElement;
const rules = new CSSStyleSheet();
document.adoptedStyleSheets.push(rules);

// { sheets, playlist, visualiser, textColour } or null for our own look.
export let skin = null;
const listeners = [];
export const onSkin = (listener) => listeners.push(listener);

const context = (width, height) => Object.assign(document.createElement('canvas'), { width, height })
  .getContext('2d', { willReadFrequently: true });

// Pictures are enlarged to a whole number of times first. The browser then has
// only a little shrinking to do at sizes such as 150%, which keeps them even.
const enlargement = () => Math.max(1, Math.ceil(devicePixelRatio));

function cut(sheet, [x, y, w, h], k) {
  const ctx = context(w * k, h * k);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(sheet, x, y, w, h, 0, 0, w * k, h * k);
  return `image-set(url("${ctx.canvas.toDataURL()}") ${k}x)`;
}

let enlarged = 0;
function dress() {
  enlarged = enlargement();
  const text = [];
  for (const [name, sheet] of Object.entries(skin?.sheets ?? {})) {
    for (const [selector, layers] of Object.entries(RULES[name] ?? {})) {
      const background = layers.map(([x, y, w, h, extra = '0 0']) =>
        `${cut(sheet, [x, y, w, h], enlarged)} ${extra}${extra.includes('repeat') ? '' : ' no-repeat'}`).join(', ');
      text.push(`.skinned${selector.startsWith('.inactive') ? '' : ' '}${selector} { background: ${background}; }`);
    }
  }
  rules.replaceSync(text.join('\n'));
}

export async function setSkin(next) {
  const request = setSkin.latest = {};
  const sheets = {};
  await Promise.all(USES[page].map(async (name) => {
    const bytes = next?.sheets[name];
    // A bitmap that can't be read counts as left out.
    if (bytes) await createImageBitmap(new Blob([bytes])).then((sheet) => { sheets[name] = sheet; }, () => {});
  }));
  if (request !== setSkin.latest) return; // another was chosen meanwhile
  if (page === 'index') sheets.balance ??= sheets.volume;
  for (const name of Object.keys(sheets)) if (!sheets[name]) delete sheets[name];
  skin = sheets[USES[page][0]] ? { ...next, sheets, textColour: textColour(sheets.text), letters: letters(sheets.gen) } : null;
  Surface.whole = Boolean(skin);
  root.className = skin ? ['skinned', ...Object.keys(sheets).map((name) => `has-${name}`)].join(' ') : '';
  root.classList.toggle('inactive', !document.hasFocus());
  const colours = { '--lcd': skin?.playlist.normal, '--current': skin?.playlist.current, '--screen': skin?.playlist.background, '--selected': skin?.playlist.selected };
  for (const [name, value] of Object.entries(colours)) {
    if (value) root.style.setProperty(name, value);
    else root.style.removeProperty(name);
  }
  dress();
  for (const listener of listeners) listener();
}

window.addEventListener('resize', () => { if (skin && enlarged !== enlargement()) dress(); });
for (const event of ['focus', 'blur']) {
  window.addEventListener(event, () => {
    root.classList.toggle('inactive', event === 'blur');
    if (skin?.sheets.gen) paintGenericTitle();
  });
}

// ---- Drawing on canvases ------------------------------------------------

// Copies part of one of the skin's bitmaps on to a surface.
export function drawPart(surface, name, [x, y, w, h], toX, toY) {
  const { ctx, k } = surface;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(skin.sheets[name], x, y, w, h, toX * k, toY * k, w * k, h * k);
}

const ALPHABET = ['ABCDEFGHIJKLMNOPQRSTUVWXYZ"@   ', '0123456789\u2026.:()-\'!_+\\/[]^&%,=$#', '\u00c5\u00d6\u00c4?*'];
const CELLS = Object.fromEntries(ALPHABET.flatMap((row, y) => [...row].map((c, x) => [c, [x * 5, y * 6, 5, 6]])));
Object.assign(CELLS, { '<': CELLS['['], '>': CELLS[']'], '{': CELLS['['], '}': CELLS[']'], '’': CELLS["'"], '‘': CELLS["'"], '–': CELLS['-'], '—': CELLS['-'], '“': CELLS['"'], '”': CELLS['"'] });
const cellOf = (c) => CELLS[c] ?? CELLS[c.normalize('NFD')[0]];

// The width of text in the skin's lettering, or null if it can't spell it.
export function skinTextWidth(text) {
  const chars = [...text.normalize('NFC').toUpperCase()];
  return skin?.sheets.text && chars.every(cellOf) ? chars.length * 5 : null;
}

export function skinText(surface, text, x, y) {
  for (const c of text.normalize('NFC').toUpperCase()) {
    if (x > -5 && x < surface.width) drawPart(surface, 'text', cellOf(c), x, y);
    x += 5;
  }
}

// The colour that stands out most from the lettering's background, for text
// that the skin can't spell.
function textColour(sheet) {
  if (!sheet) return null;
  const ctx = context(155, 12);
  ctx.drawImage(sheet, 0, 0);
  const { data } = ctx.getImageData(0, 0, 155, 12);
  const back = data.slice(150 * 4, 150 * 4 + 3);
  let best = [-1];
  for (let i = 0; i < data.length; i += 4) {
    const distance = Math.abs(data[i] - back[0]) + Math.abs(data[i + 1] - back[1]) + Math.abs(data[i + 2] - back[2]);
    if (data[i + 3] && distance > best[0]) best = [distance, data[i], data[i + 1], data[i + 2]];
  }
  return `rgb(${best.slice(1).join(', ')})`;
}

// Time as MM:SS in the small lettering, 25 wide.
export function drawSmallTime(surface, ms) {
  surface.clear();
  if (!skin?.sheets.text || ms === null) return;
  const seconds = Math.floor(ms / 1000);
  const two = (n) => String(n).padStart(2, ' ');
  const [big, small] = seconds < 6000 ? [Math.floor(seconds / 60), seconds % 60] : [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
  skinText(surface, two(big), 1, 0);
  skinText(surface, String(small).padStart(2, '0'), 15, 0);
  const [x, y] = CELLS[':'];
  drawPart(surface, 'text', [x + 1, y, 3, 6], 11.5, 0);
}

// ---- Title bars of windows that Winamp 2 lacked, such as the library ----

// Letters in gen.bmp vary in width and are divided by the background colour.
function letters(sheet) {
  if (!sheet || sheet.height < 103) return null;
  const ctx = context(sheet.width, 1);
  ctx.drawImage(sheet, 0, -88);
  const pixels = new Uint32Array(ctx.getImageData(0, 0, sheet.width, 1).data.buffer);
  const found = {};
  let x = 1;
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const start = x;
    while (x < pixels.length && pixels[x] !== pixels[0]) x++;
    if (x === start || x - start > 20) return null;
    found[letter] = [start, x - start];
    x++;
  }
  return found;
}

const titleCanvas = document.querySelector('canvas[data-title]');
const titleSurface = titleCanvas && new Surface(titleCanvas, 5, 5);
export function paintGenericTitle() {
  const y = root.classList.contains('inactive') ? 21 : 0;
  const text = skin.letters ? [...titleCanvas.dataset.title] : [];
  const width = text.reduce((sum, c) => sum + (skin.letters[c]?.[1] ?? 5), 0);
  titleSurface.resize(width + 57, 20);
  titleSurface.clear();
  drawPart(titleSurface, 'gen', [26, y, 25, 20], 0, 0);
  for (let x = 25; x < width + 32; x += 25) drawPart(titleSurface, 'gen', [52, y, Math.min(25, width + 32 - x), 20], x, 0);
  drawPart(titleSurface, 'gen', [78, y, 25, 20], width + 32, 0);
  let x = 29;
  for (const c of text) {
    const [from, wide] = skin.letters[c] ?? [0, 5];
    if (skin.letters[c]) drawPart(titleSurface, 'gen', [from, y ? 96 : 88, wide, 7], x, 4);
    x += wide;
  }
}
