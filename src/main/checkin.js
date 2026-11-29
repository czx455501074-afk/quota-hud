'use strict';
// Daily check-in for WorkBuddy (CN/AI) and Doubao.
// WorkBuddy: reuse the Magpie plugin login token, call the desktop check-in API.
// Doubao: decrypt the local Doubao client's Chromium cookies (DPAPI + AES-GCM),
// then call the campaign API. A pasted cookie is supported as a fallback.

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const { app } = require('electron');

const WB_ENDPOINTS = {
  cn: { host: 'copilot.tencent.com', domain: 'www.workbuddy.cn' },
  ai: { host: 'www.workbuddy.ai', domain: 'www.workbuddy.ai' },
};
const DOUBAO_GROUP = 'pc_incentive_task_mvp_v3';
const DOUBAO_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';

function todayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function nowIso() { return new Date().toISOString(); }

function requestJson({ host, path: p, method = 'POST', headers = {}, body, timeout = 20000 }) {
  return new Promise((resolve) => {
    const data = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const h = { ...headers };
    if (data != null) h['Content-Length'] = Buffer.byteLength(data);
    const req = https.request({ host, path: p, method, headers: h, timeout }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(raw); } catch {}
        resolve({ status: res.statusCode, json, raw: raw.slice(0, 600) });
      });
    });
    req.on('error', (e) => resolve({ status: 0, error: e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, error: 'timeout' }); });
    if (data != null) req.write(data);
    req.end();
  });
}

// ---------- WorkBuddy ----------
function magpieAuthPath() {
  return path.join(app.getPath('home'), '.config', 'magpie', 'plugin-auth.json');
}
function readMagpieAuth() {
  try { return JSON.parse(fs.readFileSync(magpieAuthPath(), 'utf8')); } catch { return {}; }
}
function pickWbAuth(auth, edition) {
  const key = edition === 'ai' ? 'workbuddy-ai' : 'workbuddy';
  const direct = auth[key];
  if (direct && (direct.access || direct.accessToken)) return direct;
  for (const [k, v] of Object.entries(auth)) {
    if (!v || typeof v !== 'object') continue;
    const id = String(v.id || v.provider || k).toLowerCase();
    if (edition === 'ai' ? id.includes('workbuddy-ai') : (id.includes('workbuddy') && !id.includes('-ai'))) return v;
  }
  return null;
}
function wbHeaders(auth, edition) {
  const ep = WB_ENDPOINTS[edition];
  const token = auth.access || auth.accessToken || auth.token;
  const uid = auth.uid || auth.accountId || auth.userId || '';
  const h = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: 'Bearer ' + token,
    'User-Agent': 'WorkBuddy',
    'X-Domain': auth.domain || ep.domain,
  };
  if (uid) h['X-User-Id'] = String(uid);
  return h;
}
async function wbStatus(auth, edition) {
  const ep = WB_ENDPOINTS[edition];
  return requestJson({ host: ep.host, path: '/v2/billing/meter/checkin-activity-status', headers: wbHeaders(auth, edition), body: {}, timeout: 12000 });
}
async function checkinWorkBuddy(edition) {
  const auth = pickWbAuth(readMagpieAuth(), edition);
  const label = edition === 'ai' ? 'WorkBuddy 国际' : 'WorkBuddy 国内';
  if (!auth) return { id: 'workbuddy-' + edition, title: label, status: 'skip', message: '未找到 Magpie 登录态', at: nowIso() };
  const st = await wbStatus(auth, edition);
  if (st.error) return { id: 'workbuddy-' + edition, title: label, status: 'fail', message: '连接失败：' + st.error, at: nowIso() };
  if (st.status === 401 || st.status === 403) return { id: 'workbuddy-' + edition, title: label, status: 'fail', message: '登录态失效，请在 WorkBuddy / Magpie 重新登录', at: nowIso() };
  const d = st.json && st.json.data;
  if (!d || st.json.code !== 0) return { id: 'workbuddy-' + edition, title: label, status: 'fail', message: (st.json && st.json.msg) || '状态接口返回异常', at: nowIso() };
  const base = { id: 'workbuddy-' + edition, title: label, streak: d.streak_days, total: d.total_credits, at: nowIso() };
  if (d.today_checked_in) return { ...base, status: 'done', message: '今日已签到 · 连签 ' + (d.streak_days || 0) + ' 天 · 总 ' + (d.total_credits ?? '-') + ' 积分' };
  const ep = WB_ENDPOINTS[edition];
  const cl = await requestJson({ host: ep.host, path: '/v2/billing/meter/daily-checkin', headers: wbHeaders(auth, edition), body: {}, timeout: 12000 });
  if (cl.error) return { ...base, status: 'fail', message: '领取失败：' + cl.error };
  const cd = cl.json && cl.json.data;
  if (cl.status === 200 && cl.json && cl.json.code === 0 && cd) {
    return { ...base, status: 'done', credit: cd.credit, streak: cd.streak_days ?? base.streak, message: '签到成功 +' + (cd.credit ?? d.daily_credit ?? 0) + ' 积分 · 连签 ' + (cd.streak_days ?? d.streak_days ?? 0) + ' 天' };
  }
  const msg = (cl.json && (cl.json.msg || (cl.json.data && cl.json.data.msg))) || ('HTTP ' + cl.status);
  if (/已签到|今天已|already/i.test(msg)) return { ...base, status: 'done', message: '今日已签到' };
  if (/未开启|过期|不存在|not\s*found/i.test(msg)) return { ...base, status: 'skip', message: '今日无签到活动（' + msg + '）' };
  return { ...base, status: 'fail', message: '领取失败：' + msg };
}

// ---------- Doubao ----------
function doubaoProfiles() {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return [
    path.join(local, 'Doubao', 'User Data'),
    path.join(local, 'DoubaoAI', 'User Data'),
    path.join(local, 'Doubao', 'User Data', 'Default'),
  ];
}
function dpapiUnprotect(b64) {
  const ps = 'Add-Type -AssemblyName System.Security\n' +
    '$b=[Convert]::FromBase64String(\'' + b64 + '\')\n' +
    '$b=$b[5..($b.Length-1)]\n' +
    '[Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,\'CurrentUser\'))';
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  return Buffer.from(out.trim(), 'base64');
}
function readDoubaoCookies() {
  for (const base of doubaoProfiles()) {
    const statePath = path.join(base, 'Local State');
    const cookiePath = path.join(base, 'Default', 'Network', 'Cookies');
    if (!fs.existsSync(statePath) || !fs.existsSync(cookiePath)) continue;
    let state;
    try { state = JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { continue; }
    const encKey = state.os_crypt && state.os_crypt.encrypted_key;
    if (!encKey) continue;
    const tmp = path.join(app.getPath('temp'), 'quota-hud-db-' + process.pid + '-' + Date.now());
    try {
      fs.mkdirSync(tmp, { recursive: true });
      for (const ext of ['', '-wal', '-shm']) {
        if (fs.existsSync(cookiePath + ext)) fs.copyFileSync(cookiePath + ext, path.join(tmp, 'Cookies' + ext));
      }
      const key = dpapiUnprotect(encKey);
      let DatabaseSync;
      try { ({ DatabaseSync } = require('node:sqlite')); } catch { return { error: '当前运行环境缺少 node:sqlite' }; }
      const db = new DatabaseSync(path.join(tmp, 'Cookies'));
      const rows = db.prepare("SELECT host_key,name,encrypted_value FROM cookies WHERE host_key LIKE '%doubao%'").all();
      db.close();
      const jar = {};
      for (const r of rows) {
        try {
          const buf = Buffer.from(r.encrypted_value);
          if (buf.subarray(0, 3).toString() !== 'v10') continue;
          const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(3, 15));
          d.setAuthTag(buf.subarray(buf.length - 16));
          let plain = Buffer.concat([d.update(buf.subarray(15, buf.length - 16)), d.final()]);
          const hostHash = crypto.createHash('sha256').update(r.host_key).digest();
          const head = plain.subarray(0, Math.min(32, plain.length));
          const looksBinary = head.some((b) => b < 9 || (b > 13 && b < 32) || b > 126);
          if (plain.length > 32 && (head.equals(hostHash) || looksBinary)) plain = plain.subarray(32);
          const v = plain.toString('utf8').replace(/[^\x20-\x7e]/g, '');
          if (v && !(r.name in jar)) jar[r.name] = v;
        } catch {}
      }
      if (!jar.sessionid && !jar.sessionid_ss) continue;
      return { jar, profile: base };
    } catch (e) {
      return { error: '读取豆包登录态失败：' + e.message };
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    }
  }
  return { error: '未找到豆包电脑版登录态' };
}
function doubaoQuery(jar, webId) {
  const q = new URLSearchParams({
    aid: '1044603', real_aid: '1044603', device_platform: 'web', version_code: '20800',
    samantha_web: '1', web_platform: 'desktop', doubao_device_platform: 'desktop',
    client_platform: 'pc_client', pkg_type: 'release_version', runtime: 'web',
    runtime_version: '3.42.2', pc_version: '2.33.5', doubao_pc_version: '2.33.5',
    'use-olympus-account': '1', language: 'zh', region: 'CN', sys_region: 'CN',
  });
  const id = webId || jar.web_id;
  if (id) q.set('web_id', id);
  return q;
}
function doubaoPost(jar, p, body, webId) {
  const qs = doubaoQuery(jar, webId).toString();
  const cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
  return requestJson({
    host: 'www.doubao.com', path: p + '?' + qs,
    headers: {
      Cookie: cookie, Origin: 'https://www.doubao.com', Referer: 'https://www.doubao.com/chat/',
      'User-Agent': DOUBAO_UA, 'Agw-Js-Conv': 'str', 'Content-Type': 'application/json',
      Accept: 'application/json, text/plain, */*',
    },
    body, timeout: 25000,
  });
}
function doubaoDaily(payload) {
  const tasks = (payload && payload.data && payload.data.tasks) || [];
  return tasks.find((t) => t && (t.campaign_code === 'daily_signin' || t.daily_checkin)) || null;
}
function doubaoCookieJar(settings) {
  const manual = String(settings && settings.checkin && settings.checkin.doubaoCookie || '').trim();
  if (manual) {
    const jar = {};
    for (const part of manual.split(';')) {
      const i = part.indexOf('=');
      if (i > 0) jar[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    return { jar, manual: true };
  }
  return readDoubaoCookies();
}
async function checkinDoubao(settings) {
  const id = 'doubao';
  const title = '豆包';
  const got = doubaoCookieJar(settings);
  if (!got.jar) return { id, title, status: 'skip', message: got.error || '未找到豆包登录态', at: nowIso() };
  const jar = got.jar;
  const launch = await doubaoPost(jar, '/alice/user/launch', {});
  if (launch.error) return { id, title, status: 'fail', message: '连接失败：' + launch.error, at: nowIso() };
  if (launch.status === 401 || launch.status === 403) return { id, title, status: 'fail', message: '豆包登录态失效，请打开豆包客户端重新登录', at: nowIso() };
  const info = launch.json && launch.json.data && launch.json.data.ug_campaign_info;
  const group = (info && info.campaign_group_code) || DOUBAO_GROUP;
  const webId = launch.json && launch.json.data && launch.json.data.config && launch.json.data.config.web_id;
  const detail = await doubaoPost(jar, '/alice/ug/campaign/v3/detail/', { campaign_group_code: group }, webId);
  if (detail.error) return { id, title, status: 'fail', message: '详情接口失败：' + detail.error, at: nowIso() };
  let task = doubaoDaily(detail.json);
  if (!task) return { id, title, status: 'skip', message: '当前账号没有豆包每日签到任务', at: nowIso() };
  let daily = task.daily_checkin || {};
  const base = { id, title, points: daily.reward && daily.reward.reward_amount, at: nowIso() };
  if (daily.checked_in_today) return { ...base, status: 'done', message: '今日已签到 · 连签 ' + (daily.continuous_days || 0) + ' 天' };
  let lastMsg = '';
  const claim = await doubaoPost(jar, '/alice/ug/campaign/landing/checkin', { scene: group }, webId);
  if (claim.json && claim.json.code === 0 && claim.json.data && claim.json.data.checked_in) {
    return { ...base, status: 'done', message: '签到成功 +' + (base.points || 0) + ' 额度' };
  }
  lastMsg = (claim.json && (claim.json.msg || (claim.json.data && claim.json.data.biz_error && claim.json.data.biz_error.message))) || ('HTTP ' + claim.status);
  if (claim.json && claim.json.code === 710010702) {
    const item = await doubaoPost(jar, '/alice/ug/campaign/item/reward/claim/', { task_id: '', campaign_group_code: group, campaign_item_code: task.campaign_code || 'daily_signin' }, webId);
    const ie = item.json && item.json.data && item.json.data.biz_error;
    if (ie && ie.message) lastMsg = ie.message;
    else if (item.json && item.json.code === 0) lastMsg = '领取结果确认中';
  }
  for (const wait of [0, 3000, 6000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    const d = await doubaoPost(jar, '/alice/ug/campaign/v3/detail/', { campaign_group_code: group }, webId);
    task = doubaoDaily(d.json);
    daily = (task && task.daily_checkin) || {};
    if (daily.checked_in_today) return { ...base, status: 'done', message: '签到成功 +' + (base.points || 0) + ' 额度 · 连签 ' + (daily.continuous_days || 0) + ' 天' };
  }
  if (/确认中|未开放|系统错误|710010702/.test(lastMsg || '')) {
    return { ...base, status: 'skip', message: '活动暂未开放或奖励确认中，可稍后在豆包 App 查看', at: nowIso() };
  }
  return { ...base, status: 'fail', message: '未领取成功：' + (lastMsg || '活动未开放或接口返回异常'), at: nowIso() };
}

// ---------- Scheduler ----------
class CheckinService {
  constructor({ getSettings, emit }) {
    this.getSettings = getSettings;
    this.emit = emit;
    this.timer = null;
    this.running = false;
    this.state = this.load();
  }
  statePath() { return path.join(app.getPath('userData'), 'checkin.json'); }
  load() {
    try { return JSON.parse(fs.readFileSync(this.statePath(), 'utf8')); } catch { return { results: {}, lastRunAt: null, lastDate: null }; }
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.statePath()), { recursive: true });
      fs.writeFileSync(this.statePath(), JSON.stringify(this.state, null, 2), 'utf8');
    } catch {}
  }
  settings() { return this.getSettings().checkin || {}; }
  status() {
    const s = this.settings();
    return { enabled: s.enabled !== false, time: s.time || '09:20', workbuddy: s.workbuddy !== false, doubao: s.doubao !== false, running: this.running, lastRunAt: this.state.lastRunAt, lastDate: this.state.lastDate, results: this.state.results || {} };
  }
  due() {
    const s = this.settings();
    if (s.enabled === false) return false;
    const now = new Date();
    const time = String(s.time || '09:20');
    const [hh, mm] = time.split(':').map(Number);
    const target = new Date(now); target.setHours(hh || 0, mm || 0, 0, 0);
    if (now < target) return false;
    const rs = this.state.results || {};
    const wanted = [];
    if (s.workbuddy !== false) wanted.push('workbuddy-cn', 'workbuddy-ai');
    if (s.doubao !== false) wanted.push('doubao');
    const settled = wanted.every((id) => rs[id] && (rs[id].status === 'done' || rs[id].status === 'skip'));
    if (settled && this.state.lastDate === todayKey(now)) return false;
    if (this.state.lastAttemptAt && Date.now() - this.state.lastAttemptAt < 30 * 60 * 1000) return false;
    return true;
  }
  start() {
    this.timer = setInterval(() => { if (this.due()) this.run('auto'); }, 30000);
    setTimeout(() => { if (this.due()) this.run('auto'); }, 12000);
  }
  stop() { clearInterval(this.timer); this.timer = null; }
  async run(trigger, only) {
    if (this.running) return this.status();
    const s = this.settings();
    if (s.enabled === false && trigger !== 'manual') return this.status();
    this.running = true;
    const results = { ...(this.state.results || {}) };
    const jobs = [];
    const wantWb = s.workbuddy !== false && (!only || only === 'workbuddy');
    const wantDb = s.doubao !== false && (!only || only === 'doubao');
    if (wantWb) {
      jobs.push(checkinWorkBuddy('cn').then((r) => { results[r.id] = r; }).catch((e) => { results['workbuddy-cn'] = { id: 'workbuddy-cn', title: 'WorkBuddy 国内', status: 'fail', message: e.message, at: nowIso() }; }));
      jobs.push(checkinWorkBuddy('ai').then((r) => { results[r.id] = r; }).catch((e) => { results['workbuddy-ai'] = { id: 'workbuddy-ai', title: 'WorkBuddy 国际', status: 'fail', message: e.message, at: nowIso() }; }));
    }
    if (wantDb) jobs.push(checkinDoubao(s).then((r) => { results[r.id] = r; }).catch((e) => { results['doubao'] = { id: 'doubao', title: '豆包', status: 'fail', message: e.message, at: nowIso() }; }));
    await Promise.all(jobs);
    this.state.results = results;
    this.state.lastRunAt = nowIso();
    this.state.lastAttemptAt = Date.now();
    const wanted = [];
    if (s.workbuddy !== false) wanted.push('workbuddy-cn', 'workbuddy-ai');
    if (s.doubao !== false) wanted.push('doubao');
    if (wanted.length && wanted.every((id) => results[id] && (results[id].status === 'done' || results[id].status === 'skip'))) this.state.lastDate = todayKey();
    this.save();
    this.running = false;
    const payload = this.status();
    if (this.emit) this.emit(payload);
    return payload;
  }
}

module.exports = { CheckinService, checkinWorkBuddy, checkinDoubao, readDoubaoCookies, todayKey };
