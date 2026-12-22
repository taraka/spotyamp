// The media library window: your playlists, albums and liked songs, and search.
import { $, call, formatTime, handleKeys, label, LCD_GREEN, on, paintLettering, run } from './common.js';
import { List } from './list.js';
import { Surface } from './pixels.js';
import { skin } from './skin.js';

const HEADINGS = { track: 'Songs', album: 'Albums', playlist: 'Playlists' };
const NAMES = { liked: 'Liked songs' };

let { loggedIn } = await call('init');
let section = 'playlists';
let query = '';
let next = null; // offset of the next page, or null at the end
let total = 0;
let requestId = 0;
let loading = false;
const summary = new Surface($('summary'), 100, 11);

const items = new List($('items'), {
  describe: (item) => {
    if (item.heading) return { name: item.heading };
    if (item.type === 'track') return { name: label(item), detail: item.duration ? formatTime(item.duration) : '' };
    return { name: item.by ? `${item.name} - ${item.by}` : item.name, detail: item.total ?? '' };
  },
  onOpen: (item) => {
    if (item.type === 'playlist') run('openPlaylist', item.id, item.name);
    else if (item.type === 'album') run('openAlbum', item.id, item.name);
    else {
      // Playing a song opens the songs around it, so that playback carries on.
      const songs = items.rows.filter((row) => row.type === 'track');
      run('openTracks', NAMES[section] ?? `Search: ${query}`, songs, songs.indexOf(item));
    }
  },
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
    const page = await call('library', section, offset, query);
    if (id !== requestId) return; // another section was chosen meanwhile
    items.setNote(null);
    items.append(section === 'search' ? withHeadings(page.items) : page.items);
    ({ next, total } = page);
    if (!items.rows.length) items.setNote(section === 'search' ? 'Nothing found.' : 'Nothing here yet.');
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
  items.set([]);
  if (loggedIn) load(0);
  else {
    requestId++;
    items.setNote('Sign in to see your library.');
  }
}
for (const tab of tabs) tab.addEventListener('click', () => show(tab.dataset.section));

$('search').addEventListener('submit', (e) => {
  e.preventDefault();
  query = $('query').value.trim();
  if (!query) return;
  tabs.find((tab) => tab.dataset.section === 'search').hidden = false;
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
$('play').addEventListener('click', () => items.open());
$('queue').addEventListener('click', enqueue);
handleKeys({ ...items.keys, q: enqueue, Escape: () => $('items').focus() });

on('signed-in', (signedIn) => {
  loggedIn = signedIn;
  show('playlists');
});
window.addEventListener('resize', () => { paint(); loadMore(); });

paint();
show(section);
run('ready');
