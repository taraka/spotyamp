// Pixel-style drawing: a small bitmap font, segment digits and icons.
const GLYPHS = {
  A: '0110/1001/1111/1001/1001', B: '1110/1001/1110/1001/1110', C: '0111/1000/1000/1000/0111',
  D: '1110/1001/1001/1001/1110', E: '1111/1000/1110/1000/1111', F: '1111/1000/1110/1000/1000',
  G: '0111/1000/1011/1001/0111', H: '1001/1001/1111/1001/1001', I: '111/010/010/010/111',
  J: '0011/0001/0001/1001/0110', K: '1001/1010/1100/1010/1001', L: '1000/1000/1000/1000/1111',
  M: '10001/11011/10101/10001/10001', N: '1001/1101/1011/1001/1001', O: '0110/1001/1001/1001/0110',
  P: '1110/1001/1110/1000/1000', Q: '0110/1001/1001/1010/0101', R: '1110/1001/1110/1010/1001',
  S: '0111/1000/0110/0001/1110', T: '11111/00100/00100/00100/00100', U: '1001/1001/1001/1001/0110',
  V: '10001/10001/01010/01010/00100', W: '10001/10001/10101/11011/10001', X: '1001/1001/0110/1001/1001',
  Y: '10001/01010/00100/00100/00100', Z: '1111/0001/0110/1000/1111',
  0: '0110/1011/1101/1001/0110', 1: '010/110/010/010/111', 2: '1110/0001/0110/1000/1111',
  3: '1110/0001/0110/0001/1110', 4: '1001/1001/1111/0001/0001', 5: '1111/1000/1110/0001/1110',
  6: '0110/1000/1110/1001/0110', 7: '1111/0001/0010/0100/0100', 8: '0110/1001/0110/1001/0110',
  9: '0110/1001/0111/0001/0110',
  ' ': '000/000/000/000/000', '.': '0/0/0/0/1', ',': '00/00/00/01/10', ':': '0/1/0/1/0', ';': '00/01/00/01/10',
  '-': '000/000/111/000/000', '_': '0000/0000/0000/0000/1111', '+': '000/010/111/010/000', '=': '000/111/000/111/000',
  '/': '0001/0010/0010/0100/1000', '\\': '1000/0100/0100/0010/0001', '|': '1/1/1/1/1',
  '(': '01/10/10/10/01', ')': '10/01/01/01/10', '[': '11/10/10/10/11', ']': '11/01/01/01/11',
  '!': '1/1/1/0/1', '?': '1110/0001/0110/0000/0100', "'": '1/1/0/0/0', '"': '101/101/000/000/000',
  '&': '0100/1010/0101/1010/0101', '#': '01010/11111/01010/11111/01010', '*': '101/010/101/000/000',
  '%': '1001/0001/0110/1000/1001', '@': '0110/1011/1011/1000/0111', $: '0111/1010/0110/0101/1110',
  '<': '001/010/100/010/001', '>': '100/010/001/010/100', '~': '0000/0101/1010/0000/0000', '^': '010/101/000/000/000',
};
const FONT = Object.fromEntries(Object.entries(GLYPHS).map(([c, rows]) => [c, rows.split('/')]));
const SUBSTITUTES = { '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...', '•': '*', Æ: 'AE', Ø: 'O', Œ: 'OE', ß: 'SS' };

// A canvas addressed in player pixels but drawn at screen resolution. Edges are
// snapped to screen pixels, which keeps it crisp at any scale.
export class Surface {
  // Skins are drawn at a whole number of screen pixels to each of theirs, and
  // the browser shrinks the result to fit.
  static whole = false;

  constructor(canvas, width, height) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.resize(width, height);
  }

  resize(width, height = this.height) {
    this.width = width;
    this.height = height;
    this.k = this.#ratio();
    if (Surface.whole && !this.ownLook) {
      this.pixels = [width * this.k, height * this.k];
      Object.assign(this.canvas.style, { width: `${width}px`, height: `${height}px` });
      return;
    }
    // Take up a whole number of screen pixels, or the browser would stretch the
    // picture to fit and blur it. The extra bit makes up for its rounding down.
    this.pixels = [width, height].map((size) => Math.ceil(size * this.k - 0.01));
    const [w, h] = this.pixels.map((size) => `${size / this.k + 0.01}px`);
    this.canvas.style.width = w;
    this.canvas.style.height = h;
  }

  #ratio() {
    return Surface.whole && !this.ownLook ? Math.max(1, Math.ceil(devicePixelRatio)) : devicePixelRatio;
  }

  clear() {
    this.resize(this.width);
    [this.canvas.width, this.canvas.height] = this.pixels;
  }

  rect(x, y, w, h, colour) {
    const [x0, y0, x1, y1] = [x, y, x + w, y + h].map((v) => Math.round(v * this.k));
    this.ctx.fillStyle = colour;
    this.ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }

  // Like rect(), but thin lines come out equally thick wherever they are, which
  // matters for lettering at sizes such as 150%.
  stroke(x, y, w, h, colour) {
    const thickness = Math.max(1, Math.round(this.k));
    this.#fill(x, y, this.#snap(x + w - 1) + thickness, this.#snap(y + h - 1) + thickness, colour);
  }

  #snap(v) { return Math.floor(v * this.k + 0.01); }

  // From a position in player pixels up to one in screen pixels.
  #fill(x, y, right, bottom, colour) {
    this.ctx.fillStyle = colour;
    this.ctx.fillRect(this.#snap(x), this.#snap(y), right - this.#snap(x), bottom - this.#snap(y));
  }

  bitmap(rows, x, y, colour) {
    const lit = (dx, dy) => rows[dy]?.[dx] === '1';
    rows.forEach((row, dy) => {
      for (const run of row.matchAll(/1+/g)) this.stroke(x + run.index, y + dy, run[0].length, 1, colour);
      for (let dx = 0; dx < row.length; dx++) {
        if (!lit(dx, dy)) continue;
        if (lit(dx, dy + 1)) this.stroke(x + dx, y + dy, 1, 2, colour);
        if (lit(dx + 1, dy) && lit(dx, dy + 1) && lit(dx + 1, dy + 1)) this.stroke(x + dx, y + dy, 2, 2, colour);
        // Close the gaps that rounding can leave between diagonal neighbours.
        const [px, py, thickness] = [x + dx, y + dy, Math.max(1, Math.round(this.k))];
        if (lit(dx - 1, dy + 1) || lit(dx + 1, dy + 1)) this.#fill(px, py, this.#snap(px) + thickness, this.#snap(py + 1), colour);
        if (lit(dx + 1, dy - 1) || lit(dx + 1, dy + 1)) this.#fill(px, py, this.#snap(px + 1), this.#snap(py) + thickness, colour);
      }
    });
  }

  // Draws 5px-high capitals. Text the bitmap font lacks uses a system font.
  text(text, x, y, colour) {
    const { glyphs, plain } = layout(text);
    if (glyphs) {
      for (const g of glyphs) {
        if (x + g[0].length > 0 && x < this.width) this.bitmap(g, x, y, colour);
        x += g[0].length + 1;
      }
    } else {
      this.ctx.fillStyle = colour;
      this.ctx.font = systemFont(this.k);
      this.ctx.textBaseline = 'middle';
      this.ctx.fillText(plain, Math.round(x * this.k), Math.round((y + 2.5) * this.k));
    }
  }
}

const systemFont = (k) => `${8 * k}px Verdana, Tahoma, sans-serif`;
const measurer = document.createElement('canvas').getContext('2d');
let cached = {};

function layout(text) {
  if (cached.text === text) return cached;
  const plain = text.replace(/[’‘“”–—…•]/g, (c) => SUBSTITUTES[c]);
  const chars = [...plain.toUpperCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[ÆØŒß]/g, (c) => SUBSTITUTES[c])];
  const glyphs = chars.every((c) => FONT[c]) ? chars.map((c) => FONT[c]) : null;
  cached = { text, plain, glyphs };
  return cached;
}

export function textWidth(text) {
  const { glyphs, plain } = layout(text);
  if (glyphs) return glyphs.reduce((sum, g) => sum + g[0].length + 1, -1);
  measurer.font = systemFont(1);
  return Math.ceil(measurer.measureText(plain).width);
}

// Seven-segment digits, 9x13. Segments: top, upper left/right, middle, lower left/right, bottom.
const SEGMENTS = ['1110111', '0010010', '1011101', '1011011', '0111010', '1101011', '1101111', '1010010', '1111111', '1111011'];
const SEGMENT_RECTS = [[1, 0, 7, 1], [0, 1, 1, 5], [8, 1, 1, 5], [1, 6, 7, 1], [0, 7, 1, 5], [8, 7, 1, 5], [1, 12, 7, 1]];

export function drawTime(surface, ms, negative, colour) {
  surface.clear();
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const text = minutes < 100
    ? [Math.floor(minutes / 10), minutes % 10, Math.floor((seconds % 60) / 10), seconds % 10]
    : [Math.floor(minutes / 60) % 10, Math.floor((minutes % 60) / 10), minutes % 10, null];
  if (negative) surface.stroke(0, 6, 5, 1, colour);
  [8, 20, 36, 48].forEach((x, i) => {
    if (text[i] === null) return;
    SEGMENT_RECTS.forEach(([dx, dy, w, h], segment) => {
      if (SEGMENTS[text[i]][segment] === '1') surface.stroke(x + dx, dy, w, h, colour);
    });
  });
  const colon = minutes < 100 ? 32 : 18;
  surface.stroke(colon, 3, 1, 2, colour);
  surface.stroke(colon, 8, 1, 2, colour);
}

const ICONS = {
  playing: ['1000000', '1110000', '1111100', '1111111', '1111100', '1110000', '1000000'],
  paused: ['1100110', '1100110', '1100110', '1100110', '1100110', '1100110', '1100110'],
  stopped: ['0000000', '1111110', '1111110', '1111110', '1111110', '1111110', '1111110'],
};
export function drawStatusIcon(surface, status) {
  surface.clear();
  surface.bitmap(ICONS[status], 1, 1, status === 'playing' ? '#00e800' : '#c8b400');
}
