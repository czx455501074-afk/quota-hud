import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('src/renderer/icons');
const TARGETS = [
  ['anthropic', null, 'anthropic.com', 'anthropic.svg'],
  ['openai', null, 'openai.com', 'openai.svg'],
  ['google-gemini', 'googlegemini', 'ai.google.dev', 'gemini.svg'],
  ['vertex-ai', 'googlecloud', 'cloud.google.com', 'google.svg'],
  ['deepseek', 'deepseek', 'deepseek.com', 'deepseek.svg'],
  ['xai', 'x', 'x.ai'],
  ['kimi', 'moonshotai', 'moonshot.cn'],
  ['kimi-code', 'moonshotai', 'moonshot.cn'],
  ['zhipu', 'zhipu', 'bigmodel.cn'],
  ['zai', 'zai', 'z.ai'],
  ['minimax', 'minimax', 'minimax.io'],
  ['stepfun', 'stepfun', 'stepfun.com'],
  ['xiaomi-mimo', 'xiaomi', 'xiaomimimo.com'],
  ['longcat', null, 'longcat.chat'],
  ['baidu-qianfan', 'baidu', 'baidu.com'],
  ['tencent-cloud', 'tencentcloud', 'cloud.tencent.com'],
  ['huawei-cloud', 'huawei', 'huaweicloud.com'],
  ['volcengine-ark', 'volcengine', 'volcengine.com'],
  ['qwen', 'alibabacloud', 'aliyun.com'],
  ['qwen-plan', 'alibabacloud', 'aliyun.com'],
  ['bailian-plan', 'alibabacloud', 'aliyun.com'],
  ['alibaba-plan', 'alibabacloud', 'aliyun.com'],
  ['mistral', 'mistralai', 'mistral.ai'],
  ['voyage', null, 'voyageai.com'],
  ['groq', 'groq', 'groq.com'],
  ['aws-bedrock', 'amazonwebservices', 'aws.amazon.com'],
  ['azure-openai', 'microsoftazure', 'azure.microsoft.com'],
  ['ollama-cloud', 'ollama', 'ollama.com'],
  ['nous-portal', 'nousresearch', 'nousresearch.com'],
  ['typesafe-jev', null, 'typesafe.com'],
  ['openrouter', 'openrouter', 'openrouter.ai'],
  ['vercel-ai-gateway', 'vercel', 'vercel.com'],
  ['gmi-cloud', null, 'gmicloud.ai'],
  ['nebius', 'nebius', 'nebius.com'],
  ['opencode-go', null, 'opencode.ai', 'opencode.svg'],
  ['clinepass', 'cline', 'cline.bot'],
  ['opencode-zen', null, 'opencode.ai', 'opencode.svg'],
  ['kilo-gateway', 'kilocode', 'kilocode.ai'],
  ['command-code', null, 'commandcode.ai'],
  ['together', 'togetherai', 'together.ai'],
  ['nexus', null, 'nexusrouter.com'],
  ['fireworks', 'fireworksai', 'fireworks.ai'],
  ['siliconflow', null, 'siliconflow.cn'],
  ['nvidia-nim', 'nvidia', 'nvidia.com'],
  ['modelscope', null, 'modelscope.cn'],
  ['aihubmix', null, 'aihubmix.com'],
  ['pipellm', null, 'pipellm.com'],
  ['302ai', null, '302.ai'],
  ['cherryin', null, 'cherryin.ai'],
  ['yuyu', null, 'yuyu.ai'],
  ['packycode', null, 'packycode.com'],
  ['duckcoding', null, 'duckcoding.ai'],
  ['cubence', null, 'cubence.com'],
  ['gptgod', null, 'gptgod.online'],
  ['aicodemirror', null, 'aicodemirror.com'],
  ['novita', 'novitaai', 'novita.ai'],
  ['chutes', null, 'chutes.ai'],
  ['aicoming', null, 'aicoming.top', 'aicoming.svg'],
  ['autodl', null, 'autodl.com', 'autodl.png'],
  ['workbuddy-cn', null, 'copilot.tencent.com', 'workbuddy.svg'],
  ['workbuddy-ai', null, 'workbuddy.ai', 'workbuddy-ai.svg'],
  ['gemini-web', null, 'gemini.google.com', 'gemini.svg'],
  ['doubao', null, 'doubao.com', 'doubao.png'],
  ['custom-http', null, 'example.com', 'generic.svg'],
];

const manifest = {};
const missing = [];

async function get(url, timeout = 15000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { 'user-agent': 'QuotaHUD/2.3.7 logo fetch' } });
    if (!res.ok) return null;
    return { type: res.headers.get('content-type') || '', buf: Buffer.from(await res.arrayBuffer()) };
  } catch {
    return null;
  } finally { clearTimeout(t); }
}

async function one([id, slug, domain, existing]) {
  if (existing && fs.existsSync(path.join(OUT, existing))) {
    manifest[id] = existing;
    return;
  }
  if (slug) {
    const r = await get('https://cdn.simpleicons.org/' + encodeURIComponent(slug) + '/ffffff');
    if (r && r.buf.length > 100 && /svg/i.test(r.type)) {
      const file = id + '.svg';
      fs.writeFileSync(path.join(OUT, file), r.buf);
      manifest[id] = file;
      return;
    }
  }
  const fav = await get('https://www.google.com/s2/favicons?domain=' + encodeURIComponent(domain) + '&sz=128');
  if (fav && fav.buf.length > 100 && /image/i.test(fav.type)) {
    const file = id + '.png';
    fs.writeFileSync(path.join(OUT, file), fav.buf);
    manifest[id] = file;
    return;
  }
  const cb = await get('https://logo.clearbit.com/' + encodeURIComponent(domain));
  if (cb && cb.buf.length > 100 && /image/i.test(cb.type)) {
    const file = id + '.png';
    fs.writeFileSync(path.join(OUT, file), cb.buf);
    manifest[id] = file;
    return;
  }
  missing.push(id);
}

fs.mkdirSync(OUT, { recursive: true });
let i = 0;
async function worker() {
  while (i < TARGETS.length) {
    const item = TARGETS[i++];
    try { await one(item); } catch (e) { missing.push(item[0]); }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ ok: Object.keys(manifest).length, missing, manifest }, null, 1));
