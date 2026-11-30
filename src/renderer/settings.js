'use strict';
const $ = (id) => document.getElementById(id);
let S = null;
let editingId = null;

function deepSet(obj, path, value) {
  const parts = path.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) { o[parts[i]] = o[parts[i]] || {}; o = o[parts[i]]; }
  o[parts[parts.length - 1]] = value;
  return obj;
}
function patch(obj) { return window.hud.patchSettings(obj); }
let saveTimer = null;
function queue(p) { clearTimeout(saveTimer); saveTimer = setTimeout(() => patch(p), 120); }

const SWATCHES = [
  '#5EEAD4', '#22D3EE', '#38BDF8', '#60A5FA', '#818CF8', '#A78BFA', '#C084FC', '#E879F9',
  '#F472B6', '#FB7185', '#F87171', '#FB923C', '#FBBF24', '#A3E635', '#34D399', '#94A3B8',
];

function markSwatch(color) {
  const c = String(color || '').toLowerCase();
  document.querySelectorAll('#swatches .swatch').forEach((el) => {
    el.classList.toggle('active', el.dataset.color.toLowerCase() === c);
  });
}

function applyAccent(color) {
  document.documentElement.style.setProperty('--accent', color);
  markSwatch(color);
}

function renderSwatches() {
  const box = $('swatches');
  if (!box) return;
  box.innerHTML = SWATCHES.map((c) => '<button class="swatch" data-color="' + c + '" style="--sw:' + c + '" title="' + c + '"></button>').join('');
  box.querySelectorAll('.swatch').forEach((el) => {
    el.onclick = () => {
      const c = el.dataset.color;
      $('accent').value = c;
      applyAccent(c);
      queue({ appearance: { accent: c } });
    };
  });
  markSwatch($('accent').value);
}

function fill() {
  const a = S.appearance, b = S.behavior, src = S.sources;
  $('fontFamily').value = a.fontFamily || '';
  $('fontSize').value = a.fontSize; $('fontSizeVal').textContent = a.fontSize + 'px';
  $('panelAlpha').value = a.panelAlpha; $('panelAlphaVal').textContent = Math.round(a.panelAlpha * 100) + '%';
  $('cardAlpha').value = a.cardAlpha; $('cardAlphaVal').textContent = Math.round(a.cardAlpha * 100) + '%';
  $('blur').value = a.blur; $('blurVal').textContent = a.blur + 'px';
  $('radius').value = a.radius; $('radiusVal').textContent = a.radius + 'px';
  $('accent').value = a.accent || '#5EEAD4';
  applyAccent(a.accent || '#5EEAD4');
  $('bgImage').value = a.backgroundImage || '';
  $('showGrid').checked = !!a.showGrid;
  $('compact').checked = a.density === 'compact';
  $('columns').value = String(a.columns || 2);
  $('acrylic').checked = !!a.acrylic;
  $('contentProtection').checked = !!a.contentProtection;
  $('autoMagpie').checked = src.autoDiscoverMagpie !== false;
  $('magpieTimeout').value = src.magpieTimeoutMs || 45000;
  $('refreshSeconds').value = b.refreshSeconds || 60;
  $('opacity').value = b.opacity || 1; $('opacityVal').textContent = Math.round((b.opacity || 1) * 100) + '%';
  $('alwaysOnTop').checked = !!b.alwaysOnTop;
  $('autostart').checked = !!b.autostart;
  $('closeToTray').checked = b.closeToTray !== false;
  $('edgeDock').checked = b.edgeDock !== false;
  $('edgeDockPeek').value = b.edgeDockPeek || 8;
  $('startMinimized').checked = !!b.startMinimized;
  const ck = S.checkin || {};
  $('checkinEnabled').checked = ck.enabled !== false;
  $('checkinTime').value = ck.time || '09:20';
  $('checkinWorkbuddy').checked = ck.workbuddy !== false;
  $('checkinDoubao').checked = ck.doubao !== false;
  $('doubaoCookie').value = ck.doubaoCookie || '';
  window.hud.checkinStatus().then(renderCheckin).catch(() => {});
  renderChannels();
  renderPresets();
  renderLogins();
}
function renderChannels() {
  const list = (S.sources.channels || []);
  $('channels').innerHTML = list.length ? list.map((c) => (
    '<div class="channel" data-id="' + c.id + '">' +
    '<input type="checkbox" ' + (c.enabled !== false ? 'checked' : '') + ' data-act="toggle" title="启用" />' +
    '<span class="name">' + esc(c.label || c.type) + '</span><span class="type">' + esc(c.type) + (c.baseUrl ? ' · ' + esc(c.baseUrl) : '') + '</span>' +
    '<span class="spacer"></span><button data-act="edit">编辑</button><button data-act="del">删除</button></div>'
  )).join('') : '<div class="hint">尚未添加手动渠道。没有 Magpie 时，在这里填入各平台的 Key / Cookie。</div>';
}
const PRESETS = [
  { title: '302.AI', base: 'https://api.302.ai' },
  { title: 'AiHubMix', base: 'https://aihubmix.com' },
  { title: 'PackyCode', base: 'https://api.packycode.com' },
  { title: 'DuckCoding', base: 'https://api.duckcoding.ai' },
  { title: 'Cubence', base: 'https://api.cubence.com' },
  { title: 'GPTGOD', base: 'https://api.gptgod.online' },
  { title: 'AICodeMirror', base: 'https://api.aicodemirror.com' },
  { title: 'OpenRouter', base: 'https://openrouter.ai/api/v1' },
  { title: 'SiliconFlow', base: 'https://api.siliconflow.cn' },
  { title: 'DeepSeek', base: 'https://api.deepseek.com' },
  { title: 'Moonshot / Kimi', base: 'https://api.moonshot.cn' },
  { title: 'Novita AI', base: 'https://api.novita.ai' },
  { title: 'Together AI', base: 'https://api.together.xyz' },
  { title: 'Fireworks AI', base: 'https://api.fireworks.ai' },
  { title: 'Chutes', base: 'https://llm.chutes.ai' },
  { title: 'Nebius', base: 'https://api.studio.nebius.ai' },
];
function renderPresets() {
  const el = $('presets');
  if (!el) return;
  el.innerHTML = PRESETS.map((p) =>
    '<button class="preset" data-base="' + esc(p.base) + '" data-title="' + esc(p.title) + '">' + esc(p.title) + '</button>').join('');
}
async function renderLogins() {
  const el = $('logins');
  if (!el) return;
  el.innerHTML = '<div class="hint">正在检测本机登录…</div>';
  try {
    const list = await window.hud.scanLogins();
    el.innerHTML = (list || []).map((x) =>
      '<div class="channel"><span class="name">' + esc(x.title) + '</span><span class="type">' + esc(x.detail) + '</span>' +
      '<span class="spacer"></span><span class="chip ' + (x.available ? 'ok' : '') + '">' + (x.available ? '已登录' : '未检测到') + '</span></div>').join('');
  } catch (e) { el.innerHTML = '<div class="hint">检测失败：' + esc(e.message) + '</div>'; }
}
function renderCheckin(st) {
  const el = $('checkinResults');
  if (!el) return;
  if (!st) { el.innerHTML = '<div class="hint">尚未签到</div>'; return; }
  const names = { 'workbuddy-cn': 'WorkBuddy 国内', 'workbuddy-ai': 'WorkBuddy 国际', doubao: '豆包' };
  el.innerHTML = ['workbuddy-cn', 'workbuddy-ai', 'doubao'].map((id) => {
    const r = (st.results || {})[id];
    if (!r) return '<div class="channel"><span class="name">' + names[id] + '</span><span class="type">等待首次运行</span><span class="spacer"></span><span class="chip">未运行</span></div>';
    const cls = r.status === 'done' ? 'ok' : (r.status === 'fail' ? 'bad' : (r.status === 'skip' ? 'warn' : ''));
    const word = r.status === 'done' ? '已签到' : (r.status === 'fail' ? '失败' : (r.status === 'skip' ? '不可用' : '进行中'));
    const at = r.at ? new Date(r.at).toLocaleString('zh-CN') : '';
    return '<div class="channel"><span class="name">' + esc(r.title || names[id]) + '</span><span class="type">' + esc(r.message || '') + (at ? ' · ' + at : '') + '</span><span class="spacer"></span><span class="chip ' + cls + '">' + word + '</span></div>';
  }).join('');
  const hint = $('checkinHint');
  if (hint) hint.textContent = st.running ? '正在签到…' : (st.lastRunAt ? '上次运行 ' + new Date(st.lastRunAt).toLocaleString('zh-CN') : '');
}
async function runCheckin(only) {
  const ids = ['btnCheckinAll', 'btnCheckinWb', 'btnCheckinDb'];
  ids.forEach((id) => { $(id).disabled = true; });
  $('checkinHint').textContent = '正在签到…';
  try { renderCheckin(await window.hud.checkinRun(only)); }
  catch (e) { $('checkinHint').textContent = '签到失败：' + e.message; }
  finally { ids.forEach((id) => { $(id).disabled = false; }); }
}
function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

async function saveChannel() {
  const type = $('chType').value;
  const label = $('chLabel').value.trim() || type;
  const baseUrl = $('chBase').value.trim();
  const apiKey = $('chKey').value;
  const cookie = $('chCookie').value;
  let extra = {};
  try { if ($('chMap').value.trim()) extra.map = JSON.parse($('chMap').value); } catch { $('chHint').textContent = '字段映射不是合法 JSON'; return; }
  const list = (S.sources.channels || []).slice();
  if (editingId) {
    const i = list.findIndex((c) => c.id === editingId);
    if (i >= 0) list[i] = { ...list[i], type, label, baseUrl, apiKey, cookie, extra };
  } else {
    list.push({ id: 'ch-' + Date.now().toString(36), type, label, baseUrl, apiKey, cookie, extra, enabled: true });
  }
  S = await patch({ sources: { channels: list } });
  editingId = null;
  $('chHint').textContent = '已保存';
  $('chKey').value = ''; $('chCookie').value = ''; $('chMap').value = '';
  fill();
  window.hud.refresh();
}
function editChannel(id) {
  const c = (S.sources.channels || []).find((x) => x.id === id);
  if (!c) return;
  editingId = id;
  $('chType').value = c.type; $('chLabel').value = c.label || ''; $('chBase').value = c.baseUrl || '';
  $('chKey').value = c.apiKey || ''; $('chCookie').value = c.cookie || '';
  $('chMap').value = c.extra && c.extra.map ? JSON.stringify(c.extra.map, null, 0) : '';
  $('chHint').textContent = '正在编辑 ' + (c.label || c.type);
}
async function removeChannel(id) {
  const list = (S.sources.channels || []).filter((c) => c.id !== id);
  S = await patch({ sources: { channels: list } });
  fill();
}
function bind() {
  document.querySelectorAll('.tab').forEach((t) => t.onclick = () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === t.dataset.tab));
  });
  $('btnClose').onclick = () => window.close();
  const bindRange = (id, valId, fmt, path, transform) => {
    $(id).oninput = (e) => {
      const v = Number(e.target.value);
      if (valId) $(valId).textContent = fmt(v);
      queue(deepSet({}, path, transform ? transform(v) : v));
    };
  };
  bindRange('fontSize', 'fontSizeVal', (v) => v + 'px', 'appearance.fontSize');
  bindRange('panelAlpha', 'panelAlphaVal', (v) => Math.round(v * 100) + '%', 'appearance.panelAlpha');
  bindRange('cardAlpha', 'cardAlphaVal', (v) => Math.round(v * 100) + '%', 'appearance.cardAlpha');
  bindRange('blur', 'blurVal', (v) => v + 'px', 'appearance.blur');
  bindRange('radius', 'radiusVal', (v) => v + 'px', 'appearance.radius');
  bindRange('opacity', 'opacityVal', (v) => Math.round(v * 100) + '%', 'behavior.opacity');
  $('fontFamily').oninput = (e) => queue({ appearance: { fontFamily: e.target.value } });
  $('fontPreset').onchange = (e) => { if (e.target.value) { $('fontFamily').value = e.target.value; queue({ appearance: { fontFamily: e.target.value } }); } };
  $('accent').oninput = (e) => { applyAccent(e.target.value); queue({ appearance: { accent: e.target.value } }); };
  renderSwatches();
  $('showGrid').onchange = (e) => queue({ appearance: { showGrid: e.target.checked } });
  $('compact').onchange = (e) => queue({ appearance: { density: e.target.checked ? 'compact' : 'comfortable' } });
  $('columns').onchange = (e) => queue({ appearance: { columns: Number(e.target.value) } });
  $('acrylic').onchange = (e) => queue({ appearance: { acrylic: e.target.checked } });
  $('contentProtection').onchange = (e) => queue({ appearance: { contentProtection: e.target.checked } });
  $('autoMagpie').onchange = (e) => queue({ sources: { autoDiscoverMagpie: e.target.checked } });
  $('magpieTimeout').onchange = (e) => queue({ sources: { magpieTimeoutMs: Number(e.target.value) } });
  $('refreshSeconds').onchange = (e) => queue({ behavior: { refreshSeconds: Number(e.target.value) } });
  $('alwaysOnTop').onchange = (e) => queue({ behavior: { alwaysOnTop: e.target.checked } });
  $('autostart').onchange = (e) => queue({ behavior: { autostart: e.target.checked } });
  $('closeToTray').onchange = (e) => queue({ behavior: { closeToTray: e.target.checked } });
  $('edgeDock').onchange = (e) => queue({ behavior: { edgeDock: e.target.checked } });
  $('edgeDockPeek').onchange = (e) => queue({ behavior: { edgeDockPeek: Math.max(4, Math.min(24, Number(e.target.value) || 8)) } });
  $('startMinimized').onchange = (e) => queue({ behavior: { startMinimized: e.target.checked } });
  $('checkinEnabled').onchange = (e) => queue({ checkin: { enabled: e.target.checked } });
  $('checkinTime').onchange = (e) => queue({ checkin: { time: e.target.value || '09:20' } });
  $('checkinWorkbuddy').onchange = (e) => queue({ checkin: { workbuddy: e.target.checked } });
  $('checkinDoubao').onchange = (e) => queue({ checkin: { doubao: e.target.checked } });
  $('doubaoCookie').onchange = (e) => queue({ checkin: { doubaoCookie: e.target.value.trim() } });
  $('btnCheckinAll').onclick = () => runCheckin();
  $('btnCheckinWb').onclick = () => runCheckin('workbuddy');
  $('btnCheckinDb').onclick = () => runCheckin('doubao');
  window.hud.onCheckin(renderCheckin);
  $('bgPick').onclick = async () => { const url = await window.hud.pickBackground(); if (url) { $('bgImage').value = url; queue({ appearance: { backgroundImage: url } }); } };
  $('bgClear').onclick = () => { $('bgImage').value = ''; queue({ appearance: { backgroundImage: '' } }); };
  $('presets').addEventListener('click', (e) => {
    const b = e.target.closest('.preset');
    if (!b) return;
    $('chType').value = 'openai-compatible';
    $('chBase').value = b.dataset.base;
    $('chLabel').value = b.dataset.title;
    $('chHint').textContent = '已填入 ' + b.dataset.title + '，粘贴 API Key 后保存';
    $('chKey').focus();
  });
  $('btnScanLogins').onclick = renderLogins;
  $('chSave').onclick = saveChannel;
  $('chCancel').onclick = () => { editingId = null; $('chLabel').value = ''; $('chBase').value = ''; $('chKey').value = ''; $('chCookie').value = ''; $('chMap').value = ''; $('chHint').textContent = ''; };
  $('btnReset').onclick = async () => { S = await window.hud.resetSettings(); fill(); };
  $('btnRefreshNow').onclick = () => window.hud.refresh();
  $('channels').addEventListener('click', (e) => {
    const row = e.target.closest('.channel'); if (!row) return;
    const id = row.dataset.id; const act = e.target.dataset.act;
    if (act === 'del') removeChannel(id);
    else if (act === 'edit') editChannel(id);
  });
  $('channels').addEventListener('change', async (e) => {
    if (e.target.dataset.act !== 'toggle') return;
    const id = e.target.closest('.channel').dataset.id;
    const list = (S.sources.channels || []).map((c) => c.id === id ? { ...c, enabled: e.target.checked } : c);
    S = await patch({ sources: { channels: list } });
  });
}
async function main() {
  S = await window.hud.getSettings();
  bind();
  fill();
  window.hud.onSettings((s) => { S = s; });
}
main();
