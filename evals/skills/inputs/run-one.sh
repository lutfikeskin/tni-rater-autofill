#!/bin/bash
# run-one.sh <base-tree-dir> <prompt-file> <run-id> <out-dir>
# Copies a base tree into a fresh history-less repo under the trusted eval root, runs one headless
# Claude replicate there, then captures the diff and transcript outside the run directory.
set -u
BASE=$1; PROMPT=$2; ID=$3; OUT=$4
ROOT=/Users/lutfikeskin/Documents/GitHub/zz-tni-agentdoc-eval/runs2
RUN=$ROOT/$ID
mkdir -p "$ROOT" "$OUT"
rm -rf "$RUN"; mkdir -p "$RUN"
rsync -a --exclude node_modules --exclude .git "$BASE/" "$RUN/"
cp -cR "$BASE/node_modules" "$RUN/node_modules" 2>/dev/null || cp -R "$BASE/node_modules" "$RUN/node_modules"
cd "$RUN" && git init -q && git add -A && git -c user.name=eval -c user.email=eval@example.test commit -qm base && git tag base
START=$(date +%s)
timeout 3600 claude -p "$(cat "$PROMPT")" --model claude-opus-5-5 --output-format stream-json --verbose \
  --setting-sources project,local --strict-mcp-config --mcp-config '{"mcpServers":{}}' --no-session-persistence \
  --permission-mode acceptEdits \
  --allowedTools "Read" "Edit" "Write" "Glob" "Grep" "TodoWrite" "Skill" "Task" "Agent" \
    "Bash(npm test:*)" "Bash(npm run:*)" "Bash(npm run lint:*)" "Bash(npm run typecheck:*)" "Bash(npm run panel:*)" "Bash(npm run package:*)" \
    "Bash(npm run mock:*)" "Bash(npm run e2e:*)" "Bash(npm run test:*)" "Bash(npm run concepts:*)" \
    "Bash(node:*)" "Bash(npx:*)" "Bash(git status:*)" "Bash(git diff:*)" "Bash(git log:*)" "Bash(git show:*)" \
    "Bash(ls:*)" "Bash(cat:*)" "Bash(grep:*)" "Bash(rg:*)" "Bash(sed -n:*)" "Bash(head:*)" "Bash(tail:*)" "Bash(find:*)" "Bash(wc:*)" "Bash(cd:*)" \
  --disallowedTools "Bash(git push:*)" "Bash(git commit:*)" "Bash(gh:*)" "Bash(curl:*)" "WebFetch" "WebSearch" \
  < /dev/null > "$OUT/$ID.jsonl" 2> "$OUT/$ID.stderr"
echo "rc=$? secs=$(( $(date +%s) - START ))" > "$OUT/$ID.meta"
git add -A && git diff --cached base -- . ':!node_modules' > "$OUT/$ID.patch"
