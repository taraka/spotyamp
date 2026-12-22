// An in-memory stand-in for the Spotify Web API, used by --demo and the tests.
const id = (n) => String(n).padStart(22, '0');

const song = (n, name, artist, seconds) => ({
  uri: `spotify:track:${id(n)}`, name, artists: [{ id: id(300 + n), name: artist }], duration_ms: seconds * 1000,
});

const GENRES = ['chiptune', 'dial-up pop'];

const SONGS = [
  song(1, 'Llama Overdrive', 'The Skinnables', 214),
  song(2, 'Dial-Up Heart', 'Carrier Tone', 187),
  song(3, 'Beige Tower Blues', 'Turbo Button', 251),
  song(4, 'Café del Módem', 'Señal Perdida', 305),
  song(5, '夜のドライブ', 'ネオン通り', 242),
  song(6, 'Defrag My Soul', 'Sector Nine', 198),
  song(7, 'A Remarkably Long Song Title That Needs To Scroll', 'Marquee & The Overflows', 421),
  song(8, 'Sixteen Colours', 'VGA Palette', 176),
  song(9, 'Insert Disk Two', 'Floppy Seconds', 233),
  song(10, 'Screensaver', 'Flying Toasters', 264),
  song(11, 'Burned at 4x', 'Buffer Underrun', 209),
  song(12, 'Away Message', 'Door Slam', 192),
];

export function createDemoFetch() {
  const playlists = [
    { id: id(101), name: 'Late Night 1999', owner: { display_name: 'you' }, songs: SONGS, readable: true },
    { id: id(102), name: 'LAN Party', owner: { display_name: 'you' }, songs: SONGS.slice(5), readable: true },
    { id: id(103), name: "Someone Else's Mix", owner: { display_name: 'a friend' }, songs: SONGS.slice(0, 6), readable: false },
  ];
  for (const p of playlists) p.owner.id = p.owner.display_name;
  const device = {
    id: 'demo', name: 'Demo Computer', type: 'Computer', is_active: true,
    is_restricted: false, volume_percent: 70, supports_volume: true,
  };
  const albums = [
    { id: id(201), name: 'It Really Whips', artists: SONGS[0].artists, songs: SONGS.slice(0, 4) },
    { id: id(202), name: 'Baud Rate', artists: SONGS[1].artists, songs: SONGS.slice(1, 9) },
  ];
  const albumEntry = ({ songs, ...album }) => ({ ...album, total_tracks: songs.length });
  const playlistEntry = ({ songs, readable, ...p }) => ({ ...p, items: { total: songs.length } });
  // `extra` is a queued track that is interrupting the list.
  const s = { extra: null, queue: [], list: null, index: 0, playing: false, position: 0, at: Date.now(), shuffle: false, repeat: 'off' };

  const now = () => (s.playing ? s.position + Date.now() - s.at : s.position);
  const set = (patch) => Object.assign(s, { position: now() }, patch, { at: Date.now() });
  const playingNow = () => s.extra ?? s.list?.songs[s.index];
  const step = (by) => {
    set({ extra: by > 0 ? s.queue.shift() ?? null : null });
    if (s.extra) {
      set({ position: 0 });
      return;
    }
    const n = s.list.songs.length;
    set({ index: (s.index + by + n) % n, position: 0 });
  };
  const settle = () => {
    if (s.list && now() >= playingNow().duration_ms) step(1);
  };
  const page = (all, url) => {
    const limit = Number(url.searchParams.get('limit'));
    const offset = Number(url.searchParams.get('offset'));
    return { items: all.slice(offset, offset + limit), total: all.length, next: offset + limit < all.length ? 'more' : null };
  };

  const calls = [];
  const fetch = async (href, { method = 'GET', body } = {}) => {
    const url = new URL(href);
    const route = `${method} ${url.pathname.replace('/v1', '')}`;
    const param = (name) => url.searchParams.get(name);
    const json = body ? JSON.parse(body) : null;
    calls.push({ route, query: Object.fromEntries(url.searchParams), body: json });
    const reply = (data, status = 200) =>
      new Response(data === undefined ? null : JSON.stringify(data), { status });
    const fail = (status, message) => reply({ error: { status, message } }, status);
    settle();

    const match = route.match(/^GET \/playlists\/(\w+)(\/items)?$/);
    if (match) {
      const list = playlists.find((p) => p.id === match[1]);
      if (!list) return fail(404, 'Resource not found');
      if (!match[2]) return reply({ name: list.name });
      if (!list.readable) return fail(403, 'Forbidden');
      return reply(page(list.songs.map((item) => ({ item })), url));
    }
    const albumMatch = route.match(/^GET \/albums\/(\w+)\/tracks$/);
    if (albumMatch) return reply(page(albums.find((a) => a.id === albumMatch[1]).songs, url));
    const album = albums.find((a) => route === `GET /albums/${a.id}`);
    if (album) return reply(albumEntry(album));
    if (/^GET \/artists\/\d+$/.test(route)) return reply({ genres: GENRES });
    const target = playlists.find((p) => route === `POST /playlists/${p.id}/items`);
    if (target) {
      if (target.owner.id !== 'you') return fail(403, 'Forbidden');
      target.songs = [...target.songs, ...json.uris.map((uri) => SONGS.find((t) => t.uri === uri))];
      return reply({ snapshot_id: 'x' }, 201);
    }
    switch (route) {
      case 'GET /me':
        return reply({ id: 'you' });
      case 'POST /me/playlists':
        playlists.unshift({ id: id(110 + playlists.length), name: json.name, owner: { id: 'you', display_name: 'you' }, songs: [], readable: true });
        return reply(playlistEntry(playlists[0]), 201);
      case 'GET /me/playlists':
        return reply(page(playlists.map(playlistEntry), url));
      case 'GET /me/tracks':
        return reply(page([...SONGS].reverse().map((track) => ({ track })), url));
      case 'GET /me/albums':
        return reply(page(albums.map((album) => ({ album: albumEntry(album) })), url));
      case 'GET /search': {
        const [, field, wanted] = param('q').toLowerCase().match(/^(?:(artist|genre):)?"?(.*?)"?$/);
        const hits = (all) => all.filter((x) => {
          const artist = x.artists?.[0].name ?? '';
          // Every other song has the first genre, and the rest the second.
          if (field === 'genre') return GENRES[SONGS.indexOf(x) % 2] === wanted;
          return (field === 'artist' ? artist : `${x.name} ${artist}`).toLowerCase().includes(wanted);
        });
        const found = {
          artist: () => hits(SONGS.map((s) => s.artists[0])),
          track: () => hits(SONGS),
          album: () => hits(albums).map(albumEntry),
          playlist: () => [null, ...hits(playlists).map(playlistEntry)],
        };
        const from = Number(param('offset'));
        return reply(Object.fromEntries(param('type').split(',')
          .map((type) => [`${type}s`, { items: found[type]().slice(from, from + 10) }])));
      }
      case 'GET /me/player/devices':
        return reply({ devices: [device] });
      case 'GET /me/player':
        if (!s.list) return reply(undefined, 204);
        return reply({
          device, is_playing: s.playing, item: playingNow(), progress_ms: now(),
          shuffle_state: s.shuffle, repeat_state: s.repeat, context: s.list.uri ? { uri: s.list.uri } : null,
        });
      case 'GET /me/player/queue':
        return reply({ currently_playing: playingNow(), queue: [...s.queue, ...(s.list?.songs.slice(s.index + 1) ?? [])] });
      case 'PUT /me/player/play':
        if (json?.context_uri) {
          const found = [...playlists, ...albums].find((p) => json.context_uri.endsWith(p.id));
          const list = found && { ...found, uri: json.context_uri };
          if (!list) return fail(404, 'Context not found');
          const index = json.offset?.position ?? list.songs.findIndex((t) => t.uri === json.offset?.uri);
          set({ list, extra: null, index: Math.max(0, index), position: 0 });
        } else if (json?.uris) {
          const songs = json.uris.map((uri) => SONGS.find((t) => t.uri === uri));
          set({ list: { songs, uri: null }, extra: null, index: 0, position: 0 });
        }
        if (!s.list) return fail(404, 'No active device found');
        set({ playing: true });
        return reply(undefined, 204);
      case 'PUT /me/player/volume':
        device.volume_percent = Number(param('volume_percent'));
        return reply(undefined, 204);
      case 'PUT /me/player':
        return reply(undefined, 204);
    }
    if (!s.list) return fail(404, 'No active device found');
    switch (route) {
      case 'PUT /me/player/pause': set({ playing: false }); break;
      case 'PUT /me/player/seek': set({ position: Number(param('position_ms')) }); break;
      case 'PUT /me/player/shuffle': set({ shuffle: param('state') === 'true' }); break;
      case 'PUT /me/player/repeat': set({ repeat: param('state') }); break;
      case 'POST /me/player/queue': s.queue.push(SONGS.find((t) => t.uri === param('uri'))); break;
      case 'POST /me/player/next': step(1); break;
      case 'POST /me/player/previous': step(-1); break;
      default: return fail(404, `Unknown route ${route}`);
    }
    return reply(undefined, 204);
  };
  return { fetch, calls, device, playlistIds: playlists.map((p) => p.id) };
}

export const demoAuth = {
  loggedIn: true,
  canReadLibrary: true,
  canEditPlaylists: true,
  getAccessToken: async () => 'demo',
  login: async () => {},
  logout() {},
};
