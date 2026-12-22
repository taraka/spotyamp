// Built-in playback: runs Spotify's Web Playback SDK in a hidden
// window, which makes Spotyamp a Spotify Connect device of its own. Needs the
// Widevine module, which the castlabs Electron build downloads on first use.
import http from 'node:http';
import path from 'node:path';
import { app, BrowserWindow, components, ipcMain, session } from 'electron';
import { FREQUENCIES } from './equaliser.js';
import { isSigned } from './signature.js';

const START_TIMEOUT_MS = 60_000;
const PARTITION = 'builtin-player';

const PAGE = `<!doctype html><meta charset="utf-8"><title>Spotyamp player</title>
<script>
  window.onSpotifyWebPlaybackSDKReady = () => {
    const player = new Spotify.Player({
      name: 'Spotyamp',
      volume: 0.7,
      getOAuthToken: (done) => host.getToken().then(done, () => {}),
    });
    player.addListener('ready', ({ device_id }) => host.report('ready', device_id));
    player.addListener('not_ready', () => host.report('not_ready'));
    for (const type of ['initialization_error', 'authentication_error', 'account_error', 'playback_error']) {
      player.addListener(type, ({ message }) => host.report(type, message));
    }
    player.connect();
  };
</script>
<script src="https://sdk.scdn.co/spotify-player.js" onerror="host.report('load_error')"></script>`;

// These stop playback altogether; playback_error may only affect one track.
const FATAL = {
  load_error: () => 'could not load the Spotify player',
  initialization_error: (detail) => `DRM is not working (${detail})`,
  authentication_error: () => 'sign out and in again to allow it',
  account_error: () => 'Spotify Premium is required',
};

export class BuiltInPlayer {
  #starting = null;
  #settle = null; // { resolve, reject } of the start in progress
  #window = null;
  #server = null;
  enabled = false;
  deviceId = null;
  failure = null;
  #equaliser;

  // `onFailure` gets the ID of the device that was lost, if it had started.
  constructor({ auth, equaliser, onStatus, onFailure = () => {} }) {
    this.#equaliser = equaliser;
    this.auth = auth;
    this.onStatus = onStatus;
    this.onFailure = onFailure;
    ipcMain.handle('builtin:token', (event) => {
      this.#checkSender(event);
      return auth.getAccessToken();
    });
    ipcMain.on('builtin:report', (event, type, detail) => {
      this.#checkSender(event);
      this.#onReport(type, detail);
    });
    ipcMain.on('builtin:equaliser', (event) => {
      if (event.sender === this.#window?.webContents && event.senderFrame) this.#sendEqualiser(event.senderFrame);
    });
  }

  // Spotify's player runs in a frame of its own, so tell all of them.
  setEqualiser(equaliser) {
    this.#equaliser = equaliser;
    for (const frame of this.#window?.webContents.mainFrame.framesInSubtree ?? []) this.#sendEqualiser(frame);
  }

  #sendEqualiser(frame) {
    frame.send('builtin:equaliser', { ...this.#equaliser, frequencies: FREQUENCIES });
  }

  #checkSender(event) {
    const page = this.#window?.webContents;
    if (event.sender !== page || event.senderFrame !== page.mainFrame) throw new Error('Unexpected sender');
  }

  setEnabled(enabled) {
    this.#shutDown(new Error('Built-in player turned off'));
    this.enabled = enabled;
    this.failure = null;
    // Failures are reported by #fail.
    if (enabled) this.start().catch(() => {});
  }

  // Resolves to the device ID. After a failure it stays failed until it is
  // enabled again, so that playback falls back to the Spotify app at once.
  start() {
    if (this.failure) return Promise.reject(new Error(this.failure));
    this.#starting ??= this.#start();
    return this.#starting;
  }

  #start() {
    if (!this.auth.canStream) return Promise.reject(this.#fail(FATAL.authentication_error()));
    // Spotify is certain to refuse it, so don't keep anyone waiting.
    if (!isSigned()) {
      return Promise.reject(this.#fail(app.isPackaged ? 'this copy was built without a signature' : 'not signed yet - run "npm run vmp-sign"'));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.#fail('timed out while starting'), START_TIMEOUT_MS);
      const settle = {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      };
      this.#settle = settle;
      this.#launch(settle).catch((err) => {
        if (this.#settle === settle) this.#fail(err.message);
      });
    });
  }

  async #launch(settle) {
    await components.whenReady().catch(() => {
      throw new Error('could not download the Widevine DRM module');
    });
    if (this.#settle !== settle) return; // turned off meanwhile
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE);
    });
    this.#server = server;
    // The SDK needs a secure origin, and loopback counts as one.
    await new Promise((resolve, reject) => {
      server.on('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    if (this.#settle !== settle) return;

    const playerSession = session.fromPartition(PARTITION);
    playerSession.webRequest.onCompleted({ urls: ['https://*/*widevine-license*'] }, ({ statusCode }) => {
      if (statusCode >= 400) {
        this.#fail(`Spotify refused the DRM licence (${statusCode}) - see "Built-in player" in the README`);
      }
    });
    this.#window = new BrowserWindow({
      show: false,
      skipTaskbar: true,
      webPreferences: {
        session: playerSession,
        preload: path.join(import.meta.dirname, 'builtin-preload.cjs'),
        sandbox: true,
        nodeIntegrationInSubFrames: true, // only means that the preload runs in them
        autoplayPolicy: 'no-user-gesture-required',
        backgroundThrottling: false,
      },
    });
    const { webContents } = this.#window;
    webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    webContents.on('will-navigate', (event) => event.preventDefault());
    webContents.on('render-process-gone', () => this.#fail('the player crashed'));
    // Visible in the terminal when run with `npm start`.
    webContents.on('console-message', ({ level, message }) => {
      if (level === 'error' || level === 'warning') console.log(`[built-in player] ${message}`);
    });
    await this.#window.loadURL(`http://127.0.0.1:${server.address().port}/`);
  }

  #onReport(type, detail) {
    if (type === 'ready') {
      this.deviceId = detail;
      // After a reconnect the ID can change, and start() must hand out the new one.
      if (this.#settle) this.#settle.resolve(detail);
      this.#settle = null;
      this.#starting = Promise.resolve(detail);
    } else if (FATAL[type]) {
      this.#fail(FATAL[type](detail));
    } else if (type === 'playback_error') {
      this.onStatus(`Playback problem: ${detail}`);
    }
  }

  #fail(reason) {
    this.failure = `Built-in player: ${reason}`;
    console.log(this.failure);
    this.onStatus(this.failure);
    const error = new Error(this.failure);
    const lost = this.deviceId;
    this.#shutDown(error);
    this.onFailure(lost);
    return error;
  }

  #shutDown(reason) {
    this.#settle?.reject(reason);
    this.#settle = null;
    this.#starting = null;
    this.deviceId = null;
    this.#server?.close();
    this.#server = null;
    const window = this.#window;
    this.#window = null;
    if (window && !window.isDestroyed()) window.destroy();
  }
}
