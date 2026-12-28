#!/usr/bin/env bash
# Install only the pinned manager, workspace and mobile lockfiles in a fresh stage.
set -euo pipefail
stage=$(realpath -- "${BUILD_POINT_STAGE:?}")
cd "$stage/source"
test -d .git && test ! -e node_modules && test ! -e mobile/node_modules
test "$(git rev-parse HEAD)" = "374d6ec20f99d31fa998c1b15df45f8460bf9ad4"
manager=$(node -p 'require("./package.json").packageManager')
if [[ ! $manager =~ ^pnpm@([0-9]+\.[0-9]+\.[0-9]+)\+sha512\.([a-f0-9]{128})$ ]]; then
  echo 'A package manager with a pinned digest is required.' >&2
  exit 1
fi
version=${BASH_REMATCH[1]}
digest=${BASH_REMATCH[2]}
timeout 240 curl --proto '=https' -fsSL --max-time 100 --retry 2 \
  "https://registry.npmjs.org/pnpm/-/pnpm-$version.tgz" -o "$stage/pnpm.tgz"
printf '%s  %s\n' "$digest" "$stage/pnpm.tgz" | sha512sum --check
tar -xzf "$stage/pnpm.tgz" -C "$stage"
# pnpm 12 has a second, native download. Verify it independently before the wrapper can run.
test "$version" = 12.18.0
native=389f97db072b6a5742c23ef9a4221ead601141246975f8f47814ecff6383ca17de5b8eb294e9e34c813f18aadae8c9fa13bdbf8019974bc8a0ad48a86be17d7d
if [[ -n ${BUILD_POINT_PNPM_ARCHIVE:-} ]]; then
  cp -- "$BUILD_POINT_PNPM_ARCHIVE" "$stage/native.tgz"
else
  timeout 1200 curl --proto '=https' -fsSL --max-time 450 --retry 2 \
    "https://registry.npmjs.org/@pnpm/exe.linux-x64/-/exe.linux-x64-$version.tgz" -o "$stage/native.tgz"
fi
printf '%s  %s\n' "$native" "$stage/native.tgz" | sha512sum --check
tar -xOzf "$stage/native.tgz" package/pnpm > "$stage/package/pnpm-native"
chmod u+x "$stage/package/pnpm-native" "$stage/package/bin/pnpm.mjs"
ln -s "$stage/package/bin/pnpm.mjs" "$stage/pnpm"
export PATH="$stage:$PWD/node_modules/.bin:$PATH"
test "$(timeout 95 pnpm --version)" = "$version"
if [[ -n ${BUILD_POINT_REGISTRY_CACHE:-} ]]; then
  export XDG_CACHE_HOME="$BUILD_POINT_REGISTRY_CACHE"
fi
install=(install --frozen-lockfile --ignore-scripts --prefer-offline --child-concurrency=2 --network-concurrency=6 --reporter=append-only)
timeout 1500 pnpm "${install[@]}"
(cd node_modules/bun && timeout 60 node install.js)
timeout 1500 pnpm -C mobile "${install[@]}"
timeout 300 pnpm -C mobile run postinstall
