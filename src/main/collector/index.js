'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const { collectMagpie } = require('./magpie');
const { readCodexQuota } = require('./codex');
const { collectAgy } = require('./agy');
const { collectAutoDL, resolveToken, power } = require('./autodl');
const {
  collectChannel, autodlCard, subscriptionCard, collectOpenCode, collectWorkbuddy, collectCodexHttp,
} = require('./channels');
const { collectBalances } = require('./balances');
const { collectSubscriptions } = require('./subscriptions');
const { collectRouters } = require('./routers');
const creds = require('./local-creds');

const SLOTS = [
  { id: 'codex', type: 'codex', title: 'Codex', accent: '#5EEAD4' },
  { id: 'gemini-web', type: 'gemini-web', title: 'Gemini Web', accent: '#6FA8FF' },
  { id: 'agy', type: 'agy', title: 'AGY 订阅', accent: '#A78BFA' },
  { id: 'opencode', type: 'opencode', title: 'OpenCode Go', accent: '#F59E0B' },
  { id: 'workbuddy-cn', type: 'workbuddy', title: 'WorkBuddy 国内', accent: '#34D399' },
  { id: 'workbuddy-intl', type: 'workbuddy-ai', title: 'WorkBuddy 国际', accent: '#22D3EE' },
  { id: 'aicoming', type: 'aicoming', title: 'AIComing 余额', accent: '#FB923C' },
  { id: 'doubao', type: 'doubao', title: '豆包', accent: '#60A5FA' },
  { id: 'autodl', type: 'autodl', title: 'AutoDL', accent: '#FF9F45' },
];
const SLOT_BY_ID = new Map(SLOTS.map((s) => [s.id, s]));

// Only cards that actually carry a number are rendered. This is what keeps
// unconfigured providers out of the HUD instead of showing empty shells.
// AIComing keys are different routes into the SAME account: every aic-* provider
// reports the same wallet. Show that wallet once, never the sum of the routes.
function sharedAicBalance(list) {
  const counts = new Map();
  for (const b of list) {
    const n = Number(b?.value);
    if (!Number.isFinite(n) || n < 0) continue;
    const key = n.toFixed(2);
    const hit = counts.get(key) || { value: n, count: 0 };
    hit.count += 1;
    counts.set(key, hit);
  }
  let best = null;
  for (const hit of counts.values()) {
    if (!best || hit.count > best.count || (hit.count === best.count && hit.value > best.value)) best = hit;
  }
  return best ? best.value : null;
}

function normalizeCard(c) {
  if (!c || c.id !== 'aicoming') return c;
  const list = (c.balances || []).filter((b) => b && b.text);
  if (!list.length) return c;
  const value = sharedAicBalance(list);
  if (value == null) return c;
  const note = list.length > 1 ? list.length + ' 个供应商共用同一额度' : c.note;
  return {
    ...c,
    balances: [],
    balance: { text: '¥' + value.toFixed(2), value, currency: 'CNY' },
    ...(note ? { note } : {}),
  };
}

function hasData(c) {
  if (!c || /^aic-/i.test(String(c.id))) return false;
  return !!(
    (c.windows && c.windows.length) ||
    (c.balances && c.balances.length) ||
    c.balance ||
    (c.instances && c.instances.length) ||
    (c.metrics && c.metrics.length) ||
    (c.wallet && c.wallet.balance != null)
  );
}

function decorate(card, slot) {
  if (!card) return card;
  return { ...card, title: card.title || slot?.title, accent: card.accent || slot?.accent || '#94A3B8' };
}

function mergeSameId(cards) {
  const out = [];
  const byId = new Map();
  for (const c of cards) {
    if (!c) continue;
    const prev = byId.get(c.id);
    if (!prev) { const copy = { ...c }; byId.set(c.id, copy); out.push(copy); continue; }
    if (c.id === 'aicoming') {
      prev.balances = [...(prev.balances || []), ...(c.balances || [])];
      prev.windows = [...(prev.windows || []), ...(c.windows || [])];
      prev.metrics = [...(prev.metrics || []), ...(c.metrics || [])];
      if (!prev.balance && c.balance) prev.balance = c.balance;
      if (!prev.subtitle && c.subtitle) prev.subtitle = c.subtitle;
      prev.status = prev.status === 'ok' || c.status === 'ok' ? 'ok' : prev.status;
    } else {
      prev.windows = [...(prev.windows || []), ...(c.windows || [])];
      prev.balances = [...(prev.balances || []), ...(c.balances || [])];
      prev.metrics = [...(prev.metrics || []), ...(c.metrics || [])];
      if (!prev.balance && c.balance) prev.balance = c.balance;
      if (!prev.subtitle && c.subtitle) prev.subtitle = c.subtitle;
      if (prev.source !== c.source && c.source) prev.sources = [...new Set([...(prev.sources || [prev.source]), c.source])];
      prev.status = prev.status === 'ok' || c.status === 'ok' ? 'ok' : prev.status;
    }
  }
  return out;
}

function windowCard(slot, r, extra = {}) {
  return {
    id: slot.id, type: slot.type, title: slot.title, accent: slot.accent,
    status: 'ok', subtitle: r.plan || '', windows: r.windows || [],
    source: extra.source || 'direct', readAt: new Date().toISOString(), ...extra,
  };
}

class Collector {
  constructor({ getSettings, emit }) {
    this.getSettings = getSettings;
    this.emit = emit;
    this.timer = null;
    this.running = false;
    this.queued = false;
    this.lastState = null;
    this.cache = this.loadCache();
  }
  cachePath() { return path.join(app.getPath('userData'), 'cache.json'); }
  loadCache() { try { return JSON.parse(fs.readFileSync(this.cachePath(), 'utf8')); } catch { return { cards: {} }; } }
  saveCache() {
    try {
      fs.mkdirSync(path.dirname(this.cachePath()), { recursive: true });
      fs.writeFileSync(this.cachePath(), JSON.stringify(this.cache, null, 1), 'utf8');
    } catch {}
  }
  start() { this.run('startup'); this.schedule(); }
  schedule() {
    clearInterval(this.timer);
    const s = this.getSettings();
    const sec = Math.max(15, Number(s.behavior.refreshSeconds) || 60);
    this.timer = setInterval(() => this.run('auto'), sec * 1000);
  }
  reschedule() { this.schedule(); }
  stop() { clearInterval(this.timer); this.timer = null; }

  staleOrMissing(id, slot, error) {
    const cached = this.cache.cards?.[id];
    if (cached) return { ...cached, status: 'stale', staleAt: cached.readAt || null, error, accent: cached.accent || slot?.accent };
    return {
      id, type: slot?.type || 'generic', title: slot?.title || id, accent: slot?.accent || '#94A3B8',
      status: 'unavailable', windows: [], error, source: 'none',
    };
  }

  async codexFallback() {
    const slot = SLOT_BY_ID.get('codex');
    try {
      const r = await readCodexQuota();
      if (r.ok && r.windows?.length) return windowCard(slot, r, { source: 'codex-cli' });
    } catch {}
    const login = creds.codexLogin();
    if (login?.access) {
      try {
        const r = await collectCodexHttp({ accessToken: login.access });
        if (r.ok) return windowCard(slot, { ...r, plan: r.plan || login.plan }, { source: 'wham' });
      } catch {}
    }
    return null;
  }

  async agyFallback() {
    const slot = SLOT_BY_ID.get('agy');
    try {
      const r = await collectAgy();
      if (r.ok && r.windows?.length) return windowCard(slot, r, { source: 'agy-cli' });
    } catch {}
    return null;
  }

  opencodeFallback(settings) {
    const slot = SLOT_BY_ID.get('opencode');
    const manual = (settings.sources.channels || []).find((c) => c && c.type === 'opencode' && c.apiKey);
    const key = manual?.apiKey || creds.providerKey('opencode-go');
    if (!key) return Promise.resolve(null);
    return collectOpenCode({ apiKey: key, baseUrl: manual?.baseUrl || 'https://opencode.ai' })
      .then((r) => (r.ok ? windowCard(slot, r, { source: manual ? 'manual' : 'magpie-key' }) : null))
      .catch(() => null);
  }

  workbuddyFallback(settings) {
    const jobs = [];
    const defs = [
      ['workbuddy-cn', 'workbuddy', 'www.workbuddy.cn', 'https://copilot.tencent.com'],
      ['workbuddy-intl', 'workbuddy-ai', 'www.workbuddy.ai', 'https://www.workbuddy.ai'],
    ];
    for (const [slotId, authId, domain, endpoint] of defs) {
      const slot = SLOT_BY_ID.get(slotId);
      const manual = (settings.sources.channels || []).find((c) => c && (c.type === slotId || c.type === authId) && c.apiKey);
      const auth = creds.pluginAuth(authId);
      const access = manual?.apiKey || auth?.access;
      if (!access) continue;
      jobs.push(collectWorkbuddy({
        access, uid: manual?.extra?.uid || auth?.uid || '',
        domain: manual?.extra?.domain || auth?.domain || domain,
        endpoint: manual?.baseUrl || endpoint,
      }).then((r) => (r.ok ? windowCard(slot, r, { source: manual ? 'manual' : 'plugin-auth' }) : null)).catch(() => null));
    }
    return jobs;
  }

  async run(trigger = 'auto') {
    if (this.running) { this.queued = true; return; }
    this.running = true;
    const settings = this.getSettings();
    const started = Date.now();
    this.emit('progress', { phase: 'start', trigger, at: started });
    try {
      const magpiePromise = settings.sources.autoDiscoverMagpie === false
        ? Promise.resolve({ ok: true, providers: [], disabled: true, elapsedMs: 0 })
        : collectMagpie({ timeoutMs: Number(settings.sources.magpieTimeoutMs) || 45000 });
      const autodlPromise = collectAutoDL(settings);
      const balancesPromise = settings.sources.autoDiscoverLocal === false
        ? Promise.resolve([])
        : collectBalances(settings).catch(() => []);
      const subsPromise = settings.sources.autoDiscoverLocal === false
        ? Promise.resolve([])
        : collectSubscriptions({ timeoutMs: Number(settings.sources.directTimeoutMs) || 15000 }).catch(() => []);
      const routersPromise = settings.sources.autoDiscoverLocal === false
        ? Promise.resolve([])
        : collectRouters(settings).catch(() => []);
      const [magpie, autodl, balances, subs, routers] = await Promise.all([magpiePromise, autodlPromise, balancesPromise, subsPromise, routersPromise]);

      const cards = [];
      if (magpie.ok) for (const c of magpie.providers) cards.push(decorate(c, SLOT_BY_ID.get(c.id)));
      cards.push(...balances);
      cards.push(...subs);
      cards.push(...routers);
      cards.push(autodlCard(autodl));

      const emitState = (phase) => {
        const merged = mergeSameId(cards).filter(hasData).map(normalizeCard);
        const state = {
          cards: this.order(merged, settings),
          meta: {
            startedAt: new Date(started).toISOString(), finishedAt: new Date().toISOString(),
            durationMs: Date.now() - started, trigger, phase,
            magpie: { ok: magpie.ok, error: magpie.error || null, count: magpie.count || 0, elapsedMs: magpie.elapsedMs || 0, via: magpie.via || null },
            autodl: { ok: autodl.ok, error: autodl.error || null, elapsedMs: autodl.elapsedMs || 0 },
          },
        };
        this.lastState = state;
        this.emit('state', state);
      };
      emitState('primary');

      const have = (id) => cards.some((c) => c.id === id && c.status === 'ok');
      const jobs = [];
      if (!have('codex')) jobs.push(this.codexFallback());
      if (!have('agy')) jobs.push(this.agyFallback());
      if (!have('opencode')) jobs.push(this.opencodeFallback(settings));
      if (!have('workbuddy-cn') || !have('workbuddy-intl')) jobs.push(...this.workbuddyFallback(settings));

      // Manual channels: user supplied keys/endpoints for anything Magpie cannot see.
      for (const ch of (settings.sources.channels || []).filter((c) => c && c.enabled !== false && c.id)) {
        const known = SLOT_BY_ID.get(ch.type);
        const job = collectChannel(known ? { ...ch, cardId: ch.cardId || known.id, label: ch.label || known.title } : ch, settings)
          .then((r) => r.card).catch((e) => ({
            id: ch.cardId || ('manual:' + ch.id), type: ch.type, title: ch.label || ch.type,
            status: 'error', windows: [], error: e.message, source: 'manual',
          }));
        jobs.push(job);
      }

      const results = await Promise.allSettled(jobs);
      for (const r of results) {
        if (r.status !== 'fulfilled' || !r.value) continue;
        const c = r.value;
        const idx = cards.findIndex((x) => x.id === c.id);
        if (idx >= 0) { if (cards[idx].status !== 'ok') cards[idx] = c; }
        else cards.push(c);
      }

      for (const c of cards) if (c.status === 'ok' && hasData(c)) this.cache.cards[c.id] = { ...c, cachedAt: Date.now() };
      this.saveCache();
      emitState('done');
    } catch (e) {
      this.emit('progress', { phase: 'error', error: e.message, at: Date.now() });
    } finally {
      this.running = false;
      if (this.queued) { this.queued = false; setTimeout(() => this.run('queued'), 50); }
    }
  }

  order(cards, settings) {
    const order = settings.appearance?.cardOrder || SLOTS.map((s) => s.id);
    const hidden = new Set(settings.appearance?.hidden || []);
    const rank = (id) => { const i = order.indexOf(id); return i < 0 ? 500 : i; };
    return cards.filter((c) => !hidden.has(c.id))
      .sort((a, b) => rank(a.id) - rank(b.id) || String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN'));
  }

  async power(uuid, action) {
    const settings = this.getSettings();
    const token = await resolveToken(settings);
    if (!token) return { ok: false, error: 'AUTODL_TOKEN 未配置' };
    const r = await power(token, uuid, action);
    if (r.ok) setTimeout(() => this.run('power'), 800);
    return r;
  }
}

module.exports = { Collector, SLOTS };
