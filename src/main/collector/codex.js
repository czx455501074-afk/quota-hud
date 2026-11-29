'use strict';
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const fs = require('node:fs');
const path = require('node:path');

function findCodexBinary() {
  if (process.env.CODEX_BINARY && fs.existsSync(process.env.CODEX_BINARY)) return process.env.CODEX_BINARY;
  const binDir = path.join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin');
  if (!fs.existsSync(binDir)) return null;
  try {
    return fs.readdirSync(binDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => path.join(binDir, e.name, 'codex.exe'))
      .filter((p) => fs.existsSync(p))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] || null;
  } catch { return null; }
}

function labelFor(mins) {
  if (!Number.isFinite(mins)) return '当前窗口';
  if (mins % 1440 === 0 && mins >= 1440) return (mins / 1440) + ' 天';
  if (mins % 60 === 0) return (mins / 60) + ' 小时';
  return mins + ' 分钟';
}

function toWindow(raw, fallback) {
  if (!raw || raw.usedPercent === null || raw.usedPercent === undefined || !Number.isFinite(Number(raw.usedPercent))) return null;
  const used = Math.max(0, Math.min(100, Number(raw.usedPercent)));
  return {
    name: Number.isFinite(raw.windowDurationMins) ? labelFor(raw.windowDurationMins) : fallback,
    used,
    remaining: 100 - used,
    resetsAt: Number.isFinite(raw.resetsAt) ? raw.resetsAt : null,
  };
}

function readCodexQuota({ timeoutMs = 20000 } = {}) {
  return new Promise((resolve) => {
    const binary = findCodexBinary();
    if (!binary) return resolve({ ok: false, error: '未找到 codex 可执行文件' });
    const t0 = Date.now();
    const child = spawn(binary, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const rl = readline.createInterface({ input: child.stdout });
    let settled = false, graceTimer = null, rateLimits = null, usage = null;
    const send = (m) => { try { child.stdin.write(JSON.stringify(m) + '\n'); } catch {} };
    const done = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer); clearTimeout(graceTimer);
      try { rl.close(); } catch {}
      try { child.kill(); } catch {}
      resolve({ ...payload, elapsedMs: Date.now() - t0 });
    };
    const timer = setTimeout(() => done({ ok: false, error: 'Codex 额度请求超时' }), timeoutMs);
    const assemble = () => {
      const limits = rateLimits?.rateLimits || {};
      const windows = [toWindow(limits.primary, '5 小时'), toWindow(limits.secondary, '7 天')].filter(Boolean);
      if (!windows.length) return done({ ok: false, error: 'Codex 未返回额度窗口' });
      done({ ok: true, plan: limits.planType || null, account: rateLimits?.accountId || null, windows });
    };
    rl.on('line', (line) => {
      let msg; try { msg = JSON.parse(line); } catch { return; }
      if (msg.id === 1) {
        if (msg.error) return done({ ok: false, error: 'Codex 初始化失败' });
        send({ method: 'initialized', params: {} });
        send({ id: 2, method: 'account/rateLimits/read', params: null });
        send({ id: 3, method: 'account/usage/read', params: null });
        return;
      }
      if (msg.id === 2) rateLimits = msg.result ?? null;
      if (msg.id === 3) usage = msg.result ?? null;
      if (rateLimits !== null && usage !== null) { clearTimeout(graceTimer); assemble(); return; }
      if ((rateLimits !== null || usage !== null) && graceTimer === null) graceTimer = setTimeout(assemble, 2500);
    });
    child.stdin.on('error', () => {});
    child.on('exit', () => { if (!settled) done({ ok: false, error: 'Codex 进程提前退出' }); });
    child.on('error', (e) => done({ ok: false, error: e.message }));
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'quota-hud', title: 'Quota HUD', version: '2.0.0' }, capabilities: { experimentalApi: true } } });
  });
}

module.exports = { readCodexQuota, findCodexBinary };
