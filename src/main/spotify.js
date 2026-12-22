// Thin Spotify Web API client plus playlist helpers.
const API = 'https://api.spotify.com/v1';
const PAGE_SIZE = 50;
const SEARCH_LIMIT = 10; // the most Spotify allows per request
const MAX_ADDED = 100; // likewise, when adding to a playlist
const MAX_INLINE_WAIT_S = 5;

export class SpotifyError extends Error {
  constructor(message, status, reason) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class SpotifyClient {
  #blockedUntil = 0;
  #userId = null;

  constructor({ auth, fetch = globalThis.fetch }) {
    this.auth = auth;
    this.fetch = fetch;
  }

  get(path, query) { return this.request('GET', path, { query }); }
  put(path, query, body) { return this.request('PUT', path, { query, body }); }
  post(path, query, body) { return this.request('POST', path, { query, body }); }

  async request(method, path, { query, body } = {}) {
    const url = new URL(API + path);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value != null) url.searchParams.set(key, value);
    }
    let refreshed = false;
    let waited = false;
    for (;;) {
      const blockedFor = this.#blockedUntil - Date.now();
      if (blockedFor > 0) throw rateLimited(blockedFor / 1000);
      const token = await this.auth.getAccessToken();
      const res = await this.fetch(url.href, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 401 && !refreshed) {
        refreshed = true;
        await this.auth.getAccessToken({ force: true });
        continue;
      }
      if (res.status === 429) {
        const seconds = Number(res.headers.get('retry-after')) || 1;
        if (!waited && seconds <= MAX_INLINE_WAIT_S) {
          waited = true;
          await sleep(seconds * 1000);
          continue;
        }
        this.#blockedUntil = Date.now() + seconds * 1000;
        throw rateLimited(seconds);
      }
      // Player endpoints may answer with an empty or non-JSON body.
      const data = parseJson(await res.text());
      if (!res.ok) {
        throw new SpotifyError(
          data?.error?.message || `Spotify error ${res.status}`, res.status, data?.error?.reason);
      }
      return data;
    }
  }

  async #allPages(path, { onProgress, limit = Infinity } = {}) {
    const items = [];
    for (;;) {
      const page = await this.get(path, { limit: PAGE_SIZE, offset: items.length });
      items.push(...page.items);
      onProgress?.(items.length, page.total);
      if (!page.next || page.items.length === 0 || items.length >= limit) return items;
    }
  }

  async listPlaylists() {
    const playlists = await this.#allPages('/me/playlists');
    return playlists.filter(Boolean).map(toPlaylistEntry);
  }

  // The playlists that the user may add to.
  async listEditablePlaylists() {
    const [playlists] = await Promise.all([this.listPlaylists(), this.#findUserId()]);
    return playlists.filter((p) => p.ownerId === this.#userId || p.collaborative);
  }

  async #findUserId() {
    this.#userId ??= (await this.get('/me')).id;
  }

  forgetUser() { this.#userId = null; }

  async createPlaylist(name) {
    return toPlaylistEntry(await this.post('/me/playlists', {}, { name, public: false }));
  }

  async addToPlaylist(id, uris) {
    for (let i = 0; i < uris.length; i += MAX_ADDED) {
      await this.post(`/playlists/${id}/items`, {}, { uris: uris.slice(i, i + MAX_ADDED) });
    }
  }

  async #libraryPage(path, offset, convert) {
    const page = await this.get(path, { limit: PAGE_SIZE, offset });
    return {
      items: page.items.map(convert),
      next: page.next ? offset + page.items.length : null,
      total: page.total,
    };
  }

  likedTracks(offset = 0) {
    return this.#libraryPage('/me/tracks', offset,
      (entry) => ({ type: 'track', ...toTrack(entry.track ?? entry.item) }));
  }

  savedAlbums(offset = 0) {
    return this.#libraryPage('/me/albums', offset, (entry) => toAlbumEntry(entry.album ?? entry.item));
  }

  // Everything that matches, grouped by kind.
  search(q) { return this.find(q, 'artist,track,album,playlist'); }

  async find(q, type, offset = 0) {
    const found = await this.get('/search', { q, type, limit: SEARCH_LIMIT, offset });
    // Search results can contain nulls.
    const list = (key, convert) => (found[key]?.items ?? []).filter(Boolean).map(convert);
    return [
      ...list('artists', ({ id, name }) => ({ type: 'artist', id, name })),
      ...list('tracks', (t) => ({ type: 'track', ...toTrack(t) })),
      ...list('albums', toAlbumEntry),
      ...list('playlists', toPlaylistEntry),
    ];
  }

  // Search is the only way left to find an artist's songs. It also finds
  // namesakes, which are left out. `pages` are of 10.
  async #findByArtist({ id, name }, type, pages) {
    const q = `artist:"${name.replaceAll('"', '')}"`;
    const found = await Promise.all(Array.from({ length: pages }, (_, n) => this.find(q, type, n * SEARCH_LIMIT)));
    return found.flat().filter((item) => !id || item.artists.some((a) => a.id === id));
  }

  artistTracks(artist, pages = 1) { return this.#findByArtist(artist, 'track', pages); }

  async artistPage(artist) {
    return (await Promise.all([this.artistTracks(artist, 3), this.#findByArtist(artist, 'album', 2)])).flat();
  }

  async artistGenres(id) { return (await this.get(`/artists/${id}`)).genres ?? []; }

  async loadAlbum(id, name) {
    name ??= (await this.get(`/albums/${id}`)).name;
    const tracks = await this.#allPages(`/albums/${id}/tracks`);
    return {
      id, uri: `spotify:album:${id}`, name, readable: true,
      tracks: tracks.map((track, index) => ({ ...toTrack(track), index })),
    };
  }

  // Spotify only lists the contents of playlists the user owns or collaborates
  // on. Others come back with `readable: false`, but can still be played.
  async loadPlaylist(id, { name, onProgress, limit } = {}) {
    const playlist = { id, uri: `spotify:playlist:${id}`, name, readable: true, tracks: [] };
    try {
      if (!name) playlist.name = (await this.get(`/playlists/${id}`, { fields: 'name' })).name;
      const entries = await this.#allPages(`/playlists/${id}/items`, { onProgress, limit });
      playlist.tracks = entries.map((entry, index) => ({
        ...toTrack(entry?.item ?? entry?.track), index,
      }));
    } catch (err) {
      if (err.status !== 403 && err.status !== 404) throw err;
      playlist.readable = false;
    }
    playlist.name ||= 'Spotify playlist';
    return playlist;
  }
}

function rateLimited(seconds) {
  return new SpotifyError(
    `Spotify is rate limiting us - retry in ${Math.ceil(seconds)}s`, 429);
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

const toPlaylistEntry = (p) => ({
  type: 'playlist',
  id: p.id,
  name: p.name,
  by: p.owner?.display_name ?? '',
  ownerId: p.owner?.id ?? null,
  collaborative: Boolean(p.collaborative),
  // Renamed from `tracks` to `items` in February 2026.
  total: (p.items ?? p.tracks)?.total ?? null,
});

const toAlbumEntry = (a) => ({
  type: 'album',
  id: a.id,
  name: a.name,
  by: a.artists?.map((artist) => artist.name).join(', ') ?? '',
  artists: toArtists(a.artists),
  total: a.total_tracks ?? null,
});

const toArtists = (artists) => (artists ?? []).map(({ id, name }) => ({ id, name }));

export function toTrack(item) {
  // `item` is null for tracks that were removed from the catalogue.
  if (!item) return { uri: null, title: 'Unavailable', artist: '', artists: [], duration: 0 };
  return {
    uri: item.uri,
    // Set when Spotify swapped in an equivalent track for the user's market.
    originalUri: item.linked_from?.uri ?? null,
    title: item.name,
    artist: item.artists?.map((a) => a.name).join(', ') ?? item.show?.name ?? '',
    artists: toArtists(item.artists),
    compilation: item.album?.album_type === 'compilation' ? item.album.id : null,
    duration: item.duration_ms ?? 0,
  };
}

// Accepts a share link, an embed link, a spotify: URI or a bare playlist ID.
export function parsePlaylistId(input) {
  const text = String(input).trim();
  const match = text.match(/^spotify:(?:user:[^:]+:)?playlist:([A-Za-z0-9]{22})$/)
    ?? text.match(/^(?:https?:\/\/)?open\.spotify\.com\/(?:[\w-]+\/)*playlist\/([A-Za-z0-9]{22})(?:[/?#]|$)/)
    ?? text.match(/^([A-Za-z0-9]{22})$/);
  return match?.[1] ?? null;
}
