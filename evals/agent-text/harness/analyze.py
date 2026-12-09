#!/usr/bin/env python3
# analyze.py: unseal, combine automated + judge scores, apply the pre-registered prune rule.
import json, re, statistics as st, glob, os
E = '/private/tmp/claude-501/s/868121594049/scratchpad/eval'
sched = {r['id']: r for r in json.load(open(f'{E}/SCHEDULE-SEALED.json'))}
jmap = json.load(open(f'{E}/judge/JUDGE-MAP-SEALED.json'))
audit = json.load(open(f'{E}/audit.json'))
judge = {}
for jid, rid in jmap.items():
    vals = []
    for f in glob.glob(f'{E}/judge/out/{jid}.*.txt'):
        m = re.search(r'\{[\s\S]*\}', open(f).read())
        if not m: continue
        try: j = json.loads(m.group(0))
        except Exception: continue
        vals.append(j['correct_complete'] + j['no_invention_scope'] + j['recorded_tested'])
    judge[rid] = (st.mean(vals) if vals else None, len(vals))
rows = []
for rid, r in sched.items():
    a = json.load(open(f'{E}/score/{rid}.json'))
    jv, jn = judge.get(rid, (None, 0))
    total = a['probe_points'] + a['suite_points'] + (jv or 0)
    rows.append({**r, 'probe': a['probe_points'], 'probe_pass': f"{a['probe_pass']}/{a['probe_total']}", 'suite': a['suite_points'],
                 'judge': jv, 'judge_n': jn, 'total': round(total, 2), 'opened': len(audit[rid]['opened']), 'outside': bool(audit[rid]['outside'])})
json.dump(rows, open(f'{E}/results.json', 'w'), indent=1)
med = {}
for t in ('T1', 'T2'):
    for arm in 'ABC':
        xs = [r['total'] for r in rows if r['task'] == t and r['arm'] == arm]
        med[(t, arm)] = st.median(xs)
        print(t, arm, sorted(xs), 'median', med[(t, arm)])
S = {arm: med[('T1', arm)] + med[('T2', arm)] for arm in 'ABC'}
print('S', S)
keepB = S['B'] - S['C'] >= 2
kept = 'B' if keepB else 'C'
keepA = S['A'] - S[kept] >= 2
print('B-only text:', 'KEEP' if keepB else 'PRUNE', f"(S(B)-S(C) = {S['B']-S['C']:.2f})")
print('A-only text:', 'KEEP' if keepA else 'PRUNE', f"(S(A)-S({kept}) = {S['A']-S[kept]:.2f})")
ceiling = all(med[(t, a)] >= 9 for t in ('T1', 'T2') for a in 'ABC')
print('ceiling clause:', ceiling)
