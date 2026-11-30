param(
  [string]$Version = '0.1.3',
  [string]$Channel = 'stable',
  [string]$Out = 'release-ai4tools',
  [string]$BaseUrl = 'https://github.com/AI4tools/hermes-project/releases/download'
)

# Write latest.json for an already-built package (no rebuild).
# Used locally after build-release.ps1 and by CI after packaging/zipping.
$ErrorActionPreference = 'Stop'
$App = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$outDir = Join-Path $App $Out
$unpacked = Join-Path $outDir 'win-unpacked'
$asar = Join-Path $unpacked 'resources\app.asar'
$zip = Join-Path $outDir "hermes-desktop-$Version-win-x64.zip"

if (-not (Test-Path $asar)) { throw "missing asar: $asar" }
if (-not (Test-Path $zip))  { throw "missing zip: $zip" }

function Sha256([string]$p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() }

$tag = "v$Version"
$stampPath = Join-Path $unpacked 'resources\install-stamp.json'
$manifest = [ordered]@{
  schema   = 1
  product  = 'hermes-desktop'
  channel  = $Channel
  version  = $Version
  tag      = $tag
  builtAt  = (Get-Date).ToUniversalTime().ToString('o')
  commit   = (& git -C $App rev-parse HEAD 2>$null) -join ''
  asar     = [ordered]@{ url = "$BaseUrl/$tag/app.asar"; sha256 = (Sha256 $asar); size = (Get-Item $asar).Length }
  full     = [ordered]@{ url = "$BaseUrl/$tag/hermes-desktop-$Version-win-x64.zip"; sha256 = (Sha256 $zip); size = (Get-Item $zip).Length }
  needsFull = $false
  notes    = "Hermes desktop $Version (AI4tools fork of NousResearch/hermes-agent)"
  stamp    = if (Test-Path $stampPath) { Get-Content -LiteralPath $stampPath -Raw | ConvertFrom-Json } else { $null }
}

$outFile = Join-Path $outDir 'latest.json'
$json = $manifest | ConvertTo-Json -Depth 8
[IO.File]::WriteAllText($outFile, $json, (New-Object Text.UTF8Encoding $false))

Write-Host "latest.json -> $outFile"
Write-Host ("asar  {0}  sha256={1}  size={2}" -f $manifest.asar.url, $manifest.asar.sha256, $manifest.asar.size)
Write-Host ("full  {0}  sha256={1}  size={2}" -f $manifest.full.url, $manifest.full.sha256, $manifest.full.size)
Write-Host ("stamp baseVersion={0} displayVersion={1}" -f $manifest.stamp.baseVersion, $manifest.stamp.displayVersion)
