#!/usr/bin/env bash
# Keep Blood Anything's source fingerprint independent of scratch app clones.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
for tool in "$root"/.tools/blood-0.0.25-*/blood; do
  if [[ -x "$tool" ]]; then export PATH="${tool%/*}:$PATH"; break; fi
done
if [[ ! -f .work/reference/room-exports.cjs ]]; then
  echo "Build the pinned reference with node tools/reference.mjs first." >&2
  exit 1
fi
if ! command -v blood-anything >/dev/null; then
  echo "Put blood-anything 0.5.0 on PATH to run this optional check." >&2
  exit 1
fi

export BLOOD_DAEMON=0
# Each mutation builds a separate package with the same name. Pointing them
# at a single explicit store can replay a binary from a different checkout.
unset BLOOD_DB
work=$(mktemp -d "${TMPDIR:-/tmp}/build-point-verify.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
scratch="$work/project"
export XDG_CACHE_HOME="$work/cache"
mkdir -p "$scratch"/{.work/reference,test,blood/room/{src,cases}}
cp .work/reference/room-exports.cjs "$scratch/.work/reference/"
cp test/{fixtures,reference}.mjs "$scratch/test/"
cp blood/room/{package.blood,blood-anything.json} "$scratch/blood/room/"
cp blood/room/src/*.blood "$scratch/blood/room/src/"

cd "$scratch"
git init --quiet
node test/fixtures.mjs
blood-anything record room --cases .work/cases/inputs.jsonl --cmd 'node test/reference.mjs' --no-edge-cases
cmp "$root/blood/room/cases/cases.jsonl" blood/room/cases/cases.jsonl
blood-anything build room
blood-anything diff room
blood-anything canary room
blood-anything drift room
blood-anything shadow room
blood-anything gate room --seed 42
blood-anything confidence room
# Keep the raw CLI comparator against the unmodified TypeScript oracle.
# A refusal only counts as a successful host read after the fallback is
# observed and its full result equals that oracle. Reject tool failures.
status=0
blood-anything fuzz room --iterations 100 --seed 42 --json > "$work/fuzz.json" || status=$?
node "$root/test/check-fuzz.mjs" "$work/fuzz.json" "$status"
if [[ "${1:-}" == "--mutate" ]]; then
  node test/fixtures.mjs --with-boundary
  blood-anything record room --cases .work/cases/inputs.jsonl --cmd 'node test/reference.mjs' --no-edge-cases
  blood-anything mutate room --limit 10 --strict
fi
