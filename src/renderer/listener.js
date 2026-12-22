// "React to sound": listens to whatever the computer is playing. Nothing is
// recorded or kept, only analysed for the visuals as it goes by.
import { Analysis } from './analysis.js';
import { call } from './common.js';

const FALLBACK_MS = 4000;

export class Listener {
  #stream = null;
  #context = null;
  #analyser = null;
  #attempt = 0;
  #updatedAt = 0;
  analysis = null;

  constructor({ bars = 1, onFailure }) {
    this.barCount = bars;
    this.onFailure = onFailure;
  }

  async set(on) {
    if (!on) this.stop();
    else if (!this.#stream) {
      await this.#start().catch((err) => {
        this.stop();
        this.onFailure(err.message);
      });
    }
  }

  async #start() {
    const attempt = ++this.#attempt;
    await call('prepareListening');
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true, // can't be left out; see the handler in the main process
      audio: true, // processing constraints can make the capture fail to start
    }).catch(() => { throw new Error('Could not listen to the computer\'s sound'); });
    if (attempt !== this.#attempt) { // turned off meanwhile
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    this.#stream = stream;
    for (const track of stream.getVideoTracks()) track.stop();
    const [track] = stream.getAudioTracks();
    // This is how macOS reports a missing permission.
    if (!track || track.readyState === 'ended') throw new Error(await call('listeningRefused'));
    track.addEventListener('ended', () => {
      if (this.#stream !== stream) return;
      this.stop();
      this.onFailure('Stopped listening: the sound device changed');
    });
    this.#context = new AudioContext();
    await this.#context.resume();
    if (attempt !== this.#attempt) return;
    this.#analyser = new AnalyserNode(this.#context, { fftSize: 2048, smoothingTimeConstant: 0.5 });
    this.#context.createMediaStreamSource(stream).connect(this.#analyser);
    this.spectrum = new Float32Array(this.#analyser.frequencyBinCount);
    this.wave = new Float32Array(this.#analyser.fftSize);
    this.analysis = new Analysis(this.barCount);
    this.#updatedAt = performance.now();
  }

  stop() {
    this.#attempt++;
    for (const track of this.#stream?.getTracks() ?? []) track.stop();
    this.#context?.close();
    this.#stream = this.#context = this.#analyser = this.analysis = null;
  }

  get silentMs() { return this.analysis?.silentMs ?? 0; }

  // The latest analysis, or null when the visuals should make up their own
  // movement: when off, or when the music is evidently playing somewhere else.
  sample(playing) {
    if (!this.analysis) return null;
    const now = performance.now();
    this.#analyser.getFloatFrequencyData(this.spectrum);
    this.#analyser.getFloatTimeDomainData(this.wave);
    this.analysis.update(this.spectrum, this.#context.sampleRate / this.#analyser.fftSize, now - this.#updatedAt);
    this.#updatedAt = now;
    return playing && this.analysis.silentMs > FALLBACK_MS ? null : this.analysis;
  }
}
