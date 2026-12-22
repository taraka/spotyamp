// Controls playback on a Spotify Connect device and mirrors its state.
import { EventEmitter } from 'node:events';
import { toTrack } from './spotify.js';

const POLL_PLAYING_MS = 3000;
const POLL_IDLE_MS = 10_000;
const POLL_AFTER_COMMAND_MS = 600;
const LAUNCH_TIMEOUT_MS = 30_000;
const LAUNCH_POLL_MS = 1500;
const RETRY_WINDOW_MS = 60_000;
const SETTLE_MS = 5000;

const IDLE = {
  playing: false, track: null, position: 0, volume: null,
  shuffle: false, repeat: 'off', device: null, contextUri: null,
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const normalise = (name) => name.toLowerCase().replace(/\.(local|lan)$/, '').replace(/[^a-z0-9]/g, '');

export class Player extends EventEmitter {
  #timer = null;
  #epoch = 0; // bumped by commands so that older polls can't overwrite them
  #running = false;
  #startedAt = -Infinity; // Infinity while a start is under way
  #lastStart = null; // { id, body, at } of the last playback request
  state = { ...IDLE, updatedAt: 0 };

  constructor({ client, hostname, launchSpotify, builtIn = null, launchTimeout = LAUNCH_TIMEOUT_MS }) {
    super();
    this.client = client;
    this.hostname = hostname;
    this.launchSpotify = launchSpotify;
    this.builtIn = builtIn;
    this.launchTimeout = launchTimeout;
    this.preferredDeviceId = null;
  }

  start() {
    this.#running = true;
    this.#schedule(0);
  }

  stopPolling() {
    this.#running = false;
    this.#epoch++;
    clearTimeout(this.#timer);
    this.#update(IDLE);
  }

  #schedule(ms) {
    clearTimeout(this.#timer);
    if (this.#running) this.#timer = setTimeout(() => this.#tick(), ms);
  }

  async #tick() {
    try {
      await this.poll();
    } catch (err) {
      this.emit('problem', err);
    }
    this.#schedule(this.state.playing ? POLL_PLAYING_MS : POLL_IDLE_MS);
  }

  #update(patch) {
    this.state = { ...this.state, ...patch, updatedAt: Date.now() };
    this.emit('state', this.state);
  }

  // Just after we start something, Spotify can still report what played before.
  get settling() { return Date.now() - this.#startedAt < SETTLE_MS; }

  // Playback position now, extrapolated from the last known state.
  get position() {
    const { playing, position, updatedAt, track } = this.state;
    if (!playing) return position;
    return Math.min(position + Date.now() - updatedAt, track?.duration ?? Infinity);
  }

  async poll() {
    const epoch = this.#epoch;
    const p = await this.client.get('/me/player', { additional_types: 'track,episode' });
    if (epoch !== this.#epoch) return;
    if (!p?.device) {
      this.#update(IDLE);
      return;
    }
    this.#update({
      playing: p.is_playing,
      track: p.item ? toTrack(p.item) : null,
      position: p.progress_ms ?? 0,
      volume: p.device.volume_percent ?? null,
      shuffle: p.shuffle_state,
      repeat: p.repeat_state,
      device: {
        id: p.device.id, name: p.device.name,
        supportsVolume: p.device.supports_volume !== false,
        builtIn: Boolean(p.device.id) && p.device.id === this.builtIn?.deviceId,
      },
      contextUri: p.context?.uri ?? null,
    });
  }

  // Shows the expected result at once, then lets a poll confirm or correct it.
  async #command(patch, run) {
    this.#epoch++;
    this.#update({ position: this.position, ...patch });
    try {
      return await run();
    } finally {
      this.#epoch++;
      this.#schedule(POLL_AFTER_COMMAND_MS);
    }
  }

  async devices() {
    const { devices } = await this.client.get('/me/player/devices');
    return devices.filter((d) => d.id && !d.is_restricted);
  }

  // Never falls back to a phone or speaker: starting music in another room
  // must be the user's explicit choice.
  #pickDevice(devices) {
    const host = normalise(this.hostname);
    const computers = devices.filter((d) => d.type === 'Computer');
    return devices.find((d) => d.id === this.preferredDeviceId)
      ?? devices.find((d) => d.is_active)
      ?? computers.find((d) => normalise(d.name) === host)
      ?? computers[0];
  }

  async #ensureDevice() {
    // A device the user picked by hand wins over the built-in player.
    if (this.builtIn?.enabled && !this.preferredDeviceId) {
      if (!this.builtIn.deviceId && !this.builtIn.failure) this.emit('status', 'Starting built-in player...');
      try {
        return { id: await this.builtIn.start(), fresh: true };
      } catch { /* it reports its own failure; use the Spotify app instead */ }
    }
    const found = this.#pickDevice(await this.devices());
    if (found) return { id: found.id, fresh: false };
    this.emit('status', 'Starting Spotify...');
    await this.launchSpotify();
    const deadline = Date.now() + this.launchTimeout;
    while (Date.now() < deadline) {
      await sleep(Math.min(LAUNCH_POLL_MS, this.launchTimeout));
      const device = this.#pickDevice(await this.devices());
      if (device) return { id: device.id, fresh: true };
    }
    throw new Error('No Spotify player found - open the Spotify app and try again');
  }

  async #startPlayback(body) {
    this.#startedAt = Infinity;
    try {
      return await this.#requestPlayback(body);
    } finally {
      this.#startedAt = Date.now();
    }
  }

  async #requestPlayback(body) {
    const { id, fresh } = await this.#ensureDevice();
    this.#lastStart = { id, body, at: Date.now() };
    // A device that has only just appeared can reject the first few requests.
    for (let attempt = fresh ? 3 : 0; ; attempt--) {
      try {
        return await this.client.put('/me/player/play', { device_id: id }, body);
      } catch (err) {
        if (attempt <= 0 || ![404, 502, 503].includes(err.status)) throw err;
        await sleep(1000);
      }
    }
  }

  // Call when a device turns out not to work: anything just started on it is
  // started again on the next best one.
  async deviceFailed(deviceId) {
    const last = this.#lastStart;
    if (!deviceId || last?.id !== deviceId || Date.now() - last.at > RETRY_WINDOW_MS) return;
    this.#lastStart = null;
    await this.#command({}, () => this.#startPlayback(last.body));
  }

  // Omit `track` to let Spotify choose the starting point.
  playPlaylist(playlist, track) {
    const body = { context_uri: playlist.uri };
    if (track) {
      body.offset = playlist.readable ? { position: track.index } : { uri: track.uri };
      body.position_ms = 0;
    }
    const patch = track ? { track, position: 0, playing: true, contextUri: playlist.uri } : {};
    return this.#command(patch, () => this.#startPlayback(body));
  }

  playTracks(tracks) {
    return this.#command({ track: tracks[0], position: 0, playing: true, contextUri: null },
      () => this.#startPlayback({ uris: tracks.map((t) => t.uri), position_ms: 0 }));
  }

  async enqueue(uri) {
    try {
      await this.client.post('/me/player/queue', { uri });
    } catch (err) {
      if (err.status !== 404) throw err;
      throw new Error('Play something first, then queue tracks');
    }
  }

  // Like the classic button: resumes when paused, restarts when playing.
  play() {
    if (this.state.playing) return this.seek(0);
    return this.#command({ playing: true }, () => this.#startPlayback());
  }

  async pause() {
    if (!this.state.track) return;
    if (!this.state.playing) await this.play();
    else await this.#command({ playing: false }, () => this.client.put('/me/player/pause'));
  }

  async stop() {
    if (!this.state.track) return;
    const wasPlaying = this.state.playing;
    await this.#command({ playing: false, position: 0 }, async () => {
      if (wasPlaying) await this.client.put('/me/player/pause');
      await this.client.put('/me/player/seek', { position_ms: 0 });
    });
  }

  next() { return this.#command({}, () => this.client.post('/me/player/next')); }
  previous() { return this.#command({}, () => this.client.post('/me/player/previous')); }

  seek(ms) {
    const position = Math.max(0, Math.round(ms));
    return this.#command({ position },
      () => this.client.put('/me/player/seek', { position_ms: position }));
  }

  setVolume(percent) {
    const volume = Math.min(100, Math.max(0, Math.round(percent)));
    return this.#command({ volume },
      () => this.client.put('/me/player/volume', { volume_percent: volume }));
  }

  setShuffle(on) {
    return this.#command({ shuffle: on },
      () => this.client.put('/me/player/shuffle', { state: on }));
  }

  setRepeat(mode) {
    return this.#command({ repeat: mode },
      () => this.client.put('/me/player/repeat', { state: mode }));
  }

  async transfer(deviceId) {
    this.preferredDeviceId = deviceId === this.builtIn?.deviceId ? null : deviceId;
    await this.#command({}, () => this.client.request('PUT', '/me/player', {
      body: { device_ids: [deviceId], play: this.state.playing },
    }));
  }

  // What's playing now and next, for anything we can't list in full.
  async queue() {
    const q = await this.client.get('/me/player/queue');
    return [q?.currently_playing, ...(q?.queue ?? [])].filter(Boolean).map(toTrack);
  }
}
