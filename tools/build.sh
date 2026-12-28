#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) target=linux-x86_64 ;;
  Linux-aarch64|Linux-arm64) target=linux-arm64 ;;
  Darwin-arm64) target=macos-arm64 ;;
  *) target=other ;;
esac
export PATH="$PWD/.tools/blood-0.0.25-$target:$PATH"
export BLOOD_DAEMON=0
export BLOOD_DB="${BLOOD_DB:-${XDG_CACHE_HOME:-$HOME/.cache}/build-point/blood-0.0.25}"
if ! command -v blood >/dev/null || [[ "$(blood --version)" != "blood 0.0.25 "* ]]; then
  echo "Run bash tools/bootstrap.sh to install Blood 0.0.25 in this checkout." >&2
  exit 1
fi
export BLOOD_CC="${BLOOD_CC:-clang}"
export BLOOD_WASM_LD="${BLOOD_WASM_LD:-wasm-ld}"
for tool in "$BLOOD_CC" "$BLOOD_WASM_LD"; do
  if ! command -v "$tool" >/dev/null; then
    echo "Missing $tool. Install Clang and LLD, then put both on PATH." >&2
    exit 1
  fi
done

mkdir -p dist blood/room/target
cd blood/room
if [[ "${1:-}" == "--check" ]]; then
  blood test --engine vm
  blood test --engine native --release
  blood check
  blood lint
fi
blood build room.main --release -o target/room
blood build room --release --target wasm32-unknown-unknown --emit cdylib -o ../../dist/room.wasm
