#!/bin/sh
# Shared local and fleet gate. --full additionally runs lint and build.
set -eu
cd "$(dirname "$0")/.."

case "${1-}" in
  '') full=false ;;
  --full) full=true ;;
  *) echo "Usage: $0 [--full]" >&2; exit 2 ;;
esac
[ "$#" -le 1 ] || { echo "Too many arguments" >&2; exit 2; }

run_step() {
  label=$1
  shift
  printf '\nRUN: %s\n' "$label"
  if "$@"; then
    printf 'PASS: %s\n' "$label"
  else
    status=$?
    printf 'FAIL: %s (exit %s)\n' "$label" "$status" >&2
    exit "$status"
  fi
}

run_step 'npm ci' npm ci
run_step 'npm test' npm test
run_step 'npm run typecheck' npm run typecheck
run_step 'npm run --silent example' npm run --silent example

printf '\nRUN: canary self-check (expected exit 1)\n'
[ -x scripts/verify-canary.sh ] || { echo 'FAIL: canary missing or not executable' >&2; exit 1; }
if scripts/verify-canary.sh; then
  echo 'FAIL: canary unexpectedly passed' >&2
  exit 1
else
  status=$?
  [ "$status" -eq 1 ] || { echo "FAIL: canary exited $status instead of 1" >&2; exit 1; }
  echo 'PASS: canary failure detected (exit 1)'
fi

if "$full"; then
  run_step 'npm run lint' npm run lint
  run_step 'npm run build' npm run build
fi
echo 'PASS: verification gate'
