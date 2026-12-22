<#
.SYNOPSIS
  Build our fork's Windows installer, install it, and prove it starts.

.DESCRIPTION
  One command for the whole loop on this machine:
    1. Puts the Node version from package.json "engines" first on PATH (nvm-windows folder).
    2. pnpm install (frozen lockfile), unless -SkipBuild.
    3. pnpm dist:desktop:win with T3CODE_DESKTOP_SKIP_COMPILE_CACHE=true (see
       scripts/prepare-server-compile-cache.cjs for why).
    4. Installs the new installer silently (per-user).
    5. Launches the app and waits for its server to answer HTTP 200.

  Refuses to replace a running T3 unless -CloseRunning is given, because closing
  it stops any agents working inside it.

.PARAMETER SkipBuild
  Reuse the last compiled output and only repackage (much faster).
.PARAMETER BuildOnly
  Build the installer and stop; do not install or launch.
.PARAMETER CloseRunning
  Close a running T3 before installing.
.PARAMETER NoLaunch
  Install but do not launch.
#>
param(
  [switch]$SkipBuild,
  [switch]$BuildOnly,
  [switch]$CloseRunning,
  [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'
$Repo = Split-Path $PSScriptRoot -Parent
$InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\t3code'
$RuntimeFile = Join-Path $HOME '.t3\userdata\server-runtime.json'

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }
function Stop-Build([string]$Text) { Write-Host "FAILED: $Text" -ForegroundColor Red; exit 1 }

function Remove-StageDirs {
  Get-ChildItem $env:TEMP -Directory -Filter 't3code-desktop-win-stage-*' -ErrorAction SilentlyContinue |
    ForEach-Object { Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
}

function Get-T3Processes {
  Get-Process -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and $_.Path.StartsWith($InstallDir, [StringComparison]::OrdinalIgnoreCase) }
}

# --- Toolchain -------------------------------------------------------------
$rootPackage = Get-Content (Join-Path $Repo 'package.json') -Raw | ConvertFrom-Json
$nodeVersion = $rootPackage.engines.node
$nodeDir = Join-Path $env:LOCALAPPDATA "nvm\v$nodeVersion"
if (-not (Test-Path (Join-Path $nodeDir 'node.exe'))) {
  Stop-Build "Node $nodeVersion is not installed. Run: nvm install $nodeVersion"
}
$pnpmVersion = ($rootPackage.packageManager -split '@')[1]
if (-not (Test-Path (Join-Path $nodeDir 'pnpm.cmd'))) {
  Stop-Build "pnpm is missing for Node $nodeVersion. Run: & '$nodeDir\npm.cmd' install -g --prefix '$nodeDir' pnpm@$pnpmVersion"
}
$env:PATH = "$nodeDir;$env:PATH"
$havePnpm = (& pnpm -v).Trim()
if ($havePnpm -ne $pnpmVersion) {
  Stop-Build "pnpm $havePnpm found, repo wants $pnpmVersion. Run: & '$nodeDir\npm.cmd' install -g --prefix '$nodeDir' pnpm@$pnpmVersion"
}
Write-Step "Node $nodeVersion, pnpm $havePnpm"

$appVersion = (Get-Content (Join-Path $Repo 'apps\desktop\package.json') -Raw | ConvertFrom-Json).version
$installer = Join-Path $Repo "release\T3-Code-$appVersion-x64.exe"

# --- Build -----------------------------------------------------------------
Push-Location $Repo
try {
  if (-not $SkipBuild) {
    Write-Step 'pnpm install'
    & cmd /c 'pnpm install --frozen-lockfile 2>&1'
    if ($LASTEXITCODE -ne 0) { Stop-Build 'pnpm install failed' }
  }

  Remove-StageDirs
  $env:T3CODE_DESKTOP_SKIP_COMPILE_CACHE = 'true'
  $env:T3CODE_DESKTOP_SKIP_BUILD = if ($SkipBuild) { 'true' } else { 'false' }
  $log = Join-Path $env:TEMP 't3code-ours-build.log'
  $buildStart = Get-Date
  Write-Step "Building installer $appVersion (log: $log)"
  & cmd /c 'pnpm dist:desktop:win 2>&1' | Tee-Object -FilePath $log
  $buildExit = $LASTEXITCODE
} finally {
  Remove-Item Env:T3CODE_DESKTOP_SKIP_COMPILE_CACHE, Env:T3CODE_DESKTOP_SKIP_BUILD -ErrorAction SilentlyContinue
  Pop-Location
}

$logText = Get-Content $log -Raw
$fresh = (Test-Path $installer) -and ((Get-Item $installer).LastWriteTime -ge $buildStart)
$validated = $logText -match 'Validated Windows payload'
if ($buildExit -ne 0) {
  # Windows can still hold the new exe (antivirus scan) when the build deletes its temp stage.
  $onlyCleanupFailed = $fresh -and $validated -and ($logText -match 'Busy: FileSystem\.makeTempDirectoryScoped')
  if (-not $onlyCleanupFailed) { Stop-Build "build exited $buildExit; see $log" }
  Write-Host 'Build finished; only its temp-folder cleanup hit a file lock. Continuing.' -ForegroundColor Yellow
}
if (-not $fresh) { Stop-Build "no new installer at $installer" }
if (-not $validated) { Stop-Build "payload validation not found in $log" }
Remove-StageDirs
Write-Step "Built $installer"
if ($BuildOnly) { exit 0 }

# --- Install ---------------------------------------------------------------
$running = @(Get-T3Processes)
if ($running.Count -gt 0) {
  if (-not $CloseRunning) {
    Stop-Build 'T3 is running. Close it (this stops agents working in it), or rerun with -CloseRunning.'
  }
  Write-Step 'Closing running T3'
  $running | ForEach-Object { [void]$_.CloseMainWindow() }
  for ($i = 0; $i -lt 20 -and @(Get-T3Processes).Count -gt 0; $i++) { Start-Sleep -Milliseconds 500 }
  Get-T3Processes | Stop-Process -Force -ErrorAction SilentlyContinue
}

Write-Step 'Installing'
$setup = Start-Process -FilePath $installer -ArgumentList '/S' -PassThru -Wait
if ($setup.ExitCode -ne 0) { Stop-Build "installer exited $($setup.ExitCode)" }
if ($NoLaunch) { Write-Step "Installed $appVersion"; exit 0 }

# --- Launch and prove it starts -------------------------------------------
$exe = Get-ChildItem $InstallDir -Filter '*.exe' | Where-Object Name -notmatch '^Uninstall' | Select-Object -First 1
if (-not $exe) { Stop-Build "no app exe in $InstallDir" }
$launchedAt = (Get-Date).ToUniversalTime()
Write-Step "Launching $($exe.Name)"
Start-Process -FilePath $exe.FullName | Out-Null

$runtime = $null
for ($i = 0; $i -lt 90; $i++) {
  if (Test-Path $RuntimeFile) {
    try {
      $candidate = Get-Content $RuntimeFile -Raw | ConvertFrom-Json
      $startedAt = [DateTime]::Parse($candidate.startedAt).ToUniversalTime()
      if ($startedAt -ge $launchedAt.AddSeconds(-2)) { $runtime = $candidate; break }
    } catch { }
  }
  Start-Sleep -Seconds 1
}
if (-not $runtime) { Stop-Build "server did not report start within 90s ($RuntimeFile)" }

try {
  $status = (Invoke-WebRequest -Uri $runtime.origin -UseBasicParsing -TimeoutSec 15).StatusCode
} catch {
  Stop-Build "server at $($runtime.origin) did not answer: $($_.Exception.Message)"
}
if ($status -ne 200) { Stop-Build "server at $($runtime.origin) answered HTTP $status" }
if ($runtime.serverVersion -ne $appVersion) {
  Stop-Build "server reports $($runtime.serverVersion), expected $appVersion"
}
Write-Host "OK: T3 $appVersion installed and running; server $($runtime.origin) answers 200." -ForegroundColor Green
