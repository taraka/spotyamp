// The playlist window: the open track list, plus the open and sign-in forms.
import { $, call, drawText, formatTime, handleKeys, label, on, paintLettering, positionOf, run, setUpNewPlaylist } from './common.js';
import { List } from './list.js';
import { Surface } from './pixels.js';
import { drawSmallTime, skin } from './skin.js';

let { list, cursor, upcoming, settings, state, loggedIn, clientId, redirectUri } = await call('init');
const summary = new Surface($('summary'), 100, 11);

const tracks = new List($('tracks'), {
  describe: (track, i) => ({
    name: `${i + 1}. ${label(track)}`,
    detail: track.duration ? formatTime(track.duration) : '',
    className: track.uri ? '' : 'missing',
  }),
  onOpen: (_track, index) => run('playAt', index),
  onSelect: (index) => run('select', index),
  onMenu: (track) => { if (track.uri) run('showItemMenu', { type: 'track', ...track }); },
});

function noteFor() {
  if (!list) return 'Click Open to choose a playlist.';
  if (list.queue) return list.tracks.length ? null : 'Nothing is coming up.';
  if (!list.readable) {
    return list.tracks.length ? 'Showing what is coming up: Spotify only lets apps list playlists you own or collaborate on.'
      : 'Spotify only lets apps list playlists you own or collaborate on. Press Play to hear this one; upcoming tracks appear here.';
  }
  return list.tracks.length ? null : 'There is nothing in this list.';
}

function showList(next) {
  // Don't close the dialog on someone just because the music moved on.
  if (next && !(next.followed && list)) $('open-dialog').hidden = true;
  list = next;
  tracks.set(list?.tracks ?? [], noteFor());
  showUpcoming();
  showCursor(cursor);
}

// What Spotify plays next, which isn't always the next in the list: there may be
// queued songs, or shuffle may be on. Lists we can't read show this already.
function showUpcoming() {
  $('next').classList.toggle('on', settings.showUpcoming);
  $('upcoming').hidden = !settings.showUpcoming || !upcoming.length || !list?.readable;
  $('upcoming').querySelector('ol').replaceChildren(...upcoming.map((track) => {
    const li = document.createElement('li');
    for (const text of [label(track), track.queued ? 'queued' : '', formatTime(track.duration)]) {
      const span = document.createElement('span');
      span.textContent = text;
      li.append(span);
    }
    return li;
  }));
  placeHandle();
}
function toggleUpcoming() {
  settings.showUpcoming = !settings.showUpcoming;
  run('saveSetting', 'showUpcoming', settings.showUpcoming);
  showUpcoming();
}

let marked = [];
function showCursor(next) {
  cursor = next;
  for (const li of marked) li.classList.remove('current', 'queued');
  marked = [];
  const current = tracks.item(cursor.current);
  if (current) {
    current.classList.add('current');
    current.scrollIntoView({ block: 'nearest' });
    marked.push(current);
  }
  // Number queued tracks in the order they will play.
  cursor.queued.forEach((uri, n) => {
    const li = tracks.item(tracks.rows.findIndex((track) => track.uri === uri));
    if (!li || li.classList.contains('queued')) return;
    li.classList.add('queued');
    li.lastElementChild.dataset.queue = n + 1;
    marked.push(li);
  });
  paint();
}

function paint() {
  paintLettering();
  placeHandle();
  summary.resize(summary.canvas.parentElement.clientWidth);
  summary.clear();
  if (!list) return;
  const length = list.readable && list.tracks.length
    ? `${formatTime(list.tracks.reduce((sum, t) => sum + t.duration, 0))}  ` : '';
  drawText(summary, `${length}${list.name}`, skin ? 0 : 3, 3);
}

// ---- Parts that only skins have -----------------------------------------

const smallTime = new Surface($('small-time'), 26, 6);
function paintSmallTime() {
  if (skin) drawSmallTime(smallTime, state.track ? positionOf(state) : null);
}
setInterval(paintSmallTime, 500);
for (const button of document.querySelectorAll('[data-run]')) button.addEventListener('click', () => run(button.dataset.run));
$('library').addEventListener('click', () => run('toggleWindow', 'library'));

// Skins have a scroll handle of a fixed size, which scrollbars can't have.
const handle = $('scroll').firstElementChild;
const scrollRoom = () => $('scroll').clientHeight - handle.clientHeight;
function placeHandle() {
  const { scrollTop, scrollHeight, clientHeight } = $('tracks');
  const hidden = scrollHeight - clientHeight;
  handle.style.top = `${hidden > 0 ? Math.round((scrollTop / hidden) * scrollRoom()) : 0}px`;
}
function scrollTo(event) {
  const y = event.clientY - $('scroll').getBoundingClientRect().top - handle.clientHeight / 2;
  $('tracks').scrollTop = (y / scrollRoom()) * ($('tracks').scrollHeight - $('tracks').clientHeight);
}
$('scroll').addEventListener('pointerdown', (e) => { $('scroll').setPointerCapture(e.pointerId); scrollTo(e); });
$('scroll').addEventListener('pointermove', (e) => { if ($('scroll').hasPointerCapture(e.pointerId)) scrollTo(e); });
$('tracks').addEventListener('scroll', placeHandle);

// ---- Jump to track ------------------------------------------------------

function showFind() {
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
  const { rows } = tracks;
  const words = simplify($('find-text').value).split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  for (let n = 0; n < rows.length; n++) {
    const i = (start + n) % rows.length;
    const text = simplify(label(rows[i]));
    if (words.every((word) => text.includes(word))) {
      tracks.select(i);
      return true;
    }
  }
  return false;
}
$('find-text').addEventListener('input', () => findFrom(0));
$('find-text').addEventListener('blur', () => { $('find').hidden = true; });
$('find-text').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); findFrom(tracks.selected + 1); }
});
$('find').addEventListener('submit', (e) => {
  e.preventDefault();
  // Starting at the selection keeps a match chosen with the arrow keys.
  if (!findFrom(Math.max(0, tracks.selected))) return;
  hideFind();
  tracks.open();
});

// ---- Open dialog --------------------------------------------------------

const playlists = new List($('playlists'), {
  describe: (p) => ({ name: p.name, detail: p.total ?? '' }),
  onOpen: (p) => run('openPlaylist', p.id, p.name),
});

async function showOpenDialog() {
  $('open-dialog').hidden = false;
  $('open-link').value = '';
  $('open-link').focus();
  playlists.set([], 'Loading your playlists...');
  try {
    const found = await call('listPlaylists');
    playlists.set(found, found.length ? null : 'You have no playlists yet.');
  } catch (err) {
    playlists.set([], err.message);
  }
}
// One click is enough here, unlike in the other lists.
$('playlists').addEventListener('click', () => playlists.open());
$('open-form').addEventListener('submit', (e) => {
  e.preventDefault();
  run('openPlaylist', $('open-link').value);
});

// ---- Sign in ------------------------------------------------------------

function applySignedIn(signedIn) {
  loggedIn = signedIn;
  $('setup').hidden = loggedIn;
  $('setup-message').textContent = '';
}
$('setup').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('setup-message').textContent = 'Finish signing in in your browser...';
  try {
    await call('login', $('client-id').value);
  } catch (err) {
    $('setup-message').textContent = err.message;
  }
});
$('dashboard').addEventListener('click', () => run('openDashboard'));
$('copy-uri').addEventListener('click', async () => {
  await run('copyRedirectUri');
  $('setup-message').textContent = 'Redirect URI copied';
});

// ---- Start --------------------------------------------------------------

const enqueue = () => run('enqueue', tracks.selectedRow);
$('open').addEventListener('click', () => run('showOpenDialog'));
$('jump').addEventListener('click', () => run('showFind'));
$('queue').addEventListener('click', enqueue);
$('next').addEventListener('click', toggleUpcoming);
setUpNewPlaylist(() => $('tracks').focus());
handleKeys({
  ...tracks.keys,
  q: enqueue,
  n: toggleUpcoming,
  Escape: () => {
    if (!$('find').hidden) hideFind();
    else $('open-dialog').hidden = true;
  },
});

on('state', (next) => { state = next; paintSmallTime(); });
on('list', showList);
on('cursor', showCursor);
on('upcoming', (next) => { upcoming = next; showUpcoming(); });
on('signed-in', applySignedIn);
on('open-dialog', showOpenDialog);
on('find', showFind);
on('open-selected', () => tracks.open());
window.addEventListener('resize', paint);

$('copy-uri').textContent = redirectUri;
$('client-id').value = clientId;
applySignedIn(loggedIn);
showList(list);
run('ready');
