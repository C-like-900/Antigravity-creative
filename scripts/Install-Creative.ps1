<#
.SYNOPSIS
  Install or uninstall Antigravity Creative (0-token UI/UX modding platform for Google Antigravity).
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\Install-Creative.ps1
  powershell -ExecutionPolicy Bypass -File .\scripts\Install-Creative.ps1 -Uninstall
#>
[CmdletBinding()]
param(
  [switch]$Uninstall,
  [switch]$PurgeData,
  [switch]$NoInject
)

$ErrorActionPreference = 'Stop'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$InstallScript = Join-Path $ScriptDir 'install.mjs'

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Error "Node.js 20+ is required in PATH to install and run Antigravity Creative."
  exit 1
}

$nodeVer = (& node -v).Trim()
Write-Host "[antigravity-creative] Using Node.js $nodeVer"

$nodeArgs = @($InstallScript)
if ($Uninstall) { $nodeArgs += '--uninstall' }
if ($PurgeData) { $nodeArgs += '--purge-data' }
if ($NoInject) { $nodeArgs += '--no-inject' }

& node @nodeArgs
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}
