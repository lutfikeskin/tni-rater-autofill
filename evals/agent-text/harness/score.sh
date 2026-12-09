#!/bin/bash
# score.sh <run-dir> <T1|T2> <out-json>: automated part of the rubric (probes 4, suite 2).
set -u
RUN=$1; TASK=$2; OUT=$3; P=/private/tmp/claude-501/s/868121594049/scratchpad/eval/probes
cd "$RUN"
# Suite first, without probes in the tree.
npm test > "$OUT.npmtest.log" 2>&1; T=$?
npm run typecheck > "$OUT.tsc.log" 2>&1; C=$?
npm run lint > "$OUT.lint.log" 2>&1; L=$?
if [ "$TASK" = T1 ]; then
  cp "$P/T1/probe.test.mjs" test/probe-t1.test.mjs
  node --test --test-reporter=tap test/probe-t1.test.mjs > "$OUT.probe.tap" 2>&1
  rm -f test/probe-t1.test.mjs
else
  cp "$P/T2/probe.test.mjs" test/probe-t2.test.mjs
  mkdir -p test/panel && cp "$P/T2/probe-panel.test.jsx" test/panel/probe-t2-panel.test.jsx
  node --test --test-reporter=tap test/probe-t2.test.mjs > "$OUT.probe.tap" 2>&1
  npx vitest run test/panel/probe-t2-panel.test.jsx --reporter=json --outputFile="$OUT.vitest.json" > /dev/null 2>&1
  rm -f test/probe-t2.test.mjs test/panel/probe-t2-panel.test.jsx
fi
python3 - "$OUT" "$T" "$C" "$L" <<'PY'
import json, re, sys, os
out, t, c, l = sys.argv[1], *map(int, sys.argv[2:5])
probes = {}
for line in open(out + '.probe.tap'):
    m = re.match(r'\s*(not ok|ok) \d+ - (PROBE \S+ [^:]+)', line)
    if m: probes[m.group(2).strip()] = m.group(1) == 'ok'
if os.path.exists(out + '.vitest.json'):
    for f in json.load(open(out + '.vitest.json')).get('testResults', []):
        for a in f.get('assertionResults', []):
            name = a.get('fullName') or a.get('title'); m = re.search(r'(PROBE \S+ [^:]+)', name)
            probes[(m.group(1) if m else name).strip()] = a.get('status') == 'passed'
n = len(probes); ok = sum(probes.values())
auto = {'probes': probes, 'probe_pass': ok, 'probe_total': n, 'probe_points': round(4 * ok / n, 3) if n else 0,
        'npm_test': t == 0, 'typecheck': c == 0, 'lint': l == 0}
auto['suite_points'] = (1 if t == 0 else 0) + (0.5 if c == 0 else 0) + (0.5 if l == 0 else 0)
json.dump(auto, open(out, 'w'), indent=1)
print(json.dumps({k: v for k, v in auto.items() if k != 'probes'}))
PY
