#!/usr/bin/env bash
# Record one run: client, tap and the SDK's example agent. The trace is runs/<name>.jsonl;
# LAB_RUNS_DIR puts it elsewhere (the gate and the lesson check use this).
set -euo pipefail

name="${1-}"
if [[ ! "$name" =~ ^[a-z0-9-]+$ ]]; then
  echo "usage: scripts/record.sh <name of a-z, 0-9, -> [client options]" >&2
  exit 2
fi
shift

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
agent="$root/.build/example-agent/examples/agent.js"
if [ ! -f "$agent" ]; then
  echo "record: the example agent is not built; run scripts/bootstrap.sh" >&2
  exit 1
fi
runs="${LAB_RUNS_DIR:-$root/runs}"
[[ "$runs" = /* ]] || runs="$PWD/$runs" # the client may start the tap in another folder

exec node "$root/client/main.ts" "$@" -- \
  node "$root/tap/main.ts" --trace "$runs/$name.jsonl" -- node "$agent"
