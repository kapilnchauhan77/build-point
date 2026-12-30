#!/usr/bin/env bash
# Optional helper. Install only the verified upstream CLI, outside the app bundle.
set -euo pipefail
umask 077
version=0.1.12
die() { printf 'Blood Browser: %s\n' "$*" >&2; exit 1; }
[[ $# == 0 ]] || die 'Use BP_BROWSER_ARCHIVE for a previously downloaded .gz file.'
case "$(uname -sm)" in
  "Linux x86_64")
    asset=linux-x64
    packed=8671c280575f8b568869f02c2dc51c84338bcbe4a8cd6ff359641ea9d3a6fd2c
    raw=d524402e482037fadcc42c19e8c83285f8bb3b5443ee7105deafb7d771e08c08
    digest() { sha256sum <"$1" | cut -d' ' -f1; }
    grep -q -w avx2 /proc/cpuinfo || die 'The Linux release needs AVX2.'
    [[ -x /usr/bin/bwrap && -x /usr/bin/prlimit ]] || die 'Install bubblewrap and util-linux first.'
    /usr/bin/bwrap --help | grep -F -- '--disable-userns' >/dev/null || die 'Use bubblewrap 0.8 or later.'
    ;;
  "Darwin arm64")
    asset=macos-arm64
    packed=e8fdd3185fa9eb95e19add2e6353cba49a078b5eebcf002f58f352f638d185bd
    raw=99c524a7a932ea9b488ee0bec560ad8a389326d085e4774e954b72915f71bd84
    digest() { shasum -a 256 <"$1" | cut -d' ' -f1; }
    [[ -x /usr/bin/sandbox-exec ]] || die 'The macOS sandbox launcher is unavailable.'
    ;;
  *) die 'Use x86-64 Linux or Apple silicon macOS.' ;;
esac
[[ -x /usr/bin/curl ]] || die 'System curl is required.'
dir="$HOME/.local/share/build-point-native/engines"
mkdir -p "$dir"
[[ -O $dir && -d $dir && ! -L $dir && $(cd "$dir" && pwd -P) == "$dir" ]] || die 'Use a private, unlinked engine folder.'
target="$dir/blood-browser-$version"
if [[ -e $target || -L $target ]]; then
  [[ -f $target && ! -L $target && -O $target && -x $target && $(digest "$target") == "$raw" ]] ||
    die 'An unexpected file exists at the destination. It has been left intact.'
  printf 'Blood Browser %s is already installed for Build Point.\n' "$version"
  exit 0
fi
tmp=$(mktemp -d "$dir/install.XXXXXXXX")
trap 'rm -f -- "$tmp/payload.gz" "$tmp/engine"; rmdir "$tmp"' EXIT
if [[ -n ${BP_BROWSER_ARCHIVE:-} ]]; then
  cp -- "$BP_BROWSER_ARCHIVE" "$tmp/payload.gz"
else
  /usr/bin/curl -q -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 12 --max-time 150 \
    "https://github.com/context-dot-dev/blood-browser/releases/download/v$version/blood-browser-$asset.gz" \
    -o "$tmp/payload.gz"
fi
[[ $(digest "$tmp/payload.gz") == "$packed" ]] || die 'Unexpected archive digest.'
gzip -dc "$tmp/payload.gz" >"$tmp/engine"
[[ $(digest "$tmp/engine") == "$raw" ]] || die 'Unexpected executable digest.'
chmod 500 "$tmp/engine"
ln "$tmp/engine" "$target"
printf 'Installed Blood Browser %s for Build Point.\n' "$version"
printf 'Source and notices at https://github.com/context-dot-dev/blood-browser/tree/v%s\n' "$version"
