'use strict';
const { runRegQuery } = require('./proc');

const HOST = () => (process.env.AUTODL_HOST || 'https://www.autodl.art').replace(/\/+$/, '');
const DEV = () => HOST() + '/api/v1/adl_dev/dev';
const BASE = () => DEV() + '/instance/pro';

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }
function yuan(v) { return Number.isFinite(Number(v)) ? Number(v) / 1000 : null; }
function gb(bytes) { if (!Number.isFinite(bytes)) return null; return Math.round(bytes / 1024 / 1024 / 1024 * 10) / 10; }

let cachedRegToken = null;
async function resolveToken(settings) {
  const fromChannel = (settings?.sources?.channels || []).find((c) => c && c.type === 'autodl' && c.enabled !== false && c.apiKey);
  if (fromChannel) return String(fromChannel.apiKey).trim();
  if (process.env.AUTODL_TOKEN) return process.env.AUTODL_TOKEN.trim();
  if (cachedRegToken) return cachedRegToken;
  const v = await runRegQuery('HKCU\\Environment', 'AUTODL_TOKEN');
  if (v) { cachedRegToken = v; return v; }
  return '';
}

async function readGpu(domain) {
  const d = String(domain || '').trim();
  if (!d) return null;
  const url = 'https://' + (d.includes(':') ? d : d + ':8443') + '/system_stats';
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const payload = await res.json();
    const dev = Array.isArray(payload?.devices) ? payload.devices[0] : null;
    if (!dev) return null;
    const total = num(dev.vram_total), free = num(dev.vram_free);
    if (total === null || free === null) return null;
    return { name: dev.name || null, totalBytes: total, usedBytes: Math.max(0, total - free), totalGb: gb(total), usedGb: gb(Math.max(0, total - free)) };
  } catch { return null; }
}

// --- GPU via the instance's Jupyter kernel (no deps: Node 22 global WebSocket) ---
// AutoDL 的网页接口不暴露 GPU 利用率/显存；实例内 Jupyter 一定在跑，借它执行一次
// nvidia-smi 就能同时拿到利用率与显存，不必要求用户先开 6006 自定义服务。
const kernelCache = new Map(); // uuid -> kernel id

function wsExec(wsUrl, code, timeoutMs) {
  return new Promise((resolve, reject) => {
    let out = '', err = '';
    let ws;
    const timer = setTimeout(() => { try { ws && ws.close(); } catch {} reject(new Error('ws timeout')); }, timeoutMs);
    const finish = (v) => { clearTimeout(timer); try { ws && ws.close(); } catch {} resolve(v); };
    try { ws = new WebSocket(wsUrl); } catch (e) { clearTimeout(timer); reject(e); return; }
    ws.onopen = () => {
      ws.send(JSON.stringify({
        header: { msg_id: 'qhud-' + Date.now(), username: '', session: 'qhud', msg_type: 'execute_request', version: '5.3', date: new Date().toISOString() },
        parent_header: {}, metadata: {}, channel: 'shell', buffers: [],
        content: { code, silent: false, store_history: false, user_expressions: {}, allow_stdin: false, stop_on_error: true },
      }));
    };
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
      const t = m && m.header && m.header.msg_type;
      if (!t) return;
      if (t === 'stream' && m.content) { if (m.content.name === 'stderr') err += m.content.text || ''; else out += m.content.text || ''; }
      else if (t === 'error' && m.content) { err += String(m.content.ename || 'error') + ': ' + String(m.content.evalue || ''); }
      else if (t === 'status' && m.content && m.content.execution_state === 'idle') finish({ out, err });
    };
    ws.onerror = () => { clearTimeout(timer); try { ws && ws.close(); } catch {} reject(new Error('ws error')); };
  });
}

async function jupyterKernel(base, jwt, uuid, fresh) {
  if (!fresh && kernelCache.has(uuid)) return kernelCache.get(uuid);
  const res = await fetch(base + '/api/kernels', {
    method: 'POST',
    headers: { Authorization: 'token ' + jwt, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'python3' }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error('kernel http ' + res.status);
  const j = await res.json();
  if (!j || !j.id) throw new Error('kernel no id');
  kernelCache.set(uuid, j.id);
  return j.id;
}

async function readGpuJupyter(uuid, domain, jwt) {
  const d = String(domain || '').trim();
  const t = String(jwt || '').trim();
  if (!d || !t) return null;
  const base = 'https://' + d.replace(/\/+$/, '');
  const code = 'import subprocess;print(subprocess.run(["nvidia-smi","--query-gpu=name,utilization.gpu,memory.used,memory.total","--format=csv,noheader,nounits"],capture_output=True,text=True).stdout.strip())';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const kid = await jupyterKernel(base, t, uuid, attempt > 0);
      const wsUrl = 'wss://' + d.replace(/\/+$/, '') + '/api/kernels/' + kid + '/channels?token=' + encodeURIComponent(t);
      const r = await wsExec(wsUrl, code, 12000);
      const line = String(r.out || '').split('\n').map((s) => s.trim()).filter(Boolean).pop();
      if (!line) throw new Error('no output ' + String(r.err || '').slice(0, 80));
      const parts = line.split(',').map((s) => s.trim());
      if (parts.length < 4) throw new Error('bad csv');
      const util = num(parts[1]);
      const usedMib = num(parts[2]);
      const totalMib = num(parts[3]);
      if (totalMib === null || usedMib === null) throw new Error('bad numbers');
      const totalBytes = totalMib * 1024 * 1024;
      const usedBytes = usedMib * 1024 * 1024;
      return {
        name: parts[0] || null,
        utilPercent: util === null ? null : Math.round(util),
        totalBytes, usedBytes,
        totalGb: gb(totalBytes), usedGb: gb(usedBytes),
        source: 'jupyter',
      };
    } catch (e) {
      kernelCache.delete(uuid);
    }
  }
  return null;
}

// --- GPU via AutoPanel monitor API ---
// 实例自带的 AutoPanel（jupyter_domain 那个域）暴露 GET /autopanel/v1/monitor，
// 返回最近 80 个 5 秒采样：data.nl[].n.g[0] = { m: 显存已用 MiB, u: 利用率 % }，
// 认证只需把 snapshot 的 jupyter_token 放进 AutodlAutoPanelToken 头。
// 这是唯一稳定拿到「利用率 + 显存」的通道：网页控制台接口不带 GPU 字段，
// 6006 自定义服务要用户手动开，Jupyter kernel 在这个域上会被 AutoPanel 拦掉。
async function readGpuPanel(uuid, domain, jwt) {
  const d = String(domain || '').trim();
  const t = String(jwt || '').trim();
  if (!d || !t) return null;
  const base = 'https://' + d.replace(/\/+$/, '');
  try {
    const res = await fetch(base + '/autopanel/v1/monitor', {
      headers: { AutodlAutoPanelToken: t },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const payload = await res.json();
    if (!payload || payload.code !== 'success') return null;
    const nl = (payload.data && payload.data.nl) || [];
    let last = null;
    for (let i = nl.length - 1; i >= 0; i--) {
      const s = nl[i];
      if (s && s.n && Array.isArray(s.n.g) && s.n.g.length) { last = s; break; }
    }
    if (!last) return null;
    const g0 = last.n.g[0] || {};
    const usedMib = num(g0.m);
    const util = num(g0.u);
    if (usedMib === null) return null;
    const usedBytes = usedMib * 1024 * 1024;
    const gpuTotal = num((payload.data && payload.data.sys && payload.data.sys.g_num)) || null;
    return {
      name: null,
      utilPercent: util === null ? null : Math.round(util),
      usedBytes, totalBytes: null,
      usedGb: gb(usedBytes), totalGb: null,
      gpuCount: gpuTotal,
      source: 'panel',
    };
  } catch { return null; }
}

async function readUsage(token, uuid, status) {
  try {
    const res = await fetch(BASE() + '/snapshot?instance_uuid=' + encodeURIComponent(uuid), {
      headers: { Authorization: token }, signal: AbortSignal.timeout(15000),
    });
    const payload = JSON.parse(await res.text());
    if (payload.code !== 'Success') return null;
    const u = payload.data?.usage_info || {};
    const running = String(status || '').toLowerCase() === 'running';
    const monitorPort = num(payload.data?.service_6006_port) || 0;
    let gpu = null;
    if (running) {
      if (monitorPort > 0) gpu = await readGpu(payload.data?.service_6006_domain);
      if (!gpu) gpu = await readGpuPanel(uuid, payload.data?.jupyter_domain, payload.data?.jupyter_token);
      if (!gpu) gpu = await readGpuJupyter(uuid, payload.data?.jupyter_domain, payload.data?.jupyter_token);
    }
    return {
      cpuPercent: num(u.cpu_usage_percent),
      memPercent: num(u.mem_usage_percent),
      memUsedGb: gb(num(u.mem_usage)),
      memLimitGb: gb(num(u.mem_limit)),
      diskUsedGb: gb(num(u.root_fs_used_size)),
      diskTotalGb: gb(num(u.root_fs_total_size)),
      pricePerHour: yuan(num(payload.data?.payg_price)),
      gpuName: payload.data?.snapshot_gpu_alias_name || null,
      validAt: u.valid_at || null,
      monitorPort,
      gpu,
    };
  } catch { return null; }
}

async function readWallet(token) {
  try {
    const res = await fetch(DEV() + '/wallet/balance', {
      method: 'POST',
      headers: { Authorization: token, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(15000),
    });
    const payload = JSON.parse(await res.text());
    if (payload.code !== 'Success') return null;
    const d = payload.data || {};
    return { balance: yuan(d.assets), spent: yuan(d.accumulate), voucher: yuan(d.voucher_balance) };
  } catch { return null; }
}

async function collectAutoDL(settings) {
  const t0 = Date.now();
  const token = await resolveToken(settings);
  if (!token) return { ok: false, error: 'AUTODL_TOKEN 未配置', instances: [], elapsedMs: Date.now() - t0 };
  const walletPromise = readWallet(token);
  try {
    const res = await fetch(BASE() + '/list', {
      method: 'POST',
      headers: { Authorization: token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_index: 1, page_size: 20 }),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, error: 'AutoDL HTTP ' + res.status, instances: [], wallet: await walletPromise, elapsedMs: Date.now() - t0 };
    const payload = JSON.parse(text);
    if (payload.code !== 'Success') return { ok: false, error: [payload.code, payload.msg].filter(Boolean).join(' ') || 'AutoDL list 失败', instances: [], wallet: await walletPromise, elapsedMs: Date.now() - t0 };
    const instances = await Promise.all((payload.data?.list || []).map(async (it) => {
      const rec = {
        uuid: it.uuid,
        name: it.name || '',
        status: it.status || '',
        gpu: it.gpu_spec_uuid || '',
        gpuAmount: num(it.req_gpu_amount),
        region: it.region_name || '',
        application: it.cg_application_info?.application_name || '',
        startedAt: it.started_at?.Valid ? it.started_at.Time : null,
        usage: null,
      };
      // Snapshot data survives shutdown; keep it so a stopped box still shows its last load.
      rec.usage = await readUsage(token, rec.uuid, rec.status);
      return rec;
    }));
    return { ok: true, instances, wallet: await walletPromise, elapsedMs: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: e.message, instances: [], wallet: await walletPromise, elapsedMs: Date.now() - t0 };
  }
}

async function power(token, uuid, action) {
  const endpoint = action === 'off' ? '/power_off' : '/power_on';
  const body = action === 'off' ? { instance_uuid: uuid } : { instance_uuid: uuid, payload: 'gpu' };
  const res = await fetch(BASE() + endpoint, {
    method: 'POST',
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const payload = JSON.parse(await res.text());
  return { ok: payload.code === 'Success', code: payload.code, message: payload.msg || '' };
}

module.exports = { collectAutoDL, resolveToken, power };
