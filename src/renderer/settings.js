'use strict';
const $ = (id) => document.getElementById(id);
function reportError(where, err) {
  try {
    const text = err && err.stack ? err.stack : String(err);
    window.hud.log('error', 'settings', where + ': ' + text);
  } catch {}
}
window.addEventListener('error', (e) => {
  if (e && e.target && e.target !== window) return;
  reportError('window.error', (e && (e.error || e.message)) || 'unknown');
});
window.addEventListener('unhandledrejection', (e) => reportError('unhandledrejection', e && e.reason));
let S = null;
let editingId = null;
let LAST_STATE = null;
const META = window.PROVIDER_META || { docs: {}, fields: {} };
let PROVIDER_LOGOS = {};
async function loadIconManifest() {
  try {
    const res = await fetch('icons/manifest.json', { cache: 'no-store' });
    if (res.ok) PROVIDER_LOGOS = await res.json();
  } catch (e) {
    reportError('icon manifest', e);
  }
}

function deepSet(obj, path, value) {
  const parts = path.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) { o[parts[i]] = o[parts[i]] || {}; o = o[parts[i]]; }
  o[parts[parts.length - 1]] = value;
  return obj;
}
function patch(obj) {
  return window.hud.patchSettings(obj).catch((e) => {
    reportError('patchSettings', e);
    return S || {};
  });
}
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
  window.hud.checkinStatus().then(renderCheckin).catch((e) => reportError('checkinStatus', e));
  window.hud.logInfo().then((info) => {
    const el = $('logPath'); if (el) el.value = (info && info.path) || '';
    const hint = $('logHint');
    if (hint) {
      const c = info && info.lastCrash;
      hint.textContent = c
        ? '上次原生崩溃：' + (c.date || '') + '（dump 在 crashes/）'
        : '尚未记录到原生崩溃；设置异常和渲染进程退出都会写入日志。';
    }
  }).catch((e) => reportError('logInfo', e));
  renderChannels();
  renderCatalog();
  renderLogins();
}
function renderChannels() {
  const list = (S.sources.channels || []);
  const el = $('channels');
  if (!el) return;
  el.innerHTML = list.length ? list.map((c) => {
    const p = providerForChannel(c);
    const dep = channelDeployed(c);
    return '<div class="channel" data-id="' + esc(c.id) + '">' +
      '<input type="checkbox" ' + (c.enabled !== false ? 'checked' : '') + ' data-act="toggle" title="启用" />' +
      '<span class="ch-ico">' + providerIcon(p, 20) + '</span>' +
      '<span class="name">' + esc(c.label || p.name) + '</span>' +
      '<span class="type">' + esc(TYPE_LABEL[c.type] || c.type) + (c.baseUrl ? ' · ' + esc(c.baseUrl) : '') + '</span>' +
      '<span class="spacer"></span>' +
      '<span class="prov-dot ' + (dep ? 'on' : 'off') + '" title="' + (dep ? '已部署，HUD 正在显示额度' : '尚未出额度') + '"></span>' +
      '<button data-act="edit">编辑</button><button data-act="del">删除</button></div>';
  }).join('') : '<div class="hint">尚未添加手动渠道。点上面的厂商或中转站按钮，进入单独页面填写。</div>';
}
const PROVIDERS = [
  { id: 'anthropic', name: 'Anthropic', group: 'vendor', type: 'custom-http', base: 'https://api.anthropic.com', icon: 'anthropic.svg', color: '#D97757', desc: 'Claude 官方 API', hint: '官方 API Key 没有公开余额端点；保存后可在高级映射里指定额度字段，或填中转地址。', match: ['claude', 'anthropic'] },
  { id: 'openai', name: 'OpenAI', group: 'vendor', type: 'openai-compatible', base: 'https://api.openai.com', icon: 'openai.svg', color: '#10A37F', desc: 'GPT 与 Codex 官方 API', hint: '会尝试 one-api 余额接口与 /v1/dashboard/billing/* 用量接口；Codex 订阅额度优先从 Magpie 读取。', match: ['codex', 'openai'] },
  { id: 'google-gemini', name: 'Google Gemini', group: 'vendor', type: 'custom-http', base: 'https://generativelanguage.googleapis.com', icon: 'gemini.svg', color: '#4285F4', desc: 'Gemini Developer API', hint: '官方 API Key 没有统一余额端点；Gemini Web 额度请用下面的 Gemini Web 或 Magpie 登录态。', match: ['google-ai-studio', 'google gemini'] },
  { id: 'vertex-ai', name: 'Vertex AI', group: 'vendor', type: 'custom-http', base: 'https://us-central1-aiplatform.googleapis.com', icon: 'google.svg', color: '#4285F4', desc: 'Google Cloud Vertex AI', hint: '需要项目、区域与服务账号；在高级映射里指定账单或配额字段。', match: ['vertex'] },
  { id: 'deepseek', name: 'DeepSeek', group: 'vendor', type: 'openai-compatible', base: 'https://api.deepseek.com', icon: 'deepseek.svg', color: '#4D6BFE', desc: 'DeepSeek 官方 API', hint: '余额接口为 /user/balance；若自动探测不到，可在高级映射里指定 balance_infos 字段。', match: ['deepseek'] },
  { id: 'xai', name: 'xAI', group: 'vendor', type: 'openai-compatible', base: 'https://api.x.ai', letter: 'x', color: '#111827', desc: 'Grok 官方 API', hint: 'OpenAI 兼容接口；额度以官方控制台为准，可填中转地址。', match: ['xai', 'grok'] },
  { id: 'kimi', name: 'Kimi', group: 'vendor', type: 'openai-compatible', base: 'https://api.moonshot.cn', letter: 'K', color: '#111827', desc: 'Moonshot / Kimi 官方 API', hint: 'OpenAI 兼容接口；余额接口可能因账号类型不同。', match: ['kimi', 'moonshot'] },
  { id: 'kimi-code', name: 'Kimi Code', group: 'vendor', type: 'custom-http', base: 'https://api.moonshot.cn', letter: 'K', color: '#111827', desc: 'Kimi 编程订阅', hint: '订阅额度通常只在本机登录态里；优先用 Magpie 登录态，或填中转地址。', match: ['kimi code'] },
  { id: 'zhipu', name: 'Zhipu GLM', group: 'vendor', type: 'openai-compatible', base: 'https://open.bigmodel.cn/api/paas/v4', letter: 'Z', color: '#3859FF', desc: '智谱 GLM 官方 API', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['zhipu', 'glm'] },
  { id: 'zai', name: 'Z.ai', group: 'vendor', type: 'openai-compatible', base: 'https://api.z.ai/api/paas/v4', letter: 'Z', color: '#3859FF', desc: 'Z.ai GLM 国际站', hint: 'OpenAI 兼容接口；额度以控制台为准。', match: ['z.ai', 'zai'] },
  { id: 'minimax', name: 'MiniMax', group: 'vendor', type: 'openai-compatible', base: 'https://api.minimax.chat/v1', letter: 'M', color: '#FF5A5F', desc: 'MiniMax 官方 API', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['minimax'] },
  { id: 'stepfun', name: 'StepFun', group: 'vendor', type: 'openai-compatible', base: 'https://api.stepfun.com/v1', letter: 'S', color: '#16A085', desc: '阶跃星辰官方 API', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['stepfun'] },
  { id: 'xiaomi-mimo', name: 'Xiaomi MiMo', group: 'vendor', type: 'openai-compatible', base: 'https://api.xiaomimimo.com/v1', letter: 'M', color: '#FF6900', desc: '小米 MiMo 官方 API', hint: 'OpenAI 兼容接口；额度以控制台为准。', match: ['mimo', 'xiaomi'] },
  { id: 'longcat', name: 'LongCat', group: 'vendor', type: 'openai-compatible', base: 'https://api.longcat.chat/openai/v1', letter: 'L', color: '#FF6B35', desc: 'LongCat 官方 API', hint: 'OpenAI 兼容接口；额度以控制台为准。', match: ['longcat'] },
  { id: 'baidu-qianfan', name: 'Baidu Qianfan', group: 'vendor', type: 'custom-http', base: 'https://qianfan.baidubce.com/v2', letter: '百', color: '#2932E1', desc: '百度千帆', hint: '需要百度云 IAM / API Key；在高级映射里指定额度字段。', match: ['qianfan', 'baidu'] },
  { id: 'tencent-cloud', name: 'Tencent Cloud', group: 'vendor', type: 'custom-http', base: 'https://api.hunyuan.cloud.tencent.com/v1', letter: '腾', color: '#0052D9', desc: '腾讯混元 / 云 API', hint: '需要腾讯云 SecretId / SecretKey 或兼容网关；在高级映射里指定字段。', match: ['tencent', 'hunyuan'] },
  { id: 'huawei-cloud', name: 'Huawei Cloud', group: 'vendor', type: 'custom-http', base: 'https://api.modelarts-maas.com/v1', letter: '华', color: '#CF0A2C', desc: '华为云 ModelArts', hint: '需要华为云 IAM 凭据；在高级映射里指定字段。', match: ['huawei', 'modelarts'] },
  { id: 'volcengine-ark', name: 'Volcengine Ark', group: 'vendor', type: 'custom-http', base: 'https://ark.cn-beijing.volces.com/api/v3', letter: '火', color: '#1664FF', desc: '火山方舟', hint: 'Ark API Key 没有统一余额端点；在高级映射里指定用量字段。', match: ['ark', 'volcengine'] },
  { id: 'qwen', name: 'Qwen', group: 'vendor', type: 'openai-compatible', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', letter: 'Q', color: '#615CED', desc: '通义千问 DashScope', hint: 'OpenAI 兼容接口；额度以阿里云控制台为准。', match: ['qwen', 'dashscope'] },
  { id: 'qwen-plan', name: 'Qwen Plan', group: 'vendor', type: 'custom-http', base: 'https://dashscope.aliyuncs.com', letter: 'Q', color: '#615CED', desc: '通义千问订阅套餐', hint: '订阅额度通常只在本机登录态里；优先用 Magpie 登录态。', match: ['qwen plan'] },
  { id: 'bailian-plan', name: 'Bailian Plan', group: 'vendor', type: 'custom-http', base: 'https://bailian.console.aliyun.com', letter: '百', color: '#FF6A00', desc: '阿里云百炼套餐', hint: '订阅额度通常只在本机登录态里；优先用 Magpie 登录态。', match: ['bailian'] },
  { id: 'alibaba-plan', name: 'Alibaba Plan', group: 'vendor', type: 'custom-http', base: 'https://bailian.console.aliyun.com', letter: '阿', color: '#FF6A00', desc: '阿里云 AI 套餐', hint: '订阅额度通常只在本机登录态里；优先用 Magpie 登录态。', match: ['alibaba plan'] },
  { id: 'mistral', name: 'Mistral', group: 'vendor', type: 'openai-compatible', base: 'https://api.mistral.ai/v1', letter: 'M', color: '#FA520F', desc: 'Mistral 官方 API', hint: 'OpenAI 兼容接口；额度以控制台为准。', match: ['mistral'] },
  { id: 'voyage', name: 'Voyage AI', group: 'vendor', type: 'custom-http', base: 'https://api.voyageai.com/v1', letter: 'V', color: '#0F172A', desc: 'Voyage 向量模型', hint: '按 token 计费；在高级映射里指定用量字段。', match: ['voyage'] },
  { id: 'groq', name: 'Groq', group: 'vendor', type: 'openai-compatible', base: 'https://api.groq.com/openai/v1', letter: 'G', color: '#F55036', desc: 'Groq 官方 API', hint: 'OpenAI 兼容接口；额度以控制台为准。', match: ['groq'] },
  { id: 'aws-bedrock', name: 'Amazon Bedrock', group: 'vendor', type: 'custom-http', base: 'https://bedrock-runtime.us-east-1.amazonaws.com', letter: 'A', color: '#FF9900', desc: 'AWS Bedrock', hint: '需要 AWS 凭据与区域；在高级映射里指定账单字段。', match: ['bedrock'] },
  { id: 'azure-openai', name: 'Azure OpenAI', group: 'vendor', type: 'custom-http', base: 'https://YOUR-RESOURCE.openai.azure.com', letter: 'A', color: '#0078D4', desc: 'Azure OpenAI Service', hint: '把地址换成你的资源名；Key 填 Azure API Key。', match: ['azure'] },
  { id: 'ollama-cloud', name: 'Ollama Cloud', group: 'vendor', type: 'custom-http', base: 'https://ollama.com', letter: 'O', color: '#111827', desc: 'Ollama 云模型', hint: '官方额度端点不稳定；可填中转地址或自定义映射。', match: ['ollama'] },
  { id: 'nous-portal', name: 'Nous Portal', group: 'vendor', type: 'openai-compatible', base: 'https://api.nousresearch.com/v1', letter: 'N', color: '#6D28D9', desc: 'Nous Research API', hint: 'OpenAI 兼容接口；额度以控制台为准。', match: ['nous'] },
  { id: 'typesafe-jev', name: 'TypeSafe Jev', group: 'vendor', type: 'custom-http', base: 'https://api.typesafe.com', letter: 'T', color: '#0EA5E9', desc: 'TypeSafe 额度服务', hint: '按你的服务地址填写；在高级映射里指定额度字段。', match: ['typesafe'] },
  { id: 'openrouter', name: 'OpenRouter', group: 'relay', type: 'openai-compatible', base: 'https://openrouter.ai/api/v1', letter: 'O', color: '#6467F2', desc: '聚合多家模型', hint: 'OpenRouter 余额接口为 /api/v1/credits；若探测不到，可在高级映射指定 data.total_credits。', match: ['openrouter'] },
  { id: 'vercel-ai-gateway', name: 'Vercel AI Gateway', group: 'relay', type: 'openai-compatible', base: 'https://ai-gateway.vercel.sh/v1', letter: 'V', color: '#111827', desc: 'Vercel 模型网关', hint: 'OpenAI 兼容接口；额度以 Vercel 控制台为准。', match: ['vercel'] },
  { id: 'gmi-cloud', name: 'GMI Cloud', group: 'relay', type: 'openai-compatible', base: 'https://api.gmi-serving.com/v1', letter: 'G', color: '#00A3FF', desc: 'GMI 推理云', hint: 'OpenAI 兼容接口；额度以控制台为准。', match: ['gmi'] },
  { id: 'nebius', name: 'Nebius', group: 'relay', type: 'openai-compatible', base: 'https://api.studio.nebius.ai/v1', letter: 'N', color: '#4F46E5', desc: 'Nebius AI Studio', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['nebius'] },
  { id: 'opencode-go', name: 'OpenCode Go', group: 'relay', type: 'opencode', base: 'https://opencode.ai/zen/go/v1', icon: 'opencode.svg', color: '#F97316', desc: 'OpenCode Go 订阅', hint: '读取 OpenCode Go 的 rolling / weekly / monthly 用量接口。', match: ['opencode-go', 'opencode go'] },
  { id: 'clinepass', name: 'ClinePass', group: 'relay', type: 'custom-http', base: 'https://api.cline.bot', letter: 'C', color: '#00B8D9', desc: 'Cline 通行证', hint: '按 Cline 账户接口填写；在高级映射里指定额度字段。', match: ['cline'] },
  { id: 'opencode-zen', name: 'OpenCode Zen', group: 'relay', type: 'opencode', base: 'https://opencode.ai/zen/v1', icon: 'opencode.svg', color: '#F97316', desc: 'OpenCode Zen 模型', hint: '读取 OpenCode 用量接口；若账号没有 Zen 订阅会返回不可用。', match: ['opencode-zen', 'opencode zen'] },
  { id: 'kilo-gateway', name: 'Kilo Gateway', group: 'relay', type: 'openai-compatible', base: 'https://api.kilocode.ai/v1', letter: 'K', color: '#7C3AED', desc: 'Kilo Code 网关', hint: 'OpenAI 兼容接口；额度以控制台为准。', match: ['kilo'] },
  { id: 'command-code', name: 'Command Code', group: 'relay', type: 'custom-http', base: 'https://api.commandcode.ai', letter: 'C', color: '#111827', desc: 'Command Code 订阅', hint: '按订阅接口填写；在高级映射里指定字段。', match: ['command code'] },
  { id: 'together', name: 'Together AI', group: 'relay', type: 'openai-compatible', base: 'https://api.together.xyz/v1', letter: 'T', color: '#0F6FFF', desc: 'Together 推理云', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['together'] },
  { id: 'nexus', name: 'Nexus', group: 'relay', type: 'custom-http', base: 'https://api.nexusrouter.com/v1', letter: 'N', color: '#22C55E', desc: 'Nexus 路由', hint: '按服务地址填写；在高级映射里指定额度字段。', match: ['nexus'] },
  { id: 'fireworks', name: 'Fireworks AI', group: 'relay', type: 'openai-compatible', base: 'https://api.fireworks.ai/inference/v1', letter: 'F', color: '#FF5C35', desc: 'Fireworks 推理云', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['fireworks'] },
  { id: 'siliconflow', name: 'SiliconFlow', group: 'relay', type: 'openai-compatible', base: 'https://api.siliconflow.cn/v1', letter: 'S', color: '#6E56CF', desc: '硅基流动', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['siliconflow'] },
  { id: 'nvidia-nim', name: 'NVIDIA NIM', group: 'relay', type: 'openai-compatible', base: 'https://integrate.api.nvidia.com/v1', letter: 'N', color: '#76B900', desc: 'NVIDIA NIM', hint: 'OpenAI 兼容接口；额度以 NVIDIA 控制台为准。', match: ['nvidia'] },
  { id: 'modelscope', name: 'ModelScope', group: 'relay', type: 'openai-compatible', base: 'https://api-inference.modelscope.cn/v1', letter: 'M', color: '#624AFF', desc: '魔搭社区', hint: 'OpenAI 兼容接口；额度以魔搭控制台为准。', match: ['modelscope', '魔搭'] },
  { id: 'aihubmix', name: 'AiHubMix', group: 'relay', type: 'openai-compatible', base: 'https://aihubmix.com', letter: 'A', color: '#0EA5E9', desc: '聚合中转', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['aihubmix'] },
  { id: 'pipellm', name: 'PipeLLM', group: 'relay', type: 'custom-http', base: 'https://api.pipellm.com/v1', letter: 'P', color: '#F59E0B', desc: 'PipeLLM 中转', hint: '按服务地址填写；在高级映射里指定额度字段。', match: ['pipellm'] },
  { id: '302ai', name: '302.AI', group: 'relay', type: 'openai-compatible', base: 'https://api.302.ai', letter: '3', color: '#6366F1', desc: '302.AI 中转', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['302.ai', '302ai'] },
  { id: 'cherryin', name: 'CherryIN', group: 'relay', type: 'custom-http', base: 'https://api.cherryin.ai/v1', letter: 'C', color: '#EC4899', desc: 'CherryIN 中转', hint: '按服务地址填写；在高级映射里指定额度字段。', match: ['cherryin'] },
  { id: 'yuyu', name: '鱼鱼连线', group: 'relay', type: 'custom-http', base: 'https://api.yuyu.ai/v1', letter: '鱼', color: '#14B8A6', desc: '鱼鱼连线中转', hint: '按服务地址填写；在高级映射里指定额度字段。', match: ['鱼鱼', 'yuyu'] },
  { id: 'packycode', name: 'PackyCode', group: 'relay', type: 'openai-compatible', base: 'https://api.packycode.com', letter: 'P', color: '#8B5CF6', desc: 'PackyCode 中转', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['packycode'] },
  { id: 'duckcoding', name: 'DuckCoding', group: 'relay', type: 'openai-compatible', base: 'https://api.duckcoding.ai', letter: 'D', color: '#F59E0B', desc: 'DuckCoding 中转', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['duckcoding'] },
  { id: 'cubence', name: 'Cubence', group: 'relay', type: 'openai-compatible', base: 'https://api.cubence.com', letter: 'C', color: '#10B981', desc: 'Cubence 中转', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['cubence'] },
  { id: 'gptgod', name: 'GPTGOD', group: 'relay', type: 'openai-compatible', base: 'https://api.gptgod.online', letter: 'G', color: '#6366F1', desc: 'GPTGOD 中转', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['gptgod'] },
  { id: 'aicodemirror', name: 'AICodeMirror', group: 'relay', type: 'openai-compatible', base: 'https://api.aicodemirror.com', letter: 'A', color: '#06B6D4', desc: 'AICodeMirror 中转', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['aicodemirror'] },
  { id: 'novita', name: 'Novita AI', group: 'relay', type: 'openai-compatible', base: 'https://api.novita.ai/v1', letter: 'N', color: '#00C2A8', desc: 'Novita 推理云', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['novita'] },
  { id: 'chutes', name: 'Chutes', group: 'relay', type: 'openai-compatible', base: 'https://llm.chutes.ai/v1', letter: 'C', color: '#22C55E', desc: 'Chutes 推理云', hint: 'OpenAI 兼容接口；余额以控制台为准。', match: ['chutes'] },
  { id: 'aicoming', name: 'AIComing', group: 'relay', type: 'aicoming', base: 'https://aicoming.top', icon: 'aicoming.svg', color: '#F97316', desc: 'AIComing / one-api 余额', hint: '多个 aic-* 供应商共用同一账户额度；卡片只显示一份余额。', match: ['aicoming', 'aic-'] },
  { id: 'autodl', name: 'AutoDL', group: 'relay', type: 'autodl', base: 'https://www.autodl.com', icon: 'autodl.png', color: '#F59E0B', desc: 'AutoDL 实例与余额', hint: '填写 AutoDL Token；读取实例状态、余额与累计消费。', match: ['autodl'] },
  { id: 'workbuddy-cn', name: 'WorkBuddy 国内', group: 'relay', type: 'workbuddy', base: 'https://copilot.tencent.com', icon: 'workbuddy.svg', color: '#3370FF', desc: 'WorkBuddy 国内版', hint: '读取 Magpie 的 WorkBuddy 登录态，通常不需要手动填 Key。', match: ['workbuddy-cn', 'workbuddy 国内'] },
  { id: 'workbuddy-ai', name: 'WorkBuddy 国际', group: 'relay', type: 'workbuddy-ai', base: 'https://www.workbuddy.ai', icon: 'workbuddy-ai.svg', color: '#3370FF', desc: 'WorkBuddy 国际版', hint: '读取 Magpie 的 WorkBuddy AI 登录态；签到活动可能未开放。', match: ['workbuddy-ai', 'workbuddy-intl', 'workbuddy 国际'] },
  { id: 'gemini-web', name: 'Gemini Web', group: 'relay', type: 'gemini-web', base: 'https://gemini.google.com', icon: 'gemini.svg', color: '#4285F4', desc: 'Gemini 网页订阅额度', hint: '读取 Magpie 的 Gemini Web 额度；没有独立 HTTP 余额端点。', match: ['gemini-web', 'gemini web'] },
  { id: 'doubao', name: '豆包', group: 'relay', type: 'doubao', base: 'https://www.doubao.com', icon: 'doubao.png', color: '#1664FF', desc: '豆包电脑版额度', hint: '读取豆包电脑版登录 Cookie（DPAPI 解密）；通常不需要手动填 Key。', match: ['doubao', '豆包'] },
  { id: 'custom-http', name: '自定义 HTTP', group: 'relay', type: 'custom-http', base: '', icon: 'generic.svg', color: '#94A3B8', desc: '任意返回 JSON 的额度接口', hint: '填写完整接口地址，并在高级映射里把 JSON 字段映射到 remaining / limit / used。', match: [] },
];
const TYPE_LABEL = {
  'openai-compatible': 'OpenAI 兼容余额', aicoming: 'AIComing 余额', autodl: 'AutoDL 实例',
  opencode: 'OpenCode 用量', workbuddy: 'WorkBuddy 国内', 'workbuddy-ai': 'WorkBuddy 国际',
  'gemini-web': 'Gemini Web', doubao: '豆包', 'custom-http': '自定义 HTTP',
};
function providerById(id) {
  return PROVIDERS.find((p) => p.id === id) || PROVIDERS[PROVIDERS.length - 1];
}
function providerForChannel(c) {
  if (!c) return providerById('custom-http');
  if (c.providerId) { const p = PROVIDERS.find((x) => x.id === c.providerId); if (p) return p; }
  const p = PROVIDERS.find((x) => x.type === c.type && (!c.baseUrl || x.base === c.baseUrl));
  return p || providerById('custom-http');
}
function cardKeys() {
  const keys = [];
  for (const c of (LAST_STATE && LAST_STATE.cards) || []) keys.push(c.id, c.type, c.title, c.name);
  return keys.filter(Boolean).map((v) => String(v).toLowerCase());
}
function isDeployed(p) {
  const keys = cardKeys();
  return (p.match || []).some((m) => keys.some((k) => k.includes(String(m).toLowerCase())));
}
function channelDeployed(c) {
  const keys = cardKeys();
  const own = [c.providerId, c.label, c.baseUrl].filter(Boolean).map((v) => String(v).toLowerCase());
  return own.some((k) => keys.some((ck) => ck.includes(k) || k.includes(ck)));
}
function providerDocs(p) {
  return (META.docs && META.docs[p.id]) || '';
}

function fieldValue(c, key) {
  if (!c) return '';
  if (key.indexOf('extra.') === 0) {
    const v = c.extra && c.extra[key.slice(6)];
    if (v == null) return '';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  return c[key] == null ? '' : String(c[key]);
}

function fieldsFor(p) {
  if (META.fields && META.fields[p.id]) return META.fields[p.id];
  const label = { key: 'label', label: '显示名称（Name）', type: 'text', preset: p.name, hidden: true };
  const base = { key: 'baseUrl', label: '接口地址（Base URL）', preset: p.base, hidden: true };
  const key = { key: 'apiKey', label: 'API Key（密钥）', type: 'password', required: true, placeholder: '粘贴该渠道的 Key' };
  if (p.type === 'workbuddy' || p.type === 'workbuddy-ai') {
    return [label, { key: 'apiKey', label: 'Access Token（访问令牌，可选）', type: 'password', manual: true, hint: '留空则读取 Magpie 登录态。' }, { key: 'extra.uid', label: 'User ID（用户 ID，可选）', hidden: true }, { key: 'extra.domain', label: '域名（Domain，可选）', preset: String(p.base || '').replace(/^https?:\/\//, ''), hidden: true }];
  }
  if (p.type === 'gemini-web') return [label, { key: 'cookie', label: 'Cookie（登录态）', type: 'password', required: true, hint: '从已登录 Gemini Web 的浏览器复制 Cookie。' }];
  if (p.type === 'doubao') return [label, { key: 'cookie', label: 'Cookie（登录态，可选）', type: 'password', manual: true, hint: '留空则读取豆包客户端本地登录态。' }];
  if (p.type === 'autodl') return [label, { key: 'apiKey', label: 'Token（AutoDL 令牌）', type: 'password', required: true, hint: 'AutoDL 控制台 → 账号设置 → Token。' }];
  if (p.type === 'opencode') return [label, { key: 'apiKey', label: 'API Key（密钥）', type: 'password', required: true }, { key: 'baseUrl', label: '接口地址（Base URL）', preset: p.base, hidden: true }];
  if (p.type === 'custom-http') {
    return [label, { key: 'baseUrl', label: '额度接口（Endpoint URL）', required: true, manual: true, placeholder: 'https://example.com/api/balance' }, { key: 'apiKey', label: 'API Key（密钥，可选）', type: 'password' }, { key: 'cookie', label: 'Cookie（登录态，可选）', type: 'password', hidden: true }, { key: 'extra.map', label: '字段映射（JSON Path）', type: 'textarea', rows: 3, hidden: true, placeholder: '{"remaining":"data.quota","limit":"data.limit","used":"data.used_quota"}' }, { key: 'extra.headers', label: '请求头（Headers，可选）', type: 'textarea', rows: 2, hidden: true, placeholder: '{"X-Api-Version":"2024-01"}' }];
  }
  return [label, base, key];
}

function renderFields(p, c) {
  const el = $('chFields');
  if (!el) return;
  const list = fieldsFor(p);
  const isPreset = (f) => f.hidden || f.key === 'label' || (f.key === 'baseUrl' && p.base && !f.manual);
  el.innerHTML = list.map((f) => {
    let v = fieldValue(c, f.key);
    if (!c && f.key === 'baseUrl') v = p.base || '';
    if (!c && f.key === 'label') v = p.name || '';
    if (!v && f.preset != null) v = f.preset;
    const id = 'f_' + f.key.replace(/[^a-zA-Z0-9]/g, '_');
    const req = f.required ? ' <span class="req">*</span>' : '';
    const hint = f.hint ? '<div class="hint">' + esc(f.hint) + '</div>' : '';
    const ph = esc(f.placeholder || '');
    const cls = 'field' + (isPreset(f) ? ' is-preset' : '');
    if (f.type === 'textarea') {
      return '<div class="' + cls + '"><label for="' + id + '">' + esc(f.label) + req + '</label><textarea id="' + id + '" data-key="' + esc(f.key) + '" rows="' + (f.rows || 3) + '" placeholder="' + ph + '">' + esc(v) + '</textarea>' + hint + '</div>';
    }
    const type = f.type === 'password' ? 'password' : 'text';
    return '<div class="' + cls + '"><label for="' + id + '">' + esc(f.label) + req + '</label><input id="' + id + '" data-key="' + esc(f.key) + '" type="' + type + '" value="' + esc(v) + '" placeholder="' + ph + '" autocomplete="off" />' + hint + '</div>';
  }).join('');
  const adv = $('chAdvanced');
  if (adv) adv.hidden = !list.some(isPreset);
  el.classList.remove('show-preset');
  if (adv) adv.textContent = '高级设置';
}

function readFields() {
  const out = {};
  document.querySelectorAll('#chFields [data-key]').forEach((el) => { out[el.dataset.key] = el.value; });
  return out;
}

function providerIcon(p, size) {
  const s = size || 26;
  const file = p.icon || PROVIDER_LOGOS[p.id];
  if (file) return '<span class="prov-ico" style="width:' + s + 'px;height:' + s + 'px"><img src="icons/' + esc(file) + '" alt="" draggable="false" /></span>';
  return '<span class="prov-letter" style="--pc:' + esc(p.color || '#94A3B8') + ';width:' + s + 'px;height:' + s + 'px;font-size:' + Math.max(10, Math.round(s * 0.4)) + 'px">' + esc(p.letter || p.name.slice(0, 1)) + '</span>';
}
function providerButton(p) {
  return '<button class="prov" data-provider="' + esc(p.id) + '" title="' + esc(p.desc) + '">' +
    providerIcon(p, 26) + '<span class="prov-name">' + esc(p.name) + '</span>' +
    (isDeployed(p) ? '<span class="prov-dot on" title="已部署，HUD 正在显示额度"></span>' : '') +
    '</button>';
}
function renderCatalog() {
  const vEl = $('srcVendors'), rEl = $('srcRelays');
  if (!vEl || !rEl) return;
  const q = (($('srcSearch') && $('srcSearch').value) || '').trim().toLowerCase();
  const hit = (p) => !q || [p.name, p.desc, p.id].concat(p.match || []).join(' ').toLowerCase().includes(q);
  const vendors = PROVIDERS.filter((p) => p.group === 'vendor' && hit(p));
  const relays = PROVIDERS.filter((p) => p.group === 'relay' && hit(p));
  vEl.innerHTML = vendors.length ? vendors.map(providerButton).join('') : '<div class="hint">没有匹配的供应商</div>';
  rEl.innerHTML = relays.length ? relays.map(providerButton).join('') : '<div class="hint">没有匹配的中转站</div>';
  const count = PROVIDERS.filter(isDeployed).length;
  if ($('srcCount')) $('srcCount').textContent = PROVIDERS.length + ' 个来源 · ' + count + ' 个已部署';
  if ($('srcHint')) $('srcHint').textContent = (q && !vendors.length && !relays.length) ? '没有找到「' + q + '」，试试更短的关键词。' : '';
}
function openDetail(providerId, channelId) {
  const c = channelId ? ((S.sources.channels || []).find((x) => x.id === channelId) || null) : null;
  const p = c ? providerForChannel(c) : providerById(providerId);
  editingId = c ? c.id : null;
  const type = c ? c.type : p.type;
  $('chType').value = type;
  $('chProviderId').value = p.id === 'custom-http' ? '' : p.id;
  $('chProviderIcon').innerHTML = providerIcon(p, 36);
  $('chProviderName').textContent = c ? (c.label || p.name) : p.name;
  $('chProviderDesc').textContent = p.desc || '';
  $('chProviderHint').textContent = p.hint || TYPE_LABEL[type] || '';
  const docs = providerDocs(p);
  const docsEl = $('chDocs');
  if (docsEl) {
    docsEl.href = docs || '#';
    docsEl.style.display = docs ? '' : 'none';
  }
  renderFields(p, c);
  $('chDelete').hidden = !editingId;
  $('chHint').textContent = editingId ? '正在编辑现有渠道' : '';
  $('srcCatalog').hidden = true;
  $('srcDetail').hidden = false;
  const first = document.querySelector('#chFields input:not([type=hidden]), #chFields textarea');
  if (first) first.focus();
}
function closeDetail() {
  $('srcDetail').hidden = true;
  $('srcCatalog').hidden = false;
  editingId = null;
  $('chHint').textContent = '';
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
  const providerId = $('chProviderId').value;
  const p = providerById(providerId || 'custom-http');
  const fields = fieldsFor(p);
  const vals = readFields();
  const label = String(vals.label || '').trim() || p.name || type;
  for (const f of fields) {
    if (f.required && !String(vals[f.key] || '').trim()) {
      $('chHint').textContent = '请填写「' + f.label + '」';
      return;
    }
  }
  let baseUrl = String(vals.baseUrl || '').trim() || p.base || '';
  if (!baseUrl && !['workbuddy', 'workbuddy-ai', 'doubao', 'gemini-web', 'opencode', 'autodl', 'aicoming'].includes(type)) {
    $('chHint').textContent = '请填写 Base URL';
    return;
  }
  const list = (S.sources.channels || []).slice();
  const existing = editingId ? list.find((c) => c.id === editingId) : null;
  const extra = Object.assign({}, (existing && existing.extra) || {});
  for (const f of fields) {
    if (f.key.indexOf('extra.') !== 0) continue;
    const k = f.key.slice(6);
    const raw = String(vals[f.key] !== undefined ? vals[f.key] : (f.preset != null ? f.preset : '')).trim();
    if (!raw) { delete extra[k]; continue; }
    if (k === 'map' || k === 'headers') {
      try { extra[k] = JSON.parse(raw); }
      catch { $('chHint').textContent = '「' + f.label + '」不是合法 JSON'; return; }
    } else {
      extra[k] = raw;
    }
  }
  const apiKey = vals.apiKey !== undefined ? vals.apiKey : (existing && existing.apiKey) || '';
  const cookie = vals.cookie !== undefined ? vals.cookie : (existing && existing.cookie) || '';
  const rec = Object.assign({}, existing || {}, {
    id: existing ? existing.id : 'ch-' + Date.now().toString(36),
    type, label, baseUrl, apiKey, cookie, extra,
    enabled: existing ? existing.enabled !== false : true,
  });
  if (providerId) rec.providerId = providerId; else delete rec.providerId;
  if (existing) {
    const i = list.findIndex((c) => c.id === existing.id);
    if (i >= 0) list[i] = rec;
  } else {
    list.push(rec);
  }
  S = await patch({ sources: { channels: list } });
  const saved = label;
  closeDetail();
  renderCatalog();
  renderChannels();
  if ($('srcHint')) $('srcHint').textContent = '已保存 ' + saved + '，正在查询额度…';
  window.hud.refresh();
}
function editChannel(id) {
  if (id) openDetail(null, id);
}
async function removeChannel(id) {
  if (!id || !confirm('删除这个渠道？')) return;
  const list = (S.sources.channels || []).filter((c) => c.id !== id);
  S = await patch({ sources: { channels: list } });
  if (editingId === id) closeDetail();
  renderCatalog();
  renderChannels();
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
  $('srcSearch').oninput = renderCatalog;
  ['srcVendors', 'srcRelays'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('click', (e) => {
      const b = e.target.closest('.prov');
      if (b) openDetail(b.dataset.provider);
    });
  });
  $('chBack').onclick = closeDetail;
  $('chBack2').onclick = closeDetail;
  $('chDelete').onclick = () => { if (editingId) removeChannel(editingId); };
  $('btnScanLogins').onclick = renderLogins;
  $('btnOpenLogs').onclick = () => window.hud.openLogs().catch((e) => reportError('openLogs', e));
  $('chSave').onclick = saveChannel;
  $('chAdvanced').onclick = () => {
    const f = $('chFields');
    const on = f.classList.toggle('show-preset');
    $('chAdvanced').textContent = on ? '收起高级' : '高级设置';
  };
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
  const boot = await window.hud.init();
  S = (boot && boot.settings) || await window.hud.getSettings();
  LAST_STATE = (boot && boot.state) || null;
  await loadIconManifest();
  bind();
  fill();
  window.hud.onSettings((s) => { S = s; });
  window.hud.onState((st) => { LAST_STATE = st; renderCatalog(); renderChannels(); });
}
main().catch((e) => reportError('settings.main', e));
