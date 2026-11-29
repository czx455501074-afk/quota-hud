# 数据源与字段映射

Quota HUD 的采集分三层：**Magpie 聚合 → 渠道直连托底 → 手动渠道**。任何一层失败都不会阻塞其他卡片。

## 1. Magpie（主源）

- `GET http://127.0.0.1:3425/v1/magpie/quotas`
- 回环地址免鉴权；返回 `{ data: [providers...] }`。
- 失败时执行 `magpie quota --json`（较慢，字段较少）。
- 设置页可关闭“自动发现 Magpie”。

## 2. 直连托底

| 渠道 | 请求 | 凭据来源 |
| --- | --- | --- |
| Codex | `GET https://chatgpt.com/backend-api/wham/usage`，Bearer access_token | `~/.config/magpie/logins.json` |
| Gemini Web / AGY | `agy --print /quota`，隔离 HOME 到临时目录 | 本机 AGY 登录 |
| Claude Code | `GET https://api.anthropic.com/api/oauth/usage` | `~/.claude/.credentials.json` |
| GitHub Copilot | `GET https://api.github.com/copilot_internal/user` | `gh` 的 `hosts.yml` |
| OpenCode Go | `GET https://opencode.ai/zen/go/v1/usage` | Magpie providers 或手动 Key |
| WorkBuddy | `POST https://copilot.tencent.com/billing/meter/get-user-resource-summary` | Magpie `plugin-auth.json` |
| AutoDL | `GET https://www.autodl.art/api/v1/adl_dev/dev` | 环境变量 `AUTODL_TOKEN` 或手动渠道 |
| OpenRouter | `GET https://openrouter.ai/api/v1/credits` | 环境变量 `OPENROUTER_API_KEY` |
| DeepSeek | `GET https://api.deepseek.com/user/balance` | `DEEPSEEK_API_KEY` |
| Moonshot | `GET https://api.moonshot.cn/v1/users/me/balance` | `MOONSHOT_API_KEY` |
| SiliconFlow | `GET https://api.siliconflow.cn/v1/user/info` | `SILICONFLOW_API_KEY` |
| 12 家中转 | `/api/user/self` 或 `/v1/dashboard/billing/*` | Magpie providers 或 `<ID>_API_KEY` |

> 直连只读，不刷新 OAuth refresh_token；刷新会让 Magpie 侧登录失效。

## 3. 手动渠道

设置 → 数据源 → 手动渠道：

- **预设**：302.AI、AiHubMix、PackyCode、DuckCoding、Cubence、GPTGOD、AICodeMirror、OpenRouter、SiliconFlow、DeepSeek、Moonshot、Novita、Together、Fireworks、Chutes、Nebius。
- **自定义 HTTP**：填 Base URL、API Key / Cookie、请求头、JSON 字段映射（`remaining`、`limit`、`unit`、`windows`）。
- **自定义渠道**：任意 OpenAI 兼容 `/v1/models` 或余额接口。

## 4. 归一化字段

每张卡片最终归一化为：

```json
{
  "id": "provider",
  "title": "Provider",
  "source": "magpie|direct|login|manual",
  "status": "ok|warn|error",
  "windows": [
    { "label": "5 小时", "remaining": 56, "limit": 100, "unit": "percent", "resetsAt": "..." }
  ],
  "balance": { "amount": 12.34, "currency": "USD" },
  "note": "可选说明"
}
```

- `unit=percent`：`remaining` 为 0–100，进度条按百分比显示。
- `unit=credits/tokens/requests`：显示“剩余 / 总量”，`limit=0` 时只显示剩余。
- 余额类卡片显示金额与币种，不显示进度条。

## 5. 签到接口

- WorkBuddy：`POST {endpoint}/v2/billing/meter/checkin-activity-status`、`POST {endpoint}/v2/billing/meter/daily-checkin`；`endpoint` 国内 `https://copilot.tencent.com`，国际 `https://www.workbuddy.ai`。
- 豆包：`POST https://www.doubao.com/alice/user/launch` → `POST /alice/ug/campaign/v3/detail/` → `POST /alice/ug/campaign/landing/checkin`；Cookie 由本机客户端解密。
- 两个接口都可能因活动下线/账号资格返回“不可用”，应用记为 `skip`，不视为失败。

## 6. 安全边界

- 不内置任何账号、Key、Cookie。
- 不提供登录绕过；只读取本机已登录会话。
- 不发送遥测；不把额度或凭据写入日志。
