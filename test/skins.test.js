import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { parsePlaylistColours, parseSkin, parseVisualiserColours, readZip, Skins } from '../src/main/skins.js';

// A minimal zip file. Checksums are left out, as they aren't read.
function zip(files, { store = false } = {}) {
  const locals = [];
  const entries = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = store ? Buffer.from(content) : zlib.deflateRawSync(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(store ? 0 : 8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    entries.push(entry, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(entries);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

test('reads zip files, whatever the folder and case, preferring the top level', () => {
  for (const store of [true, false]) {
    const files = readZip(zip([['Skin/Extra/MAIN.BMP', 'deep'], ['Skin/Main.bmp', 'top'], ['readme.txt', 'x']], { store }), ['main.bmp']);
    assert.deepEqual(Object.keys(files), ['main.bmp']);
    assert.equal(files['main.bmp'].toString(), 'top');
  }
});

test('refuses files that are not skins', () => {
  const whole = zip([['main.bmp', 'BM'.repeat(500)]]);
  for (const bytes of [Buffer.alloc(0), Buffer.from('hello'), whole.subarray(0, 40), zip([['notes.txt', 'x']]), zip([['main.bmp', Buffer.alloc(9 << 20)]])]) {
    assert.throws(() => parseSkin(bytes), /not a classic Winamp skin/);
  }
});

test('reads the colours of a skin, with defaults for missing ones', () => {
  assert.deepEqual(parsePlaylistColours('[Text]\r\nNormal=#80C0FF\r\nCurrent = FFFFFF\r\nNormalBG=url(x)\r\n'), {
    normal: '#80c0ff', current: '#ffffff', background: '#000000', selected: '#0000c6',
  });
  const lines = Array.from({ length: 24 }, (_, i) => `${i}, ${i},0, // colour ${i}`);
  assert.equal(parseVisualiserColours(lines.join('\r\n'))[23], 'rgb(23, 23, 0)');
  assert.equal(parseVisualiserColours(lines.slice(1).join('\n')), null);
});

test('keeps added skins in its folder', () => {
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skins-')), 'skins');
  const skins = new Skins(folder);
  assert.deepEqual(skins.list(), []);
  const bytes = zip([['main.bmp', 'BM']]);
  assert.equal(skins.add('../../Blue: one.zip', bytes), 'Blue_ one.wsz');
  assert.throws(() => skins.add('bad.wsz', Buffer.from('bad')));
  assert.deepEqual(skins.list(), ['Blue_ one.wsz']);
  assert.equal(skins.load('Blue_ one.wsz').sheets.main.toString(), 'BM');
  assert.throws(() => skins.load('../settings.json'));
});
