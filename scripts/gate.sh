#!/usr/bin/env bash
# The one check, run by hand, by the pre-push hook and by CI. Parts run in parallel.
set -uo pipefail

parts=(types unit tools e2e lessons citations no-run-output)
limit=100 # seconds for each part

cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1
# A git hook sets GIT_DIR and friends, which would mislead git in submodules and test repos.
# shellcheck disable=SC2046
unset $(git rev-parse --local-env-vars)
export PYTHONDONTWRITEBYTECODE=1

e2e() (
  set -e
  LAB_RUNS_DIR="$(mktemp -d)"
  export LAB_RUNS_DIR
  trap 'rm -rf "$LAB_RUNS_DIR"' EXIT
  for permission in allow reject; do
    trace="$LAB_RUNS_DIR/$permission.jsonl"
    out="$(scripts/record.sh "$permission" --permission "$permission")" || { echo "$out"; exit 1; }
    echo "$out"
    grep -qx 'stopReason: end_turn' <<<"$out" || { echo "no 'stopReason: end_turn'"; exit 1; }
    node tap/check.ts "$trace"
    node tap/show.ts "$trace"
    node tap/show.ts "$trace" --mermaid
  done
)

# `node --test` also passes when it finds no test.
unit() {
  local out
  out="$(node --test "tests/**/*.test.ts")" || { echo "$out"; return 1; }
  echo "$out"
  grep -qE '^(#|ℹ) tests [1-9]' <<<"$out" || { echo "no unit test ran"; return 1; }
}

part() {
  case "$1" in
    types) node_modules/.bin/tsc --noEmit -p tsconfig.json ;;
    unit) unit ;;
    tools) python3 -m unittest discover -s tests/tools ;;
    e2e) e2e ;;
    lessons) python3 tools/lessons.py ;;
    citations) python3 tools/citations.py ;;
    no-run-output) python3 tools/no_run_output.py ;;
  esac
}

case "${1-}" in
  "") ;;
  --part) # used by this script, so that `timeout` can run one part
    part "${2-}"
    exit
    ;;
  *)
    echo "usage: scripts/gate.sh" >&2
    exit 2
    ;;
esac

if [ ! -x node_modules/.bin/tsc ] || [ ! -f .build/example-agent/examples/agent.js ] ||
  [ ! -e vendor/spec/.git ] || [ ! -e vendor/typescript-sdk/.git ]; then
  echo "gate: not set up; run scripts/bootstrap.sh" >&2
  exit 1
fi

logs="$(mktemp -d)"
trap 'rm -rf "$logs"' EXIT
trap 'kill $(jobs -p) 2>/dev/null; wait; exit 130' INT TERM

for name in "${parts[@]}"; do
  while [ "$(jobs -rp | wc -l)" -ge 4 ]; do wait -n; done
  {
    timeout -k 5 "$limit" bash scripts/gate.sh --part "$name" >"$logs/$name" 2>&1
    echo $? >"$logs/$name.status"
  } &
done
wait

failed=0
for name in "${parts[@]}"; do
  status="$(cat "$logs/$name.status")"
  if [ "$status" = 0 ]; then
    echo "ok   $name"
    continue
  fi
  failed=1
  [ "$status" = 124 ] && echo "timed out after $limit s" >>"$logs/$name"
  echo "FAIL $name (status $status)"
  cat "$logs/$name"
done
exit "$failed"
