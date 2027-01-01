#!/usr/bin/env bash
set -euo pipefail

REPO="PavanKumar-HQ/wispr-flow-2-model"
APP_NAME="VoxQuest.app"
DEST_APP="/Applications/$APP_NAME"

select_dmg_pattern() {
  local arch="$1"
  case "$arch" in
    arm64|aarch64)
      echo "aarch64.dmg"
      ;;
    x86_64|amd64)
      echo "x64.dmg"
      ;;
    *)
      echo "Unsupported macOS architecture: $arch" >&2
      return 1
      ;;
  esac
}

extract_dmg_url() {
  local release_json="$1"
  local pattern="$2"
  printf '%s' "$release_json" \
    | grep -Eo 'https://[^"]+'"$pattern" \
    | head -n 1
}

extract_dmg_digest() {
  local release_json="$1"
  local pattern="$2"
  printf '%s' "$release_json" \
    | tr -d '[:space:]' \
    | grep -Eo '"digest":"sha256:[a-f0-9]{64}"[^}]*"browser_download_url":"https://[^"]+'"$pattern"'"' \
    | head -n 1 \
    | sed -E 's/.*"digest":"sha256:([a-f0-9]{64})".*/\1/' || true
}

verify_sha256() {
  local file_path="$1"
  local expected_sha="$2"
  if [ -z "$expected_sha" ]; then
    echo "No published SHA-256 digest available for verification." >&2
    return 1
  fi
  local actual_sha
  actual_sha="$(shasum -a 256 "$file_path" | awk '{print $1}')"
  if [ "$actual_sha" != "$expected_sha" ]; then
    echo "Checksum mismatch! Expected $expected_sha, got $actual_sha" >&2
    return 1
  fi
  return 0
}

main() {
  echo ""
  echo "VoxQuest for macOS — Open-Source Guided Installer"
  echo "Repository: https://github.com/$REPO"
  echo "--------------------------------------------------"

  # [1/4] Checking compatibility
  echo "[1/4] Checking compatibility..."
  if [ "$(uname -s)" != "Darwin" ]; then
    echo "Error: This installer is for macOS only." >&2
    exit 1
  fi

  local os_ver arch pattern
  os_ver="$(sw_vers -productVersion 2>/dev/null || echo "unknown")"
  arch="$(uname -m)"
  pattern="$(select_dmg_pattern "$arch")"
  echo "      macOS $os_ver ($arch) -> selecting $pattern"

  # [2/4] Fetching release metadata & downloading
  echo "[2/4] Fetching latest release metadata..."
  local release_json dmg_url expected_sha tmp_dir dmg_path mount_point
  release_json="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest")"
  dmg_url="$(extract_dmg_url "$release_json" "$pattern")"
  expected_sha="$(extract_dmg_digest "$release_json" "$pattern")"

  if [ -z "$dmg_url" ]; then
    echo "Error: Could not find a matching $pattern asset in the latest release." >&2
    exit 1
  fi

  echo "      Source:      $dmg_url"
  echo "      Destination: $DEST_APP"
  if [ -n "$expected_sha" ]; then
    echo "      SHA-256:     $expected_sha"
  fi
  echo "      Note: VoxQuest is open-source and ad-hoc signed (not Apple-notarized)."

  tmp_dir="$(mktemp -d)"
  mount_point=""
  cleanup() {
    if [ -n "${mount_point:-}" ] && [ -d "${mount_point:-}" ]; then
      hdiutil detach "$mount_point" -quiet 2>/dev/null || true
    fi
    if [ -n "${tmp_dir:-}" ]; then
      rm -rf "$tmp_dir"
    fi
  }
  trap cleanup EXIT

  dmg_path="$tmp_dir/VoxQuest.dmg"
  echo "      Downloading..."
  curl -fL --progress-bar "$dmg_url" -o "$dmg_path"

  # [3/4] Verifying release integrity
  echo "[3/4] Verifying release checksum..."
  if [ -n "$expected_sha" ]; then
    verify_sha256 "$dmg_path" "$expected_sha"
    echo "      Verified: SHA-256 matches GitHub Release digest."
  else
    echo "      Skipped: Release did not include a SHA-256 digest."
  fi

  # [4/4] Installing & launching
  echo "[4/4] Installing to $DEST_APP..."
  # Quit any running VoxQuest instance cleanly before replacing the bundle to prevent duplicate Dock icons
  osascript -e 'tell application "VoxQuest" to quit' 2>/dev/null || true
  sleep 1
  pkill -x voxquest 2>/dev/null || true

  mount_point="$tmp_dir/mnt"
  mkdir -p "$mount_point"
  hdiutil attach "$dmg_path" -mountpoint "$mount_point" -nobrowse -quiet

  if [ ! -d "$mount_point/$APP_NAME" ]; then
    echo "Error: Could not find $APP_NAME inside the downloaded disk image." >&2
    exit 1
  fi

  rm -rf "$DEST_APP"
  ditto "$mount_point/$APP_NAME" "$DEST_APP"

  # Clear any inherited quarantine flags and seal Info.plist/resources with ad-hoc signature
  xattr -cr "$DEST_APP" 2>/dev/null || true
  codesign --force --deep --sign - "$DEST_APP" 2>/dev/null || true

  # Remove stale/duplicate VoxQuest entries from Dock recent-apps so replacing the bundle
  # never leaves a ghost second icon in the Dock.
  if python3 -c '
import plistlib, subprocess, sys
raw = subprocess.check_output(["defaults", "export", "com.apple.dock", "-"])
plist = plistlib.loads(raw)
recent = plist.get("recent-apps", [])
filtered = [
    item for item in recent
    if item.get("tile-data", {}).get("bundle-identifier") != "com.voxquest.desktop"
]
if len(filtered) != len(recent):
    plist["recent-apps"] = filtered
    subprocess.run(["defaults", "import", "com.apple.dock", "-"], input=plistlib.dumps(plist), check=True)
    sys.exit(0)
sys.exit(1)
' 2>/dev/null; then
    killall Dock 2>/dev/null || true
  fi

  echo "      Attempting to launch VoxQuest..."
  if open "$DEST_APP"; then
    echo "Done! VoxQuest is installed at $DEST_APP."
  else
    echo "VoxQuest is installed at $DEST_APP, but macOS prevented automatic launch."
    echo "Open System Settings -> Privacy & Security -> Open Anyway to allow it."
  fi
}

if [ "${1:-}" != "--source-only" ]; then
  main "$@"
fi
