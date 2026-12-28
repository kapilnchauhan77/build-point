#!/usr/bin/env bash
# linux-ui.sh installs this under the SDK's bin/. Blood checks external FFI
# headers against the resolved compiler prefix, including include/ and lib/clang.
set -euo pipefail
prefix=$(cd "$(dirname "$0")/.." && pwd -P)
link=(-L"$prefix/lib" '-Wl,-rpath,$ORIGIN/lib')
# Native test cohorts run in an isolated temporary directory with a clean
# environment. Only those short-lived test binaries need the SDK path.
if [[ ${0##*/} == bp-test-clang ]]; then
  link+=("-Wl,-rpath,$prefix/lib")
fi
for arg in "$@"; do
  case "$arg" in -c|-E|-S|--version|-v) link=(); break ;; esac
done
exec clang -DUI_LINUX_HAS_WGPU=1 -I"$prefix/include" "${link[@]}" "$@"
