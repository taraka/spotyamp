// The player's windows: opening, scaling, dragging, docking and resizing.
import path from 'node:path';
import { app, BrowserWindow, screen } from 'electron';
import { dockedGroup, findSpot, followers, snapMove, snapResize } from './snap.js';

// macOS uses the app's own icon and ignores this.
const ICON = path.join(import.meta.dirname, '..', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const SNAP_DISTANCE = 12;
const MAX_SIZE = 1200;
// Sizes are in classic player pixels, before scaling.
const KINDS = {
  main: { page: 'index.html', title: 'Spotyamp', width: 275, height: 116, fixed: true },
  equaliser: { page: 'equaliser.html', title: 'Equaliser', width: 275, height: 116, fixed: true, sides: ['below', 'right', 'left'] },
  playlist: { page: 'playlist.html', title: 'Playlist', width: 275, height: 232, sides: ['below', 'right', 'left'] },
  library: { page: 'library.html', title: 'Media Library', width: 400, height: 348, sides: ['right', 'left', 'below'] },
  visualiser: { page: 'visualiser.html', title: 'Visualiser', width: 275, height: 232, sides: ['left', 'right', 'below'] },
};
const MIN = { width: 275, height: 116 };
const RENDERER = path.join(import.meta.dirname, '../renderer');

export class WindowManager {
  #windows = {}; // id -> BrowserWindow
  #rects = {}; // id -> where we put it, free of the OS's rounding
  #units = {}; // id -> unscaled { width, height }
  #pending = {}; // id -> messages waiting for the page to load
  #drag = null;
  #active = false; // whether one of our windows has the focus

  constructor({ settings, onChange }) {
    this.settings = settings;
    this.onChange = onChange;
    app.on('browser-window-focus', (_event, window) => this.#raise(window));
    app.on('browser-window-blur', () => setTimeout(() => {
      this.#active = Boolean(BrowserWindow.getFocusedWindow());
    }, 50));
  }

  get scale() { return this.settings.get('scale'); }
  get main() { return this.#windows.main; }
  get openIds() { return Object.keys(this.#windows).filter((id) => id !== 'main'); }
  get(id) { return this.#windows[id]; }
  isOpen(id) { return Boolean(this.#windows[id]); }
  idOf(webContents) {
    return Object.keys(this.#windows).find((id) => this.#windows[id].webContents === webContents);
  }

  ownsFrame(frame) {
    return Object.values(this.#windows).some((window) => window.webContents.mainFrame === frame);
  }

  simulateGesture(id) {
    return this.#windows[id].webContents.executeJavaScript('undefined', true);
  }

  // ---- Messages

  send(id, channel, data) {
    if (this.#pending[id]) this.#pending[id].push([channel, data]);
    else this.#windows[id]?.webContents.send(channel, data);
  }

  broadcast(channel, data) {
    // A page that is still loading asks for the current state itself.
    for (const id of Object.keys(this.#windows)) if (!this.#pending[id]) this.send(id, channel, data);
  }

  // Called by each page once it is listening and has drawn itself.
  ready(id) {
    const window = this.#windows[id];
    const messages = this.#pending[id] ?? [];
    delete this.#pending[id];
    if (!window.isVisible()) {
      if (id === 'main' || window.wantsFocus) window.show();
      else window.showInactive();
    }
    for (const [channel, data] of messages) this.send(id, channel, data);
  }

  // ---- Opening and closing

  openAll() {
    this.open('main');
    for (const id of Object.keys(KINDS)) if (this.#saved(id).open) this.open(id);
  }

  open(id, { focus = false } = {}) {
    const existing = this.#windows[id];
    if (existing) {
      if (focus) existing.focus();
      return;
    }
    const kind = KINDS[id];
    const saved = this.#saved(id);
    this.#units[id] = kind.fixed ? { width: kind.width, height: kind.height }
      : { width: saved.width ?? kind.width, height: saved.height ?? kind.height };
    const rect = this.#initialRect(id, saved);
    const window = new BrowserWindow({
      ...rect,
      frame: false,
      resizable: false,
      maximizable: false,
      minimizable: id === 'main',
      fullscreenable: id === 'visualiser',
      skipTaskbar: id !== 'main',
      roundedCorners: false,
      show: false,
      backgroundColor: '#1d1d2e',
      title: kind.title,
      icon: ICON,
      alwaysOnTop: this.settings.get('alwaysOnTop'),
      webPreferences: {
        preload: path.join(import.meta.dirname, 'preload.cjs'),
        sandbox: true,
        // Keep the clock and marquee running behind other windows.
        backgroundThrottling: id !== 'main',
      },
    });
    window.wantsFocus = focus;
    this.#windows[id] = window;
    this.#rects[id] = rect;
    this.#pending[id] = [];
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.webContents.on('did-finish-load', () => window.webContents.setZoomFactor(this.scale));
    window.on('closed', () => {
      delete this.#windows[id];
      delete this.#rects[id];
      delete this.#pending[id];
      // Quitting closes the main window too, along with any hidden ones.
      if (id === 'main') app.quit();
    });
    if (id === 'main') {
      window.on('minimize', () => this.openIds.forEach((other) => this.#windows[other].hide()));
      window.on('restore', () => this.openIds.forEach((other) => this.#windows[other].showInactive()));
    }
    window.loadFile(path.join(RENDERER, kind.page));
    if (id !== 'main') this.#save(id, { open: true });
    this.onChange();
  }

  close(id) {
    if (!this.isOpen(id)) return;
    this.#save(id, { open: false });
    const window = this.#windows[id];
    window.destroy();
    this.onChange();
    this.main?.focus();
  }

  toggle(id) {
    if (this.isOpen(id)) this.close(id);
    else this.open(id, { focus: true });
  }

  // Classic windows act as one program: focusing any brings all of them forward.
  #raise(focused) {
    if (!Object.values(this.#windows).includes(focused)) return;
    if (!this.#active) {
      for (const window of Object.values(this.#windows)) if (window !== focused && window.isVisible()) window.moveTop();
      focused.moveTop();
    }
    this.#active = true;
  }

  // ---- Positions

  #saved(id) { return this.settings.get('windows')[id] ?? {}; }

  #save(id, patch) {
    const windows = this.settings.get('windows');
    this.settings.set('windows', { ...windows, [id]: { ...windows[id], ...patch } });
  }

  #savePositions() {
    for (const [id, { x, y }] of Object.entries(this.#rects)) this.#save(id, { x, y, ...(KINDS[id].fixed ? {} : this.#units[id]) });
  }

  #size(id) {
    const { width, height } = this.#units[id];
    return { width: Math.round(width * this.scale), height: Math.round(height * this.scale) };
  }

  #initialRect(id, saved) {
    const size = this.#size(id);
    if (saved.x !== undefined) {
      const rect = { ...size, x: saved.x, y: saved.y };
      // Ignore positions on a monitor that is no longer connected.
      const visible = screen.getAllDisplays().some(({ workArea: a }) =>
        rect.x > a.x - rect.width + 50 && rect.x < a.x + a.width - 50
        && rect.y >= a.y - 5 && rect.y < a.y + a.height - 20);
      if (visible) return rect;
    }
    if (id === 'main') {
      const area = screen.getPrimaryDisplay().workArea;
      return {
        ...size,
        x: Math.round(area.x + (area.width - size.width) / 2),
        y: Math.round(area.y + Math.max(0, area.height - 3 * size.height) / 3),
      };
    }
    const { main, ...others } = this.#rects;
    const area = screen.getDisplayMatching(main).workArea;
    return findSpot(size, [main, ...Object.values(others)], area, KINDS[id].sides);
  }

  #apply(id, rect) {
    const window = this.#windows[id];
    const old = this.#rects[id];
    this.#rects[id] = rect;
    const resized = rect.width !== old.width || rect.height !== old.height;
    if (!resized && rect.x === old.x && rect.y === old.y) return;
    // Some platforms ignore size changes to a non-resizable window.
    if (resized) window.setResizable(true);
    window.setBounds(rect);
    if (resized) window.setResizable(false);
  }

  // Picks up moves made by the system, such as a disconnected monitor.
  #sync() {
    for (const [id, window] of Object.entries(this.#windows)) {
      const { x, y } = window.getBounds();
      const rect = this.#rects[id];
      if (Math.abs(x - rect.x) > 2 || Math.abs(y - rect.y) > 2) this.#rects[id] = { ...rect, x, y };
    }
  }

  // ---- Dragging. Pages report the pointer; positions are worked out from the
  // screen cursor here, because the page moves along with its window.

  startDrag(id, resize = false) {
    if (this.#windows[id].isFullScreen() || (resize && KINDS[id].fixed)) return;
    this.#sync();
    const rects = { ...this.#rects };
    this.#drag = {
      id, resize, rects,
      cursor: screen.getCursorScreenPoint(),
      // Dragging the main window takes everything docked to it along.
      ids: id === 'main' ? dockedGroup(id, rects) : [id],
    };
  }

  drag() {
    if (!this.#drag) return;
    const { id, resize, rects, cursor, ids } = this.#drag;
    const now = screen.getCursorScreenPoint();
    const dx = now.x - cursor.x;
    const dy = now.y - cursor.y;
    const areas = screen.getAllDisplays().map((d) => d.workArea);
    const others = (moving) => Object.keys(rects).filter((o) => !moving.includes(o)).map((o) => rects[o]);
    if (!resize) {
      const moved = ids.map((i) => ({ ...rects[i], x: rects[i].x + dx, y: rects[i].y + dy }));
      const snap = snapMove(moved, others(ids), areas, SNAP_DISTANCE);
      ids.forEach((i, n) => this.#apply(i, { ...moved[n], x: moved[n].x + snap.x, y: moved[n].y + snap.y }));
      return;
    }
    const start = rects[id];
    const rect = { ...start, width: start.width + dx, height: start.height + dy };
    const carried = [...followers(id, rects, 'x'), ...followers(id, rects, 'y')];
    const snap = snapResize(rect, others([id, ...carried]), areas, SNAP_DISTANCE);
    const units = {};
    for (const side of ['width', 'height']) {
      units[side] = Math.min(MAX_SIZE, Math.max(MIN[side], (rect[side] + snap[side]) / this.scale));
    }
    this.#resize(id, units, rects);
  }

  endDrag() {
    if (!this.#drag) return;
    this.#drag = null;
    this.#savePositions();
  }

  // Resizes from the given starting layout, pushing docked windows along.
  #resize(id, units, rects) {
    this.#units[id] = units;
    const rect = { ...rects[id], ...this.#size(id) };
    const shift = { x: rect.width - rects[id].width, y: rect.height - rects[id].height };
    const moved = {};
    for (const axis of ['x', 'y']) {
      for (const other of followers(id, rects, axis)) {
        moved[other] ??= { ...rects[other] };
        moved[other][axis] += shift[axis];
      }
    }
    this.#apply(id, rect);
    for (const [other, target] of Object.entries(moved)) this.#apply(other, target);
  }

  setMainHeight(height) {
    this.#sync();
    this.#resize('main', { width: KINDS.main.width, height }, { ...this.#rects });
    this.#savePositions();
  }

  setScale(scale) {
    this.#sync();
    const ratio = scale / this.scale;
    this.settings.set('scale', scale);
    const { main } = this.#rects;
    for (const [id, rect] of Object.entries(this.#rects)) {
      this.#windows[id].webContents.setZoomFactor(scale);
      this.#apply(id, {
        ...this.#size(id),
        x: Math.round(main.x + (rect.x - main.x) * ratio),
        y: Math.round(main.y + (rect.y - main.y) * ratio),
      });
    }
    this.#savePositions();
  }

  setAlwaysOnTop(on) {
    this.settings.set('alwaysOnTop', on);
    for (const window of Object.values(this.#windows)) window.setAlwaysOnTop(on);
  }

  toggleFullScreen(id) {
    const window = this.#windows[id];
    if (window.isFullScreen()) {
      window.setFullScreen(false);
      return;
    }
    const rect = this.#rects[id];
    window.setResizable(true);
    window.once('leave-full-screen', () => {
      window.setBounds(rect);
      window.setResizable(false);
      window.webContents.send('fullscreen', false);
    });
    window.setFullScreen(true);
    window.webContents.send('fullscreen', true);
  }
}
