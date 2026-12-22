// Radio based on a song or an artist. Spotify keeps its own radio from apps, so
// this mixes the artist's songs with others found in several ways. Any of them
// may be refused or come up empty, depending on what Spotify allows the app.
const LENGTH = 50;
const PER_ARTIST = 3; // so that nobody else takes over
const EVERY = 4; // one song in this many is by the artist
const ENOUGH = 60; // songs by others to choose from

const settled = async (promises) => (await Promise.allSettled(promises))
  .flatMap((r) => (r.status === 'fulfilled' ? r.value : []));

function shuffle(list, random) {
  const result = [...list];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

const by = (track, artist) => track.artists.some((a) => (a.id ? a.id === artist.id : a.name === artist.name));

// Songs that people put in playlists alongside the artist's.
async function fromPlaylists(client, artist) {
  const playlists = await client.find(`${artist.name} radio`, 'playlist');
  const songs = [];
  let refused = 0;
  for (const { id, name } of playlists) {
    if (songs.length >= ENOUGH || refused === 2) break;
    const { readable, tracks } = await client.loadPlaylist(id, { name, limit: 100 });
    if (!readable) refused++;
    // Playlists that merely have a similar name are no use.
    else if (tracks.some((t) => by(t, artist))) songs.push(...tracks);
  }
  return songs;
}

async function fromGenres(client, artist, random) {
  const genres = await client.artistGenres(artist.id);
  // Small genres have no further pages, so always include the first.
  return settled(genres.slice(0, 3).flatMap((genre) => [0, 1 + Math.floor(random() * 4)]
    .map((page) => client.find(`genre:"${genre}"`, 'track', page * 10))));
}

// Songs by those the artist has recorded with.
function fromCollaborators(client, artist, own) {
  const others = new Map(own.flatMap((t) => t.artists).filter((a) => a.id !== artist.id).map((a) => [a.id, a]));
  return settled([...others.values()].slice(0, 4).map((other) => client.artistTracks(other)));
}

// Other songs on compilations that the artist is on.
async function fromCompilations(client, own) {
  const albums = [...new Set(own.map((t) => t.compilation).filter(Boolean))];
  return settled(albums.slice(0, 3).map(async (id) => (await client.loadAlbum(id, '')).tracks));
}

// `seed` is a track or an artist, as found in the library.
export async function buildRadio(client, seed, random = Math.random) {
  const artist = seed.type === 'artist' ? seed : seed.artists?.[0];
  if (!artist?.name) throw new Error('Radio needs a song or an artist');
  const own = await client.artistTracks(artist, 2);
  const others = await settled([
    fromPlaylists(client, artist), fromGenres(client, artist, random), fromCollaborators(client, artist, own),
  ]);
  if (others.length < LENGTH / 2) others.push(...await settled([fromCompilations(client, own)]));

  const first = seed.uri ? [seed] : [];
  const used = new Set();
  const fresh = (track) => {
    // The same song is often on several albums.
    const key = `${track.title} ${track.artist}`.toLowerCase();
    if (!track.uri?.startsWith('spotify:track:') || used.has(key)) return false;
    used.add(key);
    return true;
  };
  const counts = {};
  const start = first.filter(fresh);
  const mine = shuffle(own, random).filter(fresh);
  const theirs = shuffle(others.filter((t) => t.artists && !by(t, artist)), random).filter((track) => {
    const name = track.artists[0]?.name;
    if (counts[name] >= PER_ARTIST || !fresh(track)) return false;
    counts[name] = (counts[name] ?? 0) + 1;
    return true;
  });
  const tracks = start;
  while (tracks.length < LENGTH && (mine.length || theirs.length)) {
    const turn = tracks.length % EVERY === 0 ? [mine, theirs] : [theirs, mine];
    tracks.push((turn[0].length ? turn[0] : turn[1]).shift());
  }
  if (!tracks.length) throw new Error(`Found nothing to play for ${artist.name}`);
  return { name: `${artist.name} Radio`, tracks, varied: Object.keys(counts).length > 0 };
}
