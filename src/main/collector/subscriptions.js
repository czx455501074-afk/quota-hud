'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } }

function claudeOauth() {
  const home = os.homedir();
  for (const p of [path.join(home, '.claude', '.credentials.json'), path.join(home, '.claude', 'credentials.json')]) {
    const j = readJson(p);
    const o = j?.claudeAiOauth || j?.claude_ai_oauth || j?.oauth;
    if (o?.accessToken) return { ...o, path: p };
  }
  return null;
}

function ghToken() {
  const cands = [
    path.join(process.env.APPDATA || '', 'GitHub CLI', 'hosts.yml'),
    path.join(os.homedir(), '.config', 'gh', 'hosts.yml'),
  ];
  for (const p of cands) {
    const t = readText(p);
    if (!t) continue;
    const m = t.match(/oauth_token:\s*(\S+)/);
    if (m) return m[1].replace(/^["']|["']$/g, '');
  }
  return null;
}

async function getJson(url, headers, timeoutMs) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch {}
  return { ok: res.ok, status: res.status, body, text };
}

function pct(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return n <= 1 ? n * 100 : n;
}

// Claude Code /usage: OAuth token from ~/.claude/.credentials.json.
async function collectClaude({ timeoutMs = 15000 } = {}) {
  const o = claudeOauth();
  if (!o?.accessToken) return null;
  const r = await getJson('https://api.anthropic.com/api/oauth/usage', {
    Authorization: 'Bearer ' + o.accessToken,
    'anthropic-beta': 'oauth-2025-04-20',
    'anthropic-version': '2023-06-01',
    Accept: 'application/json',
  }, timeoutMs);
  if (!r.ok || !r.body) return null;
  const windows = [];
  const push = (name, w) => {
    if (!w) return;
    const used = pct(w.utilization);
    if (used == null) return;
    windows.push({
      name,
      remaining: Math.max(0, Math.min(100, 100 - used)),
      used,
      resetsAt: w.resets_at || w.resetsAt || null,
    });
  };
  push('5 小时', r.body.five_hour || r.body.fiveHour);
  push('7 天', r.body.seven_day || r.body.sevenDay);
  if (!windows.length) return null;
  return {
    id: 'claude', type: 'subscription', title: 'Claude Code',
    subtitle: o.subscriptionType || 'Claude', status: 'ok', windows,
    source: 'local', readAt: new Date().toISOString(),
  };
}

// GitHub Copilot: internal user endpoint, token from GitHub CLI hosts.yml.
async function collectCopilot({ timeoutMs = 15000 } = {}) {
  const token = ghToken();
  if (!token) return null;
  const r = await getJson('https://api.github.com/copilot_internal/user', {
    Authorization: 'token ' + token,
    Accept: 'application/json',
    'Editor-Version': 'vscode/1.96.0',
    'X-GitHub-Api-Version': '2022-11-28',
  }, timeoutMs);
  if (!r.ok || !r.body) return null;
  const snaps = r.body.quota_snapshots || {};
  const windows = [];
  const add = (name, s) => {
    if (!s || s.unlimited) return;
    const remain = Number(s.percent_remaining);
    if (!Number.isFinite(remain)) return;
    const limit = Number(s.entitlement);
    const left = Number(s.remaining);
    windows.push({
      name, remaining: remain, used: 100 - remain,
      amount: Number.isFinite(limit) && Number.isFinite(left) ? Math.max(0, limit - left) : null,
      limit: Number.isFinite(limit) ? limit : null,
      unit: 'requests',
      resetsAt: r.body.quota_reset_date || null,
    });
  };
  add('高级请求', snaps.premium_interactions);
  add('对话', snaps.chat);
  if (!windows.length) return null;
  return {
    id: 'copilot', type: 'subscription', title: 'GitHub Copilot',
    subtitle: r.body.copilot_plan || 'Copilot', status: 'ok', windows,
    source: 'local', readAt: new Date().toISOString(),
  };
}

async function collectSubscriptions(opts) {
  const out = await Promise.allSettled([collectClaude(opts), collectCopilot(opts)]);
  return out.filter((x) => x.status === 'fulfilled' && x.value).map((x) => x.value);
}

function detectLogins() {
  const claude = claudeOauth();
  const gh = ghToken();
  return [
    { id: 'claude', title: 'Claude Code', available: !!claude, detail: claude ? (claude.subscriptionType || 'OAuth 已登录') : '未找到 ~/.claude/.credentials.json' },
    { id: 'copilot', title: 'GitHub Copilot', available: !!gh, detail: gh ? 'GitHub CLI 已登录' : '未找到 gh hosts.yml' },
    { id: 'codex', title: 'Codex', available: !!require('./local-creds').codexLogin(), detail: '读取 Magpie logins.json' },
    { id: 'gemini', title: 'Gemini / AGY', available: true, detail: '由 Magpie 插件提供' },
  ];
}

module.exports = { collectSubscriptions, detectLogins, collectClaude, collectCopilot };
