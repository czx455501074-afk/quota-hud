'use strict';
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, shell, dialog, desktopCapturer } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const store = require('./settings');
const { Collector } = require('./collector');
const { CheckinService } = require('./checkin');
const logger = require('./logger');
const os = require('node:os');

// Portable build: keep config/cache next to the exe instead of %APPDATA%.
if (process.env.PORTABLE_EXECUTABLE_DIR) {
  try {
    app.setPath('userData', path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'data'));
    app.setPath('logs', path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'data', 'logs'));
  } catch {}
}

process.on('uncaughtException', (e) => {
  logger.error('process', 'uncaughtException', e && e.stack ? e.stack : e);
});
process.on('unhandledRejection', (e) => {
  logger.error('process', 'unhandledRejection', e && e.stack ? e.stack : e);
});
logger.init();

const APP_ID = 'com.quotahud.app';
// Portable launcher keeps a stable path; process.execPath is the throwaway temp payload.
const AUTOSTART_PATH = (() => {
  const raw = process.env.PORTABLE_EXECUTABLE_FILE;
  if (!raw) return process.execPath;
  return path.isAbsolute(raw) ? path.normalize(raw) : path.join(process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(raw), raw);
})();
// DWM acrylic only exists on Windows 11 22H2+; on Win10 it renders white/black.
const WIN_BUILD = process.platform === 'win32' ? (Number(os.release().split('.')[2]) || 0) : 0;
const HAS_MATERIAL = WIN_BUILD >= 22621;
let settings = store.load();
let mainWin = null;
let settingsWin = null;
let tray = null;
let collector = null;
let checkin = null;
let lastState = null;
let boundsTimer = null;
let lastUserResize = 0;
let quitting = false;
let snapTimer = null;
let snapAnim = null;
let snapAnimating = false;
const shapeTimers = new WeakMap();
const shapeKeys = new WeakMap();
let appliedOpacity = null;
let appliedTop = null;
let appliedMaterial = null;
let appliedSettingsMaterial = null;
let backdropTimer = null;
let backdropDebounce = null;
let backdropBusy = false;
let lastBackdrop = null;
let lastContentProtection = null;
let movedCount = 0;
let snapCount = 0;
let dockEdge = null;
let dockRevealed = false;
let dockPoll = null;
let suppressMoveUntil = 0;
const dockTrace = [];
function traceDock(ev, extra) {
  try {
    const b = mainWin && !mainWin.isDestroyed() ? mainWin.getBounds() : null;
    dockTrace.push({ t: Date.now() % 100000, ev, b, c: screen.getCursorScreenPoint(), extra: extra || null });
    if (dockTrace.length > 80) dockTrace.shift();
  } catch {}
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { app.exit(0); }

// Cross-copy single instance. The Electron lock above is scoped to userData, so a
// second copy with a different data dir (portable next to its exe vs installed in
// %APPDATA%) would still start. This lock lives in %APPDATA%/QuotaHUD and covers
// every packaged copy. Dev runs (electron .) and QHUD_ALLOW_MULTI=1 are exempt.
let instanceLockPath = null;
function acquireGlobalInstanceLock() {
  if (!app.isPackaged) return true;
  if (process.env.QHUD_ALLOW_MULTI === '1') return true;
  try {
    const dir = path.join(app.getPath('appData'), 'QuotaHUD');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'instance.lock');
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const fd = fs.openSync(file, 'wx');
        fs.writeSync(fd, String(process.pid));
        fs.closeSync(fd);
        instanceLockPath = file;
        return true;
      } catch (e) {
        if (e.code !== 'EEXIST') return true;
        let pid = 0;
        try { pid = Number(fs.readFileSync(file, 'utf8').trim()) || 0; } catch {}
        let alive = false;
        if (pid && pid !== process.pid) { try { process.kill(pid, 0); alive = true; } catch {} }
        if (alive) return false;
        try { fs.unlinkSync(file); } catch {}
      }
    }
    return false;
  } catch { return true; }
}
function releaseGlobalInstanceLock() {
  if (!instanceLockPath) return;
  try {
    const pid = Number(fs.readFileSync(instanceLockPath, 'utf8').trim()) || 0;
    if (pid === process.pid) fs.unlinkSync(instanceLockPath);
  } catch {}
  instanceLockPath = null;
}
if (gotLock && !acquireGlobalInstanceLock()) {
  logger.info('app', 'another copy is already running, exiting');
  app.exit(0);
}
process.on('exit', releaseGlobalInstanceLock);

function send(win, channel, payload) {
  if (win && !win.isDestroyed()) { try { win.webContents.send(channel, payload); } catch {} }
}
function broadcast(channel, payload) {
  send(mainWin, channel, payload);
  send(settingsWin, channel, payload);
}

// Rounded window region: transparent windows keep a rectangular acrylic layer,
// so the square corners show through unless the OS region itself is rounded.
function roundedRegion(width, height, radius) {
  const r = Math.max(0, Math.min(radius, Math.floor(width / 2), Math.floor(height / 2)));
  if (r < 2) return [{ x: 0, y: 0, width, height }];
  const rows = [];
  const step = 1;
  for (let y = 0; y < height; y += step) {
    const h = Math.min(step, height - y);
    let inset = 0;
    if (y < r) {
      const dy = r - y - 0.5;
      inset = r - Math.sqrt(Math.max(0, r * r - dy * dy));
    } else if (y >= height - r) {
      const dy = y + h / 2 - (height - r);
      inset = r - Math.sqrt(Math.max(0, r * r - dy * dy));
    }
    const ix = Math.round(inset);
    rows.push({ x: ix, y, width: Math.max(1, width - ix * 2), height: h });
  }
  return rows;
}

function applyWindowShape(win) {
  if (!win || win.isDestroyed() || process.platform !== 'win32') return;
  try {
    // The OS region is a 1-bit mask and its edge is stair-stepped. With the
    // built-in CSS glass there is no rectangular acrylic layer to clip, so let
    // CSS border-radius draw an antialiased corner instead.
    // Do not call setShape([]) here: on Windows it resets the window to an opaque
    // white surface and the transparent corners become a gray rectangular fringe.
    // With acrylic off, CSS border-radius alone gives a clean antialiased corner.
    if (!(settings?.appearance?.acrylic && HAS_MATERIAL)) { shapeKeys.delete(win); return; }
    const b = win.getBounds();
    const radius = Math.max(0, Math.min(28, Number(settings?.appearance?.radius) || 18));
    const key = b.width + 'x' + b.height + ':' + radius;
    if (shapeKeys.get(win) === key) return;
    shapeKeys.set(win, key);
    logger.debug('window', 'setShape', { size: key, rows: b.height });
    win.setShape(roundedRegion(b.width, b.height, radius));
  } catch (e) {
    logger.error('window', 'setShape failed', e && e.stack ? e.stack : e);
  }
}

function scheduleShape(win) {
  if (!win || win.isDestroyed()) return;
  clearTimeout(shapeTimers.get(win));
  shapeTimers.set(win, setTimeout(() => {
    shapeTimers.delete(win);
    applyWindowShape(win);
  }, 140));
}

function clampToScreen(b) {
  const displays = screen.getAllDisplays();
  const visible = displays.some((d) => {
    const wa = d.workArea;
    const w = Math.min(b.x + b.width, wa.x + wa.width) - Math.max(b.x, wa.x);
    const h = Math.min(b.y + b.height, wa.y + wa.height) - Math.max(b.y, wa.y);
    return w >= 120 && h >= 80;
  });
  if (visible) return b;
  const wa = screen.getPrimaryDisplay().workArea;
  return { ...b, x: wa.x + wa.width - b.width - 24, y: wa.y + 24 };
}

function createMainWindow() {
  const saved = settings.behavior.window || {};
  const w = Number(saved.width) || 560;
  const h = Number(saved.height) || 780;
  const opts = {
    width: w, height: h,
    minWidth: 420, minHeight: 380,
    frame: false, transparent: true, backgroundColor: '#00000000',
    hasShadow: false, thickFrame: false, resizable: true, maximizable: false, fullscreenable: false,
    skipTaskbar: true, show: false,
    title: 'Quota HUD',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true, nodeIntegration: false, spellcheck: false,
      backgroundThrottling: false,
    },
  };
  if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
    const b = clampToScreen({ x: saved.x, y: saved.y, width: w, height: h });
    opts.x = b.x;
    opts.y = b.y;
  }
  mainWin = new BrowserWindow(opts);
  appliedOpacity = null;
  appliedTop = null;
  appliedMaterial = null;
  lastContentProtection = null;
  mainWin.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWin.once('ready-to-show', async () => {
    applyWindowSettings();
    if (!settings.appearance.contentProtection) await captureBackdrop({ hidden: true });
    if (!settings.behavior.startMinimized) mainWin.show();
    applyWindowShape(mainWin);
    if (settings.appearance.contentProtection) startBackdrop();
  });
  const onWindowMove = () => {
    movedCount++;
    if (snapAnimating || Date.now() < suppressMoveUntil) return;
    if (dockEdge) undock(); // user grabbed a docked window: release the old edge before re-detecting
    scheduleBoundsSave();
    clearTimeout(snapTimer);
    snapTimer = setTimeout(() => handleMoveEnd(), 220);
  };
  mainWin.on('move', onWindowMove);
  mainWin.on('moved', onWindowMove);
  mainWin.on('resized', () => { scheduleBoundsSave(); scheduleShape(mainWin); });
  mainWin.on('will-resize', () => { lastUserResize = Date.now(); });
  mainWin.on('close', (e) => {
    if (!quitting && settings.behavior.closeToTray) { e.preventDefault(); mainWin.hide(); }
  });
  mainWin.on('show', () => { if (settings.appearance.contentProtection) startBackdrop(); });
  mainWin.on('hide', stopBackdrop);
  mainWin.on('closed', () => { stopBackdrop(); mainWin = null; });
  mainWin.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

function scheduleBoundsSave() {
  clearTimeout(boundsTimer);
  boundsTimer = setTimeout(() => {
    if (!mainWin || mainWin.isDestroyed()) return;
    if (dockEdge) return; // never persist the tucked-away position
    const b = mainWin.getBounds();
    store.patch({ behavior: { window: b } });
    settings = store.get();
  }, 400);
}

function snapToEdges() {
  if (!mainWin || mainWin.isDestroyed() || snapAnimating) return;
  const b = mainWin.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  const margin = 8;
  const threshold = 30;
  let x = b.x;
  let y = b.y;
  if (Math.abs(b.x - wa.x) <= threshold) x = wa.x + margin;
  else if (Math.abs(b.x + b.width - (wa.x + wa.width)) <= threshold) x = wa.x + wa.width - b.width - margin;
  if (Math.abs(b.y - wa.y) <= threshold) y = wa.y + margin;
  else if (Math.abs(b.y + b.height - (wa.y + wa.height)) <= threshold) y = wa.y + wa.height - b.height - margin;
  if (x === b.x && y === b.y) return;
  snapCount++;
  const from = { x: b.x, y: b.y };
  const to = { x, y };
  const t0 = Date.now();
  const dur = 220;
  snapAnimating = true;
  clearInterval(snapAnim);
  snapAnim = setInterval(() => {
    if (!mainWin || mainWin.isDestroyed()) { clearInterval(snapAnim); snapAnim = null; snapAnimating = false; return; }
    const k = Math.min(1, (Date.now() - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    mainWin.setBounds({
      x: Math.round(from.x + (to.x - from.x) * e),
      y: Math.round(from.y + (to.y - from.y) * e),
      width: b.width, height: b.height,
    }, false);
    if (k >= 1) {
      clearInterval(snapAnim); snapAnim = null; snapAnimating = false;
      store.patch({ behavior: { window: mainWin.getBounds() } });
      settings = store.get();
    }
  }, 16);
}


// ---- Edge auto-hide docking -------------------------------------------------
// Dragging the window to a screen edge tucks it away leaving only a thin strip;
// hovering the strip slides it back out, leaving the window retracts again.
function edgeDockEnabled() { return settings.behavior.edgeDock !== false; }
function dockPeek() { return Math.max(4, Math.min(24, Number(settings.behavior.edgeDockPeek) || 8)); }

function detectEdge() {
  if (!mainWin || mainWin.isDestroyed()) return null;
  const b = mainWin.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  // Positive score = window is within T px of that edge OR has crossed it.
  // Using a signed score (instead of |distance|) keeps docking working when the
  // drag overshoots the edge, which previously pushed the window "past" it.
  const T = 44;
  const score = {
    left: wa.x + T - b.x,
    right: b.x + b.width - (wa.x + wa.width - T),
    top: wa.y + T - b.y,
    bottom: b.y + b.height - (wa.y + wa.height - T),
  };
  let edge = null, best = 0;
  for (const k of ['left', 'right', 'top', 'bottom']) {
    if (score[k] > best) { best = score[k]; edge = k; }
  }
  return edge ? { edge, wa } : null;
}

function dockTargetRect(b, edge, wa) {
  const peek = dockPeek();
  if (edge === 'left') return { x: wa.x - b.width + peek, y: b.y };
  if (edge === 'right') return { x: wa.x + wa.width - peek, y: b.y };
  if (edge === 'top') return { x: b.x, y: wa.y - b.height + peek };
  return { x: b.x, y: wa.y + wa.height - peek };
}

function revealRect(b, edge, wa) {
  const m = 8;
  if (edge === 'left') return { x: wa.x + m, y: b.y };
  if (edge === 'right') return { x: wa.x + wa.width - b.width - m, y: b.y };
  if (edge === 'top') return { x: b.x, y: wa.y + m };
  return { x: b.x, y: wa.y + wa.height - b.height - m };
}

function animateTo(to, dur = 240, done) {
  if (!mainWin || mainWin.isDestroyed()) return;
  const from = mainWin.getBounds();
  if (Math.abs(from.x - to.x) < 1 && Math.abs(from.y - to.y) < 1) { if (done) done(); return; }
  snapAnimating = true;
  clearInterval(snapAnim);
  const t0 = Date.now();
  snapAnim = setInterval(() => {
    if (!mainWin || mainWin.isDestroyed()) {
      clearInterval(snapAnim); snapAnim = null; snapAnimating = false; return;
    }
    const k = Math.min(1, (Date.now() - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    mainWin.setBounds({
      x: Math.round(from.x + (to.x - from.x) * e),
      y: Math.round(from.y + (to.y - from.y) * e),
      width: from.width, height: from.height,
    }, false);
    if (k >= 1) {
      clearInterval(snapAnim); snapAnim = null; snapAnimating = false;
      suppressMoveUntil = Date.now() + 260;
      if (done) done();
    }
  }, 16);
}

function handleMoveEnd() {
  traceDock('moveEnd');
  if (!mainWin || mainWin.isDestroyed()) return;
  if (snapAnimating) { clearTimeout(snapTimer); snapTimer = setTimeout(handleMoveEnd, 90); return; }
  if (!edgeDockEnabled()) { snapToEdges(); return; }
  const hit = detectEdge();
  if (!hit) { undock(); return; }
  if (dockRevealed) {
    const c = screen.getCursorScreenPoint();
    const b = mainWin.getBounds();
    const inside = c.x >= b.x && c.x <= b.x + b.width && c.y >= b.y && c.y <= b.y + b.height;
    if (inside) return; // keep it out while the pointer is on it
  }
  dockTo(hit.edge, hit.wa);
}

function dockTo(edge, wa) {
  if (!mainWin || mainWin.isDestroyed()) return;
  const b = mainWin.getBounds();
  traceDock('dockTo', edge);
  dockEdge = edge;
  dockRevealed = false;
  snapCount++;
  animateTo(dockTargetRect(b, edge, wa), 280);
  scheduleBackdrop(320);
  startDockPoll();
  send(mainWin, 'hud:dock', { edge, revealed: false });
}

function undock() {
  const had = dockEdge;
  dockEdge = null;
  dockRevealed = false;
  stopDockPoll();
  if (had) send(mainWin, 'hud:dock', { edge: null, revealed: false });
}

function stopDockPoll() {
  if (dockPoll) { clearInterval(dockPoll); dockPoll = null; }
}

function startDockPoll() {
  stopDockPoll();
  let outsideSince = 0;
  dockPoll = setInterval(() => {
    if (!mainWin || mainWin.isDestroyed()) { stopDockPoll(); return; }
    if (!dockEdge) { stopDockPoll(); return; }
    if (snapAnimating) return;
    const b = mainWin.getBounds();
    const wa = screen.getDisplayMatching(b).workArea;
    const c = screen.getCursorScreenPoint();
    const peek = dockPeek();
    if (!dockRevealed) {
      const strip = 18;
      let hit = false;
      if (dockEdge === 'left') hit = c.x <= wa.x + peek + strip && c.y >= b.y && c.y <= b.y + b.height;
      else if (dockEdge === 'right') hit = c.x >= wa.x + wa.width - peek - strip && c.y >= b.y && c.y <= b.y + b.height;
      else if (dockEdge === 'top') hit = c.y <= wa.y + peek + strip && c.x >= b.x && c.x <= b.x + b.width;
      else hit = c.y >= wa.y + wa.height - peek - strip && c.x >= b.x && c.x <= b.x + b.width;
      if (hit) {
        traceDock('reveal', dockEdge);
        dockRevealed = true;
        animateTo(revealRect(b, dockEdge, wa), 220);
        scheduleBackdrop(260);
        send(mainWin, 'hud:dock', { edge: dockEdge, revealed: true });
      }
    } else {
      const pad = 10;
      const inside = c.x >= b.x - pad && c.x <= b.x + b.width + pad && c.y >= b.y - pad && c.y <= b.y + b.height + pad;
      if (inside) outsideSince = 0;
      else {
        if (!outsideSince) outsideSince = Date.now();
        if (Date.now() - outsideSince > 120) {
          traceDock('retract', dockEdge);
          outsideSince = 0;
          dockRevealed = false;
          animateTo(dockTargetRect(b, dockEdge, wa), 220);
          scheduleBackdrop(260);
          send(mainWin, 'hud:dock', { edge: dockEdge, revealed: false });
        }
      }
    }
  }, 50);
}

function stopBackdrop() {
  if (backdropTimer) clearInterval(backdropTimer);
  backdropTimer = null;
  if (backdropDebounce) clearTimeout(backdropDebounce);
  backdropDebounce = null;
}

function scheduleBackdrop(delay = 140) {
  if (backdropDebounce) clearTimeout(backdropDebounce);
  backdropDebounce = setTimeout(() => { backdropDebounce = null; captureBackdrop(); }, delay);
}

async function captureBackdrop({ hidden = false } = {}) {
  if (backdropBusy || !mainWin || mainWin.isDestroyed()) return;
  if (!hidden && !mainWin.isVisible()) return;
  if (!hidden && !settings.appearance.contentProtection) return; // never capture the visible HUD into its own backdrop
  if (dockEdge && !dockRevealed) return; // fully tucked away, nothing visible to blur
  backdropBusy = true;
  try {
    const b = mainWin.getBounds();
    const display = screen.getDisplayMatching(b);
    const db = display.bounds;
    const down = 3;
    const thumbW = Math.max(320, Math.round(db.width / down));
    const thumbH = Math.max(200, Math.round(db.height / down));
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: thumbW, height: thumbH } });
    const src = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
    if (!src || !mainWin || mainWin.isDestroyed()) return;
    const img = src.thumbnail;
    const size = img.getSize();
    if (!size.width || !size.height) return;
    const sx = size.width / db.width;
    const sy = size.height / db.height;
    let x = Math.round((b.x - db.x) * sx);
    let y = Math.round((b.y - db.y) * sy);
    let w = Math.round(b.width * sx);
    let h = Math.round(b.height * sy);
    x = Math.max(0, Math.min(size.width - 2, x));
    y = Math.max(0, Math.min(size.height - 2, y));
    w = Math.max(2, Math.min(w, size.width - x));
    h = Math.max(2, Math.min(h, size.height - y));
    const cropped = img.crop({ x, y, width: w, height: h });
    const url = cropped.toDataURL();
    lastBackdrop = { url, width: w, height: h, at: Date.now() };
    send(mainWin, 'hud:backdrop', lastBackdrop);
  } catch (e) {
  } finally {
    backdropBusy = false;
  }
}

function startBackdrop() {
  stopBackdrop();
  if (!mainWin || mainWin.isDestroyed()) return;
  if (!settings.appearance.contentProtection) return;
  backdropTimer = setInterval(captureBackdrop, 900);
  captureBackdrop();
}

function applyWindowSettings() {
  try {
    const a = settings.appearance, b = settings.behavior;
    if (mainWin && !mainWin.isDestroyed()) {
      const opacity = Math.max(0.35, Math.min(1, Number(b.opacity) || 1));
      if (appliedOpacity !== opacity) {
        try { mainWin.setOpacity(opacity); appliedOpacity = opacity; }
        catch (e) { logger.warn('window', 'setOpacity failed', e && e.message); }
      }
      const top = !!b.alwaysOnTop;
      if (appliedTop !== top) {
        try { mainWin.setAlwaysOnTop(top, 'pop-up-menu'); appliedTop = top; }
        catch (e) { logger.warn('window', 'setAlwaysOnTop failed', e && e.message); }
      }
      if (lastContentProtection !== !!a.contentProtection) {
        lastContentProtection = !!a.contentProtection;
        try { mainWin.setContentProtection(!!a.contentProtection); }
        catch (e) { logger.warn('window', 'setContentProtection failed', e && e.message); }
        if (a.contentProtection) startBackdrop(); else stopBackdrop();
      }
      const wantMaterial = !!(a.acrylic && HAS_MATERIAL);
      if (appliedMaterial !== wantMaterial) {
        try { mainWin.setBackgroundMaterial(wantMaterial ? 'acrylic' : 'none'); appliedMaterial = wantMaterial; }
        catch (e) { logger.warn('window', 'setBackgroundMaterial failed', e && e.message); }
      }
      scheduleShape(mainWin);
    }
    if (settingsWin && !settingsWin.isDestroyed()) {
      const wantMaterial = !!(a.acrylic && HAS_MATERIAL);
      if (appliedSettingsMaterial !== wantMaterial) {
        try { settingsWin.setBackgroundMaterial(wantMaterial ? 'acrylic' : 'none'); appliedSettingsMaterial = wantMaterial; }
        catch (e) { logger.warn('window', 'settings setBackgroundMaterial failed', e && e.message); }
      }
      scheduleShape(settingsWin);
    }
    logger.debug('window', 'applyWindowSettings', {
      opacity: appliedOpacity, top: appliedTop, material: appliedMaterial,
      acrylic: !!a.acrylic, radius: a.radius,
    });
  } catch (e) {
    logger.error('window', 'applyWindowSettings failed', e && e.stack ? e.stack : e);
  }
}

function createSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.moveTop(); settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 760, height: 820, minWidth: 620, minHeight: 560,
    frame: false, transparent: true, backgroundColor: '#00000000',
    hasShadow: false, thickFrame: false, resizable: true, maximizable: false, fullscreenable: false, show: false, skipTaskbar: true,
    title: 'Quota HUD 设置',
    parent: mainWin || undefined,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true, nodeIntegration: false,
    },
  });
  settingsWin.loadFile(path.join(__dirname, '..', 'renderer', 'settings.html'));
  settingsWin.once('ready-to-show', () => {
    const wantMat = !!(HAS_MATERIAL && settings.appearance.acrylic);
    try { settingsWin.setBackgroundMaterial(wantMat ? 'acrylic' : 'none'); appliedSettingsMaterial = wantMat; } catch (e) { logger.warn('window', 'settings initial material failed', e && e.message); }
    try { settingsWin.setAlwaysOnTop(true, 'pop-up-menu'); } catch {}
    settingsWin.show();
    settingsWin.moveTop();
    settingsWin.focus();
    applyWindowShape(settingsWin);
  });
  settingsWin.on('resized', () => scheduleShape(settingsWin));
  settingsWin.on('closed', () => { settingsWin = null; appliedSettingsMaterial = null; });
  settingsWin.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

function buildTray() {
  const iconCandidates = [
    path.join(process.resourcesPath || '', 'tray.png'),
    path.join(process.resourcesPath || '', 'build', 'tray.png'),
    path.join(__dirname, '..', '..', 'build', 'tray.png'),
  ];
  let img = nativeImage.createEmpty();
  for (const p of iconCandidates) { if (p && fs.existsSync(p)) { img = nativeImage.createFromPath(p); if (!img.isEmpty()) break; } }
  if (img.isEmpty()) return;
  tray = new Tray(img.resize({ width: 16, height: 16 }));
  tray.setToolTip('Quota HUD');
  const menu = Menu.buildFromTemplate([
    { label: '显示 / 隐藏', click: toggleWindow },
    { label: '立即刷新', click: () => collector && collector.run('manual') },
    { label: '立即签到', click: () => checkin && checkin.run('manual') },
    { label: '设置…', click: createSettingsWindow },
    { label: '打开日志文件夹', click: () => { shell.openPath(logger.dir()); } },
    { type: 'separator' },
    { label: '开机自启', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: (i) => { app.setLoginItemSettings({ openAtLogin: i.checked, path: AUTOSTART_PATH }); } },
    { type: 'separator' },
    { label: '退出', click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', toggleWindow);
  tray.on('double-click', toggleWindow);
}

function toggleWindow() {
  if (!mainWin) return createMainWindow();
  if (mainWin.isVisible()) mainWin.hide(); else { mainWin.show(); mainWin.focus(); }
}

function registerIpc() {
  ipcMain.handle('hud:init', () => ({ settings: store.get(), state: lastState, backdrop: lastBackdrop }));
  ipcMain.handle('hud:backdrop:get', () => lastBackdrop);
  ipcMain.handle('hud:refresh', () => { collector && collector.run('manual'); return true; });
  ipcMain.handle('hud:checkin:run', (_e, only) => checkin ? checkin.run('manual', only) : null);
  ipcMain.handle('hud:checkin:status', () => checkin ? checkin.status() : null);
  ipcMain.handle('hud:settings:get', () => store.get());
  ipcMain.on('hud:log', (_e, payload) => {
    const p = payload || {};
    const level = ['debug', 'info', 'warn', 'error'].includes(p.level) ? p.level : 'info';
    logger.write(level, String(p.scope || 'renderer').slice(0, 40), String(p.message || '').slice(0, 4000), p.extra);
  });
  ipcMain.handle('hud:logs:path', () => logger.path());
  ipcMain.handle('hud:logs:info', () => ({
    path: logger.path(), dir: logger.dir(), crashes: logger.crashes(), lastCrash: logger.lastCrash(),
  }));
  ipcMain.handle('hud:logs:open', async () => {
    const dir = logger.dir();
    try { await shell.openPath(dir); } catch (e) { logger.error('logs', 'open failed', e && e.message); }
    return dir;
  });
  ipcMain.handle('hud:settings:patch', (_e, p) => {
    const patch = p || {};
    try {
      const before = store.get().behavior.refreshSeconds;
      const prevAuto = store.get().behavior.autostart;
      logger.info('settings', 'patch', {
        keys: Object.keys(patch),
        appearance: patch.appearance || null,
        behavior: patch.behavior || null,
        sourceKeys: patch.sources ? Object.keys(patch.sources) : null,
      });
      settings = store.patch(patch);
      applyWindowSettings();
      if (!edgeDockEnabled() && dockEdge) undock();
      if (prevAuto !== settings.behavior.autostart) {
        try { app.setLoginItemSettings({ openAtLogin: !!settings.behavior.autostart, path: AUTOSTART_PATH }); } catch {}
      }
      broadcast('hud:settings', settings);
      if (collector && before !== settings.behavior.refreshSeconds) collector.reschedule();
      return settings;
    } catch (e) {
      logger.error('settings', 'patch failed', e && e.stack ? e.stack : e);
      return settings || store.get();
    }
  });
  ipcMain.handle('hud:settings:reset', () => {
    try {
      logger.info('settings', 'reset');
      settings = store.reset();
      appliedOpacity = null;
      appliedTop = null;
      appliedMaterial = null;
      appliedSettingsMaterial = null;
      applyWindowSettings();
      broadcast('hud:settings', settings);
      if (collector) collector.reschedule();
      return settings;
    } catch (e) {
      logger.error('settings', 'reset failed', e && e.stack ? e.stack : e);
      return settings;
    }
  });
  ipcMain.handle('hud:settings:open', () => { createSettingsWindow(); return true; });
  ipcMain.handle('hud:window', (_e, action) => {
    if (!mainWin) return false;
    if (action === 'hide') mainWin.hide();
    else if (action === 'minimize') mainWin.minimize();
    else if (action === 'close') { if (settings.behavior.closeToTray) mainWin.hide(); else { quitting = true; app.quit(); } }
    else if (action === 'pin') { settings = store.patch({ behavior: { alwaysOnTop: !settings.behavior.alwaysOnTop } }); applyWindowSettings(); broadcast('hud:settings', settings); return settings.behavior.alwaysOnTop; }
    return true;
  });
  ipcMain.handle('hud:autosize', (_e, height) => {
    if (dockEdge) return false; // never resize/yank a tucked-away window
    if (!mainWin || mainWin.isDestroyed()) return false;
    if (Date.now() - lastUserResize < 700) return false;
    const h = Math.round(Number(height) || 0);
    if (h < 260) return false;
    const b = mainWin.getBounds();
    const wa = screen.getDisplayMatching(b).workArea;
    const target = Math.max(300, Math.min(h, wa.height - 16));
    if (Math.abs(target - b.height) < 8) return false;
    const y = Math.min(b.y, wa.y + wa.height - target);
    mainWin.setBounds({ x: b.x, y: Math.max(wa.y, y), width: b.width, height: target }, false);
    return true;
  });
  ipcMain.handle('hud:debug:window', () => {
    if (!mainWin || mainWin.isDestroyed()) return null;
    const b = mainWin.getBounds();
    return { bounds: b, workArea: screen.getDisplayMatching(b).workArea, movedCount, snapCount, snapAnimating, dockEdge, dockRevealed, edgeDock: edgeDockEnabled(), dockPeek: dockPeek(), dockTrace: dockTrace.slice(-20) };
  });
  ipcMain.handle('hud:logins:scan', () => {
    try { return require('./collector/subscriptions').detectLogins(); }
    catch (e) { return [{ id: 'error', title: '检测失败', available: false, detail: e.message }]; }
  });
  ipcMain.handle('hud:power', async (_e, uuid, action) => {
    try { return await collector.power(uuid, action); }
    catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('hud:pick-background', async () => {
    const r = await dialog.showOpenDialog(settingsWin || mainWin, {
      title: '选择背景图片', properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    return pathToFileURL(r.filePaths[0]).href;
  });
  ipcMain.handle('hud:open-external', (_e, url) => { if (/^https?:/i.test(url)) shell.openExternal(url); });
  ipcMain.handle('hud:copy', (_e, text) => { require('electron').clipboard.writeText(String(text || '')); return true; });
}

app.on('second-instance', () => { if (mainWin) { mainWin.show(); mainWin.focus(); } });

app.on('render-process-gone', (_e, wc, details) => {
  logger.error('process', 'render-process-gone', { url: wc && wc.getURL ? wc.getURL() : '', details });
});
app.on('child-process-gone', (_e, details) => {
  logger.error('process', 'child-process-gone', details);
});
app.on('web-contents-created', (_e, wc) => {
  wc.on('preload-error', (_ev, preloadPath, error) => {
    logger.error('renderer', 'preload-error', { preloadPath, error: error && error.stack ? error.stack : String(error) });
  });
  wc.on('did-fail-load', (_ev, code, desc, url, isMainFrame) => {
    if (isMainFrame) logger.warn('renderer', 'did-fail-load', { code, desc, url });
  });
  wc.on('unresponsive', () => logger.error('renderer', 'unresponsive', wc.getURL()));
  wc.on('console-message', (...args) => {
    const d = args[1];
    const obj = d && typeof d === 'object';
    const level = obj ? d.level : args[1];
    const message = obj ? d.message : args[2];
    const line = obj ? d.lineNumber : args[3];
    const source = obj ? d.sourceId : args[4];
    if (level === 'error' || level === 3) logger.error('renderer-console', String(message || ''), { line, source });
    else if (level === 'warning' || level === 2) logger.warn('renderer-console', String(message || ''), { line, source });
  });
});
app.whenReady().then(() => {
  app.setAppUserModelId(APP_ID);
  try { if (settings.behavior.autostart) app.setLoginItemSettings({ openAtLogin: true, path: AUTOSTART_PATH }); } catch {}
  registerIpc();
  createMainWindow();
  try { buildTray(); } catch (e) { logger.error('tray', 'buildTray failed', e && e.stack ? e.stack : e); }
  collector = new Collector({
    getSettings: () => store.get(),
    emit: (channel, payload) => {
      if (channel === 'state') lastState = payload;
      broadcast('hud:' + channel, payload);
    },
  });
  collector.start();
  checkin = new CheckinService({
    getSettings: () => store.get(),
    emit: (payload) => broadcast('hud:checkin', payload),
  });
  checkin.start();
  app.on('activate', () => { if (!mainWin) createMainWindow(); });
});
app.on('window-all-closed', () => { if (!settings.behavior.closeToTray) app.quit(); });
app.on('before-quit', () => { quitting = true; releaseGlobalInstanceLock(); stopBackdrop(); if (collector) collector.stop(); if (checkin) checkin.stop(); });