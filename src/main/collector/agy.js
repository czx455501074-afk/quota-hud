'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run } = require('./proc');

function findAgy() {
  const candidates = [
    process.env.AGY_BINARY,
    path.join(process.env.LOCALAPPDATA || '', 'agy', 'bin', 'agy.exe'),
  ].filter(Boolean);
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch {} }
  return 'agy';
}

function shimDir() {
  const dir = path.join(os.tmpdir(), 'quota-hud-nobrowser');
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const name of ['rundll32.bat', 'explorer.bat']) {
      const p = path.join(dir, name);
      if (!fs.existsSync(p)) fs.writeFileSync(p, '@exit /b 0\r\n');
    }
  } catch {}
  return dir;
}

function parseQuota(text) {
  const windows = [];
  const lines = String(text || '').split(/\r?\n/);
  const poolName = (s) => String(s || '').replace(/\s*Models?\s*$/i, '').replace(/\s+and\s+/i, ' / ').trim();
  const winName = (s) => String(s || '')
    .replace(/\s*Limit Remaining\s*$/i, '')
    .replace(/^Five Hour$/i, '5 小时')
    .replace(/^Weekly$/i, '每周')
    .trim();
  for (const line of lines) {
    const cols = line.split('\t').map((x) => x.trim());
    if (cols.length < 3) continue;
    const [poolRaw, labelRaw, valueRaw, resetRaw] = cols;
    if (!poolRaw || !labelRaw) continue;
    const m = valueRaw.match(/(\d+(?:\.\d+)?)\s*%/);
    const disabled = !m && /disabled|unavailable|n\/a|—|^-$/i.test(valueRaw);
    if (!m && !disabled) continue;
    const remaining = m ? Math.max(0, Math.min(100, Number(m[1]))) : 0;
    const reset = resetRaw && !/^1970-01-01/.test(resetRaw) ? resetRaw : null;
    windows.push({
      name: (poolName(poolRaw) ? poolName(poolRaw) + ' · ' : '') + (winName(labelRaw) || '窗口'),
      used: m ? 100 - remaining : 0,
      remaining,
      disabled: !!disabled,
      resetsAt: reset,
    });
  }
  return windows;
}

async function collectAgy({ timeoutMs = 26000 } = {}) {
  const t0 = Date.now();
  const dir = shimDir();
  const env = {
    ...process.env,
    NO_BROWSER: 'true',
    AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
    PATH: dir + path.delimiter + (process.env.PATH || ''),
  };
  const bin = findAgy();
  const res = await run(bin, ['--print', '/quota', '--output-format', 'text'], { env, timeoutMs });
  if (res.timedOut) return { ok: false, error: 'agy /quota 超时', elapsedMs: Date.now() - t0 };
  const text = (res.stdout || '') + '\n' + (res.stderr || '');
  if (/sign in|Authentication required|OAuth/i.test(text)) return { ok: false, authRequired: true, error: 'agy 需要重新登录', elapsedMs: Date.now() - t0 };
  const windows = parseQuota(text);
  if (!windows.length) return { ok: false, error: (text.trim().slice(0, 160) || 'agy 未返回额度数据'), elapsedMs: Date.now() - t0 };
  return { ok: true, windows, elapsedMs: Date.now() - t0 };
}

module.exports = { collectAgy, findAgy, parseQuota };
