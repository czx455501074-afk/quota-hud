# Quota HUD 2.3.12

常驻 Windows 桌面的玻璃质感悬浮仪表盘，把 AI 订阅额度、API 余额、本机中转站余额和 AutoDL 实例状态收在一屏里。Electron + 原生 JS，无框架、无打包器，单文件便携 exe。

- **不填 Key 也能用**：自动发现本机 Magpie 网关与各 CLI 登录态，能读到多少显示多少，没数据的来源不出卡。
- **一屏看完**：Codex / Gemini Web / AGY / Claude Code / Copilot / WorkBuddy / OpenCode Go / AIComing / DeepSeek / OpenRouter / Kimi / SiliconFlow 等，加 AutoDL 实例与钱包。
- **贴边隐藏**：拖到屏幕边缘自动收起，只留一条流光把手，鼠标靠近再滑回来。
- **零依赖运行**：便携版解压即用，数据写在 exe 同级的 `data\` 目录，不碰注册表（除自启项）。

---

## 目录

- [一、安装](#一安装)
- [二、首次配置](#二首次配置)
- [三、功能详解](#三功能详解)
- [四、数据源](#四数据源)
- [五、快捷键与托盘](#五快捷键与托盘)
- [六、构建与开发](#六构建与开发)
- [七、目录结构](#七目录结构)
- [八、故障排查](#八故障排查)
- [九、已知限制](#九已知限制)
- [十、版本历史](#十版本历史)

---

## 一、安装

### 方式 A：便携版（推荐）

1. 从 [Releases](https://github.com/czx455501074-afk/quota-hud/releases) 下载 `QuotaHUD-2.3.12.exe`（约 110 MB，单文件，无需安装）。
2. 放到一个**固定且不常移动**的目录，例如 `C:\Apps\QuotaHUD\QuotaHUD.exe`。开机自启会记住这个路径，移动后需要重新开启自启。
3. 双击运行。首次启动会把 payload 解压到 `%TEMP%\QuotaHUD`（约 1–2 秒），随后出现玻璃窗口。

首次运行后的目录结构：

```
C:\Apps\QuotaHUD\
  QuotaHUD.exe
  data\
    config.json      设置（字体、主题色、来源、渠道密钥等）
    cache.json       上一次采集结果，启动时先显示缓存
    logs\main.log    运行日志（2 MB 轮转，保留 3 份）
    logs\crashes\    原生崩溃 dump
```

> 便携版的数据跟着 exe 走（`PORTABLE_EXECUTABLE_DIR`）。把整个目录复制到另一台机器，配置和密钥一起带走（密钥用 Windows DPAPI 加密，换机器后需重新填）。

### 覆盖升级（重要）

便携版每次启动都从 exe 里解压 payload 到 `%TEMP%\QuotaHUD`，**如果该目录已存在，会直接复用旧文件**。所以升级必须按这个顺序：

1. 托盘图标右键 → 退出（不要只关窗口，窗口默认只是隐藏）。
2. 删除 `%TEMP%\QuotaHUD` 整个目录。
3. 用新 exe 覆盖旧 exe。
4. 重新启动。

漏掉第 2 步的表现是：exe 换了，界面还是旧版本号。

### 方式 B：从源码运行

```bash
git clone https://github.com/czx455501074-afk/quota-hud.git
cd quota-hud
npm install
node node_modules/electron/install.js   # 首次
npm start                                # = electron .
```

> 本机 shell 若带 `ELECTRON_RUN_AS_NODE=1`（部分 IDE/终端会注入），Electron 会以 Node 模式启动并立刻退出。用 `env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron .` 或 PowerShell 里 `Remove-Item Env:ELECTRON_RUN_AS_NODE` 后再启动。

### 开机自启与单实例

- 设置 → 行为 → 「开机自动启动」写入 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`，值指向**稳定的 exe 路径**（便携版取 `PORTABLE_EXECUTABLE_FILE`，不是 `%TEMP%` 里的解包副本）。
- 单实例是双保险：Electron 自身的 userData 锁 + `%APPDATA%\QuotaHUD\instance.lock` 的跨副本锁。后者会校验 pid 是否存活，死锁自动清理。因此**便携版和安装版同时存在也只会跑一个**。
- 开发联调要跑多个实例时：`electron .`（未打包）天然豁免，或设 `QHUD_ALLOW_MULTI=1`。

### 卸载

1. 托盘 → 退出。
2. 删除 exe 所在目录（含 `data\`）。
3. 删 `%TEMP%\QuotaHUD`、`%APPDATA%\QuotaHUD`、`%APPDATA%\quota-hud`。
4. 若开过自启：设置里关掉，或删除注册表 `HKCU\...\Run\com.quotahud.app`。

---

## 二、首次配置

打开设置（标题栏齿轮 / 托盘菜单）后，大多数情况**什么都不用填**：

| 场景 | 需要做什么 |
|---|---|
| 装了 [Magpie](https://github.com/) 网关 | 无。默认读 `http://127.0.0.1:3425/v1/magpie/quotas`，失败再跑 `magpie quota --json` |
| 本机登录过 Claude Code / Copilot / Codex CLI | 无。自动读本机凭据文件 |
| 只有中转站 Key | 设置 → 数据源 → 搜品牌 → 只填 API Key → 保存 |
| 要显示 AutoDL | 设置 → 数据源 → AutoDL → 填 token；或设用户环境变量 `AUTODL_TOKEN` |
| 要显示豆包额度 | 设置 → 数据源 → 自定义 HTTP，填 endpoint / Cookie 与 JSON 字段映射 |

AutoDL token 的获取：登录 [autodl.com](https://www.autodl.com) → 控制台 → 账号设置 → 开发者 token。读取顺序是：**手动渠道里的 token → 环境变量 `AUTODL_TOKEN` → 注册表 `HKCU\Environment`**。

---

## 三、功能详解

### 1. 额度聚合（Magpie 优先，直连托底）

- 先读本机 Magpie 网关的额度快照（HTTP，回环免鉴权），失败再执行 `magpie quota --json`。
- Magpie 没有的渠道走本地凭据直连：读 `%USERPROFILE%\.config\magpie` 下的 `providers.json`、`plugin-auth.json`、`logins.json`，有 key 才请求，没数值就不出卡。
- 每张卡片副标题标注来源：**Magpie / 直连 / 本地登录 / 手动**，以及账号邮箱、Key 尾号。
- 同一账户的多条路由不重复累加：AIComing 的 `aic-*` 供应商合并为一份余额（v2.3.6）。
- 采集失败但有历史数据时显示「缓存」徽标 + 上次成功时间，不整卡消失。

### 2. 来源目录（v2.3.8）

- 设置 → 数据源：64 个供应商/中转站以品牌图标网格展示，顶部可按名称搜索。
- 点进单个来源是独立详情页，按官方文档**只显示必须手填的字段**；Base URL、区域、API 版本等能预设的自动填好并折叠进「高级设置」。多数渠道只需一个 API Key。
- 已经出额度的来源按钮带绿点；手动添加的渠道行也带绿点。
- 62 个来源内置官方 SVG / ICO 图标，其余用品牌色字母徽标，全部离线可用。

### 3. 路由工具余额（v2.3.9）

自动发现本机三类中转工具，读取其中的 Base URL 与 Key，按 one-api / OpenAI 计费接口查余额，卡片来源标注工具名：

- **CC Switch**：`~/.cc-switch/config.json`、`cc-switch.db`
- **CLIProxyAPI**：`config.yaml`
- **Codex Router**：`.codexruout`

未安装或无配置时静默跳过，不产生空卡。设置里关掉「自动发现本机中转」可整体停用。

### 4. AutoDL 实例（含 GPU 利用率与显存，v2.3.12）

每个实例一张卡：名称、区域、卡型 × 数量、运行状态、CPU / 内存 / 磁盘、单价、开机时间，右侧电源按钮直接开关机；卡片底部还有账户余额。

**GPU 行**是三条数据链路按顺序尝试的结果：

| 顺序 | 来源 | 能拿到什么 | 前提 |
|---|---|---|---|
| 1 | 实例内 6006 自定义服务的 `/system_stats` | 显存已用 / 总量、卡名 | 用户自己开了 6006（如 ComfyUI） |
| 2 | 实例内 AutoPanel 的 `GET /autopanel/v1/monitor` | **GPU 利用率 % + 显存已用** | 实例运行中（默认就有） |
| 3 | 实例内 Jupyter kernel 执行 `nvidia-smi` | 利用率 + 显存 | 前两条都失败时兜底 |

第 2 条是 v2.3.12 新增的主通道：AutoDL 网页控制台的接口不返回 GPU 字段，但实例自带的 AutoPanel 每 5 秒采一次，接口用 snapshot 里的 `jupyter_domain` + `jupyter_token` 就能读，**不需要开任何服务、不需要密码**。

卡片显示规则：

- 有数据：`100% · 31.1G`（利用率 · 显存已用）；开了 6006 时显示 `12.4/32G` 带总量。
- 运行中但三条都读不到：`未监控`，悬停有说明。
- 已关机：`—`，并标注 snapshot 的「上次」时间。

### 5. 自动签到（v2.3）

- 每天定时（默认 09:20）为 WorkBuddy 国内/国际领每日积分、为豆包领每日额度。
- 读 Magpie 登录态与豆包电脑版 Cookie（DPAPI 解密），无需填 Key。
- 设置页可改时间、单独开关、手动触发；主窗页脚显示签到进度 `签到 2/2`。
- 活动未开放时标「不可用」，30 分钟后重试，不阻塞其他渠道。

### 6. 界面与窗口

- **真玻璃背景（v2.3.2）**：主进程用 `desktopCapturer` 实时截取窗口后方桌面，按窗口位置裁剪后送渲染层，用 CSS `filter: blur() saturate() brightness()` 做真实模糊；窗口本身 `setContentProtection(true)` 排除在截屏之外，不会自我反馈。玻璃浓度滑块控制模糊背景可见度，不是把窗口调深/调白。
- **自动列数**：按窗口宽度切换（约 430→1 列、700→2 列、1000→3 列），卡片按实测高度分列，窗口高度随内容自适应，**没有滚动条**；手动可锁 1/2/3 列。
- **贴边自动收起（v2.2.1 / v2.2.2）**：拖到屏幕边缘 34px 内松手，窗口滑出屏幕只留一条细流光把手（默认 8px，可调 4–24）；鼠标靠近 26px 内滑回，离开 120ms 收回。拖过头也生效。
- **主题色**：设置页 16 色预设 + 自定义取色器，即时生效并写入配置；驱动窗口光晕、卡片渐变、边框、图标按钮与标题高光，渠道图标保留品牌色。
- **进度条**：连续渐变条（主题色 → 邻近色 → 品红）+ 位移动画 + 高光扫过，低于 20% 转红橙警示，填充段内有星光漂移。
- **托盘常驻（v2.3.3）**：主窗 `skipTaskbar: true`，不占任务栏按钮，只留托盘图标。
- **远程可见（v2.3.5）**：默认关闭内容保护，UU 远程、录屏、截图都能看到 HUD；设置页可重新开启「防止被截屏/录屏」。

### 7. 设置项一览

字体与字号、面板/卡片不透明度、背景模糊与玻璃浓度、圆角、强调色、背景图、网格与密度、列数（自动/1/2/3）、亚克力开关、刷新间隔（15–3600 秒，默认 60）、窗口置顶、开机自启、关闭到托盘、贴边收起与露出像素、来源目录管理、自动签到时间与开关、日志目录入口。

### 8. 运行日志（v2.3.7）

- 主进程与渲染进程的未捕获异常、设置 patch、窗口材质/圆角变更、渲染进程退出、原生崩溃都写入 `data\logs\main.log`（开发模式为 `%APPDATA%\quota-hud\logs`），2 MB 轮转保留 3 份。
- 原生 dump 在 `logs\crashes\`。设置 → 关于 可直接打开日志目录，托盘菜单也有「打开日志文件夹」。

---

## 四、数据源

| 卡片 | 主源 | 托底 |
|---|---|---|
| Codex | Magpie | `codex app-server` JSON-RPC → `GET https://chatgpt.com/backend-api/wham/usage`（读 `~/.config/magpie/logins.json` 的 access_token，不刷新 refresh_token） |
| Gemini Web | Magpie | 无公开 HTTP 额度端点 |
| AGY 订阅 | Magpie | `agy --print /quota` |
| OpenCode Go | Magpie | `GET https://opencode.ai/zen/go/v1/usage`，Bearer key |
| WorkBuddy 国内 | Magpie | `POST https://copilot.tencent.com/billing/meter/get-user-resource-summary` |
| WorkBuddy 国际 | Magpie | 同上，域名 `www.workbuddy.ai` |
| AIComing | Magpie | 汇总所有 AIC 线路为一个余额 |
| OpenRouter | 直连 | `GET https://openrouter.ai/api/v1/credits` |
| DeepSeek | 直连 | `GET https://api.deepseek.com/user/balance` |
| Kimi / Moonshot | 直连 | `GET https://api.moonshot.cn/v1/users/me/balance` |
| SiliconFlow | 直连 | `GET https://api.siliconflow.cn/v1/user/info` |
| Claude Code | 本机登录 | `~/.claude/.credentials.json` OAuth token → `GET https://api.anthropic.com/api/oauth/usage` |
| GitHub Copilot | 本机登录 | GitHub CLI `hosts.yml` token → `GET https://api.github.com/copilot_internal/user` |
| 302.AI / AiHubMix / PackyCode / DuckCoding / Cubence / GPTGOD / AICodeMirror 等 | 直连 | one-api / new-api：`/api/user/self`，退回 `/v1/dashboard/billing/subscription` + `usage` |
| Novita / Together / Fireworks / Chutes / Nebius | 直连 | 同上通用探测，只有真实数值才出卡 |
| CC Switch / CLIProxyAPI / Codex Router | 直连 | 读本机配置里的 Base URL + Key，按 one-api 计费接口查余额 |
| AutoDL | 直连 | `www.autodl.art/api/v1/adl_dev/dev`：实例列表、snapshot、钱包；GPU 走实例内 AutoPanel |
| 豆包 | 手动 | 设置页「自定义 HTTP」：endpoint、Key/Cookie、JSON 字段映射 |

Magpie 网关默认 `http://127.0.0.1:3425`，额度快照 `GET /v1/magpie/quotas`，凭据目录 `%USERPROFILE%\.config\magpie`。

---

## 五、快捷键与托盘

| 操作 | 方式 |
|---|---|
| 立即刷新 | 标题栏刷新按钮 / `F5` / `Ctrl+R` / 托盘「立即刷新」 |
| 打开设置 | 标题栏齿轮 / 托盘「设置」 |
| 显示/隐藏窗口 | 托盘图标单击 |
| 打开日志目录 | 设置 → 关于 / 托盘「打开日志文件夹」 |
| 退出 | 托盘「退出」（关窗口默认只是隐藏） |

---

## 六、构建与开发

```bash
cd app
npm install
npm run dist     # electron-builder --win portable --x64 → dist/QuotaHUD-<version>.exe
```

- `electron-builder.yml` 用 `asar: false`，打包后资源以 `resources/app/` 目录形式存在，便于现场排查；仍产出单文件 exe。
- 本机验证 exe 时必须清掉 `ELECTRON_RUN_AS_NODE`，否则会以 Node 模式启动、无窗口并静默退出。PowerShell：

```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
Start-Process .\dist\QuotaHUD-2.3.12.exe
```

- 不要用 bash 后台 job 启动 GUI：job 结束会回收整个进程树。要脱离作业对象请用 `Start-Process`。
- 无测试框架；改完采集逻辑用 `node scripts/test-routers.js`（路由余额）、`node scripts/test-gpu-probe.cjs`（AutoDL GPU）做冒烟验证，UI 用 `node scripts/verify-ui.mjs`（需先带 `--remote-debugging-port` 启动）。

---

## 七、目录结构

```
src/main/main.js            窗口、托盘、IPC、自启、单实例锁、bounds 持久化
src/main/settings.js        config.json 默认值 + 深合并 + 原子写
src/main/secrets.js         safeStorage 加解密（enc:v1:）
src/main/logger.js          日志与崩溃上报
src/main/collector/
  index.js                  Collector：编排、缓存、排序、电源操作
  magpie.js                 HTTP / CLI 双通道
  codex.js                  app-server JSON-RPC
  agy.js                    agy CLI 解析
  autodl.js                 实例 / snapshot / 钱包 / GPU / 开关机
  routers.js                CC Switch / CLIProxyAPI / Codex Router 发现
  channels.js               OpenCode、WorkBuddy、Codex HTTP、自定义渠道
  local-creds.js            读取 Magpie providers/plugin-auth/logins
  http-balance.js           OpenAI 兼容中转余额
src/renderer/               HUD 与设置页（HTML/CSS/JS）
scripts/                    构建、验证与探测脚本
```

---

## 八、故障排查

**Q：exe 换了，界面还是旧版本号？**
`%TEMP%\QuotaHUD` 里有旧的解包 payload。退出程序 → 删该目录 → 重新启动。

**Q：双击没反应 / 启动后立刻退出？**
先查是否已有实例在跑（单实例锁会静默退出）：
```powershell
Get-CimInstance Win32_Process | Where-Object { $_.Name -like '*Quota*' } | Select ProcessId, ExecutablePath
```
再确认不是 `ELECTRON_RUN_AS_NODE` 导致的 Node 模式启动。

**Q：AutoDL 卡片显示「未监控」？**
实例必须处于**运行中**。v2.3.12 起会自动读实例内 AutoPanel 的监控接口；如果仍然读不到，实例可能刚启动（等一个刷新周期）、或该实例的 AutoPanel 版本不同。命令行验证：
```bash
node scripts/test-gpu-probe.cjs
```
输出里应出现 `panel 100% 31.1G` 这样的行。

**Q：开机后出现两个窗口？**
v2.3.11 之前的版本会用 `%TEMP%` 解包路径注册自启，且两套数据目录各有一把锁。升级到 2.3.11+ 后：删掉 `HKCU\...\Run` 里的旧项与启动文件夹里的 `QuotaHUD.lnk`，在设置里重新开一次自启。

**Q：日志在哪？**
便携版 `<exe 目录>\data\logs\main.log`；开发模式 `%APPDATA%\quota-hud\logs\main.log`。设置 → 关于 → 打开日志目录。

---

## 九、已知限制

- **Acrylic**：仅 Win11 22H2+；开 `transparent` 后系统不给窗口圆角（圆角由 CSS 裁卡片）。Win10 上 `backgroundMaterial` 会白底/黑底，代码按 build 号关闭。
- **Gemini Web / 豆包**：没有稳定的公开额度接口，分别依赖 Magpie 与手动 HTTP。
- **AIComing**：部分账号返回 `hard_limit_usd=0` 的壳值，卡片显示 ¥0.00 时以 Magpie 结果为准。
- **Codex token**：直连只读 access_token，不刷新；刷新会导致 Magpie 侧登录失效。
- **AutoDL GPU 显存总量**：只有 6006 自定义服务提供 `vram_total`；AutoPanel 只给已用量，因此默认显示 `31.1G` 而不是 `31.1/32G`。
- **AutoDL 关机实例**：仍会读 snapshot，界面标注「上次」时间，不代表实时值。

---

## 十、版本历史

| 版本 | 内容 |
|---|---|
| 2.3.12 | AutoDL GPU 利用率与显存改走实例内 AutoPanel 监控接口，无需开 6006；修掉硬编码版本号 |
| 2.3.11 | 跨副本单实例锁；开机自启改用稳定 launcher 路径 |
| 2.3.10 | AutoDL GPU 行三态（数值 / 未监控 / —），不再裸 `—` |
| 2.3.9 | 自动发现 CC Switch / CLIProxyAPI / Codex Router 并读余额 |
| 2.3.8 | 来源字段预设只显示必填项；62/64 官方图标 |
| 2.3.7 | 运行日志（2 MB 轮转 + crashReporter）与 64 源可搜索来源目录 |
| 2.3.6 | 修复 AIComing 多供应商共用同一额度被重复累加 |
| 2.3.5 | 默认关闭内容保护，UU 远程/录屏可见 |
| 2.3.4 | 内容保护默认关闭的修正 |
| 2.3.3 | 托盘常驻，主窗不进任务栏 |
| 2.3.2 | 真玻璃背景（desktopCapturer + CSS 模糊） |
| 2.3.1 | 面板不透明度生效、贴边收起修复、圆角抗锯齿 |
| 2.3.0 | 自动签到（WorkBuddy / 豆包） |
| 2.2.x | 自动列数、边缘吸附、炫彩流光进度条、积分显示、更多供应商 |

---

## 十一、开源参考

- [masoudjaafariwork/Claude-usage](https://github.com/masoudjaafariwork/Claude-usage)：无边框透明窗、贴边、原子写设置、卡片玻璃渐变。
- [PeterVillanueva/Cursor-Widget](https://github.com/PeterVillanueva/Cursor-Widget)：`setOpacity`、`screen-saver` 置顶、preload 订阅函数。
- [Javis603/token-monitor](https://github.com/Javis603/token-monitor)：Windows portable 打包、`asarUnpack`、sidecar 钩子。
- [steipete/CodexBar](https://github.com/steipete/CodexBar)：复用本机登录态、多窗口额度模型。
- [wiscaksono/opencode-usage](https://github.com/wiscaksono/opencode-usage)：OpenCode Zen `/zen/go/v1/usage`。
- [zzh799/dsh-opencode-usage](https://github.com/zzh799/dsh-opencode-usage)：缓存 TTL、失败冷却、凭据掩码。
- [all-api-hub](https://github.com/qixing-jk/all-api-hub)、[new-api](https://github.com/codzen-ai/new-api)、[cc-switch](https://github.com/eduStack/cc-switch)：余额聚合与供应商配置的参考实现。

## 许可

MIT
