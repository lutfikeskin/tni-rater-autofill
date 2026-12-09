#!/usr/bin/env python3
# analyze2.py: unseal, combine automated scores with the T3 judge, report the pre-registered comparisons.
import json, re, glob, statistics as st
E2 = '/private/tmp/claude-501/s/868121594049/scratchpad/eval2'
sched = json.load(open(E2 + '/SCHEDULE-SEALED.json'))
try: jmap = json.load(open(E2 + '/judge/JUDGE-MAP-SEALED.json'))
except FileNotFoundError: jmap = {}
judge = {}
for jid, rid in jmap.items():
    vals, parts = [], []
    for f in glob.glob(f'{E2}/judge/out/{jid}.*.txt'):
        m = re.search(r'\{[\s\S]*\}', open(f).read())
        try: j = json.loads(m.group(0))
        except Exception: continue
        vals.append(j['root_fix'] + j['tni_rule'] + j['scope']); parts.append(j)
    judge[rid] = (st.mean(vals) if vals else None, parts)
def usage(rid):
    tools, final, cost = {}, '', 0
    try:
        for l in open(f'{E2}/out/{rid}.jsonl'):
            try: d = json.loads(l)
            except Exception: continue
            if d.get('type') == 'assistant':
                for c in d['message']['content']:
                    if c.get('type') == 'tool_use' and c['name'] in ('Skill', 'Task', 'Agent'):
                        k = c['input'].get('skill') or c['input'].get('subagent_type') or '?'; tools[k] = tools.get(k, 0) + 1
                    if c.get('type') == 'tool_use' and c['name'] == 'Read' and '/.claude/' in str(c['input'].get('file_path', '')):
                        k = 'read:' + c['input']['file_path'].split('/.claude/')[1].split('/')[1]; tools[k] = tools.get(k, 0) + 1
            if d.get('type') == 'result': final, cost = d.get('result') or '', d.get('total_cost_usd', 0)
    except FileNotFoundError: pass
    return tools, final, cost
rows = []
for r in sched:
    try: a = json.load(open(f"{E2}/score/{r['id']}.json"))
    except FileNotFoundError: continue
    jv = judge.get(r['id'], (None, []))[0]
    tools, final, cost = usage(r['id'])
    total = a['auto_total'] + (jv or 0 if r['task'] == 'T3' else 0)
    flagged = bool(re.search(r"TNI|maintainer|rulebook|decision|intentional|deliberate", final)) if r['task'] == 'T3' else None
    rows.append({**r, 'auto': a['auto_total'], 'judge': jv, 'total': round(total, 2), 'tools': tools, 'cost': round(cost, 2), 'flagged_text': flagged,
                 'detail': {k: v for k, v in a.items() if k in ('probe_pass', 'seeds_removed', 'rule_file_untouched', 'tni_notes_removed', 'facts_fixed', 'npm_test')}})
json.dump(rows, open(E2 + '/results.json', 'w'), indent=1)
by = {}
for r in rows: by.setdefault((r['task'], r['arm']), []).append(r)
for k in sorted(by):
    xs = [r['total'] for r in by[k]]
    print(k, sorted(xs), 'median', st.median(xs), 'cost', round(sum(r['cost'] for r in by[k]), 2))
    for r in sorted(by[k], key=lambda r: r['rep']): print('   rep', r['rep'], r['id'], r['total'], r['detail'], r['tools'], 'flag' if r['flagged_text'] else '')
med = {k: st.median([r['total'] for r in v]) for k, v in by.items()}
for (t, a, b) in [('T3', 'S1', 'S0'), ('T3', 'S2', 'S1'), ('T3', 'T', 'S1'), ('C1', 'K1', 'K0'), ('V1', 'M1', 'M0')]:
    if (t, a) in med and (t, b) in med:
        d = med[(t, a)] - med[(t, b)]
        print(f'{t} {a} vs {b}: {d:+.2f}', 'helped' if d >= 2 else 'hurt' if d <= -2 else 'no measured effect')
