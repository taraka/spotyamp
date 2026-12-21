// Spotify doesn't give apps access to the audio, so this is a decorative
// animation that follows play/pause rather than a real spectrum.
const WIDTH = 76;
const HEIGHT = 16;
const BARS = 19;
const MODES = ['bars', 'scope', 'off'];

export const nextMode = (mode) => MODES[(MODES.indexOf(mode) + 1) % MODES.length];

export class Visualiser {
  levels = new Array(BARS).fill(0);
  peaks = new Array(BARS).fill(0);

  constructor(surface) { this.surface = surface; }

  draw(mode, playing, t) {
    const s = this.surface;
    s.clear();
    if (mode === 'off') return;
    for (let x = 0; x < WIDTH; x += 2) {
      s.rect(x, HEIGHT - 1, 1, 1, '#1c2c3c');
      if (x % 8 === 0) for (let y = 1; y < HEIGHT; y += 4) s.rect(x, y, 1, 1, '#1c2c3c');
    }
    if (mode === 'bars') this.#bars(s, playing, t);
    else this.#scope(s, playing, t);
  }

  #bars(s, playing, t) {
    const beat = Math.max(0, 1 - ((t / 480) % 1) * 1.6);
    for (let i = 0; i < BARS; i++) {
      const tilt = 1 - i / (BARS * 1.5);
      const wobble = 0.5 + 0.5 * Math.sin(t / (90 + i * 13) + i * 2.1) * Math.sin(t / 310 + i);
      const target = playing ? HEIGHT * tilt * (0.25 + 0.5 * wobble * Math.random() + 0.4 * beat * (i < 6 ? 1 : 0.4)) : 0;
      this.levels[i] = Math.min(HEIGHT, Math.max(target, this.levels[i] - 1.2));
      this.peaks[i] = Math.max(this.levels[i], this.peaks[i] - 0.3);
      const height = Math.round(this.levels[i]);
      for (let y = 0; y < height; y++) s.rect(i * 4, HEIGHT - 1 - y, 3, 1, `hsl(${120 - y * 7.5} 90% 45%)`);
      const peak = Math.round(this.peaks[i]);
      if (peak > 0) s.rect(i * 4, Math.max(0, HEIGHT - 1 - peak), 3, 1, '#a8a8b8');
    }
  }

  #scope(s, playing, t) {
    let last = null;
    for (let x = 0; x < WIDTH; x++) {
      const wave = Math.sin(x / 5 + t / 70) * Math.sin(t / 400 + x / 30) + 0.5 * Math.sin(x / 2.3 - t / 50);
      const y = Math.round(HEIGHT / 2 + (playing ? wave * 4.5 : 0));
      const from = last ?? y;
      s.rect(x, Math.min(y, from), 1, Math.abs(y - from) + 1, '#e0ffe0');
      last = y;
    }
  }
}
