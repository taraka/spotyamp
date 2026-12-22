import assert from 'node:assert/strict';
import test from 'node:test';
import { Deck } from '../src/main/deck.js';
import { createDemoFetch, demoAuth } from '../src/main/demo.js';
import { Player } from '../src/main/player.js';
import { SpotifyClient } from '../src/main/spotify.js';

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

test('search copes with nulls and labels each kind of result', async () => {
  const { client } = setup();
  const types = new Set((await client.search('a')).map((r) => r.type));
  assert.deepEqual([...types], ['track', 'album', 'playlist']);
});
