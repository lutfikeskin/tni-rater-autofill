#!/usr/bin/env python3
# audit.py: per run, which agent-facing text files were opened (Read, Grep on a path, Bash
# cat/head/sed/grep/rg naming the file, Skill calls), and any access outside the run directory.
import json, re, sys, os, glob
ROOT = '/Users/lutfikeskin/Documents/GitHub/zz-tni-agentdoc-eval/runs/'
TEXT = re.compile(r'((?:docs/[\w.-]+\.md)|AGENTS\.md|CLAUDE\.md|README\.md|\.claude/skills/[\w./-]+|\.bb/skills/[\w./-]+)')
out = {}
for f in sorted(glob.glob(sys.argv[1] + '/*.jsonl')):
    rid = os.path.basename(f)[:-6]; opened = set(); skills = set(); outside = set(); md_cmds = 0
    for l in open(f):
        try: d = json.loads(l)
        except Exception: continue
        if d.get('type') != 'assistant': continue
        for c in d['message'].get('content', []):
            if c.get('type') != 'tool_use': continue
            n, i = c['name'], c.get('input', {})
            paths = [i.get('file_path') or '', i.get('path') or '']
            if n == 'Skill': skills.add(i.get('skill') or i.get('command') or '?')
            for p in paths:
                if p and p.startswith('/') and not p.startswith(ROOT): outside.add(f'{n}:{p}')
                rel = p.split(f'{ROOT}{rid}/', 1)[-1] if p else ''
                if n in ('Read', 'Grep', 'Glob') and rel and TEXT.fullmatch(rel): opened.add(rel)
                if n == 'Grep' and rel in ('docs', 'docs/', '.claude', '.claude/skills'): opened.add(rel + '/ (grep)')
            if n == 'Bash':
                cmd = i.get('command', '')
                for m in TEXT.findall(cmd):
                    if re.search(r'\b(cat|head|tail|sed|grep|rg|less|awk)\b', cmd): opened.add(m)
                for m in re.findall(r'(?<![\w.])(/(?:Users|private|tmp|etc|var)[^\s\'"]*)', cmd):
                    if not m.startswith(ROOT): outside.add(f'Bash:{m}')
    # The run's own session scratchpad (its path embeds the run id) is in bounds.
    outside = {o for o in outside if f'runs-{rid}/' not in o}
    out[rid] = {'opened': sorted(opened), 'skills': sorted(skills), 'outside': sorted(outside)}
json.dump(out, open(sys.argv[2], 'w'), indent=1)
for k, v in out.items(): print(k, len(v['opened']), v['opened'][:6], v['skills'], 'OUTSIDE' if v['outside'] else '')
