import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Auth, REDIRECT_URI } from '../src/main/auth.js';
import { createDemoFetch, demoAuth } from '../src/main/demo.js';
import { FLAT, preset, PRESETS, tidy } from '../src/main/equaliser.js';
import { Player } from '../src/main/player.js';
import { Settings } from '../src/main/settings.js';
import { isSigned } from '../src/main/signature.js';
import { parsePlaylistId, SpotifyClient, toTrack } from '../src/main/spotify.js';

const ID = '37i9dQZF1DXcBWIGoYBM5M';
const json = (data, status = 200, headers) => new Response(JSON.stringify(data), { status, headers });

function setup(options = {}) {
  const api = createDemoFetch();
  const client = new SpotifyClient({ auth: demoAuth, fetch: api.fetch });
  const player = new Player({ client, hostname: 'demo-computer.local', launchSpotify: async () => {}, ...options });
  return { api, client, player };
}

test('parses playlist links, URIs and IDs', () => {
  for (const input of [
    ID, `spotify:playlist:${ID}`, `spotify:user:me:playlist:${ID}`, ` https://open.spotify.com/playlist/${ID}?si=abc `,
    `open.spotify.com/intl-de/playlist/${ID}`, `https://open.spotify.com/embed/playlist/${ID}`,
  ]) assert.equal(parsePlaylistId(input), ID, input);
  for (const input of ['', 'hello', `https://open.spotify.com/album/${ID}`, `https://evil.example/playlist/${ID}`]) {
    assert.equal(parsePlaylistId(input), null, input);
  }
});

test('handles removed tracks and podcast episodes', () => {
  assert.equal(toTrack(null).title, 'Unavailable');
  assert.equal(toTrack({ uri: 'x', name: 'Ep', show: { name: 'Show' } }).artist, 'Show');
});

test('loads every page of a playlist and accepts both item field names', async () => {
  const all = Array.from({ length: 120 }, (_, i) => ({ [i % 2 ? 'item' : 'track']: { uri: `u${i}`, name: `n${i}` } }));
  const client = new SpotifyClient({
    auth: demoAuth,
    fetch: async (href) => {
      const offset = Number(new URL(href).searchParams.get('offset'));
      return json({ items: all.slice(offset, offset + 50), total: 120, next: offset + 50 < 120 ? 'x' : null });
    },
  });
  const { tracks } = await client.loadPlaylist(ID, { name: 'Big' });
  assert.equal(tracks.length, 120);
  assert.deepEqual([tracks[119].uri, tracks[119].index], ['u119', 119]);
});

test('a playlist we may not list is still playable, by URI', async () => {
  const { api, client, player } = setup();
  const playlist = await client.loadPlaylist(api.playlistIds[2]);
  assert.equal(playlist.readable, false);
  assert.equal(playlist.name, "Someone Else's Mix");
  await player.playPlaylist(playlist);
  const queue = await player.queue();
  assert.equal(queue.length, 6);
  await player.playPlaylist(playlist, queue[2]);
  assert.deepEqual(api.calls.at(-1).body.offset, { uri: queue[2].uri });
});

test('server errors while loading are not mistaken for an unlistable playlist', async () => {
  const client = new SpotifyClient({ auth: demoAuth, fetch: async () => json({}, 500) });
  await assert.rejects(client.loadPlaylist(ID, { name: 'x' }), { status: 500 });
});

test('playback controls', async () => {
  const { api, client, player } = setup();
  const playlist = await client.loadPlaylist(api.playlistIds[0]);
  await player.playPlaylist(playlist, playlist.tracks[3]);
  await player.poll();
  assert.equal(player.state.track.title, 'Café del Módem');
  assert.equal(player.state.playing, true);
  await player.seek(60_000);
  await player.pause();
  assert.equal(player.state.playing, false);
  assert.ok(player.state.position >= 60_000);
  await player.pause(); // toggles back
  assert.equal(player.state.playing, true);
  await player.next();
  await player.poll();
  assert.equal(player.state.track.uri, playlist.tracks[4].uri);
  await player.stop();
  await player.poll();
  assert.deepEqual([player.state.playing, player.state.position], [false, 0]);
  await player.setVolume(140);
  assert.equal(api.device.volume_percent, 100);
  player.stopPolling();
});

test('a poll that started before a command cannot undo it', async () => {
  const { api, client, player } = setup();
  const playlist = await client.loadPlaylist(api.playlistIds[0]);
  await player.playPlaylist(playlist, playlist.tracks[0]);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const get = client.get.bind(client);
  client.get = async (...args) => { const result = await get(...args); await gate; return result; };
  const stale = player.poll();
  await player.setVolume(10);
  release();
  await stale;
  assert.equal(player.state.volume, 10);
});

test('launches Spotify when there is no device, but never picks a speaker', async () => {
  let launched = 0;
  const { api, client, player } = setup({ launchTimeout: 20, launchSpotify: async () => { launched++; } });
  Object.assign(api.device, { is_active: false, type: 'Speaker' });
  const playlist = await client.loadPlaylist(api.playlistIds[0]);
  await assert.rejects(player.playPlaylist(playlist), /No Spotify player found/);
  assert.equal(launched, 1);
  assert.ok(!api.calls.some((c) => c.route === 'PUT /me/player/play'));
});

test('the built-in player is used first, and falls back when it fails', async () => {
  const builtIn = { enabled: true, deviceId: null, failure: null, start: async () => 'builtin-id' };
  const { api, client, player } = setup({ builtIn });
  const playlist = await client.loadPlaylist(api.playlistIds[0]);
  const target = () => api.calls.findLast((c) => c.route === 'PUT /me/player/play').query.device_id;
  await player.playPlaylist(playlist);
  assert.equal(target(), 'builtin-id');
  await player.transfer('demo'); // an explicit choice wins
  await player.playPlaylist(playlist);
  assert.equal(target(), 'demo');
  player.preferredDeviceId = null;
  builtIn.start = async () => { throw new Error('no DRM'); };
  await player.playPlaylist(playlist);
  assert.equal(target(), 'demo');
});

test('music started on a device that then fails carries on elsewhere', async () => {
  const builtIn = { enabled: true, deviceId: 'builtin-id', failure: null, start: async () => 'builtin-id' };
  const { api, client, player } = setup({ builtIn });
  const playlist = await client.loadPlaylist(api.playlistIds[0]);
  const starts = () => api.calls.filter((c) => c.route === 'PUT /me/player/play');
  await player.playPlaylist(playlist, playlist.tracks[3]);
  builtIn.start = async () => { throw new Error('licence refused'); };
  await player.deviceFailed('builtin-id');
  const [first, second] = starts();
  assert.deepEqual([first.query.device_id, second.query.device_id], ['builtin-id', 'demo']);
  assert.deepEqual(second.body, first.body);
  await player.deviceFailed('builtin-id');
  await player.deviceFailed(null);
  assert.equal(starts().length, 2, 'only once');
});

test('equaliser settings are always usable', () => {
  assert.deepEqual(tidy(undefined), FLAT);
  assert.deepEqual(tidy({ on: 1, preamp: 99, bands: [-99, 'x', 3] }),
    { on: true, preamp: 12, bands: [-12, 0, 3, 0, 0, 0, 0, 0, 0, 0] });
  for (const name of Object.keys(PRESETS)) assert.deepEqual(tidy(preset(name)), { ...preset(name), preamp: preset(name).preamp + 0 }, name);
});

test('a missing VMP signature is noticed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spotyamp-'));
  const exe = path.join(dir, 'electron.exe');
  assert.equal(isSigned(exe, 'win32'), false);
  fs.writeFileSync(`${exe}.sig`, '');
  assert.equal(isSigned(exe, 'win32'), true);
  const contents = path.join(dir, 'Electron.app/Contents');
  const mac = path.join(contents, 'MacOS/Electron');
  assert.equal(isSigned(mac, 'darwin'), false);
  const resources = path.join(contents, 'Frameworks/Electron Framework.framework/Versions/A/Resources');
  fs.mkdirSync(resources, { recursive: true });
  fs.writeFileSync(path.join(resources, 'Electron Framework.sig'), '');
  assert.equal(isSigned(mac, 'darwin'), true);
  assert.equal(isSigned(mac, 'linux'), true);
});

test('settings keep up with new defaults, but respect choices', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'spotyamp-')), 'settings.json');
  const settings = new Settings(file, {});
  settings.set('scale', 3);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { scale: 3 });
  assert.equal(settings.get('preferBuiltIn'), true);
  settings.set('preferBuiltIn', false);
  assert.equal(new Settings(file, {}).get('preferBuiltIn'), false);
});

test('streaming needs the scope to have been granted', () => {
  const auth = new Auth({ store: { clientId: 'c', refreshToken: 'r' } });
  assert.equal(auth.canStream, false);
  auth.store.scope = 'user-read-email streaming';
  assert.equal(auth.canStream, true);
});

test('refreshes once on 401 and waits out short rate limits', async () => {
  const replies = [json({}, 401), json({}, 429, { 'retry-after': '1' }), json({ ok: true })];
  const forced = [];
  const client = new SpotifyClient({
    auth: { getAccessToken: async (o) => { forced.push(Boolean(o?.force)); return 't'; } },
    fetch: async () => replies.shift(),
  });
  assert.deepEqual(await client.get('/me/player'), { ok: true });
  assert.equal(forced.filter(Boolean).length, 1);
});

test('long rate limits stop further requests', async () => {
  let count = 0;
  const client = new SpotifyClient({
    auth: demoAuth, fetch: async () => { count++; return json({}, 429, { 'retry-after': '60' }); },
  });
  await assert.rejects(client.get('/me/player'), { status: 429 });
  await assert.rejects(client.get('/me/player'), { status: 429 });
  assert.equal(count, 1);
});

test('PKCE sign-in, refresh rotation and expiry', async () => {
  const store = { clientId: '', refreshToken: null };
  const requests = [];
  let answer = () => json({ access_token: 'a', refresh_token: `r${requests.length}`, expires_in: 3600 });
  const auth = new Auth({
    store,
    fetch: async (_url, { body }) => { requests.push(new URLSearchParams(body)); return answer(); },
    openExternal: async (href) => {
      const q = new URL(href).searchParams;
      assert.equal(q.get('redirect_uri'), REDIRECT_URI);
      assert.equal((await fetch(`${REDIRECT_URI}?code=bad&state=forged`)).status, 404);
      await fetch(`${REDIRECT_URI}?code=good&state=${q.get('state')}`);
    },
  });
  await auth.login('client');
  assert.equal(requests[0].get('code'), 'good');
  assert.ok(requests[0].get('code_verifier').length >= 43);
  assert.deepEqual(store, { clientId: 'client', refreshToken: 'r1' });

  await Promise.all([auth.getAccessToken({ force: true }), auth.getAccessToken({ force: true })]);
  assert.equal(requests.length, 2, 'concurrent refreshes share one request');
  assert.equal(store.refreshToken, 'r2');

  answer = () => json({ error: 'invalid_grant' }, 400);
  await assert.rejects(auth.getAccessToken({ force: true }), /sign in again/);
  assert.equal(auth.loggedIn, false);
});

test('the refresh token is never stored in plain text', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'spotyamp-')), 'settings.json');
  const vault = (available) => ({
    isEncryptionAvailable: () => available,
    encryptString: (s) => Buffer.from([...s].reverse().join('')),
    decryptString: (b) => [...b.toString()].reverse().join(''),
  });
  new Settings(file, vault(true)).refreshToken = 'secret';
  assert.ok(!fs.readFileSync(file, 'utf8').includes('secret'));
  assert.equal(new Settings(file, vault(true)).refreshToken, 'secret');
  new Settings(file, vault(false)).refreshToken = 'secret';
  assert.equal(new Settings(file, vault(true)).refreshToken, null);
});
