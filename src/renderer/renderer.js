'use strict';
const $ = (id) => document.getElementById(id);
function reportError(where, err) {
  try {
    const text = err && err.stack ? err.stack : String(err);
    window.hud.log('error', 'renderer', where + ': ' + text);
  } catch {}
}
window.addEventListener('error', (e) => {
  if (e && e.target && e.target !== window) return;
  reportError('window.error', (e && (e.error || e.message)) || 'unknown');
});
window.addEventListener('unhandledrejection', (e) => reportError('unhandledrejection', e && e.reason));
let settings = null;
let state = null;
let busy = false;
let tickTimer = null;
let themeAccent = '#5EEAD4';
let lastAutoKey = '';
let autoTimer = null;
let resizeTimer = null;
let lastColumns = 0;

const SLOT_FALLBACK = {
  codex: '#5EEAD4', 'gemini-web': '#6FA8FF', agy: '#A78BFA', opencode: '#F59E0B',
  'workbuddy-cn': '#34D399', 'workbuddy-intl': '#22D3EE', aicoming: '#FB923C',
  doubao: '#60A5FA', autodl: '#FF9F45',
};

function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const SOURCE_LABELS = {
  magpie: 'Magpie', 'codex-cli': 'Codex CLI', wham: 'ChatGPT 直连', 'agy-cli': 'AGY 本地',
  'magpie-key': 'Magpie Key', 'plugin-auth': '本地登录', direct: '直连', manual: '手动', local: '本地', none: '',
};
function sourceBadge(card) {
  const raw = String(card.source || '');
  const ROUTER_LABELS = { ccswitch: 'CC Switch', cliproxy: 'CLIProxyAPI', codexruout: 'Codex Router' };
  const label = raw.startsWith('router:') ? (ROUTER_LABELS[raw.slice(7)] || '路由工具') : (SOURCE_LABELS[raw] || raw);
  if (!label) return '';
  return '<span class="src-badge" title="数据来源">' + esc(label) + '</span>';
}
function hexToHsl(hex) {
  let h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  if (!Number.isFinite(n)) return [170, 80, 60];
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let s = 0, hue = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) hue = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) hue = ((b - r) / d + 2) / 6;
    else hue = ((r - g) / d + 4) / 6;
  }
  return [Math.round(hue * 360), Math.round(s * 100), Math.round(l * 100)];
}
function hslToHex(h, s, l) {
  const sn = s / 100, ln = l / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = ln - c / 2;
  let rgb = [0, 0, 0];
  if (h < 60) rgb = [c, x, 0]; else if (h < 120) rgb = [x, c, 0]; else if (h < 180) rgb = [0, c, x];
  else if (h < 240) rgb = [0, x, c]; else if (h < 300) rgb = [x, 0, c]; else rgb = [c, 0, x];
  return '#' + rgb.map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
}
function pctColor(p) {
  if (p == null) return '#8FA3B8';
  if (p >= 50) return 'var(--ok)';
  if (p >= 20) return 'var(--warn)';
  return 'var(--bad)';
}
function fmtPct(p) { return p == null ? '—' : (Math.round(p * 10) / 10).toString().replace(/\.0$/, ''); }
function fmtReset(ts) {
  if (!ts) return '';
  const d = typeof ts === 'number' ? new Date(ts * 1000) : new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const diff = d.getTime() - Date.now();
  if (diff <= 0) return '已到期';
  const mins = Math.round(diff / 60000);
  if (mins < 60) return mins + ' 分钟后重置';
  const hours = Math.floor(mins / 60);
  if (hours < 48) return hours + ' 小时 ' + (mins % 60) + ' 分后重置';
  return Math.round(hours / 24) + ' 天后重置';
}
function statusChip(card) {
  if (card.status === 'ok') return '<span class="chip ok">正常</span>';
  if (card.status === 'stale') return '<span class="chip warn">缓存</span>';
  if (card.status === 'unavailable') return '<span class="chip">未配置</span>';
  return '<span class="chip bad">异常</span>';
}
function bar(percent) {
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  const tone = p < 20 ? ' low' : p < 50 ? ' mid' : '';
  return '<div class="bar' + tone + '" style="--pct:' + p + '%"><span class="bar-fill"><span class="bar-stars"></span></span><span class="bar-sheen"></span></div>';
}
function fmtNum(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}
function unitLabel(u) {
  const s = String(u || '');
  if (/^credits?$/i.test(s)) return '积分';
  if (/^tokens?$/i.test(s)) return 'tokens';
  if (/^requests?$/i.test(s)) return '次';
  return s;
}
function localizeDisplay(v) {
  const s = String(v == null ? '' : v);
  if (/^available$/i.test(s)) return '可用';
  if (/^unavailable$/i.test(s)) return '不可用';
  if (/^unknown$/i.test(s)) return '未知';
  return s;
}
function windowRow(w) {
  if (w.text && w.display) {
    return '<div class="win"><div class="win-top"><span class="win-name">' + esc(w.name) + '</span></div>' +
      '<div class="win-reset" style="color:var(--text);font-size:calc(var(--fs)*0.78)">' + esc(localizeDisplay(w.display)) + '</div></div>';
  }
  if (w.disabled) {
    return '<div class="win disabled"><div class="win-top"><span class="win-name">' + esc(w.name) +
      '</span><span class="win-pct" style="color:var(--muted)">未开放</span></div></div>';
  }
  const p = w.remaining;
  const reset = fmtReset(w.resetsAt);
  const limit = Number(w.limit);
  const used = Number(w.amount);
  let amt = '';
  if (Number.isFinite(limit) && limit > 0) {
    const remain = Number.isFinite(used) ? Math.max(0, limit - used) : (p != null ? limit * p / 100 : null);
    amt = '<div class="win-amt">剩余 <b>' + fmtNum(remain) + '</b> / 总量 ' + fmtNum(limit) + ' ' + esc(unitLabel(w.unit)) + '</div>';
  }
  return '<div class="win"><div class="win-top"><span class="win-name">' + esc(w.name) + '</span>' +
    '<span class="win-pct" style="color:' + pctColor(p) + '">' + fmtPct(p) + '<small>%</small></span></div>' +
    (reset ? '<div class="win-reset">' + esc(reset) + '</div>' : '') + amt + bar(p) + '</div>';
}
const ICONS = {
  codex: 'openai.svg', 'gemini-web': 'gemini.svg', agy: 'antigravity.png',
  opencode: 'opencode.svg', 'workbuddy-cn': 'workbuddy.svg', 'workbuddy-intl': 'workbuddy-ai.svg',
  aicoming: 'aicoming.svg', doubao: 'doubao.png', autodl: 'autodl.png',
  'google-ai-studio': 'google.svg', 'aic-claude': 'anthropic.svg', 'aic-image': 'openai.svg', deepseek: 'deepseek.svg',
};

function iconFile(card) {
  const key = String(card.id || card.type || '');
  if (ICONS[key]) return ICONS[key];
  const t = String(card.title || '') + ' ' + key;
  if (/codex|openai/i.test(t)) return 'openai.svg';
  if (/gemini/i.test(t)) return 'gemini.svg';
  if (/agy|antigravity/i.test(t)) return 'antigravity.png';
  if (/opencode/i.test(t)) return 'opencode.svg';
  if (/workbuddy.*(国际|ai)|workbuddy-ai/i.test(t)) return 'workbuddy-ai.svg';
  if (/workbuddy/i.test(t)) return 'workbuddy.svg';
  if (/aicoming/i.test(t)) return 'aicoming.svg';
  if (/豆包|doubao/i.test(t)) return 'doubao.png';
  if (/autodl/i.test(t)) return 'autodl.png';
  if (/google|studio/i.test(t)) return 'google.svg';
  if (/claude|anthropic/i.test(t)) return 'anthropic.svg';
  if (/deepseek/i.test(t)) return 'deepseek.svg';
  if (/image|绘图|生图/i.test(t)) return 'openai.svg';
  return 'generic.svg';
}

function iconMarkup(card) {
  return '<span class="card-ico"><img src="icons/' + iconFile(card) + '" alt="" draggable="false" /></span>';
}

function renderCard(card) {
  const themed = settings?.appearance?.themeCards !== false;
  const accent = themed ? themeAccent : (card.accent || SLOT_FALLBACK[card.id] || '#94A3B8');
  const cls = 'card ' + (card.status === 'stale' ? 'stale' : '') + (card.status === 'error' ? ' error' : '');
  let body = '';
  if (card.instances) {
    body += card.instances.length ? card.instances.map(renderInstance).join('') : '<div class="empty">没有实例</div>';
    if (card.wallet && card.wallet.balance != null) {
      body += '<div class="big-balance"><span class="num">¥' + card.wallet.balance.toFixed(2) + '</span><span class="unit">余额</span></div>';
      body += '<div class="metrics"><div class="metric"><span>累计消费</span><b>¥' + (card.wallet.spent ?? '—') + '</b></div>' +
        (card.wallet.voucher != null ? '<div class="metric"><span>代金券</span><b>¥' + card.wallet.voucher + '</b></div>' : '') + '</div>';
    }
  } else if (card.balances && card.balances.length) {
    body += card.balances.map((b) => '<div class="metric"><span>' + esc(b.label) + '</span><b>' + esc(b.text) + '</b></div>').join('');
    if (card.wallet) body += '';
  } else if (card.balance) {
    const txt = String(card.balance.text || '');
    const num = txt.replace(/[^0-9.\-]/g, '');
    const sym = txt.replace(/[0-9.\-]/g, '').trim() || (card.balance.currency === 'USD' ? '$' : '¥');
    body += '<div class="big-balance"><span class="num">' + esc(sym + (num || '—')) + '</span><span class="unit">可用</span></div>';
    if (card.metrics && card.metrics.length) {
      body += '<div class="metrics">' + card.metrics.filter((m) => m.label !== '剩余').map((m) => '<div class="metric"><span>' + esc(m.label) + '</span><b>' + esc(m.value) + '</b></div>').join('') + '</div>';
    }
  }
  if (card.windows && card.windows.length) body += card.windows.map(windowRow).join('');
  if (card.note) body += '<div class="note">' + esc(card.note) + '</div>';
  if (card.error && card.status !== 'ok') body += '<div class="err-line">' + esc(card.error) + '</div>';
  if (card.staleAt) body += '<div class="note">上次成功 ' + new Date(card.staleAt).toLocaleTimeString('zh-CN') + '</div>';
  const subLine = sourceBadge(card) + (card.subtitle ? '<span class="sub-text">' + esc(card.subtitle) + '</span>' : '') + statusChip(card);
  const grow = 1 + (card.windows?.length || 0) + (card.instances?.length || 0) * 3 + (card.balances?.length || 0);
  return '<section class="' + cls + '" style="--accent:' + accent + ';flex-grow:' + grow + '" data-id="' + esc(card.id) + '">' +
    '<div class="card-head">' + iconMarkup(card) + '<div class="card-title">' + esc(card.title) + '</div></div>' +
    '<div class="card-sub">' + subLine + '</div>' +
    body + '</section>';
}
function renderInstance(it) {
  const running = it.status === 'running';
  const u = it.usage;
  const gpu = [it.usage?.gpuName || it.gpu, it.gpuAmount ? 'x' + it.gpuAmount : ''].filter(Boolean).join(' ');
  const gpuText = u && u.gpu ? ((u.gpu.utilPercent == null ? '' : u.gpu.utilPercent + '% · ') + u.gpu.usedGb + (u.gpu.totalGb == null ? 'G' : '/' + u.gpu.totalGb + 'G')) : '';
  const metrics = u ? [
    ['CPU', u.cpuPercent == null ? '—' : Math.round(u.cpuPercent) + '%'],
    ['MEM', u.memUsedGb == null ? '—' : u.memUsedGb + '/' + (u.memLimitGb ?? '?') + 'G'],
    ['DISK', u.diskUsedGb == null ? '—' : u.diskUsedGb + '/' + (u.diskTotalGb ?? '?') + 'G'],
    ['GPU', gpuText || (running ? (u.monitorPort ? '读取失败' : '未监控') : '—'),
      gpuText ? (u.gpu.source === 'panel' ? '利用率 / 显存已用（实例内 AutoPanel 监控接口，5 秒采样）' : u.gpu.source === 'jupyter' ? '利用率 / 显存（实例内 Jupyter 执行 nvidia-smi）' : '显存占用（实例内 6006 自定义服务）') : (running ? '实例内 AutoPanel 监控与 6006 自定义服务都读不到 GPU；确认实例已完全启动。' : '实例已关机')],
  ] : [];
  return '<div class="inst">' +
    '<div class="inst-head"><span class="dot" style="--accent:' + (running ? 'var(--ok)' : 'var(--faint)') + '"></span>' +
    '<span class="inst-name">' + esc(it.name || it.uuid.slice(0, 12)) + '</span>' +
    '<button class="power ' + (running ? 'on' : '') + '" data-power="' + esc(it.uuid) + '" data-action="' + (running ? 'off' : 'on') + '" title="' + (running ? '关机' : '开机') + '">⏻</button></div>' +
    '<div class="inst-gpu-line">' + esc(gpu || it.status) + '</div>' +
    (metrics.length ? '<div class="inst-metrics' + (running ? '' : ' idle') + '">' + metrics.map(([k, v, hint]) => '<div class="inst-metric"' + (hint ? ' title="' + esc(hint) + '"' : '') + '><span>' + k + '</span><b>' + esc(v) + '</b></div>').join('') + '</div>' : '') +
    '<div class="inst-foot">' + (it.region ? '<span>' + esc(it.region) + '</span>' : '') +
    (!running && u && u.validAt ? '<span>上次 ' + esc(String(u.validAt).slice(5, 16).replace('T', ' ')) + '</span>' : '') +
    (u && u.pricePerHour != null ? '<span>¥' + u.pricePerHour + '/h</span>' : '') +
    (running && it.startedAt ? '<span>' + esc(String(it.startedAt).replace('T', ' ').slice(5, 16)) + '</span>' : '') +
    '</div></div>';
}
function distribute(cards, n) {
  const cols = Array.from({ length: n }, () => ({ items: [], h: 0 }));
  for (const c of cards) {
    let h = 54;
    if (c.windows) h += c.windows.length * 52;
    if (c.balances) h += c.balances.length * 22;
    if (c.balance) h += 60;
    if (c.metrics) h += Math.ceil(c.metrics.length / 2) * 20;
    if (c.instances) h += 40 + c.instances.reduce((s, it) => s + 64 + (it.usage ? 56 : 0), 0);
    if (c.note) h += 20;
    cols.sort((x, y) => x.h - y.h);
    cols[0].items.push(c);
    cols[0].h += h;
  }
  return cols.map((c) => c.items);
}
function autoColumns() {
  const w = window.innerWidth || 560;
  return Math.max(1, Math.min(3, Math.floor((w - 14) / 248)));
}
function effectiveColumns() {
  const set = Number(settings?.appearance?.columns);
  if (Number.isFinite(set) && set >= 1 && set <= 3) return set;
  return autoColumns();
}
function render(next) {
  state = next;
  if (!state) return;
  const cards = state.cards || [];
  const n = effectiveColumns();
  const cols = distribute(cards, n);
  $('grid').style.gridTemplateColumns = 'repeat(' + n + ', minmax(0, 1fr))';
  $('grid').innerHTML = cols.map((items) => '<div class="col">' + items.map(renderCard).join('') + '</div>').join('');
  const m = state.meta || {};
  const okCount = cards.filter((c) => c.status === 'ok').length;
  const badCount = cards.filter((c) => c.status !== 'ok').length;
  $('subtitle').textContent = cards.length + ' 个来源' + (okCount !== cards.length ? ' · ' + (cards.length - okCount) + ' 个缓存' : '') + (m.magpie && m.magpie.ok ? ' · Magpie 已连接' : ' · Magpie 离线');
  $('liveDot').className = 'live-dot' + (badCount ? ' err' : '');
  $('statusText').textContent = m.finishedAt ? '更新于 ' + new Date(m.finishedAt).toLocaleTimeString('zh-CN') + ' · 用时 ' + ((m.durationMs || 0) / 1000).toFixed(1) + 's' : '等待采集';
  const src = cards.reduce((acc, c) => { const k = c.source || 'none'; acc[k] = (acc[k] || 0) + 1; return acc; }, {});
  const directCount = (src.direct || 0) + (src.wham || 0) + (src['codex-cli'] || 0) + (src['agy-cli'] || 0);
  const localCount = (src['plugin-auth'] || 0) + (src['magpie-key'] || 0);
  const routerCount = Object.keys(src).filter((k) => k.startsWith('router:')).reduce((n, k) => n + src[k], 0);
  $('footLeft').textContent = 'MAGPIE ' + (src.magpie || 0) + ' · 直连 ' + directCount + (localCount ? ' · 本地 ' + localCount : '') + (routerCount ? ' · 路由 ' + routerCount : '');
  const ver = m && m.version ? String(m.version) : '';
  if (ver) $('footRight').textContent = 'v' + ver;
  updateCountdown();
  scheduleAutosize(cards);
}

function rebalance(cards) {
  const grid = $('grid');
  if (!grid.children.length) return false;
  const prevFlex = grid.style.flex;
  const prevHeight = grid.style.height;
  grid.style.flex = '0 0 auto';
  grid.style.height = 'auto';
  const heights = new Map();
  for (const el of grid.querySelectorAll('.card')) heights.set(el.dataset.id, el.offsetHeight);
  const current = Array.from(grid.children).map((col) =>
    Array.from(col.children).reduce((s, el) => s + (heights.get(el.dataset.id) || 0) + 10, 0));
  grid.style.flex = prevFlex;
  grid.style.height = prevHeight;
  if (!heights.size) return false;
  const n = effectiveColumns();
  const buckets = Array.from({ length: n }, () => ({ items: [], h: 0 }));
  for (const c of cards) {
    buckets.sort((a, b) => a.h - b.h);
    buckets[0].items.push(c);
    buckets[0].h += (heights.get(c.id) || 120) + 10;
  }
  const maxCurrent = Math.max(...current);
  const maxAfter = Math.max(...buckets.map((b) => b.h));
  if (maxAfter >= maxCurrent - 8) return false;
  grid.innerHTML = buckets.map((b) => '<div class="col">' + b.items.map(renderCard).join('') + '</div>').join('');
  return true;
}

function measureContent() {
  const grid = $('grid');
  if (!grid.children.length) return null;
  // Let the grid take its natural height for one synchronous layout pass: this
  // is the exact height the cards need, with no estimate involved.
  const prevFlex = grid.style.flex;
  const prevHeight = grid.style.height;
  grid.style.flex = '0 0 auto';
  grid.style.height = 'auto';
  const content = grid.offsetHeight;
  grid.style.flex = prevFlex;
  grid.style.height = prevHeight;
  const chrome = document.querySelector('.titlebar').offsetHeight
    + document.querySelector('.statusbar').offsetHeight
    + document.querySelector('.footer').offsetHeight;
  return { content, chrome };
}
function scheduleAutosize(cards) {
  if (!cards.length) return;
  const key = cards.map((c) => [c.id, c.windows?.length || 0, c.balances?.length || 0, c.instances?.length || 0, c.metrics?.length || 0, c.balance ? 1 : 0].join(':')).join('|');
  if (key === lastAutoKey) return;
  lastAutoKey = key;
  clearTimeout(autoTimer);
  autoTimer = setTimeout(() => {
    rebalance(cards);
    const m = measureContent();
    if (!m) return;
    window.hud.autosize(Math.round(m.content + m.chrome + 2));
  }, 450);
}
function applyScale() {
  const base = Number(settings?.appearance?.fontSize) || 13;
  const w = window.innerWidth || 560;
  const s = Math.max(0.88, Math.min(1.12, w / 620));
  const root = document.documentElement.style;
  root.setProperty('--ui-scale', String(s));
  root.setProperty('--fs', (base * s).toFixed(2) + 'px');
  root.setProperty('--gap', (10 * s).toFixed(1) + 'px');
  root.setProperty('--pad', (12 * s).toFixed(1) + 'px');
}
function applySettings(s) {
  settings = s;
  const a = s.appearance, b = s.behavior;
  const root = document.documentElement.style;
  root.setProperty('--font', a.fontFamily);
  themeAccent = a.accent || '#5EEAD4';
  const [hue, sat, lit] = hexToHsl(themeAccent);
  root.setProperty('--accent-2', hslToHex((hue + 42) % 360, Math.min(100, sat + 6), Math.min(78, lit + 6)));
  root.setProperty('--accent-deep', hslToHex((hue + 320) % 360, sat, Math.max(28, lit - 18)));
  applyScale();
  root.setProperty('--panel-alpha', String(a.panelAlpha ?? 0.78));
  root.setProperty('--card-alpha', String(a.cardAlpha ?? 0.7));
  root.setProperty('--blur', (a.blur ?? 22) + 'px');
  root.setProperty('--radius', (a.radius ?? 18) + 'px');
  root.setProperty('--accent', a.accent || '#5EEAD4');
  root.setProperty('--dock-peek', (b.edgeDockPeek || 8) + 'px');
  if (a.backgroundImage) {
    root.setProperty('--bg-image', 'url("' + a.backgroundImage + '")');
    root.setProperty('--bg-fit', a.backgroundFit || 'cover');
  } else {
    root.setProperty('--bg-image', 'none');
  }
  const cols = effectiveColumns();
  root.setProperty('--cols', String(cols));
  lastAutoKey = '';
  const gridEl = document.getElementById('grid');
  if (gridEl) gridEl.style.gridTemplateColumns = 'repeat(' + cols + ', minmax(0, 1fr))';
  document.body.classList.toggle('compact', a.density === 'compact');
  $('hud').classList.toggle('no-grid', !a.showGrid);
  $('btnPin').classList.toggle('active', !!b.alwaysOnTop);
}
function renderCheckinFoot(st) {
  const el = $('footCheckin');
  if (!el) return;
  if (!st) { el.textContent = '签到 —'; return; }
  const groups = [];
  if (st.workbuddy !== false) groups.push({ label: 'WorkBuddy', ids: ['workbuddy-cn', 'workbuddy-ai'] });
  if (st.doubao !== false) groups.push({ label: '豆包', ids: ['doubao'] });
  const settled = groups.filter((g) => g.ids.every((id) => {
    const r = st.results && st.results[id];
    return r && (r.status === 'done' || r.status === 'skip');
  }));
  el.textContent = '签到 ' + settled.length + '/' + groups.length;
  el.classList.toggle('ok', groups.length > 0 && settled.length === groups.length);
  el.title = groups.map((g) => g.label + '：' + g.ids.map((id) => {
    const r = st.results && st.results[id];
    return r ? r.message : '未运行';
  }).join(' / ')).join('\n');
}
function updateCountdown() {
  if (!state || !state.meta || !state.meta.finishedAt || !settings) return;
  const next = new Date(state.meta.finishedAt).getTime() + (settings.behavior.refreshSeconds || 60) * 1000;
  const left = Math.max(0, Math.round((next - Date.now()) / 1000));
  $('countdown').textContent = busy ? '采集中…' : left + 's 后刷新';
}
async function doRefresh() {
  if (busy) return;
  busy = true;
  $('btnRefresh').classList.add('spin');
  $('liveDot').className = 'live-dot busy';
  $('statusText').textContent = '正在采集…';
  updateCountdown();
  await window.hud.refresh();
}
window.addEventListener('resize', () => {
  applyScale();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!settings || !state) return;
    const n = effectiveColumns();
    if (n !== lastColumns) {
      lastColumns = n;
      render(state);
      return;
    }
    const m = measureContent();
    if (!m) return;
    const need = Math.round(m.content + m.chrome + 2);
    if (need > window.innerHeight + 6) window.hud.autosize(need);
  }, 350);
});
function bind() {
  $('btnRefresh').onclick = doRefresh;
  $('btnSettings').onclick = () => window.hud.openSettings();
  $('btnPin').onclick = async () => { const on = await window.hud.windowAction('pin'); $('btnPin').classList.toggle('active', !!on); };
  $('btnHide').onclick = () => window.hud.windowAction('hide');
  $('btnClose').onclick = () => window.hud.windowAction('close');
  $('grid').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-power]');
    if (!btn) return;
    btn.disabled = true;
    const r = await window.hud.power(btn.dataset.power, btn.dataset.action);
    btn.disabled = false;
    if (!r || !r.ok) { btn.title = (r && r.error) || '操作失败'; btn.style.color = 'var(--bad)'; }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F5' || (e.ctrlKey && e.key.toLowerCase() === 'r')) { e.preventDefault(); doRefresh(); }
  });
}
function setBackdrop(payload) {
  const el = document.getElementById('glassBackdrop');
  if (!el || !payload || !payload.url) return;
  el.style.backgroundImage = 'url("' + payload.url + '")';
  el.classList.add('ready');
}

async function main() {
  bind();
  const init = await window.hud.init();
  applySettings(init.settings);
  if (init.backdrop) setBackdrop(init.backdrop);
  window.hud.onBackdrop(setBackdrop);
  if (init.state) render(init.state);
  window.hud.onState((s) => { busy = false; $('btnRefresh').classList.remove('spin'); render(s); });
  window.hud.onProgress((p) => {
    if (p.phase === 'start') { busy = true; $('btnRefresh').classList.add('spin'); $('liveDot').className = 'live-dot busy'; $('statusText').textContent = '正在采集…'; updateCountdown(); }
    if (p.phase === 'error') { busy = false; $('btnRefresh').classList.remove('spin'); $('liveDot').className = 'live-dot err'; $('statusText').textContent = '采集失败：' + (p.error || ''); }
  });
  window.hud.onSettings((s) => { applySettings(s); if (state) render(state); });
  window.hud.onDock((d) => { document.body.dataset.dock = (d && d.edge) || ''; });
  window.hud.checkinStatus().then(renderCheckinFoot).catch(() => {});
  window.hud.onCheckin(renderCheckinFoot);
  setInterval(updateCountdown, 1000);
}
main().catch((e) => {
  reportError('renderer.main', e);
  try { $('statusText').textContent = '界面初始化失败：' + (e && e.message ? e.message : e); } catch {}
});
