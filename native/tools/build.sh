#!/usr/bin/env bash
# Compile from the locked native workspace. Never launch the resulting app.
set -euo pipefail
umask 077
tools=$(cd "$(dirname "$0")" && pwd -P)
repo=$(cd "$tools/../.." && pwd -P)
cd "$repo/native"
fail() { printf 'Build Point build: %s\n' "$*" >&2; exit 1; }
tests=0
case "${1:-}" in
  --tests) tests=1 ;;
  --help) echo "Usage: native/tools/build.sh [--tests]"; exit 0 ;;
  "") ;;
  *) fail "expected --tests or no arguments" ;;
esac
(( $# <= 1 )) || fail "too many arguments"
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) host=linux-x86_64 ;;
  Darwin-arm64) host=macos-arm64 ;;
  *) fail "expected Linux x86-64 or macOS arm64" ;;
esac
[[ -s package.lock && -s workspace.blood && -s VERSION && -s assets/build-point.svg ]] ||
  fail "incomplete native workspace"
[[ $(<VERSION) =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-z0-9.]+)?$ ]] || fail "invalid native/VERSION"

if [[ -z ${BLOOD_BIN:-} ]]; then
  BLOOD_BIN="$repo/.tools/blood-0.0.25-$host/blood"
  if [[ ! -x "$BLOOD_BIN" ]]; then bash "$repo/tools/bootstrap.sh"; fi
fi
compiler=$(command -v "$BLOOD_BIN") || fail "cannot find BLOOD_BIN"
compiler=$(realpath "$compiler")
sdk=$(dirname "$compiler")
export PATH="$sdk:$PATH" BLOOD_DAEMON=0
[[ $("$compiler" --version) == "blood 0.0.25 "* ]] || fail "use Blood 0.0.25"
# Leave BLOOD_PKG_CACHE and BLOOD_PKG_OFFICIAL_REPO untouched for offline builds.
if [[ $host == linux-* ]]; then
  pkg-config --print-errors --exists 'gtk4 >= 4.10' webkitgtk-6.0 sqlite3 libcrypto ||
    fail "install the GTK4, WebKitGTK 6, SQLite and OpenSSL development libraries"
  digest() { sha256sum <"$1" | cut -d' ' -f1; }
else
  digest() { shasum -a 256 <"$1" | cut -d' ' -f1; }
fi

# Fetch only the dependencies already pinned by package.lock. The compiler
# checks hashes and provenance again on every --frozen build below.
lock=$(digest package.lock)
"$compiler" pkg fetch
[[ $(digest package.lock) == "$lock" ]] || fail "package.lock changed while fetching"
out="$repo/dist/native"
mkdir -p "$repo/dist"
[[ ! -L "$out" ]] || fail "refusing a linked output directory"
if [[ -e "$out" ]]; then
  [[ -f "$out/.build-point-native" && $(<"$out/.build-point-native") == native-build-v1 ]] ||
    fail "move the unrecognized directory at $out aside first"
fi
stage=$(mktemp -d "$repo/dist/.native-build.XXXXXXXX")
cleanup() {
  if [[ -d "$stage/previous" && ! -e "$out" ]]; then mv "$stage/previous" "$out"; fi
  rm -rf -- "$stage"
}
trap cleanup EXIT
target="$stage/files"
mkdir -p "$target/licenses"
printf 'native-build-v1\n' >"$target/.build-point-native"
printf '%s\n' "$host" >"$target/PLATFORM"
cp VERSION assets/build-point.svg assets/lucide.ttf "$target/"
cp assets/Lucide-LICENSE "$target/licenses/"
cp "$repo/LICENSE" "$target/licenses/Build-Point-LICENSE"
for doc in LICENSE UNICODE-LICENSE.txt THIRD-PARTY-NOTICES.md; do
  cp "$sdk/$doc" "$target/licenses/Blood-$doc"
done
payload=(build-point build-point-{core,worker,browser,snapshot,accessory,mobile,autopilot,extensions,profiles,project,check}
         VERSION PLATFORM build-point.svg lucide.ttf licenses/Lucide-LICENSE licenses/Build-Point-LICENSE
         licenses/Blood-{LICENSE,UNICODE-LICENSE.txt,THIRD-PARTY-NOTICES.md})

build() {
  printf 'Compiling %s\n' "$1"
  "$compiler" build --frozen --release "$1" -o "$target/$2"
  [[ -f "$target/$2" && ! -L "$target/$2" && -x "$target/$2" ]] || fail "missing $2"
}
if [[ $host == linux-* ]]; then
  bash "$tools/linux-ui.sh" --stage "$target" "$compiler" build --frozen --release studio.main -o "$target/build-point"
  payload+=(lib/libwgpu_native.so licenses/wgpu-native-LICENSE.MIT)
  cp assets/point-{mono,text}.ttf "$target/"
  cp assets/Point-Fonts-LICENSE "$target/licenses/"
  payload+=(point-mono.ttf point-text.ttf licenses/Point-Fonts-LICENSE)
else
  build studio.main build-point
  icons="$stage/BuildPoint.iconset"
  mkdir "$icons"
  for size in 16 32 128 256 512; do
    for factor in 1 2; do
      suffix=""
      if (( factor == 2 )); then suffix="@2x"; fi
      pixels=$((size * factor))
      /usr/bin/sips -s format png -z "$pixels" "$pixels" assets/build-point.svg \
        --out "$icons/icon_${size}x${size}$suffix.png" >/dev/null
    done
  done
  /usr/bin/iconutil -c icns "$icons" -o "$target/build-point.icns"
  payload+=(build-point.icns)
fi
[[ $("$target/build-point" --version) == "Build Point Native $(<VERSION)" ]] ||
  fail "native/VERSION does not match the desktop executable"
build point.main build-point-core
build viewer.main build-point-project
build checks.main build-point-check
for app in worker browser snapshot accessory mobile autopilot extensions profiles; do
  build "$app.main" "build-point-$app"
done
if (( tests )); then
  # Both harnesses locate their production siblings via their executable path.
  build worker.smoke.main build-point-worker-smoke
  build extensions.smoke.main build-point-extensions-smoke
fi
for file in "${payload[@]}"; do
  hash=$(digest "$target/$file")
  printf '%s  %s\n' "$hash" "$file"
done >"$target/SHA256SUMS"

if [[ -d "$out" ]]; then mv "$out" "$stage/previous"; fi
mv "$target" "$out"
printf 'Built %s for %s in %s\n' "$(<VERSION)" "$host" "$out"
