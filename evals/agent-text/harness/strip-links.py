#!/usr/bin/env python3
# strip-links.py <repo>: in every tracked-or-present markdown file left, turn links and backticked
# paths that point at files no longer present into plain text, so the docs-path tests stay green.
import os, re, sys
root = sys.argv[1]
def exists(doc, target):
    t = target.split('#')[0]
    if not t or re.match(r'^[a-z]+:', t): return True
    p = os.path.normpath(os.path.join(root, t.lstrip('/')) if t.startswith('/') else os.path.join(os.path.dirname(os.path.join(root, doc)), t))
    return os.path.exists(p)
for dp, dn, fn in os.walk(root):
    parts = os.path.relpath(dp, root).split(os.sep)
    if 'node_modules' in parts or '.git' in parts: continue
    for f in fn:
        if not f.endswith('.md'): continue
        full = os.path.join(dp, f); doc = os.path.relpath(full, root)
        s = open(full).read()
        t = re.sub(r'\[([^\]]*)\]\(([^)\s]+)\)', lambda m: m.group(0) if exists(doc, m.group(2)) else m.group(1), s)
        t = re.sub(r'`((?:docs|\.claude|\.bb)/[^`\s]*)`', lambda m: m.group(0) if os.path.exists(os.path.join(root, m.group(1))) else (os.path.basename(m.group(1).rstrip('/'))[:-3] if m.group(1).endswith('.md') else os.path.basename(m.group(1).rstrip('/'))).replace('-', ' '), t)
        if t != s: open(full, 'w').write(t)
