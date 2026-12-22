// The open track list: a playlist, an album, or tracks picked in the library.
import { EventEmitter } from 'node:events';

const MAX_URIS = 100; // how many loose tracks to hand Spotify in one go

const sameTrack = (row, track) => Boolean(track && row?.uri
  && (row.uri === track.uri || row.uri === track.originalUri || row.originalUri === track.uri));

export class Deck extends EventEmitter {
  #loadId = 0;
  #seen = null; // the track and context last matched against the list
  list = null; // { name, uri, readable, tracks }; uri is null for loose tracks
  selected = -1;
  current = -1;
  #lastCurrent = -1;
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

  async #open(load, { autoplay = true } = {}) {
    const id = ++this.#loadId;
    this.emit('status', 'Loading...');
    const list = await load();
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
  }

  // ---- Following playback

  #onState() {
    const { track, contextUri } = this.player.state;
    const key = `${track?.uri} ${contextUri}`;
    if (key === this.#seen) return;
    this.#seen = key;
    const played = this.queued.findIndex((q) => sameTrack(q, track));
    if (played >= 0) this.queued.splice(0, played + 1);
    this.#locate();
    this.emit('cursor', this.cursor);
    this.#refreshUpcoming().catch(() => {}); // cosmetic, and retried on the next track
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

  // Lists we may not read show what's playing and what's next instead.
  async #refreshUpcoming() {
    const { list } = this;
    if (!list || list.readable || this.player.state.contextUri !== list.uri) return;
    const tracks = await this.player.queue();
    if (this.list === list) this.#show({ ...list, tracks });
  }
}
