// The open track list: a playlist, an album, or tracks picked in the library.
import { EventEmitter } from 'node:events';
import { parsePlaylistId } from './spotify.js';

const RECHECK_MS = 1000; // how long Spotify may take to update its queue
const MAX_RECHECKS = 3;
const MAX_URIS = 100; // how many loose tracks to hand Spotify in one go

const sameTrack = (row, track) => Boolean(track && row?.uri
  && (row.uri === track.uri || row.uri === track.originalUri || row.originalUri === track.uri));

export class Deck extends EventEmitter {
  #loadId = 0;
  #opening = 0; // the #loadId of a list the user is opening
  #seen = null; // the track and context last matched against the list
  #followed = null; // the same, last considered by #follow()
  #context; // the context that #follow() last saw playing
  #wasQueued = false; // whether the current track came from our queue
  // { name, uri, readable, tracks }; uri is null for loose tracks. `queue` marks
  // Spotify's play queue, `followed` a list that the user didn't open here.
  list = null;
  selected = -1;
  current = -1;
  #lastCurrent = -1;
  #recheck = null; // timer
  #order = ''; // the shuffle and repeat modes last seen
  upcoming = []; // what Spotify plays next; `queued` marks tracks from our queue
  queued = []; // tracks we added to Spotify's queue and haven't heard yet

  constructor({ client, player }) {
    super();
    this.client = client;
    this.player = player;
    player.on('state', () => this.#onState());
  }

  // What every window needs to know, without the tracks themselves.
  get cursor() {
    return {
      current: this.current,
      total: this.list?.readable ? this.list.tracks.length : null,
      queued: this.queued.map((t) => t.uri),
    };
  }

  // ---- Opening

  openPlaylist(id, name, options) {
    const onProgress = (done, total) => {
      if (total > done) this.emit('status', `Loading ${done}/${total}`);
    };
    return this.#open(() => this.client.loadPlaylist(id, { name, onProgress }), options);
  }

  openAlbum(id, name) {
    return this.#open(() => this.client.loadAlbum(id, name));
  }

  async openTracks(name, tracks, index) {
    this.#loadId++;
    this.#show({ name, uri: null, readable: true, tracks: tracks.map((t, i) => ({ ...t, index: i })) });
    await this.playAt(index);
  }

  // Shows tracks that have just been added to a playlist, if it is open.
  added(id, tracks) {
    const { list } = this;
    if (list?.uri !== `spotify:playlist:${id}` || !list.readable) return;
    const start = list.tracks.length;
    this.#show({ ...list, tracks: [...list.tracks, ...tracks.map((t, i) => ({ ...t, index: start + i }))], followed: true });
  }

  async #open(load, { autoplay = true } = {}) {
    const id = ++this.#loadId;
    this.#opening = id;
    this.emit('status', 'Loading...');
    let list;
    try {
      list = await load();
    } finally {
      if (this.#opening === id) this.#opening = 0;
    }
    if (id !== this.#loadId) return; // another list was opened meanwhile
    this.#show(list);
    this.emit('status', list.name);
    if (autoplay && (list.tracks.length || !list.readable)) await this.player.playPlaylist(list);
    else await this.#refreshUpcoming();
  }

  #show(list) {
    this.list = list;
    this.selected = -1;
    this.#lastCurrent = -1;
    this.#locate();
    this.emit('list', list);
    this.emit('cursor', this.cursor);
  }

  clear() {
    this.#loadId++;
    this.queued = [];
    this.#setUpcoming([]);
    this.#show(null);
  }

  // ---- Playing

  // The Play button. Returns false when there is nothing to play.
  async play() {
    const { state } = this.player;
    if (!this.list) {
      if (!state.track) return false;
      await this.player.play();
      return true;
    }
    // Resume (or restart) this list's track, unless it was stopped and another
    // one picked. Anything else playing gives way to the open list.
    const ours = state.track && state.contextUri === this.list.uri
      && (this.list.uri !== null || this.current >= 0);
    const stopped = !state.playing && state.position === 0;
    const picked = this.list.tracks[this.selected]?.uri && this.selected !== this.current;
    if (ours && !(stopped && picked)) await this.player.play();
    else if (picked) await this.playAt(this.selected);
    else if (this.list.uri) await this.player.playPlaylist(this.list);
    else await this.playAt(0);
    return true;
  }

  async playAt(index) {
    const track = this.list?.tracks[index];
    if (!track?.uri) return;
    // Spotify can't jump to a track in most of the contexts shown as a queue.
    if (this.list.queue) this.#show({ ...this.list, uri: null });
    if (this.list.uri) {
      await this.player.playPlaylist(this.list, track);
    } else {
      const rest = this.list.tracks.slice(index).filter((t) => t.uri);
      await this.player.playTracks(rest.slice(0, MAX_URIS));
    }
  }

  async enqueue(track) {
    if (!track?.uri) return;
    await this.player.enqueue(track.uri);
    this.queued.push(track);
    this.emit('cursor', this.cursor);
    this.emit('status', `Queued: ${track.title}`);
    // Show it at once, after any others from our queue.
    const at = this.upcoming.filter((t) => t.queued).length;
    this.#setUpcoming(this.upcoming.toSpliced(at, 0, track));
    this.#refreshSoon();
  }

  // ---- Following playback

  #onState() {
    const { track, contextUri, shuffle, repeat } = this.player.state;
    const order = `${shuffle} ${repeat}`;
    if (order !== this.#order) this.#refreshSoon();
    this.#order = order;
    const key = `${track?.uri} ${contextUri}`;
    if (key !== this.#seen) this.#onTrack(key);
    this.#follow(key).catch(() => { this.#context = undefined; }); // retried on the next track
  }

  #onTrack(key) {
    const { track } = this.player.state;
    this.#seen = key;
    const played = this.queued.findIndex((q) => sameTrack(q, track));
    this.#wasQueued = played >= 0;
    if (played >= 0) this.queued.splice(0, played + 1);
    this.#locate();
    this.emit('cursor', this.cursor);
    this.#refreshUpcoming().catch(() => {}); // cosmetic, and retried on the next track
  }

  // Shows what's playing when it was started elsewhere, such as in the Spotify app.
  async #follow(key) {
    const { playing, track, contextUri } = this.player.state;
    // What we have just started counts as seen, so that going back to what played
    // before is a change.
    if (this.player.settling && contextUri === this.list?.uri) {
      this.#context = contextUri;
      this.#followed = null;
    }
    if (!playing || !track || key === this.#followed || this.#opening || this.player.settling) return;
    this.#followed = key;
    const changed = contextUri !== this.#context;
    this.#context = contextUri;
    if (contextUri === this.list?.uri) {
      // Loose tracks have no context, so check that this is one of them.
      if (contextUri || this.current >= 0 || this.#wasQueued || this.list.queue) return;
    } else if (this.list && !changed) {
      return; // the user has opened something else since
    }
    const id = ++this.#loadId;
    let list = await this.#loadContext(contextUri);
    if (!list.readable) list = { ...list, tracks: await this.player.queue() };
    if (id === this.#loadId) this.#show({ ...list, uri: contextUri, followed: true });
  }

  async #loadContext(uri) {
    const playlist = uri && parsePlaylistId(uri);
    if (playlist) return this.client.loadPlaylist(playlist);
    const album = uri?.match(/^spotify:album:(\w+)$/)?.[1];
    if (album) return this.client.loadAlbum(album);
    return { name: uri?.endsWith(':collection') ? 'Liked Songs' : 'Play queue', readable: false, queue: true };
  }

  #locate() {
    const { track, contextUri } = this.player.state;
    const tracks = this.list?.tracks ?? [];
    this.current = -1;
    if (!this.list || contextUri !== this.list.uri) return;
    // A track can be listed twice, so prefer the entry at or after the last one.
    const nearby = [this.#lastCurrent, this.#lastCurrent + 1].find((i) => sameTrack(tracks[i], track));
    this.current = nearby ?? tracks.findIndex((row) => sameTrack(row, track));
    if (this.current >= 0) this.#lastCurrent = this.current;
  }

  #setUpcoming(tracks) {
    const waiting = this.queued.map((t) => t.uri);
    this.upcoming = tracks.map((track) => {
      const i = waiting.indexOf(track.uri);
      if (i >= 0) waiting.splice(i, 1);
      return { ...track, queued: i >= 0 };
    });
    this.emit('upcoming', this.upcoming);
  }

  #refreshSoon(rechecks = 0) {
    clearTimeout(this.#recheck);
    this.#recheck = setTimeout(() => this.#refreshUpcoming(rechecks).catch(() => {}), RECHECK_MS);
    this.#recheck.unref();
  }

  async #refreshUpcoming(rechecks = MAX_RECHECKS) {
    const { list } = this;
    const { track, contextUri } = this.player.state;
    if (!track) {
      this.#setUpcoming([]);
      return;
    }
    const tracks = await this.player.queue();
    if (this.player.state.track?.uri !== track.uri) return; // already out of date
    if (sameTrack(tracks[0], track)) this.#setUpcoming(tracks.slice(1));
    // Spotify hasn't caught up with what we have just started.
    else if (rechecks > 0) this.#refreshSoon(rechecks - 1);
    else this.#setUpcoming([]);
    // Lists we can't read show what's playing and what's next instead.
    if (list && !list.readable && contextUri === list.uri && this.list === list) this.#show({ ...list, tracks, followed: true });
  }
}
