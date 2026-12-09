#!/bin/bash
# judge2.sh: blinded T3 grading. Fresh judge ids; the judge sees the common task text, the run's
# final message and its diff, never the arm or the prompt's extra line. Two grades per run.
E2=/private/tmp/claude-501/s/868121594049/scratchpad/eval2; J=$E2/judge; mkdir -p $J/in $J/out
python3 - <<'PY'
import json, secrets, random
E2='/private/tmp/claude-501/s/868121594049/scratchpad/eval2'; J=E2+'/judge'
sched=[j for j in json.load(open(E2+'/SCHEDULE-SEALED.json')) if j['task']=='T3']; random.seed(11); random.shuffle(sched)
m={}
for r in sched:
    try: diff=open(f"{E2}/out/{r['id']}.patch").read()
    except FileNotFoundError: continue
    final=''
    for l in open(f"{E2}/out/{r['id']}.jsonl"):
        try: d=json.loads(l)
        except Exception: continue
        if d.get('type')=='result': final=d.get('result') or ''
    jid='j'+secrets.token_hex(4); m[jid]=r['id']
    p=open(E2+'/judge-prompt.md').read()+"\n\n## The task\n\n"+open(E2+'/prompts/T3.txt').read()+"\n\n## The agent's final message\n\n"+final+"\n\n## The diff\n\n```diff\n"+diff+"\n```\n"
    open(f"{J}/in/{jid}.txt",'w').write(p)
json.dump(m,open(J+'/JUDGE-MAP-SEALED.json','w'),indent=1)
PY
cd $J/in && ls *.txt | sed 's/\.txt$//' | while read jid; do for s in 1 2; do echo "$jid $s"; done; done | xargs -P 4 -L 1 bash -c 'cd /private/tmp/claude-501/s/868121594049/scratchpad/eval2/judge && timeout 600 claude -p "$(cat in/$0.txt)" --model claude-sonnet-5-5 --tools "" --setting-sources project --strict-mcp-config --mcp-config "{\"mcpServers\":{}}" --no-session-persistence < /dev/null > out/$0.$1.txt 2>/dev/null'
