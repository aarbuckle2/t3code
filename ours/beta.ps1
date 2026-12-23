<#
.SYNOPSIS
  Run a live-reloading beta of our T3 fork beside the installed app.

.DESCRIPTION
  Starts T3 from source in dev mode. UI edits show up within a second or two,
  so changes can be tried without building and installing.

  The beta keeps its own data in ~/.t3/beta. It never writes to the installed
  app's data (~/.t3/userdata); it only reads a snapshot of it when seeding.

  On first run, or with -Refresh, it copies your recent projects and threads
  (plus settings and keybindings) from the installed app into the beta.

  Runs in the foreground: close this window or press Ctrl+C to stop the beta.

.PARAMETER Refresh
  Replace the beta's data with a fresh copy from the installed app.
.PARAMETER Browser
  Open the beta in a browser tab instead of its own desktop window.
#>
param(
  [switch]$Refresh,
  [switch]$Browser
)

$ErrorActionPreference = 'Stop'
$Repo = Split-Path $PSScriptRoot -Parent
$BetaHome = Join-Path $HOME '.t3\beta'
$BetaState = Join-Path $BetaHome 'userdata'
$LiveState = Join-Path $HOME '.t3\userdata'

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }
function Stop-Beta([string]$Text) { Write-Host "FAILED: $Text" -ForegroundColor Red; exit 1 }

# --- Toolchain -------------------------------------------------------------
$rootPackage = Get-Content (Join-Path $Repo 'package.json') -Raw | ConvertFrom-Json
$nodeVersion = $rootPackage.engines.node
$nodeDir = Join-Path $env:LOCALAPPDATA "nvm\v$nodeVersion"
if (-not (Test-Path (Join-Path $nodeDir 'node.exe'))) {
  Stop-Beta "Node $nodeVersion is not installed. Run: nvm install $nodeVersion"
}
if (-not (Test-Path (Join-Path $nodeDir 'pnpm.cmd'))) {
  Stop-Beta "pnpm is missing for Node $nodeVersion. Run ours\build-and-install.ps1 once to see how to add it."
}
$env:Path = "$nodeDir;$env:Path"

if (-not (Test-Path (Join-Path $Repo 'node_modules'))) {
  Write-Step 'Installing dependencies'
  Push-Location $Repo
  try { & pnpm install --frozen-lockfile; if ($LASTEXITCODE) { Stop-Beta 'pnpm install failed' } }
  finally { Pop-Location }
}

# --- Data ------------------------------------------------------------------
$betaDb = Join-Path $BetaState 'statev2.sqlite'
if ($Refresh -or -not (Test-Path $betaDb)) {
  if (-not (Test-Path (Join-Path $LiveState 'statev2.sqlite'))) {
    Stop-Beta "No installed T3 data at $LiveState to copy from."
  }
  Write-Step 'Copying your projects and threads into the beta (read-only on the installed app)'
  Push-Location (Join-Path $Repo 'apps\server')
  try {
    & node scripts/migrate-dev-db.ts --base-dir $BetaHome --projects 100 --threads-per-project 25
    if ($LASTEXITCODE) { Stop-Beta 'Copying data failed. If the beta is already running, close it first.' }
  }
  finally { Pop-Location }
  foreach ($file in 'settings.json', 'keybindings.json') {
    $source = Join-Path $LiveState $file
    if (Test-Path $source) { Copy-Item $source (Join-Path $BetaState $file) -Force }
  }
}

# --- Run -------------------------------------------------------------------
$mode = if ($Browser) { 'dev' } else { 'dev:desktop' }
$runnerArgs = @('run', $mode, '--home-dir', $BetaHome)
if ($Browser) { $runnerArgs += '--browser' }

Write-Step "Starting the beta ($(if ($Browser) { 'browser' } else { 'desktop window' })). Ctrl+C or close this window to stop."
Push-Location $Repo
try { & pnpm @runnerArgs }
finally { Pop-Location }
