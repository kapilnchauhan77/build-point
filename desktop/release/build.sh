#!/usr/bin/env bash
# Run inside a private Linux stage created by install.py.
set -euo pipefail
umask 077
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
stage=$(realpath -- "${1:?Missing staging directory}")
revision=${2:?Missing Build Point revision}
[[ $revision =~ ^[a-f0-9]{40}$ && $here == "$stage/project/desktop/release" ]]
cd "$stage/project"
source "$here/environment.sh"
export BUILD_POINT_REVISION="$revision"

echo 'Checking the compiler, native decoder and embedded room module'
timeout 1200 npm run bootstrap
timeout 300 npm ci --ignore-scripts --no-audit --no-fund
timeout 540 npm test
timeout 60 npm run demo
timeout 180 npm run test:release
timeout 15 python3 -I -B desktop/paired-invite/verify-peer.py
timeout 40 node --experimental-strip-types desktop/group-setup/verify.mjs

echo 'Checking the shared desktop against the pinned decoder'
args=(--production "$stage/source")
if [[ -n ${BUILD_POINT_SOURCE:-} ]]; then args+=("$BUILD_POINT_SOURCE"); fi
timeout 360 node desktop/stage.mjs "${args[@]}"
# The comparison must read unmodified Git objects, never the patched production decoder.
mkdir "$stage/original"
timeout 100 git -C "$stage/source" archive HEAD src | tar -x -C "$stage/original"
timeout 60 node tools/reference.mjs "$stage/original"
BP_PARITY_STRESS=1 timeout 220 npm run test:parity
# Use the private short directory for synthetic profiles and sockets. A long
# path or a slow dependency volume can stall isolated skills and CLI checks.
TMPDIR="${BUILD_POINT_TOOL_TMP:-$TMPDIR}" timeout 220 node desktop/smoke.mjs "$stage/source"
timeout 40 node desktop/remote/verify-remote.mjs "$stage/source" --staged
timeout 40 node desktop/compact-desktop/verify.mjs "$stage/source" --staged
echo 'Preparing the locked desktop dependencies'
timeout 3600 bash "$here/dependencies.sh"
cd "$stage/source"
export PATH="$stage:$PWD/node_modules/.bin:$PATH"
# tsx binds Unix sockets here. Keep dependency downloads in the larger stage cache.
export TMPDIR="${BUILD_POINT_TOOL_TMP:-$TMPDIR}"
# The handoff and managed terminal verifiers import the compiled process-host package. A fresh
# checkout has no dist/ yet because the lockfile install skips all scripts.
echo 'Building workspace packages before checking CLI and worker handoff'
timeout 440 pnpm build:packages
timeout 60 node --experimental-strip-types "$stage/project/desktop/group-setup/verify.mjs" "$stage/original" "$stage/source"
timeout 60 node "$stage/project/desktop/group-live/verify-restart.mjs" "$stage/original" "$stage/source"
timeout 75 node "$stage/project/desktop/dock/verify-renderer.mjs" "$stage/source"
timeout 45 node "$stage/project/desktop/dock/verify-viewport.mjs" "$stage/source"
ORCA_BACKGROUND_LAUNCH=1 timeout 60 node "$stage/project/desktop/room-delivery/room-delivery.performance.test.mjs" staged "$stage/source"
timeout 75 node "$stage/project/desktop/chat-picker/verify.mjs" "$stage/source"
timeout 75 node "$stage/project/desktop/quote-selection/verify.mjs" "$stage/source" --staged
timeout 75 node "$stage/project/desktop/mobile-selection/verify.mjs" "$stage/source"
timeout 75 node "$stage/project/desktop/paired-chat/verify.mjs" "$stage/source" "$stage/project" --staged
timeout 75 node "$stage/project/desktop/browser-focus/verify.mjs" "$stage/source" "$stage/project" --staged
timeout 75 node "$stage/project/desktop/chat-find/verify.mjs" "$stage/source" "$stage/project" --staged
timeout 300 node "$stage/project/desktop/orca-import/verify.mjs" "$stage/source"
timeout 390 node "$here/branding/apply.cjs"
timeout 100 node "$stage/project/desktop/skills/verify.mjs" "$stage/source" --staged
echo 'Checking the desktop, renderer and command line'
timeout 480 pnpm tc:node --bun-threads=2 --bun-concurrency=1
timeout 610 pnpm tc:web --bun-threads=2 --bun-concurrency=1
timeout 480 pnpm tc:cli --bun-threads=2 --bun-concurrency=1
timeout 330 node config/scripts/cli-build/build-cli.mjs
timeout 50 node config/scripts/cli-build/verify-cli-bin.mjs --fix-executable --fix-package-json
timeout 120 pnpm verify:built-skills-cli
echo 'Building desktop, room web client and mobile web assets'
timeout 1100 node config/scripts/development/launch/run-electron-vite-targets-in-parallel.mjs --serial
timeout 160 node "$stage/project/desktop/orca-import/build-worker.mjs" "$stage/source"
timeout 160 pnpm build:web-from-renderer:manifest
timeout 610 pnpm build:mobile-web
echo 'Building the matching remote workspace server for managed SSH hosts'
timeout 300 node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON "$here/server.mjs"
echo 'Verifying and packaging the shared application payload'
timeout 480 node "$here/pack.cjs"
timeout 210 tar --sort=name --mtime=@0 --owner=0 --group=0 -C "$stage/payload" -czf "$stage/build-point.tar.gz" .
sha256sum "$stage/build-point.tar.gz"
