<#
.SYNOPSIS
  Launch the billing app's local development server and wait until it is really
  serving before handing control back.

.DESCRIPTION
  One command to get a working local instance:
    1. installs dependencies (root and web/) when they are missing
    2. makes sure .dev.vars exists - JWT_SECRET is required by the Worker, so a
       dev secret is generated from .dev.vars.example when the file is absent
    3. applies any pending local D1 migrations
    4. builds the SPA into web/build when it is missing (the Worker serves it)
    5. starts `wrangler dev` on the given port
    6. polls the URL until it answers 200, then prints where to go

  `wrangler dev` never exits on its own, so the server runs in its own window
  (or detached with -Background) and this script returns once it is ready.

.PARAMETER Port
  Port for the local server. Default 8787 (the documented dev URL).

.PARAMETER Background
  Start the server hidden/detached instead of in its own visible window.

.PARAMETER SkipMigrate
  Do not touch the local D1 database (faster restarts).

.PARAMETER TimeoutSeconds
  How long to wait for the server to answer. Default 90.

.EXAMPLE
  .\scripts\dev.ps1
.EXAMPLE
  .\scripts\dev.ps1 -Background
.EXAMPLE
  .\scripts\dev.ps1 -Port 8788 -SkipMigrate
#>
[CmdletBinding()]
param(
  [int]$Port = 8787,
  [switch]$Background,
  [switch]$SkipMigrate,
  [int]$TimeoutSeconds = 90
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Step($m) { Write-Host "==> $m" -ForegroundColor Green }
function Note($m) { Write-Host "    $m" -ForegroundColor Gray }
function Warn($m) { Write-Host "!!  $m" -ForegroundColor Yellow }

# --- 1. dependencies -------------------------------------------------------
if (-not (Test-Path 'node_modules')) {
  Step 'Installing root dependencies...'
  npm install --no-audit --no-fund
}
if (-not (Test-Path 'web/node_modules')) {
  Step 'Installing web dependencies...'
  npm install --prefix web --no-audit --no-fund
}

# --- 2. dev secret ---------------------------------------------------------
if (-not (Test-Path '.dev.vars')) {
  Warn '.dev.vars not found - generating a local one from .dev.vars.example'
  $secret = -join ((1..64) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) })
  "JWT_SECRET=$secret" | Set-Content -Path '.dev.vars' -Encoding ASCII
  Note '.dev.vars is gitignored - never commit it.'
}

# --- 3. local database -----------------------------------------------------
if (-not $SkipMigrate) {
  Step 'Applying local D1 migrations...'
  npm run db:migrate:local
}

# --- 4. SPA bundle (the Worker serves ./web/build) -------------------------
if (-not (Test-Path 'web/build/index.html')) {
  Warn 'web/build is missing - building the SPA (source changes need a rebuild)'
  npm run build:all
}

# --- 5. the server ---------------------------------------------------------
$url = "http://127.0.0.1:$Port/"
Step "Starting wrangler dev on port $Port ..."
if ($Background) {
  $proc = Start-Process -FilePath 'npm.cmd' -ArgumentList 'run', 'dev', '--', '--port', "$Port" `
    -WorkingDirectory $root -WindowStyle Hidden -PassThru
} else {
  $proc = Start-Process -FilePath 'npm.cmd' -ArgumentList 'run', 'dev', '--', '--port', "$Port" `
    -WorkingDirectory $root -PassThru
}

# --- 6. readiness ----------------------------------------------------------
$ready = $false
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
while ((Get-Date) -lt $deadline) {
  if ($proc -and $proc.HasExited) { break }
  try {
    $res = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
    if ($res.StatusCode -eq 200) { $ready = $true; break }
  } catch {
    Start-Sleep -Milliseconds 500
  }
}

if ($ready) {
  Step "Local server ready - $url"
  Note "App       : $url"
  Note "First run : the app asks you to create the owner account"
  Note "Dev DB    : .wrangler/state (local D1), migrations applied"
  if ($proc) { Note "Stop it   : Stop-Process -Id $($proc.Id) -Force" }
} else {
  Warn "No answer on $url within $TimeoutSeconds s - check the wrangler window for the real error."
  exit 1
}
