#!/bin/bash
# run-ids.sh <id>...: run the named scheduled jobs, 4 at a time.
E2=/private/tmp/claude-501/s/868121594049/scratchpad/eval2
printf '%s\n' "$@" | xargs -P 4 -n 1 "$E2/bin/job.sh"
echo BATCH-DONE >> "$E2/progress.log"
