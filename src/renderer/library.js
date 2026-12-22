// The media library window: your playlists, albums and liked songs, search, and
// what there is by an artist.
import { $, call, formatTime, handleKeys, LCD_GREEN, on, paintLettering, run, setUpNewPlaylist } from './common.js';
import { List } from './list.js';
import { Surface } from './pixels.js';
import { skin } from './skin.js';

const HEADINGS = { artist: 'Artists', track: 'Songs', album: 'Albums', playlist: 'Playlists' };
const COLUMNS = {
  liked: ['Artist', 'Title', 'Length'], albums: ['Artist', 'Album', 'Songs'], playlists: ['By', 'Playlist', 'Songs'],
  search: ['Artist', 'Title', ''], artist: ['Artist', 'Title', ''],
};

let { loggedIn } = await call('init');
let section = 'playlists';
let query = '';
let artist = null; // whose songs and albums are shown
let searched = false;
let next = null; // offset of the next page, or null at the end
let total = 0;
let requestId = 0;
let loading = false;
const summary = new Surface($('summary'), 100, 11);

const items = new List($('items'), {
  describe: (item) => {
    if (item.heading) return { name: item.heading };
    if (item.type === 'artist') return { cells: [item.name, '', ''] };
    if (item.type === 'track') return { cells: [item.artist, item.title, item.duration ? formatTime(item.duration) : ''] };
    return { cells: [item.by, item.name, item.total ?? ''] };
  },
  onOpen: (item) => {
    if (item.type === 'playlist') run('openPlaylist', item.id, item.name);
    else if (item.type === 'album') run('openAlbum', item.id, item.name);
    else if (item.type === 'artist') showArtist(item);
    else {
      // Playing a song opens the songs around it, so that playback carries on.
      const songs = items.rows.filter((row) => row.type === 'track');
      run('openTracks', { liked: 'Liked songs', artist: artist?.name }[section] ?? `Search: ${query}`, songs, songs.indexOf(item));
    }
  },
  onMenu: (item) => run('showItemMenu', item),
});

// Search results arrive grouped by kind; give each group a heading.
function withHeadings(results) {
  return results.flatMap((item, i) => (item.type === results[i - 1]?.type
    ? [item] : [{ heading: HEADINGS[item.type] }, item]));
}

async function load(offset) {
  const id = ++requestId;
  loading = true;
  items.setNote('Loading...');
  try {
    const page = await call('library', section, offset, section === 'artist' ? artist : query);
    if (id !== requestId) return; // another section was chosen meanwhile
    items.setNote(null);
    items.append(['search', 'artist'].includes(section) ? withHeadings(page.items) : page.items);
    ({ next, total } = page);
    if (!items.rows.length) items.setNote(['search', 'artist'].includes(section) ? 'Nothing found.' : 'Nothing here yet.');
  } catch (err) {
    if (id !== requestId) return;
    next = null;
    items.setNote(err.message);
  } finally {
    if (id === requestId) loading = false;
  }
  paint();
  loadMore();
}

function loadMore() {
  const { scrollTop, clientHeight, scrollHeight } = $('items');
  if (next !== null && !loading && scrollTop + clientHeight > scrollHeight - 100) load(next);
}
$('items').addEventListener('scroll', loadMore);

const tabs = [...document.querySelectorAll('[data-section]')];
function show(name) {
  section = name;
  next = null;
  total = 0;
  for (const tab of tabs) tab.classList.toggle('on', tab.dataset.section === section);
  [...$('columns').children].forEach((cell, i) => { cell.textContent = COLUMNS[section][i]; });
  items.set([]);
  if (section === 'search' && !searched) {
    requestId++;
    items.setNote('Type a song or an artist above. Right-click a result for more.');
    $('query').focus();
    paint();
  } else if (loggedIn) load(0);
  else {
    requestId++;
    items.setNote('Sign in to see your library.');
  }
}
for (const tab of tabs) tab.addEventListener('click', () => show(tab.dataset.section));

function showArtist(next) {
  artist = { id: next.id, name: next.name };
  const tab = tabs.find((t) => t.dataset.section === 'artist');
  tab.textContent = artist.name;
  tab.hidden = false;
  show('artist');
  $('items').focus();
}

$('search').addEventListener('submit', (e) => {
  e.preventDefault();
  query = $('query').value.trim();
  if (!query) return;
  searched = true;
  show('search');
  $('items').focus();
});

function paint() {
  paintLettering();
  summary.resize(summary.canvas.parentElement.clientWidth);
  summary.clear();
  if (total) summary.text(`${total} ${total === 1 ? 'ITEM' : 'ITEMS'}`, 3, 3, skin?.playlist.normal ?? LCD_GREEN);
}

function enqueue() {
  const item = items.selectedRow;
  if (item?.type === 'track') run('enqueue', item);
}
function startRadio() {
  const item = items.selectedRow;
  if (item?.type === 'artist' || item?.type === 'track') run('startRadio', item);
}
function addToPlaylist() {
  const item = items.selectedRow;
  if (item && item.type !== 'playlist') run('showPlaylistMenu', item);
}
$('play').addEventListener('click', () => items.open());
$('queue').addEventListener('click', enqueue);
$('radio').addEventListener('click', startRadio);
$('add').addEventListener('click', addToPlaylist);
setUpNewPlaylist(() => $('items').focus());
handleKeys({ ...items.keys, q: enqueue, r: startRadio, a: addToPlaylist, Escape: () => $('items').focus() });

on('open-selected', () => items.open());
on('show-artist', showArtist);
on('signed-in', (signedIn) => {
  loggedIn = signedIn;
  show('playlists');
});
window.addEventListener('resize', () => { paint(); loadMore(); });

paint();
show(section);
run('ready');
