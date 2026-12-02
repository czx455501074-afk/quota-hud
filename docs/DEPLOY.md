# 部署与开机自启

本文覆盖 Windows 10/11 x64 的构建、安装、开机自启、旧版替换与卸载。

## 1. 构建

要求 Node.js 22+。

```powershell
git clone https://github.com/your-account/quota-hud.git
cd quota-hud
npm ci
npm run dist
```

产物：`dist\QuotaHUD-2.3.8.exe`（portable，约 110 MB）。

## 2. 安装到固定目录

portable exe 运行时解压到 `%TEMP%\QuotaHUD`，直接把它放进启动文件夹会导致升级后路径不一致。推荐复制到用户程序目录：

```powershell
$src = ".\dist\QuotaHUD-2.3.8.exe"
$dir = "$env:LOCALAPPDATA\Programs\QuotaHUD"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Copy-Item $src "$dir\QuotaHUD.exe" -Force
```

配置与签到状态会写入 `$dir\data\`。

## 3. 开机自启（启动文件夹）

```powershell
$exe = "$env:LOCALAPPDATA\Programs\QuotaHUD\QuotaHUD.exe"
$startup = [Environment]::GetFolderPath('Startup')
$lnk = Join-Path $startup 'QuotaHUD.lnk'
$wsh = New-Object -ComObject WScript.Shell
$s = $wsh.CreateShortcut($lnk)
$s.TargetPath = $exe
$s.WorkingDirectory = Split-Path $exe
$s.IconLocation = "$exe,0"
$s.Description = 'Quota HUD'
$s.Save()
```

验证：

```powershell
(New-Object -ComObject WScript.Shell).CreateShortcut(
  (Join-Path ([Environment]::GetFolderPath('Startup')) 'QuotaHUD.lnk')
).TargetPath
```

应输出 `C:\Users\<你>\AppData\Local\Programs\QuotaHUD\QuotaHUD.exe`。

> 不要同时使用应用内“开机自启”和启动文件夹快捷方式，否则会启动两份。portable 模式下应用内自启可能指向临时解压路径，建议只保留启动文件夹快捷方式。

## 4. 替换旧版

1. 退出旧版：托盘 → 退出；或在任务管理器结束旧的 `powershell.exe` / `wscript.exe` / `Quota HUD.exe`。
2. 删除启动文件夹里的旧 `QuotaHUD.lnk`（如果它指向旧的 `.vbs` / `.ps1`）。
3. 按第 2、3 节安装新版并创建快捷方式。
4. 启动一次，确认托盘出现图标、页脚版本为 `v2.3.8`。
5. 注销并重新登录，确认只启动一份。

旧版 WPF 文件（`QuotaHud.ps1`、`Launch-QuotaHUD.vbs`、`HANDOFF.md`）不需要删除，但不要再被启动文件夹引用。

## 5. 升级

```powershell
# 退出正在运行的 Quota HUD
Get-Process QuotaHUD -ErrorAction SilentlyContinue | Stop-Process -Force
Copy-Item .\dist\QuotaHUD-2.3.8.exe "$env:LOCALAPPDATA\Programs\QuotaHUD\QuotaHUD.exe" -Force
Start-Process "$env:LOCALAPPDATA\Programs\QuotaHUD\QuotaHUD.exe"
```

`data\config.json` 会保留；schema 版本变化时应用会自动迁移。

## 6. 卸载

```powershell
Remove-Item (Join-Path ([Environment]::GetFolderPath('Startup')) 'QuotaHUD.lnk') -ErrorAction SilentlyContinue
Get-Process QuotaHUD -ErrorAction SilentlyContinue | Stop-Process -Force
Remove-Item "$env:LOCALAPPDATA\Programs\QuotaHUD" -Recurse -Force
```

## 7. 企业/受控环境

- 应用不写系统目录、不注册服务、不改注册表启动项（使用启动文件夹快捷方式）。
- 背景截屏仅本机合成；如受控环境禁止屏幕捕获，关闭“背景模糊”即可。
- UU 远程/录屏需要看到 HUD 时，保持“外观 → 防止被截屏/录屏”关闭（默认）。
- 代理：Magpie / 各渠道请求走系统代理；HUD 本身不提供代理配置。
- 日志：发布版写入 `程序目录\data\logs\main.log`（portable）或 `%APPDATA%\quota-hud\logs\main.log`（开发模式），2 MB 轮转、保留 3 份；原生崩溃 dump 在 `logs\crashes\`。设置 → 关于 或托盘菜单可直接打开日志目录。

## 8. 故障排查

| 现象 | 处理 |
| --- | --- |
| 启动后无窗口 | 检查托盘图标；右键 → 显示主窗口。单实例锁会阻止第二个进程。 |
| 托盘图标空白 | 确认 `build/tray.png` 被打包；重新 `npm run dist`。 |
| 任务栏出现图标 | 2.3.5 起主窗 `skipTaskbar: true`；若仍出现，确认运行的是新 exe。 |
| 窗口灰白 | 关闭“系统亚克力”，打开“背景模糊”，玻璃浓度调到 0.3–0.5。 |
| UU 远程看不到窗口 | 设置 → 外观 → 关闭“防止被截屏/录屏”；默认已关闭。 |
| 贴边不收起 | 打开“行为 → 贴边自动收起”；确认没有被其他置顶窗口遮挡。 |
| 签到失败 | 看设置 → 签到 → 最近结果；活动未开放会显示“不可用”，30 分钟后重试。 |
| 换色/调设置后窗口消失 | 打开设置 → 关于 → 运行日志，或托盘 → 打开日志文件夹；先看 `main.log` 末尾的 `[error]`，再看 `crashes\` 是否有 dump。 |
| 日志目录在哪 | portable 在 exe 同级的 `data\logs\`；开发模式在 `%APPDATA%\quota-hud\logs\`。 |
