'use strict';
const { run } = require('./proc');

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }

const ZH = {
  '5 hours': '5 小时', '7 days': '7 天', 'Month': '本月', 'Credits': '积分',
  'Extra credits': '额外积分', 'Total credits': '总积分', 'Image generation': '图像生成',
  '5 Hours': '5 小时', '7 Days': '7 天',
};
function zhName(name) {
  const raw = String(name ?? '');
  if (ZH[raw]) return ZH[raw];
  return raw.replace(/\b5 hours\b/i, '5 小时').replace(/\b7 days\b/i, '7 天')
    .replace(/\bMonth\b/i, '本月').replace(/\bCredits\b/i, '积分');
}
function mapWindows(windows) {
  return (Array.isArray(windows) ? windows : []).map((w) => {
    const used = num(w.used);
    const remaining = num(w.remaining);
    return {
      name: zhName(w.name),
      used,
      remaining: remaining === null && used !== null ? Math.max(0, 100 - used) : remaining,
      resetsAt: w.resetsAt || null,
      display: w.display === 'Unknown' ? '未知' : (w.display || null),
      amount: num(w.amount),
      limit: num(w.limit),
      unit: w.unit || null,
      pool: w.pool || null,
      text: !!w.text,
    };
  });
}

// Every provider Magpie knows about becomes a card on its own. Only the known
// subscription brands get a fixed slot id (stable icon + title); the rest use
// their provider id so new Magpie plugins show up without a code change.
const SLOT_BY_PROVIDER = {
  codex: 'codex', 'gemini-web': 'gemini-web', 'agy-cli': 'agy', 'opencode-go': 'opencode',
  workbuddy: 'workbuddy-cn', 'workbuddy-ai': 'workbuddy-intl',
  'aic-gpt': 'aicoming', 'aic-gimini': 'aicoming', 'aic-gemini': 'aicoming',
  'aic-claude': 'aicoming', 'aic-image': 'aicoming', aicoming: 'aicoming',
  deepseek: 'deepseek', openrouter: 'openrouter', moonshot: 'moonshot', siliconflow: 'siliconflow',
};
const TITLES = {
  codex: 'Codex', 'gemini-web': 'Gemini Web', 'agy-cli': 'AGY 订阅', 'opencode-go': 'OpenCode Go',
  workbuddy: 'WorkBuddy 国内', 'workbuddy-ai': 'WorkBuddy 国际',
  aicoming: 'AIComing 余额',
  'ai-studio': 'Google AI Studio', deepseek: 'DeepSeek', gemini: 'Gemini CLI',
  claude: 'Claude', anthropic: 'Anthropic', openai: 'OpenAI', chatgpt: 'ChatGPT',
  grok: 'Grok', xai: 'xAI', kimi: 'Kimi', moonshot: 'Moonshot', qwen: '通义千问',
  glm: '智谱 GLM', zhipu: '智谱 GLM', mistral: 'Mistral', openrouter: 'OpenRouter',
  together: 'Together AI', groq: 'Groq', cerebras: 'Cerebras', fireworks: 'Fireworks',
  siliconflow: 'SiliconFlow', novita: 'Novita', deepinfra: 'DeepInfra',
  perplexity: 'Perplexity', poe: 'Poe', cursor: 'Cursor', copilot: 'GitHub Copilot',
  windsurf: 'Windsurf', cline: 'Cline', kilo: 'Kilo Code', zed: 'Zed',
  trae: 'Trae', qoder: 'Qoder', iflow: 'iFlow', chutes: 'Chutes', nebius: 'Nebius',
  hyperbolic: 'Hyperbolic', lambda: 'Lambda', runpod: 'RunPod', modal: 'Modal',
  replicate: 'Replicate', huggingface: 'Hugging Face', cloudflare: 'Cloudflare',
  azure: 'Azure OpenAI', bedrock: 'AWS Bedrock', vertex: 'Vertex AI',
  doubao: '豆包', volcengine: '火山方舟', ark: '火山方舟', minimax: 'MiniMax',
};

function isAicProvider(id) { return /^aic-/i.test(String(id || '')); }
function aicLabel(id) {
  const m = /^aic-(.+)$/i.exec(String(id || ''));
  const tag = (m ? m[1] : id || '').toUpperCase();
  return 'AIC-' + tag;
}

function toCard(p) {
  const provider = String(p.provider || '');
  const aic = isAicProvider(provider);
  const slot = SLOT_BY_PROVIDER[provider] || (aic ? 'aicoming' : 'magpie:' + provider);
  const windows = mapWindows(p.windows);
  const balanceText = p.balance == null ? '' : String(p.balance);
  const balanceNum = balanceText ? Number(balanceText.replace(/[^0-9.\-]/g, '')) : null;
  const subtitleBits = [p.plan, p.user || p.alias].filter(Boolean);
  const card = {
    id: slot,
    type: slot.startsWith('magpie:') ? 'generic' : slot,
    title: TITLES[provider] || (aic ? 'AIComing 余额' : (p.name || provider)),
    subtitle: subtitleBits.join(' · '),
    accent: null,
    status: 'ok',
    windows,
    balance: null,
    balances: [],
    source: 'magpie',
    provider,
    kind: p.kind || 'subscription',
    readAt: p.readAt || null,
    raw: { plan: p.plan || null, kind: p.kind || null },
  };
  if (balanceText) {
    if (aic) card.balances.push({ label: aicLabel(provider), text: balanceText, value: Number.isFinite(balanceNum) ? balanceNum : null });
    else card.balance = { text: balanceText, value: Number.isFinite(balanceNum) ? balanceNum : null, currency: /^\s*[$]/.test(balanceText) ? 'USD' : 'CNY' };
  }
  return card;
}

async function collectMagpie({ timeoutMs = 45000, baseUrl = 'http://127.0.0.1:3425', bin = process.env.MAGPIE_BIN || 'magpie' } = {}) {
  const t0 = Date.now();
  // Preferred: the gateway's own quota snapshot - no process spawn, all providers.
  try {
    const res = await fetch(String(baseUrl).replace(/\/+$/, '') + '/v1/magpie/quotas', { signal: AbortSignal.timeout(Math.min(timeoutMs, 15000)) });
    if (res.ok) {
      const json = await res.json();
      const list = Array.isArray(json?.data) ? json.data : (Array.isArray(json) ? json : []);
      if (list.length) return { ok: true, providers: list.map(toCard), elapsedMs: Date.now() - t0, count: list.length, via: 'http' };
    }
  } catch {}

  // Fallback: the CLI reads the vendors live.
  const res = await run(bin, ['quota', '--json'], { timeoutMs });
  const raw = (res.stdout || '').replace(/^\uFEFF/, '');
  const start = raw.search(/^\s*[[{]/m);
  if (!res.ok && !raw.includes('[')) {
    return { ok: false, error: res.timedOut ? 'magpie quota 超时' : (res.stderr || res.error || 'magpie quota 执行失败').slice(0, 300), providers: [], elapsedMs: Date.now() - t0 };
  }
  if (start < 0) return { ok: false, error: 'magpie quota 未返回 JSON', providers: [], elapsedMs: Date.now() - t0 };
  let data;
  try { data = JSON.parse(raw.slice(start)); }
  catch (e) { return { ok: false, error: 'magpie quota JSON 解析失败: ' + e.message, providers: [], elapsedMs: Date.now() - t0 }; }
  const list = Array.isArray(data) ? data : (Array.isArray(data.providers) ? data.providers : []);
  return { ok: true, providers: list.map(toCard), elapsedMs: Date.now() - t0, count: list.length, via: 'cli' };
}

module.exports = { collectMagpie, mapWindows, zhName, isAicProvider };
