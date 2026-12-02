import fs from 'node:fs';

const PORT = process.env.CDP_PORT || '9339';
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = targets.find((t) => t.type === 'page');
if (!page) throw new Error('no page target');

const ws = new WebSocket(page.webSocketDebuggerUrl);
let seq = 0;
const pending = new Map();
const events = [];
const errors = [];

ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
    return;
  }
  events.push(msg);
  if (msg.method === 'Runtime.exceptionThrown') {
    errors.push('EXCEPTION ' + (msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text));
  }
  if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
    errors.push(msg.params.type.toUpperCase() + ' ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  }
  if (msg.method === 'Log.entryAdded' && ['error', 'warning'].includes(msg.params.entry.level)) {
    errors.push(msg.params.entry.level.toUpperCase() + ' ' + msg.params.entry.text);
  }
});

const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});

await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});

await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Log.enable')]);
await send('Page.reload', { ignoreCache: true });
await new Promise((r) => setTimeout(r, 12000));

const expr = `(() => {
  const q = (s) => document.querySelector(s);
  const cards = [...document.querySelectorAll('#grid > .col > *')];
  return {
    title: document.title,
    footRight: q('#footRight')?.textContent.trim(),
    footLeft: q('#footLeft')?.textContent.trim(),
    footCheckin: q('#footCheckin')?.textContent.trim(),
    statusText: q('#statusText')?.textContent.trim(),
    countdown: q('#countdown')?.textContent.trim(),
    cols: [...document.querySelectorAll('#grid > .col')].map((c) => c.children.length),
    cardCount: cards.length,
    cardTexts: cards.slice(0, 8).map((e) => e.innerText.replace(/\\s+/g, ' ').slice(0, 140)),
    hudApi: typeof window.hud,
    hasRouterCard: cards.some((e) => /CC Switch|CLIProxyAPI|Codex Router/.test(e.innerText)),
    bodyText: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 600)
  };
})()`;
const dom = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });

const shot = await send('Page.captureScreenshot', { format: 'png' });
const out = 'D:/harness/projects/系统工作/30-项目/quota-hud/app/dist/verify-2.3.9.png';
fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));

console.log(JSON.stringify({ dom: dom.result?.value, errors: errors.slice(0, 30), screenshot: out }, null, 2));
ws.close();
