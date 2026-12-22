// A full-window visualiser in the style of the classic plug-ins: each frame is
// a warped, faded copy of the last one with a glowing wave drawn on top.
//
// Spotify gives apps no access to the audio. With "react to sound" on, this hears
// the computer's sound output instead. Otherwise the motion follows play and
// pause, with a made-up tempo for each track.
import { $, call, handleKeys, label, on, paintLettering, run } from './common.js';
import { Listener } from './listener.js';

const PRESET_MS = 25_000;
const BLEND_MS = 3000;
const CAPTION_MS = 4000;
const HINT_AFTER_MS = 5000;
const MAX_WIDTH = 1280; // full screen is drawn at this size and scaled up

// zoom, spin: motion per frame; warp: ripple strength; fold: mirror strength;
// ring, line, star: how much of each wave shape is drawn.
const PRESETS = [
  { name: 'Wormhole', zoom: 0.024, spin: 0.012, warp: 0.002, fold: 0, ring: 1, line: 0, star: 0, hue: 0.0, decay: 0.972 },
  { name: 'Lava Lamp', zoom: 0.004, spin: -0.002, warp: 0.009, fold: 0, ring: 0, line: 1, star: 0, hue: 0.9, decay: 0.98 },
  { name: 'Stained Glass', zoom: 0.014, spin: 0.006, warp: 0.004, fold: 1, ring: 0, line: 1, star: 0.6, hue: 0.45, decay: 0.965 },
  { name: 'Supernova', zoom: 0.036, spin: -0.004, warp: 0.003, fold: 0, ring: 0, line: 0, star: 1, hue: 0.05, decay: 0.968 },
  { name: 'Undertow', zoom: -0.012, spin: 0.018, warp: 0.006, fold: 0, ring: 1, line: 0.5, star: 0, hue: 0.6, decay: 0.975 },
  { name: 'Mandala', zoom: 0.01, spin: -0.012, warp: 0.002, fold: 1, ring: 0.6, line: 0, star: 1, hue: 0.75, decay: 0.97 },
];
const PARAMS = Object.keys(PRESETS[0]).filter((key) => key !== 'name');

const VERTEX = `
attribute vec2 corner; varying vec2 uv;
void main() { uv = corner * .5 + .5; gl_Position = vec4(corner, 0., 1.); }`;

const WARP = `
precision highp float;
varying vec2 uv;
uniform sampler2D last;
uniform vec2 aspect;
uniform float time, bass, mid, treble, zoom, spin, warp, ring, line, star, hue, decay;

vec3 colour(float h) { return .5 + .5 * cos(6.2832 * (h + vec3(0., .33, .67))); }
mat2 turn(float a) { return mat2(cos(a), sin(a), -sin(a), cos(a)); }
float glow(float d, float width) { return width / (abs(d) + width * .8) - .12; }

void main() {
  vec2 p = (uv - .5) * aspect;
  float r = length(p), a = atan(p.y, p.x);

  vec2 q = turn(spin * (1.4 - r)) * p * (1. - zoom * (.6 + .8 * bass));
  q += warp * vec2(sin(p.y * 7. + time) + .5 * sin(p.y * 15. - time * 1.7),
                   cos(p.x * 6. - time * .9) + .5 * cos(p.x * 13. + time * 1.3));
  vec3 c = max(texture2D(last, q / aspect + .5).rgb * decay - .003, 0.);

  float wave = .06 * mid * sin(a * 6. + time * 2.) + .03 * treble * sin(a * 17. - time * 5.);
  float shape = ring * glow(r - (.17 + .07 * bass + wave), .003);
  vec2 l = turn(time * .11) * p;
  float scope = .11 * mid * sin(l.x * 9. + time * 3.) + .05 * treble * sin(l.x * 31. - time * 7.)
              + .06 * bass * sin(l.x * 4. - time);
  shape += line * glow(l.y - scope, .003) * (1. - smoothstep(.2, 1., abs(l.x)));
  float petals = .10 + (.09 + .08 * bass) * abs(sin(a * 2.5 + time * .4)) + .03 * treble * sin(a * 15. + time * 4.);
  shape += star * glow(r - petals, .003);

  c += max(shape, 0.) * .32 * colour(hue + time * .025 + r * .5 + a * .08);
  gl_FragColor = vec4(min(c, 1.), 1.);
}`;

const SHOW = `
precision highp float;
varying vec2 uv;
uniform sampler2D last;
uniform vec2 aspect;
uniform float fold;
void main() {
  vec2 p = (uv - .5) * aspect;
  float r = length(p), slice = 6.2832 / 6.;
  float a = abs(mod(atan(p.y, p.x), slice) - slice * .5);
  vec2 mirrored = r * vec2(cos(a), sin(a)) / aspect + .5;
  vec3 c = mix(texture2D(last, uv).rgb, texture2D(last, mirrored).rgb, fold);
  gl_FragColor = vec4(c * (1. - smoothstep(.3, 1.3, r)), 1.);
}`;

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

function setUp() {
  programs = { warp: program(WARP), show: program(SHOW) };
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
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [key, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ]) gl.texParameteri(gl.TEXTURE_2D, key, value);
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

// ---- Presets and motion -------------------------------------------------

let { state, settings } = await call('init');
const listener = new Listener({ onFailure: (reason) => run('listeningFailed', reason) });
let hinted = false;
let preset = Math.floor(Math.random() * PRESETS.length);
let params = { ...PRESETS[preset] };
let presetSince = performance.now();
let captionTimer;

function caption(text) {
  if (!gl) return;
  $('caption').textContent = text;
  $('caption').classList.add('show');
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => $('caption').classList.remove('show'), CAPTION_MS);
}

function changePreset(by) {
  preset = (preset + by + PRESETS.length) % PRESETS.length;
  presetSince = performance.now();
  caption(PRESETS[preset].name);
}

// A tempo between 88 and 140, always the same for the same track.
function tempo() {
  let hash = 0;
  for (const c of state.track?.uri ?? '') hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return 88 + (hash % 53);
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
  if (state.playing && now - presetSince > PRESET_MS) changePreset(1);
  // Glide towards the new preset instead of cutting to it.
  const blend = 1 - Math.exp((-dt * 3) / BLEND_MS);
  for (const key of PARAMS) params[key] += (PRESETS[preset][key] - params[key]) * blend;

  const beat = (now / 60_000) * tempo();
  const pulse = Math.exp(-4 * (beat % 1));
  const speed = dt / 16.7; // presets are tuned for 60 frames a second
  draw(programs.warp, targets[1].buffer, targets[0].texture, {
    ...params,
    zoom: params.zoom * speed * (0.2 + 0.8 * energy),
    spin: params.spin * speed * (0.2 + 0.8 * energy),
    warp: params.warp * speed * (0.2 + 0.8 * energy),
    decay: params.decay ** speed,
    time,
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
  if (e.detail === 1) clickTimer = setTimeout(() => changePreset(1), 250);
});
const toggleFullScreen = () => { run('toggleFullScreen'); };
screen.addEventListener('dblclick', toggleFullScreen);
const toggleListening = () => run('setListening', !settings.listening);
$('listen').addEventListener('click', toggleListening);
handleKeys({
  a: toggleListening,
  f: toggleFullScreen,
  ' ': () => changePreset(1),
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
