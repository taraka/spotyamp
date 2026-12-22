// The equaliser's settings. builtin-preload.cjs applies them to the sound.
export const FREQUENCIES = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000];
export const FLAT = { on: false, preamp: 0, bands: FREQUENCIES.map(() => 0) };
const RANGE_DB = 12;

export const PRESETS = {
  Classical: [0, 0, 0, 0, 0, 0, -7, -7, -7, -10],
  Club: [0, 0, 8, 6, 6, 6, 3, 0, 0, 0],
  Dance: [10, 7, 2, 0, 0, -6, -7, -7, 0, 0],
  'Full bass': [10, 10, 10, 6, 2, -4, -8, -10, -11, -11],
  'Full treble': [-10, -10, -10, -4, 2, 11, 12, 12, 12, 12],
  Headphones: [5, 11, 5, -3, -2, 2, 5, 10, 12, 12],
  'Large hall': [10, 10, 6, 6, 0, -5, -5, -5, 0, 0],
  Live: [-5, 0, 4, 6, 6, 6, 4, 2, 2, 2],
  Pop: [-2, 5, 7, 8, 6, 0, -2, -2, -2, -2],
  Reggae: [0, 0, 0, -6, 0, 6, 6, 0, 0, 0],
  Rock: [8, 5, -6, -8, -3, 4, 9, 11, 11, 11],
  Soft: [5, 2, 0, -2, 0, 4, 8, 10, 11, 12],
  Techno: [8, 6, 0, -6, -5, 0, 8, 10, 10, 9],
};

// Turns the preamp down for presets that boost, so that they don't distort.
export function preset(name) {
  const bands = PRESETS[name] ?? FLAT.bands;
  return { on: true, preamp: -Math.max(0, ...bands) / 2, bands: [...bands] };
}

// Makes anything into usable settings.
export function tidy(eq) {
  const db = (value) => Math.min(RANGE_DB, Math.max(-RANGE_DB, Number(value) || 0));
  return { on: Boolean(eq?.on), preamp: db(eq?.preamp), bands: FREQUENCIES.map((_, i) => db(eq?.bands?.[i])) };
}
