#!/usr/bin/env bash
# Publish the current release-ai4tools build to GitHub Releases (update channel).
#
#   ./publish-release.sh 0.1.3            # asar + latest.json + zip
#   ./publish-release.sh 0.1.3 --no-zip   # delta assets only (fast)
#
# Auth: a base64 "user:token" header is produced once by PowerShell (read from
# Windows Credential Manager) into cache/scratch/.gh-basic, then every request
# uses it. The file is overwritten and removed at the end. Nothing is printed.
set -euo pipefail

VER="${1:-0.1.3}"
NO_ZIP="${2:-}"
OWNER=AI4tools
REPO=hermes-project
APP="F:/app/office/hermes/hermes-agent/apps/desktop"
SRC="${SRC_DIR:-$APP/release-ai4tools}"
PROXY="http://127.0.0.1:7897"   # kept for reference; api.github.com answers direct here
AUTH_FILE="F:/app/office/hermes/cache/scratch/.gh-basic"
TAG="v$VER"

API="https://api.github.com/repos/$OWNER/$REPO"
CURL=(curl -s -S --retry 4 --retry-connrefused --retry-delay 2 -H "Accept: application/vnd.github+json")

[ -f "$SRC/win-unpacked/resources/app.asar" ] || { echo "missing asar"; exit 1; }
[ -f "$SRC/latest.json" ] || { echo "missing latest.json"; exit 1; }
[ -f "$AUTH_FILE" ] || { echo "missing auth file $AUTH_FILE"; exit 1; }

AUTH=(-H "Authorization: Basic $(cat "$AUTH_FILE")")

say() { echo "[publish] $*"; }

# --- 1. release (reuse if the tag already has one) --------------------------
REL_JSON=$( "${CURL[@]}" "${AUTH[@]}" -m 60 "$API/releases/tags/$TAG" 2>/dev/null || true )
REL_ID=$(echo "$REL_JSON" | python3 -c "import json,sys;d=json.load(sys.stdin);print(d.get('id') or '')" 2>/dev/null || true)

if [ -n "$REL_ID" ]; then
  say "reusing release $TAG (id=$REL_ID)"
else
  BODY=$(python3 - "$VER" <<'PY'
import json,sys
v=sys.argv[1]
print(json.dumps({
  "tag_name": f"v{v}",
  "name": f"Hermes Desktop {v}",
  "body": f"Hermes desktop {v} — AI4tools fork of NousResearch/hermes-agent.\n\n"
          "Update channel: the in-app update key reads latest.json, then downloads "
          "app.asar (delta, ~8.4 MB) or the full zip when needsFull is true.",
  "draft": False,
  "prerelease": False,
}))
PY
)
  RESP=$( "${CURL[@]}" "${AUTH[@]}" -X POST -H 'Content-Type: application/json' --data-binary "$BODY" -m 120 "$API/releases" )
  REL_ID=$(echo "$RESP" | python3 -c "import json,sys;d=json.load(sys.stdin);print(d.get('id') or '')")
  [ -n "$REL_ID" ] || { echo "[publish] create failed: $RESP"; exit 1; }
  say "created release $TAG (id=$REL_ID)"
fi

# --- 2. assets (replace same-name assets) ----------------------------------
upload() {
  local path="$1" name="$2"
  local existing
  existing=$( "${CURL[@]}" "${AUTH[@]}" -m 60 "$API/releases/$REL_ID/assets" \
    | python3 -c "
import json,sys
d=json.load(sys.stdin)
for a in d:
    if a['name']=='$name': print(a['id'])
" 2>/dev/null || true )
  for id in $existing; do
    "${CURL[@]}" "${AUTH[@]}" -X DELETE -m 60 "$API/releases/assets/$id" >/dev/null
    say "removed stale asset $name ($id)"
  done

  local size
  size=$(stat -c %s "$path")
  say "uploading $name ($(python3 -c "print(round($size/1048576,1))") MB)"
  # Windows-style path: curl.exe is native and cannot write MSYS /tmp paths.
  local out="F:/app/office/hermes/cache/scratch/upload-resp.json"
  "${CURL[@]}" "${AUTH[@]}" -X POST \
    -H 'Content-Type: application/octet-stream' \
    --data-binary "@$path" -m 1800 \
    "https://uploads.github.com/repos/$OWNER/$REPO/releases/$REL_ID/assets?name=$name" -o "$out"
  local res
  res=$(python3 -c "
import json
d=json.load(open(r'$out'))
print(d.get('size',''), d.get('browser_download_url',''))
")
  rm -f "$out"
  say "  -> $res"
  case "$res" in
    "") echo "[publish] upload failed for $name"; exit 1 ;;
  esac
}

upload "$SRC/win-unpacked/resources/app.asar" app.asar
upload "$SRC/latest.json" latest.json
RES=$(ls "$SRC"/resources-*.zip 2>/dev/null | head -1)
[ -n "$RES" ] && upload "$RES" "$(basename "$RES")"
if [ -z "$NO_ZIP" ]; then
  upload "$SRC/hermes-desktop-$VER-win-x64.zip" "hermes-desktop-$VER-win-x64.zip"
else
  say "zip skipped (--no-zip)"
fi

say "done: https://github.com/$OWNER/$REPO/releases/tag/$TAG"
