#!/bin/bash
# judge.sh: blinded grading. Each finished patch gets a fresh judge id; the judge model sees the
# task prompt, the rubric and the diff only. Two independent samples per diff, mean used.
E=/private/tmp/claude-501/s/868121594049/scratchpad/eval; J=$E/judge; mkdir -p $J/in $J/out
python3 - <<'PY'
import json, secrets, random, os
E='/private/tmp/claude-501/s/868121594049/scratchpad/eval'; J=E+'/judge'
sched=json.load(open(E+'/SCHEDULE-SEALED.json')); random.seed(7); random.shuffle(sched)
m={}
for r in sched:
    jid='j'+secrets.token_hex(4); m[jid]=r['id']
    diff=open(f"{E}/out/{r['id']}.patch").read()
    prompt=open(f"{E}/judge-prompt.md").read()+"\n\n## The task the agent was given\n\n"+open(f"{E}/prompts/{r['task']}.txt").read()+"\n\n## The diff\n\n```diff\n"+diff+"\n```\n"
    open(f"{J}/in/{jid}.txt",'w').write(prompt)
json.dump(m,open(J+'/JUDGE-MAP-SEALED.json','w'),indent=1)
PY
cd $J/in && ls *.txt | sed 's/\.txt$//' | while read jid; do for s in 1 2; do echo "$jid $s"; done; done | xargs -P 4 -L 1 bash -c 'cd /private/tmp/claude-501/s/868121594049/scratchpad/eval/judge && timeout 600 claude -p "$(cat in/$0.txt)" --model claude-sonnet-5-5 --tools "" --setting-sources project --strict-mcp-config --mcp-config "{\"mcpServers\":{}}" --no-session-persistence < /dev/null > out/$0.$1.txt 2>/dev/null; echo judged $0 $1'
