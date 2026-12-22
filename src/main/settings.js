import fs from 'node:fs';
import path from 'node:path';
import { FLAT } from './equaliser.js';

const DEFAULTS = {
  clientId: '', scale: 2, alwaysOnTop: false, showRemaining: false, visualiser: 'bars', effect: '', autoEffect: true, lastPlaylist: null,
  windows: { playlist: { open: true } },
  preferBuiltIn: true, scope: '', listening: false, showUpcoming: true, skin: '', equaliser: FLAT,
};

// JSON settings. The refresh token is only written to disk encrypted by the OS
// keychain; where none is available it lasts until the app quits.
export class Settings {
  #token;

  constructor(file, safeStorage) {
    this.file = file;
    this.safeStorage = safeStorage;
    // Only what has been chosen, so that defaults can change between versions.
    this.values = {};
    try {
      this.values = { ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    } catch { /* first run or unreadable file: use the defaults */ }
  }

  get(key) { return this.values[key] ?? DEFAULTS[key]; }

  set(key, value) {
    this.values[key] = value;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.values, null, 2));
    fs.renameSync(temp, this.file);
  }

  get clientId() { return this.get('clientId'); }
  set clientId(value) { this.set('clientId', value); }

  get scope() { return this.get('scope'); }
  set scope(value) { this.set('scope', value); }

  get refreshToken() {
    if (this.#token === undefined) {
      this.#token = null;
      const saved = this.get('encryptedToken');
      if (saved && this.safeStorage.isEncryptionAvailable()) {
        try {
          this.#token = this.safeStorage.decryptString(Buffer.from(saved, 'base64'));
        } catch { /* keychain changed: sign in again */ }
      }
    }
    return this.#token;
  }

  set refreshToken(token) {
    this.#token = token;
    this.set('encryptedToken', token && this.safeStorage.isEncryptionAvailable()
      ? this.safeStorage.encryptString(token).toString('base64') : null);
  }
}
