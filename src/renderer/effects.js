// The visualiser's effects and the shaders that draw them. Each frame is a
// moved, faded copy of the last one with something glowing drawn on top.
export const SOUND_SIZE = 64; // levels and wave points handed to the shader

const NONE = {
  // Motion per frame, ripple strength, and how much colours vary.
  zoom: 0, spin: 0, rise: 0, warp: 0, vary: 1,
  // How much is drawn of each shape, and of the six-way mirror.
  ring: 0, line: 0, star: 0, bars: 0, burst: 0, scope: 0, sparks: 0, ripples: 0, flame: 0, plasma: 0, fold: 0,
};

export const EFFECTS = [
  { name: 'Wormhole', zoom: 0.024, spin: 0.012, warp: 0.002, ring: 1, hue: 0, decay: 0.972 },
  { name: 'Skyline', rise: 0.006, warp: 0.0004, bars: 1, hue: 0.6, decay: 0.93 },
  { name: 'Lava Lamp', zoom: 0.004, spin: -0.002, warp: 0.009, line: 1, hue: 0.9, decay: 0.98 },
  { name: 'Hyperspace', zoom: 0.045, sparks: 1, vary: 0.4, hue: 0.45, decay: 0.975 },
  { name: 'Stained Glass', zoom: 0.014, spin: 0.006, warp: 0.004, fold: 1, line: 1, star: 0.6, hue: 0.45, decay: 0.965 },
  { name: 'Oscilloscope', zoom: 0.006, scope: 1, vary: 0.3, hue: 0.65, decay: 0.9 },
  { name: 'Supernova', zoom: 0.036, spin: -0.004, warp: 0.003, star: 1, hue: 0.05, decay: 0.968 },
  { name: 'Campfire', rise: 0.011, warp: 0.0022, flame: 1, vary: 0, hue: -0.08, decay: 0.972 },
  { name: 'Undertow', zoom: -0.012, spin: 0.018, warp: 0.006, ring: 1, line: 0.5, hue: 0.6, decay: 0.975 },
  { name: 'Sunburst', zoom: 0.02, spin: 0.004, burst: 1, hue: 0.95, decay: 0.94 },
  { name: 'Plasma', warp: 0.003, plasma: 1, hue: 0.3, decay: 0.98 },
  { name: 'Mandala', zoom: 0.01, spin: -0.012, warp: 0.002, fold: 1, ring: 0.6, star: 1, hue: 0.75, decay: 0.97 },
  { name: 'Ripples', zoom: 0.008, warp: 0.002, ripples: 1, hue: 0.55, vary: 0.6, decay: 0.95 },
  { name: 'Aurora', rise: 0.007, warp: 0.004, line: 0.8, scope: 0.3, vary: 0.25, hue: 0.62, decay: 0.982 },
  { name: 'Kaleidoscope', zoom: 0.018, spin: 0.014, warp: 0.003, fold: 1, burst: 0.7, sparks: 0.6, hue: 0.2, decay: 0.95 },
  { name: 'Event Horizon', zoom: -0.02, spin: 0.03, ring: 0.7, sparks: 1, vary: 0.5, hue: 0, decay: 0.97 },
].map((effect) => ({ ...NONE, ...effect }));

export const PARAMS = Object.keys(EFFECTS[0]).filter((key) => key !== 'name');

export const VERTEX = `
attribute vec2 corner; varying vec2 uv;
void main() { uv = corner * .5 + .5; gl_Position = vec4(corner, 0., 1.); }`;

export const WARP = `
precision highp float;
varying vec2 uv;
uniform sampler2D last, sound;
uniform vec2 aspect;
uniform float time, speed, bass, mid, treble, zoom, spin, rise, warp, hue, vary, decay;
uniform float ring, line, star, bars, burst, scope, sparks, ripples, flame, plasma;

vec3 colour(float h) { return .5 + .5 * cos(6.2832 * (h + vec3(0., .33, .67))); }
mat2 turn(float a) { return mat2(cos(a), sin(a), -sin(a), cos(a)); }
float glow(float d, float width) { return max(width / (abs(d) + width * .8) - .12, 0.); }
float level(float x) { return texture2D(sound, vec2(x, .5)).r; }
float random(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  vec2 p = (uv - .5) * aspect;
  float r = length(p), a = atan(p.y, p.x);

  vec2 q = turn(spin * (1.4 - r)) * p * (1. - zoom * (.6 + .8 * bass));
  q += warp * vec2(sin(p.y * 7. + time) + .5 * sin(p.y * 15. - time * 1.7),
                   cos(p.x * 6. - time * .9) + .5 * cos(p.x * 13. + time * 1.3));
  q.y -= rise;
  vec2 from = q / aspect + .5;
  vec3 c = max(texture2D(last, from).rgb * decay - .003, 0.);
  c *= step(abs(from.x - .5), .5) * step(abs(from.y - .5), .5); // nothing comes in from outside
  c *= mix(vec3(1.), vec3(1., .975, .92), flame); // flames redden as they cool

  float tint = hue + vary * (time * .025 + r * .5);
  float wave = .06 * mid * sin(a * 6. + time * 2.) + .03 * treble * sin(a * 17. - time * 5.);
  float shape = ring * glow(r - (.17 + .07 * bass + wave), .003);
  vec2 l = turn(time * .11) * p;
  float swing = .11 * mid * sin(l.x * 9. + time * 3.) + .05 * treble * sin(l.x * 31. - time * 7.)
              + .06 * bass * sin(l.x * 4. - time);
  shape += line * glow(l.y - swing, .003) * (1. - smoothstep(.2, 1., abs(l.x)));
  float petals = .10 + (.09 + .08 * bass) * abs(sin(a * 2.5 + time * .4)) + .03 * treble * sin(a * 15. + time * 4.);
  shape += star * glow(r - petals, .003);
  shape += scope * 2. * glow(p.y - .32 * (texture2D(sound, vec2(uv.x, .5)).a * 2. - 1.), .004);
  shape += ripples * (.2 + 1.3 * bass) * glow(sin(r * 26. - time * 5.) * .04, .003) * (1. - smoothstep(.1, .8, r));
  c += shape * .32 * speed * colour(tint + vary * abs(a) * .12);

  // Spectrum bars, upright and around a circle.
  float column = uv.x * 32.;
  float bar = step(uv.y, .03 + .72 * level((floor(column) + .5) / 32.)) * step(.18, fract(column));
  c = mix(c, colour(tint + uv.y * .45), bars * bar);
  float spoke = abs(a) / 3.1416 * 28.;
  float inner = .11 + .05 * bass;
  float ray = step(inner, r) * step(r, inner + .01 + .3 * level((floor(spoke) + .5) / 28.)) * step(.25, fract(spoke));
  c = mix(c, colour(tint + r * .8), burst * ray);

  vec2 cell = floor(p * 90.);
  float spark = random(cell + mod(floor(time * 30.), 997.));
  c += sparks * step(1. - .006 * speed * (.3 + bass + treble) * (1. - smoothstep(.1, .8, r)), spark) * (.5 + .5 * colour(tint + spark * 4000.));

  float ember = random(vec2(floor(uv.x * 70.), mod(floor(time * 24.), 997.)));
  float bed = step(uv.y, .03 + .16 * level(abs(uv.x - .5) * 1.6) * ember + .05 * bass);
  c = mix(c, vec3(1., .35 + .5 * ember, .12), flame * bed * (.4 + .6 * ember));

  float v = sin(p.x * 7. + time) + sin(p.y * 8. - time * 1.2) + sin((p.x + p.y) * 6. + time * .7)
          + sin(length(p + .3 * vec2(sin(time * .4), cos(time * .3))) * 14. - time * 2.);
  c = mix(c, colour(hue + v * .16 + time * .03) * (.35 + .5 * bass + .25 * mid), plasma * .3);

  gl_FragColor = vec4(min(c, 1.), 1.);
}`;

export const SHOW = `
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
