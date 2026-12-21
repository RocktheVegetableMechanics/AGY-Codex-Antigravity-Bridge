#requires -Version 7.0
[CmdletBinding()]
param(
 [Parameter(Mandatory)][ValidateSet('Install','Remove','Inspect','EnableDevelopment','DisableDevelopment')][string]$Action,
 [switch]$PersonalPlan,
 [switch]$ApproveBridgeTools,
 [switch]$EnableDevelopment,
 [switch]$DisableDevelopment
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$profilePath = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
$state = Join-Path $profilePath 'AppData/Local/AgySubagentBridge'
$marker = Join-Path $state 'personal-plan.confirmed'
$developerMarker = Join-Path $state 'development.enabled'
$plugin = 'agy-subagent-bridge@agy-local'

function Set-BridgeDevelopment([bool]$Enabled) {
 if ($Enabled) {
  if (!(Test-Path -LiteralPath $marker -PathType Leaf)) {
   throw 'Install the bridge with -PersonalPlan before enabling development.'
  }
  Set-Content -LiteralPath $developerMarker -Value 'Development tasks may run local commands with current user privileges.'
 } elseif (Test-Path -LiteralPath $developerMarker) {
  Remove-Item -LiteralPath $developerMarker
 }
}

if (($EnableDevelopment -or $DisableDevelopment) -and $Action -ne 'Install') {
 throw 'Development switches apply to Install.'
}
if ($EnableDevelopment -and $DisableDevelopment) {
 throw 'Choose either -EnableDevelopment or -DisableDevelopment.'
}
if ($Action -in 'EnableDevelopment', 'DisableDevelopment') {
 $enabled = $Action -eq 'EnableDevelopment'
 Set-BridgeDevelopment $enabled
 $development = if ($enabled) { 'enabled' } else { 'disabled' }
 Write-Output "Development is $development."
 exit 0
}
if ($Action -eq 'Inspect') {
 node (Join-Path $PSScriptRoot 'inspect.js')
 exit $LASTEXITCODE
}

$codex = (Get-Command codex.exe).Source
$marketplaces = & $codex plugin marketplace list --json
if ($LASTEXITCODE) { throw 'Could not inspect marketplaces' }
$market = ($marketplaces | ConvertFrom-Json).marketplaces |
 Where-Object name -EQ 'agy-local'
if ($market -and $market.root.Replace('\\?\','').TrimEnd('\') -ne $root.TrimEnd('\')) {
 throw "agy-local is registered to $($market.root). Run the installer from that checkout."
}
function Invoke-LocalCodex {
 & $codex @args
 if ($LASTEXITCODE) { throw 'Codex plugin command failed' }
}
if ($Action -eq 'Install') {
 if (-not $PersonalPlan) { throw 'Confirm a personal plan without additional billing using -PersonalPlan.' }
 $nodeMajor = node -p 'process.versions.node.split(".")[0]'
 if ($LASTEXITCODE -or [int]$nodeMajor -lt 24) { throw 'Node.js 24+ required' }
 if ($DisableDevelopment) { Set-BridgeDevelopment $false }
 if (!$market) { Invoke-LocalCodex plugin marketplace add $root }
 $installResult = Invoke-LocalCodex plugin add $plugin --json | ConvertFrom-Json
 Write-Output "Installed $($installResult.pluginId) $($installResult.version) in $($installResult.installedPath)."
 if ($ApproveBridgeTools) {
  node (Join-Path $PSScriptRoot 'inspect.js') --approve-bridge-tools
  if ($LASTEXITCODE) { throw 'Could not apply tool approvals' }
 }
 New-Item -ItemType Directory -Path $state -Force | Out-Null
 Set-Content -LiteralPath $marker -Value 'Personal account confirmed. No credit overages.'
 if ($EnableDevelopment) { Set-BridgeDevelopment $true }
 $development = if (Test-Path -LiteralPath $developerMarker) { 'enabled' } else { 'disabled' }
 Write-Output "Development is $development. Review the four AGY hooks in Codex before starting a fresh session."
} else {
 if (!$market) { throw 'No matching local marketplace' }
 Set-BridgeDevelopment $false
 if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker }
 Invoke-LocalCodex plugin remove $plugin
 Invoke-LocalCodex plugin marketplace remove agy-local
 Write-Output 'Review any remaining per-tool approvals in config.toml. Local task history has been retained.'
}
