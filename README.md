# Quota HUD

一个常驻桌面的 AI 订阅额度仪表盘：玻璃质感、无边框、贴边自动收起，汇总 Codex、Gemini、Claude、Copilot、OpenCode、WorkBuddy、豆包、AutoDL 等渠道的剩余额度，并支持 WorkBuddy / 豆包每日自动签到。

> 当前版本：**2.3.4** · Windows 10/11 x64 · Electron + 原生 JavaScript，无前端框架。

## 功能

- **玻璃 HUD**：无边框、圆角、启动/贴边时截屏背景模糊；默认不做内容保护，UU 远程、录屏和截图都能看到。玻璃浓度、卡片浓度、模糊半径、主题色均可调。
- **贴边自动收起**：拖到屏幕上/下/左/右边缘后只留一条细流光把手；鼠标悬停滑出，移开自动缩回。四边使用同一套有符号距离判定，拖过头也能触发。
- **自动列数**：按窗口宽度在 1/2/3 列之间自动切换，也可手动锁定。
- **多来源额度**：Magpie 为主源；Magpie 不在线时走各渠道的直连托底；也支持手动添加任意 OpenAI 兼容 / 自定义 HTTP 渠道。
- **订阅与登录态**：自动读取本机 Claude Code、GitHub Copilot、Codex、OpenCode、WorkBuddy 的登录凭据，不要求手动填 Key。
- **自动签到**：每天固定时间领取 WorkBuddy 国内/国际积分、豆包每日额度；支持单独开关、手动触发、失败重试与页脚进度。
- **托盘常驻**：默认不显示任务栏按钮，只保留托盘图标；关闭窗口可最小化到托盘。
- **本地优先**：配置与签到状态只写入本机；不上传凭据，不做遥测。

## 界面

主窗口由标题栏、渠道卡片网格、页脚组成。每张卡片显示渠道名、来源标签、状态、窗口额度/余额、重置时间；百分比额度用流光进度条表示，积分/余额显示“剩余 / 总量”。

设置窗口包含五个页签：

| 页签 | 内容 |
| --- | --- |
| 外观 | 字体、字号、玻璃浓度、卡片浓度、背景模糊、圆角、主题色、背景图、网格、密度、列数、系统亚克力 |
| 数据源 | Magpie 自动发现、刷新间隔、手动渠道（预设 + 自定义 HTTP + JSON 字段映射）、登录态扫描 |
| 行为 | 置顶、整体不透明度、开机自启、关闭到托盘、贴边自动收起、露出像素 |
| 签到 | 总开关、每日时间、WorkBuddy/豆包开关、豆包 Cookie 兜底、立即签到、最近结果 |
| 关于 | 版本、数据源说明、构建信息 |

## 数据来源

完整字段与端点见 [docs/DATA-SOURCES.md](docs/DATA-SOURCES.md)。

| 渠道 | 首选 | 托底 |
| --- | --- | --- |
| Magpie 聚合 | `GET http://127.0.0.1:3425/v1/magpie/quotas` | `magpie quota --json` |
| Codex | Magpie | `GET https://chatgpt.com/backend-api/wham/usage`（只读 access_token，不刷新） |
| Gemini Web / AGY | Magpie | 本机 `agy --print /quota`（隔离 HOME） |
| Claude Code | 本机 OAuth | `GET https://api.anthropic.com/api/oauth/usage` |
| GitHub Copilot | 本机 gh 登录 | `GET https://api.github.com/copilot_internal/user` |
| OpenCode Go | Magpie | `GET https://opencode.ai/zen/go/v1/usage` |
| WorkBuddy | Magpie | `POST https://copilot.tencent.com/billing/meter/get-user-resource-summary`（国际域 `www.workbuddy.ai`） |
| 豆包 | 手动自定义 HTTP | 无公开额度端点 |
| AutoDL | 直连 | `https://www.autodl.art/api/v1/adl_dev/dev` |
| OpenRouter / DeepSeek / Moonshot / SiliconFlow / 12 家中转 | 直连 | 有 Key 才请求 |

> 各平台的额度接口可能随客户端版本变化；本项目只读取本机已登录的凭据，不提供账号、不绕过登录。

## 快速开始

### 环境

- Windows 10 1809+ / Windows 11，x64
- Node.js 22+（仅构建需要）
- 可选：本机运行 Magpie 网关（`127.0.0.1:3425`），可获得最完整的渠道覆盖

### 开发运行

```bash
npm ci
npm start
```

### 打包 portable exe

```bash
npm run dist
# 产物：dist/QuotaHUD-2.3.4.exe
```

打包为单文件 portable exe，运行后解压到临时目录；配置写入 exe 同级的 `data/`（`PORTABLE_EXECUTABLE_DIR`）。首次启动会自动创建配置。

### 安装到固定目录（推荐）

portable exe 每次运行会解压到临时目录，开机自启建议复制到固定位置：

```powershell
$dir = "$env:LOCALAPPDATA\Programs\QuotaHUD"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Copy-Item .\dist\QuotaHUD-2.3.4.exe "$dir\QuotaHUD.exe" -Force
```

然后在“启动”文件夹创建快捷方式，目标为 `%LOCALAPPDATA%\Programs\QuotaHUD\QuotaHUD.exe`。完整步骤、卸载与旧版替换见 [docs/DEPLOY.md](docs/DEPLOY.md)。

## 配置与数据

| 内容 | 位置 |
| --- | --- |
| 应用配置 | portable：`<exe 目录>/data/config.json`；开发：Electron `userData/config.json` |
| 签到状态 | 同目录 `checkin.json` |
| 窗口位置 | `config.json` 的 `behavior.window` |
| 凭据 | 不复制、不缓存；每次采集时从 Magpie / 本机登录文件 / 环境变量读取 |

设置页的“恢复默认”会重置外观与行为；不会删除手动渠道以外的系统文件。

## 自动签到

- 默认每天 **09:20** 执行，启动后 12 秒首查，每 30 秒检查一次。
- WorkBuddy：读取 Magpie 的 `plugin-auth.json`，先查活动状态，再领取每日积分；国内与国际账号分别执行。
- 豆包：读取豆包电脑版 Chromium Cookie（Windows DPAPI + AES-256-GCM 解密），调用活动接口领取；解密失败时可在设置页粘贴 Cookie 兜底。
- 结果三态：`done` / `fail` / `skip`。活动未开放、奖励确认中等情况记为 `skip`，不会每 30 秒反复请求；失败 30 分钟后重试。
- 页脚“签到 2/2”按 WorkBuddy 组 + 豆包组统计，悬停可看每端消息。

## 隐私与安全

- 所有凭据只在本机内存中使用；仓库与日志不包含 API Key、Cookie、Token。
- 豆包 Cookie 解密依赖 Windows DPAPI，仅当前用户可解密；不会上传。
- 背景截屏只用于本机窗口合成，截屏结果不落盘、不发送。
- 默认关闭内容保护（`setContentProtection(false)`），所以 UU 远程、录屏和截图可以看到 HUD；开启“防止被截屏/录屏”后窗口会从捕获中隐藏，并改为每 0.9 秒截屏刷新背景。
- 仓库不包含任何个人账号、邮箱、绝对路径或测试截图。

## 目录结构

```text
src/
  main/
    main.js            # 窗口、托盘、IPC、贴边、截屏背景
    settings.js        # 配置 schema 与迁移
    checkin.js         # WorkBuddy / 豆包签到
    secrets.js         # 本机凭据读取
    collector/         # Magpie、Codex、AutoDL、订阅、余额、渠道
  preload/preload.js   # 受控 IPC 桥
  renderer/            # HUD 与设置页（原生 HTML/CSS/JS）
build/                 # 图标与托盘资源
scripts/make-icons.mjs # 纯 Node 生成 PNG/ICO
docs/                  # 部署与数据源说明
```

## 常见问题

**窗口发灰 / 背景不模糊**
设置 → 外观 → 打开“背景模糊”，玻璃浓度调低。原生“系统亚克力”在部分 Windows 构建会呈灰底，默认关闭。

**UU 远程 / 录屏看不到窗口**
设置 → 外观 → 关闭“防止被截屏/录屏”。该开关默认关闭；开启后 Windows 会把窗口从屏幕捕获中排除，远程控制自然看不到。

**贴边不收起**
确认“行为 → 贴边自动收起”开启；拖到边缘后松手，窗口应在 300ms 内缩入。若被其他置顶窗口遮挡，先在“行为”中打开“窗口置顶”。

**任务栏没有图标**
这是默认行为：主窗口 `skipTaskbar: true`，只保留托盘图标。右键托盘可显示/隐藏、刷新、立即签到、打开设置、退出。

**签到显示“不可用”**
活动未对当前账号开放或奖励确认中。保留 `skip` 状态，活动开放后自动重试；也可在设置页手动触发。

**Magpie 未连接**
HUD 会退回直连与本地登录态；没有 Magpie 时可在“数据源”手动添加渠道。Codex 直连只读 access_token，刷新 refresh_token 会让 Magpie 侧登录失效。

## 开发

- 无框架、无打包器；`src/renderer` 直接由 Electron 加载。
- 主进程通过 `contextBridge` 暴露白名单 IPC；渲染进程无 Node 权限。
- 配置迁移在 `src/main/settings.js`，每次 schema 变更递增 `version` 并写迁移。
- 图标由 `scripts/make-icons.mjs` 生成，不依赖图像库。

## License

MIT。第三方图标归各自品牌所有，仅用于渠道识别。
