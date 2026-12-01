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

.PARAMETER Ip
  Address to bind. Default 0.0.0.0 - all interfaces - so other PCs on the same
  network can open http://<this-pc-ip>:<Port>/. Use 127.0.0.1 to keep it
  loopback-only.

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
.EXAMPLE
  .\scripts\dev.ps1 -Ip 127.0.0.1
#>
[CmdletBinding()]
param(
  [int]$Port = 8787,
  [string]$Ip = '0.0.0.0',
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

# LAN address other PCs should use (only meaningful when bound to 0.0.0.0).
$lanIp = $null
if ($Ip -eq '0.0.0.0') {
  try {
    $lanIp = (Get-NetIPConfiguration |
      Where-Object { $_.NetAdapter.Status -eq 'Up' -and $_.IPv4Address } |
      Select-Object -First 1).IPv4Address.IPAddress
  } catch {
    $lanIp = $null
  }
}
# `npm run dev` already carries `--ip 0.0.0.0`; appending another --ip makes
# wrangler refuse ("expects a single value"), so call wrangler directly here.
Step "Starting wrangler dev on port $Port ..."
if ($Background) {
  $proc = Start-Process -FilePath 'npx.cmd' -ArgumentList 'wrangler', 'dev', '--ip', $Ip, '--port', "$Port" `
    -WorkingDirectory $root -WindowStyle Hidden -PassThru
} else {
  $proc = Start-Process -FilePath 'npx.cmd' -ArgumentList 'wrangler', 'dev', '--ip', $Ip, '--port', "$Port" `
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
  if ($lanIp) { Note "LAN       : http://${lanIp}:$Port/   (other PCs on the same network)" }
  if ($proc) { Note "Stop it   : Stop-Process -Id $($proc.Id) -Force" }
} else {
  Warn "No answer on $url within $TimeoutSeconds s - check the wrangler window for the real error."
  exit 1
}
