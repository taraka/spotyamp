// Geometry for docking windows. Rectangles are { x, y, width, height }.
const TOLERANCE = 2; // screen scaling can leave docked windows a pixel or two apart

const AXES = [['x', 'width'], ['y', 'height']];
const end = (r, [pos, size]) => r[pos] + r[size];

// How far two rectangles overlap along an axis; negative when apart.
const overlap = (a, b, axis) =>
  Math.min(end(a, axis), end(b, axis)) - Math.max(a[axis[0]], b[axis[0]]);

const near = (a, b) => Math.abs(a - b) <= TOLERANCE;

export function touching(a, b) {
  return AXES.some((axis, i) =>
    (near(end(a, axis), b[axis[0]]) || near(end(b, axis), a[axis[0]]))
    && overlap(a, b, AXES[1 - i]) > TOLERANCE);
}

function closure(start, ids, linked) {
  const found = [start];
  for (const id of found) {
    for (const other of ids) if (!found.includes(other) && linked(id, other)) found.push(other);
  }
  return found;
}

// The window and everything docked to it, directly or through others.
export function dockedGroup(id, rects) {
  return closure(id, Object.keys(rects), (a, b) => touching(rects[a], rects[b]));
}

// Windows docked to the bottom (or right) edge, which must move when it does.
export function followers(id, rects, axisName) {
  const i = axisName === 'x' ? 0 : 1;
  return closure(id, Object.keys(rects), (a, b) =>
    near(end(rects[a], AXES[i]), rects[b][AXES[i][0]])
    && overlap(rects[a], rects[b], AXES[1 - i]) > TOLERANCE).slice(1);
}

function closest(deltas, threshold) {
  let best = null;
  for (const d of deltas) {
    if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) best = d;
  }
  return best ?? 0;
}

// The nudge that docks the moving windows to fixed ones or to screen edges.
export function snapMove(moving, fixed, areas, threshold) {
  const [x, y] = AXES.map((axis, i) => {
    const across = AXES[1 - i];
    const deltas = [];
    for (const m of moving) {
      for (const f of fixed) {
        if (overlap(m, f, across) < -threshold) continue;
        const [m0, m1, f0, f1] = [m[axis[0]], end(m, axis), f[axis[0]], end(f, axis)];
        deltas.push(f0 - m1, f1 - m0, f0 - m0, f1 - m1);
      }
      for (const a of areas) {
        if (overlap(m, a, across) > 0) deltas.push(a[axis[0]] - m[axis[0]], end(a, axis) - end(m, axis));
      }
    }
    return closest(deltas, threshold);
  });
  return { x, y };
}

// The nudge for the bottom right corner of a window that is being resized.
export function snapResize(rect, fixed, areas, threshold) {
  const [width, height] = AXES.map((axis) => {
    const edges = [...fixed.flatMap((f) => [f[axis[0]], end(f, axis)]), ...areas.map((a) => end(a, axis))];
    return closest(edges.map((edge) => edge - end(rect, axis)), threshold);
  });
  return { width, height };
}

const contains = (area, r) => AXES.every((axis) => r[axis[0]] >= area[axis[0]] && end(r, axis) <= end(area, axis));
const collides = (a, b) => AXES.every((axis) => overlap(a, b, axis) > 0);

// Finds a free docked spot for a new window, trying `sides` in order against
// each window in turn, and otherwise keeps it on screen.
export function findSpot(size, others, area, sides) {
  const spots = {
    below: (o) => ({ x: o.x, y: o.y + o.height }),
    right: (o) => ({ x: o.x + o.width, y: o.y }),
    left: (o) => ({ x: o.x - size.width, y: o.y }),
    above: (o) => ({ x: o.x, y: o.y - size.height }),
  };
  for (const side of sides) {
    for (const other of others) {
      const rect = { ...size, ...spots[side](other) };
      if (contains(area, rect) && !others.some((o) => collides(rect, o))) return rect;
    }
  }
  const wanted = spots[sides[0]](others[0]);
  return {
    ...size,
    x: Math.max(area.x, Math.min(wanted.x, area.x + area.width - size.width)),
    y: Math.max(area.y, Math.min(wanted.y, area.y + area.height - size.height)),
  };
}
