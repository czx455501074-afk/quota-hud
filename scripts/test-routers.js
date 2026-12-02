'use strict';
// Local test for collector/routers.js: builds a throwaway HOME with one
// provider per supported routing tool, points them at a mock relay and checks
// discovery, balance cards and the autoDiscoverLocal switch.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { collectRouters, discoverRouters } = require('../src/main/collector/routers');

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function makeHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'qh-routers-'));
}

async function main() {
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/api/user/self')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ success: true, data: { quota: 6170000, used_quota: 1000000 } }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = 'http://127.0.0.1:' + port + '/v1';

  const empty = makeHome();
  assert.deepEqual(discoverRouters({ home: empty, appData: empty }), [], 'empty home discovers nothing');
  assert.deepEqual(await collectRouters({}, { home: empty, appData: empty }), [], 'empty home yields no cards');

  const home = makeHome();
  write(path.join(home, '.cc-switch', 'config.json'), JSON.stringify({
    current: 'p1',
    providers: [
      { id: 'p1', name: 'CC Relay', settingsConfig: { env: { OPENAI_BASE_URL: base, OPENAI_API_KEY: 'sk-cc' } } },
      { id: 'p2', name: 'Off', enabled: false, settingsConfig: { env: { OPENAI_BASE_URL: base, OPENAI_API_KEY: 'sk-off' } } },
    ],
  }));
  write(path.join(home, '.cli-proxy-api', 'config.yaml'), [
    'providers:',
    '  - name: YAML Relay',
    '    baseUrl: ' + base,
    '    apiKey: sk-yaml',
    '',
  ].join('\n'));
  write(path.join(home, '.codexruout', 'config.toml'), [
    '[[providers]]',
    'name = "TOML Relay"',
    'base_url = "' + base + '"',
    'api_key = "sk-toml"',
    '',
  ].join('\n'));

  const found = discoverRouters({ home, appData: home });
  assert.equal(found.length, 3, 'three providers discovered');
  assert.deepEqual(found.map((p) => p.tool).sort(), ['ccswitch', 'cliproxy', 'codexruout']);
  for (const p of found) {
    assert.equal(p.baseUrl, 'http://127.0.0.1:' + port, 'baseUrl normalized');
    assert.ok(p.apiKey.startsWith('sk-'), 'api key captured');
  }

  const cards = await collectRouters({ sources: { directTimeoutMs: 5000 } }, { home, appData: home });
  assert.equal(cards.length, 3, 'three balance cards');
  for (const card of cards) {
    assert.match(card.id, /^router:(ccswitch|cliproxy|codexruout):/);
    assert.equal(card.type, 'balance');
    assert.equal(card.status, 'ok');
    assert.equal(card.balance.text, '$12.34');
    assert.equal(card.balance.value, 12.34);
    assert.ok(card.title.includes('Relay'), 'title keeps provider name');
    assert.ok(card.source.startsWith('router:'));
  }
  assert.equal(new Set(cards.map((c) => c.id)).size, 3, 'card ids are unique');

  let probed = 0;
  const off = await collectRouters(
    { sources: { autoDiscoverLocal: false } },
    { home, appData: home, probe: async () => { probed += 1; return { ok: true, remaining: 1 }; } },
  );
  assert.deepEqual(off, [], 'autoDiscoverLocal=false disables discovery');
  assert.equal(probed, 0, 'no probe when disabled');

  server.close();
  console.log('ok: empty state, 3 tools, 3 cards, autoDiscoverLocal switch');
}

main().catch((err) => {
  console.error(err && err.stack || err);
  process.exit(1);
});
