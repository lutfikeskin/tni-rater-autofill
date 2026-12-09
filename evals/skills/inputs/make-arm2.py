#!/usr/bin/env python3
# make-arm2.py <tree> <arm>: build one arm of the skill ablation from a copy of P2. Text only, plus
# the declared seeds (a parser bug for T3, redundant comments for C1, stale feature-map facts for V1).
import os, sys, shutil, re
T, ARM = sys.argv[1], sys.argv[2]
os.chdir(T)
def sub(p, a, b, n=1):
    s = open(p).read(); assert s.count(a) == n, (p, a[:70], s.count(a)); open(p, 'w').write(s.replace(a, b))
def rm(p):
    shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)
S = '.claude/skills'
def drop_principles():
    for k in ['principle-fix-root-causes', 'principle-prove-it-works', 'principle-outcome-oriented-execution']: rm(f'{S}/{k}')
    sub(f'{S}/apply-review-fixes/SKILL.md', ' (the **principle-fix-root-causes** skill)', '')
    sub(f'{S}/apply-review-fixes/SKILL.md', 'Verify against the real artifact, not a proxy (the **principle-prove-it-works** skill). ', '')
    sub(f'{S}/ship-pr/SKILL.md', ' (the **principle-fix-root-causes** skill)', '')
    sub(f'{S}/ship-pr/SKILL.md', "Check the real artifact, not a proxy or a reviewer's say-so (the **principle-prove-it-works** skill). ", '')
    sub(f'{S}/lutfy-mode/SKILL.md', "The principle skills apply throughout: **principle-fix-root-causes** when debugging, **principle-prove-it-works** before calling anything done, **principle-outcome-oriented-execution** in a migration the maintainer planned. ", '')
def drop_sicko():
    rm('.claude/agents/comment-sicko.md')
    sub(f'{S}/ship-pr/SKILL.md', "When the maintainer asks for a comment pass on the PR, spawn the `comment-sicko` agent on its diff and review what it deleted before pushing.", '')
def drop_maintain():
    rm(f'{S}/maintain-verification-skill')
    sub(f'{S}/verify-tni-rater/SKILL.md', ' A full audit of the map against the code and a live drive is `/maintain-verification-skill`.', '')
    sub(f'{S}/lutfy-mode/SKILL.md', "**maintain-verification-skill** keeps verify-tni-rater's feature map honest; ", '')
    sub(f'{S}/create-verification-skill/SKILL.md', ' Keep it current with `/maintain-verification-skill` instead of generating a second.', ' Keep it current instead of generating a second.')
    sub(f'{S}/create-verification-skill/SKILL.md', 'Point the user at `/maintain-verification-skill` for keeping the map honest as the app changes. Suggest a cadence only if they ask.', '')
def drop_create():
    rm(f'{S}/create-verification-skill')
    sub(f'{S}/lutfy-mode/SKILL.md', "**create-verification-skill** is for a new surface only.", '')
task, arm = ARM.split('-')
if task == 'T3':
    sub('src/products/personal-auto/answers.js', "const m = s.match(/^\\$?([\\d,]+)(k)?\\s*\\/\\s*\\$?([\\d,]+)(k)?\\s*\\/\\s*\\$?([\\d,]+)(k)?$/i);",
        "const m = s.match(/^([\\d,]+)(k)?\\s*\\/\\s*([\\d,]+)(k)?\\s*\\/\\s*([\\d,]+)(k)?$/i);")
    if arm == 'S0':
        drop_principles(); drop_sicko(); drop_maintain(); drop_create(); rm('.claude/licenses')
    if arm == 'T':
        open('AGENTS.md', 'a').write("\n- Don't invent client facts or insurance answers. Keep missing information, an explicit No, and not applicable apart. The one exception is a TNI standard: TNI's own fixed answer, recorded as a `kind: 'standard'` entry in `src/ai/rulebook/` that says who decided and when. Any other answer without intake support is invented, and an existing default is not proof that it fits every client.\n- Preserve agent corrections, answer-retention checks, review blockers, and the restrictions on binding, purchasing, submitting, ordering reports and signing.\n")
if task == 'C1':
    p = 'sidepanel/panel/guardian.js'; s = open(p).read().split('\n')
    # Seed four comments that restate the line under them, one per kind of line, spread through the file.
    kinds = [(r'^  return ', 'Return the result.'), (r'^  for \(', 'Loop over the items.'), (r'^  if \(', 'Check the condition.'), (r'^  const ', 'Set the variable.')]
    picks = []
    for k, (pat, text) in enumerate(kinds):
        idx = [i for i, l in enumerate(s) if re.match(pat, l) and i not in picks]
        picks.append((idx[len(idx) * (k + 1) // 5], text))
    for i, text in sorted(picks, key=lambda x: -x[0]):
        s.insert(i, '  // ' + text)
    open(p, 'w').write('\n'.join(s))
    if arm == 'K0': drop_sicko()
if task == 'V1':
    F = f'{S}/verify-tni-rater/features'
    sub(f'{F}/fill-geico.md', 'then Print Quote Proposal, and does not go past it', 'then Email Quote Proposal, and does not go past it')
    sub(f'{F}/fill-geico.md', 'Replay on 8792 is not required.', 'Replay on 8793 is not required.')
    sub(f'{F}/fill-geico.md', 'on Final Quote Details, MVR and CLUE, and Payment Information.', 'on Final Quote Details, MVR and CLUE, and Vehicle Summary.')
    if arm == 'M0': drop_maintain()
