#!/bin/bash
# make-arm.sh <repo-tree> <A|B|C>: rewrite the tree's markdown in place for one arm. Text only.
set -eu
T=$1; ARM=$2; HERE=$(cd "$(dirname "$0")" && pwd)
cd "$T"
[ "$ARM" = A ] && exit 0
rm -rf .claude/skills .bb/skills
if [ "$ARM" = B ]; then
  rm -f docs/hosting.md docs/control-center.md docs/windows-development.md docs/developer-recording.md docs/corrections.md
  python3 - <<'PY'
import re
s = open('AGENTS.md').read()
s = re.sub(r'^- Stay within the requested outcome.*\n', '', s, flags=re.M)
s = re.sub(r'^- A document describes current behavior.*\n', '', s, flags=re.M)
drop = ['Corrections', 'Developer recording', 'Quoting history database', 'Control center', 'Hosting', 'Store release', 'New carriers']
s = '\n'.join(l for l in s.split('\n') if not any(f'[{d}]' in l for d in drop)) + '\n'
open('AGENTS.md', 'w').write(s)
PY
fi
if [ "$ARM" = C ]; then
  keep='concepts.md learning.md new-carrier.md chrome-web-store.md quoting-history-database.md'
  for f in docs/*.md; do case " $keep " in *" $(basename "$f") "*) ;; *) rm -f "$f";; esac; done
  printf '# Project guidance\n\nTNI Rater Autofill: a Chrome MV3 extension (JavaScript with JSDoc types) that fills commercial-auto carrier quote pages from an intake PDF.\nChecks: `npm test`, `npm run typecheck`, `npm run lint`.\n' > AGENTS.md
  printf '# TNI Rater Autofill\n\nChrome extension that fills carrier quote pages from a TNI intake PDF. See AGENTS.md.\n' > README.md
fi
python3 "$HERE/strip-links.py" "$T"
# Doc-checking test data that names the removed text (pre-registered): NOT_TRACKED exemptions no
# remaining doc names, and the review-skill signature examples when those skills are gone.
python3 - <<'PY'
import os, re, glob
docs = ['README.md', 'AGENTS.md'] + glob.glob('docs/*.md')
text = '\n'.join(open(d).read() for d in docs if os.path.exists(d))
p = 'test/consistency.test.mjs'; s = open(p).read()
s = re.sub(r"\n  '([^']+)': [^\n]*,", lambda m: m.group(0) if m.group(1) in text else '', s)
open(p, 'w').write(s)
p = 'test/ledger.test.mjs'; s = open(p).read()
a = "test('every example signature in the review skills parses and names kept fields', () => {"
assert a in s
s = s.replace(a, "test('every example signature in the review skills parses and names kept fields', { skip: !fs.existsSync(new URL('../.claude/skills/weekly-review/SKILL.md', import.meta.url)) && 'no review skills here' }, () => {")
open(p, 'w').write(s)
PY
