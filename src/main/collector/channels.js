'use strict';
const { readRelayBalance, getJson } = require('./http-balance');
const { collectAutoDL } = require('./autodl');
const { jwtPayload } = require('./local-creds');

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }
function pick(obj, dotted) {
  if (!dotted) return undefined;
  return String(dotted).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function pct(used, total) {
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return null;
  return Math.max(0, Math.min(100, (used / total) * 100));
}
function windowOf(name, used, total, resetsAt) {
  const p = pct(used, total);
  return { name, used: p, remaining: p === null ? null : 100 - p, resetsAt: resetsAt || null, display: total ? used.toFixed(2).replace(/\.00$/, '') + ' / ' + total : null, amount: used, limit: total, unit: 'credits' };
}

async function collectOpenCode({ apiKey, baseUrl = 'https://opencode.ai', timeoutMs = 15000 } = {}) {
  if (!apiKey) return { ok: false, error: '未配置 OpenCode API Key' };
  const res = await getJson(String(baseUrl).replace(/\/+$/, '') + '/zen/go/v1/usage', { Authorization: 'Bearer ' + apiKey }, timeoutMs);
  if (!res.ok) return { ok: false, error: 'OpenCode HTTP ' + res.status };
  const u = res.body?.usage;
  if (!u) return { ok: false, error: 'OpenCode 响应中没有 usage' };
  const defs = [['rolling', '5 小时'], ['weekly', '7 天'], ['monthly', '本月']];
  const windows = defs.filter(([k]) => u[k]).map(([k, label]) => ({
    name: label,
    used: num(u[k].percent),
    remaining: num(u[k].percent) === null ? null : 100 - num(u[k].percent),
    resetsAt: u[k].resetsAt || null,
    note: u[k].status === 'rate-limited' ? '限流中' : null,
  }));
  if (!windows.length) return { ok: false, error: 'OpenCode 未返回额度窗口' };
  return { ok: true, windows };
}

const WB_HEADERS = {
  'Content-Type': 'application/json', Accept: 'application/json',
  'User-Agent': 'WorkBuddy/5.9.3', 'X-Product': 'SaaS', 'X-IDE-Type': 'WorkBuddy',
};

async function collectWorkbuddy({ access, uid, domain, endpoint, timeoutMs = 15000 } = {}) {
  if (!access) return { ok: false, error: '未配置 WorkBuddy 访问令牌' };
  const site = endpoint || (String(domain).includes('workbuddy.ai') ? 'https://www.workbuddy.ai' : 'https://copilot.tencent.com');
  const user = uid || jwtPayload(access).uid || jwtPayload(access).user_id || '';
  const headers = {
    ...WB_HEADERS,
    Authorization: 'Bearer ' + access,
    'X-Domain': domain || (site.includes('workbuddy.ai') ? 'www.workbuddy.ai' : 'www.workbuddy.cn'),
  };
  if (user) headers['X-User-Id'] = String(user);
  let res;
  try {
    const r = await fetch(site.replace(/\/+$/, '') + '/billing/meter/get-user-resource-summary', {
      method: 'POST', headers, body: '{}', signal: AbortSignal.timeout(timeoutMs),
    });
    res = { ok: r.ok, status: r.status, body: await r.json().catch(() => null) };
  } catch (e) { return { ok: false, error: e.message }; }
  if (!res.ok) return { ok: false, error: 'WorkBuddy HTTP ' + res.status };
  if (res.body?.code !== 0) return { ok: false, error: 'WorkBuddy ' + (res.body?.code ?? '') + ' ' + (res.body?.msg || '') };
  const d = res.body.data || {};
  const groups = Array.isArray(d.CreditGroups) ? d.CreditGroups : [];
  const base = groups.find((g) => g.Kind === 'plan_base');
  const extra = groups.filter((g) => g.Kind !== 'plan_base');
  const sum = (arr, k) => arr.reduce((s, g) => s + (Number(g[k]) || 0), 0);
  const windows = [];
  if (base) windows.push(windowOf('套餐积分', Number(base.CycleUsedCapacity), Number(base.CycleTotalCapacity)));
  if (extra.length) windows.push(windowOf('额外积分', sum(extra, 'CycleUsedCapacity'), sum(extra, 'CycleTotalCapacity')));
  const totalCap = sum(groups, 'CycleTotalCapacity');
  const remain = Number(d.TotalCredits);
  if (Number.isFinite(remain) && totalCap > 0) windows.push(windowOf('总积分', Math.max(0, totalCap - remain), totalCap));
  return { ok: true, plan: d.SubscriptionPackageName || null, paid: !!d.IsPaidUser, windows };
}

async function collectCodexHttp({ accessToken, timeoutMs = 15000 } = {}) {
  if (!accessToken) return { ok: false, error: '未找到 Codex 登录令牌' };
  const res = await getJson('https://chatgpt.com/backend-api/wham/usage', {
    Authorization: 'Bearer ' + accessToken, 'User-Agent': 'codex-cli/1.0',
  }, timeoutMs);
  if (!res.ok) return { ok: false, error: 'Codex HTTP ' + res.status };
  const j = res.body || {};
  const rl = j.rate_limit || {};
  const mk = (w, fallback) => {
    if (!w) return null;
    const used = num(w.used_percent);
    if (used === null) return null;
    const span = num(w.limit_window_seconds);
    const label = span === 18000 ? '5 小时' : span === 604800 ? '7 天' : (span ? Math.round(span / 3600) + ' 小时' : fallback);
    const resetsAt = num(w.reset_after_seconds) === null ? null : new Date(Date.now() + num(w.reset_after_seconds) * 1000).toISOString();
    return { name: label, used, remaining: Math.max(0, 100 - used), resetsAt };
  };
  const windows = [mk(rl.primary_window, '5 小时'), mk(rl.secondary_window, '7 天')].filter(Boolean);
  if (!windows.length) return { ok: false, error: 'Codex 未返回额度窗口' };
  return { ok: true, plan: j.plan_type || null, windows };
}

function mapFromTemplate(tpl, body) {
  const out = {};
  for (const [k, p] of Object.entries(tpl || {})) out[k] = pick(body, p);
  return out;
}

async function collectCustomHttp(ch, settings) {
  const extra = ch.extra || {};
  const url = String(ch.baseUrl || extra.url || '').trim();
  if (!url) return { ok: false, error: '未填写接口地址' };
  const headers = { ...(extra.headers || {}) };
  if (ch.apiKey) headers[extra.authHeader || 'Authorization'] = (extra.authPrefix ?? 'Bearer ') + ch.apiKey;
  if (ch.cookie) headers.Cookie = ch.cookie;
  const res = await getJson(url, headers, Number(settings.sources.directTimeoutMs) || 15000);
  if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
  const mapped = mapFromTemplate(extra.map, res.body);
  const remaining = num(mapped.remaining), limit = num(mapped.limit), used = num(mapped.used);
  if (remaining === null && used === null) return { ok: false, error: '响应中没有匹配到字段，请检查 JSON 路径' };
  return {
    ok: true, currency: extra.currency || 'CNY',
    remaining: remaining === null ? Math.max(0, (limit || 0) - (used || 0)) : remaining,
    limit: limit === null ? undefined : limit,
    used: used === null ? undefined : used,
    display: mapped.display || null, source: 'custom-http',
  };
}

function autodlCard(r) {
  return {
    id: 'autodl', type: 'autodl', title: 'AutoDL', accent: '#FF9F45',
    status: r.ok ? 'ok' : 'error',
    subtitle: r.ok ? (r.instances.filter((i) => i.status === 'running').length + '/' + r.instances.length + ' 运行') : '',
    windows: [], instances: r.instances || [], wallet: r.wallet || null,
    error: r.ok ? null : r.error, source: 'direct', readAt: new Date().toISOString(),
  };
}

function balanceCard(ch, r) {
  const symbol = r.currency === 'USD' ? '$' : '¥';
  const fmt = (v) => (v === null || v === undefined ? '—' : (Math.round(v * 100) / 100).toFixed(2));
  return {
    id: ch.cardId || ('manual:' + ch.id),
    type: 'balance',
    title: ch.label || ch.type,
    subtitle: ch.baseUrl || '',
    accent: ch.accent || null,
    status: r.ok ? 'ok' : 'error',
    windows: [],
    balance: r.ok ? { text: symbol + fmt(r.remaining), value: r.remaining, currency: r.currency || 'CNY' } : null,
    metrics: r.ok ? [
      { label: '已用', value: symbol + fmt(r.used) },
      { label: '额度', value: symbol + fmt(r.limit) },
    ] : [],
    note: r.display || null,
    error: r.ok ? null : r.error,
    source: 'manual',
    readAt: new Date().toISOString(),
  };
}

function subscriptionCard(ch, r) {
  return {
    id: ch.cardId || ('manual:' + ch.id),
    type: ch.type,
    title: ch.label || ch.type,
    subtitle: r.plan || ch.baseUrl || '',
    accent: ch.accent || null,
    status: r.ok ? 'ok' : 'error',
    windows: r.windows || [],
    error: r.ok ? null : r.error,
    source: 'manual',
    readAt: new Date().toISOString(),
  };
}

async function collectChannel(ch, settings) {
  const timeout = Number(settings.sources.directTimeoutMs) || 15000;
  if (ch.type === 'autodl') return { card: autodlCard(await collectAutoDL(settings)) };
  if (ch.type === 'opencode') return { card: subscriptionCard(ch, await collectOpenCode({ apiKey: ch.apiKey, baseUrl: ch.baseUrl || 'https://opencode.ai', timeoutMs: timeout })) };
  if (ch.type === 'workbuddy' || ch.type === 'workbuddy-ai') {
    const domain = ch.extra?.domain || (ch.type === 'workbuddy-ai' ? 'www.workbuddy.ai' : 'www.workbuddy.cn');
    const endpoint = ch.baseUrl || (ch.type === 'workbuddy-ai' ? 'https://www.workbuddy.ai' : 'https://copilot.tencent.com');
    return { card: subscriptionCard(ch, await collectWorkbuddy({ access: ch.apiKey, uid: ch.extra?.uid, domain, endpoint, timeoutMs: timeout })) };
  }
  if (ch.type === 'aicoming' || ch.type === 'openai-compatible') {
    const r = await readRelayBalance({ baseUrl: ch.baseUrl || 'https://aicoming.top', apiKey: ch.apiKey, timeoutMs: timeout });
    return { card: balanceCard(ch, r) };
  }
  return { card: balanceCard(ch, await collectCustomHttp(ch, settings)) };
}

module.exports = { collectChannel, balanceCard, subscriptionCard, autodlCard, collectOpenCode, collectWorkbuddy, collectCodexHttp, collectCustomHttp, pick };
