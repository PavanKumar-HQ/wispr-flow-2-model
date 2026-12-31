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

sample_json='{"tag_name":"v0.1.5","assets":[{"name":"VoxQuest_0.1.0_aarch64.dmg","digest":"sha256:2c76006aadec21b5097f69c61b39da1c0d64e24bf5f6b28ca4458aa5eba6934f","browser_download_url":"https://example.com/VoxQuest_0.1.0_aarch64.dmg"},{"name":"VoxQuest_0.1.0_x64.dmg","digest":"sha256:d97427d59dbe74be4f93c7d39afc645ffe44d259e565501939fb292cfd778cde","browser_download_url":"https://example.com/VoxQuest_0.1.0_x64.dmg"}]}'

arm_url="$(extract_dmg_url "$sample_json" "aarch64.dmg")"
if [ "$arm_url" != "https://example.com/VoxQuest_0.1.0_aarch64.dmg" ]; then
  echo "FAIL: expected aarch64 URL, got $arm_url"
  exit 1
fi

arm_sha="$(extract_dmg_digest "$sample_json" "aarch64.dmg")"
if [ "$arm_sha" != "2c76006aadec21b5097f69c61b39da1c0d64e24bf5f6b28ca4458aa5eba6934f" ]; then
  echo "FAIL: expected aarch64 sha256, got $arm_sha"
  exit 1
fi

tmp_file="$(mktemp)"
trap 'rm -f "$tmp_file"' EXIT
printf 'hello voxquest' > "$tmp_file"
good_sha="$(shasum -a 256 "$tmp_file" | awk '{print $1}')"

if ! verify_sha256 "$tmp_file" "$good_sha"; then
  echo "FAIL: verify_sha256 rejected matching digest"
  exit 1
fi

if verify_sha256 "$tmp_file" "0000000000000000000000000000000000000000000000000000000000000000"; then
  echo "FAIL: verify_sha256 accepted mismatched digest"
  exit 1
fi

pretty_json='{
  "assets": [
    {
      "name": "VoxQuest_0.1.0_aarch64.dmg",
      "digest": "sha256:2c76006aadec21b5097f69c61b39da1c0d64e24bf5f6b28ca4458aa5eba6934f",
      "browser_download_url": "https://example.com/VoxQuest_0.1.0_aarch64.dmg"
    }
  ]
}'
pretty_sha="$(extract_dmg_digest "$pretty_json" "aarch64.dmg")"
if [ "$pretty_sha" != "2c76006aadec21b5097f69c61b39da1c0d64e24bf5f6b28ca4458aa5eba6934f" ]; then
  echo "FAIL: expected pretty_json sha256, got '$pretty_sha'"
  exit 1
fi

echo "PASS: all install.sh tests passed"
