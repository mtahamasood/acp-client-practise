#!/usr/bin/env bash
# Prepare the lab. Safe to run again: each step runs only when needed.
set -euo pipefail

usage() {
  cat <<'USAGE'
usage: scripts/bootstrap.sh [-h]

  1. check node (24 or newer), npm, python3 and git
  2. fetch the submodules under vendor/ if they are missing or not at their pins
  3. npm ci if node_modules is missing or older than package-lock.json
  4. build the SDK's example agent into .build/ if missing or stale
  5. use the repo's git hooks, if .githooks/ exists
USAGE
}

die() {
  printf 'bootstrap: %s\n' "$1" >&2
  exit 1
}

say() {
  printf 'bootstrap: %s\n' "$1"
}

case "${1-}" in
  "") ;;
  -h | --help)
    usage
    exit 0
    ;;
  *) die "unknown argument: $1 (see -h)" ;;
esac

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

command -v node >/dev/null || die "node is not installed: install Node 24 or newer"
major="$(node -p 'process.versions.node.split(".")[0]')"
[ "$major" -ge 24 ] || die "node $(node -v) is too old: install Node 24 or newer"
command -v npm >/dev/null || die "npm is not installed: it comes with Node"
command -v python3 >/dev/null || die "python3 is not installed: the repo checks need it"
command -v git >/dev/null || die "git is not installed"
[ -e .git ] || die "this is not a git clone of the lab: clone it with git"

# git marks a submodule line with - (not fetched), + (not at its pin) or U (conflict).
status="$(git submodule status)" || die "git submodule status failed"
if grep -q '^[-+U]' <<<"$status"; then
  say "fetching submodules"
  git submodule update --init || die "git submodule update --init failed"
fi

# npm writes node_modules/.package-lock.json at the end of an install.
installed=node_modules/.package-lock.json
if [ ! -f "$installed" ] || [ package-lock.json -nt "$installed" ]; then
  say "installing npm packages"
  npm ci --no-audit --no-fund || die "npm ci failed"
fi

sdk=vendor/typescript-sdk
agent=.build/example-agent/examples/agent.js
stamp=.build/example-agent/built-from
commit="$(git -C "$sdk" rev-parse HEAD)" || die "cannot read the commit of $sdk"
if [ ! -f "$agent" ] || [ ! -f "$stamp" ] || [ "$(cat "$stamp")" != "$commit" ] ||
  [ tsconfig.example-agent.json -nt "$stamp" ] || [ package-lock.json -nt "$stamp" ]; then
  say "building the example agent"
  rm -rf .build/example-agent
  node_modules/.bin/tsc -p tsconfig.example-agent.json || die "building the example agent failed"
  [ -f "$agent" ] || die "the build did not produce $agent"
  printf '%s\n' "$commit" >"$stamp"
fi

if [ -d .githooks ] && [ "$(git config --local --get core.hooksPath || true)" != .githooks ]; then
  git config --local core.hooksPath .githooks || die "setting core.hooksPath failed"
  say "git hooks enabled"
fi

say "ready"
