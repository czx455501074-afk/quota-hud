'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function magpieDir() {
  return process.env.MAGPIE_DATA || path.join(os.homedir(), '.config', 'magpie');
}
function readJson(name) {
  try { return JSON.parse(fs.readFileSync(path.join(magpieDir(), name), 'utf8').replace(/^\uFEFF/, '')); }
  catch { return null; }
}
function providerKey(id) {
  const p = readJson('providers.json');
  const list = Array.isArray(p) ? p : (p?.providers || []);
  const hit = list.find((x) => x && x.id === id);
  return typeof hit?.key === 'string' ? hit.key : '';
}
function pluginAuth(id) {
  const all = readJson('plugin-auth.json');
  if (!all) return null;
  const entry = all[id] || all[String(id).toLowerCase()];
  if (!entry) return null;
  return {
    type: entry.type,
    access: entry.access || entry.key || '',
    refresh: entry.refresh || '',
    uid: entry.uid || entry.metadata?.userId || '',
    domain: entry.domain || entry.metadata?.domain || '',
    expires: entry.expires || null,
  };
}
function jwtPayload(token) {
  try { return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8')); }
  catch { return {}; }
}
function codexLogin() {
  const all = readJson('logins.json');
  const list = Array.isArray(all) ? all : (Array.isArray(all?.logins) ? all.logins : []);
  const hit = list.find((x) => x && (x.agent === 'codex' || x.id === 'codex'));
  if (!hit) return null;
  return {
    user: hit.user || null,
    plan: hit.plan || null,
    access: hit.auth?.tokens?.access_token || hit.tokens?.access_token || '',
    refresh: hit.auth?.tokens?.refresh_token || '',
  };
}
function listMagpieProviders() {
  const p = readJson('providers.json');
  const list = Array.isArray(p) ? p : (p?.providers || []);
  return list.map((x) => ({ id: x.id, name: x.name, website: x.website || '', hasKey: !!x.key }));
}

module.exports = { magpieDir, readJson, providerKey, pluginAuth, codexLogin, jwtPayload, listMagpieProviders };
