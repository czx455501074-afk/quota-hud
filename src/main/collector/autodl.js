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

async function readUsage(token, uuid) {
  try {
    const res = await fetch(BASE() + '/snapshot?instance_uuid=' + encodeURIComponent(uuid), {
      headers: { Authorization: token }, signal: AbortSignal.timeout(15000),
    });
    const payload = JSON.parse(await res.text());
    if (payload.code !== 'Success') return null;
    const u = payload.data?.usage_info || {};
    const monitorPort = num(payload.data?.service_6006_port) || 0;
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
      gpu: monitorPort > 0 ? await readGpu(payload.data?.service_6006_domain) : null,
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
      rec.usage = await readUsage(token, rec.uuid);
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
