// Runs in the built-in player's page, and in the frame inside it where
// Spotify's player lives.
const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame) {
  contextBridge.exposeInMainWorld('host', {
    getToken: () => ipcRenderer.invoke('builtin:token'),
    report: (type, detail) => ipcRenderer.send('builtin:report', type, detail),
  });
}

// Runs in the page itself, so it can't use anything from this file. It passes
// the page's sound through the equaliser. Until that is first turned on, the
// sound is left completely alone.
function equalise(subscribe) {
  const RAMP_S = 0.02;
  const heard = new Set(); // media elements that have been played
  const wired = new WeakSet();
  let settings = null;
  let context;
  let input;
  let preamp;
  let filters;
  let output;

  function build({ frequencies }) {
    context = new AudioContext();
    input = context.createGain();
    preamp = context.createGain();
    filters = frequencies.map((frequency) =>
      new BiquadFilterNode(context, { type: 'peaking', frequency, Q: 1.2, gain: 0 }));
    // Catches the peaks that boosted bands would otherwise distort.
    output = new DynamicsCompressorNode(context, { threshold: -1, knee: 0, ratio: 20, attack: 0.002, release: 0.1 });
    [preamp, ...filters, output].reduce((from, to) => from.connect(to));
    output.connect(context.destination);
  }

  function wire(element) {
    // Sound from another site would come out silent, so leave that alone.
    if (wired.has(element) || !(element.srcObject || element.currentSrc.startsWith('blob:'))) return;
    wired.add(element);
    context.createMediaElementSource(element).connect(input);
  }

  function apply() {
    if (!settings || (!settings.on && !context)) return;
    if (!context) build(settings);
    input.disconnect();
    input.connect(settings.on ? preamp : context.destination);
    const now = context.currentTime;
    preamp.gain.setTargetAtTime(10 ** (settings.preamp / 20), now, RAMP_S);
    filters.forEach((filter, i) => filter.gain.setTargetAtTime(settings.bands[i], now, RAMP_S));
    for (const element of heard) wire(element);
    context.resume();
  }

  const { play } = HTMLMediaElement.prototype;
  HTMLMediaElement.prototype.play = function (...args) {
    if (!heard.has(this)) {
      heard.add(this);
      this.addEventListener('playing', apply);
    }
    return play.apply(this, args);
  };
  subscribe((next) => {
    settings = next;
    apply();
  });
}

contextBridge.executeInMainWorld({
  func: equalise,
  args: [(listener) => {
    ipcRenderer.on('builtin:equaliser', (_event, settings) => listener(settings));
    ipcRenderer.send('builtin:equaliser');
  }],
});
