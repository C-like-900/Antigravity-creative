<#
.SYNOPSIS
  Remote one-line installer for Antigravity Creative (Windows PowerShell 5.1+ / 7+).
.EXAMPLE
  irm https://raw.githubusercontent.com/C-like-900/Antigravity-creative/main/scripts/install-remote.ps1 | iex
#>
$ErrorActionPreference = 'Stop'

$ReleaseZipUrl = 'https://github.com/C-like-900/Antigravity-creative/releases/latest/download/antigravity-creative.zip'
$MinNodeMajor = 20

Write-Host '[antigravity-creative] Checking Node.js...'
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) {
  Write-Error 'Node.js 20+ is required. Install Node.js LTS from https://nodejs.org/ and run this command again.'
  exit 1
}

$nodeVersionRaw = (& node -v).Trim()
$nodeMajor = 0
if ($nodeVersionRaw -match '^v(\d+)') {
  $nodeMajor = [int]$Matches[1]
}
if ($nodeMajor -lt $MinNodeMajor) {
  Write-Error "Node.js $MinNodeMajor+ is required, but found $nodeVersionRaw. Please update Node.js from https://nodejs.org/."
  exit 1
}

Write-Host "[antigravity-creative] Using Node.js $nodeVersionRaw"

# Ensure TLS 1.2+ on Windows PowerShell 5.1
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch {
  # Newer .NET / PowerShell 7 manages TLS negotiation automatically.
}

$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("antigravity-creative-" + [System.Guid]::NewGuid().ToString('N'))
$zipPath = Join-Path $tempRoot 'antigravity-creative.zip'
$extractDir = Join-Path $tempRoot 'extracted'

try {
  New-Item -ItemType Directory -Path $extractDir -Force | Out-Null
  Write-Host "[antigravity-creative] Downloading latest release from $ReleaseZipUrl ..."
  Invoke-WebRequest -Uri $ReleaseZipUrl -OutFile $zipPath -UseBasicParsing

  Write-Host '[antigravity-creative] Extracting release archive...'
  Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force

  $installScript = Join-Path $extractDir 'scripts\install.mjs'
  if (-not (Test-Path $installScript)) {
    $nestedMatch = Get-ChildItem -Path $extractDir -Filter 'install.mjs' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($nestedMatch) {
      $installScript = $nestedMatch.FullName
    }
  }

  if (-not (Test-Path $installScript)) {
    throw 'Could not locate scripts/install.mjs inside the downloaded release archive.'
  }

  $nodeArgs = @($installScript)
  if ($env:AG_CREATIVE_UNINSTALL -eq '1') {
    $nodeArgs += '--uninstall'
  }
  if ($env:AG_CREATIVE_PURGE_DATA -eq '1') {
    $nodeArgs += '--purge-data'
  }
  if ($env:AG_CREATIVE_NO_INJECT -eq '1') {
    $nodeArgs += '--no-inject'
  }

  & node @nodeArgs
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }
} finally {
  if (Test-Path $tempRoot) {
    Remove-Item -Path $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
