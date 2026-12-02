'use strict';
// Local routing tools (CC Switch / CLIProxyAPI / Codex Router) keep their
// provider list on disk. Read those files, reuse each provider's base URL and
// key, and ask the relay's own balance endpoint. Nothing is shown unless a
// real number comes back, so an uninstalled tool is silent.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { readRelayBalance } = require('./http-balance');

const TOOLS = [
  {
    id: 'ccswitch', title: 'CC Switch',
    files: [
      '.cc-switch/config.json', '.cc-switch/settings.json',
      '.ccswitch/config.json', '.config/cc-switch/config.json',
    ],
    db: ['.cc-switch/cc-switch.db'],
  },
  {
    id: 'cliproxy', title: 'CLIProxyAPI',
    files: [
      '.cli-proxy-api/config.yaml', '.cli-proxy-api/config.yml',
      '.cliproxy/config.yaml', '.cli-proxy-api/config.json',
      '.config/cliproxyapi/config.yaml',
    ],
  },
  {
    id: 'codexruout', title: 'Codex Router',
    files: [
      '.codexruout/config.json', '.codexruout/config.yaml', '.codexruout/config.yml',
      '.codexruout/config.toml', '.codex-router/config.json',
      '.codex-router/config.yaml', '.codex-router/config.toml',
      '.config/codexruout/config.json', '.codexruout.json', '.codex-router.json',
    ],
  },
];

function readText(file) {
  try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; }
}

function stripComment(line) {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote && line[i - 1] !== '\\') quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function unquoteKey(s) {
  const t = String(s || '').trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1);
  return t;
}

function parseScalar(s) {
  const t = String(s || '').trim();
  if (!t) return '';
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null' || t === '~') return null;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if (t.startsWith('[') && t.endsWith(']')) {
    const inner = t.slice(1, -1).trim();
    return inner ? inner.split(',').map(parseScalar) : [];
  }
  return t;
}

// Minimal YAML reader for the shapes these tools actually write: nested maps,
// lists of maps, quoted scalars and inline arrays. Anything stranger is skipped
// rather than guessed at.
function parseYaml(text) {
  const lines = String(text || '').split(/\r?\n/).map((raw) => {
    const clean = stripComment(raw);
    return { indent: clean.match(/^ */)[0].length, text: clean.trim() };
  }).filter((l) => l.text && l.text !== '---' && l.text !== '...');
  let i = 0;

  function block(indent) {
    if (i >= lines.length) return null;
    const list = lines[i].text.startsWith('-');
    const out = list ? [] : {};
    while (i < lines.length && lines[i].indent >= indent) {
      const line = lines[i];
      if (line.indent > indent) { i++; continue; }
      if (list) {
        if (!line.text.startsWith('-')) break;
        let rest = line.text.slice(1).trim();
        i++;
        if (!rest) {
          out.push(i < lines.length && lines[i].indent > indent ? block(lines[i].indent) : null);
          continue;
        }
        const colon = rest.indexOf(':');
        if (colon > 0 && !/^https?:/i.test(rest)) {
          const obj = {};
          const key = unquoteKey(rest.slice(0, colon));
          const value = rest.slice(colon + 1).trim();
          if (value) obj[key] = parseScalar(value);
          else obj[key] = i < lines.length && lines[i].indent > indent ? block(lines[i].indent) : null;
          if (i < lines.length && lines[i].indent > indent) {
            const more = block(lines[i].indent);
            if (more && !Array.isArray(more)) Object.assign(obj, more);
            else if (Array.isArray(more) && Array.isArray(obj[key])) obj[key] = obj[key].concat(more);
          }
          out.push(obj);
        } else {
          out.push(parseScalar(rest));
        }
      } else {
        const colon = line.text.indexOf(':');
        if (colon < 0) { i++; continue; }
        const key = unquoteKey(line.text.slice(0, colon));
        const value = line.text.slice(colon + 1).trim();
        i++;
        out[key] = value ? parseScalar(value) : (i < lines.length && lines[i].indent > indent ? block(lines[i].indent) : null);
      }
    }
    return out;
  }
  return block(0) || {};
}

function parseToml(text) {
  const root = {};
  let cur = root;
  const ensure = (parts) => {
    let node = root;
    for (const part of parts) {
      if (Array.isArray(node)) node = node[node.length - 1];
      if (!node[part] || typeof node[part] !== 'object') node[part] = {};
      node = node[part];
    }
    return node;
  };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = stripComment(raw).trim();
    if (!line) continue;
    const table = line.match(/^\[\[([^\]]+)\]\]$/);
    if (table) {
      const parts = table[1].split('.').map((s) => s.trim());
      const parent = ensure(parts.slice(0, -1));
      const last = parts[parts.length - 1];
      if (!Array.isArray(parent[last])) parent[last] = [];
      cur = {};
      parent[last].push(cur);
      continue;
    }
    const section = line.match(/^\[([^\]]+)\]$/);
    if (section) { cur = ensure(section[1].split('.').map((s) => s.trim())); continue; }
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim().replace(/^["']|["']$/g, '');
    cur[key] = parseScalar(line.slice(eq + 1));
  }
  return root;
}

function parseConfig(file) {
  const text = readText(file);
  if (text == null) return null;
  const ext = path.extname(file).toLowerCase();
  try {
    if (ext === '.json') return JSON.parse(text);
    if (ext === '.toml') return parseToml(text);
    if (ext === '.yaml' || ext === '.yml') return parseYaml(text);
  } catch {}
  return null;
}

function readCcswitchDb(file) {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(file, { readOnly: true });
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
    const table = tables.map((r) => r.name).find((n) => /provider/i.test(n));
    if (!table) { db.close(); return []; }
    const rows = db.prepare('SELECT * FROM "' + table + '"').all();
    db.close();
    return rows.map((row) => {
      const raw = row.settings_config ?? row.settingsConfig ?? row.config ?? row.settings;
      let parsed = null;
      if (typeof raw === 'string') { try { parsed = JSON.parse(raw); } catch {} }
      if (!parsed || typeof parsed !== 'object') parsed = {};
      return { ...parsed, ...(row.name ? { name: row.name } : {}), ...(row.id ? { id: row.id } : {}) };
    });
  } catch { return []; }
}

function firstString(...values) {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (Array.isArray(v)) {
      const hit = v.find((x) => typeof x === 'string' && x.trim());
      if (hit) return hit.trim();
    }
  }
  return '';
}

function envOf(obj) {
  return obj?.settingsConfig?.env || obj?.settings_config?.env || obj?.env || obj?.environment || {};
}

function baseOf(obj) {
  const env = envOf(obj);
  const direct = firstString(
    obj.baseUrl, obj.base_url, obj.baseURL, obj.apiBase, obj.api_base,
    obj.endpoint, obj.server, obj.host,
    env.OPENAI_BASE_URL, env.OPENAI_API_BASE, env.ANTHROPIC_BASE_URL,
    env.ANTHROPIC_API_BASE, env.GEMINI_BASE_URL, env.GOOGLE_GEMINI_BASE_URL,
  );
  if (!direct) return '';
  let base = direct;
  if (obj.port && !/^https?:\/\//i.test(base) && !/:\d+$/.test(base)) base += ':' + obj.port;
  if (!/^https?:\/\//i.test(base)) {
    base = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(base) ? 'http://' + base : 'https://' + base;
  }
  return base.replace(/\/+$/, '').replace(/\/v1$/i, '');
}

function keyOf(obj) {
  const env = envOf(obj);
  return firstString(
    obj.apiKey, obj.api_key, obj.key, obj.token, obj.authToken, obj.auth_token,
    obj.secret, obj.accessToken, obj.access_token,
    obj.apiKeys, obj.api_keys, obj.keys,
    env.OPENAI_API_KEY, env.ANTHROPIC_AUTH_TOKEN, env.ANTHROPIC_API_KEY,
    env.GEMINI_API_KEY, env.GOOGLE_API_KEY,
  );
}

function isProvider(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  if (obj.enabled === false || obj.disabled === true) return false;
  const base = baseOf(obj);
  const key = keyOf(obj);
  return Boolean(base && key && !/^[<$%{]/.test(key));
}

function walkProviders(node, section, depth, out) {
  if (!node || typeof node !== 'object' || depth > 7) return;
  if (Array.isArray(node)) {
    for (const item of node) walkProviders(item, section, depth + 1, out);
    return;
  }
  if (node.enabled === false || node.disabled === true) return;
  if (isProvider(node)) { out.push({ obj: node, section }); return; }
  for (const [key, value] of Object.entries(node)) {
    if (value && typeof value === 'object') walkProviders(value, key, depth + 1, out);
  }
}

function nameOf(obj, section) {
  const env = envOf(obj);
  return firstString(
    obj.name, obj.label, obj.title, obj.remark, obj.note, obj.providerName,
    obj.provider, obj.id, env.PROVIDER_NAME,
  ) || section || 'provider';
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'p';
}

function hashOf(s) {
  return crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 8);
}

function discoverFromRoot(tool, root) {
  const found = [];
  walkProviders(root, '', 0, found);
  return found.map(({ obj, section }) => {
    const baseUrl = baseOf(obj);
    const apiKey = keyOf(obj);
    if (!baseUrl || !apiKey) return null;
    return { tool: tool.id, toolTitle: tool.title, name: nameOf(obj, section), baseUrl, apiKey };
  }).filter(Boolean);
}

function candidatePaths(tool, home, appData) {
  const out = tool.files.map((f) => path.join(home, f));
  if (appData) {
    out.push(
      path.join(appData, tool.id, 'config.json'),
      path.join(appData, tool.id, 'config.yaml'),
      path.join(appData, tool.title, 'config.json'),
    );
  }
  return [...new Set(out)];
}

function discoverRouters({ home = os.homedir(), appData = process.env.APPDATA } = {}) {
  const out = [];
  for (const tool of TOOLS) {
    for (const file of candidatePaths(tool, home, appData)) {
      if (!fs.existsSync(file)) continue;
      const parsed = parseConfig(file);
      if (parsed) out.push(...discoverFromRoot(tool, parsed));
    }
    for (const rel of tool.db || []) {
      const file = path.join(home, rel);
      if (!fs.existsSync(file)) continue;
      const rows = readCcswitchDb(file);
      out.push(...discoverFromRoot(tool, { providers: rows }));
    }
  }

  const seen = new Set();
  return out.filter((p) => {
    const key = p.tool + '|' + p.baseUrl + '|' + p.apiKey;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function cardOf(provider, result, timeoutMs) {
  const currency = result.currency || 'USD';
  const sym = currency === 'USD' ? '$' : '¥';
  const remaining = Number(result.remaining);
  if (!Number.isFinite(remaining)) return null;
  const used = Number(result.used);
  const limit = Number(result.limit);
  const metrics = [];
  if (Number.isFinite(used)) metrics.push({ label: '已用', value: sym + used.toFixed(2) });
  if (Number.isFinite(limit)) metrics.push({ label: '额度', value: sym + limit.toFixed(2) });
  return {
    id: 'router:' + provider.tool + ':' + slug(provider.name) + '-' + hashOf(provider.baseUrl + '|' + provider.apiKey),
    type: 'balance',
    title: provider.toolTitle + ' · ' + provider.name,
    status: 'ok',
    windows: [],
    balances: [],
    balance: { text: sym + remaining.toFixed(2), value: remaining, currency },
    metrics,
    source: 'router:' + provider.tool,
    readAt: new Date().toISOString(),
  };
}

async function collectRouters(settings, opts = {}) {
  if (settings?.sources?.autoDiscoverLocal === false) return [];
  const providers = discoverRouters(opts);
  if (!providers.length) return [];
  const timeoutMs = Math.min(20000, Number(opts.timeoutMs || settings?.sources?.directTimeoutMs) || 15000);
  const probe = opts.probe || readRelayBalance;
  const cards = await Promise.all(providers.map(async (provider) => {
    try {
      const result = await probe({ baseUrl: provider.baseUrl, apiKey: provider.apiKey, timeoutMs, label: provider.name });
      if (!result || !result.ok) return null;
      return cardOf(provider, result, timeoutMs);
    } catch { return null; }
  }));
  return cards.filter(Boolean);
}

module.exports = { collectRouters, discoverRouters, parseYaml, parseToml };
