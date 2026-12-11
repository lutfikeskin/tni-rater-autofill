#!/usr/bin/env bash
# The CI browser jobs (.github/workflows/checks.yml: extension and browser), run one after another
# locally, each with its exit code and duration. Usage: refactor_audit/e2e.sh <log-dir>
set -u
cd "$(dirname "$0")/.."
out="${1:-refactor_audit/current/e2e}"
mkdir -p "$out"
summary="$out/summary.tsv"
printf 'job\texit\tseconds\n' > "$summary"

run() {
  local name="$1"; shift
  local start=$SECONDS
  "$@" > "$out/$name.log" 2>&1
  local code=$?
  printf '%s\t%s\t%s\n' "$name" "$code" "$((SECONDS - start))" >> "$summary"
}

run package npm run package
run mock-amwins npm run mock:amwins
run mock-amwins-reversed npm run mock:amwins -- --reversed
run mock-geico npm run mock:geico
run mock-geico-pa npm run mock:geico-pa
run mock-progressive-pa npm run mock:progressive-pa
run e2e-fixtures npm run e2e -- --fixtures
run e2e-fixtures-renumber npm run e2e -- --fixtures --renumber
run mock-luna npm run mock:luna -- "$out/luna-artifacts"

node scripts/replay.mjs > "$out/replay-server.log" 2>&1 &
replay=$!
curl --silent --fail --output /dev/null --retry 30 --retry-delay 1 --retry-connrefused http://127.0.0.1:8792/test/fixtures/amwins/application.html
run e2e-extension npm run e2e:extension
run e2e-extension-advanced env E2E_DEFAULTS=advanced npm run e2e:extension
kill "$replay"
cat "$summary"
# Fails when any job failed, so a red job can't pass unnoticed.
! awk -F'\t' 'NR > 1 && $2 != 0' "$summary" | grep -q .
