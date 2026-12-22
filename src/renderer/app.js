// The main window: display, transport buttons and sliders.
import { $, call, formatTime, handleKeys, label, LCD_GREEN, on, paintLettering, run } from './common.js';
import { Listener } from './listener.js';
import { drawStatusIcon, drawTime, Surface, textWidth } from './pixels.js';
import { BARS, nextMode, Spectrum } from './spectrum.js';

const MESSAGE_MS = 4000;

let { state, cursor, settings, loggedIn, openWindows } = await call('init');
let shaded = false;
let seeking = false;
let message = null; // { text, until }

const surfaces = {
  title: new Surface($('title'), 62, 7),
  icon: new Surface($('status-icon'), 9, 9),
  time: new Surface($('time'), 58, 13),
  marquee: new Surface($('marquee'), 154, 13),
  info: new Surface($('info'), 154, 7),
};
const spectrum = new Spectrum(new Surface($('vis'), 76, 16));

const listener = new Listener({ bars: BARS, onFailure: (reason) => run('listeningFailed', reason) });

function showMessage(text) {
  message = { text, until: Date.now() + MESSAGE_MS };
}

function save(key, value) {
  settings[key] = value;
  run('saveSetting', key, value);
}

function position() {
  if (!state.playing) return state.position;
  return Math.min(state.position + Date.now() - state.updatedAt, state.track?.duration ?? 0);
}

// ---- Controls -----------------------------------------------------------

const actions = {
  previous: () => run('previous'),
  play: () => run('play'),
  pause: () => run('pause'),
  stop: () => run('stop'),
  next: () => run('next'),
  eject: () => run('showOpenDialog'),
  shuffle: () => run('toggleShuffle'),
  repeat: () => run('cycleRepeat'),
  devices: () => loggedIn && run('showDevices'),
  menu: () => run('showMenu'),
  minimise: () => run('minimise'),
  shade: () => {
    shaded = !shaded;
    document.body.classList.toggle('shaded', shaded);
    run('shade', shaded);
    paintSlow();
  },
  time: () => save('showRemaining', !settings.showRemaining),
  vis: () => save('visualiser', nextMode(settings.visualiser)),
};
for (const [id, action] of Object.entries(actions)) $(id).addEventListener('click', action);
const windowButtons = [...document.querySelectorAll('[data-window]')];
for (const button of windowButtons) button.addEventListener('click', () => run('toggleWindow', button.id));

let volumeTimer;
function changeVolume(value) {
  $('volume').value = value;
  paintVolume();
  showMessage(`Volume: ${$('volume').value}%`);
  clearTimeout(volumeTimer);
  // One request per pause in the drag, not one per pixel.
  volumeTimer = setTimeout(() => {
    volumeTimer = null;
    run('setVolume', Number($('volume').value));
  }, 200);
}
const nudgeVolume = (by) => {
  if (!$('volume').disabled) changeVolume(Number($('volume').value) + by);
};
const paintVolume = () => $('volume').style.setProperty('--hue', 120 - $('volume').value * 1.2);
$('volume').addEventListener('input', (e) => changeVolume(e.target.value));

const seekTarget = () => ($('position').value / 1000) * (state.track?.duration ?? 0);
$('position').addEventListener('input', () => {
  seeking = true;
  showMessage(`Seek to: ${formatTime(seekTarget())}/${formatTime(state.track?.duration ?? 0)}`);
});
$('position').addEventListener('change', () => {
  seeking = false;
  run('seek', seekTarget());
});

handleKeys({ ArrowUp: () => nudgeVolume(5), ArrowDown: () => nudgeVolume(-5) });

// ---- Display ------------------------------------------------------------

function applyState(next) {
  state = next;
  $('shuffle').classList.toggle('on', state.shuffle);
  $('repeat').classList.toggle('on', state.repeat !== 'off');
  $('repeat').querySelector('canvas').dataset.text = state.repeat === 'track' ? 'ONE' : 'REP';
  $('devices').classList.toggle('on', Boolean(state.device));
  $('volume').disabled = state.volume === null || !state.device?.supportsVolume;
  if (state.volume !== null && !volumeTimer) $('volume').value = state.volume;
  paintVolume();
  $('position').disabled = !state.track;
  paintLettering();
}

function applyWindows(ids) {
  openWindows = ids;
  for (const button of windowButtons) button.classList.toggle('on', openWindows.includes(button.id));
}

function paintSlow() {
  const text = shaded && state.track ? `${formatTime(position())} ${label(state.track)}` : 'SPOTYAMP';
  const { title, info } = surfaces;
  title.resize(Math.min(180, textWidth(text)));
  title.clear();
  title.text(text, 0, 1, '#fff');
  paintLettering();
  info.clear();
  const number = cursor.current >= 0 && cursor.total ? `${cursor.current + 1}/${cursor.total}` : '--/--';
  info.text(number, 0, 1, LCD_GREEN);
  info.text(state.device ? `ON ${state.device.name}` : 'NO DEVICE', 46, 1, '#a9a9c4');
}

function idleText() {
  if (state.track) return `${label(state.track)} (${formatTime(state.track.duration)})`;
  return loggedIn ? 'Press L to open a playlist' : 'Welcome to Spotyamp';
}

let scroll = 0;
let lastText = '';
function paintMarquee() {
  const surface = surfaces.marquee;
  if (message && Date.now() > message.until) message = null;
  const text = message?.text ?? idleText();
  if (text !== lastText) {
    lastText = text;
    scroll = -30; // hold still for a moment before scrolling
  }
  surface.clear();
  if (textWidth(text) <= surface.width - 6) {
    surface.text(text, 3, 4, LCD_GREEN);
    return;
  }
  const loop = `${text}  ***  `;
  const period = textWidth(`${loop}|`) - 1;
  scroll = scroll + 1 >= period ? 0 : scroll + 1;
  surface.text(loop + text, 3 - Math.max(0, scroll), 4, LCD_GREEN);
}

function paintFast() {
  const status = state.playing ? 'playing' : state.track && state.position > 0 ? 'paused' : 'stopped';
  drawStatusIcon(surfaces.icon, status);
  const now = position();
  const duration = state.track?.duration ?? 0;
  if (!seeking) $('position').value = duration ? (now / duration) * 1000 : 0;
  // A paused clock blinks, like the original.
  const visible = status === 'playing' || (status === 'paused' && Date.now() % 2000 < 1000);
  if (visible) {
    const remaining = settings.showRemaining;
    drawTime(surfaces.time, remaining ? duration - now : now, remaining, LCD_GREEN);
  } else surfaces.time.clear();
  const heard = listener.sample(state.playing);
  spectrum.draw(settings.visualiser, state.playing, performance.now(), heard && { bars: heard.bars, wave: listener.wave });
  paintMarquee();
}

// ---- Start --------------------------------------------------------------

on('state', applyState);
on('cursor', (next) => { cursor = next; });
on('status', showMessage);
on('windows', applyWindows);
on('listening', (listening) => listener.set(listening));
on('signed-in', (signedIn) => { loggedIn = signedIn; });

applyState(state);
applyWindows(openWindows);
paintSlow();
setInterval(paintSlow, 500);
setInterval(paintFast, 50);
run('ready');
listener.set(settings.listening);
