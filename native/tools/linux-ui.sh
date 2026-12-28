#!/usr/bin/env bash
# Provision a checkout-local Linux UI SDK and run a command from the caller's
# directory. --stage DIR puts the runtime next to a binary in DIR.
#   native/tools/linux-ui.sh --stage dist blood build app.main -o dist/app
#   native/tools/linux-ui.sh blood test
# With no command, print the verified SDK path. To work offline on a cold
# checkout set BP_WGPU_ARCHIVE and BP_WGPU_LICENSE to the two pinned files.
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd -P)
root=$(cd "$tools/../.." && pwd -P)
version=29.0.1.1
sdk="$root/.tools/wgpu-native-$version-linux-x86_64"
stage=""
if [[ ${1:-} == --stage ]]; then
  stage=${2:?--stage needs an output directory}
  shift 2
fi

fail() { printf 'Linux UI: %s\n' "$*" >&2; exit 1; }
[[ $(uname -sm) == "Linux x86_64" ]] || fail "the pinned wgpu-native SDK requires Linux x86_64"
export PATH="$root/.tools/blood-0.0.25-linux-x86_64:$PATH"
command -v clang >/dev/null || fail "install Clang 19+ or add it to PATH"
major=$(clang -dumpversion | cut -d. -f1)
[[ $major =~ ^[0-9]+$ ]] && ((major >= 19)) || fail "Clang 19+ is required for Blood UI"
resource=$(clang -print-resource-dir)
[[ -d "$resource/include" ]] || fail "Clang's resource headers are missing"
clang_headers=$(cd "$resource/.." && pwd -P)
[[ ${clang_headers##*/} == clang ]] || fail "expected Clang resources in lib/clang/<version>"
pkg-config --print-errors --exists wayland-client xkbcommon xcb harfbuzz fontconfig freetype2 ||
  fail "install pkg-config and the Wayland, xkbcommon, XCB, HarfBuzz, Fontconfig and FreeType development packages"

verify() {
  [[ -f $1 && ! -L $1 ]] || fail "missing or redirected SDK file ${1##*/}"
  [[ $(sha256sum <"$1" | cut -d' ' -f1) == "$2" ]] || fail "SHA-256 mismatch for ${1##*/}"
}
verify_sdk() {
  verify "$1/include/webgpu/webgpu.h" a483031c3fed05ea5dd1c74082a71676c46c5b2b820ccca10da515c033efc997
  verify "$1/include/webgpu/wgpu.h" 7bd23656d394f620a804b1f174444ea17082b6d330a2fca0c0e6b1121ec4b284
  verify "$1/lib/libwgpu_native.so" be0d8270dd9d78e1039eeb413ee21be8a89776a752e56d6b0f57eefbbc2d749c
  verify "$1/LICENSE.MIT" c7fea58d1cfe49634cd92e54fc10a9d871f4b275321a4cd8c09e449122caaeb4
}
fetch() {
  if [[ -n $1 ]]; then
    cp -- "$1" "$3"
  else
    curl --fail --silent --show-error --location --proto '=https' --retry 2 --max-time 180 --output "$3" "$2"
  fi
}

if [[ ! -e "$sdk" ]]; then
  mkdir -p "$root/.tools"
  tmp=$(mktemp -d "$root/.tools/linux-ui.XXXXXXXX")
  trap 'rm -rf -- "$tmp"' EXIT
  prefix="$tmp/sdk"
  mkdir -p "$prefix/bin"
  fetch "${BP_WGPU_ARCHIVE:-}" "https://github.com/gfx-rs/wgpu-native/releases/download/v$version/wgpu-linux-x86_64-release.zip" "$tmp/wgpu.zip"
  verify "$tmp/wgpu.zip" 95a4d90c071005a98d03eab348beaa6b07e16eb00d1dcdb9f8348f75eb97ec5a
  unzip -q "$tmp/wgpu.zip" include/webgpu/webgpu.h include/webgpu/wgpu.h lib/libwgpu_native.so -d "$prefix"
  fetch "${BP_WGPU_LICENSE:-}" "https://raw.githubusercontent.com/gfx-rs/wgpu-native/v$version/LICENSE.MIT" "$prefix/LICENSE.MIT"
  verify_sdk "$prefix"
  install -m 755 "$tools/linux-clang.sh" "$prefix/bin/bp-clang"
  install -m 755 "$tools/linux-clang.sh" "$prefix/bin/bp-test-clang"
  ln -s -- "$clang_headers" "$prefix/lib/clang"
  mv -nT -- "$prefix" "$sdk"
  rm -rf -- "$tmp"
  trap - EXIT
fi
verify_sdk "$sdk"
if [[ ! -x "$sdk/bin/bp-clang" || -L "$sdk/bin/bp-clang" || ! "$sdk/lib/clang" -ef "$clang_headers" ]] ||
   ! cmp -s "$tools/linux-clang.sh" "$sdk/bin/bp-clang"; then
  fail "the cached compiler prefix changed. Move $sdk aside and rebuild."
fi
if [[ -n "$stage" ]]; then
  install -Dm755 "$sdk/lib/libwgpu_native.so" "$stage/lib/libwgpu_native.so"
  install -Dm644 "$sdk/LICENSE.MIT" "$stage/licenses/wgpu-native-LICENSE.MIT"
fi
if (($# == 0)); then
  printf '%s\n' "$sdk"
  exit 0
fi
# Use the Clang driver for links so the output resolves its sibling lib/
# without absolute build paths. blood run/test also need the SDK at runtime.
export BLOOD_CC="$sdk/bin/bp-clang" BLOOD_DIRECT_LD=0 BLOOD_DAEMON=0
for arg in "$@"; do
  if [[ $arg == test ]]; then
    [[ -x "$sdk/bin/bp-test-clang" && ! -L "$sdk/bin/bp-test-clang" ]] &&
      cmp -s "$tools/linux-clang.sh" "$sdk/bin/bp-test-clang" || fail "invalid test compiler driver"
    export BLOOD_CC="$sdk/bin/bp-test-clang"
    break
  fi
done
export LD_LIBRARY_PATH="$sdk/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
exec "$@"
