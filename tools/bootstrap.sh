#!/usr/bin/env bash
# Install only inside this checkout. The archive includes Blood's matching std-store.
set -euo pipefail
cd "$(dirname "$0")/.."
version=0.0.25
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64)
    target=linux-x86_64
    hash=0c5e90877eda2a174500dbe02f37b35b0c5e771a7e60919b3eb42cb517fd7e84 ;;
  Linux-aarch64|Linux-arm64)
    target=linux-arm64
    hash=68a0dd09f4386ee8a39c4120857e015fc94afa1830ca98341bb7a0fb294b2249 ;;
  Darwin-arm64)
    target=macos-arm64
    hash=d480f13c805a11a829297fd5dcc9cb0cef71fbcbbacae87725dd3edaabdbe566 ;;
  *) echo "No pinned Blood toolchain for $(uname -sm)" >&2; exit 1 ;;
esac

mkdir -p .tools
out=.tools/blood-$version-$target
if [[ -x "$out/blood" && -d "$out/std-store" ]]; then
  "$out/blood" --version
  exit 0
fi
tmp=$(mktemp -d .tools/download.XXXXXXXX)
trap 'rm -rf -- "$tmp"' EXIT
archive=${BLOOD_ARCHIVE:-}
if [[ -z "$archive" ]]; then
  archive="$tmp/blood.tar.gz"
  curl --fail --show-error --location --proto '=https' --retry 3 --max-time 900 \
    "https://github.com/anomalyco/blood/releases/download/v$version/blood-$version-$target.tar.gz" \
    --output "$archive"
fi
if command -v sha256sum >/dev/null; then
  digest=$(sha256sum "$archive" | cut -d ' ' -f1)
else
  digest=$(shasum -a 256 "$archive" | cut -d ' ' -f1)
fi
if [[ "$digest" != "$hash" ]]; then
  echo "Blood archive checksum mismatch. Refusing to extract it." >&2
  exit 1
fi
mkdir "$tmp/compiler"
tar -xzf "$archive" -C "$tmp/compiler"
"$tmp/compiler/blood" --version
if [[ -e "$out" ]]; then
  echo "An incomplete toolchain exists at $out. Move it aside and retry." >&2
  exit 1
fi
mv "$tmp/compiler" "$out"
echo "Installed $out"
