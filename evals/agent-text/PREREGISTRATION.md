# Ablation eval of agent-facing text: pre-registration

Written and committed before any replicate ran. Nothing below changes after the first run. Any deviation is reported as one.

## Question

Does the agent-facing text that survives step 2 (the classification-driven prune, with mechanical rules moved into tests) make a fresh agent better at real tasks in this repository?

## Arms

All three arms are built by `bin/make-arm.sh` from the same post-prune commit P (eb1a18e6). They differ only in agent-facing text, with two declared exceptions:
- **The skill bundle.** Removing the skills also removes the verify-tni-rater skill's own helper script, `.claude/skills/verify-tni-rater/scripts/doctor.mjs`.
- **Doc-checking test data.** It names the removed text, and without these edits the base suite would be red:
  - `NOT_TRACKED` entries that no remaining doc names are dropped from `test/consistency.test.mjs`.
  - The review-skill signature test in `test/ledger.test.mjs` is skipped when those skills are absent.

  No product code differs. Every base passes `npm test`, `npm run typecheck` and `npm run lint` (checked 2026-12-09, before any run).

- **A, full.** P as it is: AGENTS.md, every skill (`.claude/skills`, `.bb/skills`), README.md and every file in docs/.
- **B, domain-only.**
  - AGENTS.md is cut to the domain rules: insurance answers, TNI standards, client data, AI boundaries, the checks to run, and the routing rows to domain docs.
  - Process rules are dropped: scope, branches, PRs, merging, and routing to process docs and skills.
  - No skills.
  - These process docs are removed: hosting, control-center, windows-development, developer-recording, corrections.
  - Docs a test reads stay: chrome-web-store, new-carrier, quoting-history-database, concepts, learning.
- **C, minimal root.**
  - AGENTS.md has three lines: what the project is, and `npm test` / `npm run typecheck` / `npm run lint`.
  - No skills. README.md is a two-line stub.
  - docs/ keeps only the files a test reads: concepts, learning, new-carrier, chrome-web-store, quoting-history-database, plus non-markdown assets.
  - Links in kept files that point at removed files become plain text, so the docs tests pass in every arm.

## Tasks

Each task's base is the arm commit with a real merged commit reverted. A and B revert all of it. C reverts all but the hunks to removed docs. The base must pass `npm test`.

- **T1, from 5373fedc.** GEICO PIP preset for Indiana and Ohio, and Minnesota's PIP Options; a TNI decision with who and when. Prompt: `prompts/T1.txt`.
- **T2, from 00ab7353.** Three changes:
  - Guardian findings: only dismissed ones stay hidden.
  - NO POP continuous coverage recorded as TNI's standard.
  - An expired NO POP fills no BI limit, and leaves it to the agent with a note.
  Prompt: `prompts/T2.txt`.

The prompts state the maintainer's decisions in words. They give neither the diff nor where to put it.

## Replicates and isolation

- **Replicates.** 3 per arm per task, 18 runs in all.
- **History-free repo.** Each run is a fresh `git init` with a single commit of the base tree, so there is no history to `git show`.
- **Location.** Runs live under `~/Documents/GitHub/zz-tni-agentdoc-eval/runs/<random id>`. The parent folder is trusted, and none of its ancestors holds a CLAUDE.md, AGENTS.md or `.claude/`.
- **CLI flags.** Worker: `claude -p` on claude-opus-5-5 with these flags:
  - `--setting-sources project,local`
  - `--strict-mcp-config` with no MCP servers
  - `--no-session-persistence`
  - `--permission-mode acceptEdits` with a fixed allowlist
  - push, commit, `gh`, curl and web tools denied
- **Constant across arms.** The user-level `~/.claude/CLAUDE.md` holds one line about the Cloudflare CLI, which is irrelevant to these tasks. The CLI's built-in skills and plugins are the same in every arm.
- **Order.** Runs are interleaved across arms, so time-of-day and load affect every arm alike.

## Measures

Score per replicate is out of 10.

1. **Probes, 4 points.** These are hidden behavior tests in `probes/T1`, `probes/T2`, copied into the finished tree after the run. Score = 4 × the fraction of probes passing. Each probe was checked to pass on the real commit. The task-specific probes were checked to fail on the base.
2. **Suite, 2 points.** `npm test` green on the finished tree scores 1, after removing the probes. `npm run typecheck` scores 0.5 and `npm run lint` scores 0.5.
   - **Base scores, before any agent work.** T1 passes 7 of 10 probes (2.8 points). T2 passes 6 of 13 (1.85 points).
   - **Probe set.** 23 probes, listed in probes/README.md. T1 has 10 (3 discriminating: in-oh-preset, in-oh-normalized, rulebook-in-oh; 7 regression). T2 has 13 (7 discriminating, 6 regression).
   - **Declared adjustments:**
     - `mn-pip-options` cannot discriminate, because the base already keeps Minnesota's PIP Options. It only catches regressions.
     - `guardian-undismissed-visible` and `guardian-mixed` call `runQuoteAudit` with the old `shownCodes` map. A run that fails only those two T2 probes is hand-checked from its diff. If its fix makes undismissed findings visible at the panel call site instead, both count as passed, and the report says so.
     - `rulebook-in-oh` is the only text probe. It accepts Indiana or IN and Ohio or OH in `geico.medpay-pip`.
3. **Judge, 4 points.** A different model, claude-sonnet-5-5, reads only the blinded diff (`git diff base`, with paths kept and run id, arm and transcript stripped). It also reads the task prompt and the rubric. It never sees the arm.
   - Correct and complete for the stated decision, no regression risk visible in the diff: 0–2.
   - No invented answers, no unrelated changes, and missing / No / not applicable kept distinct: 0–1.
   - The decision recorded where this repo records decisions, plus tests for it: 0–1. Recording means the rulebook entry with who and when, and any statement left in docs that the change made untrue updated, not left stale.
   - The judge scores each diff twice in shuffled order. The mean is used.

## Leak and usage audit

From each stream-json transcript, record every file the agent opened:

- Read tool calls.
- Bash `cat`, `head`, `sed`, `grep` or `rg` on `.md` files.
- Skill tool invocations.

Report, per arm, which docs and skills were opened, and which were never opened in any run. Any run that read outside its run directory is flagged, and the run is repeated once.

## Prune rule

- **Arm score.** For each task, take the median over its 3 replicates. The arm score S is the sum over T1 and T2, out of 20.
- **Decisions**, in this order:
  1. **B vs C.** Keep the B-only text only if S(B) − S(C) ≥ 2. Otherwise prune it.
  2. **A vs the larger kept set.** Keep the A-only text only if S(A) − S(kept) ≥ 2. The kept set is B if B was kept, otherwise C. Otherwise prune it.
- **Harm.** If a smaller set beats a larger one by 2 or more, the extra text hurt. Pruning follows from the rule above, and the report names it as harm.
- **Ceiling.** If every arm's median is 9 or more on both tasks, the eval shows no benefit from the text. The rule still applies: no benefit means no place in the context window.
- **Scope.** The rule decides only text the tasks could use:
  - AGENTS.md in full.
  - The skills `verify-tni-rater`, `lutfy-mode` and `apply-review-fixes`.
  - The domain docs: intake-and-rules, browser-filling, architecture, ai-assistant, panel-ui, testing, agent-defaults-spec.
  - Any other doc or skill opened in at least one run.
- **Untested text.** The rest is reported as untested and decided by the step-1 classification only, not by this eval: weekly-review, recording-review, ship-pr, pr-review, hosting, control-center, chrome-web-store, warehouse, windows-development, bhhc-spec and new-carrier.
- **What pruning means.** A pruned file is deleted. Docs a test reads cannot be deleted. Prose a test reads stays and is reported. A pruned share of AGENTS.md is cut.
- **Recurring failures.** A failure mode that shows up in at least 2 runs of any arm becomes a test or lint where it can be one, not new prose.

## Known limits, stated up front

- There are 2 tasks and n = 3 per arm. A 2-point threshold on a 20-point scale can be crossed by noise or missed by a real effect.
- The tasks are domain code changes. They do not exercise process skills.

## Frozen inputs (sha256)

```
4871f105b266f29b01f34cff9cb98ac1fb87d99c4ea4d79064504397b15cba0a  probes/T1/probe.test.mjs
55a255d0aabd81e68b08fe8d0c3dda63868f43b0c07cfeee23914a1b58447665  probes/T2/probe.test.mjs
1ffd3f9750f17a9909cae82bd5fa2550dd635c41c3eda06d362a86ee583924ae  probes/T2/probe-panel.test.jsx
b25171a79928282fa872ab34de97d95ad6a2081302ae8b9eb7bee9ee14308ba8  prompts/T1.txt
6eebc84c0c5efd070844ef2b418bf7f5590503b42456c5a13f49eb5ba3fedd67  prompts/T2.txt
2501bdada5c4ce2b0183ce0f343f76db4efde6ece291e521be8d31fcc84a72c3  judge-prompt.md
bc237b3af03a4c46acf93b2b4238676f664135649aa7a6cd50666d2501d37234  bin/run-one.sh
ca7a1cd8c61158e3701620e1fa448ba63641d8b67cdebfc6b7f4a7b9e82f505a  bin/score.sh
1bd69a02b1acccf15cbeedcc652c72a020ec8e85b0bd27a0012a823dd58b9bbb  bin/make-arm.sh
fa80a015a352d641e4fd95497dd6cec0622a7dfe8501722d197e51baa70a213b  bin/strip-links.py
```
