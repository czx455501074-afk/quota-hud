# Quota HUD 2.3.12

Windows 桌面悬浮仪表盘，聚合 AI 订阅额度、API 余额与 AutoDL 实例状态。Electron + 原生 JS，无框架、无打包器。

## 功能

- **真玻璃背景（v2.3.2）**：主进程用 `desktopCapturer` 实时截取窗口后方的桌面，按窗口位置裁剪后送渲染层，用 CSS `filter: blur() saturate() brightness()` 做真实背景模糊；窗口本身用 `setContentProtection(true)` 排除在截屏之外，不会出现自我反馈。玻璃浓度滑块控制模糊背景的可见度，不是简单把窗口调深/调白；圆角由 CSS `border-radius` 抗锯齿绘制，无白底、无直角 fringe。
- **自动列数（默认）/ 单列 / 双列 / 三列**：按窗口宽度自动切换（约 430→1 列、700→2 列、1000→3 列），卡片按实测高度重新分列、保持自然高度，窗口高度随内容自动适配，**没有滚动条**；手动缩放窗口时字号、间距按宽度比例缩放。
- **官方渠道图标**：每张卡片和来源按钮显示该渠道的官方标识，62 个来源已内置官方 SVG / ICO 资源；没有公开 logo 的极少数来源使用品牌色字母徽标，全部离线可用。
- **主题色**：设置页 16 色预设色板 + 自定义取色器，点击即时生效并写入配置。主题色驱动窗口光晕、面板与卡片渐变、边框、图标按钮、来源标签与标题高光；卡片跟随主题色，渠道图标保留品牌色。
- **额度覆盖**：Magpie 里配置过的供应商全部动态成卡（Codex、Gemini Web、AGY、OpenCode Go、WorkBuddy 国内/国际、AIComing、Google AI Studio、DeepSeek…），再加直连托底（OpenRouter、DeepSeek、Kimi/Moonshot、SiliconFlow 余额）与 AutoDL（实例 + 余额）。**没有数据的来源不显示卡片**，不再出现空壳或「Magpie 未获取」提示。
- **来源标注**：每张卡片在副标题行标注数据来源（Magpie / 直连 / 本地登录 / 手动）。
- **刷新**：默认 60 秒，可调 15–3600 秒；标题栏按钮 / F5 / Ctrl+R / 托盘菜单均可手动刷新。
- **Magpie 优先，直连托底**：先读本机 Magpie 网关的额度快照（HTTP，回环免鉴权），失败再跑 `magpie quota --json`；Magpie 没有的渠道走本地凭据直连。
- **任何机器可用**：自动发现 Magpie 供应商与本地登录态；没有 Magpie 时，在设置页的来源目录里添加渠道（API Key / Cookie / 自定义 HTTP + JSON 字段映射）。
- **来源目录（v2.3.8）**：设置 → 数据源以品牌按钮网格展示 64 个供应商与中转站，顶部可搜索名称；点入单独详情页，按官方文档只显示必须手填的字段；已经出额度的来源按钮显示绿点，已添加的手动渠道行也带绿点。
- **官方字段预设（v2.3.8）**：每个来源按官方文档只显示必须手填的字段；Base URL、区域、API 版本、域名等能预设的字段自动填好并折叠到「高级设置」，多数渠道只填一个 API Key 即可保存查询。输入框标签统一为「中文（English）」。
- **AutoDL GPU 利用率与显存（v2.3.12）**：实例运行时读实例自带 AutoPanel 的监控接口 `GET https://<jupyter_domain>/autopanel/v1/monitor`（请求头 `AutodlAutoPanelToken: <jupyter_token>`，5 秒一个采样点，取最新一条 `data.nl[].n.g[0]` 的 `u` 利用率与 `m` 显存已用 MiB），卡片显示 `100% · 31.1G`；开了 6006 自定义服务时优先用它的 `/system_stats`，能额外拿到显存总量显示 `12.4/32G`。都读不到才显示「未监控」，关机仍显示 `—`。
- **AutoDL GPU 行（v2.3.10）**：AutoDL 网页接口只提供 GPU 型号与卡数，不提供利用率/显存，因此 GPU 数据一律取自实例内部；实例未开 6006、Jupyter 也不可达时显示「未监控」并附悬停说明。
- **路由工具余额（v2.3.9）**：自动发现本机 CC Switch、CLIProxyAPI、Codex Router 中配置的供应商，读取 Base URL 与 Key 后按 one-api / OpenAI 计费接口查询余额；未安装或无配置时静默跳过，卡片来源标注「CC Switch」「CLIProxyAPI」「Codex Router」。
- **单实例（v2.3.11）**：除 Electron 自身的 userData 锁，另在 `%APPDATA%/QuotaHUD/instance.lock` 加跨副本锁 —— 便携版（exe 同级 data）与安装版（`%APPDATA%/quota-hud`）不会再各起一个；开发模式（`electron .`）与 `QHUD_ALLOW_MULTI=1` 豁免，便于联调。
- **设置页**：字体、字号、面板/卡片不透明度、模糊、圆角、强调色、背景图、网格、密度、列数（自动/1/2/3）、亚克力开关、刷新间隔、置顶、自启、关到托盘、来源目录管理。
- **托盘常驻（v2.3.3）**：主窗 `skipTaskbar: true`，不在任务栏显示按钮，只保留托盘图标。
- **远程可见（v2.3.5）**：默认关闭 `setContentProtection`，UU 远程、录屏和截图都能看到 HUD；设置页可开启“防止被截屏/录屏”。
- **AIComing 共享额度（v2.3.6）**：`aic-*` 多个供应商只是同一账户的不同路由，卡片只显示一份余额，不再把 4 条路由相加。
- **运行日志（v2.3.7）**：主进程与渲染进程的未捕获异常、设置 patch、窗口材质/圆角变更、渲染进程退出和原生崩溃都会写入 `程序目录\data\logs\main.log`（portable；开发模式为 `%APPDATA%\quota-hud\logs`；2 MB 轮转，保留 3 份）；原生 dump 在 `logs\crashes\`。设置 → 关于 可直接打开日志目录，托盘也有「打开日志文件夹」。材质与窗口区域只在参数真正变化时重设，避免连续换色触发原生崩溃。
- **v2.3 自动签到**：每天定时（默认 09:20）为 WorkBuddy 国内/国际领取每日积分、为豆包领取每日额度；读取 Magpie 登录态与豆包电脑版 Cookie（DPAPI 解密），无需填 Key；设置页可改时间、单独开关、手动触发，主窗页脚显示签到进度。活动未开放时标记「不可用」并在 30 分钟后重试，不阻塞其他渠道。
- **v2.3.2 真玻璃**：实时截屏背景模糊、玻璃浓度/卡片浓度滑块、背景模糊半径、低饱和暗化滤镜、噪点与内缘高光；窗口内容保护避免截屏反馈。
- **v2.3.1 修正**：面板不透明度滑块真正写入 `--panel-alpha`（此前固定 0.46，导致整窗发灰）；默认置顶与整体不透明度 1；贴边收起不再被旧 dockEdge/动画残留劫持，上边缘可正常隐藏；圆角改用 CSS 抗锯齿，去掉 3px region 的像素毛边；进度条加宽到 7px，星光、彗星与扫光加强。
- **v2.2 自动排列**：列数默认「自动」，按窗口宽度 430→1 列、700→2 列、1000→3 列实时重排；手动 1/2/3 列仍可锁定。
- **v2.2 边缘吸附**：拖动窗口到屏幕四边 30px 内，自动以 220ms ease-out 动画吸附到 8px 内边距。
- **v2.2 炫彩流光进度条**：弃用 18 格分段，改为连续渐变条（主题色 → 邻近色 → 品红）+ 背景位移动画 + 高光扫过；低于 20% 自动转红橙警示。
- **v2.2 积分显示**：带 `amount/limit` 的额度窗（WorkBuddy 积分、Copilot 请求数等）显示「剩余 X / 总量 Y 积分」，百分比窗口保持百分比。
- **v2.2 更多订阅与供应商**：自动读取本机 Claude Code OAuth 用量（5 小时 / 7 天）与 GitHub Copilot 高级请求；新增 302.AI、AiHubMix、PackyCode、DuckCoding、Cubence、GPTGOD、AICodeMirror、Novita、Together、Fireworks、Chutes、Nebius 的余额探测（one-api/new-api 通用协议，有数值才出卡）。v2.3.8 起改为可搜索的来源目录（64 个来源）与「本机登录」检测面板。

## 数据源

| 卡片 | 主源 | 托底 |
|---|---|---|
| Codex | Magpie | `codex app-server` JSON-RPC → `GET https://chatgpt.com/backend-api/wham/usage`（读 `~/.config/magpie/logins.json` 的 access_token，不刷新 refresh_token） |
| Gemini Web | Magpie | 无公开 HTTP 额度端点 |
| AGY 订阅 | Magpie | `agy --print /quota` |
| OpenCode Go | Magpie | `GET https://opencode.ai/zen/go/v1/usage`，Bearer key（`providers.json` 的 `opencode-go.key` 或手动） |
| WorkBuddy 国内 | Magpie | `POST https://copilot.tencent.com/billing/meter/get-user-resource-summary`，Bearer access（`plugin-auth.json`） |
| WorkBuddy 国际 | Magpie | 同上，域名 `www.workbuddy.ai` |
| AIComing | Magpie | 汇总所有 AIC 线路为一个余额；不再单列 AIC-GPT / AIC-GEMINI / AIC-CLAUDE / AIC-IMAGE |
| OpenRouter | 直连 | `GET https://openrouter.ai/api/v1/credits`（Bearer key） |
| DeepSeek | 直连 | `GET https://api.deepseek.com/user/balance` |
| Kimi / Moonshot | 直连 | `GET https://api.moonshot.cn/v1/users/me/balance` |
| SiliconFlow | 直连 | `GET https://api.siliconflow.cn/v1/user/info` |
| Claude Code | 本机登录 | `~/.claude/.credentials.json` 的 OAuth token → `GET https://api.anthropic.com/api/oauth/usage`（5 小时 / 7 天） |
| GitHub Copilot | 本机登录 | GitHub CLI `hosts.yml` token → `GET https://api.github.com/copilot_internal/user`（高级请求 / 对话） |
| 302.AI / AiHubMix / PackyCode / DuckCoding / Cubence / GPTGOD / AICodeMirror | 直连 | one-api / new-api：`/api/user/self`，退回 `/v1/dashboard/billing/subscription` + `usage` |
| Novita / Together / Fireworks / Chutes / Nebius | 直连 | 同上通用探测；只有返回真实数值才出卡 |
| AutoDL | 直连 | `www.autodl.art/api/v1/adl_dev/dev`：实例列表、snapshot、钱包；token 取手动渠道 → `AUTODL_TOKEN` 环境变量 → `HKCU\Environment` |
| 豆包 | 手动 | 设置页添加「自定义 HTTP」，填 endpoint、Key/Cookie 与 JSON 字段映射 |

Magpie 网关默认 `http://127.0.0.1:3425`，额度快照 `GET /v1/magpie/quotas`。凭据目录 `%USERPROFILE%\.config\magpie`。直连余额只在 `providers.json` 或手动渠道里存在对应 key 时才请求；请求失败或没有数值就不出卡。

## 同类开源项目调研

- [all-api-hub](https://github.com/qixing-jk/all-api-hub)：New-API / Sub2API 账号的余额与用量看板、自动签到、密钥管理，是最接近“多站余额聚合”的参考。
- [new-api](https://github.com/codzen-ai/new-api)：主流中转聚合系统，统一 OpenAI / Claude / Gemini 协议，其 `/api/user/self`、`/v1/dashboard/billing/*` 是通用余额探测的事实标准。
- [cc-switch](https://github.com/eduStack/cc-switch)：多 CLI 供应商配置切换，参考了它对本机登录态与供应商元数据的组织方式。
- claude-dashboard（多 CLI 用量检查）：一条命令汇总 Claude / Codex / Gemini 等 CLI 用量，验证了“CLI 优先、HTTP 兜底”的采集顺序。

本项目与它们的差异：定位是常驻桌面的玻璃 HUD，Magpie 优先、直连托底，按数据有无动态出卡，不依赖任何单一中转站。

## 运行

```bash
cd app
npm install
node node_modules/electron/install.js   # 首次
env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .
```

> 本机 shell 可能带 `ELECTRON_RUN_AS_NODE=1`，会让 Electron 以 Node 模式启动并报 `requestSingleInstanceLock` 错误，必须 `env -u`。

## 打包

```bash
npm run dist     # electron-builder --win portable --x64
```

产物：`dist/QuotaHUD-2.1.0.exe`（portable，约 110 MB）。portable 启动时解压到 `%TEMP%\QuotaHUD`（`unpackDirName` 固定），配置与缓存写到 exe 同级的 `data/` 目录（`PORTABLE_EXECUTABLE_DIR`）。

当前 `electron-builder.yml` 用 `asar: false`，打包后资源以 `resources/app/` 目录形式存在，便于现场排查；仍产出单文件 exe。若要恢复 asar，把该行改回 `true` 重新 `npm run dist` 即可。

**在本机 shell 里验证 exe 时**：先清掉 `ELECTRON_RUN_AS_NODE`，否则 exe 会以 Node 模式启动、无窗口并静默退出（exit 0），传参会报 `bad option`。PowerShell 示例：

```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
Start-Process .\dist\QuotaHUD-2.0.0.exe
```

不要用 bash 后台 job 启动 GUI：job 结束会回收整个进程树（表现为 exit 2147483651）。用 `Start-Process` 脱离作业对象。若出现“启动了但没窗口”，先查残留实例是否持有单实例锁：`Get-CimInstance Win32_Process | Where-Object { $_.Name -like '*Quota*' }`。

## 目录

```
src/main/main.js           窗口、托盘、IPC、autostart、bounds 持久化
src/main/settings.js       config.json 默认值 + 深合并 + 原子写
src/main/secrets.js        safeStorage 加解密（enc:v1:）
src/main/collector/
  index.js                 Collector：编排、缓存、排序、电源操作
  magpie.js                HTTP / CLI 双通道
  codex.js                 app-server JSON-RPC
  agy.js                   agy CLI 解析
  autodl.js                实例 / snapshot / 钱包 / 开关机
  channels.js              OpenCode、WorkBuddy、Codex HTTP、自定义渠道
  local-creds.js           读取 Magpie providers/plugin-auth/logins
  http-balance.js          OpenAI 兼容中转余额
src/renderer/              HUD 与设置页（HTML/CSS/JS）
```

## 开源参考

- [masoudjaafariwork/Claude-usage](https://github.com/masoudjaafariwork/Claude-usage)：无边框透明窗、贴边、原子写设置、卡片玻璃渐变。
- [PeterVillanueva/Cursor-Widget](https://github.com/PeterVillanueva/Cursor-Widget)：`setOpacity`、`screen-saver` 置顶、preload 订阅函数。
- [Javis603/token-monitor](https://github.com/Javis603/token-monitor)：Windows portable 打包、`asarUnpack`、sidecar 钩子。
- [steipete/CodexBar](https://github.com/steipete/CodexBar)：复用本机登录态、多窗口额度模型。
- [wiscaksono/opencode-usage](https://github.com/wiscaksono/opencode-usage)：OpenCode Zen `/zen/go/v1/usage` 与三条进度条。
- [zzh799/dsh-opencode-usage](https://github.com/zzh799/dsh-opencode-usage)：缓存 TTL、失败冷却、凭据掩码。
- [Seo-Rii/electron-acrylic-window](https://github.com/Seo-Rii/electron-acrylic-window)：已归档；Win10 真模糊无维护方案，故 Win10 走 CSS 假玻璃。

## 已知限制

- **Acrylic**：仅 Win11 22H2+；开 `transparent` 后系统不给窗口圆角（圆角由 CSS 裁卡片）。Win10 上 `backgroundMaterial` 会白底/黑底，代码按 build 号关闭。
- **Gemini Web / 豆包**：没有稳定的公开额度接口，分别依赖 Magpie 与手动 HTTP。
- **AIComing**：部分账号返回 `hard_limit_usd=0` 的壳值，卡片显示 ¥0.00 时以 Magpie 结果为准。
- **Codex token**：直连只读 access_token，不刷新；刷新会导致 Magpie 侧登录失效。
- **AutoDL**：关机实例仍会读 snapshot，界面标注「上次」时间；开机/关机按钮走 `/power_on`、`/power_off`。

## 贴边自动收起（v2.2.1）

- 把窗口拖到任意屏幕边缘 34px 内松手，窗口滑出屏幕，只留下 28px 玻璃把手（竖排 `QUOTA` 标签）。
- 鼠标移到把手上，窗口滑回屏幕内；鼠标离开窗口约 0.5 秒后自动收回。
- 设置 → 行为：`贴边自动收起` 开关、`收起后露出的像素`（8–48，默认 28）。
- 实现：`src/main/main.js` 的 `dockTo / undock / startDockPoll`；`move` 事件 220ms 防抖，`animateTo` 260ms ease-out；收起期间忽略 `hud:autosize`，也不保存收起坐标。
- 关闭该开关时退回旧的 8px 吸附对齐。

## 2.2.2 修正

- **越过边缘也能收起**：判定改为有符号“越界/贴近”评分（left = workArea.x + 44 - x 等），拖过头不再因为距离变大而失效；四边一致。
- **响应更快**：轮询 50ms；鼠标进入边缘 26px 内立即滑出；离开窗口 120ms 即收回。
- **更细的把手**：默认露出 8px（可调 4–24），改成细长流光渐变 + 白色星光点沿边漂移，不再显示竖排文字/粗玻璃条。
- **圆角直角框**：两个窗口加 `thickFrame: false`，去掉 Windows 原生 WS_THICKFRAME 的 1px 灰色方框；圆角仍由 `setShape` 裁切。
- **进度条星光**：`.bar-fill` 内新增 `.bar-stars`，三层白色高光点在已填充段内漂移并闪烁。
