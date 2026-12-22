// Turns the spectrum of the computer's sound into values the visuals can use.
const BANDS = { bass: [30, 150], mid: [300, 2000], treble: [4000, 12_000] };
const BAR_RANGE = [50, 14_000];
const BAR_FLOOR_DB = 42; // bars span this far below the recent peak
const SILENCE_DB = -85;
const AVERAGE_MS = 4000;
const PEAK_FALL_DB_PER_S = 3;

export class Analysis {
  bass = 0;
  mid = 0;
  treble = 0;
  bars;
  silentMs = 0;
  #averages = {};
  #peak = -Infinity;

  constructor(barCount) { this.bars = new Array(barCount).fill(0); }

  // `spectrum` holds decibels per frequency bin, as from an AnalyserNode.
  update(spectrum, binHz, dt) {
    const loudest = spectrum.reduce((a, b) => Math.max(a, b), -Infinity);
    if (!(loudest > SILENCE_DB)) {
      this.silentMs += dt;
      this.bars.fill(0);
      this.bass = this.mid = this.treble = 0;
      return;
    }
    this.silentMs = 0;

    // Compare each band with its own recent average: that brings out beats, and
    // makes the volume setting irrelevant.
    for (const [band, [low, high]] of Object.entries(BANDS)) {
      const from = Math.max(1, Math.floor(low / binHz));
      const to = Math.min(spectrum.length, Math.ceil(high / binHz) + 1);
      let sum = 0;
      for (let i = from; i < to; i++) sum += 10 ** (spectrum[i] / 20);
      const amplitude = sum / (to - from);
      const average = this.#averages[band] ?? amplitude;
      this.#averages[band] = average + (amplitude - average) * Math.min(1, dt / AVERAGE_MS);
      const target = Math.min(1, Math.max(0, (amplitude / average - 0.5) / 1.5));
      // Rise at once, fall gently.
      this[band] = Math.max(target, this[band] - dt / 350);
    }

    this.#peak = Math.max(loudest, this.#peak - (PEAK_FALL_DB_PER_S * dt) / 1000);
    const [lowest, highest] = BAR_RANGE;
    const edge = (i) => (lowest * (highest / lowest) ** (i / this.bars.length)) / binHz;
    for (let i = 0; i < this.bars.length; i++) {
      const from = Math.min(spectrum.length - 1, Math.floor(edge(i)));
      const to = Math.max(from + 1, Math.min(spectrum.length, Math.ceil(edge(i + 1))));
      let db = -Infinity;
      for (let j = from; j < to; j++) db = Math.max(db, spectrum[j]);
      // Music gets quieter towards the treble, so tilt it back up.
      db += (i / this.bars.length) * 14;
      this.bars[i] = Math.min(1, Math.max(0, 1 + (db - this.#peak) / BAR_FLOOR_DB));
    }
  }
}
