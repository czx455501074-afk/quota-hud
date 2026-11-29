'use strict';

async function getJson(url, headers, timeoutMs) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch {}
  return { ok: res.ok, status: res.status, body, text };
}

// OpenAI-compatible relays expose remaining credit through the billing endpoints;
// one-api / new-api style relays expose it through /api/user/self.
async function readRelayBalance({ baseUrl, apiKey, timeoutMs = 15000, label = '' }) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  if (!base) return { ok: false, error: '未填写 Base URL' };
  if (!apiKey) return { ok: false, error: '未填写 API Key' };
  const headers = { Authorization: 'Bearer ' + apiKey };

  try {
    const sub = await getJson(base + '/v1/dashboard/billing/subscription', headers, timeoutMs);
    if (sub.ok && sub.body && Number.isFinite(Number(sub.body.hard_limit_usd))) {
      const limit = Number(sub.body.hard_limit_usd);
      let used = 0;
      const usage = await getJson(base + '/v1/dashboard/billing/usage?start_date=2020-01-01&end_date=2099-12-31', headers, timeoutMs);
      if (usage.ok && usage.body && Number.isFinite(Number(usage.body.total_usage))) used = Number(usage.body.total_usage) / 100;
      return { ok: true, currency: 'USD', limit, used, remaining: Math.max(0, limit - used), source: 'billing/subscription' };
    }
  } catch {}

  try {
    const me = await getJson(base + '/api/user/self', headers, timeoutMs);
    if (me.ok && me.body) {
      const d = me.body.data || me.body;
      const quota = Number(d.quota);
      const usedQuota = Number(d.used_quota);
      if (Number.isFinite(quota)) {
        const perUnit = 500000;
        return { ok: true, currency: 'USD', limit: (quota + (Number.isFinite(usedQuota) ? usedQuota : 0)) / perUnit, used: (Number.isFinite(usedQuota) ? usedQuota : 0) / perUnit, remaining: quota / perUnit, source: 'api/user/self' };
      }
    }
  } catch {}

  return { ok: false, error: '该接口未返回可识别的余额字段' };
}

module.exports = { readRelayBalance, getJson };
