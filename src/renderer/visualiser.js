// A full-window visualiser in the style of the classic plug-ins.
//
// Spotify gives apps no access to the audio. With "react to sound" on, this hears
// the computer's sound output instead. Otherwise the motion follows play and
// pause, with a made-up tempo for each track.
import { $, call, handleKeys, label, on, paintLettering, run } from './common.js';
import { EFFECTS, PARAMS, SHOW, SOUND_SIZE, VERTEX, WARP } from './effects.js';
import { Listener } from './listener.js';

const EFFECT_MS = 25_000;
const BLEND_MS = 3000;
const CAPTION_MS = 4000;
const HINT_AFTER_MS = 5000;
const MAX_WIDTH = 1280; // full screen is drawn at this size and scaled up

const gl = $('canvas').getContext('webgl', { antialias: false, alpha: false });

function program(fragment) {
  const p = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(p, shader);
  }
  gl.bindAttribLocation(p, 0, 'corner');
  gl.linkProgram(p);
  const uniforms = {};
  for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
    const { name } = gl.getActiveUniform(p, i);
    uniforms[name] = gl.getUniformLocation(p, name);
  }
  return { p, uniforms };
}

let programs;
let targets = [];
let aspect;

function createTexture() {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  for (const [key, value] of [
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
  ]) gl.texParameteri(gl.TEXTURE_2D, key, value);
  return texture;
}

function setUp() {
  programs = { warp: program(WARP), show: program(SHOW) };
  // The sound stays on the second texture unit; frames use the first.
  gl.useProgram(programs.warp.p);
  gl.uniform1i(programs.warp.uniforms.sound, 1);
  gl.activeTexture(gl.TEXTURE1);
  createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  resize();
}

function resize() {
  const canvas = $('canvas');
  const scale = Math.min(devicePixelRatio, MAX_WIDTH / canvas.clientWidth);
  canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
  canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
  const shorter = Math.min(canvas.width, canvas.height);
  aspect = [canvas.width / shorter, canvas.height / shorter];
  for (const { texture, buffer } of targets) {
    gl.deleteTexture(texture);
    gl.deleteFramebuffer(buffer);
  }
  targets = [0, 1].map(() => {
    const texture = createTexture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, buffer };
  });
}

function draw({ p, uniforms }, target, source, values) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
  gl.useProgram(p);
  gl.bindTexture(gl.TEXTURE_2D, source);
  gl.uniform2fv(uniforms.aspect, aspect);
  for (const [name, value] of Object.entries(values)) if (uniforms[name]) gl.uniform1f(uniforms[name], value);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

// ---- Effects and motion -------------------------------------------------

let { state, settings } = await call('init');
const listener = new Listener({ bars: SOUND_SIZE, onFailure: (reason) => run('listeningFailed', reason) });
let hinted = false;
// Start with the effect that was picked, or else with a surprise.
let effect = settings.autoEffect ? -1 : EFFECTS.findIndex(({ name }) => name === settings.effect);
if (effect < 0) effect = Math.floor(Math.random() * EFFECTS.length);
let params = { ...EFFECTS[effect] };
let effectSince = performance.now();
let captionTimer;

function caption(text) {
  if (!gl) return;
  $('caption').textContent = text;
  $('caption').classList.add('show');
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => $('caption').classList.remove('show'), CAPTION_MS);
}

function changeEffect(next) {
  effect = (next + EFFECTS.length) % EFFECTS.length;
  effectSince = performance.now();
  settings.effect = EFFECTS[effect].name;
  run('saveSetting', 'effect', settings.effect);
  caption(settings.effect);
}
const nextEffect = () => changeEffect(effect + 1);

function setAutoEffect(auto) {
  settings.autoEffect = auto;
  effectSince = performance.now();
  run('saveSetting', 'autoEffect', auto);
}

// A tempo between 88 and 140, always the same for the same track.
function tempo() {
  let hash = 0;
  for (const c of state.track?.uri ?? '') hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return 88 + (hash % 53);
}

// Hands the shader the levels and the wave, real or made up.
const levels = new Float32Array(SOUND_SIZE);
const sound = new Uint8Array(SOUND_SIZE * 2);
function sendSound(heard, now, pulse) {
  const { wave } = listener;
  // Starting where the wave crosses zero keeps it from jumping about.
  const start = heard ? Math.max(0, wave.findIndex((v, i) => i < 1024 && v < 0 && wave[i + 1] >= 0)) : 0;
  const loudest = heard ? wave.reduce((max, v) => Math.max(max, Math.abs(v)), 0.02) : 1;
  for (let i = 0; i < SOUND_SIZE; i++) {
    const x = i / SOUND_SIZE;
    const wobble = 0.5 + 0.5 * Math.sin(now / (110 + i * 5) + i * 2.1) * Math.sin(now / 310 + i);
    const level = heard ? heard.bars[i] : energy * (1 - 0.6 * x) * (0.2 + 0.55 * wobble + 0.35 * pulse * (x < 0.3 ? 1 : 0.4));
    levels[i] = Math.max(level, levels[i] * 0.93);
    const point = heard ? wave[start + i * 8] / loudest
      : energy * (0.6 * Math.sin(x * 19 + now / 130) * Math.sin(now / 700 + x * 5) + 0.35 * Math.sin(x * 47 - now / 90));
    sound[i * 2] = 255 * Math.min(1, levels[i]);
    sound[i * 2 + 1] = 127.5 + 127.5 * Math.min(1, Math.max(-1, point));
  }
  gl.activeTexture(gl.TEXTURE1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE_ALPHA, SOUND_SIZE, 1, 0, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, sound);
  gl.activeTexture(gl.TEXTURE0);
}

let energy = 0; // eases between 0 when paused and 1 when playing
let time = 0;
let before = performance.now();

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(100, now - before);
  before = now;
  const heard = listener.sample(state.playing);
  if (listener.silentMs === 0) hinted = false;
  else if (state.playing && !hinted && listener.silentMs > HINT_AFTER_MS) {
    hinted = true;
    caption('No sound heard. Is Spotify playing on this computer?');
  }
  const active = heard ? heard.silentMs < 500 : state.playing;
  energy += ((active ? 1 : 0) - energy) * Math.min(1, dt / 600);
  time += (dt / 1000) * (0.15 + 0.85 * energy);
  if (settings.autoEffect && state.playing && now - effectSince > EFFECT_MS) nextEffect();
  // Glide towards the new effect instead of cutting to it.
  const blend = 1 - Math.exp((-dt * 3) / BLEND_MS);
  for (const key of PARAMS) params[key] += (EFFECTS[effect][key] - params[key]) * blend;

  const beat = (now / 60_000) * tempo();
  const pulse = Math.exp(-4 * (beat % 1));
  const speed = dt / 16.7; // effects are tuned for 60 frames a second
  sendSound(heard, now, pulse);
  draw(programs.warp, targets[1].buffer, targets[0].texture, {
    ...params,
    zoom: params.zoom * speed * (0.2 + 0.8 * energy),
    spin: params.spin * speed * (0.2 + 0.8 * energy),
    rise: params.rise * speed * (0.2 + 0.8 * energy),
    warp: params.warp * speed * (0.2 + 0.8 * energy),
    decay: params.decay ** speed,
    time,
    speed,
    bass: energy * (heard ? heard.bass : pulse),
    mid: 0.15 + energy * (heard ? heard.mid * 1.2 : 0.55 + 0.45 * Math.sin(time * 1.3) * Math.sin(time * 0.37)),
    treble: energy * (heard ? heard.treble * 1.4 : 0.5 + 0.5 * Math.sin(time * 2.9) * Math.cos(time * 1.1)),
  });
  targets.reverse();
  draw(programs.show, null, targets[0].texture, { fold: params.fold });
}

// ---- Start --------------------------------------------------------------

const screen = document.querySelector('.screen');
let clickTimer;
screen.addEventListener('click', (e) => {
  clearTimeout(clickTimer);
  if (e.detail === 1) clickTimer = setTimeout(nextEffect, 250);
});
const toggleFullScreen = () => { run('toggleFullScreen'); };
screen.addEventListener('dblclick', toggleFullScreen);
const toggleListening = () => run('setListening', !settings.listening);
$('listen').addEventListener('click', toggleListening);
handleKeys({
  a: toggleListening,
  f: toggleFullScreen,
  ' ': nextEffect,
  Escape: () => { if (document.body.classList.contains('fullscreen')) toggleFullScreen(); },
});

on('state', (next) => {
  const changed = next.track && next.track.uri !== state.track?.uri;
  state = next;
  if (changed) caption(label(state.track));
});
function applyListening(listening) {
  settings.listening = listening;
  $('listen').classList.toggle('on', listening);
  hinted = false;
  listener.set(listening);
}
on('listening', (listening) => {
  applyListening(listening);
  caption(listening ? 'Reacting to sound' : 'Not listening');
});
on('listening-failed', caption);
document.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  clearTimeout(clickTimer);
  run('showEffects', EFFECTS.map(({ name }) => name), EFFECTS[effect].name);
});
on('effect', (name) => {
  // Something picked by hand should stay.
  setAutoEffect(name === null);
  if (name !== null) changeEffect(EFFECTS.findIndex((e) => e.name === name));
});
on('fullscreen', (full) => document.body.classList.toggle('fullscreen', full));

paintLettering();
if (gl) {
  setUp();
  new ResizeObserver(() => { resize(); paintLettering(); }).observe($('canvas'));
  // The graphics driver can reset, for example after the computer sleeps.
  $('canvas').addEventListener('webglcontextlost', (e) => e.preventDefault());
  $('canvas').addEventListener('webglcontextrestored', () => { targets = []; setUp(); });
  requestAnimationFrame(frame);
} else {
  $('caption').textContent = 'The visualiser needs graphics acceleration (WebGL), which is not available on this computer.';
  $('caption').classList.add('show');
}
run('ready');
applyListening(settings.listening);
