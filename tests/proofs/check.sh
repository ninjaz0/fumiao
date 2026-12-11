#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
if [ "${1:-}" = --replay ]; then
  shift
  exec "${FUMIAO_TSX:-./node_modules/.bin/tsx}" --tsconfig verification/invariants/studio-tsconfig.json verification/invariants/studio-replay.mjs "$@"
fi
exec python3 verification/invariants/prove.py
