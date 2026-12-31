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

main() {
  if [ "$(uname -s)" != "Darwin" ]; then
    echo "This installer is for macOS only." >&2
    exit 1
  fi

  local arch pattern release_json dmg_url tmp_dir dmg_path mount_point
  arch="$(uname -m)"
  pattern="$(select_dmg_pattern "$arch")"

  echo "Fetching latest VoxQuest release for macOS ($arch)..."
  release_json="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest")"
  dmg_url="$(extract_dmg_url "$release_json" "$pattern")"

  if [ -z "$dmg_url" ]; then
    echo "Could not find a matching $pattern asset in the latest release." >&2
    exit 1
  fi

  tmp_dir="$(mktemp -d)"
  mount_point=""
  cleanup() {
    if [ -n "$mount_point" ] && [ -d "$mount_point" ]; then
      hdiutil detach "$mount_point" -quiet 2>/dev/null || true
    fi
    rm -rf "$tmp_dir"
  }
  trap cleanup EXIT

  dmg_path="$tmp_dir/VoxQuest.dmg"
  echo "Downloading $dmg_url..."
  curl -fL --progress-bar "$dmg_url" -o "$dmg_path"

  mount_point="$tmp_dir/mnt"
  mkdir -p "$mount_point"
  hdiutil attach "$dmg_path" -mountpoint "$mount_point" -nobrowse -quiet

  if [ ! -d "$mount_point/$APP_NAME" ]; then
    echo "Could not find $APP_NAME inside the downloaded disk image." >&2
    exit 1
  fi

  echo "Installing $APP_NAME to /Applications..."
  rm -rf "$DEST_APP"
  ditto "$mount_point/$APP_NAME" "$DEST_APP"

  # Ensure no quarantine attributes and valid ad-hoc signature
  xattr -cr "$DEST_APP" 2>/dev/null || true
  codesign --force --deep --sign - "$DEST_APP" 2>/dev/null || true

  echo "VoxQuest installed to $DEST_APP. Launching..."
  open "$DEST_APP"
}

if [ "${1:-}" != "--source-only" ]; then
  main "$@"
fi
