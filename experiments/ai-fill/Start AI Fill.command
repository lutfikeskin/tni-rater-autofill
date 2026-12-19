#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if curl --noproxy '*' --max-time 3 -fs -o /dev/null http://127.0.0.1:8796/api/pilot; then
  echo 'AI Fill is already running. Open http://127.0.0.1:8796/#live'
  exit 0
fi
echo 'Keep this window open while testing. Live Testing is at http://127.0.0.1:8796/#live'
exec node server.mjs
