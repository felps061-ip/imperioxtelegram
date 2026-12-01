$ErrorActionPreference = "Stop"

$projectDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
$nodeExecutable = (Get-Command node.exe -ErrorAction Stop).Source
$runtimeDirectory = Join-Path $projectDirectory "runtime"
$standardOutput = Join-Path $runtimeDirectory "tarefa-permanente-output.log"
$standardError = Join-Path $runtimeDirectory "tarefa-permanente-error.log"

New-Item -ItemType Directory -Path $runtimeDirectory -Force | Out-Null

$bot = Start-Process `
  -FilePath $nodeExecutable `
  -ArgumentList "src\permanent-entry.js" `
  -WorkingDirectory $projectDirectory `
  -WindowStyle Hidden `
  -RedirectStandardOutput $standardOutput `
  -RedirectStandardError $standardError `
  -PassThru `
  -Wait

exit $bot.ExitCode
