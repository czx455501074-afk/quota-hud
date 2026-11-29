'use strict';
const creds = require('./local-creds');

function keyFor(id, settings) {
  const manual = (settings?.sources?.channels || []).find((c) => c && c.enabled !== false && (c.type === id || c.id === id) && c.apiKey);
  return { key: manual?.apiKey || creds.providerKey(id), manual };
}

async function getJson(url, key, timeoutMs) {
  const res = await fetch(url, {
    headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch {}
  return { ok: res.ok, status: res.status, body, text };
}

function money(v, currency) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const sym = currency === 'USD' ? '$' : '¥';
  return { text: sym + n.toFixed(2), value: n, currency: currency || 'CNY' };
}

// Public balance endpoints of the mainstream relays. Each one only returns a
// card when the key exists AND the endpoint answers with a real number, so the
// HUD never shows an empty shell.
const DEFS = [
  {
    id: 'openrouter', title: 'OpenRouter', url: 'https://openrouter.ai/api/v1/credits',
    parse(body) {
      const d = body?.data || body;
      const total = Number(d?.total_credits);
      const used = Number(d?.total_usage);
      if (!Number.isFinite(total)) return null;
      const remain = Math.max(0, total - (Number.isFinite(used) ? used : 0));
      return { money: money(remain, 'USD'), metrics: [{ label: '已用', value: '$' + (Number.isFinite(used) ? used.toFixed(2) : '0.00') }, { label: '充值', value: '$' + total.toFixed(2) }] };
    },
  },
  {
    id: 'deepseek', title: 'DeepSeek', url: 'https://api.deepseek.com/user/balance',
    parse(body) {
      const infos = Array.isArray(body?.balance_infos) ? body.balance_infos : [];
      if (!infos.length) return null;
      const item = infos.find((x) => String(x.currency).toUpperCase() === 'CNY') || infos[0];
      const m = money(item.total_balance, String(item.currency).toUpperCase() === 'USD' ? 'USD' : 'CNY');
      if (!m) return null;
      return { money: m, metrics: [{ label: '赠送', value: (m.currency === 'USD' ? '$' : '¥') + Number(item.granted_balance || 0).toFixed(2) }] };
    },
  },
  {
    id: 'moonshot', title: 'Kimi / Moonshot', url: 'https://api.moonshot.cn/v1/users/me/balance',
    parse(body) {
      const d = body?.data || body;
      const m = money(d?.available_balance, 'CNY');
      if (!m) return null;
      const voucher = Number(d?.voucher_balance);
      return { money: m, metrics: Number.isFinite(voucher) ? [{ label: '代金券', value: '¥' + voucher.toFixed(2) }] : [] };
    },
  },
  {
    id: 'siliconflow', title: 'SiliconFlow', url: 'https://api.siliconflow.cn/v1/user/info',
    parse(body) {
      const d = body?.data || body;
      const raw = d?.totalBalance ?? d?.balance ?? d?.chargeBalance;
      const m = money(raw, 'CNY');
      if (!m) return null;
      const charge = Number(d?.chargeBalance);
      return { money: m, metrics: Number.isFinite(charge) ? [{ label: '充值余额', value: '¥' + charge.toFixed(2) }] : [] };
    },
  },
];

// Mainstream relay / aggregator sites. They mostly speak the one-api / new-api
// protocol, so a single probe covers the whole family; a card is emitted only
// when the endpoint answers with a real quota number.
const RELAYS = [
  { id: '302ai', title: '302.AI', base: 'https://api.302.ai', keys: ['302ai', '302'] },
  { id: 'aihubmix', title: 'AiHubMix', base: 'https://aihubmix.com', keys: ['aihubmix'] },
  { id: 'packycode', title: 'PackyCode', base: 'https://api.packycode.com', keys: ['packycode', 'packy'] },
  { id: 'duckcoding', title: 'DuckCoding', base: 'https://api.duckcoding.ai', keys: ['duckcoding'] },
  { id: 'cubence', title: 'Cubence', base: 'https://api.cubence.com', keys: ['cubence'] },
  { id: 'gptgod', title: 'GPTGOD', base: 'https://api.gptgod.online', keys: ['gptgod'] },
  { id: 'aicodemirror', title: 'AICodeMirror', base: 'https://api.aicodemirror.com', keys: ['aicodemirror'] },
  { id: 'novita', title: 'Novita AI', base: 'https://api.novita.ai', keys: ['novita'] },
  { id: 'together', title: 'Together AI', base: 'https://api.together.xyz', keys: ['together'] },
  { id: 'fireworks', title: 'Fireworks AI', base: 'https://api.fireworks.ai', keys: ['fireworks'] },
  { id: 'chutes', title: 'Chutes', base: 'https://llm.chutes.ai', keys: ['chutes'] },
  { id: 'nebius', title: 'Nebius', base: 'https://api.studio.nebius.ai', keys: ['nebius'] },
];

function relayKey(def) {
  for (const id of def.keys) {
    const k = creds.providerKey(id);
    if (k) return k;
  }
  const env = process.env[def.id.toUpperCase() + '_API_KEY'];
  return env || null;
}

async function probeRelay(def, key, timeoutMs) {
  const base = String(def.base).replace(/\/+$/, '');
  try {
    const self = await getJson(base + '/api/user/self', key, timeoutMs);
    if (self.ok && self.body) {
      const d = self.body.data || self.body;
      const quota = Number(d.quota);
      const used = Number(d.used_quota);
      if (Number.isFinite(quota)) {
        const usd = quota / 500000;
        return {
          money: money(usd, 'USD'),
          metrics: Number.isFinite(used) ? [{ label: '已用', value: '$' + (used / 500000).toFixed(2) }] : [],
        };
      }
    }
  } catch {}
  try {
    const sub = await getJson(base + '/v1/dashboard/billing/subscription', key, timeoutMs);
    if (sub.ok && sub.body) {
      const hard = Number(sub.body.hard_limit_usd ?? sub.body.system_hard_limit_usd);
      if (Number.isFinite(hard) && hard > 0) {
        const start = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
        const end = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
        let usedUsd = null;
        try {
          const usage = await getJson(base + '/v1/dashboard/billing/usage?start_date=' + start + '&end_date=' + end, key, timeoutMs);
          if (usage.ok && usage.body) {
            const n = Number(usage.body.total_usage);
            if (Number.isFinite(n)) usedUsd = n / 100;
          }
        } catch {}
        const remain = Math.max(0, hard - (usedUsd || 0));
        return {
          money: money(remain, 'USD'),
          metrics: [{ label: '额度', value: '$' + hard.toFixed(2) }, ...(usedUsd != null ? [{ label: '已用', value: '$' + usedUsd.toFixed(2) }] : [])],
        };
      }
    }
  } catch {}
  return null;
}

async function collectBalances(settings) {
  const timeoutMs = Math.min(20000, Number(settings?.sources?.directTimeoutMs) || 20000);
  const jobs = DEFS.map(async (def) => {
    const { key, manual } = keyFor(def.id, settings);
    if (!key) return null;
    try {
      const r = await getJson(def.url, key, timeoutMs);
      if (!r.ok || !r.body) return null;
      const parsed = def.parse(r.body);
      if (!parsed || !parsed.money) return null;
      return {
        id: def.id, type: 'balance', title: def.title,
        status: 'ok', windows: [], balances: [], balance: parsed.money,
        metrics: parsed.metrics || [], source: manual ? 'manual' : 'direct',
        readAt: new Date().toISOString(),
      };
    } catch { return null; }
  });
  for (const def of RELAYS) {
    const key = relayKey(def);
    if (!key) continue;
    jobs.push((async () => {
      try {
        const parsed = await probeRelay(def, key, timeoutMs);
        if (!parsed || !parsed.money) return null;
        return {
          id: def.id, type: 'balance', title: def.title,
          status: 'ok', windows: [], balances: [], balance: parsed.money,
          metrics: parsed.metrics || [], source: 'direct',
          readAt: new Date().toISOString(),
        };
      } catch { return null; }
    })());
  }
  const out = await Promise.all(jobs);
  return out.filter(Boolean);
}

module.exports = { collectBalances };
