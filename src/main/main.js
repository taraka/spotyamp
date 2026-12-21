import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, clipboard, ipcMain, Menu, safeStorage, screen, shell } from 'electron';
import { Auth, REDIRECT_URI } from './auth.js';
import { BuiltInPlayer } from './builtin.js';
import { createDemoFetch, demoAuth } from './demo.js';
import { Player } from './player.js';
import { Settings } from './settings.js';
import { parsePlaylistId, SpotifyClient } from './spotify.js';

const WIDTH = 275;
const DASHBOARD_URL = 'https://developer.spotify.com/dashboard';
const RENDERER_SETTINGS = ['playlistOpen', 'playlistHeight', 'showRemaining', 'visualiser', 'lastPlaylist'];
const demo = process.argv.includes('--demo');

if (demo) app.setPath('userData', path.join(app.getPath('temp'), 'spotyamp-demo'));

let win;
let settings;
let auth;
let client;
let player;
let builtIn = null;
let contentHeight = 116;

const send = (channel, data) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
};

function resizeWindow() {
  const scale = settings.get('scale');
  const [width, height] = [WIDTH * scale, contentHeight * scale].map(Math.round);
  win.webContents.setZoomFactor(scale);
  // Some platforms ignore setContentSize on a non-resizable window.
  win.setResizable(true);
  win.setContentSize(width, height);
  win.setResizable(false);
}

function savedPosition() {
  const p = settings.get('windowPosition');
  if (!p) return {};
  // Drop positions on a monitor that is no longer connected.
  const visible = screen.getAllDisplays().some(({ workArea: a }) =>
    p.x >= a.x - 50 && p.x < a.x + a.width - 50 && p.y >= a.y && p.y < a.y + a.height - 20);
  return visible ? p : {};
}

function createWindow() {
  const scale = settings.get('scale');
  win = new BrowserWindow({
    ...savedPosition(),
    width: WIDTH * scale,
    height: contentHeight * scale,
    useContentSize: true,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    roundedCorners: false,
    show: false,
    backgroundColor: '#1d1d2e',
    title: 'Spotyamp',
    alwaysOnTop: settings.get('alwaysOnTop'),
    webPreferences: {
      preload: path.join(import.meta.dirname, 'preload.cjs'),
      sandbox: true,
      // Keep the clock and marquee running behind other windows.
      backgroundThrottling: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.on('close', () => {
    const [x, y] = win.getPosition();
    settings.set('windowPosition', { x, y });
  });
  win.on('closed', () => {
    win = null;
    // The built-in player's hidden window would otherwise keep the app alive.
    app.quit();
  });
  win.loadFile(path.join(import.meta.dirname, '../renderer/index.html'));
}

const signOut = () => {
  auth.logout();
  player.stopPolling();
  builtIn?.setEnabled(false);
  send('signed-out');
};

function setBuiltIn(enabled) {
  settings.set('builtInPlayer', enabled);
  player.preferredDeviceId = null;
  builtIn.setEnabled(enabled);
}

async function deviceMenu() {
  const items = await connectDevices();
  if (!builtIn) return items;
  return [
    {
      label: 'Built-in player (experimental)',
      type: 'checkbox',
      checked: builtIn.enabled,
      click: ({ checked }) => setBuiltIn(checked),
    },
    // Unticking and ticking the option tries again.
    ...(builtIn.failure ? [{ label: builtIn.failure, enabled: false }] : []),
    { type: 'separator' },
    ...items,
  ];
}

async function connectDevices() {
  let devices = [];
  let note = 'No devices - open Spotify first';
  try {
    devices = await player.devices();
  } catch (err) {
    note = err.message;
  }
  if (!devices.length) return [{ label: note, enabled: false }];
  return devices.map((d) => ({
    label: `${d.name} (${d.type})`,
    type: 'checkbox',
    checked: d.is_active,
    click: () => player.transfer(d.id).catch((err) => send('status', err.message)),
  }));
}

function mainMenu() {
  const { track } = player.state;
  const signedIn = auth.loggedIn;
  return [
    { label: 'Open playlist...', enabled: signedIn, click: () => send('open-dialog') },
    { label: 'Show track in Spotify', enabled: Boolean(track?.uri), click: () => shell.openExternal(track.uri) },
    { type: 'separator' },
    {
      label: 'Size',
      submenu: [1, 1.5, 2, 3].map((scale) => ({
        label: `${scale * 100}%`,
        type: 'radio',
        checked: settings.get('scale') === scale,
        click: () => { settings.set('scale', scale); resizeWindow(); },
      })),
    },
    {
      label: 'Always on top',
      type: 'checkbox',
      checked: settings.get('alwaysOnTop'),
      click: ({ checked }) => { settings.set('alwaysOnTop', checked); win.setAlwaysOnTop(checked); },
    },
    { type: 'separator' },
    { label: 'Sign out of Spotify', enabled: signedIn && !demo, click: signOut },
    { label: 'Exit', click: () => app.quit() },
  ];
}

const handlers = {
  init: () => ({
    loggedIn: auth.loggedIn,
    clientId: settings.clientId,
    redirectUri: REDIRECT_URI,
    state: player.state,
    settings: Object.fromEntries(RENDERER_SETTINGS.map((key) => [key, settings.get(key)])),
  }),
  saveSetting: (key, value) => {
    if (RENDERER_SETTINGS.includes(key)) settings.set(key, value);
  },
  login: async (clientId) => {
    const id = String(clientId).trim();
    if (!/^[0-9a-f]{32}$/i.test(id)) throw new Error('A Client ID is 32 letters and digits');
    await auth.login(id);
    player.start();
    builtIn?.setEnabled(settings.get('builtInPlayer'));
    win?.show();
  },
  openDashboard: () => shell.openExternal(DASHBOARD_URL),
  copyRedirectUri: () => clipboard.writeText(REDIRECT_URI),

  listPlaylists: () => client.listPlaylists(),
  loadPlaylist: (input, name) => {
    const id = parsePlaylistId(input);
    if (!id) throw new Error('That is not a Spotify playlist link');
    return client.loadPlaylist(id, {
      name,
      onProgress: (done, total) => {
        if (total > done) send('status', `Loading ${done}/${total}`);
      },
    });
  },
  queue: () => player.queue(),

  playPlaylist: (playlist, track) => player.playPlaylist(playlist, track),
  play: () => player.play(),
  pause: () => player.pause(),
  stop: () => player.stop(),
  next: () => player.next(),
  previous: () => player.previous(),
  seek: (ms) => player.seek(ms),
  setVolume: (percent) => player.setVolume(percent),
  setShuffle: (on) => player.setShuffle(on),
  setRepeat: (mode) => player.setRepeat(mode),

  setHeight: (height) => {
    contentHeight = Math.min(2000, Math.max(14, Number(height) || 116));
    resizeWindow();
    if (!win.isVisible()) win.show();
  },
  toggleScale: () => {
    settings.set('scale', settings.get('scale') === 1 ? 2 : 1);
    resizeWindow();
  },
  minimise: () => win.minimize(),
  close: () => app.quit(),
  showMenu: () => Menu.buildFromTemplate(mainMenu()).popup({ window: win }),
  showDevices: async () => Menu.buildFromTemplate(await deviceMenu()).popup({ window: win }),
};

// Errors are returned rather than thrown so that the renderer gets the plain
// message, without Electron's "Error invoking remote method" prefix.
ipcMain.handle('call', async (_event, method, args) => {
  try {
    if (!Object.hasOwn(handlers, method)) throw new Error(`Unknown call: ${method}`);
    return { value: await handlers[method](...args) };
  } catch (err) {
    if (!auth.loggedIn) send('signed-out');
    return { error: err.message };
  }
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    // macOS needs an application menu for Cmd+Q and for pasting into inputs.
    Menu.setApplicationMenu(process.platform === 'darwin'
      ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null);
    settings = new Settings(path.join(app.getPath('userData'), 'settings.json'), safeStorage);
    const openExternal = (url) => shell.openExternal(url);
    auth = demo ? demoAuth : new Auth({ store: settings, openExternal });
    client = new SpotifyClient({ auth, fetch: demo ? createDemoFetch().fetch : undefined });
    if (!demo) builtIn = new BuiltInPlayer({ auth, onStatus: (text) => send('status', text) });
    player = new Player({
      client,
      builtIn,
      hostname: os.hostname(),
      launchSpotify: () => shell.openExternal('spotify:').catch(() => {
        throw new Error('The Spotify app is not installed');
      }),
    });
    player.on('state', (state) => send('state', state));
    player.on('status', (text) => send('status', text));
    player.on('problem', (err) => {
      if (auth.loggedIn) send('status', err.message);
      else signOut();
    });
    createWindow();
    if (auth.loggedIn) {
      player.start();
      builtIn?.setEnabled(settings.get('builtInPlayer'));
    }
  });
}
