import { drawStatusIcon, drawTime, Surface, textWidth } from './pixels.js';
import { nextMode, Visualiser } from './visualiser.js';

const { call: invoke, on } = window.spotyamp;
const $ = (id) => document.getElementById(id);

const MAIN_HEIGHT = 116;
const SHADE_HEIGHT = 14;
const MIN_PLAYLIST_HEIGHT = 116;
const LCD_GREEN = '#00e800';
const MESSAGE_MS = 4000;

let state = { playing: false, track: null, position: 0, updatedAt: 0, repeat: 'off' };
let settings = {};
let loggedIn = false;
let shaded = false;
let playlist = null;
let rows = []; // tracks on show: the whole playlist, or the queue if unlistable
let selected = -1;
let currentIndex = -1;
let loadId = 0;
let seeking = false;
let message = null; // { text, until }

const surfaces = {
  title: new Surface($('title'), 62, 7),
  playlistTitle: new Surface($('playlist-title'), 62, 7),
  icon: new Surface($('status-icon'), 9, 9),
  time: new Surface($('time'), 58, 13),
  marquee: new Surface($('marquee'), 154, 13),
  info: new Surface($('info'), 154, 7),
  summary: new Surface($('summary'), 160, 11),
};
const visualiser = new Visualiser(new Surface($('vis'), 76, 16));

function showMessage(text) {
  message = { text, until: Date.now() + MESSAGE_MS };
}

// Calls the main process; failures are shown in the marquee.
async function call(method, ...args) {
  const { value, error } = await invoke(method, ...args);
  if (error) throw new Error(error);
  return value;
}
const run = (method, ...args) => call(method, ...args).catch((err) => showMessage(err.message));

function save(key, value) {
  settings[key] = value;
  run('saveSetting', key, value);
}

const formatTime = (ms) => {
  const s = Math.floor(ms / 1000);
  const mm = Math.floor(s / 60) % 60;
  const ss = String(s % 60).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
};
const label = (track) => (track.artist ? `${track.artist} - ${track.title}` : track.title);

function position() {
  if (!state.playing) return state.position;
  return Math.min(state.position + Date.now() - state.updatedAt, state.track?.duration ?? 0);
}

// ---- Layout -------------------------------------------------------------

function applyLayout() {
  document.body.classList.toggle('shaded', shaded);
  document.body.classList.toggle('no-playlist', !settings.playlistOpen);
  $('toggle-playlist').classList.toggle('on', settings.playlistOpen);
  const height = shaded ? SHADE_HEIGHT
    : MAIN_HEIGHT + (settings.playlistOpen ? settings.playlistHeight : 0);
  return run('setHeight', height);
}

function setPlaylistOpen(open) {
  if (open === settings.playlistOpen && !shaded) return;
  shaded = false;
  save('playlistOpen', open);
  applyLayout();
}

$('grip').addEventListener('pointerdown', (event) => {
  const grip = event.currentTarget;
  grip.setPointerCapture(event.pointerId);
  const start = { y: event.screenY, height: settings.playlistHeight };
  const perPixel = window.outerHeight / window.innerHeight; // the zoom factor
  const move = (e) => {
    const height = Math.round(start.height + (e.screenY - start.y) / perPixel);
    settings.playlistHeight = Math.min(1200, Math.max(MIN_PLAYLIST_HEIGHT, height));
    applyLayout();
  };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('lostpointercapture', () => {
    grip.removeEventListener('pointermove', move);
    save('playlistHeight', settings.playlistHeight);
  }, { once: true });
});

// ---- Playlist -----------------------------------------------------------

const isTrack = (row, track) => Boolean(track && row?.uri
  && (row.uri === track.uri || row.uri === track.originalUri || row.originalUri === track.uri));

function findCurrent() {
  if (!playlist || state.contextUri !== playlist.uri) return -1;
  // A track can be listed twice, so prefer the entry at or next to the last one.
  for (const i of [currentIndex, currentIndex + 1]) if (isTrack(rows[i], state.track)) return i;
  return rows.findIndex((row) => isTrack(row, state.track));
}

function markCurrent({ scroll = false } = {}) {
  const list = $('tracks').children;
  list[currentIndex]?.classList.remove('current');
  currentIndex = findCurrent();
  list[currentIndex]?.classList.add('current');
  if (scroll) list[currentIndex]?.scrollIntoView({ block: 'nearest' });
}

function select(index, { scroll = true } = {}) {
  if (!rows.length) return;
  const list = $('tracks').children;
  list[selected]?.classList.remove('selected');
  selected = Math.min(rows.length - 1, Math.max(0, index));
  list[selected].classList.add('selected');
  if (scroll) list[selected].scrollIntoView({ block: 'nearest' });
}

function note(text) {
  const li = document.createElement('li');
  li.className = 'note';
  li.textContent = text;
  return li;
}

function renderTracks() {
  selected = -1;
  currentIndex = -1;
  const list = rows.map((track, i) => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    const time = document.createElement('span');
    name.textContent = `${i + 1}. ${label(track)}`;
    time.textContent = track.duration ? formatTime(track.duration) : '';
    li.append(name, time);
    li.classList.toggle('missing', !track.uri);
    li.dataset.index = i;
    return li;
  });
  if (!playlist) list.push(note('Click Open to choose a playlist.'));
  else if (!playlist.readable) {
    list.push(note('Spotify only lets apps list playlists you own or collaborate on. Press Play to hear this one; upcoming tracks appear here.'));
  } else if (!rows.length) list.push(note('This playlist is empty.'));
  $('tracks').replaceChildren(...list);
  markCurrent({ scroll: true });
}

async function openPlaylist(link, name, { autoplay = true } = {}) {
  const id = ++loadId;
  showMessage('Loading playlist...');
  const loaded = await call('loadPlaylist', link, name);
  if (id !== loadId) return; // another playlist was opened meanwhile
  playlist = loaded;
  rows = loaded.tracks;
  save('lastPlaylist', { id: loaded.id, name: loaded.name });
  $('open-dialog').hidden = true;
  renderTracks();
  showMessage(loaded.name);
  if (autoplay && (rows.length || !loaded.readable)) playFromStart();
  else refreshQueue();
}

async function refreshQueue() {
  if (!playlist || playlist.readable || state.contextUri !== playlist.uri) return;
  const shown = playlist;
  const queue = await call('queue').catch(() => null);
  if (!queue || playlist !== shown) return;
  rows = queue;
  renderTracks();
}

const playlistRef = () => ({ uri: playlist.uri, readable: playlist.readable });
const playFromStart = () => run('playPlaylist', playlistRef());
const playSelected = (index) => {
  if (rows[index]?.uri) run('playPlaylist', playlistRef(), rows[index]);
};

function play() {
  if (!playlist) {
    if (state.track) run('play');
    else showOpenDialog();
    return;
  }
  // Resume (or restart) this playlist's track, unless it was stopped and
  // another one picked. Anything else playing gives way to the open playlist.
  const ours = state.track && state.contextUri === playlist.uri;
  const stopped = !state.playing && state.position === 0;
  const picked = rows[selected]?.uri && selected !== currentIndex;
  if (ours && !(stopped && picked)) run('play');
  else if (picked) playSelected(selected);
  else playFromStart();
}

$('tracks').addEventListener('mousedown', (e) => {
  const row = e.target.closest('li[data-index]');
  if (row) select(Number(row.dataset.index), { scroll: false });
});
$('tracks').addEventListener('dblclick', (e) => {
  const row = e.target.closest('li[data-index]');
  if (row) playSelected(Number(row.dataset.index));
});

// ---- Jump to track ------------------------------------------------------

function showFind() {
  if (!rows.length) return;
  setPlaylistOpen(true);
  $('open-dialog').hidden = true;
  $('find').hidden = false;
  $('find-text').value = '';
  $('find-text').focus();
}
function hideFind() {
  $('find').hidden = true;
  $('tracks').focus();
}
// Ignores case and accents, so "modem" finds "Módem".
const simplify = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
function findFrom(start) {
  const words = simplify($('find-text').value).split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  for (let n = 0; n < rows.length; n++) {
    const i = (start + n) % rows.length;
    const text = simplify(label(rows[i]));
    if (words.every((word) => text.includes(word))) {
      select(i);
      return true;
    }
  }
  return false;
}
$('find-text').addEventListener('input', () => findFrom(0));
$('find-text').addEventListener('blur', () => { $('find').hidden = true; });
$('find-text').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); findFrom(selected + 1); }
});
$('find').addEventListener('submit', (e) => {
  e.preventDefault();
  // Starting at the selection keeps a match chosen with the arrow keys.
  if (!findFrom(Math.max(0, selected))) return;
  hideFind();
  playSelected(selected);
});

// ---- Dialogs ------------------------------------------------------------

async function showOpenDialog() {
  if (!loggedIn) return;
  setPlaylistOpen(true);
  $('open-dialog').hidden = false;
  $('open-link').value = '';
  $('open-link').focus();
  $('playlists').replaceChildren(note('Loading your playlists...'));
  try {
    const playlists = await call('listPlaylists');
    $('playlists').replaceChildren(...playlists.map((p) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      const name = document.createElement('span');
      const total = document.createElement('span');
      name.textContent = p.name;
      total.textContent = p.total ?? '';
      button.title = p.owner ? `by ${p.owner}` : '';
      button.append(name, total);
      button.addEventListener('click', () => openPlaylist(p.id, p.name).catch((err) => showMessage(err.message)));
      li.append(button);
      return li;
    }));
    if (!playlists.length) $('playlists').replaceChildren(note('You have no playlists yet.'));
  } catch (err) {
    $('playlists').replaceChildren(note(err.message));
  }
}
$('open-form').addEventListener('submit', (e) => {
  e.preventDefault();
  openPlaylist($('open-link').value).catch((err) => showMessage(err.message));
});

function showSetup() {
  loggedIn = false;
  playlist = null;
  rows = [];
  renderTracks();
  $('open-dialog').hidden = true;
  $('setup').hidden = false;
  setPlaylistOpen(true);
}
$('setup').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('setup-message').textContent = 'Finish signing in in your browser...';
  try {
    await call('login', $('client-id').value);
    loggedIn = true;
    $('setup').hidden = true;
    $('setup-message').textContent = '';
    showOpenDialog();
  } catch (err) {
    $('setup-message').textContent = err.message;
  }
});
$('dashboard').addEventListener('click', () => run('openDashboard'));
$('copy-uri').addEventListener('click', async () => {
  await run('copyRedirectUri');
  $('setup-message').textContent = 'Redirect URI copied';
});

// ---- Controls -----------------------------------------------------------

const REPEAT_ORDER = ['off', 'context', 'track'];
const actions = {
  previous: () => run('previous'),
  play,
  pause: () => run('pause'),
  stop: () => run('stop'),
  next: () => run('next'),
  eject: showOpenDialog,
  open: showOpenDialog,
  jump: showFind,
  shuffle: () => run('setShuffle', !state.shuffle),
  repeat: () => run('setRepeat', REPEAT_ORDER[(REPEAT_ORDER.indexOf(state.repeat) + 1) % 3]),
  devices: () => loggedIn && run('showDevices'),
  menu: () => run('showMenu'),
  minimise: () => run('minimise'),
  close: () => run('close'),
  shade: () => { shaded = !shaded; applyLayout(); },
  'toggle-playlist': () => setPlaylistOpen(!settings.playlistOpen),
  'close-playlist': () => setPlaylistOpen(false),
  time: () => save('showRemaining', !settings.showRemaining),
  vis: () => save('visualiser', nextMode(settings.visualiser)),
};
for (const [id, action] of Object.entries(actions)) $(id).addEventListener('click', action);

let volumeTimer;
function changeVolume(value) {
  $('volume').value = value;
  paintVolume();
  showMessage(`Volume: ${$('volume').value}%`);
  clearTimeout(volumeTimer);
  // One request per pause in the drag, not one per pixel.
  volumeTimer = setTimeout(() => {
    volumeTimer = null;
    run('setVolume', Number($('volume').value));
  }, 200);
}
const paintVolume = () => $('volume').style.setProperty('--hue', 120 - $('volume').value * 1.2);
$('volume').addEventListener('input', (e) => changeVolume(e.target.value));

const seekTarget = () => ($('position').value / 1000) * (state.track?.duration ?? 0);
$('position').addEventListener('input', () => {
  seeking = true;
  showMessage(`Seek to: ${formatTime(seekTarget())}/${formatTime(state.track.duration)}`);
});
$('position').addEventListener('change', () => {
  seeking = false;
  run('seek', seekTarget());
});

const KEYS = {
  z: actions.previous, x: play, c: actions.pause, v: actions.stop, b: actions.next,
  l: showOpenDialog, j: showFind, s: actions.shuffle, r: actions.repeat,
  ArrowLeft: () => state.track && run('seek', position() - 5000),
  ArrowRight: () => state.track && run('seek', Math.min(position() + 5000, state.track.duration)),
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('find').hidden) hideFind();
    else $('open-dialog').hidden = true;
    return;
  }
  if (e.target.matches('input:not([type=range])')) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (e.ctrlKey || e.metaKey || e.altKey) {
    if (e.ctrlKey && key === 'd') run('toggleScale');
    return;
  }
  if (!loggedIn) return;
  const inList = document.activeElement === $('tracks');
  if (inList && key === 'Enter') playSelected(selected);
  else if (key === 'ArrowUp' || key === 'ArrowDown') {
    const up = key === 'ArrowUp';
    if (inList) select(selected + (up ? -1 : 1));
    else if (!$('volume').disabled) changeVolume(Number($('volume').value) + (up ? 5 : -5));
  } else if (KEYS[key]) KEYS[key]();
  else return;
  e.preventDefault();
});

// ---- Display ------------------------------------------------------------

function applyState(next) {
  const trackChanged = next.track?.uri !== state.track?.uri || next.contextUri !== state.contextUri;
  state = next;
  $('shuffle').classList.toggle('on', state.shuffle);
  $('repeat').classList.toggle('on', state.repeat !== 'off');
  $('repeat').querySelector('canvas').dataset.text = state.repeat === 'track' ? 'ONE' : 'REP';
  $('devices').classList.toggle('on', Boolean(state.device));
  $('volume').disabled = state.volume === null || !state.device?.supportsVolume;
  if (state.volume !== null && !volumeTimer) $('volume').value = state.volume;
  paintVolume();
  $('position').disabled = !state.track;
  paintLabels();
  if (trackChanged) {
    markCurrent({ scroll: true });
    refreshQueue();
  }
}

const labels = [...document.querySelectorAll('canvas[data-text]')].map((canvas) => ({
  canvas, surface: new Surface(canvas, 5, 5),
}));
function paintLabels() {
  for (const { canvas, surface } of labels) {
    surface.width = textWidth(canvas.dataset.text);
    canvas.style.width = `${surface.width}px`;
    surface.clear();
    surface.text(canvas.dataset.text, 0, 0, '#20202e');
  }
}

function centred(surface, text, colour) {
  surface.clear();
  surface.text(text, Math.max(0, Math.round((surface.width - textWidth(text)) / 2)), 1, colour);
}

function paintSlow() {
  const text = shaded && state.track ? `${formatTime(position())} ${state.track.title}` : 'SPOTYAMP';
  centred(surfaces.title, text, '#fff');
  centred(surfaces.playlistTitle, 'PLAYLIST', '#fff');
  paintLabels();

  const total = playlist?.readable ? rows.length : null;
  const { info, summary } = surfaces;
  info.clear();
  const number = currentIndex >= 0 && total ? `${currentIndex + 1}/${total}` : '--/--';
  info.text(number, 0, 1, LCD_GREEN);
  info.text(state.device ? `ON ${state.device.name}` : 'NO DEVICE', 46, 1, '#a9a9c4');
  summary.clear();
  if (playlist) {
    const length = total ? `${formatTime(rows.reduce((sum, t) => sum + t.duration, 0))}  ` : '';
    summary.text(`${length}${playlist.name}`, 3, 3, LCD_GREEN);
  }
}

let scroll = 0;
let lastText = '';
function paintMarquee() {
  const surface = surfaces.marquee;
  if (message && Date.now() > message.until) message = null;
  let text = message?.text;
  if (!text) {
    text = state.track ? `${label(state.track)} (${formatTime(state.track.duration)})` 
      : loggedIn ? 'Press L to open a playlist' : 'Welcome to Spotyamp';
  }
  if (text !== lastText) {
    lastText = text;
    scroll = -30; // hold still for a moment before scrolling
  }
  surface.clear();
  const width = textWidth(text);
  if (width <= surface.width - 6) {
    surface.text(text, 3, 4, LCD_GREEN);
    return;
  }
  const loop = `${text}  ***  `;
  const period = textWidth(`${loop}|`) - 1;
  scroll = scroll + 1 >= period ? 0 : scroll + 1;
  surface.text(loop + text, 3 - Math.max(0, scroll), 4, LCD_GREEN);
}

function paintFast() {
  const status = state.playing ? 'playing' : state.track && state.position > 0 ? 'paused' : 'stopped';
  drawStatusIcon(surfaces.icon, status);
  const now = position();
  const duration = state.track?.duration ?? 0;
  if (!seeking) $('position').value = duration ? (now / duration) * 1000 : 0;
  // A paused clock blinks, like the original.
  const visible = status === 'playing' || (status === 'paused' && Date.now() % 2000 < 1000);
  if (visible) {
    const remaining = settings.showRemaining;
    drawTime(surfaces.time, remaining ? duration - now : now, remaining, LCD_GREEN);
  } else surfaces.time.clear();
  visualiser.draw(settings.visualiser, state.playing, performance.now());
  paintMarquee();
}

// ---- Start --------------------------------------------------------------

on('state', applyState);
on('status', showMessage);
on('signed-out', () => { if (loggedIn) showSetup(); });
on('open-dialog', showOpenDialog);

const init = await call('init');
({ settings, loggedIn } = init);
$('copy-uri').textContent = init.redirectUri;
$('client-id').value = init.clientId;
applyState(init.state);
renderTracks();
await applyLayout();
paintSlow();
setInterval(paintSlow, 500);
setInterval(paintFast, 50);
if (!loggedIn) showSetup();
else if (settings.lastPlaylist) {
  openPlaylist(settings.lastPlaylist.id, settings.lastPlaylist.name, { autoplay: false }).catch((err) => showMessage(err.message));
} else showOpenDialog();
