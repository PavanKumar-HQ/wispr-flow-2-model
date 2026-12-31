#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL_SH="$ROOT_DIR/install.sh"

if [ ! -f "$INSTALL_SH" ]; then
  echo "FAIL: install.sh does not exist"
  exit 1
fi

bash -n "$INSTALL_SH"

# Source only helper functions without running main
source "$INSTALL_SH" --source-only

arm_pat="$(select_dmg_pattern "arm64")"
if [ "$arm_pat" != "aarch64.dmg" ]; then
  echo "FAIL: expected arm64 -> aarch64.dmg, got $arm_pat"
  exit 1
fi

x64_pat="$(select_dmg_pattern "x86_64")"
if [ "$x64_pat" != "x64.dmg" ]; then
  echo "FAIL: expected x86_64 -> x64.dmg, got $x64_pat"
  exit 1
fi

sample_json='{"assets":[{"browser_download_url":"https://example.com/VoxQuest_0.1.0_aarch64.dmg"},{"browser_download_url":"https://example.com/VoxQuest_0.1.0_x64.dmg"}]}'
arm_url="$(extract_dmg_url "$sample_json" "aarch64.dmg")"
if [ "$arm_url" != "https://example.com/VoxQuest_0.1.0_aarch64.dmg" ]; then
  echo "FAIL: expected aarch64 URL, got $arm_url"
  exit 1
fi

x64_url="$(extract_dmg_url "$sample_json" "x64.dmg")"
if [ "$x64_url" != "https://example.com/VoxQuest_0.1.0_x64.dmg" ]; then
  echo "FAIL: expected x64 URL, got $x64_url"
  exit 1
fi

echo "PASS: all install.sh tests passed"
