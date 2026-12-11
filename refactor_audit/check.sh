#!/usr/bin/env bash
# The full check after every refactor commit: the frozen-file hashes, the project's suite
# (npm test), the characterization suite, the type check and lint. Stops at the first failure.
# Usage: refactor_audit/check.sh
set -euo pipefail
cd "$(dirname "$0")/.."
echo '== frozen tests, fixtures and test config: unchanged since the source commit (git)'
git diff --exit-code --stat 98ca1566c75a7e1e749d5dcff8f50d5ff27fe975 -- test vitest.config.js tsconfig.json tsconfig.node.json .oxlintrc.json package.json .github ':!test/characterization'
git diff --exit-code --stat 98ca1566c75a7e1e749d5dcff8f50d5ff27fe975 HEAD -- test vitest.config.js tsconfig.json tsconfig.node.json .oxlintrc.json package.json .github ':!test/characterization'
echo '== frozen files and characterization tests (SHA-256 manifest)'
shasum -a 256 -c --quiet refactor_audit/baseline/test-hashes.sha256
echo '== npm test'
npm test
echo '== characterization'
node --test "test/characterization/*.test.mjs"
echo '== typecheck'
npm run typecheck
echo '== lint'
npm run lint
echo '== all green'
