#!/usr/bin/env node
'use strict';
// 用法: node scripts/test-gpu-probe.cjs
// 在实例运行中时执行，打印每个实例的 status / 6006 端口 / GPU 探测结果（6006 或 Jupyter）。
// 用来确认 v2.3.12 的 GPU 读取链路：6006 优先，失败回落实例内 Jupyter + nvidia-smi。
const { collectAutoDL, resolveToken } = require('../src/main/collector/autodl');

(async () => {
  const token = await resolveToken({});
  if (!token) {
    console.error('AUTODL_TOKEN 未配置：在设置页添加 AutoDL 来源，或设置用户环境变量 AUTODL_TOKEN');
    process.exit(2);
  }
  const r = await collectAutoDL({ sources: { channels: [] } });
  if (!r.ok) {
    console.error('instance list failed:', r.error);
    process.exit(1);
  }
  for (const it of r.instances) {
    const u = it.usage || {};
    const g = u.gpu;
    const gpu = g
      ? [g.source, (g.utilPercent == null ? '?' : g.utilPercent) + '%', g.usedGb + (g.totalGb == null ? 'G' : '/' + g.totalGb + 'G'), g.name || ''].join(' ')
      : 'gpu=null';
    console.log([it.uuid, it.name || '-', it.status, '6006port=' + (u.monitorPort == null ? '?' : u.monitorPort), gpu].join(' | '));
  }
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
