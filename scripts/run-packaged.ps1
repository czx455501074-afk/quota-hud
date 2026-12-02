param([int]$port = 9335)
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$p = Start-Process -FilePath "dist\QuotaHUD-2.3.11.exe" -ArgumentList ("--remote-debugging-port=" + $port) -PassThru
"pid:" + $p.Id
