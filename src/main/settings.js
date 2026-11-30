'use strict';
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = {
  version: 8,
  appearance: {
    fontFamily: '"Microsoft YaHei UI", "Segoe UI", "Bahnschrift", sans-serif',
    fontSize: 13,
    panelAlpha: 0.38,
    cardAlpha: 0.46,
    blur: 26,
    radius: 18,
    accent: '#5EEAD4',
    backgroundImage: '',
    backgroundFit: 'cover',
    acrylic: false,
    contentProtection: false,
    columns: 0,
    density: 'comfortable',
    showGrid: true,
    showBars: true,
    cardOrder: ['codex', 'gemini-web', 'agy', 'opencode', 'workbuddy-cn', 'workbuddy-intl', 'aicoming', 'doubao', 'autodl'],
    hidden: [],
  },
  behavior: {
    alwaysOnTop: true,
    opacity: 1,
    refreshSeconds: 60,
    startMinimized: false,
    closeToTray: true,
    autostart: false,
    hotkey: 'Control+Alt+Q',
    edgeDock: true,
    edgeDockPeek: 8,
    window: null,
  },
  sources: {
    autoDiscoverMagpie: true,
    autoDiscoverLocal: true,
    magpieTimeoutMs: 45000,
    directTimeoutMs: 20000,
    channels: [],
  },
  checkin: {
    enabled: true,
    time: '09:20',
    workbuddy: true,
    doubao: true,
    doubaoCookie: '',
  },
};

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
function merge(base, patch) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  if (!isObj(patch)) return out;
  for (const [k, v] of Object.entries(patch)) {
    if (isObj(v) && isObj(out[k])) out[k] = merge(out[k], v);
    else if (v !== undefined) out[k] = v;
  }
  return out;
}

function configPath() { return path.join(app.getPath('userData'), 'config.json'); }

let current = null;
function load() {
  let data = {};
  try { data = JSON.parse(fs.readFileSync(configPath(), 'utf8')); } catch {}
  const rawVersion = Number(data.version) || 0;
  current = merge(DEFAULTS, data);
  if (rawVersion < 3) {
    // v3: the edge handle became a thin starlight strip; drop the old bulky width.
    current.version = 3;
    current.behavior.edgeDockPeek = DEFAULTS.behavior.edgeDockPeek;
    save(current);
  }
  if (rawVersion < 4) {
    // v4: daily check-in for WorkBuddy and Doubao.
    current.version = 4;
    save(current);
  }
  if (rawVersion < 6) {
    // v6: DWM acrylic renders as a flat gray sheet on some Windows builds;
    // default to the built-in CSS glass and lift the tint so text stays readable.
    current.version = 6;
    current.appearance.acrylic = false;
    current.appearance.panelAlpha = Math.max(0.86, Number(current.appearance.panelAlpha) || 0);
    current.appearance.cardAlpha = Math.max(0.8, Number(current.appearance.cardAlpha) || 0);
    current.behavior.opacity = 1;
    current.behavior.alwaysOnTop = true;
    save(current);
  }
  if (rawVersion < 7) {
    // v7: real glass — a captured, blurred desktop backdrop sits behind a light tint.
    current.version = 7;
    current.appearance.acrylic = false;
    current.appearance.panelAlpha = 0.38;
    current.appearance.cardAlpha = 0.46;
    current.appearance.blur = 26;
    save(current);
  }
  if (rawVersion < 8) {
    // v8: content protection hides the window from remote control / screen capture.
    // Default it off so UU Remote, recordings and screenshots can see the HUD.
    current.version = 8;
    current.appearance.contentProtection = false;
    save(current);
  }
  return current;
}
function get() { return current || load(); }
function save(next) {
  current = next || current;
  try {
    fs.mkdirSync(path.dirname(configPath()), { recursive: true });
    const tmp = configPath() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(current, null, 2), 'utf8');
    fs.renameSync(tmp, configPath());
  } catch (e) { console.error('save settings failed', e.message); }
  return current;
}
function patch(p) { return save(merge(get(), p)); }
function reset() { current = JSON.parse(JSON.stringify(DEFAULTS)); return save(current); }

module.exports = { DEFAULTS, load, get, save, patch, reset, configPath, merge };
