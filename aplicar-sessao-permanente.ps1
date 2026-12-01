param(
  [Parameter(Mandatory = $true)]
  [string]$SeedDirectory
)

$ErrorActionPreference = "Stop"

$projectDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
$seedRoot = [IO.Path]::GetFullPath($SeedDirectory)
$runtimeRoot = [IO.Path]::GetFullPath((Join-Path $projectDirectory "runtime"))
if (-not $seedRoot.StartsWith($runtimeRoot + [IO.Path]::DirectorySeparatorChar)) {
  throw "A copia temporaria deve permanecer dentro da pasta runtime do projeto."
}

$sourceEnvironment = Join-Path $seedRoot ".env"
$sourceSession = Join-Path $seedRoot "baileys-session"
if (-not (Test-Path -LiteralPath $sourceEnvironment) -or -not (Test-Path -LiteralPath $sourceSession)) {
  throw "A copia temporaria da configuracao ou da sessao nao foi encontrada."
}

$applicationRoot = Join-Path $env:USERPROFILE "AppData\Local\PromobankWhatsAppBot"
$destinationSession = Join-Path $applicationRoot "baileys-session"
$destinationEnvironment = Join-Path $applicationRoot ".env"
New-Item -ItemType Directory -Path $applicationRoot -Force | Out-Null

if (Test-Path -LiteralPath $destinationSession) {
  $backup = Join-Path $applicationRoot ("baileys-session-before-permanent-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
  Move-Item -LiteralPath $destinationSession -Destination $backup
}

Copy-Item -LiteralPath $sourceSession -Destination $destinationSession -Recurse -Force
Copy-Item -LiteralPath $sourceEnvironment -Destination $destinationEnvironment -Force

$marker = Join-Path $runtimeRoot "sessao-permanente-aplicada.json"
@{
  status = "applied"
  timestamp = (Get-Date).ToUniversalTime().ToString("o")
  sessionFiles = @(Get-ChildItem -LiteralPath $destinationSession -File).Count
} | ConvertTo-Json | Set-Content -LiteralPath $marker -Encoding UTF8
