import assert from 'node:assert/strict';
import test from 'node:test';
import { Deck } from '../src/main/deck.js';
import { createDemoFetch, demoAuth } from '../src/main/demo.js';
import { Player } from '../src/main/player.js';
import { SpotifyClient } from '../src/main/spotify.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setup() {
  const api = createDemoFetch();
  const client = new SpotifyClient({ auth: demoAuth, fetch: api.fetch });
  const player = new Player({ client, hostname: 'x', launchSpotify: async () => {} });
  const lastPlay = () => api.calls.findLast((c) => c.route === 'PUT /me/player/play')?.body;
  return { api, client, player, deck: new Deck({ client, player }), lastPlay };
}

test('opening a playlist plays it and follows the current track', async () => {
  const { api, player, deck } = setup();
  assert.equal(await deck.play(), false, 'nothing to play yet');
  await deck.openPlaylist(api.playlistIds[0]);
  await player.poll();
  assert.equal(deck.current, 0);
  await player.next();
  await player.poll();
  assert.deepEqual(deck.cursor, { current: 1, total: 12, queued: [] });
});

test('restoring a playlist does not start it, and Play then does', async () => {
  const { api, deck, lastPlay } = setup();
  await deck.openPlaylist(api.playlistIds[1], 'LAN Party', { autoplay: false });
  assert.equal(lastPlay(), undefined);
  await deck.play();
  assert.equal(lastPlay().context_uri, `spotify:playlist:${api.playlistIds[1]}`);
});

test('Play resumes a paused track, but plays the selection after Stop', async () => {
  const { api, player, deck, lastPlay } = setup();
  await deck.openPlaylist(api.playlistIds[0]);
  await player.poll();
  await player.seek(5000);
  await player.pause();
  deck.selected = 4;
  await deck.play();
  assert.equal(lastPlay(), null, 'resumed without choosing a track');
  await player.stop();
  await deck.play();
  assert.equal(lastPlay().offset.position, 4);
});

test('albums and loose tracks', async () => {
  const { client, player, deck, lastPlay } = setup();
  const [album] = (await client.savedAlbums()).items;
  await deck.openAlbum(album.id, album.name);
  await player.poll();
  assert.equal(lastPlay().context_uri, `spotify:album:${album.id}`);
  assert.equal(deck.current, 0);

  const { items } = await client.likedTracks();
  await deck.openTracks('Liked', items, 2);
  await player.poll();
  assert.equal(lastPlay().uris.length, items.length - 2);
  assert.equal(deck.current, 2);
});

test('queued tracks interrupt the list, then playback returns to it', async () => {
  const { api, client, player, deck } = setup();
  const { items } = await client.likedTracks();
  await assert.rejects(deck.enqueue(items[0]), /Play something first/);
  await deck.openPlaylist(api.playlistIds[0]);
  await player.poll();
  await deck.enqueue(items[0]);
  assert.deepEqual(deck.cursor.queued, [items[0].uri]);
  await player.next();
  await player.poll();
  assert.equal(player.state.track.uri, items[0].uri);
  assert.deepEqual(deck.cursor.queued, []);
  await player.next();
  await player.poll();
  assert.equal(player.state.track.title, 'Dial-Up Heart');
});

test('an unlistable playlist shows what is coming up', async () => {
  const { api, player, deck } = setup();
  await deck.openPlaylist(api.playlistIds[2]);
  assert.equal(deck.list.tracks.length, 0);
  const shown = new Promise((resolve) => { deck.once('list', resolve); });
  await player.poll();
  assert.equal((await shown).tracks.length, 6);
  assert.equal(deck.cursor.total, null);
});

// Plays something as the Spotify app would, then lets the deck notice.
const elsewhere = async ({ api, player }, body) => {
  await api.fetch('https://api.spotify.com/v1/me/player/play', { method: 'PUT', body: JSON.stringify(body) });
  await player.poll();
  await new Promise((resolve) => { setTimeout(resolve, 20); });
};

test('music started in the Spotify app shows up in the list', async () => {
  const setUp = setup();
  const { api, client, deck, player, lastPlay } = setUp;
  await elsewhere(setUp, { context_uri: `spotify:playlist:${api.playlistIds[0]}`, offset: { position: 3 } });
  assert.deepEqual([deck.list.name, deck.current, deck.cursor.total], ['Late Night 1999', 3, 12]);

  const [album] = (await client.savedAlbums()).items;
  await elsewhere(setUp, { context_uri: `spotify:album:${album.id}` });
  assert.deepEqual([deck.list.name, deck.current], [album.name, 0]);

  await elsewhere(setUp, { context_uri: `spotify:playlist:${api.playlistIds[2]}` });
  assert.deepEqual([deck.list.readable, deck.list.tracks.length], [false, 6]);

  const uris = (await client.likedTracks()).items.map((t) => t.uri);
  await elsewhere(setUp, { uris });
  assert.deepEqual([deck.list.name, deck.list.tracks.length, deck.current], ['Play queue', 12, 0]);
  await player.next();
  await elsewhere(setUp, undefined);
  assert.deepEqual([deck.list.tracks.length, deck.list.tracks[0].uri], [11, uris[1]]);
  await deck.playAt(2);
  assert.deepEqual(lastPlay().uris, uris.slice(3));
});

test('a list opened here is not replaced by what was playing before', async (t) => {
  const setUp = setup();
  const { api, client, deck, player } = setUp;
  const old = { context_uri: `spotify:playlist:${api.playlistIds[0]}` };
  await elsewhere(setUp, old);
  const { items } = await client.likedTracks();
  await deck.openTracks('Liked', items, 0);
  await elsewhere(setUp, old); // Spotify hasn't caught up yet
  assert.equal(deck.list.name, 'Liked');
  t.mock.method(Date, 'now', ((now) => () => now() + 10_000)(Date.now));
  await elsewhere(setUp, undefined);
  assert.equal(deck.list.name, 'Late Night 1999', 'it really is what is playing');

  await deck.openPlaylist(api.playlistIds[1], 'LAN Party', { autoplay: false });
  await player.next();
  await elsewhere(setUp, undefined);
  assert.equal(deck.list.name, 'LAN Party', 'only a change of music takes over');
});

test('search copes with nulls and labels each kind of result', async () => {
  const { client } = setup();
  const types = new Set((await client.search('a')).map((r) => r.type));
  assert.deepEqual([...types], ['artist', 'track', 'album', 'playlist']);
});

test('shows what plays next: queued tracks first, then back to the list', async () => {
  const { player, deck, api } = setup();
  await deck.openPlaylist(api.playlistIds[0]);
  await player.poll();
  await wait(0);
  const { tracks } = deck.list;
  const next = () => deck.upcoming.slice(0, 3).map((t) => [t.title, t.queued]);
  assert.deepEqual(next()[0], [tracks[1].title, false]);

  await deck.enqueue(tracks[7]);
  await deck.enqueue(tracks[9]);
  const expected = [[tracks[7].title, true], [tracks[9].title, true], [tracks[1].title, false]];
  assert.deepEqual(next(), expected, 'at once');
  await wait(1100);
  assert.deepEqual(next(), expected, 'and once Spotify confirms it');

  await player.next();
  await player.poll();
  await wait(0);
  assert.equal(deck.current, 7);
  assert.deepEqual(next().slice(0, 2), expected.slice(1));
});

test('asks again when Spotify still reports the queue of what played before', async () => {
  const { player, deck, api } = setup();
  await deck.openPlaylist(api.playlistIds[0]);
  await player.poll();
  const { queue } = player;
  let stale = true;
  player.queue = async () => (stale ? [{ uri: 'old' }, { uri: 'older' }] : queue.call(player));
  await deck.playAt(3);
  await wait(0);
  assert.ok(!deck.upcoming.some((t) => t.uri === 'older'));
  stale = false;
  await wait(1100);
  assert.equal(deck.upcoming[0].title, deck.list.tracks[4].title);
});

test('opening an unlisted playlist after a queued track keeps the new playlist', async () => {
  const { player, deck, api } = setup();
  await deck.openPlaylist(api.playlistIds[0]);
  await player.poll();
  await deck.enqueue(deck.list.tracks[7]);
  await player.next();
  await player.poll(); // still settling, so nothing is followed yet
  const { now } = Date;
  Date.now = () => now() + 60_000;
  try {
    await deck.openPlaylist(api.playlistIds[2]);
    await wait(20);
    assert.equal(deck.list.name, "Someone Else's Mix");
  } finally {
    Date.now = now;
  }
});
