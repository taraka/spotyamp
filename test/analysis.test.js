import assert from 'node:assert/strict';
import test from 'node:test';
import { EFFECTS, PARAMS, WARP, SHOW } from '../src/renderer/effects.js';
import { Analysis } from '../src/renderer/analysis.js';

const BIN_HZ = 48_000 / 2048;
// A spectrum that is `floor` dB everywhere except for the given [low, high, dB] bands.
const spectrum = (floor, ...bands) => Float32Array.from({ length: 1024 }, (_, i) => {
  const band = bands.find(([low, high]) => i * BIN_HZ >= low && i * BIN_HZ <= high);
  return band ? band[2] : floor;
});
const quiet = spectrum(-80, [30, 12_000, -60]);
const kick = spectrum(-80, [30, 150, -25], [150, 12_000, -60]);

function play(offset = 0) {
  const a = new Analysis(19);
  const shift = (s) => s.map((db) => db + offset);
  for (let i = 0; i < 200; i++) a.update(shift(quiet), BIN_HZ, 16);
  a.update(shift(kick), BIN_HZ, 16);
  return a;
}

test('a kick drum moves the bass and the left-hand bars only', () => {
  const a = play();
  assert.equal(a.bass, 1);
  assert.ok(a.mid < 0.5 && a.treble < 0.5);
  assert.ok(a.bars[0] > 0.9 && a.bars[10] < 0.5);
  for (let i = 0; i < 60; i++) a.update(quiet, BIN_HZ, 16);
  assert.ok(a.bass < 0.4, 'and settles back to its resting level');
});

test('the volume setting makes no difference', () => {
  const [loud, soft] = [play(), play(-20)];
  assert.ok(Math.abs(loud.bass - soft.bass) < 1e-6);
  loud.bars.forEach((bar, i) => assert.ok(Math.abs(bar - soft.bars[i]) < 1e-4));
});

test('silence is noticed, including true digital silence', () => {
  const a = play();
  const silence = new Float32Array(1024).fill(-Infinity);
  for (let i = 0; i < 10; i++) a.update(silence, BIN_HZ, 100);
  assert.equal(a.silentMs, 1000);
  assert.deepEqual([a.bass, a.mid, a.treble, ...a.bars], new Array(22).fill(0));
  a.update(kick, BIN_HZ, 16);
  assert.equal(a.silentMs, 0);
});

test('effects are complete and only set what the shaders use', () => {
  assert.equal(new Set(EFFECTS.map((e) => e.name)).size, EFFECTS.length);
  for (const { name, ...params } of EFFECTS) {
    assert.deepEqual(Object.keys(params).sort(), [...PARAMS].sort(), name);
    assert.ok(Object.values(params).every(Number.isFinite), name);
  }
  for (const param of PARAMS) assert.match(WARP + SHOW, new RegExp(`uniform float [^;]*\\b${param}\\b`));
});
