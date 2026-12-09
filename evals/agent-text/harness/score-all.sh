#!/bin/bash
E=/private/tmp/claude-501/s/868121594049/scratchpad/eval; mkdir -p $E/score
python3 -c "import json;[print(r['id'],r['task']) for r in json.load(open('$E/SCHEDULE-SEALED.json'))]" | xargs -P 3 -L 1 bash -c 'E=/private/tmp/claude-501/s/868121594049/scratchpad/eval; $E/bin/score.sh /Users/lutfikeskin/Documents/GitHub/zz-tni-agentdoc-eval/runs/$0 $1 $E/score/$0.json > /dev/null 2>&1; echo scored $0'
