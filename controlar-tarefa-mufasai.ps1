param(
  [ValidateSet("Restart", "Stop")]
  [string]$Action = "Restart",
  [string]$TaskName = "MufasAI Bot Permanente"
)

$ErrorActionPreference = "SilentlyContinue"

Stop-ScheduledTask -TaskName $TaskName
Start-Sleep -Milliseconds 500

Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
  Where-Object { $_.CommandLine -match "src[\\/]permanent-entry[.]js" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

if ($Action -eq "Restart") {
  Start-Sleep -Seconds 1
  Start-ScheduledTask -TaskName $TaskName
}
