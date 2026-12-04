# Build one Hermes desktop release for the AI4tools channel and emit latest.json.
#
# Same steps GitHub Actions will run (scripts/build.mjs -> electron-builder --dir),
# plus the release manifest the in-app "更新" button reads:
#
#   latest.json  { version, channel, builtAt, commit, asar:{url,sha256,size},
#                  full:{url,sha256,size} (optional), notes }
#
# Usage:
#   powershell -File scripts/ai4tools/build-release.ps1 -Version 0.1.3
#   ... -NoPackage      # renderer only (fast, no electron-builder)
#   ... -Out release-ai4tools

param(
  [string]$Version = '0.1.3',
  [string]$Out = 'release-ai4tools',
  [string]$Channel = 'stable',
  [switch]$NoPackage,
  [string]$BaseUrl = 'https://github.com/AI4tools/hermes-project/releases/download'
)

$ErrorActionPreference = 'Stop'
$App = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)   # apps/desktop
if (-not (Test-Path (Join-Path $App 'package.json'))) { throw "not run from apps/desktop/scripts/ai4tools" }

$env:HERMES_PAYLOAD_VERSION = $Version
$stamp = Join-Path $App 'build\install-stamp.json'
Write-Host "[ai4tools] version=$Version out=$Out package=$(-not $NoPackage)"

# 1. renderer + main bundle (bakes the stamp, so run with the version env set)
Push-Location $App
& node scripts/build.mjs
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "renderer build failed ($LASTEXITCODE)" }
Write-Host '[ai4tools] renderer build ok'

if ($NoPackage) { Pop-Location; exit 0 }

# 2. unpacked Windows package into a side directory (never touches release/)
& node scripts/run-electron-builder.mjs --dir --publish never "-c.directories.output=$Out"
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "electron-builder failed ($LASTEXITCODE)" }
Pop-Location

$unpacked = Join-Path $App "$Out\win-unpacked"
$asar     = Join-Path $unpacked 'resources\app.asar'
$stampOut = Join-Path $unpacked 'resources\install-stamp.json'
if (-not (Test-Path $asar)) { throw "no asar at $asar" }

# 3. zip the whole package (fallback for full updates) + hash the asar (delta updates)
$zip = Join-Path $App "$Out\hermes-desktop-$Version-win-x64.zip"
if (Test-Path $zip) { Remove-Item -LiteralPath $zip -Force }
Compress-Archive -Path $unpacked -DestinationPath $zip -CompressionLevel Optimal
Write-Host "[ai4tools] zip: $([math]::Round((Get-Item $zip).Length/1MB,1)) MB"

function Sha256([string]$p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() }

# 整包：resources/（asar + app.asar.unpacked + stamp）打成 zip。
# 主进程 bundle 在 unpacked 里，只换 asar 更新不到它，所以应用内更新走这个包。
$resZip = Join-Path (Join-Path $App $Out) "resources-$Version.zip"
if (Test-Path $resZip) { Remove-Item -LiteralPath $resZip -Force }
$tarExe = Join-Path (Join-Path $env:SystemRoot 'System32') 'tar.exe'
& $tarExe -a -c -f $resZip -C (Join-Path $unpacked 'resources') .
Write-Host "[ai4tools] resources.zip: $([math]::Round((Get-Item $resZip).Length/1MB,1)) MB"

$tag = "v$Version"
$manifest = [ordered]@{
  schema     = 1
  product    = 'hermes-desktop'
  channel    = $Channel
  version    = $Version
  tag        = $tag
  builtAt    = (Get-Date).ToUniversalTime().ToString('o')
  commit     = (& git -C $App rev-parse HEAD 2>$null) -join ''
  asar       = [ordered]@{
    url    = "$BaseUrl/$tag/app.asar"
    sha256 = (Sha256 $asar)
    size   = (Get-Item $asar).Length
  }
  resources  = [ordered]@{
    url    = "$BaseUrl/$tag/$(Split-Path $resZip -Leaf)"
    sha256 = (Sha256 $resZip)
    size   = (Get-Item $resZip).Length
  }
  full       = [ordered]@{
    url    = "$BaseUrl/$tag/$(Split-Path $zip -Leaf)"
    sha256 = (Sha256 $zip)
    size   = (Get-Item $zip).Length
  }
  needsFull  = $false
  notes      = "Hermes desktop $Version (AI4tools fork of NousResearch/hermes-agent)"
  stamp      = if (Test-Path $stampOut) { Get-Content -LiteralPath $stampOut -Raw | ConvertFrom-Json } else { $null }
}

$outFile = Join-Path $App "$Out\latest.json"
$json = $manifest | ConvertTo-Json -Depth 8
[IO.File]::WriteAllText($outFile, $json, (New-Object Text.UTF8Encoding $false))

Write-Host '[ai4tools] latest.json:'
Get-Content -LiteralPath $outFile | Select-Object -First 40
Write-Host "[ai4tools] asar sha256=$($manifest.asar.sha256) size=$($manifest.asar.size)"
Write-Host "[ai4tools] zip  sha256=$($manifest.full.sha256) size=$($manifest.full.size)"
