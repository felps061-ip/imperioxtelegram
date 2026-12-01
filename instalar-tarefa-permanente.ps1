param(
  [string]$TaskName = "MufasAI Bot Permanente"
)

$ErrorActionPreference = "Stop"

$projectDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
$nodeExecutable = (Get-Command node.exe -ErrorAction Stop).Source
$userId = "$env:USERDOMAIN\$env:USERNAME"
$desktopDirectory = [Environment]::GetFolderPath("Desktop")
$runner = Join-Path $projectDirectory "executar-bot-permanente.ps1"
$controller = Join-Path $projectDirectory "controlar-tarefa-mufasai.ps1"

$existingTask = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existingTask) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
    Where-Object { $_.CommandLine -match "src[\\/]permanent-entry[.]js" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  for ($attempt = 0; $attempt -lt 20; $attempt += 1) {
    if ((Get-ScheduledTask -TaskName $TaskName).State -ne "Running") { break }
    Start-Sleep -Milliseconds 250
  }
}

$action = New-ScheduledTaskAction `
  -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
  -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$runner`"" `
  -WorkingDirectory $projectDirectory

$trigger = New-ScheduledTaskTrigger -AtLogOn -User $userId

$principal = New-ScheduledTaskPrincipal `
  -UserId $userId `
  -LogonType Interactive `
  -RunLevel Limited

$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero)

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $action `
  -Trigger $trigger `
  -Principal $principal `
  -Settings $settings `
  -Description "Mantem o MufasAI conectado ao WhatsApp e ao Promobank durante a sessao do Windows." `
  -Force | Out-Null

$shell = New-Object -ComObject WScript.Shell
$powershellExecutable = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"

$restartShortcut = $shell.CreateShortcut((Join-Path $desktopDirectory "Iniciar-Reiniciar MufasAI.lnk"))
$restartShortcut.TargetPath = $powershellExecutable
$restartShortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$controller`" -Action Restart"
$restartShortcut.WorkingDirectory = $projectDirectory
$restartShortcut.Description = "Inicia ou reinicia o robo MufasAI"
$restartShortcut.WindowStyle = 7
$restartShortcut.Save()

$stopShortcut = $shell.CreateShortcut((Join-Path $desktopDirectory "Parar MufasAI.lnk"))
$stopShortcut.TargetPath = $powershellExecutable
$stopShortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$controller`" -Action Stop"
$stopShortcut.WorkingDirectory = $projectDirectory
$stopShortcut.Description = "Para o robo MufasAI"
$stopShortcut.WindowStyle = 7
$stopShortcut.Save()

Start-ScheduledTask -TaskName $TaskName

Write-Host "Tarefa instalada e iniciada: $TaskName"
Write-Host "Atalhos criados em: $desktopDirectory"
