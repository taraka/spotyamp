// Classic Winamp skins: .wsz files, which are zip files of bitmaps.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SHEETS = ['main', 'titlebar', 'cbuttons', 'numbers', 'nums_ex', 'text', 'playpaus', 'monoster', 'posbar', 'shufrep',
  'volume', 'balance', 'eqmain', 'pledit', 'gen'];
const PICTURES = SHEETS.flatMap((name) => [`${name}.bmp`, `${name}.png`]);
const TEXTS = ['pledit.txt', 'viscolor.txt'];
const MAX_SKIN = 32 * 1024 * 1024;
const MAX_FILE = 8 * 1024 * 1024;
const NOT_A_SKIN = 'That is not a classic Winamp skin (.wsz)';

// Reads the wanted files from a zip file: { 'main.bmp': Buffer }. Folders and
// upper case are ignored, as skins vary; files nearest the top win.
export function readZip(zip, wanted) {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0 || end + 22 > zip.length) throw new Error('Not a zip file');
  const files = {};
  const depths = {};
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('Damaged zip file');
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const parts = zip.toString('latin1', at + 46, at + 46 + nameLength).toLowerCase().split(/[\\/]/);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    const name = parts.at(-1);
    if (!wanted.includes(name) || depths[name] <= parts.length) continue;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    try {
      files[name] = method === 0 ? data : zlib.inflateRawSync(data, { maxOutputLength: MAX_FILE });
      depths[name] = parts.length;
    } catch { /* skins with a damaged file still have the others */ }
  }
  return files;
}

// The playlist's colours, from an .ini-style file.
export function parsePlaylistColours(text) {
  const colours = {};
  for (const [, key, hex] of text.matchAll(/^\s*(\w+)\s*=\s*#?([0-9a-f]{6})\b/gim)) colours[key.toLowerCase()] = `#${hex.toLowerCase()}`;
  return {
    normal: colours.normal ?? '#00ff00',
    current: colours.current ?? '#ffffff',
    background: colours.normalbg ?? '#000000',
    selected: colours.selectedbg ?? '#0000c6',
  };
}

// The visualiser's 24 colours: background, dots, 16 for the bars from the top
// down, 5 for the oscilloscope and the peaks. Null if any are missing.
export function parseVisualiserColours(text) {
  const colours = [...text.matchAll(/^\s*(\d{1,3})\s*,?\s*(\d{1,3})\s*,?\s*(\d{1,3})/gm)]
    .map(([, r, g, b]) => `rgb(${r}, ${g}, ${b})`);
  return colours.length >= 24 ? colours.slice(0, 24) : null;
}

export function parseSkin(bytes) {
  let files;
  try {
    files = readZip(bytes, [...PICTURES, ...TEXTS]);
  } catch {
    throw new Error(NOT_A_SKIN);
  }
  const sheets = {};
  for (const name of SHEETS) {
    const picture = files[`${name}.bmp`] ?? files[`${name}.png`];
    if (picture?.length) sheets[name] = picture;
  }
  if (!sheets.main) throw new Error(NOT_A_SKIN);
  const text = (name) => files[name]?.toString('latin1') ?? '';
  return { sheets, playlist: parsePlaylistColours(text('pledit.txt')), visualiser: parseVisualiserColours(text('viscolor.txt')) };
}

// The skins that have been added, kept as files in one folder.
export class Skins {
  constructor(folder) { this.folder = folder; }

  list() {
    try {
      return fs.readdirSync(this.folder).filter((name) => /\.(wsz|zip)$/i.test(name))
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    } catch {
      return []; // nothing has been added yet
    }
  }

  load(name) {
    const file = path.join(this.folder, path.basename(name));
    if (fs.statSync(file).size > MAX_SKIN) throw new Error('That skin is too big');
    return parseSkin(fs.readFileSync(file));
  }

  // Returns the name it was saved under.
  add(name, bytes) {
    if (bytes.length > MAX_SKIN) throw new Error('That skin is too big');
    parseSkin(bytes);
    const title = path.basename(name).replace(/\.[^.]*$/, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100).trim();
    const saved = `${title || 'skin'}.wsz`;
    fs.mkdirSync(this.folder, { recursive: true });
    fs.writeFileSync(path.join(this.folder, saved), bytes);
    return saved;
  }
}

export const skinTitle = (name) => name.replace(/\.[^.]*$/, '');
