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
export BLOOD_DB="${BLOOD_DB:-${XDG_CACHE_HOME:-$HOME/.cache}/build-point/blood-0.0.25}"
scratch=$(mktemp -d "${TMPDIR:-/tmp}/build-point-verify.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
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
blood-anything fuzz room --iterations 100 --seed 42
blood-anything gate room --seed 42
blood-anything confidence room
