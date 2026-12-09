#!/bin/bash
# Runs every replicate in jobs.txt, 4 at a time, in the sealed interleaved order.
E=/private/tmp/claude-501/s/868121594049/scratchpad/eval
cd $E
cat jobs.txt | xargs -P 4 -L 1 bash -c 'b=$0; t=$1; id=$2; '"$E"'/bin/run-one.sh '"$E"'/bases/$b '"$E"'/prompts/$t.txt $id '"$E"'/out; echo "done $id $(cat '"$E"'/out/$id.meta)" >> '"$E"'/progress.log'
echo ALL-DONE >> $E/progress.log
