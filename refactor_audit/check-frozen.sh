#!/usr/bin/env bash
# Verify the original files, approved test changes, the panel loader and the two issue checklist lines.
set -euo pipefail
source_commit=98ca1566c75a7e1e749d5dcff8f50d5ff27fe975
replacement_commit=157175d48c240db7ecc09c7a8d450619e959e48f
mapping_commit=537e3693eda63ce87f7cfca32e92190cd0864057
retirement_commit=54fad500ba00eacc938db281ddd75d65d74efbf2
manifest=refactor_audit/baseline/test-hashes.sha256
configs=(tsconfig.node.json vitest.config.js)
retired=test/update-ready.test.mjs
revised=(test/assistant-name.test.mjs test/fill-watch.test.mjs test/kept-work.test.mjs
         test/panel/agent-defaults.test.jsx test/plan-rule-errors.test.mjs
         test/sidepanel-safety.test.mjs test/usage-log.test.mjs test/whats-new.test.mjs)
mocks=(scripts/amwins-mock.mjs scripts/geico-mock.mjs scripts/geico-pa-mock.mjs
       scripts/intake-mocks.mjs scripts/luna-mock.mjs scripts/progressive-pa-mock.mjs)
carrier_tests=(test/provenance.test.mjs test/package.test.mjs)
template=.github/ISSUE_TEMPLATE/new-carrier.md
panel_loader=test/panel-source.mjs
style_base=bd662fce1a6609cccb3153ba41bd825f444f083d
style_readers=(test/focus-rings.test.mjs test/panel-contrast.test.mjs test/pagekit.test.mjs
               test/panel/feed-view.test.jsx test/panel/screen-view.test.jsx)
safety=test/sidepanel-safety.test.mjs
style_loader=test/panel-styles.mjs
part_base=de0948ef11d8ccddddb9babef8ade525d2b4f7de
part_readers=(test/geico-mock-options.test.mjs test/panel-screen.test.mjs
              test/panel/state-store.test.jsx test/usage.test.mjs)
part_loader=test/panel-part.mjs
wiring_base=b6d754a59dbc052c643cfe12ab362474b3b40f99
wiring_readers=(test/boundaries.test.mjs test/pagekit.test.mjs "$safety" test/usage.test.mjs)
injected_base=ca3c47c5ac704ece5ba4b2ee2c6345f264f71561
injected_originals=(test/geico-pa-adapter.test.mjs test/progressive-pa-adapter.test.mjs
                    test/recorder.test.mjs test/trace.test.mjs)
injected_helper=tests/replacement/content/injected.js
geico_mock=scripts/geico-mock.mjs
injected_readers=("${injected_originals[@]}" test/pagekit.test.mjs "$safety" "$injected_helper" "$geico_mock")
approved=("${injected_originals[@]}" test/boundaries.test.mjs "${part_readers[@]}" "${style_readers[@]}" "$panel_loader" "$template" "${carrier_tests[@]}" "${configs[@]}" "${revised[@]}" "$retired")
frozen=(test tsconfig.json .oxlintrc.json package.json .github ':!test/characterization' ":!$style_loader" ":!$part_loader")
for file in "${approved[@]}"; do
  original=$(git show "$source_commit:$file" | shasum -a 256 | cut -d ' ' -f 1)
  grep -Fxq "$original  $file" "$manifest"
  frozen+=(":!$file")
done

git diff --exit-code --stat "$source_commit" -- "${frozen[@]}" "${mocks[@]}" ":!$geico_mock"
git diff --exit-code --stat 0cb9af22 -- "$manifest" test/characterization
git diff --exit-code --stat "$replacement_commit" -- refactor_audit/test-discovery.patch \
  refactor_audit/replacement-hashes.sha256
git diff --exit-code --stat --no-renames --diff-filter=DMRTUXB "$replacement_commit" -- tests/replacement ":!$injected_helper"
git diff --no-color --no-ext-diff --no-textconv --full-index --unified=0 --src-prefix=a/ --dst-prefix=b/ \
  "$source_commit" -- "${configs[@]}" | diff -u refactor_audit/test-discovery.patch -
# Keep the original helper and case inventory anchored. Only the reviewed insertion
# may differ from the baseline, both as a patch and in the resulting file bytes.
git diff --exit-code --stat 4aea3557cacbd8c2946dd02f56a4776c44a09142 -- \
  refactor_audit/panel-source.patch refactor_audit/test_mapping_panel.md refactor_audit/panel-source-cases.tsv
echo "b6ddc0a623b7eae456b8ba81eb2b2c47ebd68bf911f2aa22bffcdd27626adb65  $panel_loader" | shasum -a 256 -c --quiet
git diff --no-color --no-ext-diff --no-textconv --full-index --unified=0 --src-prefix=a/ --dst-prefix=b/ \
  "$source_commit" -- "$panel_loader" | diff -u refactor_audit/panel-source.patch -
# The checklist still has its original hash in the manifest. Only lines 22 and 23 changed.
echo "e62d9bf95ec90d95ec42ab7e404f44c8886ac452a147bbd1b915aeb39fc2ec24  $template" | shasum -a 256 -c --quiet
git diff --no-color --no-ext-diff --no-textconv --full-index --unified=0 --src-prefix=a/ --dst-prefix=b/ \
  "$source_commit" -- "$template" | diff -u refactor_audit/new-carrier-checklist.patch -
git diff --exit-code --stat "$mapping_commit" -- refactor_audit/test_mapping.md
git diff --exit-code --stat "$retirement_commit" -- refactor_audit/retirements.tsv \
  refactor_audit/retained-hashes.sha256 "${revised[@]}" "$retired" ":!$safety"

# Five readers start at the original bytes. Safety starts at the approved
# retirement. The new reader and all six callers must equal the reviewed patch.
git diff --exit-code --stat "$source_commit" "$style_base" -- "${style_readers[@]}"
git diff --exit-code --stat "$retirement_commit" "$style_base" -- "$safety"
safety_hash=$(git show "$style_base:$safety" | shasum -a 256 | cut -d ' ' -f 1)
grep -Fxq "$safety_hash  $safety" refactor_audit/retained-hashes.sha256
shasum -a 256 -c --quiet <<'HASHES'
9465dfab302cc716b7c62490f5f804d37e55f4d28cf1a7759cdc0f689188e479  refactor_audit/panel-styles.patch
f2d365ccfa6add128f8f7de91c8945080cd08fd4e707292dd21030001a2bfadd  refactor_audit/test_mapping_styles.md
b49189c27a240bd4422bca003b260f00bd9e7cba61617cb9e4febb58bebfc176  refactor_audit/style-hashes.sha256
HASHES
# Check intermediate bytes at the exact commits where the next reader change
# started. The diff to the working tree below still checks every other file.
check_at_commit() {
  local ref=$1 list=$2 expected file actual
  while read -r expected file; do
    actual=$(git show "$ref:$file" | shasum -a 256 | cut -d ' ' -f 1)
    if [[ "$actual" != "$expected" ]]; then
      echo "$ref:$file failed its SHA-256 check" >&2
      return 1
    fi
  done < "$list"
}
check_at_commit "$part_base" refactor_audit/style-hashes.sha256
git diff --exit-code --stat "$part_base" "$wiring_base" -- "${style_readers[@]}" "$style_loader"
git diff --no-color --no-ext-diff --no-textconv --full-index --unified=0 --src-prefix=a/ --dst-prefix=b/ \
  "$style_base" "$part_base" -- "${style_readers[@]}" "$safety" "$style_loader" | diff -u refactor_audit/panel-styles.patch -

# The other four source readers start at their original bytes.
git diff --exit-code --stat "$source_commit" "$part_base" -- "${part_readers[@]}"
shasum -a 256 -c --quiet <<'HASHES'
85f4e334bcfb6229f6b0b6cfb1d81840bb8ba5847ae4ab7683623c1215fc6d3a  refactor_audit/panel-parts.patch
e7309eb644587beb0067ad0ad54ae0b7b428449a62eca68bbe94d371ea3b6033  refactor_audit/test_mapping_parts.md
4fb31d5ee5487f3aa0a1177b5d021a85855f1904bd54df2a237f1a93c24844e8  refactor_audit/parts-hashes.sha256
HASHES
check_at_commit "$wiring_base" refactor_audit/parts-hashes.sha256
git diff --no-color --no-ext-diff --no-textconv --full-index --unified=0 --src-prefix=a/ --dst-prefix=b/ \
  "$part_base" "$wiring_base" -- "${part_readers[@]}" "$safety" "$part_loader" | diff -u refactor_audit/panel-parts.patch -

# Exactly four reader changes on top of the two already approved patches.
git diff --exit-code --stat "$source_commit" "$wiring_base" -- test/boundaries.test.mjs
git diff --exit-code --stat "$wiring_base" -- refactor_audit/panel-wiring.patch refactor_audit/test_mapping_wiring.md
git diff --exit-code --stat "$wiring_base" "$injected_base" -- test ':!test/boundaries.test.mjs' ':!test/pagekit.test.mjs' ":!$safety" ':!test/usage.test.mjs'
git diff --no-color --no-ext-diff --no-textconv --full-index --unified=0 --src-prefix=a/ --dst-prefix=b/ \
  "$wiring_base" "$injected_base" -- "${wiring_readers[@]}" | diff -u refactor_audit/panel-wiring.patch -
echo '80f865434bfd2cd03ab3fd1ad3bbca7f0ddf26abf5b23e1b691342f707cf21a9  refactor_audit/wiring-hashes.sha256' | shasum -a 256 -c --quiet
check_at_commit "$injected_base" refactor_audit/wiring-hashes.sha256

# Pin the mock and Vitest helper to the original frozen bytes before the
# loader change. Check the approved changes, including the counted builder.
git diff --exit-code --stat "$wiring_base" -- refactor_audit/injected-readers.patch refactor_audit/test_mapping_injected.md
git diff --exit-code --stat "$source_commit" "$injected_base" -- "${injected_originals[@]}" "$geico_mock"
git diff --exit-code --stat "$replacement_commit" "$injected_base" -- "$injected_helper"
git diff --exit-code --stat "$injected_base" -- test tests/replacement "${mocks[@]}" \
  ":!$geico_mock" ":!$injected_helper" ":!$safety" ':!test/pagekit.test.mjs' \
  ':!test/geico-pa-adapter.test.mjs' ':!test/progressive-pa-adapter.test.mjs' \
  ':!test/recorder.test.mjs' ':!test/trace.test.mjs'
# SHA-256 of the exact Git diff from applying injected-readers.patch followed
# by windows-reader.patch to the reviewed tree, including both full blob IDs.
echo 'e34a77987268fd6e7a0d3f75ce295ca9dbb91f9f9baed5cd5101ef8d3d13a503  refactor_audit/windows-reader.patch' | shasum -a 256 -c --quiet
git diff --no-color --no-ext-diff --no-textconv --full-index --unified=0 --src-prefix=a/ --dst-prefix=b/ \
  "$injected_base" -- "${injected_readers[@]}" scripts/lib/injected.mjs | shasum -a 256 | grep -q '^c032bb5fb51d1640aba2e9802ae50a9a19b3536ae76e8cc8fcb4483c2ac62f36 '
echo 'a55dd6467f597a38edfd83d6065f758f7c8cc05d4b829ab3b16711e96e34a408  refactor_audit/injected-hashes.sha256' | shasum -a 256 -c --quiet
shasum -a 256 -c --quiet refactor_audit/injected-hashes.sha256

# Verify each unaffected path directly. The exceptions have original hashes above
# and separate frozen bytes below. A removed file must stay absent.
awk -v approved="${approved[*]}" '
  BEGIN { n = split(approved, paths, " "); for (i=1; i<=n; i++) exceptions[paths[i]]=1 }
  !($2 in exceptions)
' "$manifest" | shasum -a 256 -c --quiet
test ! -e "$retired"
check_at_commit "$injected_base" refactor_audit/replacement-hashes.sha256
awk -v replaced="$safety" '$2 != replaced' refactor_audit/retained-hashes.sha256 | shasum -a 256 -c --quiet
git diff --exit-code --stat HEAD -- test tests/replacement "${configs[@]}" "${mocks[@]}" \
  .github tsconfig.json .oxlintrc.json package.json "$manifest" refactor_audit/*sha256 \
  refactor_audit/retirements.tsv refactor_audit/test-discovery.patch

# Additional cases verified against the original code before any carrier test retirement.
git diff --exit-code --stat 54a44db1f58b163a7e10642a0eac125216d253ce -- \
  tests/replacement/carriers refactor_audit/carrier-replacements.sha256
shasum -a 256 -c --quiet refactor_audit/carrier-replacements.sha256

# Approved at 4e2f2b32. Reconstruct both files directly from the hashed originals.
# The package case still exercises undeclared and custom adapters.
git diff --exit-code --stat 4e2f2b321aa13b35b2108b1b1e759c40e56ed968 -- refactor_audit/test_mapping_carriers.md
git show "$source_commit:test/provenance.test.mjs" | sed '9d;11,12d;112,276d' | cmp - test/provenance.test.mjs
git show "$source_commit:test/package.test.mjs" | sed '187,190d' | cmp - test/package.test.mjs
shasum -a 256 -c --quiet refactor_audit/carrier-retained.sha256
git diff --exit-code --stat f923499111e0f0464c483d9110fba65a4f2435ff -- \
  tests/replacement/rule-modules.test.js refactor_audit/module-checks.sha256
shasum -a 256 -c --quiet refactor_audit/module-checks.sha256

# Additive guards for extracted plan, usage and server modules.
echo "71de3284ba2b53bfa3c051dfcfe4adde3096c8aa23f292d00d94fe3d730a7f5f  refactor_audit/module-boundaries.sha256" | shasum -a 256 -c --quiet
shasum -a 256 -c --quiet refactor_audit/module-boundaries.sha256
