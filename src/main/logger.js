'use strict';
// Persistent local logger for main-process, renderer and native crash diagnostics.
// Writes synchronously so the last line survives a hard native crash.
const fs = require('node:fs');
const path = require('node:path');
const { app, crashReporter } = require('electron');

const MAX_BYTES = 2 * 1024 * 1024;
const LEVELS = new Set(['debug', 'info', 'warn', 'error']);
let logDir = null;
let logFile = null;
let size = 0;
let started = false;

function fallbackDir() {
  return path.join(process.env.TEMP || process.cwd(), 'quota-hud-logs');
}

function safeText(value, limit) {
  let text;
  if (value instanceof Error) text = value.stack || value.message || String(value);
  else if (typeof value === 'string') text = value;
  else {
    try { text = JSON.stringify(value); } catch { text = String(value); }
  }
  if (text == null) text = '';
  const max = limit || 8000;
  return text.length > max ? text.slice(0, max) + '...' : text;
}

function ensureDir() {
  if (logFile) return;
  try {
    logDir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(path.join(logDir, 'crashes'), { recursive: true });
  } catch {
    logDir = fallbackDir();
    try { fs.mkdirSync(path.join(logDir, 'crashes'), { recursive: true }); } catch {}
  }
  logFile = path.join(logDir, 'main.log');
  try { size = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0; } catch { size = 0; }
}

function rotate() {
  try {
    if (!logFile || !fs.existsSync(logFile)) return;
    if (fs.statSync(logFile).size <= MAX_BYTES) return;
    for (let i = 2; i >= 1; i--) {
      const src = path.join(logDir, 'main.' + i + '.log');
      const dst = path.join(logDir, 'main.' + (i + 1) + '.log');
      if (fs.existsSync(src)) fs.renameSync(src, dst);
    }
    fs.renameSync(logFile, path.join(logDir, 'main.1.log'));
    size = 0;
  } catch {}
}

function write(level, scope, message, extra) {
  try {
    ensureDir();
    const lv = LEVELS.has(level) ? level : 'info';
    const line = new Date().toISOString() + ' [' + lv + '] [' + safeText(scope, 60) + '] ' +
      safeText(message, 4000) + (extra === undefined ? '' : ' ' + safeText(extra));
    if (size > MAX_BYTES) rotate();
    fs.appendFileSync(logFile, line + '\n', 'utf8');
    size += Buffer.byteLength(line) + 1;
    if (lv === 'error' || lv === 'warn') {
      try { console.log(line); } catch {}
    }
  } catch {}
}

function init() {
  if (started) return;
  started = true;
  ensureDir();
  try {
    app.setPath('crashDumps', path.join(logDir, 'crashes'));
    crashReporter.start({
      productName: 'Quota HUD',
      companyName: 'Quota HUD',
      submitURL: '',
      uploadToServer: false,
      compress: false,
      rateLimit: false,
    });
    write('info', 'crash', 'crashReporter started', { dir: path.join(logDir, 'crashes') });
  } catch (e) {
    write('warn', 'crash', 'crashReporter start failed', e && e.stack ? e.stack : e);
  }
  try {
    write('info', 'app', 'log started', {
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      portable: !!process.env.PORTABLE_EXECUTABLE_DIR,
    });
  } catch (e) {
    write('warn', 'app', 'version probe failed', e && e.message ? e.message : e);
  }
  try {
    const last = crashReporter.getLastCrashReport();
    if (last) write('warn', 'crash', 'previous native crash report', last);
  } catch {}
}

function dir() { ensureDir(); return logDir; }
function file() { ensureDir(); return logFile; }
function crashes() { ensureDir(); return path.join(logDir, 'crashes'); }
function lastCrash() {
  try { return crashReporter.getLastCrashReport(); } catch { return null; }
}

module.exports = {
  init,
  write,
  debug: (scope, message, extra) => write('debug', scope, message, extra),
  info: (scope, message, extra) => write('info', scope, message, extra),
  warn: (scope, message, extra) => write('warn', scope, message, extra),
  error: (scope, message, extra) => write('error', scope, message, extra),
  path: file,
  dir,
  crashes,
  lastCrash,
};
