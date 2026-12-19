#requires -Version 7.0
[CmdletBinding()]
param(
 [Parameter(Mandatory)][ValidateSet('Install','Remove','Inspect')][string]$Action,
 [switch]$PersonalPlan,
 [switch]$ApproveBridgeTools
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$codex = (Get-Command codex.exe).Source
$codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$state = Join-Path $env:LOCALAPPDATA 'AgySubagentBridge'
$config = Join-Path $codexHome 'config.toml'
$marker = Join-Path $state 'personal-plan.confirmed'
$plugin = 'agy-subagent-bridge@agy-local'
$market = (& $codex plugin marketplace list --json | ConvertFrom-Json).marketplaces |
 Where-Object name -EQ 'agy-local'
if ($LASTEXITCODE) { throw 'Could not inspect marketplaces' }
if ($market -and $market.root.Replace('\\?\','').TrimEnd('\') -ne $root.TrimEnd('\')) {
 throw 'agy-local belongs to another folder'
}
function Invoke-LocalCodex {
 & $codex @args
 if ($LASTEXITCODE) { throw 'Codex plugin command failed' }
}
$tools='spawn','resume','cancel','check','list_models','list','wait','result','status'
$prefix='plugins."agy-subagent-bridge@agy-local".mcp_servers.agy.tools.'
if ($Action -eq 'Inspect') {
 node (Join-Path $PSScriptRoot 'inspect.js')
 exit $LASTEXITCODE
}
if ($Action -eq 'Install') {
 if (-not $PersonalPlan) { throw 'Confirm a personal plan without additional billing using -PersonalPlan.' }
 if ([int](node -p 'process.versions.node.split(".")[0]') -lt 24) { throw 'Node.js 24+ required' }
 if (!$market) { Invoke-LocalCodex plugin marketplace add $root }
 Invoke-LocalCodex plugin add $plugin
 New-Item -ItemType Directory -Path $state -Force | Out-Null
 Set-Content -LiteralPath $marker -Value 'Personal account confirmed. No credit overages.'
 if ($ApproveBridgeTools) {
  $text = [IO.File]::ReadAllText($config)
  foreach($tool in $tools) {
   $header = "[$($prefix)agy_$tool]"
   if (!$text.Contains($header)) {
    [IO.File]::AppendAllText($config,[Environment]::NewLine+$header+[Environment]::NewLine+'approval_mode = "approve"'+[Environment]::NewLine)
   }
  }
 }
 Write-Output 'Review the five AGY hooks in Codex before starting a fresh session.'
} else {
 if (!$market) { throw 'No matching local marketplace' }
 if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker }
 Invoke-LocalCodex plugin remove $plugin
 Invoke-LocalCodex plugin marketplace remove agy-local
 Write-Output 'Review any remaining per-tool approvals in config.toml. Local task history has been retained.'
}
