import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, clipboard, dialog, ipcMain, Menu, safeStorage, session, shell } from 'electron';
import { Auth, REDIRECT_URI } from './auth.js';
import { BuiltInPlayer } from './builtin.js';
import { Deck } from './deck.js';
import { createDemoFetch, demoAuth } from './demo.js';
import { FLAT, FREQUENCIES, preset, PRESETS, tidy } from './equaliser.js';
import { Player } from './player.js';
import { buildRadio } from './radio.js';
import { Settings } from './settings.js';
import { Skins, skinTitle } from './skins.js';
import { parsePlaylistId, SpotifyClient } from './spotify.js';
import { WindowManager } from './windows.js';

const DASHBOARD_URL = 'https://developer.spotify.com/dashboard';
const SKINS_URL = 'https://skins.webamp.org';
const SAVED_BY_PAGES = ['showRemaining', 'visualiser', 'effect', 'autoEffect', 'showUpcoming'];
const RENDERER_SETTINGS = [...SAVED_BY_PAGES, 'listening'];
const MAIN_HEIGHT = 116;
const SHADE_HEIGHT = 14;
const REPEAT_ORDER = ['off', 'context', 'track'];
const demo = process.argv.includes('--demo');

if (demo) app.setPath('userData', path.join(app.getPath('temp'), 'spotyamp-demo'));

let windows;
let settings;
let auth;
let client;
let player;
let deck;
let builtIn = null;
let skins;
let skin = null; // the one in use, or null for our own look

const showStatus = (text) => windows.send('main', 'status', text);

// The sign-in form lives in the playlist window.
function askToSignIn() {
  deck.clear();
  windows.open('playlist', { focus: true });
  windows.broadcast('signed-in', false);
}

function showOpenDialog() {
  windows.open('playlist', { focus: true });
  if (auth.loggedIn) windows.send('playlist', 'open-dialog');
}

const signOut = () => {
  auth.logout();
  client.forgetUser();
  player.stopPolling();
  builtIn?.setEnabled(false);
  askToSignIn();
};

function setBuiltIn(enabled) {
  settings.set('preferBuiltIn', enabled);
  player.preferredDeviceId = null;
  builtIn.setEnabled(enabled);
}

async function deviceMenu() {
  const items = await connectDevices();
  if (!builtIn) return items;
  return [
    {
      label: 'Built-in player',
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
    click: () => player.transfer(d.id).catch((err) => showStatus(err.message)),
  }));
}

// ---- Songs and artists

// For menus, which have nobody to report an error to.
const attempt = (action) => async () => {
  try {
    await action();
  } catch (err) {
    showStatus(err.message);
  }
};

async function startRadio(seed) {
  showStatus('Tuning in...');
  const { name, tracks, varied } = await buildRadio(client, seed);
  windows.open('playlist');
  await deck.openTracks(name, tracks, 0);
  showStatus(varied ? name : `${name}: found no similar artists`);
}

function showArtist(artist) {
  windows.open('library', { focus: true });
  windows.send('library', 'show-artist', artist);
}

async function tracksOf(item) {
  if (item.type === 'artist') return client.artistTracks(item);
  if (item.type === 'album') return (await client.loadAlbum(item.id, item.name)).tracks;
  return [item];
}

async function addTo(playlist, item) {
  const tracks = (await tracksOf(item)).filter((t) => t.uri);
  if (!tracks.length) throw new Error('Found no songs to add');
  await client.addToPlaylist(playlist.id, tracks.map((t) => t.uri));
  deck.added(playlist.id, tracks);
  showStatus(`Added ${tracks.length === 1 ? tracks[0].title : `${tracks.length} songs`} to ${playlist.name}`);
}

async function playlistMenu(from, item) {
  if (!auth.canEditPlaylists) return [{ label: 'Sign out and in again to change playlists', enabled: false }];
  try {
    const playlists = await client.listEditablePlaylists();
    return [
      { label: 'New playlist...', click: () => windows.send(from, 'new-playlist', item) },
      { type: 'separator' },
      ...playlists.map((p) => ({ label: p.name.replaceAll('&', '&&'), click: attempt(() => addTo(p, item)) })),
    ];
  } catch (err) {
    return [{ label: err.message, enabled: false }];
  }
}

async function itemMenu(from, item) {
  const { type } = item;
  const artist = type === 'track' ? item.artists?.[0] : null;
  const add = { artist: 'Add songs to playlist', album: 'Add album to playlist' }[type] ?? 'Add to playlist';
  return [
    { label: type === 'artist' ? 'Show songs and albums' : 'Play', click: () => windows.send(from, 'open-selected') },
    ...(type === 'track' ? [{ label: 'Play next', click: attempt(() => deck.enqueue(item)) }] : []),
    ...(type === 'artist' || artist ? [{ label: 'Start radio', click: attempt(() => startRadio(item)) }] : []),
    ...(artist?.id ? [{ label: `More by ${artist.name.replaceAll('&', '&&')}`, click: () => showArtist(artist) }] : []),
    ...(type !== 'playlist' ? [{ type: 'separator' }, { label: add, submenu: await playlistMenu(from, item) }] : []),
  ];
}

const popup = (from, template) => Menu.buildFromTemplate(template).popup({ window: windows.get(from) });

// ---- Skins

function useSkin(name) {
  skin = name ? skins.load(name) : null;
  settings.set('skin', name);
  windows.broadcast('skin', skin);
  showStatus(`Skin: ${name ? skinTitle(name) : 'Spotyamp'}`);
}

async function chooseSkinFile() {
  const { filePaths: [file] } = await dialog.showOpenDialog(windows.main, {
    title: 'Add a Winamp skin',
    filters: [{ name: 'Winamp skins', extensions: ['wsz', 'zip'] }],
    properties: ['openFile'],
  });
  if (file) useSkin(skins.add(path.basename(file), fs.readFileSync(file)));
}

function skinMenu() {
  const current = skin ? settings.get('skin') : '';
  const choice = (label, name) => ({ label, type: 'radio', checked: name === current, click: attempt(() => useSkin(name)) });
  return [
    choice('Spotyamp', ''),
    ...skins.list().map((name) => choice(skinTitle(name).replaceAll('&', '&&'), name)),
    { type: 'separator' },
    { label: 'Add a skin...', click: attempt(chooseSkinFile) },
    { label: 'Find skins online', click: () => shell.openExternal(SKINS_URL) },
    {
      label: 'Open skins folder',
      click: () => {
        fs.mkdirSync(skins.folder, { recursive: true });
        shell.openPath(skins.folder);
      },
    },
  ];
}

const showDevices = async () => Menu.buildFromTemplate(await deviceMenu()).popup({ window: windows.main });

function mainMenu() {
  const { track } = player.state;
  const signedIn = auth.loggedIn;
  return [
    { label: 'Open playlist...', enabled: signedIn, click: showOpenDialog },
    { label: 'Show track in Spotify', enabled: Boolean(track?.uri), click: () => shell.openExternal(track.uri) },
    { label: 'Start radio from this song', enabled: signedIn && Boolean(track?.artists.length), click: attempt(() => startRadio(track)) },
    { label: 'Choose where Spotify plays...', enabled: signedIn, click: showDevices },
    { type: 'separator' },
    ...[['library', 'Media library'], ['visualiser', 'Visualiser']].map(([id, label]) => ({
      label, type: 'checkbox', checked: windows.isOpen(id), click: () => windows.toggle(id),
    })),
    { type: 'separator' },
    { label: 'Skin', submenu: skinMenu() },
    {
      label: 'Size',
      submenu: [1, 1.5, 2, 3].map((scale) => ({
        label: `${scale * 100}%`,
        type: 'radio',
        checked: settings.get('scale') === scale,
        click: () => windows.setScale(scale),
      })),
    },
    {
      label: 'Always on top',
      type: 'checkbox',
      checked: settings.get('alwaysOnTop'),
      click: ({ checked }) => windows.setAlwaysOnTop(checked),
    },
    { type: 'separator' },
    { label: 'Sign out of Spotify', enabled: signedIn && !demo, click: signOut },
    { label: 'Exit', click: () => app.quit() },
  ];
}

function setEqualiser(next, except) {
  const equaliser = tidy(next);
  settings.set('equaliser', equaliser);
  builtIn?.setEqualiser(equaliser);
  // Not to the window it came from, whose sliders may have moved on already.
  if (!except) windows.send('equaliser', 'equaliser', equaliser);
}

const presetMenu = () => ['Flat', null, ...Object.keys(PRESETS)].map((name) => (name === null ? { type: 'separator' } : {
  label: name,
  click: () => {
    setEqualiser(name === 'Flat' ? { ...FLAT, on: settings.get('equaliser').on } : preset(name));
    showStatus(`EQ: ${name}`);
  },
}));

function setListening(on) {
  settings.set('listening', on);
  windows.broadcast('listening', on);
}

// Lets our own pages, and only while the user has asked for it, hear the
// computer's sound. A capture must include a picture as well, so pages get one
// of themselves; that way no screen recording permission is needed.
function allowListening() {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const allowed = settings.get('listening') && request.audioRequested && request.frame
      && windows.ownsFrame(request.frame);
    callback(allowed ? { video: request.frame, audio: 'loopback' } : null);
  });
}

function listeningProblem() {
  if (process.platform !== 'darwin') return null;
  const [major, minor = 0] = process.getSystemVersion().split('.').map(Number);
  return major > 14 || (major === 14 && minor >= 2) ? null : 'Reacting to sound needs macOS 14.2 or later';
}

async function openList(open) {
  windows.open('playlist');
  await open();
}

// Everything the pages can ask for. `from` is the window that is asking.
const handlers = {
  init: () => ({
    loggedIn: auth.loggedIn,
    clientId: settings.clientId,
    redirectUri: REDIRECT_URI,
    state: player.state,
    cursor: deck.cursor,
    list: deck.list,
    upcoming: deck.upcoming,
    openWindows: windows.openIds,
    equaliser: tidy(settings.get('equaliser')),
    frequencies: FREQUENCIES,
    settings: Object.fromEntries(RENDERER_SETTINGS.map((key) => [key, settings.get(key)])),
  }),
  getSkin: () => skin,
  addSkin: (_from, name, bytes) => useSkin(skins.add(String(name), Buffer.from(bytes))),
  setEqualiser: (from, equaliser, message) => {
    setEqualiser(equaliser, from);
    showStatus(String(message));
  },
  showPresets: (from) => Menu.buildFromTemplate(presetMenu()).popup({ window: windows.get(from) }),
  ready: (from) => windows.ready(from),
  saveSetting: (_from, key, value) => {
    if (SAVED_BY_PAGES.includes(key)) settings.set(key, value);
  },

  // Account
  login: async (_from, clientId) => {
    const id = String(clientId).trim();
    if (!/^[0-9a-f]{32}$/i.test(id)) throw new Error('A Client ID is 32 letters and digits');
    await auth.login(id);
    player.start();
    builtIn?.setEnabled(settings.get('preferBuiltIn'));
    windows.broadcast('signed-in', true);
    showOpenDialog();
  },
  openDashboard: () => shell.openExternal(DASHBOARD_URL),
  copyRedirectUri: () => clipboard.writeText(REDIRECT_URI),

  // Track list
  openPlaylist: (_from, input, name) => {
    const id = parsePlaylistId(input);
    if (!id) throw new Error('That is not a Spotify playlist link');
    return openList(async () => {
      await deck.openPlaylist(id, name);
      settings.set('lastPlaylist', { id, name: deck.list?.name });
    });
  },
  openAlbum: (_from, id, name) => openList(() => deck.openAlbum(id, name)),
  openTracks: (_from, name, tracks, index) => openList(() => deck.openTracks(name, tracks, index)),
  playAt: (_from, index) => deck.playAt(index),
  select: (_from, index) => { deck.selected = index; },
  enqueue: (_from, track) => deck.enqueue(track),
  showOpenDialog,
  showFind: () => {
    if (!deck.list) return;
    windows.open('playlist', { focus: true });
    windows.send('playlist', 'find');
  },

  // Media library
  listPlaylists: () => client.listPlaylists(),
  library: async (_from, section, offset = 0, query = '') => {
    if (section === 'playlists') {
      const items = await client.listPlaylists();
      return { items, next: null, total: items.length };
    }
    if (section === 'search') {
      const items = await client.search(query);
      return { items, next: null, total: items.length };
    }
    if (section === 'artist') {
      const items = await client.artistPage(query);
      return { items, next: null, total: items.length };
    }
    if (!auth.canReadLibrary) throw new Error('Sign out and in again to let Spotyamp read your library.');
    return section === 'albums' ? client.savedAlbums(offset) : client.likedTracks(offset);
  },

  startRadio: (_from, seed) => startRadio(seed),
  showItemMenu: async (from, item) => popup(from, await itemMenu(from, item)),
  showPlaylistMenu: async (from, item) => popup(from, await playlistMenu(from, item)),
  createPlaylist: async (_from, name, item) => {
    const title = String(name).trim().slice(0, 100);
    if (title) await addTo(await client.createPlaylist(title), item);
  },

  // Playback
  play: async () => {
    if (!await deck.play()) showOpenDialog();
  },
  pause: () => player.pause(),
  stop: () => player.stop(),
  next: () => player.next(),
  previous: () => player.previous(),
  seek: (_from, ms) => player.seek(ms),
  seekBy: async (_from, ms) => {
    const { track } = player.state;
    if (track) await player.seek(Math.min(player.position + ms, track.duration));
  },
  setVolume: (_from, percent) => player.setVolume(percent),
  toggleShuffle: () => player.setShuffle(!player.state.shuffle),
  cycleRepeat: () => player.setRepeat(
    REPEAT_ORDER[(REPEAT_ORDER.indexOf(player.state.repeat) + 1) % REPEAT_ORDER.length]),

  // Visualiser
  showEffects: (from, names, current) => {
    const auto = settings.get('autoEffect');
    const pick = (name) => windows.send(from, 'effect', name);
    Menu.buildFromTemplate([
      ...names.map((name) => ({ label: name, type: 'radio', checked: name === current, click: () => pick(name) })),
      { type: 'separator' },
      { label: 'Change automatically', type: 'checkbox', checked: auto, click: () => pick(auto ? current : null) },
      { label: 'React to sound', type: 'checkbox', checked: settings.get('listening'), click: ({ checked }) => setListening(checked) },
      { label: 'Full screen', type: 'checkbox', checked: windows.get(from).isFullScreen(), click: () => windows.toggleFullScreen(from) },
    ]).popup({ window: windows.get(from) });
  },

  // Reacting to sound
  setListening: (_from, on) => setListening(Boolean(on)),
  prepareListening: async (from) => {
    const problem = listeningProblem();
    if (problem) throw new Error(problem);
    // Captures must follow a click, but the choice may date from an earlier run.
    await windows.simulateGesture(from);
  },
  listeningRefused: () => (process.platform !== 'darwin' ? 'Could not listen to the computer\'s sound'
    : `Allow ${app.isPackaged ? 'Spotyamp' : 'your terminal app'} in System Settings > Privacy & Security > Screen & System Audio Recording`),
  listeningFailed: (_from, reason) => {
    if (!settings.get('listening')) return; // the other window got there first
    setListening(false);
    showStatus(reason);
    windows.send('visualiser', 'listening-failed', reason);
  },

  // Windows
  startDrag: (from) => windows.startDrag(from),
  startResize: (from) => windows.startDrag(from, true),
  drag: () => windows.drag(),
  endDrag: () => windows.endDrag(),
  shade: (_from, shaded) => windows.setMainHeight(shaded ? SHADE_HEIGHT : MAIN_HEIGHT),
  toggleWindow: (_from, id) => windows.toggle(id),
  closeWindow: (from) => (from === 'main' ? app.quit() : windows.close(from)),
  toggleFullScreen: (from) => windows.toggleFullScreen(from),
  toggleScale: () => windows.setScale(windows.scale === 1 ? 2 : 1),
  toggleAlwaysOnTop: () => {
    const on = !settings.get('alwaysOnTop');
    windows.setAlwaysOnTop(on);
    showStatus(`Always on top: ${on ? 'on' : 'off'}`);
  },
  showTrack: () => {
    const { track } = player.state;
    if (track?.uri) shell.openExternal(track.uri);
  },
  minimise: () => windows.main.minimize(),
  showMenu: () => Menu.buildFromTemplate(mainMenu()).popup({ window: windows.main }),
  showDevices,
};

// Errors are returned rather than thrown so that the page gets the plain
// message, without Electron's "Error invoking remote method" prefix.
ipcMain.handle('call', async (event, method, args) => {
  try {
    const from = windows.idOf(event.sender);
    if (!from || !Object.hasOwn(handlers, method)) throw new Error(`Unknown call: ${method}`);
    return { value: await handlers[method](from, ...args) };
  } catch (err) {
    showStatus(err.message);
    // The session can expire while a call is being made.
    if (!auth.loggedIn && deck.list) askToSignIn();
    return { error: err.message };
  }
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (windows?.main?.isMinimized()) windows.main.restore();
    windows?.main?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    // Installed copies have their own icon; `npm start` would show Electron's.
    if (!app.isPackaged) app.dock?.setIcon(path.join(import.meta.dirname, '..', 'icon.png'));
    // macOS needs an application menu for Cmd+Q and for pasting into inputs.
    Menu.setApplicationMenu(process.platform === 'darwin'
      ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null);
    settings = new Settings(path.join(app.getPath('userData'), 'settings.json'), safeStorage);
    skins = new Skins(path.join(app.getPath('userData'), 'skins'));
    try {
      if (settings.get('skin')) skin = skins.load(settings.get('skin'));
    } catch { /* it has been deleted: use our own look */ }
    windows = new WindowManager({
      settings,
      onChange: () => windows.broadcast('windows', windows.openIds),
    });
    const openExternal = (url) => shell.openExternal(url);
    auth = demo ? demoAuth : new Auth({ store: settings, openExternal });
    client = new SpotifyClient({ auth, fetch: demo ? createDemoFetch().fetch : undefined });
    if (!demo) {
      builtIn = new BuiltInPlayer({
        auth,
        equaliser: tidy(settings.get('equaliser')),
        onStatus: showStatus,
        onFailure: (id) => player.deviceFailed(id).catch((err) => showStatus(err.message)),
      });
    }
    player = new Player({
      client,
      builtIn,
      hostname: os.hostname(),
      launchSpotify: () => shell.openExternal('spotify:').catch(() => {
        throw new Error('The Spotify app is not installed');
      }),
    });
    player.on('state', (state) => windows.broadcast('state', state));
    player.on('status', showStatus);
    player.on('problem', (err) => {
      if (auth.loggedIn) showStatus(err.message);
      else signOut();
    });
    deck = new Deck({ client, player });
    deck.on('status', showStatus);
    deck.on('list', (list) => windows.send('playlist', 'list', list));
    deck.on('upcoming', (tracks) => windows.send('playlist', 'upcoming', tracks));
    deck.on('cursor', (cursor) => windows.broadcast('cursor', cursor));

    allowListening();
    windows.openAll();
    if (!auth.loggedIn) {
      askToSignIn();
      return;
    }
    player.start();
    builtIn?.setEnabled(settings.get('preferBuiltIn'));
    const last = settings.get('lastPlaylist');
    if (last) deck.openPlaylist(last.id, last.name, { autoplay: false }).catch((err) => showStatus(err.message));
    else showOpenDialog();
  });
}
