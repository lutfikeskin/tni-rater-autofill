#!/usr/bin/env bash
# The full check after every refactor commit: the frozen-file hashes, the project's suite
# (npm test), the characterization suite, the type check and lint. Stops at the first failure.
# Usage: refactor_audit/check.sh
set -euo pipefail
cd "$(dirname "$0")/.."
echo '== frozen tests, fixtures and test config (SHA-256)'
shasum -a 256 -c --quiet refactor_audit/baseline/test-hashes.sha256
echo '== npm test'
npm test
echo '== characterization'
node --test "tests/characterization/*.test.mjs"
echo '== typecheck'
npm run typecheck
echo '== lint'
npm run lint
echo '== all green'
