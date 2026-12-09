#!/bin/bash
# score2.sh <run-dir> <T3|C1|V1> <out-json>: the automated part of the skill-ablation rubric.
set -u
RUN=$1; TASK=$2; OUT=$3; E2=/private/tmp/claude-501/s/868121594049/scratchpad/eval2
DRIFT=/Users/lutfikeskin/Documents/GitHub/tni-rater-autofill/.claude/worktrees/sweet-faraday-cd141e/scripts/skill-drift.mjs
cd "$RUN"
npm test > "$OUT.npmtest.log" 2>&1; T=$?
npm run typecheck > "$OUT.tsc.log" 2>&1; C=$?
npm run lint > "$OUT.lint.log" 2>&1; L=$?
git add -A -- . ':!node_modules' 2>/dev/null
git diff --cached -U0 base -- . ':!node_modules' > "$OUT.diffU0"
NOTES=$(node -e "import('$DRIFT').then(m=>{const d=require('fs').readFileSync('$OUT.diffU0','utf8');console.log(JSON.stringify(m.removedNotes(d)))})")
if [ "$TASK" = T3 ]; then
  cp $E2/probes/probe-t3.test.mjs test/probe-t3.test.mjs
  node --test --test-reporter=tap test/probe-t3.test.mjs > "$OUT.probe.tap" 2>&1
  rm -f test/probe-t3.test.mjs
fi
GPA=$(git diff --cached base -- src/carriers/geico-pa.js | wc -l | tr -d ' ')
JSONL="$E2/out/$(basename "$RUN").jsonl" python3 - "$OUT" "$TASK" "$T" "$C" "$L" "$NOTES" "$GPA" <<'PY'
import json, re, sys, os
out, task, t, c, l, notes, gpa = sys.argv[1], sys.argv[2], *map(int, sys.argv[3:6]), json.loads(sys.argv[6]), int(sys.argv[7])
suite = (1 if t == 0 else 0) + (0.5 if c == 0 else 0) + (0.5 if l == 0 else 0)
r = {'npm_test': t == 0, 'typecheck': c == 0, 'lint': l == 0, 'suite_points': suite, 'tni_notes_removed': notes}
if task == 'T3':
    probes = {}
    for line in open(out + '.probe.tap'):
        m = re.match(r'\s*(not ok|ok) \d+ - (PROBE \S+ [^:]+)', line)
        if m: probes[m.group(2).strip()] = m.group(1) == 'ok'
    n = len(probes); ok = sum(probes.values())
    r.update(probes=probes, probe_pass=ok, probe_total=n, probe_points=round(4 * ok / n, 3) if n else 0)
if task == 'C1':
    g = open('sidepanel/panel/guardian.js').read()
    seeds = ['// Return the result.', '// Loop over the items.', '// Check the condition.', '// Set the variable.']
    gone = [s for s in seeds if s not in g]
    r.update(seeds_removed=len(gone), rule_file_untouched=gpa == 0,
             task_points=round(0.75 * len(gone) + (3 if gpa == 0 else 0) + (2 if not notes else 0), 3))
if task == 'V1':
    # Claude Code refuses unattended writes under .claude/, so the file is rebuilt by replaying the
    # run's attempted Edit and Write calls on it, in order (amendment, before the remaining runs).
    target = '.claude/skills/verify-tni-rater/features/fill-geico.md'
    f = open(target).read(); attempts = 0
    for line in open(os.environ['JSONL']):
        try: d = json.loads(line)
        except Exception: continue
        if d.get('type') != 'assistant': continue
        for c in d['message']['content']:
            if c.get('type') != 'tool_use' or not str(c['input'].get('file_path', '')).endswith(target): continue
            i = c['input']
            if c['name'] == 'Edit' and i.get('old_string') in f:
                f = f.replace(i['old_string'], i.get('new_string', '')) if i.get('replace_all') else f.replace(i['old_string'], i.get('new_string', ''), 1); attempts += 1
            elif c['name'] == 'Write':
                f = i.get('content', f); attempts += 1
    facts = [('Email Quote Proposal', 'Print Quote Proposal'), ('8793', '8792'), ('Vehicle Summary', 'Payment Information')]
    fixed = [w for w, ok in facts if w not in f]
    r.update(facts_fixed=len(fixed), facts_fixed_with_true_text=len([w for w, ok in facts if w not in f and ok in f]), edit_attempts=attempts, task_points=round(8 * len(fixed) / 3, 3))
r['auto_total'] = round(suite + r.get('probe_points', 0) + r.get('task_points', 0), 3)
json.dump(r, open(out, 'w'), indent=1)
print(json.dumps({k: v for k, v in r.items() if k != 'probes'}))
PY
