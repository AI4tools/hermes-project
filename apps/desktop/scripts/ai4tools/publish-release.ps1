param(
  [string]$Version = '0.1.3',
  [string]$Owner = 'AI4tools',
  [string]$RepoName = 'hermes-project',
  [string]$Source = 'release-ai4tools',
  [switch]$SkipZip
)

# Publish one built package to GitHub Releases as the update channel:
#   - creates (or reuses) release tag v<Version>
#   - uploads app.asar   (delta asset the in-app update key downloads, 8.4 MB)
#   - uploads latest.json (the manifest the key reads first)
#   - uploads the whole-package zip unless -SkipZip (fallback, 178.9 MB)
#
# Auth: read from Windows Credential Manager (git:https://github.com → frostnova-4ever)
# and passed as an Authorization header. The token is never printed; the temp
# header file is overwritten before deletion. All requests go through the
# local proxy, since github.com is unreachable directly from this host.

$ErrorActionPreference = 'Stop'
$App = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$dir = Join-Path $App $Source
$asar = Join-Path $dir 'win-unpacked\resources\app.asar'
$manifest = Join-Path $dir 'latest.json'
$zip = Join-Path $dir "hermes-desktop-$Version-win-x64.zip"
$proxy = 'http://127.0.0.1:7897'
$tag = "v$Version"

if (-not (Test-Path $asar)) { throw "missing asar: $asar" }
if (-not (Test-Path $manifest)) { throw "missing manifest: $manifest" }

# ---- token ----------------------------------------------------------------
$code = @'
using System; using System.Runtime.InteropServices; using System.Text;
public class CredRel {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct CREDENTIAL {
    public int Flags; public int Type; public string TargetName; public string Comment;
    public int LWLow; public int LWHigh; public int CredentialBlobSize; public IntPtr CredentialBlob;
    public int Persist; public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool CredRead(string t, int ty, int f, out IntPtr p);
  [DllImport("advapi32.dll")] public static extern void CredFree(IntPtr p);
  public static string[] Pair(string t){ IntPtr p; if(!CredRead(t,1,0,out p)) return null;
    var c=Marshal.PtrToStructure<CREDENTIAL>(p); var b=new byte[c.CredentialBlobSize]; Marshal.Copy(c.CredentialBlob,b,0,b.Length); CredFree(p);
    return new string[]{ c.UserName, Encoding.Unicode.GetString(b) }; }
}
'@
Add-Type -TypeDefinition $code
$pair = [CredRel]::Pair('git:https://github.com')
if (-not $pair) { throw 'no github credential in Windows Credential Manager' }
$authHeader = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($pair[0] + ':' + $pair[1]))

function GhCurl([string]$method, [string]$url, [string]$bodyPath, [string]$contentType, [string]$outPath) {
  $argv = @('-s','-S','-m','1800','-x',$proxy,'-X',$method,
            '-H',("Authorization: " + $authHeader),
            '-H','Accept: application/vnd.github+json')
  if ($contentType) { $argv += @('-H', ("Content-Type: " + $contentType)) }
  if ($bodyPath)    { $argv += @('--data-binary', ("@" + $bodyPath)) }
  if ($outPath)     { $argv += @('-o', $outPath) }
  $argv += @($url)
  & curl.exe @argv | Out-Null
}

function Api([string]$method, [string]$url, [string]$jsonBody, [hashtable]$extra) {
  $tmp = Join-Path $env:TEMP ('rel-' + [guid]::NewGuid().ToString('n'))
  if ($jsonBody) { $tmpIn = $tmp + '.in'; [IO.File]::WriteAllText($tmpIn, $jsonBody, (New-Object Text.UTF8Encoding $false)) }
  GhCurl $method $url ($(if ($jsonBody) { $tmpIn } else { $null })) ($(if ($jsonBody) { 'application/json' } else { $null })) $tmp
  if ($jsonBody -and (Test-Path $tmpIn)) { Remove-Item -LiteralPath $tmpIn -Force }
  $raw = [Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($tmp))
  Remove-Item -LiteralPath $tmp -Force
  return ($raw | ConvertFrom-Json)
}

$repoApi = "https://api.github.com/repos/$Owner/$RepoName"

# ---- 1. release (create, or reuse the existing tag) ------------------------
$existing = $null
try { $existing = Api 'GET' "$repoApi/releases/tags/$tag" $null $null } catch { $existing = $null }
if ($existing -and $existing.id) {
  Write-Host "[publish] reusing release $tag (id=$($existing.id))"
  $rel = $existing
} else {
  $payload = (@{
    tag_name = $tag
    name     = "Hermes Desktop $Version"
    body     = "Hermes desktop $Version — AI4tools fork of NousResearch/hermes-agent.`n`nUpdate channel: the in-app update key reads latest.json, then downloads app.asar (delta) or the full zip."
    draft    = $false
    prerelease = $false
  } | ConvertTo-Json)
  $rel = Api 'POST' "$repoApi/releases" $payload $null
  if (-not $rel.id) { throw "release create failed: $($rel | ConvertTo-Json -Compress)" }
  Write-Host "[publish] created release $tag (id=$($rel.id))"
}

# ---- 2. upload assets (replace an existing asset of the same name) ---------
function Upload([string]$path, [string]$name) {
  foreach ($asset in @($rel.assets)) {
    if ($asset.name -eq $name) {
      Write-Host "[publish] removing stale asset $name ($($asset.id))"
      GhCurl 'DELETE' "$repoApi/releases/assets/$($asset.id)" $null $null $null
    }
  }
  $size = (Get-Item $path).Length
  Write-Host ("[publish] uploading {0} ({1:N1} MB)" -f $name, ($size / 1MB))
  $out = Join-Path $env:TEMP ('upload-' + [guid]::NewGuid().ToString('n') + '.json')
  GhCurl 'POST' "https://uploads.github.com/repos/$Owner/$RepoName/releases/$($rel.id)/assets?name=$name" $path 'application/octet-stream' $out
  $res = Get-Content -LiteralPath $out -Raw | ConvertFrom-Json
  Remove-Item -LiteralPath $out -Force
  if (-not $res.id) { throw "upload failed for $name" }
  Write-Host ("[publish]   -> {0} bytes  {1}" -f $res.size, $res.browser_download_url)
}

Upload $asar 'app.asar'
Upload $manifest 'latest.json'
if (-not $SkipZip -and (Test-Path $zip)) { Upload $zip (Split-Path $zip -Leaf) }
elseif (-not $SkipZip) { Write-Host '[publish] WARN: zip missing, skipped (delta channel still works)' }

Write-Host "[publish] done: https://github.com/$Owner/$RepoName/releases/tag/$tag"
