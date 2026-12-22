import assert from 'node:assert/strict';
import test from 'node:test';
import { dockedGroup, findSpot, followers, snapMove, snapResize, touching } from '../src/main/snap.js';

const rect = (x, y, width = 100, height = 50) => ({ x, y, width, height });
const area = rect(0, 0, 1000, 800);

test('touching needs a shared edge, not just a corner', () => {
  assert.ok(touching(rect(0, 0), rect(100, 0)));
  assert.ok(touching(rect(0, 0), rect(40, 51)));
  assert.ok(!touching(rect(0, 0), rect(100, 50)));
  assert.ok(!touching(rect(0, 0), rect(110, 0)));
});

test('a docked group includes windows docked through others', () => {
  const rects = { main: rect(0, 0), playlist: rect(0, 50), library: rect(100, 60), apart: rect(500, 500) };
  assert.deepEqual(dockedGroup('main', rects), ['main', 'playlist', 'library']);
});

test('only windows on the moving edge follow a resize', () => {
  const rects = { main: rect(0, 0), playlist: rect(0, 50), under: rect(0, 100), library: rect(100, 0, 100, 150) };
  assert.deepEqual(followers('main', rects, 'y'), ['playlist', 'under']);
  assert.deepEqual(followers('main', rects, 'x'), ['library']);
});

test('moving snaps to windows and screen edges, but only when close', () => {
  assert.deepEqual(snapMove([rect(306, 207)], [rect(200, 200)], [area], 10), { x: -6, y: -7 });
  assert.deepEqual(snapMove([rect(330, 230)], [rect(200, 200)], [area], 10), { x: 0, y: 0 });
  assert.deepEqual(snapMove([rect(5, 744)], [], [area], 10), { x: -5, y: 6 });
  // Lined up with a window that is far away: no snap.
  assert.deepEqual(snapMove([rect(205, 600)], [rect(200, 200)], [area], 10), { x: 0, y: 0 });
});

test('resizing snaps the far corner', () => {
  assert.deepEqual(snapResize(rect(300, 0, 100, 145), [rect(0, 0, 100, 150)], [area], 10), { width: 0, height: 5 });
});

test('new windows dock to a free side that fits on screen', () => {
  const size = { width: 100, height: 50 };
  const sides = ['right', 'left', 'below'];
  assert.deepEqual(findSpot(size, [rect(300, 0)], area, sides), rect(400, 0));
  assert.deepEqual(findSpot(size, [rect(300, 0), rect(400, 0)], area, sides), rect(500, 0));
  assert.deepEqual(findSpot(size, [rect(900, 0)], area, sides), rect(800, 0));
  const small = rect(0, 0, 120, 60);
  assert.deepEqual(findSpot(size, [rect(10, 5)], small, sides), rect(20, 5));
});
