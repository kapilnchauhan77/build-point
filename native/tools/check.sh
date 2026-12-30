#!/usr/bin/env bash
# Run after build.sh --tests. All data goes to isolated test profiles.
set -euo pipefail
umask 077
tools=$(cd "$(dirname "$0")" && pwd -P)
root=$(cd "$tools/../.." && pwd -P)
cd "$root/native"
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) platform=linux-x86_64 ;;
  Darwin-arm64) platform=macos-arm64 ;;
  *) echo "Expected Linux x86-64 or macOS arm64" >&2; exit 1 ;;
esac
compiler=${BLOOD_BIN:-"$root/.tools/blood-0.0.25-$platform/blood"}
runner=("$compiler")
if [[ $platform == linux-* ]]; then runner=("$tools/linux-ui.sh" "$compiler"); fi
out="$root/dist/native"
[[ $(<"$out/PLATFORM") == "$platform" && -x "$out/build-point-worker-smoke" ]] ||
  { echo "Run bash native/tools/build.sh --tests first" >&2; exit 1; }
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export BUILD_POINT_HOME="$scratch/profile"
"${runner[@]}" --frozen lint
"${runner[@]}" --frozen test --engine native --release --guard
if [[ ${BUILD_POINT_TEST_OFFLINE_RENDER:-0} == 1 ]]; then
  python3 -IB "$tools/check-blood-browser.py" "$out/build-point-snapshot"
fi
"$out/build-point-worker-smoke" --slow
"$out/build-point-extensions-smoke"
python3 -IB engine/tests/installed.py "$out"
python3 -IB engine/tests/thread_search.py "$out/build-point-core"
# macOS can attach com.apple.provenance to every file created by a
# third-party interpreter. Start with ordinary files in a temporary folder,
# then have the suite explicitly exercise ACL/attribute refusal as well.
fixture_python=python3
if [[ $platform == macos-* ]]; then fixture_python=/usr/bin/python3; fi
"$fixture_python" -IB project/test/integration.py "$out/build-point-core" "$out/build-point-project"
"$fixture_python" -IB check/test/integration.py "$out/build-point-core" "$out/build-point-check"
python3 -IB autopilot/tests/backlog.py "$out"
python3 -IB mobile/tests/smoke.py "$out"
DESTDIR="$scratch/install" bash "$tools/install.sh"
# The desktop needs the helper beside it, with no PATH shortcut.
staged="$scratch/install$HOME"
for private in build-point-check build-point-snapshot; do
  [[ ! -e "$staged/.local/bin/$private" && ! -L "$staged/.local/bin/$private" ]]
done
if [[ $platform == linux-* ]]; then
  [[ -x "$staged/.local/opt/build-point-native/current/build-point-check" ]]
  [[ -x "$staged/.local/opt/build-point-native/current/build-point-snapshot" ]]
else
  [[ -x "$staged/Applications/Build Point Native.app/Contents/MacOS/build-point-check" ]]
  [[ -x "$staged/Applications/Build Point Native.app/Contents/MacOS/build-point-snapshot" ]]
fi
"$scratch/install$HOME/.local/bin/build-point-native" --version
desktop="$scratch/install$HOME/.local/bin/build-point-native"
"$desktop" --help | grep -q -- '--check-peer'
# An invalid alias must be rejected before starting SSH or accessing the DB.
peer_check=0
BUILD_POINT_HOME="$scratch/peer" "$desktop" --check-peer '-not-an-alias' 2>"$scratch/peer.err" || peer_check=$?
[[ $peer_check == 2 && ! -e "$scratch/peer/point.sqlite3" ]]
grep -q 'peers file' "$scratch/peer.err"
if [[ $platform == linux-* ]]; then
  desktop-file-validate "$scratch/install$HOME/.local/share/applications/io.github.kapilnchauhan77.buildpoint.native.desktop"
else
  codesign --verify --deep --strict "$scratch/install$HOME/Applications/Build Point Native.app"
fi
