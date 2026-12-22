import assert from 'node:assert/strict';
import test from 'node:test';
import { Deck } from '../src/main/deck.js';
import { createDemoFetch, demoAuth } from '../src/main/demo.js';
import { Player } from '../src/main/player.js';
import { buildRadio } from '../src/main/radio.js';
import { SpotifyClient } from '../src/main/spotify.js';

function setup() {
  const api = createDemoFetch();
  return { api, client: new SpotifyClient({ auth: demoAuth, fetch: api.fetch }) };
}

test('search finds artists, and an artist page has their songs and albums only', async () => {
  const { client } = setup();
  const [artist] = await client.search('skinnables');
  assert.deepEqual([artist.type, artist.name], ['artist', 'The Skinnables']);
  assert.deepEqual((await client.artistPage(artist)).map((i) => i.type), ['track', 'album']);
  assert.deepEqual(await client.artistTracks({ ...artist, id: 'namesake' }), []);
});

test('radio starts with the song and mixes in other artists, without repeats', async () => {
  const { client } = setup();
  const song = (await client.search('llama'))[0];
  const { name, tracks, varied } = await buildRadio(client, song);
  assert.equal(name, 'The Skinnables Radio');
  assert.equal(tracks[0].uri, song.uri);
  assert.ok(varied && tracks.length > 5);
  assert.equal(new Set(tracks.map((t) => t.uri)).size, tracks.length);
});

const track = (n, artist, extra = {}) => ({
  type: 'track', uri: `spotify:track:${n}`, title: `Song ${n}`, artist, artists: [{ id: artist, name: artist }], ...extra,
});
const refuse = async () => { throw new Error('Forbidden'); };

test('radio copes when Spotify refuses everything but search', async () => {
  const client = {
    artistTracks: async () => [track(1, 'X'), track(2, 'X')], find: refuse, artistGenres: refuse, loadAlbum: refuse,
  };
  const { tracks, varied } = await buildRadio(client, { type: 'artist', id: 'X', name: 'X' });
  assert.equal(tracks.length, 2);
  assert.equal(varied, false);
  await assert.rejects(buildRadio({ ...client, artistTracks: async () => [] }, { type: 'artist', id: 'X', name: 'X' }), /Found nothing/);
  await assert.rejects(buildRadio(client, { type: 'track', uri: 'spotify:episode:1', artists: [] }), /needs a song/);
});

test('radio stops asking for playlists it may not read, and uses compilations instead', async () => {
  let asked = 0;
  const client = {
    artistTracks: async () => [track(1, 'X', { compilation: 'hits' })],
    find: async (_q, type) => (type === 'playlist' ? [1, 2, 3, 4, 5].map((id) => ({ id })) : []),
    loadPlaylist: async () => { asked++; return { readable: false, tracks: [] }; },
    artistGenres: async () => [],
    loadAlbum: async () => ({ tracks: Array.from({ length: 9 }, (_, n) => track(n, n < 5 ? 'Y' : 'Z')) }),
  };
  const { tracks } = await buildRadio(client, { type: 'artist', id: 'X', name: 'X' });
  assert.equal(asked, 2);
  assert.equal(tracks.filter((t) => t.artist === 'Y').length, 3, 'no more than three by anyone else');
});

test('adds to the playlists the user may change, and shows it if one is open', async () => {
  const { api, client } = setup();
  const player = new Player({ client, hostname: 'x', launchSpotify: async () => {} });
  const deck = new Deck({ client, player });
  const [mine, ...rest] = await client.listEditablePlaylists();
  assert.deepEqual([mine.name, ...rest.map((p) => p.name)], ['Late Night 1999', 'LAN Party']);
  await deck.openPlaylist(mine.id);
  const [song] = await client.artistTracks({ name: 'Door Slam' });
  await client.addToPlaylist(mine.id, [song.uri]);
  deck.added(mine.id, [song]);
  assert.equal(deck.list.tracks.length, 13);
  assert.equal(deck.list.tracks[12].index, 12);

  const made = await client.createPlaylist('Fresh');
  await client.addToPlaylist(made.id, Array(101).fill(song.uri));
  assert.equal((await client.loadPlaylist(made.id)).tracks.length, 101);
  assert.equal(api.calls.filter((c) => c.route.endsWith(`${made.id}/items`) && c.body).length, 2);
});
