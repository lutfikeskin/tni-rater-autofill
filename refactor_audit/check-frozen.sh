#!/usr/bin/env bash
# Run at the repository root. Fail if either HEAD or the working tree drifts.
set -euo pipefail
source_commit=98ca1566c75a7e1e749d5dcff8f50d5ff27fe975
replacement_commit=157175d48c240db7ecc09c7a8d450619e959e48f
manifest=refactor_audit/baseline/test-hashes.sha256
configs=(tsconfig.node.json vitest.config.js)
frozen=(test tsconfig.json .oxlintrc.json package.json .github ':!test/characterization')
mocks=(scripts/amwins-mock.mjs scripts/geico-mock.mjs scripts/geico-pa-mock.mjs
       scripts/intake-mocks.mjs scripts/luna-mock.mjs scripts/progressive-pa-mock.mjs)

# Keep the original manifest intact. Validate the two original config blobs against
# their recorded hashes, then compare every byte of their approved discovery diff.
for file in "${configs[@]}"; do
  original=$(git show "$source_commit:$file" | shasum -a 256 | cut -d ' ' -f 1)
  grep -Fxq "$original  $file" "$manifest"
done
git diff --no-color --no-ext-diff --no-textconv --full-index --unified=0 --src-prefix=a/ --dst-prefix=b/ \
  "$source_commit" -- "${configs[@]}" | diff -u refactor_audit/test-discovery.patch -
git diff --exit-code --stat "$source_commit" -- "${frozen[@]}" "${mocks[@]}"
git diff --exit-code --stat HEAD -- "${configs[@]}" "${frozen[@]}" "${mocks[@]}" \
  test/characterization tests/replacement refactor_audit/test-discovery.patch \
  "$manifest" refactor_audit/replacement-hashes.sha256
git diff --exit-code --stat 0cb9af22 -- "$manifest" test/characterization
git diff --exit-code --stat "$replacement_commit" -- refactor_audit/test-discovery.patch \
  refactor_audit/replacement-hashes.sha256
git diff --exit-code --stat --no-renames --diff-filter=DMRTUXB "$replacement_commit" -- tests/replacement
awk '$2 != "tsconfig.node.json" && $2 != "vitest.config.js"' "$manifest" | shasum -a 256 -c --quiet
shasum -a 256 -c --quiet refactor_audit/replacement-hashes.sha256
