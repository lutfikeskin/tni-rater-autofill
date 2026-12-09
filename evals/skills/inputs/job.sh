#!/bin/bash
# job.sh <id>: run one scheduled replicate, then score it.
E2=/private/tmp/claude-501/s/868121594049/scratchpad/eval2; ID=$1
read TASK BASE PROMPT < <(python3 -c "import json,sys;j=[x for x in json.load(open('$E2/SCHEDULE-SEALED.json')) if x['id']=='$ID'][0];print(j['task'],j['base'],j['prompt'])")
$E2/bin/run-one.sh "$E2/bases/$BASE" "$E2/prompts/$PROMPT" "$ID" "$E2/out"
$E2/bin/score2.sh "/Users/lutfikeskin/Documents/GitHub/zz-tni-agentdoc-eval/runs2/$ID" "$TASK" "$E2/score/$ID.json" > /dev/null 2>&1
echo "done $ID $TASK $(cat $E2/out/$ID.meta) auto=$(python3 -c "import json;print(json.load(open('$E2/score/$ID.json'))['auto_total'])" 2>/dev/null)" >> "$E2/progress.log"
